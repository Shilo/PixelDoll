use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    io,
    path::PathBuf,
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    task::{Context, Poll},
    time::{Duration, Instant},
};

use rmcp::{
    ErrorData, RoleServer, ServerHandler, Service, ServiceError, ServiceExt,
    model::{
        CacheScope, CallToolRequestParams, CallToolResponse, CallToolResult,
        CancelledNotificationParam, ClientNotification, ClientRequest, ClientResult, ContentBlock,
        CustomNotification, CustomResult, ElicitRequest, ElicitRequestParams, ElicitResult,
        ElicitationAction, ErrorCode, Implementation, InputRequest, InputRequiredResult,
        InputResponses, ListToolsResult, PaginatedRequestParams, ProtocolVersion, RequestId,
        ResultType, ServerCapabilities, ServerConfig, ServerNotification, ServerRequest,
        ServerResult, SubscriptionFilter, Tool,
    },
    service::{
        NotificationContext, Peer, PeerRequestOptions, RequestContext, SubscriptionContext,
        SubscriptionSink,
    },
    transport::async_rw::AsyncRwTransport,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    sync::{Semaphore, mpsc, watch},
};

use crate::{
    BridgeError,
    broker::{
        Call, CallInput, ElicitAction, ElicitAnswer, ElicitMode, Profile, Resume,
        sanitize_client_name, shell_owned,
    },
    ipc,
    stdio::Stdio,
};

/// Larger than the bridge's request limit on purpose: the SDK drops a longer line without a reply, so a request that
/// is too large must reach the broker's readable refusal first.
const MAX_STDIO_LINE: usize = 4 * 1024 * 1024;
const _: () = assert!(MAX_STDIO_LINE > ipc::REQUEST_LIMIT);
const CALLS_PER_SESSION: usize = 8;
const CATALOG_CHECK_INTERVAL: Duration = Duration::from_secs(3);
/// The `subscriptions/listen` requests one connection may hold open. Each one checks the list on its own.
const SUBSCRIPTIONS_PER_SESSION: usize = 4;
/// The resources one `subscriptions/listen` request may ask to hear of. Studio is told of each one, so a request that
/// names more is accepted for the first of them only, and the acknowledgment says which.
const RESOURCES_PER_STREAM: usize = 64;
/// The request `_meta`, and the client capabilities, that travel to Studio with a call.
const REQUEST_FACT_LIMIT: usize = 16 * 1024;
/// How long a client that still uses server-initiated requests may keep one of Studio's questions open, matching the
/// five minutes PixelDoll's own prompt waits.
const ELICIT_TIMEOUT: Duration = Duration::from_secs(300);
/// The rounds one call may take, like the MRTR clients' own default cap.
const MAX_ROUNDS: usize = rmcp::model::DEFAULT_MRTR_MAX_ROUNDS;
const MAX_QUESTIONS: usize = 4;
/// The list is per connection and listChanged announces every change, so a client need not fetch 155 KB again for each
/// use, which a zero TTL ("immediately stale") would allow.
const LIST_TTL_MS: u64 = 300_000;

/// How many tool lists may wait for their reply at once. A list waits only between the handler's return and the
/// reply, so more than a few means a client asks for many at the same moment; the ones past the limit are answered as
/// the SDK reads them.
const PENDING_LISTS: usize = 8;
/// Tool results kept as Studio wrote them while the SDK shapes their replies: one per call that can run at once.
const PENDING_RESULTS: usize = CALLS_PER_SESSION;

/// The SDK's own reading of one of Studio's tool definitions. Its `_meta` and `icons` are left out because the SDK
/// reads them strictly, and the reply carries Studio's JSON rather than this reading.
fn typed_tool(definition: &serde_json::Value) -> Option<Tool> {
    let mut definition = definition.clone();
    let fields = definition.as_object_mut()?;
    fields.remove("_meta");
    fields.remove("icons");
    serde_json::from_value(definition).ok()
}

fn cached_list(tools: Vec<Tool>) -> ListToolsResult {
    let mut list = ListToolsResult::with_all_items(tools);
    list.ttl_ms = Some(LIST_TTL_MS);
    list.cache_scope = Some(CacheScope::Private);
    list
}

/// The website owns the server instructions: Studio registers them with its catalog and the shell keeps a copy. This
/// pointer serves only before any copy is kept, so the binary carries no text that can go stale.
const INSTRUCTIONS: &str = "PixelDoll dresses, animates and exports pixel-art game characters. Start with pixeldoll_overview: it returns the status, the rules and the recipes.";

/// The instructions `initialize` returns: the copy Studio last registered, kept in `directory`, else the compiled one.
/// Reads only that local file, so a client's handshake never waits for or launches Studio.
fn current_instructions(directory: Option<&std::path::Path>) -> String {
    directory
        .and_then(crate::state::stored_instructions)
        .unwrap_or_else(|| INSTRUCTIONS.trim().to_owned())
}

#[cfg(test)]
type FixtureRenderer = std::sync::Arc<
    dyn Fn(Call) -> Pin<Box<dyn Future<Output = Result<serde_json::Value, BridgeError>> + Send>>
        + Send
        + Sync,
>;

/// Reads the revision of the tool list this connection would get now, without starting Studio.
#[derive(Clone)]
struct Revisions {
    client: Option<String>,
    profile: Option<Profile>,
    every: Duration,
    /// The revision of the tool list this connection received last; zero before any.
    listed: Arc<AtomicU64>,
    #[cfg(test)]
    fixture: Option<std::sync::Arc<AtomicU64>>,
}

/// What a watcher of [`Revisions`] compares against: the revision the client holds, and the delivered list it took
/// that from.
#[derive(Default)]
struct Baseline {
    revision: Option<u64>,
    delivered: u64,
}

impl Revisions {
    async fn current(&self) -> Option<u64> {
        // A unit test never reads the real broker.
        #[cfg(test)]
        let fixture = Some(
            self.fixture
                .as_ref()
                .map(|fixture| fixture.load(Ordering::Relaxed)),
        );
        #[cfg(not(test))]
        let fixture: Option<Option<u64>> = None;
        match fixture {
            Some(revision) => revision,
            None => ipc::live_catalog_revision(self.client.clone(), self.profile.clone()).await,
        }
    }

    /// Waits until the list differs from the one the client holds, and then counts the new one as told. A list this
    /// connection received since the last check is what the client holds, whenever the watch started. Before any list,
    /// the first revision read is the baseline.
    async fn changed(&self, baseline: &mut Baseline) {
        loop {
            tokio::time::sleep(self.every).await;
            let Some(current) = self.current().await else {
                continue;
            };
            let listed = self.listed.load(Ordering::Relaxed);
            if listed != baseline.delivered {
                baseline.delivered = listed;
                baseline.revision = Some(listed);
            }
            let known = baseline.revision.replace(current);
            if known.is_some_and(|known| known != current) {
                return;
            }
        }
    }
}

/// What Studio registered about the server besides its tools and instructions, from the copy the shell keeps. The
/// website decides it, so prompts, resources or a later protocol feature need a site deploy and no new installer.
#[derive(Clone)]
struct Registered {
    capabilities: ServerCapabilities,
    /// The protocol methods Studio answers itself. Each is passed to the page as the client sent it.
    methods: HashSet<String>,
}

impl Registered {
    fn tools_only() -> Self {
        Self {
            capabilities: ServerCapabilities::builder()
                .enable_tools()
                .enable_tool_list_changed()
                .build(),
            methods: HashSet::new(),
        }
    }

    /// Reads only the local copy in `directory`, so a handshake never waits for or launches Studio.
    fn stored(directory: Option<&std::path::Path>) -> Self {
        let Some(stored) = directory.and_then(crate::state::stored_server) else {
            return Self::tools_only();
        };
        let mut capabilities = stored["capabilities"]
            .as_object()
            .cloned()
            .unwrap_or_default();
        // What this binary serves itself, and the tasks it does not serve.
        capabilities.insert("tools".to_owned(), serde_json::json!({"listChanged": true}));
        if let Some(extensions) = capabilities
            .get_mut("extensions")
            .and_then(serde_json::Value::as_object_mut)
        {
            extensions.remove(rmcp::model::TASKS_EXTENSION_ID);
        }
        // Each capability is read on its own, so one this binary cannot read costs that capability and not the rest.
        capabilities.retain(|key, value| {
            let alone = serde_json::Map::from_iter([(key.clone(), value.clone())]);
            serde_json::from_value::<ServerCapabilities>(serde_json::Value::Object(alone)).is_ok()
        });
        Self {
            capabilities: serde_json::from_value(serde_json::Value::Object(capabilities))
                .unwrap_or_else(|_| Self::tools_only().capabilities),
            // The copy on disk is only a cache: a method this binary answers itself is never passed on, whatever
            // the file says.
            methods: stored["methods"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(serde_json::Value::as_str)
                .filter(|method| !shell_owned(method))
                .map(str::to_owned)
                .collect(),
        }
    }

    fn announces_prompts(&self) -> bool {
        self.capabilities
            .prompts
            .as_ref()
            .is_some_and(|prompts| prompts.list_changed == Some(true))
    }

    fn announces_resources(&self) -> bool {
        self.capabilities
            .resources
            .as_ref()
            .is_some_and(|resources| resources.list_changed == Some(true))
    }
}

/// Where the notifications Studio sends this connection go. Studio names a running call or only the connection;
/// this binary knows which client request that is and how its protocol version carries a notification.
#[derive(Default)]
struct Notices {
    /// The calls that are running, by the id Studio knows each by.
    calls: Mutex<HashMap<String, Target>>,
    /// The connection of a client on a protocol before 2026-07-28, which takes a notification at any time.
    peer: Mutex<Option<Peer<RoleServer>>>,
    /// The open `subscriptions/listen` streams of a client on 2026-07-28 or later, which takes a notification that
    /// belongs to no request only on a stream that asked for it.
    streams: Mutex<Vec<(u64, SubscriptionSink, Vec<String>)>>,
    next_stream: AtomicU64,
}

#[derive(Clone)]
struct Target {
    peer: Peer<RoleServer>,
    /// The token the client gave this request for progress, if it asked for any.
    progress: Option<serde_json::Value>,
}

/// A call's entry in [`Notices`], removed when the call ends however it ends.
struct Open {
    notices: Arc<Notices>,
    call: String,
}

impl Drop for Open {
    fn drop(&mut self) {
        self.notices
            .calls
            .lock()
            .unwrap_or_else(|lock| lock.into_inner())
            .remove(&self.call);
    }
}

/// A stream's entry in [`Notices`], removed when the stream ends.
struct Listening {
    notices: Arc<Notices>,
    stream: u64,
    /// The resources no other stream of this connection had asked for when this one opened.
    first: Vec<String>,
}

impl Listening {
    /// Removes the entry and returns the resources no stream of this connection asks for any more.
    fn end(&mut self) -> Vec<String> {
        let mut streams = self
            .notices
            .streams
            .lock()
            .unwrap_or_else(|lock| lock.into_inner());
        let Some(at) = streams
            .iter()
            .position(|(stream, ..)| *stream == self.stream)
        else {
            return Vec::new();
        };
        let (_, _, mut resources) = streams.remove(at);
        resources.retain(|uri| !streams.iter().any(|(_, _, held)| held.contains(uri)));
        resources
    }
}

impl Drop for Listening {
    fn drop(&mut self) {
        self.end();
    }
}

impl Notices {
    /// Adds a `subscriptions/listen` stream that asked for `resources`.
    fn listen(self: &Arc<Self>, sink: SubscriptionSink, mut resources: Vec<String>) -> Listening {
        let stream = self.next_stream.fetch_add(1, Ordering::Relaxed);
        let mut seen = HashSet::new();
        resources.retain(|uri| seen.insert(uri.clone()));
        let mut streams = self.streams.lock().unwrap_or_else(|lock| lock.into_inner());
        let first = resources
            .iter()
            .filter(|uri| !streams.iter().any(|(_, _, held)| held.contains(uri)))
            .cloned()
            .collect();
        streams.push((stream, sink, resources));
        Listening {
            notices: self.clone(),
            stream,
            first,
        }
    }

    /// Passes one of Studio's notifications to the client, or drops it: for a call that has ended, for progress the
    /// client did not ask for, or where the client's protocol has no place for it. Nothing here is a reply, so nothing
    /// is reported back.
    async fn deliver(&self, notice: ipc::Notice) {
        let ipc::Notice {
            call,
            method,
            params,
        } = notice;
        // The broker checked the method; a frame is still not trusted blindly.
        if !ipc::client_notice(&method) {
            return;
        }
        let mut params = match params {
            serde_json::Value::Object(params) => params,
            serde_json::Value::Null => serde_json::Map::new(),
            _ => return,
        };
        // The protocol's own `_meta` keys (a subscription's id, a related task) are never the page's to set.
        own_meta(&mut params);
        let progress = method == "notifications/progress";
        let peer = match call {
            Some(call) => {
                let target = self
                    .calls
                    .lock()
                    .unwrap_or_else(|lock| lock.into_inner())
                    .get(&call)
                    .cloned();
                let Some(target) = target else {
                    return;
                };
                if progress {
                    // The token says which request the progress belongs to, so only this binary writes it.
                    let Some(token) = target.progress else {
                        return;
                    };
                    params.insert("progressToken".to_owned(), token);
                }
                target.peer
            }
            None if progress => return,
            None => {
                let peer = self
                    .peer
                    .lock()
                    .unwrap_or_else(|lock| lock.into_inner())
                    .clone();
                let Some(peer) = peer else {
                    if method == "notifications/resources/updated"
                        && let Some(uri) = params.get("uri").and_then(serde_json::Value::as_str)
                    {
                        let streams: Vec<_> = self
                            .streams
                            .lock()
                            .unwrap_or_else(|lock| lock.into_inner())
                            .iter()
                            .map(|(_, sink, _)| sink.clone())
                            .collect();
                        for sink in streams {
                            // The SDK sends it only on a stream that asked for this resource.
                            let _ = sink.notify_resource_updated(uri).await;
                        }
                    }
                    return;
                };
                peer
            }
        };
        let _ = peer
            .send_notification(ServerNotification::CustomNotification(
                CustomNotification::new(method, Some(serde_json::Value::Object(params))),
            ))
            .await;
    }
}

struct PixelDoll {
    session: ipc::Session,
    notices: Arc<Notices>,
    /// Studio's notifications as they arrive from the shell, until the first call starts passing them on.
    inbox: Mutex<Option<mpsc::Receiver<ipc::Delivery>>>,
    #[cfg(test)]
    notify: mpsc::Sender<ipc::Delivery>,
    /// From the launch argument (`--profile compact`), a manual override that outranks Studio's registered table. The
    /// owner's Settings choice for the app overrides it in the broker.
    profile: Option<Profile>,
    instructions: String,
    /// What Studio had registered when this connection started.
    registered: Registered,
    /// Where the shell keeps Studio's registration, and the last read of it. See [`PixelDoll::registered`].
    directory: Option<PathBuf>,
    reread: Mutex<Option<(Instant, Registered)>>,
    calls: Semaphore,
    watching_catalog: AtomicBool,
    /// The revision of the tool list this connection last received; zero before any.
    listed_revision: Arc<AtomicU64>,
    subscriptions: Semaphore,
    catalog_check: Duration,
    /// Studio's own JSON for each tool list that is on its way out, by request. See [`Wire`].
    lists: Mutex<HashMap<RequestId, Vec<serde_json::Value>>>,
    /// Studio's own JSON for each tool result that is on its way out, by request. See [`Wire`].
    results: Mutex<HashMap<RequestId, RawResult>>,
    /// The params of incoming requests as the client wrote them. See [`RawParams`].
    raw: Arc<RawParams>,
    elicit_timeout: Duration,
    #[cfg(test)]
    fixture_catalog: Option<Vec<serde_json::Value>>,
    #[cfg(test)]
    fixture_renderer: Option<FixtureRenderer>,
    #[cfg(test)]
    fixture_revision: Option<std::sync::Arc<AtomicU64>>,
}

impl PixelDoll {
    fn new(closed: watch::Receiver<()>, profile: Option<Profile>) -> Self {
        let (notify, inbox) = mpsc::channel(ipc::NOTICE_QUEUE);
        Self {
            #[cfg(test)]
            notify: notify.clone(),
            session: ipc::Session::new(closed, notify),
            notices: Arc::default(),
            inbox: Mutex::new(Some(inbox)),
            profile,
            instructions: INSTRUCTIONS.trim().to_owned(),
            registered: Registered::tools_only(),
            directory: None,
            reread: Mutex::new(None),
            calls: Semaphore::new(CALLS_PER_SESSION),
            watching_catalog: AtomicBool::new(false),
            listed_revision: Arc::default(),
            subscriptions: Semaphore::new(SUBSCRIPTIONS_PER_SESSION),
            catalog_check: CATALOG_CHECK_INTERVAL,
            lists: Mutex::new(HashMap::new()),
            results: Mutex::new(HashMap::new()),
            raw: Arc::default(),
            elicit_timeout: ELICIT_TIMEOUT,
            #[cfg(test)]
            fixture_catalog: None,
            #[cfg(test)]
            fixture_renderer: None,
            #[cfg(test)]
            fixture_revision: None,
        }
    }

    /// What Studio registers now, read again from the shell's copy every few seconds. The handshake of a first
    /// connection runs before Studio has opened, so without this a method the site serves would be refused until
    /// the AI app restarts.
    fn registered(&self) -> Registered {
        let Some(directory) = self.directory.as_deref() else {
            return self.registered.clone();
        };
        let mut reread = self.reread.lock().unwrap_or_else(|lock| lock.into_inner());
        match &*reread {
            Some((read, registered)) if read.elapsed() < self.catalog_check => registered.clone(),
            _ => {
                let registered = Registered::stored(Some(directory));
                *reread = Some((Instant::now(), registered.clone()));
                registered
            }
        }
    }

    /// Keeps Studio's own JSON of a result beside the one the SDK shapes, for [`Wire`] to put back.
    fn keep_result(&self, id: RequestId, raw: RawResult) {
        let mut results = self.results.lock().unwrap_or_else(|lock| lock.into_inner());
        // A request forgets its entry when it ends (`Kept`), so a full map means more calls than can run at once.
        // The calls already waiting keep theirs; this one is answered as the SDK reads it.
        if results.len() < PENDING_RESULTS {
            results.insert(id, raw);
        }
    }

    fn revisions(&self, context: &RequestContext<RoleServer>) -> Revisions {
        Revisions {
            client: context
                .client_info()
                .map(|client| sanitize_client_name(&client.name)),
            profile: self.profile.clone(),
            every: self.catalog_check,
            listed: self.listed_revision.clone(),
            #[cfg(test)]
            fixture: self.fixture_revision.clone(),
        }
    }

    /// Marks `call` as running for `context`'s request, so Studio's notifications for it reach the client. The
    /// shell sends notifications only on a lease, which the first call opens, so passing them on starts here.
    fn open(&self, call: &str, context: &RequestContext<RoleServer>) -> Open {
        let inbox = self
            .inbox
            .lock()
            .unwrap_or_else(|lock| lock.into_inner())
            .take();
        if let Some(mut inbox) = inbox {
            let notices = self.notices.clone();
            let mut closed = self.session.closed();
            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        biased;
                        _ = closed.changed() => break,
                        delivery = inbox.recv() => match delivery {
                            Some(ipc::Delivery::Notice(notice)) => notices.deliver(notice).await,
                            Some(ipc::Delivery::Sent(done)) => {
                                let _ = done.send(());
                            }
                            None => break,
                        },
                    }
                }
            });
        }
        let target = Target {
            peer: context.peer.clone(),
            progress: context
                .meta
                .get_progress_token()
                .and_then(|token| serde_json::to_value(token).ok()),
        };
        self.notices
            .calls
            .lock()
            .unwrap_or_else(|lock| lock.into_inner())
            .insert(call.to_owned(), target);
        Open {
            notices: self.notices.clone(),
            call: call.to_owned(),
        }
    }

    async fn send(&self, call: Call) -> Result<serde_json::Value, BridgeError> {
        #[cfg(test)]
        if let Some(renderer) = &self.fixture_renderer {
            return renderer(call).await;
        }
        self.session.call(call).await
    }

    /// The list the SDK validates and shapes for the client's protocol version. Studio's own JSON is kept beside it
    /// under the request's id, and [`Wire`] puts it back into the reply.
    fn listed(&self, definitions: Vec<serde_json::Value>, id: RequestId) -> ListToolsResult {
        let (definitions, tools): (Vec<_>, Vec<_>) = definitions
            .into_iter()
            .filter_map(|definition| {
                let tool = typed_tool(&definition)?;
                Some((definition, tool))
            })
            .unzip();
        let mut lists = self.lists.lock().unwrap_or_else(|lock| lock.into_inner());
        // As for a tool result: the lists already waiting keep theirs.
        if lists.len() < PENDING_LISTS {
            lists.insert(id, definitions);
        }
        cached_list(tools)
    }

    /// Tells a client on an earlier protocol when its tool list changes, from the first list it receives. Clients on
    /// 2026-07-28 and later ask for these with `subscriptions/listen` instead: see `listen`.
    fn watch_catalog(&self, revisions: Revisions, peer: rmcp::service::Peer<RoleServer>) {
        if self.watching_catalog.swap(true, Ordering::Relaxed) {
            return;
        }
        let mut baseline = Baseline::default();
        let mut closed = self.session.closed();
        let registered = self.registered();
        let prompts = registered.announces_prompts();
        let resources = registered.announces_resources();
        tokio::spawn(async move {
            let watch = async {
                loop {
                    revisions.changed(&mut baseline).await;
                    if peer.notify_tool_list_changed().await.is_err() {
                        break;
                    }
                    // One revision covers everything Studio registers, so every list the server announces is told.
                    if prompts {
                        let _ = peer.notify_prompt_list_changed().await;
                    }
                    if resources {
                        let _ = peer.notify_resource_list_changed().await;
                    }
                }
            };
            tokio::select! {
                _ = closed.changed() => {}
                _ = watch => {}
            }
        });
    }

    /// Runs one tool call to its end. A question Studio asks goes to the client: as an MRTR `input_required` result on
    /// 2026-07-28 and later, or through `elicitation/create` requests inside this call on earlier protocols.
    async fn run(
        &self,
        mut call: Call,
        context: &RequestContext<RoleServer>,
        mrtr: bool,
    ) -> CallToolResponse {
        // Studio's reply to this round when it arrived some other way: a watch that saw the question close elsewhere.
        let mut next = None;
        for _ in 0..MAX_ROUNDS {
            let reply = match next.take() {
                Some(reply) => reply,
                None => {
                    let _open = self.open(&call.id, context);
                    self.send(call.clone()).await
                }
            }
            .and_then(|value| decode_reply(value, call.input.as_ref()));
            let (continuation, questions, watchable) = match reply {
                Ok(Reply::Complete(result, raw)) => {
                    self.keep_result(context.id.clone(), raw);
                    return result.into();
                }
                Ok(Reply::Input {
                    continuation,
                    questions,
                    watch,
                }) => (continuation, questions, watch),
                Err(error) => return tool_error(error).into(),
            };
            if mrtr {
                let requests = questions
                    .into_iter()
                    .map(|(key, params)| {
                        (key, InputRequest::Elicitation(ElicitRequest::new(params)))
                    })
                    .collect();
                return InputRequiredResult::new(Some(requests), Some(continuation)).into();
            }
            let modes = call
                .input
                .as_ref()
                .map(|input| input.modes.clone())
                .unwrap_or_default();
            // While the client shows the question, Studio says if the user answers it elsewhere first.
            let watch_call = watchable.then(|| Call {
                id: uuid::Uuid::new_v4().to_string(),
                input: Some(CallInput {
                    modes: modes.clone(),
                    client: None,
                    resume: None,
                    watch: Some(continuation.clone()),
                    profile: self.profile.clone(),
                    protocol_version: None,
                    request: None,
                }),
                ..call.clone()
            });
            let mut watch = std::pin::pin!(async move {
                match watch_call {
                    Some(watch) => self.send(watch).await,
                    None => std::future::pending().await,
                }
            });
            let mut watching = watchable;
            let mut answers = BTreeMap::new();
            let mut closed = None;
            for (key, params) in questions {
                let request = context
                    .peer
                    .send_cancellable_request(
                        ServerRequest::ElicitRequest(ElicitRequest::new(params)),
                        PeerRequestOptions::with_timeout(self.elicit_timeout),
                    )
                    .await;
                let handle = match request {
                    Ok(handle) => handle,
                    Err(_) => {
                        answers.insert(key, ElicitAnswer::cancel("unsupported"));
                        continue;
                    }
                };
                let (peer, id) = (handle.peer.clone(), handle.id.clone());
                let mut response = std::pin::pin!(handle.await_response());
                let answer = loop {
                    tokio::select! {
                        biased;
                        response = &mut response => break Some(match response {
                            Ok(ClientResult::ElicitResult(result)) => answer_of(result),
                            Err(ServiceError::Timeout { .. }) => ElicitAnswer::cancel("timeout"),
                            _ => ElicitAnswer::cancel("unsupported"),
                        }),
                        reply = &mut watch, if watching => {
                            watching = false;
                            // A failed watch says nothing: keep waiting for the client's answer.
                            if reply.is_ok() {
                                closed = Some(reply);
                                break None;
                            }
                        }
                    }
                };
                let Some(answer) = answer else {
                    // Answered in PixelDoll first: withdraw the client's question.
                    let _ = peer
                        .notify_cancelled(CancelledNotificationParam::new(
                            Some(id),
                            Some("Answered in PixelDoll.".into()),
                        ))
                        .await;
                    break;
                };
                answers.insert(key, answer);
            }
            if closed.is_some() {
                next = closed;
                continue;
            }
            call.id = uuid::Uuid::new_v4().to_string();
            call.input = Some(CallInput {
                modes,
                client: None,
                resume: Some(Resume {
                    continuation,
                    answers,
                }),
                watch: None,
                profile: self.profile.clone(),
                protocol_version: protocol_version(context),
                request: request_facts(context),
            });
            // The watch stays open until Studio has the answers, so its end never reads as a cancellation. If the
            // question closed elsewhere at the same moment, the watch carries Studio's reply instead.
            let _open = self.open(&call.id, context);
            let (resumed, watched) = tokio::join!(self.send(call.clone()), async {
                if watching { Some(watch.await) } else { None }
            });
            next = Some(match watched {
                Some(Ok(value)) if value.get("superseded").is_none() => Ok(value),
                _ => resumed,
            });
        }
        tool_error(BridgeError::InvalidMessage).into()
    }
}

/// The question modes this request's client declared. On 2026-07-28 clients declare them per request; earlier ones at
/// initialization. An empty elicitation capability means form only.
fn elicitation_modes(context: &RequestContext<RoleServer>) -> Vec<ElicitMode> {
    if !context
        .protocol_version()
        .is_some_and(|version| version.as_str() >= "2025-06-18")
    {
        return Vec::new();
    }
    let Some(capability) = context
        .client_capabilities()
        .and_then(|capabilities| capabilities.elicitation)
    else {
        return Vec::new();
    };
    if capability.form.is_none() && capability.url.is_none() {
        return vec![ElicitMode::Form];
    }
    [
        capability.form.is_some().then_some(ElicitMode::Form),
        capability.url.is_some().then_some(ElicitMode::Url),
    ]
    .into_iter()
    .flatten()
    .collect()
}

fn uses_mrtr(context: &RequestContext<RoleServer>) -> bool {
    context
        .protocol_version()
        .is_some_and(|version| version.as_str() >= "2026-07-28")
}

fn answer_of(result: ElicitResult) -> ElicitAnswer {
    let action = match result.action {
        ElicitationAction::Accept => ElicitAction::Accept,
        ElicitationAction::Decline => ElicitAction::Decline,
        // A dismissal, or an action this companion does not know, never approves anything.
        _ => ElicitAction::Cancel,
    };
    ElicitAnswer {
        action,
        content: match (action, result.content) {
            (ElicitAction::Accept, Some(serde_json::Value::Object(content))) => Some(content),
            _ => None,
        },
        reason: None,
    }
}

/// MRTR answers arrive as opaque JSON. One the companion cannot read counts as a failed answer, never as accept.
fn answers_of(responses: Option<InputResponses>) -> BTreeMap<String, ElicitAnswer> {
    responses
        .unwrap_or_default()
        .into_iter()
        .take(MAX_QUESTIONS)
        .map(|(key, value)| {
            let answer = serde_json::from_value(value)
                .map(answer_of)
                .unwrap_or_else(|_| ElicitAnswer::cancel("unsupported"));
            (key, answer)
        })
        .collect()
}

impl PixelDoll {
    /// The method and params of a request Studio answers itself, if the registered copy names its method.
    fn registered_method(&self, request: &ClientRequest) -> Option<(String, serde_json::Value)> {
        // The requests this binary always answers itself, without writing them out to read their method.
        if matches!(
            request,
            ClientRequest::CallToolRequest(_)
                | ClientRequest::ListToolsRequest(_)
                | ClientRequest::PingRequest(_)
                | ClientRequest::InitializeRequest(_)
        ) {
            return None;
        }
        let mut request = serde_json::to_value(request).ok()?;
        let method = request.get("method")?.as_str()?.to_owned();
        if shell_owned(&method) {
            return None;
        }
        (self.registered.methods.contains(&method) || self.registered().methods.contains(&method))
            .then(|| (method, request["params"].take()))
    }

    /// The call that carries one protocol method to Studio.
    fn method_call(
        &self,
        method: &str,
        params: serde_json::Value,
        context: &RequestContext<RoleServer>,
    ) -> Call {
        Call {
            id: uuid::Uuid::new_v4().to_string(),
            session: self.session.id.clone(),
            client_name: None,
            reported_client_name: context
                .client_info()
                .map(|client| sanitize_client_name(&client.name)),
            name: String::new(),
            method: Some(method.to_owned()),
            arguments: serde_json::json!({
                "params": params,
                "protocolVersion": context.protocol_version().map(|version| version.as_str().to_owned()),
            }),
            // No questions; the broker fills in which AI app asks and the profile it lists.
            input: Some(CallInput {
                modes: Vec::new(),
                client: None,
                resume: None,
                watch: None,
                profile: self.profile.clone(),
                protocol_version: protocol_version(context),
                request: request_facts(context),
            }),
        }
    }

    /// Tells Studio that a client on 2026-07-28 or later starts or stops listening for a resource. Such a client asks
    /// with `subscriptions/listen`, which this binary answers, so Studio hears it as the `resources/subscribe` or
    /// `resources/unsubscribe` an earlier client sends, when it answers that method. One handler of Studio's then
    /// serves every protocol. Studio's answer changes nothing here: the stream is open either way.
    async fn tell_resource(&self, method: &str, uri: &str, context: &RequestContext<RoleServer>) {
        if !self.registered().methods.contains(method) {
            return;
        }
        let Ok(_permit) = self.calls.acquire().await else {
            return;
        };
        let call = self.method_call(method, serde_json::json!({ "uri": uri }), context);
        let _ = self.send(call).await;
    }

    /// Passes a protocol method to Studio as the client sent it and returns Studio's answer as it wrote it: the page
    /// replies `{ "result": {...} }` or `{ "error": { "code", "message", "data" } }`.
    async fn forward(
        &self,
        method: String,
        params: serde_json::Value,
        context: RequestContext<RoleServer>,
    ) -> Result<ServerResult, ErrorData> {
        let Ok(_permit) = self.calls.try_acquire() else {
            return Err(ErrorData::internal_error(
                BridgeError::Busy.to_string(),
                None,
            ));
        };
        let complete = uses_mrtr(&context);
        let call = self.method_call(&method, params, &context);
        // A client on an earlier protocol hears of changed lists from its first request Studio answers.
        if !complete {
            self.watch_catalog(self.revisions(&context), context.peer.clone());
        }
        let _open = self.open(&call.id, &context);
        let reply = tokio::select! {
            biased;
            _ = context.ct.cancelled() => {
                return Err(ErrorData::internal_error("The request was canceled.", None));
            }
            reply = self.send(call) => reply,
        };
        let mut reply = match reply {
            Ok(reply) => reply,
            // The page that is running does not answer this method: an older copy of the site, or a newer one that
            // dropped it since this companion started.
            Err(BridgeError::InvalidMessage) => {
                return Err(ErrorData::new(ErrorCode::METHOD_NOT_FOUND, method, None));
            }
            Err(error) => {
                crate::log_error(&error);
                return Err(ErrorData::internal_error(error.to_string(), None));
            }
        };
        if let Some(result) = reply
            .get_mut("result")
            .and_then(serde_json::Value::as_object_mut)
        {
            let mut result = std::mem::take(result);
            // Studio's answer to a method is always final. Questions for the user travel only through tool calls,
            // where the broker attests them and this server checks each one. So a result that asks the client for
            // input, or names any other kind, is refused instead of passed on.
            if result
                .get("resultType")
                .is_some_and(|kind| kind.as_str() != Some("complete"))
            {
                crate::log_error(&BridgeError::InvalidMessage);
                return Err(ErrorData::internal_error(
                    BridgeError::InvalidMessage.to_string(),
                    None,
                ));
            }
            result.remove("inputRequests");
            result.remove("requestState");
            own_meta(&mut result);
            // 2026-07-28 requires the discriminator on every result, and earlier protocols do not know it; a page
            // need not know either.
            if complete {
                result.insert("resultType".to_owned(), "complete".into());
            } else {
                result.remove("resultType");
            }
            return Ok(ServerResult::CustomResult(CustomResult::new(
                serde_json::Value::Object(result),
            )));
        }
        let error = &reply["error"];
        match (
            error["code"]
                .as_i64()
                .and_then(|code| i32::try_from(code).ok()),
            error["message"].as_str(),
        ) {
            (Some(code), Some(message)) => Err(ErrorData::new(
                ErrorCode(code),
                message.to_owned(),
                error.get("data").filter(|data| !data.is_null()).cloned(),
            )),
            _ => {
                crate::log_error(&BridgeError::InvalidMessage);
                Err(ErrorData::internal_error(
                    BridgeError::InvalidMessage.to_string(),
                    None,
                ))
            }
        }
    }

    async fn catalog(
        &self,
        revisions: &Revisions,
        context: &RequestContext<RoleServer>,
    ) -> Result<Vec<serde_json::Value>, ErrorData> {
        #[cfg(test)]
        if let Some(tools) = &self.fixture_catalog {
            return Ok(tools.clone());
        }
        tokio::select! {
            biased;
            _ = context.ct.cancelled() => Err(ErrorData::internal_error("Tool discovery was canceled.", None)),
            result = self.session.list_tools(revisions.client.clone(), revisions.profile.clone()) => result.map_err(list_error),
        }
    }
}

impl ServerHandler for PixelDoll {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(self.registered().capabilities)
            .with_server_info(
                Implementation::new(
                    "pixeldoll",
                    option_env!("PIXELDOLL_DESKTOP_VERSION").unwrap_or(env!("CARGO_PKG_VERSION")),
                )
                .with_title("PixelDoll"),
            )
            .with_instructions(self.instructions.as_str())
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let Ok(_permit) = self.calls.try_acquire() else {
            return Err(list_error(BridgeError::Busy));
        };
        let revisions = self.revisions(&context);
        // The broker's revision also covers what Studio registered besides tools. Read on both sides of the list: if
        // Studio registered again in between, the earlier one stays the baseline, so the change is announced once
        // more instead of never. Before Studio has registered there is no earlier one.
        let before = revisions.current().await.unwrap_or(0);
        let tools = self.catalog(&revisions, &context).await?;
        let after = revisions.current().await.unwrap_or(0);
        self.listed_revision
            .store(if before == 0 { after } else { before }, Ordering::Relaxed);
        if !uses_mrtr(&context) {
            self.watch_catalog(revisions, context.peer);
        }
        Ok(self.listed(tools, context.id))
    }

    fn accepted_subscription_filter(
        &self,
        requested: &SubscriptionFilter,
    ) -> Option<SubscriptionFilter> {
        // The SDK narrows this to what the client asked for and to the capabilities Studio registered.
        let mut filter = SubscriptionFilter::builder()
            .tools_list_changed()
            .prompts_list_changed()
            .resources_list_changed()
            .build();
        // Which resources change is Studio's to say; it tells the shell, and the SDK passes on the ones asked for.
        filter.resource_subscriptions =
            requested
                .resource_subscriptions
                .clone()
                .map(|mut resources| {
                    resources.truncate(RESOURCES_PER_STREAM);
                    resources
                });
        Some(filter)
    }

    /// One `subscriptions/listen` request: tells the client each time its tool list changes, until the client cancels
    /// or the session ends. The baseline is the list this connection last received.
    async fn listen(&self, context: SubscriptionContext) -> Result<(), ErrorData> {
        let Ok(_permit) = self.subscriptions.try_acquire() else {
            return Err(ErrorData::internal_error(
                "Too many subscriptions are open on this connection.",
                None,
            ));
        };
        let revisions = self.revisions(context.request_context());
        let mut baseline = Baseline::default();
        let mut closed = self.session.closed();
        let accepted = context.accepted().clone();
        let sink = context.sink();
        let resources = accepted.resource_subscriptions.clone().unwrap_or_default();
        let mut listening =
            (!resources.is_empty()).then(|| self.notices.listen(sink.clone(), resources));
        // Studio hears of each resource no other stream of this connection had asked for, while the stream runs.
        let first = listening
            .as_ref()
            .map(|listening| listening.first.clone())
            .unwrap_or_default();
        let told = async {
            for uri in &first {
                self.tell_resource("resources/subscribe", uri, context.request_context())
                    .await;
            }
            std::future::pending::<()>().await
        };
        // The lists are the only thing this loop watches; a stream for resources alone just stays open.
        let mut lists = accepted.clone();
        lists.resource_subscriptions = None;
        let watch = async {
            // One revision covers everything Studio registers, so every list this subscription asked for is told.
            while lists != SubscriptionFilter::new() {
                revisions.changed(&mut baseline).await;
                let mut open = true;
                if accepted.tools_list_changed == Some(true) {
                    open &= sink.notify_tool_list_changed().await.is_ok();
                }
                if accepted.prompts_list_changed == Some(true) {
                    open &= sink.notify_prompt_list_changed().await.is_ok();
                }
                if accepted.resources_list_changed == Some(true) {
                    open &= sink.notify_resource_list_changed().await.is_ok();
                }
                if !open {
                    break;
                }
            }
            std::future::pending::<()>().await
        };
        tokio::select! {
            _ = context.cancelled() => {}
            _ = closed.changed() => {}
            _ = watch => {}
            _ = told => {}
        }
        // And of each one nothing listens for any more. A connection that closed needs none: Studio hears of that.
        let last = listening.as_mut().map(Listening::end).unwrap_or_default();
        for uri in &last {
            self.tell_resource("resources/unsubscribe", uri, context.request_context())
                .await;
        }
        Ok(())
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let Ok(_permit) = self.calls.try_acquire() else {
            return Ok(tool_error(BridgeError::Busy).into());
        };
        let reported_client_name = context
            .client_info()
            .map(|client| sanitize_client_name(&client.name));
        let call = Call {
            id: uuid::Uuid::new_v4().to_string(),
            session: self.session.id.clone(),
            client_name: None,
            reported_client_name,
            name: request.name.into_owned(),
            method: None,
            arguments: serde_json::Value::Object(request.arguments.unwrap_or_default()),
            input: None,
        };
        let mrtr = uses_mrtr(&context);
        let modes = elicitation_modes(&context);
        // Only the client writes these protocol fields; tool arguments can never carry an answer.
        let resume = request
            .request_state
            .filter(|_| mrtr)
            .map(|continuation| Resume {
                continuation,
                answers: answers_of(request.input_responses),
            });
        // Always sent, so Studio knows which AI app asks even when it cannot show questions (chat confirmation).
        let call = Call {
            input: Some(CallInput {
                modes,
                client: None,
                resume,
                watch: None,
                profile: self.profile.clone(),
                protocol_version: protocol_version(&context),
                request: request_facts(&context),
            }),
            ..call
        };
        tokio::select! {
            biased;
            _ = context.ct.cancelled() => Ok(coded_error(
                "The call was canceled. Check its outcome with get_activity before retrying.",
                "canceled",
            ).into()),
            response = self.run(call, &context, mrtr) => Ok(response),
        }
    }
}

/// The protocol version this client negotiated, as Studio reads it.
/// What the client sent with this request besides its arguments, for Studio to read. See `CallInput::request`.
fn request_facts(context: &RequestContext<RoleServer>) -> Option<serde_json::Value> {
    let mut facts = serde_json::Map::new();
    if let Some(meta) = serde_json::to_value(&context.meta).ok().and_then(fact) {
        facts.insert("meta".to_owned(), meta);
    }
    if let Some(capabilities) = context
        .client_capabilities()
        .and_then(|capabilities| serde_json::to_value(capabilities).ok())
        .and_then(fact)
    {
        facts.insert("capabilities".to_owned(), capabilities);
    }
    (!facts.is_empty()).then_some(serde_json::Value::Object(facts))
}

/// One part of what the client sent with a request, if it is an object small enough to travel with every call. A
/// larger one is left out, so what a client sends beside its arguments never makes the call itself too large.
fn fact(value: serde_json::Value) -> Option<serde_json::Value> {
    (value.is_object()
        && serde_json::to_vec(&value).is_ok_and(|bytes| bytes.len() <= REQUEST_FACT_LIMIT))
    .then_some(value)
}

fn protocol_version(context: &RequestContext<RoleServer>) -> Option<String> {
    context
        .protocol_version()
        .map(|version| version.as_str().to_owned())
}

fn list_error(error: BridgeError) -> ErrorData {
    crate::log_error(&error);
    ErrorData::internal_error(error.to_string(), None)
}

/// The parts of a tool result as Studio wrote them: its content blocks and the fields this binary has no name for.
struct RawResult {
    content: Vec<serde_json::Value>,
    extra: serde_json::Map<String, serde_json::Value>,
}

/// The fields of a tool result this binary reads or writes itself, which never pass as Studio wrote them.
const RESULT_FIELDS: [&str; 8] = [
    "content",
    "structuredContent",
    "isError",
    "_meta",
    "resultType",
    "inputRequests",
    "requestState",
    "inputRequired",
];

impl RawResult {
    fn of(value: &serde_json::Value) -> Self {
        let content = value
            .get("content")
            .and_then(serde_json::Value::as_array)
            .map(|blocks| blocks.iter().cloned().map(raw_block).collect())
            .unwrap_or_default();
        let extra = value
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(key, _)| !RESULT_FIELDS.contains(&key.as_str()))
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();
        Self { content, extra }
    }
}

enum Reply {
    Complete(CallToolResult, RawResult),
    /// `watch`: Studio answers a watch for this question, so a legacy client's prompt can be withdrawn.
    Input {
        continuation: String,
        questions: BTreeMap<String, ElicitRequestParams>,
        watch: bool,
    },
}

/// Studio's reply: a tool result, or questions for the user. Questions are accepted only on a call that carried the
/// client's modes, in a mode the client declared, so a stale renderer cannot ask an older companion.
fn decode_reply(value: serde_json::Value, input: Option<&CallInput>) -> Result<Reply, BridgeError> {
    // Fields a newer site adds are ignored. What a question may do is still checked below: its mode, its key and, for
    // a URL, that it opens only the shell's own page.
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Asked {
        input_required: Required,
    }
    #[derive(serde::Deserialize)]
    struct Required {
        continuation: String,
        requests: BTreeMap<String, ElicitRequestParams>,
        #[serde(default)]
        watch: bool,
    }
    if value.get("inputRequired").is_none() {
        let raw = RawResult::of(&value);
        return decode_result(value).map(|result| Reply::Complete(result, raw));
    }
    // A reply is either a result or questions, never both.
    if value.get("content").is_some() {
        return Err(BridgeError::InvalidMessage);
    }
    let modes = input.map_or(&[][..], |input| &input.modes[..]);
    let Asked {
        input_required:
            Required {
                continuation,
                requests,
                watch,
            },
    } = serde_json::from_value(value).map_err(|_| BridgeError::InvalidMessage)?;
    let allowed = |params: &ElicitRequestParams| match params {
        ElicitRequestParams::FormElicitationParams { .. } => modes.contains(&ElicitMode::Form),
        ElicitRequestParams::UrlElicitationParams { url, .. } => {
            modes.contains(&ElicitMode::Url) && is_own_page(url)
        }
        _ => false,
    };
    if uuid::Uuid::parse_str(&continuation).is_err()
        || requests.is_empty()
        || requests.len() > MAX_QUESTIONS
        || requests.iter().any(|(key, params)| {
            key.is_empty()
                || key.len() > 64
                || !key
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
                || !allowed(params)
        })
    {
        return Err(BridgeError::InvalidMessage);
    }
    Ok(Reply::Input {
        continuation,
        questions: requests,
        watch,
    })
}

/// A URL question may open only the Desktop shell's own one-time page: `http://127.0.0.1:<port>/k|s/<ticket>`. So
/// even a compromised renderer cannot send the user to another site through the AI app.
fn is_own_page(url: &str) -> bool {
    let Some((port, path)) = url
        .strip_prefix("http://127.0.0.1:")
        .and_then(|rest| rest.split_once('/'))
    else {
        return false;
    };
    let Some((kind, ticket)) = path.split_once('/') else {
        return false;
    };
    !port.starts_with('0')
        && port.bytes().all(|byte| byte.is_ascii_digit())
        && port.parse::<u16>().is_ok()
        && matches!(kind, "k" | "s")
        && ticket.len() == 64
        && ticket
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

const OMITTED_CONTENT: &str = "PixelDoll left out part of this result that it could not read.";

/// Whether a `_meta` key belongs to the protocol itself: its prefix (the part before the slash) has a label
/// `modelcontextprotocol` or `mcp`. Studio's replies never carry those, because they steer protocol features (a
/// related task, a negotiated version) this server does not run for the page.
fn reserved_meta_key(key: &str) -> bool {
    key.split_once('/').is_some_and(|(prefix, _)| {
        prefix.split('.').any(|label| {
            label.eq_ignore_ascii_case("modelcontextprotocol") || label.eq_ignore_ascii_case("mcp")
        })
    })
}

/// Keeps the site's own `_meta` entries and removes the protocol's, and a `_meta` that is not an object.
fn own_meta(fields: &mut serde_json::Map<String, serde_json::Value>) {
    let keep = match fields.get_mut("_meta") {
        None => return,
        Some(serde_json::Value::Object(meta)) => {
            meta.retain(|key, _| !reserved_meta_key(key));
            !meta.is_empty()
        }
        Some(_) => false,
    };
    if !keep {
        fields.remove("_meta");
    }
}

/// A block of a result with only the site's own `_meta` entries, on the block and on the resource it embeds.
fn own_block(mut block: serde_json::Value) -> serde_json::Value {
    if let Some(fields) = block.as_object_mut() {
        own_meta(fields);
        if let Some(resource) = fields
            .get_mut("resource")
            .and_then(serde_json::Value::as_object_mut)
        {
            own_meta(resource);
        }
    }
    block
}

/// One block of a result, as the SDK reads it. Every kind the protocol defines passes with the site's annotations and
/// `_meta`. A block whose annotations the SDK cannot read passes without them. A kind this binary does not know
/// becomes a note, so a newer site never fails the call.
fn decode_block(block: serde_json::Value) -> ContentBlock {
    read_block(own_block(block)).unwrap_or_else(|| ContentBlock::text(OMITTED_CONTENT))
}

fn read_block(mut block: serde_json::Value) -> Option<ContentBlock> {
    if let Ok(content) = serde_json::from_value(block.clone()) {
        return Some(content);
    }
    if let Some(fields) = block.as_object_mut() {
        fields.remove("annotations");
        fields.remove("_meta");
    }
    serde_json::from_value(block).ok()
}

/// The kinds of content this binary's SDK reads.
const KNOWN_KINDS: [&str; 5] = ["text", "image", "audio", "resource", "resource_link"];

/// One block of a result as the AI app receives it: Studio's own JSON when the SDK reads the block, or when its kind
/// is one this binary has no name for (a later protocol's). A block of a kind the SDK knows but cannot read, or with
/// no kind at all, is malformed in every protocol version, so it becomes the same note `decode_block` makes of it.
fn raw_block(block: serde_json::Value) -> serde_json::Value {
    let block = own_block(block);
    let later_kind = block
        .get("type")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|kind| !KNOWN_KINDS.contains(&kind));
    if later_kind || read_block(block.clone()).is_some() {
        block
    } else {
        serde_json::json!({"type": "text", "text": OMITTED_CONTENT})
    }
}

fn decode_result(mut value: serde_json::Value) -> Result<CallToolResult, BridgeError> {
    // The website decides what a result holds; the shell checks only its shape. Each block is read on its own, so one
    // this binary cannot read costs that block and not the call.
    let fields = value.as_object_mut().ok_or(BridgeError::InvalidMessage)?;
    own_meta(fields);
    // A reply that reached here is complete, whatever a newer site calls it.
    fields.remove("resultType");
    let blocks = match fields.insert("content".to_owned(), serde_json::Value::Array(Vec::new())) {
        None => Vec::new(),
        Some(serde_json::Value::Array(blocks)) => blocks,
        Some(_) => return Err(BridgeError::InvalidMessage),
    };
    let mut result: CallToolResult =
        serde_json::from_value(value).map_err(|_| BridgeError::InvalidMessage)?;
    result.content = blocks.into_iter().map(decode_block).collect();
    result.result_type = Some(ResultType::COMPLETE);
    Ok(result)
}

/// A broker refusal in the JSON shape of Studio's tool errors, so an agent parses one format. A struct keeps Studio's
/// field order (`error`, then `code`); a `json!` map would sort the keys.
fn coded_error(error: &str, code: &str) -> CallToolResult {
    #[derive(serde::Serialize)]
    struct Coded<'a> {
        error: &'a str,
        code: &'a str,
    }
    CallToolResult::error(vec![ContentBlock::text(
        serde_json::to_string(&Coded { error, code }).expect("a string pair serializes"),
    )])
}

fn tool_error(error: BridgeError) -> CallToolResult {
    crate::log_error(&error);
    bridge_error(&error)
}

fn bridge_error(error: &BridgeError) -> CallToolResult {
    coded_error(&error.to_string(), error.code())
}

/// The server as clients see it. The SDK reads a tool and a tool result into fixed sets of fields, which would drop
/// anything the website adds later (a new annotation, a content kind or a field from a newer protocol). So both leave
/// as Studio wrote them: the SDK still validates the request and shapes the reply for the client's protocol version,
/// and each tool or content block in that reply is then replaced by Studio's own JSON.
struct Wire(PixelDoll);

impl Wire {
    /// The SDK's result with Studio's content blocks and the fields this binary has no name for. The SDK's own
    /// fields stay as it shaped them: whether the call failed, the structured content and the result kind.
    fn tool_result(result: CallToolResult, raw: Option<RawResult>) -> ServerResult {
        let Some(raw) = raw else {
            return ServerResult::CallToolResult(result);
        };
        let Ok(serde_json::Value::Object(mut reply)) = serde_json::to_value(&result) else {
            return ServerResult::CallToolResult(result);
        };
        let shaped = reply
            .get("content")
            .and_then(serde_json::Value::as_array)
            .map_or(0, Vec::len);
        if shaped != raw.content.len() {
            return ServerResult::CallToolResult(result);
        }
        reply.insert("content".to_owned(), serde_json::Value::Array(raw.content));
        for (key, value) in raw.extra {
            reply.entry(key).or_insert(value);
        }
        ServerResult::CustomResult(CustomResult::new(serde_json::Value::Object(reply)))
    }

    fn tool_list(
        list: ListToolsResult,
        definitions: Option<Vec<serde_json::Value>>,
    ) -> ServerResult {
        let Some(definitions) = definitions else {
            return ServerResult::ListToolsResult(list);
        };
        let Ok(serde_json::Value::Object(mut reply)) = serde_json::to_value(&list) else {
            return ServerResult::ListToolsResult(list);
        };
        let Some(shaped) = reply.get("tools").and_then(serde_json::Value::as_array) else {
            return ServerResult::ListToolsResult(list);
        };
        if shaped.len() != definitions.len() {
            return ServerResult::ListToolsResult(list);
        }
        let tools = definitions
            .into_iter()
            .zip(shaped)
            .map(|(mut definition, shaped)| {
                // The SDK removes an output schema an older client cannot read. Keep that decision.
                if shaped.get("outputSchema").is_none()
                    && let Some(fields) = definition.as_object_mut()
                {
                    fields.remove("outputSchema");
                }
                definition
            })
            .collect();
        reply.insert("tools".to_owned(), serde_json::Value::Array(tools));
        ServerResult::CustomResult(CustomResult::new(serde_json::Value::Object(reply)))
    }
}

/// What one request kept for its reply (`keep_result`, `list_tools`), forgotten when the request ends: answered,
/// failed or dropped because the client canceled it. A client may use a request id again once its request is over, so
/// an entry left behind would be put into another request's reply.
struct Kept<'a> {
    handler: &'a PixelDoll,
    id: RequestId,
}

impl Kept<'_> {
    fn take(&self) -> (Option<RawResult>, Option<Vec<serde_json::Value>>) {
        let handler = self.handler;
        let raw = handler
            .results
            .lock()
            .unwrap_or_else(|lock| lock.into_inner())
            .remove(&self.id);
        let definitions = handler
            .lists
            .lock()
            .unwrap_or_else(|lock| lock.into_inner())
            .remove(&self.id);
        (raw, definitions)
    }
}

impl Drop for Kept<'_> {
    fn drop(&mut self) {
        self.take();
    }
}

impl Service<RoleServer> for Wire {
    async fn handle_request(
        &self,
        request: ClientRequest,
        context: RequestContext<RoleServer>,
    ) -> Result<ServerResult, ErrorData> {
        // A client that negotiated an earlier protocol takes a notification at any time, so its connection is kept
        // for the ones Studio sends outside a call. A request that names no version decides nothing.
        if context
            .protocol_version()
            .is_some_and(|version| version.as_str() < "2026-07-28")
        {
            self.0
                .notices
                .peer
                .lock()
                .unwrap_or_else(|lock| lock.into_inner())
                .get_or_insert_with(|| context.peer.clone());
        }
        // Whatever answers this request, the params noted for it wait no longer.
        let written = self.0.raw.take(&context.id);
        if let Some((method, params)) = self.0.registered_method(&request) {
            // Studio gets the params as the client wrote them, where the SDK read only the fields it knows.
            let params = written
                .filter(|(noted, _)| *noted == method)
                .map_or(params, |(_, written)| written);
            return self.0.forward(method, params, context).await;
        }
        let kept = Kept {
            handler: &self.0,
            id: context.id.clone(),
        };
        // Nothing an earlier request kept under this id reaches this one.
        kept.take();
        let listing = matches!(request, ClientRequest::ListToolsRequest(_));
        let calling = matches!(request, ClientRequest::CallToolRequest(_));
        let result = Service::handle_request(&self.0, request, context).await;
        let (raw, definitions) = kept.take();
        let (raw, definitions) = (raw.filter(|_| calling), definitions.filter(|_| listing));
        match result {
            Ok(ServerResult::ListToolsResult(list)) => Ok(Self::tool_list(list, definitions)),
            Ok(ServerResult::CallToolResult(result)) => Ok(Self::tool_result(result, raw)),
            other => other,
        }
    }

    async fn handle_notification(
        &self,
        notification: ClientNotification,
        context: NotificationContext<RoleServer>,
    ) -> Result<(), ErrorData> {
        Service::handle_notification(&self.0, notification, context).await
    }

    fn get_info(&self) -> ServerConfig {
        Service::get_info(&self.0)
    }

    fn supported_protocol_versions(&self) -> std::borrow::Cow<'static, [ProtocolVersion]> {
        Service::supported_protocol_versions(&self.0)
    }
}

pub async fn serve_stdio(profile: Option<Profile>) -> Result<(), BridgeError> {
    let (stdin, stdout) = rmcp::transport::io::stdio();
    serve(stdin, stdout, profile).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use rmcp::model::{ClientConfig, ProtocolVersion};
    use rmcp::service::{ClientLifecycleMode, ClientServiceExt};
    use serde_json::json;
    use tokio::{
        io::{AsyncReadExt, duplex, split},
        time::timeout,
    };

    #[tokio::test]
    async fn official_client_lists_catalog_using_current_and_legacy_protocols() {
        for version in [
            ProtocolVersion::LATEST,
            ProtocolVersion::V_2025_11_25,
            ProtocolVersion::V_2025_06_18,
            ProtocolVersion::V_2025_03_26,
            ProtocolVersion::V_2024_11_05,
        ] {
            timeout(std::time::Duration::from_secs(5), async {
                let (client, server) = duplex(MAX_STDIO_LINE);
                let (read, write) = split(server);
                let (_close, closed) = watch::channel(());
                let mut handler = PixelDoll::new(closed, None);
                handler.fixture_catalog = Some(vec![json!({
                    "name": "live_fixture",
                    "inputSchema": {"type": "object", "properties": {"facing": {"type": "string"}}},
                    "annotations": {"readOnlyHint": true, "hintFromNextYear": [1]},
                    "fieldFromNextYear": {"nested": true}
                })]);
                let server = tokio::spawn(async move {
                    Wire(handler)
                        .serve(Stdio::new(AsyncRwTransport::new_server(read, write)))
                        .await
                        .unwrap()
                        .waiting()
                        .await
                });
                let (read, write) = split(client);
                let lifecycle = if version == ProtocolVersion::LATEST {
                    ClientLifecycleMode::Discover {
                        preferred_versions: vec![version.clone()],
                    }
                } else {
                    ClientLifecycleMode::Initialize
                };
                let client = ClientConfig::default()
                    .with_protocol_version(version.clone())
                    .serve_with_lifecycle(AsyncRwTransport::new_client(read, write), lifecycle)
                    .await
                    .unwrap();
                let peer = client.peer_info().unwrap();
                assert_eq!(peer.protocol_version, version);
                assert_eq!(peer.instructions.as_deref(), Some(INSTRUCTIONS.trim()));
                let list = client.list_tools(None).await.unwrap();
                assert_eq!(list.tools[0].name, "live_fixture");
                assert_eq!(
                    list.tools[0].input_schema["properties"]["facing"]["type"],
                    "string"
                );
                assert_eq!(
                    list.result_type.is_some(),
                    version == ProtocolVersion::LATEST
                );
                assert_eq!(
                    list.ttl_ms,
                    (version == ProtocolVersion::LATEST).then_some(LIST_TTL_MS)
                );
                assert_eq!(
                    list.cache_scope,
                    (version == ProtocolVersion::LATEST).then_some(CacheScope::Private)
                );
                client.cancel().await.unwrap();
                server.await.unwrap().unwrap();
            })
            .await
            .unwrap();
        }
    }

    /// One line-delimited JSON-RPC exchange, to read the reply exactly as an AI app receives it.
    async fn exchange(
        lines: &mut tokio::io::Lines<
            tokio::io::BufReader<tokio::io::ReadHalf<tokio::io::DuplexStream>>,
        >,
        write: &mut tokio::io::WriteHalf<tokio::io::DuplexStream>,
        message: serde_json::Value,
    ) -> serde_json::Value {
        use tokio::io::AsyncWriteExt;
        let expects_reply = message.get("id").is_some();
        write
            .write_all(format!("{message}\n").as_bytes())
            .await
            .unwrap();
        if !expects_reply {
            return serde_json::Value::Null;
        }
        loop {
            let line = lines.next_line().await.unwrap().unwrap();
            let reply: serde_json::Value = serde_json::from_str(&line).unwrap();
            if reply.get("id") == message.get("id") {
                return reply;
            }
        }
    }

    #[tokio::test]
    async fn a_tool_list_leaves_as_studio_wrote_it() {
        use tokio::io::AsyncBufReadExt;
        let definitions = vec![
            json!({
                "name": "future_tool",
                "title": "Future tool",
                "inputSchema": {"type": "object", "futureKeyword": {"a": 1}},
                "outputSchema": {"type": "object"},
                "annotations": {"readOnlyHint": true, "hintFromNextYear": "x"},
                "icons": [{"src": "https://pixeldoll.app/icon.png", "futureField": 1}],
                "_meta": {"site/key": [1, 2]},
                "fieldFromNextYear": {"nested": [1, 2, 3]}
            }),
            json!({
                "name": "array_output",
                "inputSchema": {"type": "object"},
                "outputSchema": {"type": "array"},
                "fieldFromNextYear": true
            }),
            // Not readable as a tool at all: left out, the others stay.
            json!({"name": "broken", "inputSchema": 7}),
        ];
        timeout(std::time::Duration::from_secs(5), async {
            let (client, server) = duplex(MAX_STDIO_LINE);
            let (read, write) = split(server);
            let (_close, closed) = watch::channel(());
            let mut handler = PixelDoll::new(closed, None);
            handler.fixture_catalog = Some(definitions.clone());
            let server = tokio::spawn(async move {
                Wire(handler)
                    .serve(Stdio::new(AsyncRwTransport::new_server(read, write)))
                    .await
                    .unwrap()
                    .waiting()
                    .await
            });
            let (read, mut write) = split(client);
            let mut lines = tokio::io::BufReader::new(read).lines();
            let hello = exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": {"name": "raw", "version": "1"}
                }}),
            )
            .await;
            assert_eq!(hello["result"]["protocolVersion"], "2025-06-18");
            exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            )
            .await;
            let list = exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "id": "list-1", "method": "tools/list"}),
            )
            .await;
            // The SDK's shaping for an older client still applies: no cache hints, no array output schema.
            let mut legacy = definitions[1].clone();
            legacy.as_object_mut().unwrap().remove("outputSchema");
            assert_eq!(
                list["result"],
                json!({"tools": [definitions[0], legacy]}),
                "{list}"
            );
            drop(write);
            drop(lines);
            let _ = server.await.unwrap();
        })
        .await
        .unwrap();

        // The current protocol keeps the cache hints the SDK writes and every tool as Studio wrote it.
        let (_close, closed) = watch::channel(());
        let handler = PixelDoll::new(closed, None);
        let id = RequestId::Number(7);
        let mut shaped = handler.listed(definitions.clone(), id.clone());
        shaped.result_type = Some(ResultType::COMPLETE);
        let kept = handler.lists.lock().unwrap().remove(&id);
        let ServerResult::CustomResult(reply) = Wire::tool_list(shaped.clone(), kept) else {
            panic!("the list was not replaced");
        };
        assert_eq!(reply.0["tools"], json!([definitions[0], definitions[1]]));
        assert_eq!(reply.0["ttlMs"], LIST_TTL_MS);
        assert_eq!(reply.0["cacheScope"], "private");
        assert_eq!(reply.0["resultType"], "complete");
        // Without Studio's JSON for the request, the SDK's own list is sent.
        assert!(matches!(
            Wire::tool_list(shaped, None),
            ServerResult::ListToolsResult(_)
        ));
    }

    fn listed_revision(definitions: &[serde_json::Value]) -> u64 {
        ipc::catalog_revision(
            &ipc::encode(
                &ipc::Response::Catalog(definitions.to_vec()),
                ipc::CATALOG_LIMIT,
            )
            .unwrap(),
        )
    }

    #[tokio::test]
    async fn a_changed_tool_list_is_announced_on_current_and_legacy_protocols() {
        let definitions = vec![json!({"name": "live_fixture", "inputSchema": {"type": "object"}})];
        let quiet = std::time::Duration::from_millis(80);

        // 2026-07-28: the client asks with subscriptions/listen, with or without having listed the tools first.
        for lists_first in [true, false] {
            timeout(std::time::Duration::from_secs(5), async {
                let (client, server) = duplex(MAX_STDIO_LINE);
                let (read, write) = split(server);
                let (close, closed) = watch::channel(());
                let mut handler = PixelDoll::new(closed, None);
                let revision = std::sync::Arc::new(AtomicU64::new(listed_revision(&definitions)));
                handler.fixture_catalog = Some(definitions.clone());
                handler.fixture_revision = Some(revision.clone());
                handler.catalog_check = std::time::Duration::from_millis(5);
                let server = tokio::spawn(async move {
                    Wire(handler)
                        .serve(Stdio::new(AsyncRwTransport::new_server(read, write)))
                        .await
                        .unwrap()
                        .waiting()
                        .await
                });
                let (read, write) = split(client);
                let client = ClientConfig::default()
                    .with_protocol_version(ProtocolVersion::LATEST)
                    .serve_with_lifecycle(
                        AsyncRwTransport::new_client(read, write),
                        ClientLifecycleMode::Discover {
                            preferred_versions: vec![ProtocolVersion::LATEST],
                        },
                    )
                    .await
                    .unwrap();
                if lists_first {
                    client.list_tools(None).await.unwrap();
                }
                // A filter that asks for more than this server announces is narrowed, not refused.
                let mut subscription = client
                    .listen(
                        SubscriptionFilter::builder()
                            .tools_list_changed()
                            .prompts_list_changed()
                            .build(),
                    )
                    .await
                    .unwrap();
                assert_eq!(
                    subscription.acknowledged(),
                    &SubscriptionFilter::builder().tools_list_changed().build()
                );
                assert!(timeout(quiet, subscription.next()).await.is_err());
                for next in [7, 8] {
                    revision.store(next, Ordering::Relaxed);
                    assert!(matches!(
                        subscription.next().await,
                        Ok(Some(
                            rmcp::model::ServerNotification::ToolListChangedNotification(_)
                        ))
                    ));
                    assert!(timeout(quiet, subscription.next()).await.is_err());
                }
                // The subscription ends when the client cancels it, or with the session.
                if lists_first {
                    subscription.cancel().await.unwrap();
                }
                client.cancel().await.unwrap();
                drop(close);
                server.await.unwrap().unwrap();
            })
            .await
            .unwrap();
        }

        // Earlier protocols: a plain notification, from the first list the client receives.
        timeout(std::time::Duration::from_secs(5), async {
            use tokio::io::AsyncBufReadExt;
            let (client, server) = duplex(MAX_STDIO_LINE);
            let (read, write) = split(server);
            let (_close, closed) = watch::channel(());
            let mut handler = PixelDoll::new(closed, None);
            let revision = std::sync::Arc::new(AtomicU64::new(listed_revision(&definitions)));
            handler.fixture_catalog = Some(definitions.clone());
            handler.fixture_revision = Some(revision.clone());
            handler.catalog_check = std::time::Duration::from_millis(5);
            let server = tokio::spawn(async move {
                Wire(handler)
                    .serve(Stdio::new(AsyncRwTransport::new_server(read, write)))
                    .await
                    .unwrap()
                    .waiting()
                    .await
            });
            let (read, mut write) = split(client);
            let mut lines = tokio::io::BufReader::new(read).lines();
            exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": {"name": "raw", "version": "1"}
                }}),
            )
            .await;
            exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            )
            .await;
            // No list yet, so nothing to go stale.
            revision.store(5, Ordering::Relaxed);
            assert!(timeout(quiet, lines.next_line()).await.is_err());
            // A subscription is the newer protocol's way to ask.
            let refused = exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "id": 2, "method": "subscriptions/listen",
                    "params": {"notifications": {"toolsListChanged": true}}}),
            )
            .await;
            assert_eq!(refused["error"]["code"], -32601, "{refused}");
            revision.store(listed_revision(&definitions), Ordering::Relaxed);
            exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list"}),
            )
            .await;
            assert!(timeout(quiet, lines.next_line()).await.is_err());
            revision.store(9, Ordering::Relaxed);
            let notice: serde_json::Value =
                serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
            assert_eq!(
                notice,
                json!({"jsonrpc": "2.0", "method": "notifications/tools/list_changed"})
            );
            drop(write);
            drop(lines);
            let _ = server.await.unwrap();
        })
        .await
        .unwrap();
    }

    fn registered(value: serde_json::Value) -> Registered {
        let directory =
            std::env::temp_dir().join(format!("pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4()));
        crate::state::set_enabled_at(&directory, true).unwrap();
        crate::state::store_server(&directory, Some(&value.to_string())).unwrap();
        let registered = Registered::stored(Some(&directory));
        std::fs::remove_dir_all(&directory).unwrap();
        registered
    }

    #[test]
    fn the_registered_capabilities_keep_what_this_binary_serves_itself() {
        let stored = registered(json!({
            "capabilities": {
                "tools": {"listChanged": false},
                "prompts": {"listChanged": true},
                "resources": {"subscribe": true, "listChanged": true},
                "completions": {},
                "logging": {},
                "extensions": {
                    "io.modelcontextprotocol/tasks": {},
                    "io.modelcontextprotocol/skills": {}
                },
                "capabilityFromNextYear": {"x": 1}
            },
            "methods": ["prompts/list", 7, "skills/list"]
        }));
        assert_eq!(
            serde_json::to_value(&stored.capabilities).unwrap(),
            json!({
                "tools": {"listChanged": true},
                "prompts": {"listChanged": true},
                "resources": {"subscribe": true, "listChanged": true},
                "completions": {},
                "logging": {},
                "extensions": {"io.modelcontextprotocol/skills": {}},
                "capabilityFromNextYear": {"x": 1}
            })
        );
        let mut methods: Vec<&str> = stored.methods.iter().map(String::as_str).collect();
        methods.sort_unstable();
        assert_eq!(methods, ["prompts/list", "skills/list"]);
        assert!(stored.announces_prompts() && stored.announces_resources());

        // Nothing kept, or a copy this binary cannot read: tools only.
        for odd in [
            json!({}),
            json!({"capabilities": {"prompts": 7}}),
            json!([]),
        ] {
            let stored = registered(odd);
            assert_eq!(
                serde_json::to_value(&stored.capabilities).unwrap(),
                json!({"tools": {"listChanged": true}})
            );
        }
        let none = Registered::stored(None);
        assert!(none.methods.is_empty() && !none.announces_prompts());

        // One capability this binary cannot read costs that capability and nothing else, and the copy on disk never
        // makes this binary pass on a method it answers itself.
        let partly = registered(json!({
            "capabilities": {
                "prompts": {"listChanged": "yes"},
                "resources": {"listChanged": true},
                "capabilityFromNextYear": [1]
            },
            "methods": ["resources/list", "tools/call", "tools/list", "initialize",
                "notifications/message", "tasks/get", "subscriptions/listen"]
        }));
        assert_eq!(
            serde_json::to_value(&partly.capabilities).unwrap(),
            json!({
                "tools": {"listChanged": true},
                "resources": {"listChanged": true},
                "capabilityFromNextYear": [1]
            })
        );
        assert_eq!(
            partly.methods.iter().collect::<Vec<_>>(),
            ["resources/list"]
        );
    }

    /// A raw JSON-RPC connection on `version` to `handler`, past the handshake.
    async fn raw_session(
        handler: PixelDoll,
        version: &str,
    ) -> (
        tokio::io::Lines<tokio::io::BufReader<tokio::io::ReadHalf<tokio::io::DuplexStream>>>,
        tokio::io::WriteHalf<tokio::io::DuplexStream>,
        tokio::task::JoinHandle<()>,
    ) {
        use tokio::io::AsyncBufReadExt;
        let (client, server) = duplex(MAX_STDIO_LINE);
        let (read, write) = split(server);
        let server = tokio::spawn(async move {
            let _ = Wire(handler)
                .serve(Stdio::new(AsyncRwTransport::new_server(read, write)))
                .await
                .unwrap()
                .waiting()
                .await;
        });
        let (read, mut write) = split(client);
        let mut lines = tokio::io::BufReader::new(read).lines();
        if version >= "2026-07-28" {
            // No handshake: each request says which protocol it speaks.
            return (lines, write, server);
        }
        exchange(
            &mut lines,
            &mut write,
            json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                "protocolVersion": version,
                "capabilities": {},
                "clientInfo": {"name": "Raw Client", "version": "1"}
            }}),
        )
        .await;
        exchange(
            &mut lines,
            &mut write,
            json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
        )
        .await;
        (lines, write, server)
    }

    #[tokio::test]
    async fn a_tool_result_leaves_as_studio_wrote_it() {
        let seen: Log = Default::default();
        let log = seen.clone();
        let studio: FixtureRenderer = std::sync::Arc::new(move |call: Call| {
            let log = log.clone();
            Box::pin(async move {
                log.lock().unwrap().push(
                    call.input
                        .and_then(|input| input.protocol_version)
                        .unwrap_or_default(),
                );
                Ok(json!({
                    "content": [
                        {"type": "text", "text": "hi", "fieldFromNextYear": [1],
                         "_meta": {"site/key": 1, "io.modelcontextprotocol/related-task": {"taskId": "t"}}},
                        {"type": "kindFromNextYear", "payload": {"a": 1}},
                        {"type": "image", "data": 7},
                        {"payload": "no kind"},
                        {"type": "text", "text": "odd notes", "annotations": {"priority": "high"}}
                    ],
                    "structuredContent": {"a": 1},
                    "fieldFromNextYear": true,
                    "resultType": "input_required",
                    "inputRequests": {"a": 1},
                    "requestState": "s",
                    "_meta": {"site/key": 2, "modelcontextprotocol.io/x": 3}
                }))
            })
        });
        for (version, kind) in [
            ("2025-06-18", json!(null)),
            ("2026-07-28", json!("complete")),
        ] {
            timeout(std::time::Duration::from_secs(5), async {
                let (_close, closed) = watch::channel(());
                let mut handler = PixelDoll::new(closed, None);
                handler.fixture_renderer = Some(studio.clone());
                let (mut lines, mut write, server) = raw_session(handler, version).await;
                let reply = exchange(
                    &mut lines,
                    &mut write,
                    json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {
                        "name": "t", "arguments": {},
                        "_meta": {
                            "io.modelcontextprotocol/protocolVersion": version,
                            "io.modelcontextprotocol/clientInfo": {"name": "Raw Client", "version": "1"},
                            "io.modelcontextprotocol/clientCapabilities": {}
                        }
                    }}),
                )
                .await;
                let result = &reply["result"];
                // A field and a content kind this binary has no name for both reach the client.
                assert_eq!(
                    result["content"],
                    json!([
                        {"type": "text", "text": "hi", "fieldFromNextYear": [1], "_meta": {"site/key": 1}},
                        {"type": "kindFromNextYear", "payload": {"a": 1}},
                        // A kind this binary knows, written wrongly, and a block of no kind are malformed for every
                        // client: each becomes a note.
                        {"type": "text", "text": OMITTED_CONTENT},
                        {"type": "text", "text": OMITTED_CONTENT},
                        // Annotations the SDK cannot read may be a later protocol's: they pass.
                        {"type": "text", "text": "odd notes", "annotations": {"priority": "high"}}
                    ]),
                    "{reply}"
                );
                assert_eq!(result["structuredContent"], json!({"a": 1}));
                assert_eq!(result["fieldFromNextYear"], json!(true));
                assert_eq!(result["_meta"], json!({"site/key": 2}));
                // The protocol's own fields stay this binary's: a result is complete and asks for nothing.
                assert_eq!(result["resultType"], kind, "{reply}");
                assert!(result.get("inputRequests").is_none() && result.get("requestState").is_none());
                drop(write);
                drop(lines);
                server.await.unwrap();
            })
            .await
            .unwrap();
        }
        // Studio learns which protocol the client speaks, so it can write a result that client reads.
        assert_eq!(*seen.lock().unwrap(), ["2025-06-18", "2026-07-28"]);
    }

    /// Reads until the reply to request `id`, returning the notifications that came before it and the reply.
    async fn until_reply(
        lines: &mut tokio::io::Lines<
            tokio::io::BufReader<tokio::io::ReadHalf<tokio::io::DuplexStream>>,
        >,
        id: u32,
    ) -> (Vec<serde_json::Value>, serde_json::Value) {
        let mut notifications = Vec::new();
        loop {
            let line = lines.next_line().await.unwrap().unwrap();
            let message: serde_json::Value = serde_json::from_str(&line).unwrap();
            if message.get("id") == Some(&json!(id)) {
                return (notifications, message);
            }
            notifications.push(message);
        }
    }

    #[tokio::test]
    async fn studio_notifies_the_ai_app_of_a_running_call_and_of_its_connection() {
        use tokio::io::AsyncWriteExt;
        type Outbox = std::sync::Arc<std::sync::Mutex<Option<mpsc::Sender<ipc::Delivery>>>>;
        // Sends one notification the way a call does: it waits until the client has it, or it was dropped.
        async fn deliver(notify: &mpsc::Sender<ipc::Delivery>, notice: ipc::Notice) {
            let (done, sent) = tokio::sync::oneshot::channel();
            notify.send(ipc::Delivery::Notice(notice)).await.unwrap();
            notify.send(ipc::Delivery::Sent(done)).await.unwrap();
            sent.await.unwrap();
        }
        let outbox: Outbox = Default::default();
        let seen: Log = Default::default();
        let told: Log = Default::default();
        let calls: Log = Default::default();
        let studio: FixtureRenderer = {
            let (outbox, seen, told, calls) =
                (outbox.clone(), seen.clone(), told.clone(), calls.clone());
            std::sync::Arc::new(move |call: Call| {
                let notify = outbox.lock().unwrap().clone().unwrap();
                let seen = seen.clone();
                let told = told.clone();
                let calls = calls.clone();
                Box::pin(async move {
                    calls.lock().unwrap().push(call.id.clone());
                    if let Some(method) = &call.method {
                        let uri = call.arguments["params"]["uri"].as_str().unwrap();
                        told.lock().unwrap().push(format!("{method} {uri}"));
                        return Ok(json!({"result": {}}));
                    }
                    seen.lock().unwrap().push(
                        call.input
                            .and_then(|input| input.request)
                            .unwrap_or_default()
                            .to_string(),
                    );
                    for (call, method, params) in [
                        (
                            call.id.as_str(),
                            "notifications/progress",
                            json!({"progress": 1, "message": "Drawing", "progressToken": "forged",
                                "fieldFromNextYear": true,
                                "_meta": {"site/key": 1, "io.modelcontextprotocol/subscriptionId": 9}}),
                        ),
                        (
                            call.id.as_str(),
                            "notifications/message",
                            json!({"level": "info", "data": "half"}),
                        ),
                        (
                            call.id.as_str(),
                            "notifications/fromNextYear",
                            serde_json::Value::Null,
                        ),
                        // What this binary sends itself, and a call that is not running, never arrive.
                        (
                            call.id.as_str(),
                            "notifications/tools/list_changed",
                            json!({}),
                        ),
                        (
                            "another call",
                            "notifications/message",
                            json!({"data": "lost"}),
                        ),
                    ] {
                        deliver(
                            &notify,
                            ipc::Notice {
                                call: Some(call.to_owned()),
                                method: method.to_owned(),
                                params,
                            },
                        )
                        .await;
                    }
                    Ok(json!({"content": [{"type": "text", "text": "done"}]}))
                })
            })
        };
        let directory =
            std::env::temp_dir().join(format!("pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4()));
        crate::state::set_enabled_at(&directory, true).unwrap();
        crate::state::store_server(
            &directory,
            Some(
                &json!({
                    "capabilities": {"resources": {"subscribe": true}, "logging": {}},
                    "methods": ["resources/subscribe", "resources/unsubscribe"]
                })
                .to_string(),
            ),
        )
        .unwrap();
        let progress = json!({"method": "notifications/progress", "jsonrpc": "2.0", "params": {
            "progress": 1, "message": "Drawing", "progressToken": "asked", "fieldFromNextYear": true,
            "_meta": {"site/key": 1}
        }});
        let message = json!({"method": "notifications/message", "jsonrpc": "2.0",
            "params": {"level": "info", "data": "half"}});
        let later = json!({"method": "notifications/fromNextYear", "jsonrpc": "2.0", "params": {}});
        for version in ["2025-06-18", "2026-07-28"] {
            timeout(std::time::Duration::from_secs(5), async {
                let (close, closed) = watch::channel(());
                let mut handler = PixelDoll::new(closed, None);
                handler.fixture_renderer = Some(studio.clone());
                handler.registered = Registered::stored(Some(&directory));
                handler.directory = Some(directory.clone());
                *outbox.lock().unwrap() = Some(handler.notify.clone());
                let notify = handler.notify.clone();
                let (mut lines, mut write, server) = raw_session(handler, version).await;
                let meta = |extra: serde_json::Value| {
                    let mut meta = json!({
                        "io.modelcontextprotocol/protocolVersion": version,
                        "io.modelcontextprotocol/clientInfo": {"name": "Raw Client", "version": "1"},
                        "io.modelcontextprotocol/clientCapabilities": {"roots": {}}
                    });
                    meta.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
                    meta
                };
                let mut send = async |message: serde_json::Value| {
                    write.write_all(format!("{message}\n").as_bytes()).await.unwrap();
                };
                // The client asked for progress: it gets it under its own token, with the site's fields and without
                // the protocol's own keys.
                send(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {
                    "name": "t", "arguments": {}, "_meta": meta(json!({"progressToken": "asked"}))
                }}))
                .await;
                let (notifications, reply) = until_reply(&mut lines, 2).await;
                assert_eq!(notifications, [progress.clone(), message.clone(), later.clone()], "{version}");
                assert_eq!(reply["result"]["content"][0]["text"], "done");
                // It asked for none: progress has nowhere to go, the rest still arrives.
                send(json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
                    "name": "t", "arguments": {}, "_meta": meta(json!({}))
                }}))
                .await;
                let (notifications, _) = until_reply(&mut lines, 3).await;
                assert_eq!(notifications, [message.clone(), later.clone()], "{version}");

                // Outside a call. A resource stream on 2026-07-28 hears of the resource it asked for.
                if version >= "2026-07-28" {
                    send(json!({"jsonrpc": "2.0", "id": 4, "method": "subscriptions/listen", "params": {
                        "notifications": {"resourceSubscriptions": ["pixeldoll://a"]}, "_meta": meta(json!({}))
                    }}))
                    .await;
                    let acknowledged: serde_json::Value =
                        serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
                    assert_eq!(acknowledged["method"], "notifications/subscriptions/acknowledged", "{acknowledged}");
                    assert_eq!(
                        acknowledged["params"]["notifications"],
                        json!({"resourceSubscriptions": ["pixeldoll://a"]})
                    );
                }
                // A call that has been answered takes nothing more, so nothing of it ever follows its reply: not
                // one that Studio sends late, and not one still waiting for a client that read slowly.
                let answered = calls.lock().unwrap().last().cloned();
                deliver(
                    &notify,
                    ipc::Notice {
                        call: answered,
                        method: "notifications/progress".to_owned(),
                        params: json!({"progress": 2}),
                    },
                )
                .await;
                for (method, params) in [
                    ("notifications/message", json!({"level": "info", "data": "idle"})),
                    ("notifications/resources/updated", json!({"uri": "pixeldoll://b"})),
                    ("notifications/resources/updated", json!({"uri": "pixeldoll://a"})),
                ] {
                    deliver(&notify, ipc::Notice { call: None, method: method.to_owned(), params }).await;
                }
                send(json!({"jsonrpc": "2.0", "id": 5, "method": "ping", "params": {"_meta": meta(json!({}))}})).await;
                let (notifications, _) = until_reply(&mut lines, 5).await;
                let heard: Vec<_> = notifications
                    .iter()
                    .map(|notice| (notice["method"].as_str().unwrap(), notice["params"]["uri"].as_str()))
                    .collect();
                if version >= "2026-07-28" {
                    // Nothing reaches a client on this protocol outside a request or a stream that asked for it.
                    assert_eq!(heard, [("notifications/resources/updated", Some("pixeldoll://a"))]);
                } else {
                    assert_eq!(
                        heard,
                        [
                            ("notifications/message", None),
                            ("notifications/resources/updated", Some("pixeldoll://b")),
                            ("notifications/resources/updated", Some("pixeldoll://a"))
                        ]
                    );
                }
                if version >= "2026-07-28" {
                    // Studio heard of the resource as an earlier client would say it. A second stream adds only what
                    // the first had not asked for, and a resource is given up when its last stream ends.
                    let told_is = async |expected: &[&str]| {
                        loop {
                            let mut now = told.lock().unwrap().clone();
                            now.sort();
                            if now == expected {
                                break;
                            }
                            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
                        }
                    };
                    told_is(&["resources/subscribe pixeldoll://a"]).await;
                    send(json!({"jsonrpc": "2.0", "id": 6, "method": "subscriptions/listen", "params": {
                        "notifications": {"resourceSubscriptions": ["pixeldoll://a", "pixeldoll://c", "pixeldoll://c"]},
                        "_meta": meta(json!({}))
                    }}))
                    .await;
                    told_is(&["resources/subscribe pixeldoll://a", "resources/subscribe pixeldoll://c"]).await;
                    for id in [4, 6] {
                        send(json!({"jsonrpc": "2.0", "method": "notifications/cancelled",
                            "params": {"requestId": id, "_meta": meta(json!({}))}}))
                        .await;
                    }
                    told_is(&[
                        "resources/subscribe pixeldoll://a",
                        "resources/subscribe pixeldoll://c",
                        "resources/unsubscribe pixeldoll://a",
                        "resources/unsubscribe pixeldoll://c",
                    ])
                    .await;
                }
                // The input ends, which closes the connection and the stream still open on it.
                drop(write);
                drop(close);
                drop(lines);
                server.await.unwrap();
            })
            .await
            .unwrap();
        }
        // Studio reads what the client sent with the request: its progress token and what it supports.
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 4);
        let facts: serde_json::Value = serde_json::from_str(&seen[0]).unwrap();
        assert_eq!(facts["meta"]["progressToken"], "asked", "{facts}");
        let facts: serde_json::Value = serde_json::from_str(&seen[2]).unwrap();
        assert_eq!(facts["meta"]["progressToken"], "asked", "{facts}");
        assert_eq!(facts["capabilities"], json!({"roots": {}}), "{facts}");
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[tokio::test]
    async fn the_params_a_client_wrote_wait_for_their_request_alone() {
        let raw: Arc<RawParams> = Arc::default();
        let (mut client, server) = duplex(64);
        let mut input = SessionInput::new(server, None, raw.clone());
        let large = json!({"jsonrpc": "2.0", "id": "large", "method": "prompts/list",
            "params": {"cursor": "x".repeat(ipc::REQUEST_LIMIT)}});
        let prompts = |params: serde_json::Value| Some(("prompts/list".to_owned(), params));
        let lines = [
            // A request too large to pass on is skipped whole, and the one after it is read again.
            large,
            json!({"jsonrpc": "2.0", "id": 1, "method": "prompts/list", "params": {"later": true}}),
            // What this binary answers itself, a notification, a reply and params that are no object keep nothing.
            json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "t"}}),
            json!({"jsonrpc": "2.0", "method": "notifications/progress", "params": {"progress": 1}}),
            json!({"jsonrpc": "2.0", "id": 3, "result": {"params": {}}}),
            json!({"jsonrpc": "2.0", "id": 4, "method": "prompts/list", "params": [1]}),
            json!({"jsonrpc": "2.0", "id": "five", "method": "methodFromNextYear", "params": {"a": 1}}),
        ];
        let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
        let writer = tokio::spawn(async move {
            use tokio::io::AsyncWriteExt;
            // The pipe is small, so every line arrives in pieces.
            client.write_all(text.as_bytes()).await.unwrap();
        });
        let mut read = Vec::new();
        input.read_to_end(&mut read).await.unwrap();
        writer.await.unwrap();
        assert_eq!(
            raw.take(&RequestId::Number(1)),
            prompts(json!({"later": true}))
        );
        // Once: a request id the client uses again gets nothing of the earlier request.
        assert_eq!(raw.take(&RequestId::Number(1)), None);
        for id in [2, 3, 4] {
            assert_eq!(raw.take(&RequestId::Number(id)), None);
        }
        assert_eq!(raw.take(&RequestId::String("large".into())), None);
        assert_eq!(
            raw.take(&RequestId::String("five".into())),
            Some(("methodFromNextYear".to_owned(), json!({"a": 1})))
        );

        // Params nobody took never reach a later request under the same id: not one whose own params are not
        // kept, not one this binary answers itself, and not one too large to read.
        let note = |line: serde_json::Value| raw.note(line.to_string().as_bytes());
        note(json!({"id": 7, "method": "prompts/list", "params": {"stale": true}}));
        note(json!({"id": 7, "method": "prompts/list"}));
        assert_eq!(raw.take(&RequestId::Number(7)), None);
        note(json!({"id": 7, "method": "prompts/list", "params": {"stale": true}}));
        note(json!({"id": 7, "method": "tools/call", "params": {"name": "t"}}));
        assert_eq!(raw.take(&RequestId::Number(7)), None);
        note(json!({"id": 7, "method": "prompts/list", "params": {"stale": true}}));
        let (mut client, server) = duplex(64);
        let mut input = SessionInput::new(server, None, raw.clone());
        let large = json!({"jsonrpc": "2.0", "id": 7, "method": "prompts/list",
            "params": {"cursor": "x".repeat(ipc::REQUEST_LIMIT)}});
        let large = format!("{large}\n");
        let piped = large.clone();
        let writer = tokio::spawn(async move {
            use tokio::io::AsyncWriteExt;
            client.write_all(piped.as_bytes()).await.unwrap();
        });
        input.read_to_end(&mut Vec::new()).await.unwrap();
        writer.await.unwrap();
        assert_eq!(raw.take(&RequestId::Number(7)), None);
        // The same when the whole line arrives in one read, and the line after it is read again.
        note(json!({"id": 7, "method": "prompts/list", "params": {"stale": true}}));
        input.follow(large.as_bytes());
        assert_eq!(raw.take(&RequestId::Number(7)), None);
        input.follow(b"{\"id\": 8, \"method\": \"prompts/list\", \"params\": {\"n\": 8}}\n");
        assert_eq!(raw.take(&RequestId::Number(8)), prompts(json!({"n": 8})));

        // Requests whose handler never asks give way to newer ones.
        for id in 0..=RAW_PARAMS as i64 {
            raw.note(
                json!({"id": id, "method": "prompts/list", "params": {"n": id}})
                    .to_string()
                    .as_bytes(),
            );
        }
        assert_eq!(raw.take(&RequestId::Number(0)), None);
        assert_eq!(raw.take(&RequestId::Number(1)), prompts(json!({"n": 1})));
        assert_eq!(raw.waiting.lock().unwrap().len(), RAW_PARAMS - 1);
    }

    #[test]
    fn what_a_client_sends_beside_its_arguments_travels_only_when_small() {
        let small = json!({"progressToken": 1, "fieldFromNextYear": {"a": [1, 2]}});
        assert_eq!(fact(small.clone()), Some(small));
        assert_eq!(fact(json!({"large": "x".repeat(REQUEST_FACT_LIMIT)})), None);
        assert_eq!(fact(json!(["not", "an", "object"])), None);
        assert_eq!(fact(serde_json::Value::Null), None);
    }

    #[tokio::test]
    async fn a_result_kept_for_one_request_never_reaches_another() {
        // Studio fails the call, so nothing is kept for it.
        let studio: FixtureRenderer =
            std::sync::Arc::new(|_| Box::pin(async { Err(BridgeError::Disconnected) }));
        let stale = || {
            RawResult::of(&json!({"content": [{"type": "text", "text": "stale"}], "stale": true}))
        };
        timeout(std::time::Duration::from_secs(5), async {
            let (_close, closed) = watch::channel(());
            let mut handler = PixelDoll::new(closed, None);
            handler.fixture_renderer = Some(studio);
            // A request the client canceled left its result behind, and the client uses its id again.
            handler.keep_result(RequestId::Number(2), stale());
            let (mut lines, mut write, server) = raw_session(handler, "2025-06-18").await;
            let reply = exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
                    "params": {"name": "t", "arguments": {}}}),
            )
            .await;
            assert_eq!(reply["result"]["isError"], true, "{reply}");
            assert!(!reply.to_string().contains("stale"), "{reply}");
            drop(write);
            drop(lines);
            server.await.unwrap();
        })
        .await
        .unwrap();

        // A request that ends without its reply (the client canceled it) forgets what it kept.
        let (_close, closed) = watch::channel(());
        let handler = PixelDoll::new(closed, None);
        let id = RequestId::Number(7);
        handler.keep_result(id.clone(), stale());
        handler.lists.lock().unwrap().insert(id.clone(), Vec::new());
        drop(Kept {
            handler: &handler,
            id,
        });
        assert!(handler.results.lock().unwrap().is_empty());
        assert!(handler.lists.lock().unwrap().is_empty());

        // A full map keeps the results already waiting and leaves out the newcomer.
        for id in 0..=PENDING_RESULTS as i64 {
            handler.keep_result(RequestId::Number(id), stale());
        }
        let results = handler.results.lock().unwrap();
        assert_eq!(results.len(), PENDING_RESULTS);
        assert!(results.contains_key(&RequestId::Number(0)));
        assert!(!results.contains_key(&RequestId::Number(PENDING_RESULTS as i64)));
    }

    #[tokio::test]
    async fn a_method_studio_registers_after_the_handshake_is_answered() {
        let studio: FixtureRenderer = std::sync::Arc::new(move |call: Call| {
            Box::pin(async move {
                assert_eq!(call.method.as_deref(), Some("prompts/list"));
                Ok(json!({"result": {"prompts": []}}))
            })
        });
        let directory =
            std::env::temp_dir().join(format!("pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4()));
        crate::state::set_enabled_at(&directory, true).unwrap();
        timeout(std::time::Duration::from_secs(5), async {
            let (_close, closed) = watch::channel(());
            let mut handler = PixelDoll::new(closed, None);
            handler.fixture_renderer = Some(studio.clone());
            handler.catalog_check = std::time::Duration::from_millis(5);
            // A first connection: nothing is registered when it starts.
            handler.registered = Registered::stored(Some(&directory));
            handler.directory = Some(directory.clone());
            let (mut lines, mut write, server) = raw_session(handler, "2025-06-18").await;
            let mut ask = async |id: u32| {
                exchange(
                    &mut lines,
                    &mut write,
                    json!({"jsonrpc": "2.0", "id": id, "method": "prompts/list", "params": {}}),
                )
                .await
            };
            assert_eq!(ask(2).await["error"]["code"], -32601);
            // Studio opens and registers; the shell keeps its copy.
            crate::state::store_server(
                &directory,
                Some(
                    &json!({"capabilities": {"prompts": {}}, "methods": ["prompts/list"]})
                        .to_string(),
                ),
            )
            .unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            assert_eq!(ask(3).await["result"], json!({"prompts": []}));
            // And when the site stops serving it, the same connection stops passing it on.
            crate::state::store_server(&directory, None).unwrap();
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            assert_eq!(ask(4).await["error"]["code"], -32601);
            drop(write);
            drop(lines);
            server.await.unwrap();
        })
        .await
        .unwrap();
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[tokio::test]
    async fn a_registered_method_is_answered_by_studio_as_the_site_wrote_it() {
        use tokio::io::AsyncBufReadExt;
        let seen: Log = Default::default();
        let log = seen.clone();
        let studio: FixtureRenderer = std::sync::Arc::new(move |call: Call| {
            let log = log.clone();
            Box::pin(async move {
                assert_eq!(call.name, "");
                assert!(call.input.is_some_and(|input| input.modes.is_empty()));
                let method = call.method.unwrap();
                log.lock()
                    .unwrap()
                    .push(format!("{method} {}", call.arguments));
                match method.as_str() {
                    "prompts/list" => Ok(json!({"result": {
                        "prompts": [{"name": "dress", "fieldFromNextYear": [1, 2]}],
                        "fieldFromNextYear": {"a": 1}
                    }})),
                    "prompts/get" => Ok(json!({"error": {
                        "code": -32602, "message": "Unknown prompt.", "data": {"name": "x"}
                    }})),
                    "methodFromNextYear" => Ok(json!({"result": {}})),
                    "asks/input" => Ok(json!({"result": {
                        "resultType": "input_required",
                        "inputRequests": {"a": {"method": "elicitation/create", "params": {
                            "mode": "url", "url": "https://example.com/", "message": "Sign in"}}}
                    }})),
                    "carries/protocol" => Ok(json!({"result": {
                        "resultType": "complete",
                        "inputRequests": {"a": 1},
                        "requestState": "s",
                        "_meta": {"io.modelcontextprotocol/related-task": {"taskId": "t"}, "site/key": 1},
                        "ok": true
                    }})),
                    // The page that is running no longer answers it.
                    "skills/list" => Err(BridgeError::InvalidMessage),
                    "resources/list" => Err(BridgeError::Reloading),
                    // Not a reply to a method at all.
                    _ => Ok(json!({"content": [], "isError": true})),
                }
            })
        });
        timeout(std::time::Duration::from_secs(5), async {
            let (client, server) = duplex(MAX_STDIO_LINE);
            let (read, write) = split(server);
            let (_close, closed) = watch::channel(());
            let mut handler = PixelDoll::new(closed, None);
            handler.fixture_renderer = Some(studio.clone());
            handler.fixture_catalog = Some(vec![json!({"name": "t", "inputSchema": {"type": "object"}})]);
            let revision = std::sync::Arc::new(AtomicU64::new(1));
            handler.fixture_revision = Some(revision.clone());
            handler.catalog_check = std::time::Duration::from_millis(5);
            handler.registered = registered(json!({
                "capabilities": {"prompts": {"listChanged": true}},
                "methods": ["prompts/list", "prompts/get", "methodFromNextYear", "skills/list",
                    "resources/list", "completion/complete", "asks/input", "carries/protocol"]
            }));
            let read = SessionInput::new(read, None, handler.raw.clone());
            let server = tokio::spawn(async move {
                Wire(handler)
                    .serve(Stdio::new(AsyncRwTransport::new_server(read, write)))
                    .await
                    .unwrap()
                    .waiting()
                    .await
            });
            let (read, mut write) = split(client);
            let mut lines = tokio::io::BufReader::new(read).lines();
            let hello = exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": {"name": "Raw Client", "version": "1"}
                }}),
            )
            .await;
            assert_eq!(
                hello["result"]["capabilities"],
                json!({"tools": {"listChanged": true}, "prompts": {"listChanged": true}})
            );
            exchange(
                &mut lines,
                &mut write,
                json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            )
            .await;
            let mut ask = async |id: u32, method: &str, params: serde_json::Value| {
                let mut request = json!({"jsonrpc": "2.0", "id": id, "method": method});
                if !params.is_null() {
                    request["params"] = params;
                }
                exchange(&mut lines, &mut write, request).await
            };
            // A method the SDK knows and one it does not both go to Studio, and its result returns unchanged.
            let prompts = ask(2, "prompts/list", json!({"cursor": "c1"})).await;
            assert_eq!(
                prompts["result"],
                json!({
                    "prompts": [{"name": "dress", "fieldFromNextYear": [1, 2]}],
                    "fieldFromNextYear": {"a": 1}
                }),
                "{prompts}"
            );
            assert_eq!(ask(3, "methodFromNextYear", json!({"x": [1]})).await["result"], json!({}));
            // Studio's own protocol error keeps its code, message and data.
            let unknown = ask(4, "prompts/get", json!({"name": "x"})).await;
            assert_eq!(
                unknown["error"],
                json!({"code": -32602, "message": "Unknown prompt.", "data": {"name": "x"}})
            );
            // Not registered: this server does not have the method, and Studio is not asked.
            assert_eq!(ask(5, "resources/templates/list", json!(null)).await["error"]["code"], -32601);
            assert_eq!(ask(6, "anotherMethod", json!(null)).await["error"]["code"], -32601);
            // Registered at this companion's start, gone from the page that is running now.
            let gone = ask(7, "skills/list", json!(null)).await;
            assert_eq!(gone["error"]["code"], -32601, "{gone}");
            // A bridge failure and an unreadable reply are internal errors, never a result.
            let reloading = ask(8, "resources/list", json!(null)).await;
            assert_eq!(reloading["error"]["code"], -32603);
            assert_eq!(reloading["error"]["message"], BridgeError::Reloading.to_string());
            assert_eq!(
                ask(9, "completion/complete", json!({"ref": {"type": "ref/prompt", "name": "x"},
                    "argument": {"name": "a", "value": "b"}})).await["error"]["code"],
                -32603
            );
            // A method's result is always final. One that asks the client for input is refused: questions travel
            // only through tool calls, where the broker attests them. The protocol's own fields never pass on.
            assert_eq!(ask(11, "asks/input", json!({})).await["error"]["code"], -32603);
            assert_eq!(
                ask(12, "carries/protocol", json!({})).await["result"],
                json!({"ok": true, "_meta": {"site/key": 1}})
            );
            assert_eq!(
                *seen.lock().unwrap(),
                [
                    r#"prompts/list {"params":{"cursor":"c1"},"protocolVersion":"2025-06-18"}"#,
                    r#"methodFromNextYear {"params":{"x":[1]},"protocolVersion":"2025-06-18"}"#,
                    r#"prompts/get {"params":{"name":"x"},"protocolVersion":"2025-06-18"}"#,
                    r#"skills/list {"params":{},"protocolVersion":"2025-06-18"}"#,
                    r#"resources/list {"params":{},"protocolVersion":"2025-06-18"}"#,
                    r#"completion/complete {"params":{"argument":{"name":"a","value":"b"},"ref":{"name":"x","type":"ref/prompt"}},"protocolVersion":"2025-06-18"}"#,
                    r#"asks/input {"params":{},"protocolVersion":"2025-06-18"}"#,
                    r#"carries/protocol {"params":{},"protocolVersion":"2025-06-18"}"#,
                ]
            );
            // A method the SDK knows by name still reaches Studio with a field that SDK has no name for.
            ask(13, "prompts/list", json!({"cursor": "c2", "fieldFromNextYear": {"a": [1]}})).await;
            assert_eq!(
                seen.lock().unwrap().last().unwrap(),
                r#"prompts/list {"params":{"cursor":"c2","fieldFromNextYear":{"a":[1]}},"protocolVersion":"2025-06-18"}"#
            );
            // One revision covers everything Studio registers: a change announces every list the server advertises.
            ask(10, "tools/list", json!(null)).await;
            revision.store(2, Ordering::Relaxed);
            let mut notices = Vec::new();
            for _ in 0..2 {
                let notice: serde_json::Value =
                    serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
                notices.push(notice["method"].as_str().unwrap().to_owned());
            }
            assert_eq!(
                notices,
                ["notifications/tools/list_changed", "notifications/prompts/list_changed"]
            );
            drop(write);
            drop(lines);
            let _ = server.await.unwrap();
        })
        .await
        .unwrap();

        // 2026-07-28: the official client reads Studio's list, and the result carries the discriminator a page need
        // not know about.
        timeout(std::time::Duration::from_secs(5), async {
            let (client, server) = duplex(MAX_STDIO_LINE);
            let (read, write) = split(server);
            let (close, closed) = watch::channel(());
            let mut handler = PixelDoll::new(closed, None);
            handler.fixture_renderer = Some(std::sync::Arc::new(|call: Call| {
                Box::pin(async move {
                    assert_eq!(call.arguments["protocolVersion"], "2026-07-28");
                    Ok(json!({"result": {
                        "prompts": [{"name": "dress"}], "ttlMs": 1000, "cacheScope": "private"
                    }}))
                })
            }));
            handler.registered = registered(json!({
                "capabilities": {"prompts": {}}, "methods": ["prompts/list"]
            }));
            let server = tokio::spawn(async move {
                Wire(handler)
                    .serve(Stdio::new(AsyncRwTransport::new_server(read, write)))
                    .await
                    .unwrap()
                    .waiting()
                    .await
            });
            let (read, write) = split(client);
            let client = ClientConfig::default()
                .with_protocol_version(ProtocolVersion::LATEST)
                .serve_with_lifecycle(
                    AsyncRwTransport::new_client(read, write),
                    ClientLifecycleMode::Discover {
                        preferred_versions: vec![ProtocolVersion::LATEST],
                    },
                )
                .await
                .unwrap();
            assert!(client.peer_info().unwrap().capabilities.prompts.is_some());
            let prompts = client.list_prompts(None).await.unwrap();
            assert_eq!(prompts.prompts[0].name, "dress");
            assert_eq!(prompts.result_type, Some(ResultType::COMPLETE));
            assert_eq!(prompts.ttl_ms, Some(1000));
            client.cancel().await.unwrap();
            drop(close);
            server.await.unwrap().unwrap();
        })
        .await
        .unwrap();
    }

    #[derive(Clone, Copy)]
    enum Answer {
        Accept(bool),
        Decline,
        Cancel,
        Fail,
        Hang,
    }

    type Log = std::sync::Arc<std::sync::Mutex<Vec<String>>>;

    struct Asker {
        answer: Answer,
        version: ProtocolVersion,
        elicitation: bool,
        /// Studio's window answers the question first.
        elsewhere: bool,
        /// What the client and the fixture Studio saw: watches, withdrawn questions.
        log: Log,
    }

    impl rmcp::ClientHandler for Asker {
        async fn on_cancelled(
            &self,
            params: CancelledNotificationParam,
            _context: rmcp::service::NotificationContext<rmcp::RoleClient>,
        ) {
            self.log
                .lock()
                .unwrap()
                .push(format!("withdrawn: {}", params.reason.unwrap_or_default()));
        }

        async fn create_elicitation(
            &self,
            request: ElicitRequestParams,
            _context: RequestContext<rmcp::RoleClient>,
        ) -> Result<ElicitResult, ErrorData> {
            let ElicitRequestParams::FormElicitationParams { message, .. } = request else {
                panic!("form question")
            };
            assert!(message.starts_with("PixelDoll:"));
            match self.answer {
                Answer::Accept(approve) => Ok(ElicitResult::new(ElicitationAction::Accept)
                    .with_content(json!({ "approve": approve }))),
                Answer::Decline => Ok(ElicitResult::new(ElicitationAction::Decline)),
                Answer::Cancel => Ok(ElicitResult::new(ElicitationAction::Cancel)),
                Answer::Fail => Err(ErrorData::internal_error("no dialog", None)),
                Answer::Hang => std::future::pending().await,
            }
        }

        fn get_info(&self) -> ClientConfig {
            let capabilities = serde_json::from_value(if self.elicitation {
                json!({ "elicitation": { "form": {} } })
            } else {
                json!({})
            })
            .unwrap();
            ClientConfig::new(capabilities, Implementation::new("fixture-client", "1"))
                .with_protocol_version(self.version.clone())
        }
    }

    fn text(value: &str) -> serde_json::Value {
        json!({ "content": [{ "type": "text", "text": value }] })
    }

    /// Studio's reply layer in miniature: a form question parked under a continuation, answered by a resume with the
    /// same arguments.
    /// Notes when the companion drops a watch it never let finish, which Studio sees as a `$cancel`.
    struct Watching(Log, bool);

    impl Drop for Watching {
        fn drop(&mut self) {
            if !self.1 {
                self.0.lock().unwrap().push("watch dropped".into());
            }
        }
    }

    fn fixture_studio(elsewhere: bool, log: Log) -> FixtureRenderer {
        let parked = std::sync::Arc::new(std::sync::Mutex::new(std::collections::HashMap::<
            String,
            serde_json::Value,
        >::new()));
        std::sync::Arc::new(move |call: Call| {
            let parked = parked.clone();
            let log = log.clone();
            Box::pin(async move {
                let input = call.input.as_ref();
                if let Some(watched) = input.and_then(|input| input.watch.clone()) {
                    log.lock().unwrap().push("watch".into());
                    let mut watching = Watching(log, false);
                    if elsewhere {
                        parked.lock().unwrap().remove(&watched);
                        watching.1 = true;
                        return Ok(text("answered in PixelDoll"));
                    }
                    while parked.lock().unwrap().contains_key(&watched) {
                        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
                    }
                    watching.1 = true;
                    return Ok(json!({ "superseded": true }));
                }
                if let Some(resume) = input.and_then(|input| input.resume.as_ref()) {
                    let mut parked = parked.lock().unwrap();
                    match parked.get(&resume.continuation) {
                        None => return Ok(text("unknown continuation")),
                        Some(arguments) if *arguments != call.arguments => {
                            return Ok(text("Retry with the original arguments."));
                        }
                        Some(_) => parked.remove(&resume.continuation),
                    };
                    let answer = resume.answers.get("approve");
                    let outcome = match answer {
                        Some(answer)
                            if answer.action == ElicitAction::Accept
                                && answer.content.as_ref().is_some_and(|content| {
                                    content.get("approve") == Some(&json!(true))
                                }) =>
                        {
                            "allowed"
                        }
                        Some(answer) if answer.action != ElicitAction::Cancel => "denied",
                        Some(answer) => match answer.reason.as_deref() {
                            Some("unsupported") => "unavailable",
                            Some("timeout") => "timeout",
                            _ => "canceled",
                        },
                        None => "canceled",
                    };
                    return Ok(text(outcome));
                }
                if !input.is_some_and(|input| input.modes.contains(&ElicitMode::Form)) {
                    return Ok(text("window"));
                }
                let continuation = uuid::Uuid::new_v4().to_string();
                parked
                    .lock()
                    .unwrap()
                    .insert(continuation.clone(), call.arguments.clone());
                Ok(json!({ "inputRequired": {
                    "continuation": continuation,
                    "watch": true,
                    "requests": { "approve": {
                        "mode": "form",
                        "message": "PixelDoll: approve?",
                        "requestedSchema": {
                            "type": "object",
                            "required": ["approve"],
                            "properties": { "approve": { "type": "boolean", "title": "Approve", "default": false } }
                        }
                    } }
                } }))
            })
        })
    }

    async fn connect(
        asker: Asker,
    ) -> (
        rmcp::service::RunningService<rmcp::RoleClient, Asker>,
        tokio::task::JoinHandle<()>,
    ) {
        let (client, server) = duplex(MAX_STDIO_LINE);
        let (read, write) = split(server);
        let (close, closed) = watch::channel(());
        let mut handler = PixelDoll::new(closed, None);
        handler.fixture_renderer = Some(fixture_studio(asker.elsewhere, asker.log.clone()));
        handler.elicit_timeout = std::time::Duration::from_millis(50);
        let server = tokio::spawn(async move {
            let _close = close;
            let _ = Wire(handler)
                .serve(Stdio::new(AsyncRwTransport::new_server(read, write)))
                .await
                .unwrap()
                .waiting()
                .await;
        });
        let lifecycle = if asker.version == ProtocolVersion::LATEST {
            ClientLifecycleMode::Discover {
                preferred_versions: vec![asker.version.clone()],
            }
        } else {
            ClientLifecycleMode::Initialize
        };
        let (read, write) = split(client);
        let client = asker
            .serve_with_lifecycle(AsyncRwTransport::new_client(read, write), lifecycle)
            .await
            .unwrap();
        (client, server)
    }

    fn outcome(result: &CallToolResult) -> &str {
        let ContentBlock::Text(text) = &result.content[0] else {
            panic!("text content")
        };
        &text.text
    }

    #[tokio::test]
    async fn questions_reach_the_client_on_current_and_legacy_protocols() {
        for version in [
            ProtocolVersion::LATEST,
            ProtocolVersion::V_2025_11_25,
            ProtocolVersion::V_2025_06_18,
        ] {
            for (answer, expected) in [
                (Answer::Accept(true), "allowed"),
                (Answer::Accept(false), "denied"),
                (Answer::Decline, "denied"),
                (Answer::Cancel, "canceled"),
            ] {
                let (client, server) = connect(Asker {
                    answer,
                    version: version.clone(),
                    elicitation: true,
                    elsewhere: false,
                    log: Log::default(),
                })
                .await;
                let result = timeout(
                    std::time::Duration::from_secs(5),
                    client.call_tool(CallToolRequestParams::new("request_budget")),
                )
                .await
                .unwrap()
                .unwrap();
                assert_eq!(outcome(&result), expected, "{version}");
                client.cancel().await.unwrap();
                server.await.unwrap();
            }
        }
    }

    #[tokio::test]
    async fn legacy_client_failures_and_silence_never_approve() {
        for (answer, expected) in [(Answer::Fail, "unavailable"), (Answer::Hang, "timeout")] {
            let (client, server) = connect(Asker {
                answer,
                version: ProtocolVersion::V_2025_11_25,
                elicitation: true,
                elsewhere: false,
                log: Log::default(),
            })
            .await;
            let result = timeout(
                std::time::Duration::from_secs(5),
                client.call_tool(CallToolRequestParams::new("request_budget")),
            )
            .await
            .unwrap()
            .unwrap();
            assert_eq!(outcome(&result), expected);
            client.cancel().await.unwrap();
            server.await.unwrap();
        }
    }

    #[tokio::test]
    async fn a_legacy_question_answered_in_pixeldoll_first_is_withdrawn() {
        let log = Log::default();
        let (client, server) = connect(Asker {
            answer: Answer::Hang,
            version: ProtocolVersion::V_2025_11_25,
            elicitation: true,
            elsewhere: true,
            log: log.clone(),
        })
        .await;
        let result = timeout(
            std::time::Duration::from_secs(5),
            client.call_tool(CallToolRequestParams::new("request_budget")),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(outcome(&result), "answered in PixelDoll");
        // The cancellation is a notification, so give the client a moment to read it.
        timeout(std::time::Duration::from_secs(5), async {
            while !log
                .lock()
                .unwrap()
                .iter()
                .any(|line| line.starts_with("withdrawn"))
            {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(
            *log.lock().unwrap(),
            ["watch", "withdrawn: Answered in PixelDoll."]
        );
        client.cancel().await.unwrap();
        server.await.unwrap();
    }

    #[tokio::test]
    async fn a_legacy_answer_ends_its_watch_without_canceling_it() {
        let log = Log::default();
        let (client, server) = connect(Asker {
            answer: Answer::Accept(true),
            version: ProtocolVersion::V_2025_11_25,
            elicitation: true,
            elsewhere: false,
            log: log.clone(),
        })
        .await;
        let result = timeout(
            std::time::Duration::from_secs(5),
            client.call_tool(CallToolRequestParams::new("request_budget")),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(outcome(&result), "allowed");
        assert_eq!(*log.lock().unwrap(), ["watch"]);
        client.cancel().await.unwrap();
        server.await.unwrap();
    }

    #[tokio::test]
    async fn a_legacy_call_canceled_while_asking_drops_its_watch() {
        let log = Log::default();
        let (client, server) = connect(Asker {
            answer: Answer::Hang,
            version: ProtocolVersion::V_2025_11_25,
            elicitation: true,
            elsewhere: false,
            log: log.clone(),
        })
        .await;
        let handle = client
            .peer()
            .send_cancellable_request(
                rmcp::model::ClientRequest::CallToolRequest(rmcp::model::CallToolRequest::new(
                    CallToolRequestParams::new("request_budget"),
                )),
                PeerRequestOptions::no_options(),
            )
            .await
            .unwrap();
        timeout(std::time::Duration::from_secs(5), async {
            while log.lock().unwrap().is_empty() {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        handle.cancel(None).await.unwrap();
        // Dropping the watch is what tells Studio to close its silent window prompt.
        timeout(std::time::Duration::from_secs(5), async {
            while log.lock().unwrap().len() < 2 {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(*log.lock().unwrap(), ["watch", "watch dropped"]);
        client.cancel().await.unwrap();
        server.await.unwrap();
    }

    #[tokio::test]
    async fn clients_without_elicitation_keep_the_window_route() {
        for version in [ProtocolVersion::LATEST, ProtocolVersion::V_2025_11_25] {
            let (client, server) = connect(Asker {
                answer: Answer::Accept(true),
                version,
                elicitation: false,
                elsewhere: false,
                log: Log::default(),
            })
            .await;
            let result = client
                .call_tool(CallToolRequestParams::new("request_budget"))
                .await
                .unwrap();
            assert_eq!(outcome(&result), "window");
            client.cancel().await.unwrap();
            server.await.unwrap();
        }
    }

    #[tokio::test]
    async fn an_mrtr_resume_must_repeat_the_original_arguments() {
        let (client, server) = connect(Asker {
            answer: Answer::Accept(true),
            version: ProtocolVersion::LATEST,
            elicitation: true,
            elsewhere: false,
            log: Log::default(),
        })
        .await;
        let original = json!({ "generations": 8 }).as_object().unwrap().clone();
        let CallToolResponse::InputRequired(asked) = client
            .call_tool_once(
                CallToolRequestParams::new("request_budget").with_arguments(original.clone()),
            )
            .await
            .unwrap()
        else {
            panic!("input required")
        };
        let state = asked.request_state.unwrap();
        let answers: InputResponses = [(
            "approve".to_owned(),
            json!({ "action": "accept", "content": { "approve": true } }),
        )]
        .into();
        let retry = |arguments: serde_json::Map<String, serde_json::Value>| {
            CallToolRequestParams::new("request_budget")
                .with_arguments(arguments)
                .with_request_state(state.clone())
                .with_input_responses(answers.clone())
        };
        let changed = json!({ "generations": 500 }).as_object().unwrap().clone();
        let CallToolResponse::Complete(refused) =
            client.call_tool_once(retry(changed)).await.unwrap()
        else {
            panic!("complete")
        };
        assert_eq!(outcome(&refused), "Retry with the original arguments.");
        let CallToolResponse::Complete(allowed) =
            client.call_tool_once(retry(original)).await.unwrap()
        else {
            panic!("complete")
        };
        assert_eq!(outcome(&allowed), "allowed");
        // An answer the companion cannot read is a failed answer, never accept.
        assert_eq!(
            answers_of(Some(
                [("approve".to_owned(), json!({ "action": "maybe" }))].into()
            ))["approve"],
            ElicitAnswer::cancel("unsupported")
        );
        client.cancel().await.unwrap();
        server.await.unwrap();
    }

    #[test]
    fn questions_need_the_call_to_carry_a_matching_mode() {
        let asked = || {
            json!({ "inputRequired": {
                "continuation": uuid::Uuid::new_v4().to_string(),
                "requests": { "approve": { "mode": "form", "message": "PixelDoll: approve?", "requestedSchema": { "type": "object", "properties": {} } } }
            } })
        };
        let form = CallInput {
            modes: vec![ElicitMode::Form],
            client: None,
            resume: None,
            watch: None,
            profile: None,
            protocol_version: None,
            request: None,
        };
        let url_only = CallInput {
            modes: vec![ElicitMode::Url],
            ..form.clone()
        };
        assert!(matches!(
            decode_reply(asked(), Some(&form)),
            Ok(Reply::Input { .. })
        ));
        for input in [None, Some(&url_only)] {
            assert!(matches!(
                decode_reply(asked(), input),
                Err(BridgeError::InvalidMessage)
            ));
        }
        // Fields a newer site adds are ignored; the mode check above still decides.
        let mut newer = asked();
        newer["futureField"] = json!(1);
        newer["inputRequired"]["futureField"] = json!(true);
        assert!(matches!(
            decode_reply(newer.clone(), Some(&form)),
            Ok(Reply::Input { .. })
        ));
        assert!(matches!(
            decode_reply(newer, Some(&url_only)),
            Err(BridgeError::InvalidMessage)
        ));
        let mut extra = asked();
        extra["content"] = json!([]);
        assert!(matches!(
            decode_reply(extra, Some(&form)),
            Err(BridgeError::InvalidMessage)
        ));
    }

    #[test]
    fn url_questions_open_only_the_shells_own_pages() {
        let ticket = "0123456789abcdef".repeat(4);
        let asked = |url: &str| {
            json!({ "inputRequired": {
                "continuation": uuid::Uuid::new_v4().to_string(),
                "requests": { "key": {
                    "mode": "url",
                    "message": "PixelDoll: Claude asks you to connect PixelLab.",
                    "url": url,
                    "elicitationId": uuid::Uuid::new_v4().to_string()
                } }
            } })
        };
        let url = CallInput {
            modes: vec![ElicitMode::Form, ElicitMode::Url],
            client: None,
            resume: None,
            watch: None,
            profile: None,
            protocol_version: None,
            request: None,
        };
        let form_only = CallInput {
            modes: vec![ElicitMode::Form],
            ..url.clone()
        };
        for own in [
            format!("http://127.0.0.1:49152/k/{ticket}"),
            format!("http://127.0.0.1:8/s/{ticket}"),
        ] {
            assert!(matches!(
                decode_reply(asked(&own), Some(&url)),
                Ok(Reply::Input { .. })
            ));
            assert!(matches!(
                decode_reply(asked(&own), Some(&form_only)),
                Err(BridgeError::InvalidMessage)
            ));
        }
        for foreign in [
            format!("https://pixeldoll.app/k/{ticket}"),
            format!("http://localhost:49152/k/{ticket}"),
            format!("http://127.0.0.1/k/{ticket}"),
            format!("http://127.0.0.1:+80/k/{ticket}"),
            format!("http://127.0.0.1:080/k/{ticket}"),
            format!("http://127.0.0.1:70000/k/{ticket}"),
            format!("http://127.0.0.1:49152/x/{ticket}"),
            format!("http://127.0.0.1:49152/k/{ticket}/"),
            format!("http://127.0.0.1:49152/k/{ticket}?key=x"),
            format!("http://127.0.0.1:49152/k/{}", ticket.to_uppercase()),
            "http://127.0.0.1:49152/k/short".to_owned(),
            format!("http://127.0.0.1:49152@evil.example/k/{ticket}"),
        ] {
            assert!(
                matches!(
                    decode_reply(asked(&foreign), Some(&url)),
                    Err(BridgeError::InvalidMessage)
                ),
                "{foreign}"
            );
        }
    }

    #[test]
    fn studio_forms_parse_as_elicitation_requests() {
        for form in [
            json!({ "mode": "form", "message": "PixelDoll: Approve?", "requestedSchema": {
                "type": "object", "required": ["approve"],
                "properties": { "approve": { "type": "boolean", "title": "Approve 8 gens", "default": false } }
            } }),
            json!({ "mode": "form", "message": "PixelDoll: Export folder", "requestedSchema": {
                "type": "object", "required": ["approve"],
                "properties": {
                    "approve": { "type": "boolean", "title": "Allow", "default": false },
                    "how": { "type": "string", "title": "How?", "oneOf": [
                        { "const": "dialog", "title": "Open a folder window" },
                        { "const": "path", "title": "Use the path I type" }
                    ], "default": "dialog" },
                    "path": { "type": "string", "title": "Folder path", "maxLength": 1024 }
                }
            } }),
        ] {
            let parsed: ElicitRequestParams = serde_json::from_value(form.clone()).unwrap();
            assert_eq!(serde_json::to_value(parsed).unwrap(), form);
        }
    }

    #[test]
    fn instructions_stay_concise() {
        let instructions = INSTRUCTIONS.trim();
        assert!(
            crate::state::valid_instructions(instructions),
            "{} bytes",
            instructions.len()
        );
        assert!(instructions.contains("pixeldoll_overview"));
    }

    #[test]
    fn initialize_uses_the_registered_instructions_and_falls_back_to_the_compiled_copy() {
        let directory =
            std::env::temp_dir().join(format!("pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4()));
        assert_eq!(current_instructions(None), INSTRUCTIONS.trim());
        assert_eq!(current_instructions(Some(&directory)), INSTRUCTIONS.trim());
        crate::state::set_enabled_at(&directory, true).unwrap();
        crate::state::store_instructions(&directory, Some("Registered by Studio.")).unwrap();
        assert_eq!(
            current_instructions(Some(&directory)),
            "Registered by Studio."
        );
        let long = "x".repeat(crate::state::INSTRUCTIONS_LIMIT + 1);
        crate::state::store_instructions(&directory, Some(&long)).unwrap();
        assert_eq!(current_instructions(Some(&directory)), INSTRUCTIONS.trim());
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn broker_refusals_use_the_tool_error_shape_and_codes() {
        let text = |result: CallToolResult| {
            assert_eq!(result.is_error, Some(true));
            let ContentBlock::Text(text) = &result.content[0] else {
                panic!("text content")
            };
            serde_json::from_str::<serde_json::Value>(&text.text).unwrap()
        };
        assert_eq!(
            text(bridge_error(&BridgeError::Busy)),
            json!({"error": "PixelDoll is handling too many calls. Try again shortly.", "code": "busy"})
        );
        assert_eq!(
            text(bridge_error(&BridgeError::Disabled))["code"],
            "needs_user"
        );
        assert_eq!(
            text(bridge_error(&BridgeError::CallTimeout))["code"],
            "failed"
        );
        assert!(
            text(bridge_error(&BridgeError::CallTimeout))["error"]
                .as_str()
                .unwrap()
                .contains("get_activity")
        );
        assert_eq!(
            text(coded_error("Canceled.", "canceled"))["code"],
            "canceled"
        );
    }

    #[tokio::test]
    async fn stdin_eof_closes_the_session_before_transport_drop() {
        let (writer, input) = duplex(1);
        let (close, mut closed) = watch::channel(());
        let mut input = SessionInput::new(input, Some(close), Arc::default());
        assert!(closed.has_changed().is_ok());
        drop(writer);
        assert_eq!(input.read(&mut [0]).await.unwrap(), 0);
        assert!(closed.changed().await.is_err());
    }

    #[test]
    fn a_result_passes_every_kind_of_content_the_site_sends() {
        // Every kind the protocol defines crosses as the site wrote it, with its annotations and its own `_meta`.
        let blocks = json!([
            {"type":"text","text":"data","annotations":{"audience":["user"],"priority":1.0},"_meta":{"pixeldoll/kind":"note"}},
            {"type":"image","data":"AA==","mimeType":"image/png"},
            {"type":"image","data":"AA==","mimeType":"image/webp"},
            {"type":"audio","data":"AA==","mimeType":"audio/wav"},
            {"type":"resource_link","uri":"https://pixeldoll.app/x","name":"x"},
            {"type":"resource","resource":{"uri":"pixeldoll://sheet","mimeType":"application/json","text":"{}"}},
        ]);
        let value = json!({
            "_meta": {"pixeldoll/trace": "t1", "io.modelcontextprotocol/related-task": {"taskId": "x"}},
            "structuredContent": {"ok": true},
            "fieldFromNextYear": 1,
            "content": blocks,
        });
        let result = serde_json::to_value(decode_result(value).unwrap()).unwrap();
        assert_eq!(result["content"], blocks);
        assert_eq!(result["structuredContent"], json!({"ok": true}));
        // The protocol's own `_meta` keys are not the page's to set.
        assert_eq!(result["_meta"], json!({"pixeldoll/trace": "t1"}));
        assert_eq!(result["resultType"], "complete");

        // A reply with no content at all is an empty result.
        let empty = serde_json::to_value(decode_result(json!({})).unwrap()).unwrap();
        assert_eq!(empty["content"], json!([]));
        for unreadable in [json!({"content": 0}), json!([]), json!("text"), json!(null)] {
            assert!(matches!(
                decode_result(unreadable),
                Err(BridgeError::InvalidMessage)
            ));
        }

        // A block this binary cannot read costs that block, never the call or the blocks beside it.
        let mixed = serde_json::to_value(
            decode_result(json!({"content":[
                {"type":"video_from_next_year","data":"AA=="},
                {"type":"text"},
                7,
                {"type":"text","text":"kept","annotations":{"priority":"high"},"_meta":"odd"},
                {"type":"text","text":"reserved","_meta":{"dev.mcp/x":1,"MCP.dev/y":2,"io.modelcontextprotocol.api/z":3}},
                {"type":"resource","resource":{"uri":"pixeldoll://a","text":"a","_meta":{"mcp.dev/x":1,"site/k":2}}},
            ]}))
            .unwrap(),
        )
        .unwrap();
        let note = json!({"type":"text","text":OMITTED_CONTENT});
        assert_eq!(
            mixed["content"],
            json!([
                note,
                note,
                note,
                {"type":"text","text":"kept"},
                {"type":"text","text":"reserved"},
                {"type":"resource","resource":{"uri":"pixeldoll://a","text":"a","_meta":{"site/k":2}}},
            ])
        );
        assert!(!reserved_meta_key("pixeldoll/mcp"));
        assert!(!reserved_meta_key("mcp"));
        assert!(!reserved_meta_key("anthropic/alwaysLoad"));
    }
}

async fn serve(
    input: impl AsyncRead + Send + Unpin + 'static,
    output: impl AsyncWrite + Send + Unpin + 'static,
    profile: Option<Profile>,
) -> Result<(), BridgeError> {
    let (close, closed) = watch::channel(());
    let mut server = PixelDoll::new(closed, profile);
    let input = SessionInput::new(input, Some(close), server.raw.clone());
    let transport =
        AsyncRwTransport::new_server(input, output).with_max_line_length(MAX_STDIO_LINE);
    let directory = crate::state_directory().ok();
    server.instructions = current_instructions(directory.as_deref());
    server.registered = Registered::stored(directory.as_deref());
    server.directory = directory;
    let service = Wire(server)
        .serve(Stdio::new(transport))
        .await
        .map_err(|_| BridgeError::Protocol)?;
    service
        .waiting()
        .await
        .map(|_| ())
        .map_err(|_| BridgeError::Protocol)
}

/// The params of the requests a client sent, as it wrote them, until each request's handler takes its own. The SDK
/// reads a request it knows by name into its own type, which keeps only the fields that version has a name for. A
/// method Studio answers gets the client's own params from here, so a field a later protocol adds still reaches it.
///
/// Each entry is a request's id, its method and its params. A request never gets what another one wrote: a newer
/// request under the same id replaces the entry, a line too large to read drops them all, since its id is unknown,
/// and the handler uses an entry only for the method it was noted under.
#[derive(Default)]
struct RawParams {
    waiting: Mutex<VecDeque<(serde_json::Value, String, serde_json::Value)>>,
}

/// The requests whose params may wait for their handler. A request the SDK answers itself never takes its own, so
/// the oldest gives way.
const RAW_PARAMS: usize = 16;

impl RawParams {
    /// Notes one line of the client's input, if it is a request for a method Studio may answer.
    fn note(&self, line: &[u8]) {
        #[derive(serde::Deserialize)]
        struct Head {
            id: Option<serde_json::Value>,
            method: Option<String>,
        }
        #[derive(serde::Deserialize)]
        struct Body {
            params: Option<serde_json::Value>,
        }
        // Read without the params first: most lines are tool calls, which this binary shapes itself.
        let Ok(Head {
            id: Some(id),
            method: Some(method),
        }) = serde_json::from_slice(line)
        else {
            return;
        };
        // Whatever an earlier request left under this id is not this request's.
        self.waiting
            .lock()
            .unwrap_or_else(|lock| lock.into_inner())
            .retain(|(noted, _, _)| *noted != id);
        if crate::broker::shell_owned(&method) {
            return;
        }
        let Ok(Body {
            params: Some(params @ serde_json::Value::Object(_)),
        }) = serde_json::from_slice(line)
        else {
            return;
        };
        let mut waiting = self.waiting.lock().unwrap_or_else(|lock| lock.into_inner());
        if waiting.len() >= RAW_PARAMS {
            waiting.pop_front();
        }
        waiting.push_back((id, method, params));
    }

    /// The method and params the client wrote for this request, once.
    fn take(&self, id: &RequestId) -> Option<(String, serde_json::Value)> {
        let id = serde_json::to_value(id).ok()?;
        let mut waiting = self.waiting.lock().unwrap_or_else(|lock| lock.into_inner());
        let at = waiting.iter().position(|(noted, _, _)| *noted == id)?;
        waiting
            .remove(at)
            .map(|(_, method, params)| (method, params))
    }

    /// Drops everything that waits. A line that was not read may have been a request under any of these ids.
    fn forget(&self) {
        self.waiting
            .lock()
            .unwrap_or_else(|lock| lock.into_inner())
            .clear();
    }
}

struct SessionInput<R> {
    input: R,
    close: Option<watch::Sender<()>>,
    raw: Arc<RawParams>,
    /// The line being read, for `raw`. A request too large for Studio is not kept: `skip` until its end.
    line: Vec<u8>,
    skip: bool,
}

impl<R> SessionInput<R> {
    fn new(input: R, close: Option<watch::Sender<()>>, raw: Arc<RawParams>) -> Self {
        Self {
            input,
            close,
            raw,
            line: Vec::new(),
            skip: false,
        }
    }

    /// Follows the client's input line by line beside the SDK, which reads the same bytes.
    fn follow(&mut self, mut bytes: &[u8]) {
        while let Some(end) = bytes.iter().position(|byte| *byte == b'\n') {
            if self.skip {
                // Dropped when it grew too large.
            } else if self.line.len() + end <= ipc::REQUEST_LIMIT {
                self.line.extend_from_slice(&bytes[..end]);
                self.raw.note(&self.line);
            } else {
                self.raw.forget();
            }
            self.line.clear();
            self.skip = false;
            bytes = &bytes[end + 1..];
        }
        if self.skip || self.line.len() + bytes.len() > ipc::REQUEST_LIMIT {
            if !self.skip {
                self.raw.forget();
            }
            self.line.clear();
            self.skip = true;
        } else {
            self.line.extend_from_slice(bytes);
        }
    }
}

impl<R: AsyncRead + Unpin> AsyncRead for SessionInput<R> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let remaining = buf.remaining();
        let read = buf.filled().len();
        let result = Pin::new(&mut self.input).poll_read(cx, buf);
        if matches!(result, Poll::Ready(Ok(()))) {
            let this = &mut *self;
            this.follow(&buf.filled()[read..]);
        }
        if matches!(result, Poll::Ready(Err(_)))
            || matches!(result, Poll::Ready(Ok(())) if remaining != 0 && remaining == buf.remaining())
        {
            // rmcp may drain responses after EOF. Revoke the lease as soon as stdin ends.
            self.close.take();
        }
        result
    }
}
