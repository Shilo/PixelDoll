use std::{
    collections::{HashMap, HashSet},
    future::poll_fn,
    sync::{Arc, Mutex},
    task::Poll,
    time::Duration,
};

use rmcp::model::Tool;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{Mutex as AsyncMutex, Semaphore, mpsc, oneshot, watch},
    task::{JoinHandle, JoinSet},
    time::{Instant, sleep, sleep_until, timeout},
};

use crate::{
    BridgeError, RENDERER_ABI,
    ipc::{
        self, CATALOG_LIMIT, GREETING, HANDSHAKE_TIMEOUT, LONGEST_CALL_TIMEOUT, MAX_CALL_TIMEOUT,
        NOTICE_LIMIT, NOTICE_QUEUE, Notice, REPLY_LIMIT, REQUEST_LIMIT, RemoteError, Request,
        Response, STANDARD_CALL_TIMEOUT, STARTUP_TIMEOUT, platform,
    },
};

const MAX_CALLS: usize = 16;
// One lease per connected AI app session: each agent session starts its own companion.
const MAX_LEASES: usize = 32;
// Leave room to classify a new peer even when both pools are full. The platform
// listener reserves its own additional instance for accepting connections.
pub(crate) const MAX_PEERS: usize = MAX_CALLS + MAX_LEASES + 1;
// Calls waiting for the page to take them, as after a cold start.
const QUEUE_LIMIT: usize = 32;
// The shell holds a poll for up to 20 seconds. Allow a short gap for the next IPC request.
const POLL_GRACE: Duration = Duration::from_secs(2);

#[derive(Clone, Serialize, Deserialize)]
pub struct Call {
    pub id: String,
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_name: Option<String>,
    // Keep the reported client name private unless this tool requests it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) reported_client_name: Option<String>,
    pub name: String,
    /// A protocol method other than the tool methods, which Studio answers itself (`prompts/list` and the like). Then
    /// `name` is empty and `arguments` hold the method's `params` and the client's `protocolVersion`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    pub arguments: Value,
    /// Set only by the companion, for a client that can answer questions in its own UI (MCP elicitation).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input: Option<CallInput>,
}

impl Call {
    fn notification(id: String, session: String, name: &str) -> Self {
        Self {
            id,
            session,
            client_name: None,
            reported_client_name: None,
            name: name.into(),
            method: None,
            arguments: Value::Object(Default::default()),
            input: None,
        }
    }

    fn resumes(&self) -> Option<&Resume> {
        self.input.as_ref()?.resume.as_ref()
    }

    fn watches(&self) -> Option<&str> {
        self.input.as_ref()?.watch.as_deref()
    }
}

/// What the client can answer for this request, and the answers to a question Studio asked on an earlier round.
#[derive(Clone, Serialize, Deserialize)]
pub struct CallInput {
    pub modes: Vec<ElicitMode>,
    /// The client's self-reported name, which the broker fills in so Studio can apply that app's answer preference.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume: Option<Resume>,
    /// A question the companion is asking a client that still uses server-initiated requests. Studio answers this
    /// call when the question closes elsewhere (PixelDoll's window or a notification), so the companion can withdraw it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub watch: Option<String>,
    /// The companion sends its launch argument; the broker replaces it with the profile this AI app lists, so Studio
    /// shapes its hints for the tools the app can see.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<Profile>,
    /// The protocol version the client negotiated, so Studio can write a result that version can read.
    #[serde(
        default,
        rename = "protocolVersion",
        skip_serializing_if = "Option::is_none"
    )]
    pub protocol_version: Option<String>,
    /// What the client sent with this request besides its arguments, as it wrote it: `meta` is the request's
    /// `_meta` (a progress token, a log level, whatever a later protocol adds) and `capabilities` what the client
    /// declared it supports. Studio reads them to decide what to send; this binary reads neither.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request: Option<Value>,
}

/// Which tools a connection lists, by a name the site defines with its catalog (`full` and `compact` today). The shell
/// keeps no list of its own: a name the registered catalog does not define resolves to its default.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct Profile(String);

impl Profile {
    /// Lowercase letters, digits, `-` and `_`, at most 32 bytes, and not one of the words with a meaning of their own:
    /// `auto` (no choice) and `none` (listed nowhere).
    pub fn parse(value: &str) -> Option<Self> {
        (!value.is_empty()
            && !RESERVED_PROFILE_WORDS.contains(&value)
            && value.len() <= 32
            && value.bytes().all(|byte| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"-_".contains(&byte)
            }))
        .then(|| Self(value.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The profile a tool without a `list` policy, and a registration without a usable default, mean. A name every
    /// catalog has used, not a list of tools.
    fn full() -> Self {
        Self("full".into())
    }
}

impl TryFrom<String> for Profile {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        Self::parse(&value).ok_or("invalid profile name")
    }
}

impl From<Profile> for String {
    fn from(profile: Profile) -> Self {
        profile.0
    }
}

/// Which profile an AI app lists when the owner chose none in Settings and its launch passed no `--profile`: the first
/// entry its reported name contains, else the default. Studio registers it with the catalog; the shell has no copy.
#[derive(Clone, Debug, PartialEq, Eq)]
struct ProfileTable {
    apps: Vec<(String, Profile)>,
    default: Profile,
}

/// The most entries a registered table may name.
const PROFILE_TABLE_LIMIT: usize = 128;
/// The most profiles a catalog may define. Each costs two listings.
const PROFILE_LIMIT: usize = 8;
const RESERVED_PROFILE_WORDS: [&str; 2] = ["auto", "none"];

impl ProfileTable {
    /// The table Studio registered. Entries this binary cannot use (an invalid name, past the limit) are skipped and
    /// unknown fields ignored, so a newer site never empties its tool list. Without a usable default, `full`.
    fn registered(value: &Value) -> Self {
        let default = value["default"].as_str().and_then(Profile::parse);
        if default.is_none() && !value.is_null() {
            crate::log_error(&BridgeError::InvalidMessage);
        }
        let default = default.unwrap_or_else(Profile::full);
        let apps = value["apps"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let name = entry[0].as_str()?;
                let profile = entry[1].as_str().and_then(Profile::parse)?;
                (!name.trim().is_empty()
                    && name.chars().count() <= 80
                    && !name.chars().any(char::is_control))
                .then(|| (name.to_lowercase(), profile))
            })
            .take(PROFILE_TABLE_LIMIT)
            .collect();
        Self { apps, default }
    }

    fn lookup(&self, client: Option<&str>) -> Profile {
        let name = client.map(str::to_lowercase);
        name.and_then(|name| {
            self.apps
                .iter()
                .find(|(known, _)| name.contains(known.as_str()))
                .map(|(_, profile)| profile.clone())
        })
        .unwrap_or_else(|| self.default.clone())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ElicitMode {
    Form,
    Url,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Resume {
    pub continuation: String,
    pub answers: std::collections::BTreeMap<String, ElicitAnswer>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ElicitAnswer {
    pub action: ElicitAction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<serde_json::Map<String, Value>>,
    /// Why the companion answered for the client: `unsupported` (the client failed or lacks the mode) or `timeout`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ElicitAction {
    Accept,
    Decline,
    Cancel,
}

impl ElicitAnswer {
    pub(crate) fn cancel(reason: &str) -> Self {
        Self {
            action: ElicitAction::Cancel,
            content: None,
            reason: Some(reason.into()),
        }
    }
}

type Reply = Result<Vec<u8>, RemoteError>;
type Shared = Arc<Mutex<State>>;

#[derive(Default)]
struct State {
    pending: HashMap<String, PendingReply>,
    sessions: HashMap<String, LeaseEntry>,
    renderer: Renderer,
    continuations: HashMap<String, Continuation>,
    /// AI apps, by sanitized self-reported name, whose owner lets them confirm requests in chat.
    chat_clients: HashSet<String>,
    /// The profile the owner chose for an AI app in Settings, by sanitized self-reported name.
    profiles: HashMap<String, Profile>,
    /// What Automatic resolved to for each AI app the last time it listed tools, by sanitized self-reported name, so
    /// Settings can name it. Its launch argument is known only then.
    automatic: HashMap<String, Profile>,
}

impl State {
    /// The Settings choice first, then Automatic, as the registered catalog resolves it. None before a catalog.
    fn profile(&self, client: Option<&str>, launch: Option<&Profile>) -> Option<Profile> {
        let name = client.map(sanitize_client_name);
        match name.as_ref().and_then(|name| self.profiles.get(name)) {
            Some(chosen) => {
                let current = self.renderer.0.borrow();
                Some(current.catalog.as_ref()?.resolve(chosen).clone())
            }
            None => self.automatic_profile(name.as_deref(), launch),
        }
    }

    /// Automatic: the launch argument, then the registered table, as the registered catalog resolves it.
    fn automatic_profile(&self, name: Option<&str>, launch: Option<&Profile>) -> Option<Profile> {
        let current = self.renderer.0.borrow();
        let catalog = current.catalog.as_ref()?;
        Some(match launch {
            Some(launch) => catalog.resolve(launch).clone(),
            None => catalog.resolve(&catalog.profiles.lookup(name)).clone(),
        })
    }

    /// The packet index for this AI app: its profile and whether it sees chat-only tools. None before a catalog.
    fn view(&self, client: Option<&str>, launch: Option<&Profile>) -> Option<usize> {
        let chat =
            client.is_some_and(|name| self.chat_clients.contains(&sanitize_client_name(name)));
        let profile = self.profile(client, launch)?;
        let current = self.renderer.0.borrow();
        Some(current.catalog.as_ref()?.view(&profile, chat))
    }
}

/// A question Studio asked through an AI app, so native spending can require that the app really answered it.
struct Continuation {
    session: String,
    created: Instant,
    /// Set when the companion resumes it: whether any answer was `accept`.
    accepted: Option<bool>,
    used: bool,
}

const CONTINUATIONS_PER_SESSION: usize = 16;
const CONTINUATION_AGE: Duration = Duration::from_secs(15 * 60);

struct Renderer(watch::Sender<RendererState>);

impl Default for Renderer {
    fn default() -> Self {
        Self(watch::channel(RendererState::default()).0)
    }
}

#[derive(Default)]
struct RendererState {
    generation: u64,
    catalog: Option<RendererCatalog>,
    polling: bool,
    last_poll: Option<Instant>,
    reload_from: Option<(u64, Instant)>,
}

impl RendererState {
    fn is_ready(&self) -> bool {
        self.catalog.is_some()
            && (self.polling
                || self
                    .last_poll
                    .is_some_and(|last| last.elapsed() < POLL_GRACE))
    }
}

struct RendererPoll<'a> {
    state: &'a Shared,
    generation: u64,
}

impl Drop for RendererPoll<'_> {
    fn drop(&mut self) {
        if let Ok(state) = self.state.lock() {
            state.renderer.0.send_if_modified(|current| {
                if current.generation != self.generation {
                    return false;
                }
                current.polling = false;
                current.last_poll = Some(Instant::now());
                true
            });
        }
    }
}

struct PendingReply {
    session: String,
    generation: u64,
    sender: Option<oneshot::Sender<Reply>>,
    delivered: bool,
    timeout: Option<oneshot::Sender<Duration>>,
    /// The delivered call carried elicitation modes, so its reply may ask a question.
    elicits: bool,
    /// Studio's notifications for this call, encoded, on their way to the call's own connection. They leave on it
    /// ahead of the reply, so a reply never overtakes a notification sent before it.
    notices: Option<mpsc::Sender<Vec<u8>>>,
}

struct LeaseEntry {
    token: Option<String>,
    generation: u64,
    delivered: bool,
    /// Studio's notifications for this AI app, encoded, on their way to its lease connection.
    notices: mpsc::Sender<Vec<u8>>,
    /// The second being counted and how many notifications it has had.
    noticed: (Instant, u32),
}

/// The most notifications one AI app's connection is sent each second. A safety bound: Studio decides what is worth
/// telling, and one past the bound is refused so a page that loops cannot flood an AI app.
const NOTICES_PER_SECOND: u32 = 20;

#[derive(Clone)]
struct Outgoing {
    requests: mpsc::Sender<Call>,
    cancellations: mpsc::UnboundedSender<Call>,
}

struct Incoming {
    requests: mpsc::Receiver<Call>,
    cancellations: mpsc::UnboundedReceiver<Call>,
}

pub struct Broker {
    listener: JoinHandle<()>,
    incoming: AsyncMutex<Incoming>,
    state: Shared,
    controls: mpsc::UnboundedSender<Call>,
    revocation: watch::Sender<u64>,
    consent_update: Mutex<()>,
    /// Where registered instructions are kept for the companion (the private state directory); None stores nothing.
    instructions: Option<std::path::PathBuf>,
}

impl Broker {
    pub fn new() -> Result<Self, BridgeError> {
        let handle = tokio::runtime::Handle::try_current().map_err(|_| BridgeError::Transport)?;
        let listener = platform::Listener::bind().map_err(|_| BridgeError::Transport)?;
        let state = Shared::default();
        let (outgoing, incoming) = channels();
        let controls = outgoing.cancellations.clone();
        let (revocation, revoked) = watch::channel(0);
        Ok(Self {
            listener: handle.spawn(listen(listener, outgoing, state.clone(), revoked)),
            incoming: AsyncMutex::new(incoming),
            state,
            controls,
            revocation,
            consent_update: Mutex::new(()),
            instructions: crate::state_directory().ok(),
        })
    }

    /// Keeps the instructions and the server part Studio registered for the companion's next start. The private
    /// directory exists only once AI access is on, so turning access on keeps them again.
    fn keep_instructions(&self, instructions: Option<&str>, server: Option<&str>) {
        if let Some(directory) = &self.instructions {
            // The companion still has its compiled pointer and its tools, so a failed write only delays the rest.
            if crate::state::store_instructions(directory, instructions).is_err()
                | crate::state::store_server(directory, server).is_err()
            {
                crate::log_error(&BridgeError::State);
            }
        }
    }

    /// The registered catalog's instructions, kept now. Without a catalog there is nothing to keep yet.
    fn keep_registered_instructions(&self) {
        let registered = match self.state.lock() {
            Ok(state) => {
                let renderer = state.renderer.0.borrow();
                match renderer.catalog.as_ref() {
                    Some(catalog) => (catalog.instructions.clone(), catalog.server.clone()),
                    None => return,
                }
            }
            Err(_) => return,
        };
        self.keep_instructions(registered.0.as_deref(), registered.1.as_deref());
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), BridgeError> {
        // Serialize marker and generation updates if GUI commands overlap.
        let _update = self.consent_update.lock().map_err(|_| BridgeError::State)?;
        crate::set_enabled(enabled)?;
        if enabled {
            self.keep_registered_instructions();
        }
        if !enabled {
            self.revocation
                .send_modify(|generation| *generation = generation.wrapping_add(1));
            let _ = self.controls.send(Call::notification(
                uuid::Uuid::new_v4().to_string(),
                String::new(),
                "$disconnected",
            ));
        }
        Ok(())
    }

    pub fn session_is_active(&self, session: &str) -> bool {
        crate::is_enabled().unwrap_or(false)
            && self.state.lock().is_ok_and(|state| {
                let generation = *self.revocation.borrow();
                state
                    .sessions
                    .get(session)
                    .is_some_and(|lease| lease.generation == generation && lease.token.is_some())
            })
    }

    /// Register or update the catalog for the current renderer generation.
    pub fn renderer_ready(
        &self,
        generation: u64,
        abi: u32,
        catalog: Option<Value>,
    ) -> Result<(), BridgeError> {
        if abi != RENDERER_ABI {
            return Err(BridgeError::Incompatible);
        }
        let catalog = catalog.map(catalog_packet).transpose()?;
        let state = self.state.lock().map_err(|_| BridgeError::State)?;
        let renderer = &state.renderer.0;
        let current = renderer.borrow();
        if current.generation != generation {
            return Err(BridgeError::Disconnected);
        }
        match (&current.catalog, catalog) {
            (Some(_), None) => Ok(()),
            // A renderer may retry its first poll if it loses the IPC reply.
            (Some(registered), Some(retried)) if *registered == retried => Ok(()),
            (_, Some(catalog)) => {
                drop(current);
                let instructions = catalog.instructions.clone();
                let server = catalog.server.clone();
                renderer.send_modify(|current| {
                    current.catalog = Some(catalog);
                    if !current
                        .reload_from
                        .is_some_and(|(from, _)| from == generation)
                    {
                        current.reload_from = None;
                    }
                });
                drop(state);
                self.keep_instructions(instructions.as_deref(), server.as_deref());
                Ok(())
            }
            _ => Err(BridgeError::InvalidMessage),
        }
    }

    pub async fn next(&self, renderer_generation: u64) -> Option<Call> {
        let mut incoming = self.incoming.lock().await;
        let mut renderer = {
            let state = self.state.lock().ok()?;
            let renderer = &state.renderer.0;
            if !renderer.send_if_modified(|current| {
                if current.generation != renderer_generation || current.catalog.is_none() {
                    return false;
                }
                current.polling = true;
                true
            }) {
                return None;
            }
            renderer.subscribe()
        };
        let _poll = RendererPoll {
            state: &self.state,
            generation: renderer_generation,
        };
        let Incoming {
            requests,
            cancellations,
        } = &mut *incoming;
        loop {
            let mut call = tokio::select! {
                biased;
                _ = renderer.wait_for(|current| current.generation != renderer_generation) => return None,
                call = poll_fn(|cx| {
                    // Check the generation and dequeue under the same lock as navigation.
                    let Ok(mut state) = self.state.lock() else {
                        return Poll::Ready(None);
                    };
                    if state.renderer.0.borrow().generation != renderer_generation {
                        return Poll::Ready(None);
                    }
                    if let Poll::Ready(Some(control)) = cancellations.poll_recv(cx) {
                        if control.name == "$session.closed" {
                            state.sessions.remove(&control.session);
                        }
                        return Poll::Ready(Some(control));
                    }
                    requests.poll_recv(cx)
                }) => call?,
            };
            if call.name.starts_with('$') {
                return Some(call);
            }
            let generation = *self.revocation.borrow();
            if crate::is_enabled().is_ok_and(|enabled| enabled)
                && mark_delivered(&self.state, &mut call, generation, renderer_generation)
            {
                return Some(call);
            }
        }
    }

    pub fn fence_reload(&self, generation: u64, pending: bool) -> Result<(), BridgeError> {
        let mut state = self.state.lock().map_err(|_| BridgeError::State)?;
        let current = state.renderer.0.borrow();
        if current.generation != generation {
            return Err(BridgeError::Disconnected);
        }
        drop(current);
        let fence = pending.then(|| (generation, Instant::now() + Duration::from_secs(45)));
        state.renderer.0.send_modify(|current| {
            current.reload_from = fence;
        });
        if let Some(fence) = fence {
            let shared = Arc::downgrade(&self.state);
            tokio::spawn(async move {
                sleep_until(fence.1).await;
                if let Some(shared) = shared.upgrade()
                    && let Ok(state) = shared.lock()
                {
                    state.renderer.0.send_if_modified(|current| {
                        if current.reload_from != Some(fence) {
                            return false;
                        }
                        current.reload_from = None;
                        true
                    });
                }
            });
            for reply in state.pending.values_mut().filter(|reply| !reply.delivered) {
                if let Some(sender) = reply.sender.take() {
                    let _ = sender.send(Err(RemoteError::Reloading));
                }
            }
        }
        Ok(())
    }

    /// Keep admission and renderer navigation fenced through the native installer handoff. The Linux shell holds the
    /// fence only while it takes the install lease, which then keeps companions out during the password prompt and apt.
    pub fn with_idle_restart<T>(
        &self,
        generation: u64,
        restart: impl FnOnce() -> Result<T, &'static str>,
    ) -> Result<T, &'static str> {
        let state = self.state.lock().map_err(|_| "update_busy")?;
        let renderer = state.renderer.0.borrow();
        if renderer.generation != generation
            || !renderer
                .reload_from
                .is_some_and(|(origin, deadline)| origin == generation && deadline > Instant::now())
            || !state.sessions.is_empty()
            || state
                .pending
                .values()
                .any(|reply| reply.delivered && reply.sender.is_some())
        {
            return Err("update_busy");
        }
        drop(renderer);
        restart()
    }

    pub fn renderer_loading(&self, generation: u64) {
        if let Ok(mut state) = self.state.lock() {
            let reload_from = state.renderer.0.borrow().reload_from;
            state.renderer.0.send_replace(RendererState {
                generation,
                reload_from,
                ..RendererState::default()
            });
            for reply in state.pending.values_mut().filter(|reply| reply.delivered) {
                if let Some(sender) = reply.sender.take() {
                    let _ = sender.send(Err(if reload_from.is_some() {
                        RemoteError::Reloading
                    } else {
                        RemoteError::Disconnected
                    }));
                }
            }
        }
    }

    /// Sends one notification from Studio to one AI app: a `notifications/` method the shell does not send itself
    /// (`ipc::client_notice`), for a call that is running or for a connection that is open. Never broadcast, never
    /// queued past a small bound, and nothing is sent once AI access is off.
    pub fn client_notify(
        &self,
        session: &str,
        call: Option<&str>,
        method: &str,
        params: Value,
    ) -> Result<(), BridgeError> {
        self.client_notify_with(session, call, method, params, crate::is_enabled)
    }

    fn client_notify_with(
        &self,
        session: &str,
        call: Option<&str>,
        method: &str,
        params: Value,
        is_enabled: impl FnOnce() -> Result<bool, BridgeError>,
    ) -> Result<(), BridgeError> {
        // Progress reports on one request, so it has no meaning without its call.
        if !ipc::client_notice(method)
            || !(params.is_object() || params.is_null())
            || (method == "notifications/progress" && call.is_none())
        {
            return Err(BridgeError::InvalidMessage);
        }
        let frame = ipc::encode(
            &Response::Notify(Notice {
                call: call.map(str::to_owned),
                method: method.to_owned(),
                params,
            }),
            NOTICE_LIMIT,
        )?;
        if !is_enabled()? {
            return Err(BridgeError::Disabled);
        }
        let mut state = self.state.lock().map_err(|_| BridgeError::State)?;
        // A call that has ended, or another AI app's call, takes no notification.
        let running = match call {
            Some(call) => Some(
                state
                    .pending
                    .get(call)
                    .filter(|reply| {
                        reply.delivered && reply.sender.is_some() && reply.session == session
                    })
                    .and_then(|reply| reply.notices.clone())
                    .ok_or(BridgeError::UnknownCall)?,
            ),
            None => None,
        };
        let lease = state
            .sessions
            .get_mut(session)
            .filter(|lease| lease.token.is_some())
            .ok_or(BridgeError::UnknownCall)?;
        if lease.noticed.0.elapsed() >= Duration::from_secs(1) {
            lease.noticed = (Instant::now(), 0);
        }
        if lease.noticed.1 >= NOTICES_PER_SECOND {
            return Err(BridgeError::Busy);
        }
        lease.noticed.1 += 1;
        // A call's notification leaves on the call's own connection, the connection's on its lease.
        running
            .as_ref()
            .unwrap_or(&lease.notices)
            .try_send(frame)
            .map_err(|_| BridgeError::Busy)
    }

    pub async fn reply(&self, id: &str, value: Value) -> Result<(), BridgeError> {
        self.reply_with(id, value, crate::is_enabled)
    }

    fn reply_with(
        &self,
        id: &str,
        value: Value,
        is_enabled: impl FnOnce() -> Result<bool, BridgeError>,
    ) -> Result<(), BridgeError> {
        let sender = {
            let mut state = self.state.lock().map_err(|_| BridgeError::Transport)?;
            let reply = state
                .pending
                .get_mut(id)
                .filter(|reply| reply.delivered)
                .ok_or(BridgeError::UnknownCall)?;
            let sender = reply.sender.take().ok_or(BridgeError::UnknownCall)?;
            let asked = reply.elicits.then(|| reply.session.clone());
            // Recorded before the companion sees the question, so its resume always finds it.
            if let Some(session) = asked
                && let Some(continuation) = value
                    .get("inputRequired")
                    .and_then(|required| required.get("continuation"))
                    .and_then(Value::as_str)
                    .filter(|continuation| uuid::Uuid::parse_str(continuation).is_ok())
            {
                record_continuation(&mut state, session, continuation);
            }
            sender
        };
        let result = match is_enabled() {
            Ok(true) => ipc::encode(&Response::Result(value), REPLY_LIMIT),
            Ok(false) => {
                let _ = sender.send(Err(RemoteError::Disabled));
                return Err(BridgeError::UnknownCall);
            }
            Err(error) => {
                let _ = sender.send(Err(RemoteError::State));
                return Err(error);
            }
        };
        let bytes = match result {
            Ok(bytes) => bytes,
            Err(BridgeError::TooLarge) => {
                let _ = sender.send(Err(RemoteError::TooLarge));
                return Err(BridgeError::TooLarge);
            }
            Err(_) => {
                let _ = sender.send(Err(RemoteError::InvalidMessage));
                return Err(BridgeError::InvalidMessage);
            }
        };
        sender.send(Ok(bytes)).map_err(|_| BridgeError::UnknownCall)
    }

    /// Sets the AI apps that may confirm requests in chat, which alone see tools marked `chatConfirm`.
    pub fn set_chat_clients(&self, clients: impl IntoIterator<Item = String>) {
        if let Ok(mut state) = self.state.lock() {
            state.chat_clients = clients
                .into_iter()
                .map(|name| sanitize_client_name(&name))
                .collect();
        }
    }

    /// What Automatic resolved to for the AI app named `client` when it last listed tools, if it has.
    pub fn automatic_profile(&self, client: &str) -> Option<Profile> {
        let name = sanitize_client_name(client);
        self.state.lock().ok()?.automatic.get(&name).cloned()
    }

    /// Sets the profile the owner chose per AI app; an app left on Auto is absent.
    pub fn set_profiles(&self, profiles: impl IntoIterator<Item = (String, Profile)>) {
        if let Ok(mut state) = self.state.lock() {
            state.profiles = profiles
                .into_iter()
                .map(|(name, profile)| (sanitize_client_name(&name), profile))
                .collect();
        }
    }

    /// Whether the AI app connected as `session` answered Studio's question `continuation` with accept. Each answer
    /// attests one host approval only, so a renderer cannot reuse it for a second grant.
    pub fn take_host_answer(&self, session: &str, continuation: &str) -> bool {
        let Ok(mut state) = self.state.lock() else {
            return false;
        };
        let generation = *self.revocation.borrow();
        let active = state
            .sessions
            .get(session)
            .is_some_and(|lease| lease.generation == generation && lease.token.is_some());
        match state.continuations.get_mut(continuation) {
            Some(entry)
                if active
                    && entry.session == session
                    && entry.accepted == Some(true)
                    && !entry.used
                    && entry.created.elapsed() < CONTINUATION_AGE =>
            {
                entry.used = true;
                true
            }
            _ => false,
        }
    }
}

fn record_continuation(state: &mut State, session: String, continuation: &str) {
    state
        .continuations
        .retain(|_, entry| entry.created.elapsed() < CONTINUATION_AGE);
    let open = state
        .continuations
        .values()
        .filter(|entry| entry.session == session)
        .count();
    if open < CONTINUATIONS_PER_SESSION {
        state
            .continuations
            .entry(continuation.to_owned())
            .or_insert(Continuation {
                session,
                created: Instant::now(),
                accepted: None,
                used: false,
            });
    }
}

#[derive(PartialEq, Eq)]
struct RendererCatalog {
    /// The profiles this catalog defines, its default first.
    names: Vec<Profile>,
    /// By `view`: each profile without, then with, the chat-only tools.
    packets: Vec<Vec<u8>>,
    revisions: Vec<u64>,
    policies: HashMap<String, ToolPolicy>,
    profiles: ProfileTable,
    /// The server instructions, or None to use the compiled copy.
    instructions: Option<String>,
    /// The server's registered capabilities and methods as JSON text for the companion, or None for tools only.
    server: Option<String>,
    /// The protocol methods Studio answers itself. Only these are delivered.
    methods: HashSet<String>,
    /// Tools whose policy this binary could not read: listed nowhere and never delivered.
    refused: HashSet<String>,
}

/// The protocol methods one registration may name.
const METHOD_LIMIT: usize = 64;

/// A method this binary answers or refuses itself, whatever Studio registers: the handshake, the tools (their list is
/// filtered per AI app and their calls carry the spending rules), the subscription stream and the tasks it does not
/// serve. Notifications from an AI app stop here too.
pub(crate) fn shell_owned(method: &str) -> bool {
    matches!(
        method,
        "initialize"
            | "ping"
            | "server/discover"
            | "tools/list"
            | "tools/call"
            | "subscriptions/listen"
    ) || method.starts_with("notifications/")
        || method.starts_with("tasks/")
}

/// What Studio registered about the server besides tools and instructions: the JSON text the companion reads at its
/// next start, the methods Studio answers, and a number that changes when any of it (or the site's own `revision`)
/// changes. Anything unreadable is left out, so the server offers tools only.
fn server_part(
    capabilities: &Value,
    methods: &Value,
    revision: &Value,
) -> (Option<String>, HashSet<String>, u64) {
    let mut names: Vec<&str> = methods
        .as_array()
        .map(|methods| {
            methods
                .iter()
                .filter_map(Value::as_str)
                .filter(|method| {
                    (1..=128).contains(&method.len())
                        && method.bytes().all(|byte| byte.is_ascii_graphic())
                        && !shell_owned(method)
                })
                .take(METHOD_LIMIT)
                .collect()
        })
        .unwrap_or_default();
    names.sort_unstable();
    names.dedup();
    let text = (capabilities.is_object() || !names.is_empty())
        .then(|| {
            serde_json::json!({
                "capabilities": if capabilities.is_object() { capabilities.clone() } else { serde_json::json!({}) },
                "methods": names,
            })
            .to_string()
        })
        .filter(|text| text.len() <= crate::state::SERVER_LIMIT);
    let methods: HashSet<String> = text
        .iter()
        .flat_map(|_| names.iter().map(|name| (*name).to_owned()))
        .collect();
    let fold = match (&text, revision) {
        (None, Value::Null) => 0,
        (text, revision) => ipc::catalog_revision(
            format!("{}\n{revision}", text.as_deref().unwrap_or_default()).as_bytes(),
        ),
    };
    (text, methods, fold)
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct ToolPolicy {
    timeout: TimeoutClass,
    pub(crate) client_name: bool,
    /// Listed only for AI apps whose owner lets them confirm requests in chat.
    chat_confirm: bool,
    /// A Compact proxy, which calls the tool named in its `tool` argument.
    proxy: bool,
}

/// Whether this shell has every feature a tool's `requires` policy names. A value this binary cannot read counts as a
/// feature it lacks: the field exists so a restriction never fails open.
fn has_required(value: Option<&Value>) -> bool {
    match value {
        None => true,
        Some(Value::Array(features)) => features.iter().all(|feature| {
            feature
                .as_str()
                .is_some_and(|feature| crate::RENDERER_FEATURES.contains(&feature))
        }),
        Some(_) => false,
    }
}

/// The definition AI apps receive: the site's own JSON, so a field this binary does not know still reaches them. Only
/// PixelDoll's routing policy is taken out; `_meta` and `icons` pass in their MCP shapes.
fn wire_definition(mut definition: Value) -> Value {
    let Some(tool) = definition.as_object_mut() else {
        return definition;
    };
    if let Some(annotations) = tool.get_mut("annotations").and_then(Value::as_object_mut) {
        annotations.remove("desktop");
        if annotations.is_empty() {
            tool.remove("annotations");
        }
    }
    if !tool.get("_meta").is_none_or(Value::is_object) {
        tool.remove("_meta");
    }
    if !tool.get("icons").is_none_or(Value::is_array) {
        tool.remove("icons");
    }
    definition
}

/// The profiles that list a tool, from its `list` policy: a profile name, an array of them,
/// or `none` (an old name kept as an alias: listed nowhere, still routed). Without one, `full`. None for a value this
/// binary cannot read, which refuses the tool: a listing restricts it, so guessing would fail open. A proxy is listed
/// only where its targets are not.
fn listing(value: Option<&Value>) -> Option<Vec<Profile>> {
    let word = |name: &str| match name {
        "none" => Some(Vec::new()),
        name => Profile::parse(name).map(|profile| vec![profile]),
    };
    match value {
        None => Some(vec![Profile::full()]),
        Some(Value::String(name)) => word(name),
        Some(Value::Array(names)) => {
            let mut profiles = Vec::new();
            for name in names {
                for profile in word(name.as_str()?)? {
                    if !profiles.contains(&profile) {
                        profiles.push(profile);
                    }
                }
            }
            Some(profiles)
        }
        Some(_) => None,
    }
}

impl RendererCatalog {
    /// The profile this catalog lists for `profile`: itself when defined, else the default.
    fn resolve<'a>(&'a self, profile: &'a Profile) -> &'a Profile {
        if self.names.contains(profile) {
            profile
        } else {
            &self.names[0]
        }
    }

    fn view(&self, profile: &Profile, chat: bool) -> usize {
        let index = self
            .names
            .iter()
            .position(|name| name == profile)
            .unwrap_or(0);
        index * 2 + chat as usize
    }
}

/// A named class or a number of seconds. Seconds are
/// clamped to the longest call the bridge allows; anything else is the standard timeout.
#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(from = "TimeoutValue")]
enum TimeoutClass {
    #[default]
    Standard,
    Interactive,
    Seconds(u64),
}

#[derive(Deserialize)]
#[serde(untagged)]
enum TimeoutValue {
    Seconds(u64),
    Class(TimeoutName),
    Other(serde::de::IgnoredAny),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum TimeoutName {
    Standard,
    Interactive,
    #[serde(other)]
    Unknown,
}

impl From<TimeoutValue> for TimeoutClass {
    fn from(value: TimeoutValue) -> Self {
        match value {
            TimeoutValue::Seconds(seconds) => Self::Seconds(seconds),
            TimeoutValue::Class(TimeoutName::Interactive) => Self::Interactive,
            _ => Self::Standard,
        }
    }
}

impl ToolPolicy {
    fn deadline(self) -> Duration {
        match self.timeout {
            TimeoutClass::Interactive => MAX_CALL_TIMEOUT,
            TimeoutClass::Seconds(seconds) => {
                Duration::from_secs(seconds).clamp(Duration::from_secs(1), LONGEST_CALL_TIMEOUT)
            }
            _ => STANDARD_CALL_TIMEOUT,
        }
    }
}

pub(crate) fn sanitize_client_name(name: &str) -> String {
    name.chars().filter(|c| !c.is_control()).take(80).collect()
}

/// What Studio registers: its tool definitions, the server instructions and the per-app profile table. Fields a newer
/// site adds are ignored, and only the tools can refuse a registration.
#[derive(Deserialize)]
struct Registration {
    tools: Vec<Value>,
    #[serde(default)]
    instructions: Value,
    #[serde(default)]
    profiles: Value,
    /// The MCP capabilities Studio serves besides tools, and the protocol methods it answers itself.
    #[serde(default)]
    capabilities: Value,
    #[serde(default)]
    methods: Value,
    /// Anything that changes when the answers to those methods change, so the companion announces it.
    #[serde(default)]
    revision: Value,
}

fn catalog_packet(value: Value) -> Result<RendererCatalog, BridgeError> {
    // Bound the raw definitions as well as the MCP response, including fields
    // the SDK drops when decoding web-only annotations.
    ipc::encode(&value, CATALOG_LIMIT)?;
    let Registration {
        tools: definitions,
        instructions,
        profiles,
        capabilities,
        methods,
        revision,
    } = serde_json::from_value(value).map_err(|_| BridgeError::InvalidMessage)?;
    let (server, methods, server_revision) = server_part(&capabilities, &methods, &revision);
    let mut profiles = ProfileTable::registered(&profiles);
    // Invalid text falls back to the compiled instructions instead of refusing the tools.
    let instructions = instructions
        .as_str()
        .filter(|text| crate::state::valid_instructions(text))
        .map(str::to_owned);
    if definitions.is_empty() {
        return Err(BridgeError::InvalidMessage);
    }
    let mut tools = Vec::with_capacity(definitions.len());
    let mut policies = HashMap::new();
    let mut refused = HashSet::new();
    for definition in definitions {
        // One definition this binary cannot use costs only that tool: it is neither listed nor called, and the rest of
        // the catalog stays, so a site deploy can never empty every installed shell's list.
        let name = definition["name"].as_str().unwrap_or_default().to_owned();
        // A name used twice is ambiguous: the first definition decides, read or refused, and a later one is dropped.
        if refused.contains(&name) || policies.contains_key(&name) {
            crate::log_error(&BridgeError::InvalidMessage);
            continue;
        }
        let mut refuse = || {
            if !name.is_empty() {
                refused.insert(name.clone());
            }
            crate::log_error(&BridgeError::InvalidMessage);
        };
        // A policy this binary cannot read may restrict the tool (chat-only, a proxy, its listing, a feature it needs),
        // so the default would fail open.
        let desktop = &definition["annotations"]["desktop"];
        let Ok(policy) = definition["annotations"]
            .get("desktop")
            .map(|metadata| serde_json::from_value::<ToolPolicy>(metadata.clone()))
            .transpose()
        else {
            refuse();
            continue;
        };
        let policy = policy.unwrap_or_default();
        let Some(lists) =
            listing(desktop.get("list")).filter(|_| has_required(desktop.get("requires")))
        else {
            refuse();
            continue;
        };
        // The SDK's types only check the definition; `_meta` and `icons` pass as the site wrote them.
        let mut checked = definition.clone();
        if let Some(fields) = checked.as_object_mut() {
            fields.remove("_meta");
            fields.remove("icons");
        }
        let usable = serde_json::from_value::<Tool>(checked).is_ok_and(|tool| {
            !tool.name.is_empty()
                && !tool.name.starts_with('$')
                && tool.input_schema.get("type").and_then(Value::as_str) == Some("object")
        });
        if !usable {
            refuse();
            continue;
        }
        policies.insert(name, policy);
        tools.push((wire_definition(definition), lists));
    }
    // A catalog with no tool this binary can use refuses the registration, as an empty one does.
    if tools.is_empty() {
        return Err(BridgeError::InvalidMessage);
    }
    // A profile exists when a tool lists it. The default comes first; one no tool lists is replaced by Full, or by the
    // first listed profile when no tool lists Full either, so an AI app is never sent to an empty list by name alone.
    // Names past the limit list the default instead.
    let listed: Vec<&Profile> = tools.iter().flat_map(|(_, lists)| lists).collect();
    if !listed.contains(&&profiles.default) {
        let full = Profile::full();
        profiles.default = match listed.first() {
            Some(first) if !listed.contains(&&full) => (*first).clone(),
            _ => full,
        };
    }
    let mut names = vec![profiles.default.clone()];
    for profile in listed {
        if !names.contains(profile) {
            if names.len() == PROFILE_LIMIT {
                crate::log_error(&BridgeError::InvalidMessage);
                break;
            }
            names.push(profile.clone());
        }
    }
    let mut packets = Vec::with_capacity(names.len() * 2);
    for profile in &names {
        for chat in [false, true] {
            let listed: Vec<Value> = tools
                .iter()
                .filter(|(tool, lists)| {
                    lists.contains(profile)
                        && (chat
                            || !policies[tool["name"].as_str().unwrap_or_default()].chat_confirm)
                })
                .map(|(tool, _)| tool.clone())
                .collect();
            packets.push(ipc::encode(&Response::Catalog(listed), CATALOG_LIMIT)?);
        }
    }
    Ok(RendererCatalog {
        // Folded in so the companion announces a change to the server part as it does a change to the tools.
        revisions: packets
            .iter()
            .map(|packet| ipc::catalog_revision(packet) ^ server_revision)
            .collect(),
        names,
        packets,
        policies,
        refused,
        profiles,
        instructions,
        server,
        methods,
    })
}

impl Drop for Broker {
    fn drop(&mut self) {
        self.listener.abort();
    }
}

fn channels() -> (Outgoing, Incoming) {
    let (requests, receive_requests) = mpsc::channel(QUEUE_LIMIT);
    // Each delivered call can produce one cancellation. A closed session holds its
    // lease slot until next takes the close notice. No request queue space is needed.
    let (cancellations, receive_cancellations) = mpsc::unbounded_channel();
    (
        Outgoing {
            requests,
            cancellations,
        },
        Incoming {
            requests: receive_requests,
            cancellations: receive_cancellations,
        },
    )
}

fn mark_delivered(
    state: &Shared,
    call: &mut Call,
    generation: u64,
    renderer_generation: u64,
) -> bool {
    let Ok(mut state) = state.lock() else {
        return false;
    };
    let profile = state.profile(
        call.reported_client_name.as_deref(),
        call.input.as_ref().and_then(|input| input.profile.as_ref()),
    );
    let State {
        pending,
        sessions,
        renderer,
        continuations,
        ..
    } = &mut *state;
    let Some(reply) = pending.get_mut(&call.id) else {
        return false;
    };
    if reply.generation != generation || reply.sender.is_none() {
        return false;
    }
    let current = renderer.0.borrow();
    let Some(catalog) = current
        .catalog
        .as_ref()
        .filter(|_| current.generation == renderer_generation)
    else {
        if let Some(sender) = reply.sender.take() {
            let _ = sender.send(Err(RemoteError::Disconnected));
        }
        return false;
    };
    let Some(lease) = sessions.get_mut(&reply.session) else {
        return false;
    };
    // A protocol method reaches Studio only while the page that is running registered it.
    if call
        .method
        .as_ref()
        .is_some_and(|method| !catalog.methods.contains(method))
    {
        if let Some(sender) = reply.sender.take() {
            let _ = sender.send(Err(RemoteError::InvalidMessage));
        }
        return false;
    }
    // A proxy waits and names the client as the tool it calls would.
    let proxy = catalog
        .policies
        .get(call.name.as_str())
        .is_some_and(|policy| policy.proxy);
    let target = if proxy {
        call.arguments["tool"].as_str().unwrap_or_default()
    } else {
        call.name.as_str()
    };
    if catalog.refused.contains(call.name.as_str()) || catalog.refused.contains(target) {
        if let Some(sender) = reply.sender.take() {
            let _ = sender.send(Err(RemoteError::InvalidMessage));
        }
        return false;
    }
    let policy = catalog.policies.get(target).copied().unwrap_or_default();
    if let Some(watched) = call.watches() {
        // A watch follows an open question this broker delivered to the same AI app, and answers nothing.
        if call.resumes().is_some()
            || !continuations
                .get(watched)
                .is_some_and(|entry| entry.session == reply.session && entry.accepted.is_none())
        {
            if let Some(sender) = reply.sender.take() {
                let _ = sender.send(Err(RemoteError::InvalidMessage));
            }
            return false;
        }
    }
    if let Some(resume) = call.resumes() {
        // A resume answers a question this broker delivered to the same AI app, once.
        let Some(asked) = continuations
            .get_mut(&resume.continuation)
            .filter(|entry| entry.session == reply.session && entry.accepted.is_none())
        else {
            if let Some(sender) = reply.sender.take() {
                let _ = sender.send(Err(RemoteError::InvalidMessage));
            }
            return false;
        };
        asked.accepted = Some(
            resume
                .answers
                .values()
                .any(|answer| answer.action == ElicitAction::Accept),
        );
    }
    let reported = call.reported_client_name.take();
    if let Some(input) = &mut call.input {
        input.profile = profile;
        input.client = reported
            .as_deref()
            .map(sanitize_client_name)
            .filter(|name| !name.is_empty());
    }
    call.client_name = reported
        .filter(|_| policy.client_name)
        .as_deref()
        .map(sanitize_client_name)
        .filter(|name| !name.is_empty());
    if let Some(timeout) = reply.timeout.take() {
        // A resume or watch waits while the user finishes answering, like any interactive call.
        let deadline = if call.resumes().is_some() || call.watches().is_some() {
            MAX_CALL_TIMEOUT
        } else {
            policy.deadline()
        };
        let _ = timeout.send(deadline);
    }
    reply.elicits = call
        .input
        .as_ref()
        .is_some_and(|input| !input.modes.is_empty());
    reply.delivered = true;
    lease.delivered = true;
    true
}

async fn listen(
    mut listener: platform::Listener,
    outgoing: Outgoing,
    state: Shared,
    revoked: watch::Receiver<u64>,
) {
    let mut peers = JoinSet::new();
    let call_slots = Arc::new(Semaphore::new(MAX_CALLS));
    loop {
        tokio::select! {
            Some(_) = peers.join_next(), if !peers.is_empty() => {}
            accepted = listener.accept(), if peers.len() < MAX_PEERS => match accepted {
                Ok(Some(peer)) => {
                    peers.spawn(handle_peer(
                        peer,
                        outgoing.clone(),
                        state.clone(),
                        revoked.clone(),
                        call_slots.clone(),
                        crate::is_enabled,
                    ));
                }
                Ok(None) => crate::log_error(&BridgeError::Unauthorized),
                Err(_) => {
                    crate::log_error(&BridgeError::Transport);
                    sleep(HANDSHAKE_TIMEOUT).await;
                }
            },
        }
    }
}

async fn handle_peer(
    mut stream: impl AsyncReadExt + AsyncWriteExt + Unpin,
    outgoing: Outgoing,
    state: Shared,
    revoked: watch::Receiver<u64>,
    call_slots: Arc<Semaphore>,
    is_enabled: impl Fn() -> Result<bool, BridgeError>,
) {
    let request = timeout(HANDSHAKE_TIMEOUT, async {
        stream
            .write_all(GREETING)
            .await
            .map_err(|_| BridgeError::Disconnected)?;
        ipc::read_frame::<Request>(&mut stream, REQUEST_LIMIT).await
    })
    .await;
    let response = match request {
        Ok(Ok(Request::Call { call, lease })) => {
            let Ok(_slot) = call_slots.try_acquire() else {
                send_reply(&mut stream, Err(RemoteError::Busy)).await;
                return;
            };
            if let Some(reply) = wait_for_gui(
                call,
                &lease,
                &mut stream,
                outgoing,
                state,
                revoked,
                is_enabled,
            )
            .await
            {
                send_reply(&mut stream, reply).await;
            }
            return;
        }
        Ok(Ok(Request::OpenSession { session })) => {
            match hold_lease(&mut stream, state, outgoing, session, revoked, is_enabled).await {
                Ok(()) => return,
                Err(error) => Err(error),
            }
        }
        Ok(Ok(Request::CatalogRevision { client, profile })) => check_enabled(is_enabled)
            .and_then(|()| current_catalog_revision(&state, client.as_deref(), profile.as_ref()))
            .and_then(|revision| {
                ipc::encode(&Response::CatalogRevision(revision), REQUEST_LIMIT)
                    .map_err(|_| RemoteError::InvalidMessage)
            }),
        Ok(Ok(Request::ListTools { client, profile })) => {
            let Ok(_slot) = call_slots.try_acquire() else {
                send_reply(&mut stream, Err(RemoteError::Busy)).await;
                return;
            };
            let mut revoked = revoked;
            revoked.borrow_and_update();
            if let Err(error) = check_enabled(&is_enabled) {
                send_reply(&mut stream, Err(error)).await;
                return;
            }
            let catalog = tokio::select! {
                biased;
                _ = revoked.changed() => Err(RemoteError::Disabled),
                _ = stream.read_u8() => return,
                result = timeout(STARTUP_TIMEOUT, ready_catalog(&state, client.as_deref(), profile.as_ref())) => {
                    result.unwrap_or(Err(RemoteError::StartupTimeout))
                }
            };
            send_reply(
                &mut stream,
                catalog.and_then(|packet| {
                    if revoked.has_changed().unwrap_or(true) {
                        return Err(RemoteError::Disabled);
                    }
                    check_enabled(is_enabled)?;
                    Ok(packet)
                }),
            )
            .await;
            return;
        }
        Ok(Err(BridgeError::TooLarge)) => Err(RemoteError::TooLarge),
        Ok(Err(BridgeError::InvalidMessage)) => Err(RemoteError::InvalidMessage),
        _ => return,
    };
    send_reply(&mut stream, response).await;
}

fn current_catalog_revision(
    state: &Shared,
    client: Option<&str>,
    launch: Option<&Profile>,
) -> Result<u64, RemoteError> {
    let state = state.lock().map_err(|_| RemoteError::State)?;
    // The view reads the registered table, so take it before holding the renderer state.
    let view = state
        .view(client, launch)
        .ok_or(RemoteError::Disconnected)?;
    let current = state.renderer.0.borrow();
    if current.reload_from.is_some() || !current.is_ready() {
        return Err(RemoteError::Disconnected);
    }
    let catalog = current.catalog.as_ref().ok_or(RemoteError::Disconnected)?;
    catalog
        .revisions
        .get(view)
        .copied()
        .ok_or(RemoteError::Disconnected)
}

/// The current catalog for the AI app named `client`: its profile's tools, with the chat-only tools when its owner lets
/// it confirm in chat.
async fn ready_catalog(state: &Shared, client: Option<&str>, launch: Option<&Profile>) -> Reply {
    let mut renderer = state
        .lock()
        .map_err(|_| RemoteError::State)?
        .renderer
        .0
        .subscribe();
    {
        let ready = renderer
            .wait_for(|current| current.reload_from.is_some() || current.is_ready())
            .await
            .map_err(|_| RemoteError::Disconnected)?;
        if ready.reload_from.is_some() {
            return Err(RemoteError::Reloading);
        }
    }
    // The registered table decides Automatic, so resolve the profile only once a catalog is in.
    let mut state = state.lock().map_err(|_| RemoteError::State)?;
    // A reload may have begun between the wait and the lock.
    if state.renderer.0.borrow().reload_from.is_some() {
        return Err(RemoteError::Reloading);
    }
    if let Some(name) = client.map(sanitize_client_name)
        && let Some(automatic) = state.automatic_profile(Some(&name), launch)
    {
        state.automatic.insert(name, automatic);
    }
    let view = state
        .view(client, launch)
        .ok_or(RemoteError::Disconnected)?;
    let current = state.renderer.0.borrow();
    current
        .catalog
        .as_ref()
        .and_then(|catalog| catalog.packets.get(view).cloned())
        .ok_or(RemoteError::Disconnected)
}

async fn write_reply(stream: &mut (impl AsyncWriteExt + Unpin), response: Reply) -> bool {
    let bytes = match response {
        Ok(bytes) => bytes,
        Err(error) => match ipc::encode(&Response::Error(error), REPLY_LIMIT) {
            Ok(bytes) => bytes,
            Err(error) => {
                crate::log_error(&error);
                return false;
            }
        },
    };
    if matches!(
        timeout(HANDSHAKE_TIMEOUT, ipc::write_frame(stream, &bytes)).await,
        Ok(Ok(()))
    ) {
        true
    } else {
        crate::log_error(&BridgeError::Disconnected);
        false
    }
}

async fn send_reply(stream: &mut (impl AsyncReadExt + AsyncWriteExt + Unpin), response: Reply) {
    if write_reply(stream, response).await {
        // Keep the Windows server handle alive until the client drains the response and closes.
        let _ = timeout(HANDSHAKE_TIMEOUT, stream.read_u8()).await;
    }
}

async fn hold_lease(
    stream: &mut (impl AsyncReadExt + AsyncWriteExt + Unpin),
    state: Shared,
    outgoing: Outgoing,
    session: String,
    mut revoked: watch::Receiver<u64>,
    is_enabled: impl FnOnce() -> Result<bool, BridgeError>,
) -> Result<(), RemoteError> {
    let generation = *revoked.borrow_and_update();
    check_enabled(is_enabled)?;
    if uuid::Uuid::parse_str(&session).is_err() {
        return Err(RemoteError::InvalidMessage);
    }
    let token = uuid::Uuid::new_v4().to_string();
    let opened = ipc::encode(
        &Response::LeaseOpened {
            token: token.clone(),
        },
        REPLY_LIMIT,
    )
    .map_err(|_| RemoteError::InvalidMessage)?;
    let (notices, mut outbox) = mpsc::channel(NOTICE_QUEUE);
    {
        let mut state = state.lock().map_err(|_| RemoteError::State)?;
        if state.sessions.len() >= MAX_LEASES || state.sessions.contains_key(&session) {
            return Err(RemoteError::Busy);
        }
        state.sessions.insert(
            session.clone(),
            LeaseEntry {
                token: Some(token),
                generation,
                delivered: false,
                notices,
                noticed: (Instant::now(), 0),
            },
        );
    }
    let _lease = LeaseGuard {
        session,
        state,
        controls: outgoing.cancellations,
    };
    if write_reply(stream, Ok(opened)).await {
        // The companion holds the stream open and never writes again. Studio's notifications for this AI app leave
        // on it; a companion that stops reading ends its lease.
        loop {
            tokio::select! {
                biased;
                _ = revoked.changed() => break,
                _ = stream.read_u8() => break,
                Some(frame) = outbox.recv() => {
                    if !write_reply(stream, Ok(frame)).await {
                        break;
                    }
                }
            }
        }
    }
    Ok(())
}

struct LeaseGuard {
    session: String,
    state: Shared,
    controls: mpsc::UnboundedSender<Call>,
}

impl Drop for LeaseGuard {
    fn drop(&mut self) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let Some(lease) = state.sessions.get_mut(&self.session) else {
            return;
        };
        let delivered = lease.delivered;
        lease.token = None;
        let session = &self.session;
        state
            .continuations
            .retain(|_, entry| &entry.session != session);
        for (id, reply) in &mut state.pending {
            if reply.session == self.session {
                if let Some(sender) = reply.sender.take() {
                    let _ = sender.send(Err(RemoteError::Disconnected));
                }
                if reply.delivered {
                    let _ = self.controls.send(Call::notification(
                        id.clone(),
                        self.session.clone(),
                        "$cancel",
                    ));
                    reply.delivered = false;
                }
            }
        }
        if delivered {
            // Prevent reopening this session until the GUI has taken the revocation.
            let _ = self.controls.send(Call::notification(
                uuid::Uuid::new_v4().to_string(),
                self.session.clone(),
                "$session.closed",
            ));
        } else {
            state.sessions.remove(&self.session);
        }
    }
}

fn check_enabled(
    is_enabled: impl FnOnce() -> Result<bool, BridgeError>,
) -> Result<(), RemoteError> {
    match is_enabled() {
        Ok(true) => Ok(()),
        Ok(false) => Err(RemoteError::Disabled),
        Err(_) => Err(RemoteError::State),
    }
}

async fn wait_for_gui(
    call: Call,
    lease: &str,
    stream: &mut (impl AsyncReadExt + AsyncWriteExt + Unpin),
    outgoing: Outgoing,
    state: Shared,
    mut revoked: watch::Receiver<u64>,
    is_enabled: impl FnOnce() -> Result<bool, BridgeError>,
) -> Option<Reply> {
    let generation = *revoked.borrow_and_update();
    if let Err(error) = check_enabled(is_enabled) {
        return Some(Err(error));
    }
    if uuid::Uuid::parse_str(&call.id).is_err()
        || uuid::Uuid::parse_str(&call.session).is_err()
        // A call names a tool or a protocol method, never both.
        || call.name.is_empty() != call.method.is_some()
        || call.name.starts_with('$')
        || !call.arguments.is_object()
    {
        return Some(Err(RemoteError::InvalidMessage));
    }
    let (sender, mut receiver) = oneshot::channel();
    let (timeout_sender, mut timeout_receiver) = oneshot::channel();
    let mut guard = match PendingCall::insert(
        state,
        &call,
        lease,
        generation,
        sender,
        Some(timeout_sender),
        outgoing.cancellations,
    ) {
        Ok(guard) => guard,
        Err(error) => return Some(Err(error)),
    };
    let (notices, mut outbox) = mpsc::channel(NOTICE_QUEUE);
    match guard.state.lock() {
        Ok(mut state) => {
            if let Some(reply) = state.pending.get_mut(&guard.id) {
                reply.notices = Some(notices);
            }
        }
        Err(_) => return Some(Err(RemoteError::State)),
    }
    let started = Instant::now();
    if outgoing.requests.try_send(call).is_err() {
        return Some(Err(RemoteError::Busy));
    }
    let mut deadline = std::pin::pin!(sleep_until(started + STANDARD_CALL_TIMEOUT));
    let mut awaiting_delivery = true;
    let response = loop {
        tokio::select! {
            biased;
            _ = revoked.changed() => break Some(Err(RemoteError::Disabled)),
            // Each connection carries one request. Extra bytes and EOF both end this request.
            _ = stream.read_u8() => break None,
            // Studio's notifications for this call, in the order it sent them.
            Some(frame) = outbox.recv() => {
                if !write_reply(stream, Ok(frame)).await {
                    break None;
                }
            }
            result = &mut receiver => {
                guard.abandoned = result.is_err();
                // One that Studio sent just before it replied still leaves first.
                let mut open = true;
                while let Ok(frame) = outbox.try_recv() {
                    open = open && write_reply(stream, Ok(frame)).await;
                }
                break result.ok().filter(|_| open);
            }
            // Calls can queue during cold startup. Only the renderer that actually
            // takes the call may choose a longer deadline, measured from admission.
            Ok(duration) = &mut timeout_receiver, if awaiting_delivery => {
                awaiting_delivery = false;
                deadline.as_mut().reset(started + duration);
            }
            _ = &mut deadline => break Some(Err(RemoteError::CallTimeout)),
        }
    };
    drop(guard);
    response
}

struct PendingCall {
    id: String,
    state: Shared,
    cancellations: mpsc::UnboundedSender<Call>,
    abandoned: bool,
}

impl PendingCall {
    fn insert(
        state: Shared,
        call: &Call,
        lease: &str,
        generation: u64,
        sender: oneshot::Sender<Reply>,
        timeout: Option<oneshot::Sender<Duration>>,
        cancellations: mpsc::UnboundedSender<Call>,
    ) -> Result<Self, RemoteError> {
        let id = call.id.clone();
        {
            use std::collections::hash_map::Entry;

            let mut state = state.lock().map_err(|_| RemoteError::State)?;
            let active = state
                .sessions
                .get(&call.session)
                .filter(|entry| entry.generation == generation)
                .and_then(|entry| entry.token.as_deref());
            if active != Some(lease) {
                return Err(RemoteError::LeaseExpired);
            }
            if state.renderer.0.borrow().reload_from.is_some() {
                return Err(RemoteError::Reloading);
            }
            let Entry::Vacant(slot) = state.pending.entry(id.clone()) else {
                return Err(RemoteError::InvalidMessage);
            };
            slot.insert(PendingReply {
                session: call.session.clone(),
                generation,
                sender: Some(sender),
                delivered: false,
                timeout,
                elicits: false,
                notices: None,
            });
        }
        Ok(Self {
            id,
            state,
            cancellations,
            abandoned: true,
        })
    }
}

impl Drop for PendingCall {
    fn drop(&mut self) {
        if let Ok(mut state) = self.state.lock() {
            let reply = state.pending.remove(&self.id);
            if self.abandoned
                && let Some(reply) = reply.filter(|reply| reply.delivered)
            {
                let event = Call::notification(self.id.clone(), reply.session, "$cancel");
                // Failure means the GUI broker has already gone away.
                let _ = self.cancellations.send(event);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(name: &str) -> Profile {
        Profile::parse(name).unwrap()
    }
    use serde_json::json;
    use std::task::{Context, Waker};
    use tokio::io::{DuplexStream, duplex};

    /// A registration of these tool definitions with an app table like the site's.
    /// The tool names `catalog` lists for `profile`.
    fn listed(catalog: &RendererCatalog, profile: &Profile, chat: bool) -> Vec<String> {
        let Ok(Response::Catalog(tools)) =
            serde_json::from_slice(&catalog.packets[catalog.view(profile, chat)])
        else {
            panic!("catalog")
        };
        tools
            .into_iter()
            .map(|tool| tool["name"].as_str().unwrap().to_owned())
            .collect()
    }

    fn registration(definitions: Value) -> Value {
        json!({
            "tools": definitions,
            "profiles": {
                "apps": [["visual studio code", "compact"], ["vscode", "compact"], ["windsurf", "compact"], ["opencode", "compact"]],
                "default": "full"
            }
        })
    }

    fn test_call(session: String) -> Call {
        Call {
            id: uuid::Uuid::new_v4().to_string(),
            session,
            client_name: None,
            reported_client_name: None,
            name: "pixeldoll_overview".into(),
            method: None,
            arguments: json!({}),
            input: None,
        }
    }

    #[derive(Clone)]
    struct TestPeers {
        outgoing: Outgoing,
        state: Shared,
        revoked: watch::Receiver<u64>,
        call_slots: Arc<Semaphore>,
    }

    impl TestPeers {
        async fn request(&self, request: Request) -> (DuplexStream, JoinHandle<()>) {
            self.request_with_access(request, true).await
        }

        async fn request_with_access(
            &self,
            request: Request,
            enabled: bool,
        ) -> (DuplexStream, JoinHandle<()>) {
            let (mut client, peer) = duplex(1024);
            let Self {
                outgoing,
                state,
                revoked,
                call_slots,
            } = self.clone();
            let task = tokio::spawn(handle_peer(
                peer,
                outgoing,
                state,
                revoked,
                call_slots,
                move || Ok(enabled),
            ));
            let mut greeting = [0; GREETING.len()];
            client.read_exact(&mut greeting).await.unwrap();
            assert_eq!(&greeting, GREETING);
            ipc::write_frame(&mut client, &ipc::encode(&request, REQUEST_LIMIT).unwrap())
                .await
                .unwrap();
            (client, task)
        }

        async fn open(&self, session: &str) -> (String, DuplexStream, JoinHandle<()>) {
            let (mut stream, task) = self
                .request(Request::OpenSession {
                    session: session.to_owned(),
                })
                .await;
            let Response::LeaseOpened { token } =
                ipc::read_frame(&mut stream, REPLY_LIMIT).await.unwrap()
            else {
                panic!("lease was not accepted");
            };
            (token, stream, task)
        }
    }

    fn test_broker() -> (Broker, TestPeers) {
        let (outgoing, incoming) = channels();
        let (revocation, revoked) = watch::channel(0);
        let broker = Broker {
            listener: tokio::spawn(std::future::pending()),
            incoming: AsyncMutex::new(incoming),
            state: Shared::default(),
            controls: outgoing.cancellations.clone(),
            revocation,
            consent_update: Mutex::new(()),
            instructions: None,
        };
        let peers = TestPeers {
            outgoing,
            state: broker.state.clone(),
            revoked,
            call_slots: Arc::new(Semaphore::new(MAX_CALLS)),
        };
        (broker, peers)
    }

    #[tokio::test]
    async fn host_answers_are_attested_once_per_question_and_end_with_the_session() {
        let (broker, peers) = test_broker();
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(registration(
                    json!([{ "name": "pixeldoll_overview", "inputSchema": { "type": "object" } }]),
                )),
            )
            .unwrap();
        let session = uuid::Uuid::new_v4().to_string();
        let (lease, stream, task) = peers.open(&session).await;
        let input = |resume: Option<(&str, ElicitAction)>| CallInput {
            modes: vec![ElicitMode::Form],
            client: None,
            resume: resume.map(|(continuation, action)| Resume {
                continuation: continuation.into(),
                answers: [(
                    "approve".into(),
                    ElicitAnswer {
                        action,
                        content: None,
                        reason: None,
                    },
                )]
                .into(),
            }),
            watch: None,
            profile: None,
            protocol_version: None,
            request: None,
        };
        let watch = |continuation: &str| CallInput {
            watch: Some(continuation.into()),
            ..input(None)
        };
        let deliver = |input: CallInput| {
            let mut call = test_call(session.clone());
            call.input = Some(input);
            call.reported_client_name = Some("Claude Code".into());
            let (sender, receiver) = oneshot::channel();
            let pending = PendingCall::insert(
                broker.state.clone(),
                &call,
                &lease,
                0,
                sender,
                None,
                peers.outgoing.cancellations.clone(),
            )
            .unwrap_or_else(|error| panic!("{error:?}"));
            let delivered = mark_delivered(&broker.state, &mut call, 0, 0);
            (call, delivered, receiver, pending)
        };
        // Access is injected so the test never depends on this machine's real AI app access setting.
        async fn ask(broker: &Broker, id: &str) -> String {
            let continuation = uuid::Uuid::new_v4().to_string();
            broker
                .reply_with(
                    id,
                    json!({ "inputRequired": { "continuation": continuation, "requests": {} } }),
                    || Ok(true),
                )
                .unwrap();
            continuation
        }

        let (call, delivered, _receiver, _pending) = deliver(input(None));
        assert!(delivered);
        assert_eq!(
            call.input.unwrap().client.as_deref(),
            Some("Claude Code"),
            "the broker names the app for its answer preference"
        );
        let accepted = ask(&broker, &call.id).await;
        assert!(
            !broker.take_host_answer(&session, &accepted),
            "not answered yet"
        );

        // Watching an open question waits like an interactive call and answers nothing.
        let (_, delivered, _receiver, _pending) = deliver(watch(&accepted));
        assert!(delivered);
        assert!(!broker.take_host_answer(&session, &accepted));
        let stray = uuid::Uuid::new_v4().to_string();
        let (_, delivered, receiver, _pending) = deliver(watch(&stray));
        assert!(!delivered);
        assert!(matches!(
            receiver.await.unwrap(),
            Err(RemoteError::InvalidMessage)
        ));

        // A resume for a question this broker never delivered is refused before Studio sees it.
        let (_, delivered, receiver, _pending) =
            deliver(input(Some((&stray, ElicitAction::Accept))));
        assert!(!delivered);
        assert!(matches!(
            receiver.await.unwrap(),
            Err(RemoteError::InvalidMessage)
        ));

        let (_, delivered, _receiver, _pending) =
            deliver(input(Some((&accepted, ElicitAction::Accept))));
        assert!(delivered);
        assert!(!broker.take_host_answer("other", &accepted));
        assert!(broker.take_host_answer(&session, &accepted));
        assert!(!broker.take_host_answer(&session, &accepted), "used once");
        // The same question cannot be answered twice.
        let (_, delivered, _receiver, _pending) =
            deliver(input(Some((&accepted, ElicitAction::Accept))));
        assert!(!delivered);

        let (call, _, _receiver, _pending) = deliver(input(None));
        let declined = ask(&broker, &call.id).await;
        deliver(input(Some((&declined, ElicitAction::Decline))));
        assert!(!broker.take_host_answer(&session, &declined));

        // A question still parked when the AI app disconnects can never attest an approval.
        let (call, _, _receiver, _pending) = deliver(input(None));
        let parked = ask(&broker, &call.id).await;
        drop(stream);
        task.await.unwrap();
        assert!(broker.state.lock().unwrap().continuations.is_empty());
        assert!(!broker.take_host_answer(&session, &parked));
    }

    #[tokio::test]
    async fn settings_learn_what_automatic_chose_once_an_app_lists_tools() {
        let (broker, _peers) = test_broker();
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(registration(
                    json!([{ "name": "pixeldoll_overview", "inputSchema": { "type": "object" }, "annotations": { "desktop": { "list": ["full", "compact"] } } }]),
                )),
            )
            .unwrap();
        broker
            .state
            .lock()
            .unwrap()
            .renderer
            .0
            .send_modify(|renderer| renderer.polling = true);
        assert_eq!(broker.automatic_profile("opencode"), None);
        ready_catalog(&broker.state, Some("opencode"), Some(&named("compact")))
            .await
            .unwrap();
        ready_catalog(&broker.state, Some("Claude Code"), None)
            .await
            .unwrap();
        // A Settings choice does not change what Automatic would list.
        broker.set_profiles([("Visual Studio Code".to_owned(), named("full"))]);
        ready_catalog(&broker.state, Some("Visual Studio Code"), None)
            .await
            .unwrap();
        assert_eq!(broker.automatic_profile("opencode"), Some(named("compact")));
        assert_eq!(broker.automatic_profile("Claude Code"), Some(named("full")));
        assert_eq!(
            broker.automatic_profile("Visual Studio Code"),
            Some(named("compact"))
        );
    }

    #[tokio::test]
    async fn chat_confirmation_tools_are_listed_only_for_apps_that_confirm_in_chat() {
        let (broker, _peers) = test_broker();
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(registration(json!([
                    { "name": "pixeldoll_overview", "inputSchema": { "type": "object" } },
                    {
                        "name": "confirm_request",
                        "inputSchema": { "type": "object" },
                        "annotations": { "desktop": { "chatConfirm": true } }
                    }
                ]))),
            )
            .unwrap();
        // Discovery waits for a live poll.
        broker
            .state
            .lock()
            .unwrap()
            .renderer
            .0
            .send_modify(|renderer| renderer.polling = true);
        let listed = |client: Option<&'static str>| {
            let state = broker.state.clone();
            async move {
                let packet = ready_catalog(&state, client, None).await.unwrap();
                let Ok(Response::Catalog(tools)) = serde_json::from_slice(&packet) else {
                    panic!("catalog")
                };
                tools
                    .into_iter()
                    .map(|tool| tool["name"].as_str().unwrap().to_owned())
                    .collect::<Vec<_>>()
            }
        };
        assert_eq!(listed(None).await, ["pixeldoll_overview"]);
        assert_eq!(listed(Some("Claude")).await, ["pixeldoll_overview"]);
        let revision = current_catalog_revision(&broker.state, Some("Claude"), None).unwrap();
        broker.set_chat_clients(["Claude".to_owned()]);
        assert_ne!(
            current_catalog_revision(&broker.state, Some("Claude"), None).unwrap(),
            revision
        );
        assert_eq!(
            current_catalog_revision(&broker.state, Some("Other"), None).unwrap(),
            revision
        );
        assert_eq!(
            listed(Some("Claude")).await,
            ["pixeldoll_overview", "confirm_request"]
        );
        assert_eq!(listed(Some("Other")).await, ["pixeldoll_overview"]);
        broker.set_chat_clients([]);
        assert_eq!(listed(Some("Claude")).await, ["pixeldoll_overview"]);
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(registration(json!([{
                    "name": "pixeldoll_overview",
                    "title": "Updated overview",
                    "inputSchema": { "type": "object" }
                }]))),
            )
            .unwrap();
        assert_ne!(
            current_catalog_revision(&broker.state, Some("Claude"), None).unwrap(),
            revision
        );
    }

    #[tokio::test]
    async fn a_policy_this_binary_cannot_read_hides_and_blocks_only_that_tool() {
        let catalog = catalog_packet(registration(json!([
            { "name": "pixeldoll_overview", "inputSchema": { "type": "object" } },
            // A restricting field this binary cannot read: chat-only would fail open as "every app".
            { "name": "confirm_request", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "chatConfirm": "only some apps", "list": ["full", "compact"] } } },
            // A profile the site adds lists only its own tools, never Full by default.
            { "name": "future_tool", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "list": "minimal" } } },
            // A listing this binary cannot read refuses the tool, as any unreadable restriction does.
            { "name": "odd_tool", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "list": 7 } } }
        ])))
        .unwrap();
        assert!(catalog.refused.contains("confirm_request"));
        assert!(!catalog.policies.contains_key("confirm_request"));
        assert!(catalog.refused.contains("odd_tool"));
        for (profile, expected) in [
            ("full", &["pixeldoll_overview"][..]),
            // No tool lists compact here, so it is not a profile of this catalog and lists the default.
            ("compact", &["pixeldoll_overview"]),
            ("minimal", &["future_tool"]),
        ] {
            for chat in [false, true] {
                assert_eq!(listed(&catalog, &named(profile), chat), expected);
            }
        }
        // A call to the refused tool, directly or through a proxy, fails instead of reaching Studio.
        let (broker, peers) = test_broker();
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(registration(json!([
                    { "name": "pixeldoll_overview", "inputSchema": { "type": "object" } },
                    { "name": "pixeldoll_change", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "list": "compact", "proxy": true } } },
                    { "name": "confirm_request", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "chatConfirm": 3 } } }
                ]))),
            )
            .unwrap();
        let session = uuid::Uuid::new_v4().to_string();
        let (lease, _stream, _task) = peers.open(&session).await;
        for (name, arguments) in [
            ("confirm_request", json!({})),
            (
                "pixeldoll_change",
                json!({ "tool": "confirm_request", "arguments": {} }),
            ),
        ] {
            let mut call = test_call(session.clone());
            call.name = name.into();
            call.arguments = arguments;
            let (sender, receiver) = oneshot::channel();
            let _pending = PendingCall::insert(
                broker.state.clone(),
                &call,
                &lease,
                0,
                sender,
                None,
                peers.outgoing.cancellations.clone(),
            )
            .unwrap_or_else(|error| panic!("{error:?}"));
            assert!(!mark_delivered(&broker.state, &mut call, 0, 0));
            assert!(matches!(
                receiver.await.unwrap(),
                Err(RemoteError::InvalidMessage)
            ));
        }
    }

    #[test]
    fn a_timeout_in_seconds_is_clamped_and_an_unknown_one_is_standard() {
        let timeout = |value: Value| {
            let catalog = catalog_packet(registration(
                json!([{ "name": "tool", "inputSchema": { "type": "object" },
                    "annotations": { "desktop": { "timeout": value } } }]),
            ))
            .unwrap();
            assert!(catalog.refused.is_empty());
            catalog.policies["tool"].deadline()
        };
        assert_eq!(timeout(json!(45)), Duration::from_secs(45));
        assert_eq!(timeout(json!(0)), Duration::from_secs(1));
        assert_eq!(timeout(json!(600)), Duration::from_secs(600));
        assert_eq!(timeout(json!(86_400)), LONGEST_CALL_TIMEOUT);
        assert_eq!(timeout(json!("interactive")), MAX_CALL_TIMEOUT);
        // A class or shape this binary does not know waits the standard time and keeps the tool.
        for unknown in [
            json!("eventually"),
            json!(-5),
            json!(2.5),
            json!({ "max": 9 }),
        ] {
            assert_eq!(timeout(unknown), STANDARD_CALL_TIMEOUT);
        }
    }

    #[test]
    fn each_profile_lists_its_tools_never_a_proxy_beside_its_targets_and_no_alias() {
        let catalog = catalog_packet(registration(json!([
                { "name": "pixeldoll_overview", "inputSchema": { "type": "object" },
                  "annotations": { "desktop": { "list": ["full", "compact"] } } },
                { "name": "edit_slot", "inputSchema": { "type": "object" } },
                { "name": "pixeldoll_change", "inputSchema": { "type": "object" },
                  "annotations": { "desktop": { "list": "compact" } } },
                { "name": "confirm_request", "inputSchema": { "type": "object" },
                  "annotations": { "desktop": { "chatConfirm": true, "list": ["full", "compact"] } } },
                { "name": "manage_or_delete_cloud_copy", "inputSchema": { "type": "object" },
                  "annotations": { "desktop": { "timeout": "interactive", "clientName": true, "list": "none" } } }
            ])),
        )
        .unwrap();
        // An alias is listed nowhere, but its calls still wait for the user and name the AI app.
        let alias = catalog.policies["manage_or_delete_cloud_copy"];
        assert!(alias.client_name);
        assert_eq!(alias.deadline(), MAX_CALL_TIMEOUT);
        let names = |profile: Profile, chat| listed(&catalog, &profile, chat);
        assert_eq!(
            names(named("full"), false),
            ["pixeldoll_overview", "edit_slot"]
        );
        assert_eq!(
            names(named("full"), true),
            ["pixeldoll_overview", "edit_slot", "confirm_request"]
        );
        assert_eq!(
            names(named("compact"), false),
            ["pixeldoll_overview", "pixeldoll_change"]
        );
        assert_eq!(
            names(named("compact"), true),
            ["pixeldoll_overview", "pixeldoll_change", "confirm_request"]
        );
    }

    #[tokio::test]
    async fn the_settings_choice_beats_the_launch_argument_which_beats_the_client_name() {
        let (broker, _peers) = test_broker();
        let profile = |client, launch: Option<&str>| {
            let launch = launch.map(named);
            let state = broker.state.lock().unwrap();
            state.profile(client, launch.as_ref()).unwrap()
        };
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(registration(json!([
                    { "name": "pixeldoll_overview", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "list": ["full", "compact"] } } }
                ]))),
            )
            .unwrap();
        assert_eq!(profile(Some("Claude Code"), None), named("full"));
        assert_eq!(profile(None, None), named("full"));
        assert_eq!(profile(Some("Visual Studio Code"), None), named("compact"));
        assert_eq!(
            profile(Some("Visual Studio Code"), Some("full")),
            named("full")
        );
        assert_eq!(profile(Some("opencode"), Some("compact")), named("compact"));
        // A name this catalog does not define, from the launch or from Settings, lists the default.
        assert_eq!(profile(Some("opencode"), Some("retired")), named("full"));
        broker.set_profiles([("opencode".to_owned(), named("full"))]);
        assert_eq!(profile(Some("opencode"), Some("compact")), named("full"));
        broker.set_profiles([("opencode".to_owned(), named("retired"))]);
        assert_eq!(profile(Some("opencode"), Some("compact")), named("full"));
    }

    #[tokio::test]
    async fn the_registered_table_and_default_decide_automatic_under_settings_and_the_launch() {
        let (broker, _peers) = test_broker();
        let profile = |client, launch: Option<&str>| {
            let launch = launch.map(named);
            let state = broker.state.lock().unwrap();
            state.profile(client, launch.as_ref())
        };
        // Before Studio registers, the shell has no table of its own and lists nothing.
        assert_eq!(profile(Some("opencode"), None), None);
        assert_eq!(profile(Some("Claude Code"), Some("full")), None);
        assert_eq!(broker.automatic_profile("opencode"), None);
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(json!({
                    "tools": [{ "name": "pixeldoll_overview", "inputSchema": { "type": "object" }, "annotations": { "desktop": { "list": ["full", "compact"] } } }],
                    "instructions": "Registered.",
                    "profiles": { "apps": [["Acme", "full"]], "default": "compact" }
                })),
            )
            .unwrap();
        assert_eq!(profile(Some("Acme IDE"), None), Some(named("full")));
        assert_eq!(profile(Some("Claude Code"), None), Some(named("compact")));
        assert_eq!(profile(None, None), Some(named("compact")));
        // Only the site's table decides: OpenCode gets the site's default.
        assert_eq!(profile(Some("opencode"), None), Some(named("compact")));
        assert_eq!(
            profile(Some("Visual Studio Code"), None),
            Some(named("compact"))
        );
        assert_eq!(
            profile(Some("Claude Code"), Some("full")),
            Some(named("full"))
        );
        broker.set_profiles([("Acme IDE".to_owned(), named("compact"))]);
        assert_eq!(
            profile(Some("Acme IDE"), Some("full")),
            Some(named("compact"))
        );
        // Settings names what Automatic chose from the registered table, not the Settings choice.
        broker
            .state
            .lock()
            .unwrap()
            .renderer
            .0
            .send_modify(|renderer| renderer.polling = true);
        ready_catalog(&broker.state, Some("Acme IDE"), None)
            .await
            .unwrap();
        assert_eq!(broker.automatic_profile("Acme IDE"), Some(named("full")));
    }

    #[tokio::test]
    async fn turning_ai_access_on_keeps_the_instructions_studio_already_registered() {
        let (mut broker, _) = test_broker();
        let directory =
            std::env::temp_dir().join(format!("pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4()));
        broker.instructions = Some(directory.clone());
        // Nothing registered yet: nothing to keep, and no directory is created.
        broker.keep_registered_instructions();
        assert!(!directory.exists());
        let mut catalog =
            registration(json!([{ "name": "overview", "inputSchema": { "type": "object" } }]));
        catalog["instructions"] = json!("Registered by Studio.");
        broker
            .renderer_ready(0, RENDERER_ABI, Some(catalog.clone()))
            .unwrap();
        // Studio registered before AI access existed, so its text was not kept.
        assert!(!directory.exists());
        // Turning access on creates the private directory, and the registered text is kept for the next handshake.
        crate::state::set_enabled_at(&directory, true).unwrap();
        broker.keep_registered_instructions();
        assert_eq!(
            crate::state::stored_instructions(&directory).as_deref(),
            Some("Registered by Studio.")
        );
        // The server part is kept beside it, and a registration without one removes the copy.
        assert_eq!(crate::state::stored_server(&directory), None);
        let mut with_methods =
            registration(json!([{ "name": "overview", "inputSchema": { "type": "object" } }]));
        with_methods["instructions"] = json!("Registered by Studio.");
        with_methods["capabilities"] = json!({ "prompts": { "listChanged": true } });
        with_methods["methods"] = json!(["prompts/list", "prompts/get"]);
        broker.renderer_loading(1);
        broker
            .renderer_ready(1, RENDERER_ABI, Some(with_methods))
            .unwrap();
        assert_eq!(
            crate::state::stored_server(&directory),
            Some(json!({
                "capabilities": { "prompts": { "listChanged": true } },
                "methods": ["prompts/get", "prompts/list"]
            }))
        );
        broker.renderer_loading(2);
        broker
            .renderer_ready(2, RENDERER_ABI, Some(catalog))
            .unwrap();
        assert_eq!(crate::state::stored_server(&directory), None);
        assert_eq!(
            crate::state::stored_instructions(&directory).as_deref(),
            Some("Registered by Studio.")
        );
        std::fs::remove_dir_all(&directory).unwrap();
    }

    #[test]
    fn the_site_registers_the_capabilities_and_methods_studio_answers() {
        let tools = json!([{ "name": "pixeldoll_overview", "inputSchema": { "type": "object" } }]);
        let with = |extra: Value| {
            let mut value = registration(tools.clone());
            for (key, field) in extra.as_object().unwrap() {
                value[key] = field.clone();
            }
            catalog_packet(value).unwrap()
        };
        // Nothing registered: tools only, and the revision is the tool list's alone.
        let plain = with(json!({}));
        assert_eq!(plain.server, None);
        assert!(plain.methods.is_empty());
        assert_eq!(plain.revisions[0], ipc::catalog_revision(&plain.packets[0]));

        let registered = with(json!({
            "capabilities": { "prompts": { "listChanged": true }, "capabilityFromNextYear": { "x": 1 } },
            "methods": [
                "prompts/list", "prompts/get", "prompts/list", "skills/list", "methodFromNextYear",
                // What this binary answers or refuses itself is never Studio's to take over.
                "tools/call", "tools/list", "initialize", "ping", "server/discover", "subscriptions/listen",
                "tasks/get", "notifications/cancelled",
                // Studio can tell an AI app of a changed resource and send it log lines, so these are its own.
                "resources/subscribe", "logging/setLevel",
                // Not a method name.
                "", "two words", 7, null, "x".repeat(129)
            ]
        }));
        let mut methods: Vec<&str> = registered.methods.iter().map(String::as_str).collect();
        methods.sort_unstable();
        assert_eq!(
            methods,
            [
                "logging/setLevel",
                "methodFromNextYear",
                "prompts/get",
                "prompts/list",
                "resources/subscribe",
                "skills/list"
            ]
        );
        assert_eq!(
            serde_json::from_str::<Value>(registered.server.as_deref().unwrap()).unwrap(),
            json!({
                "capabilities": { "prompts": { "listChanged": true }, "capabilityFromNextYear": { "x": 1 } },
                "methods": [
                    "logging/setLevel", "methodFromNextYear", "prompts/get", "prompts/list", "resources/subscribe",
                    "skills/list"
                ]
            })
        );
        // The tools are the same, and the revision still changes with the server part or the site's own revision.
        assert_eq!(registered.packets, plain.packets);
        assert_ne!(registered.revisions, plain.revisions);
        let first = with(json!({ "methods": ["prompts/list"], "revision": "prompts-1" }));
        let second = with(json!({ "methods": ["prompts/list"], "revision": "prompts-2" }));
        assert_eq!(first.server, second.server);
        assert_ne!(first.revisions, second.revisions);
        assert_ne!(with(json!({ "revision": 1 })).revisions, plain.revisions);

        // Unreadable parts are left out and never refuse the tools.
        let odd = with(json!({ "capabilities": "all", "methods": "prompts/list" }));
        assert_eq!(odd.server, None);
        assert!(odd.methods.is_empty());
        let capabilities_only = with(json!({ "capabilities": {}, "methods": [] }));
        assert_eq!(
            capabilities_only.server.as_deref(),
            Some(r#"{"capabilities":{},"methods":[]}"#)
        );
        let too_long = with(json!({
            "capabilities": { "x": "y".repeat(crate::state::SERVER_LIMIT) },
            "methods": ["prompts/list"]
        }));
        assert_eq!(too_long.server, None);
        assert!(too_long.methods.is_empty());
        let many: Vec<String> = (0..METHOD_LIMIT + 5)
            .map(|index| format!("m/{index:03}"))
            .collect();
        assert_eq!(with(json!({ "methods": many })).methods.len(), METHOD_LIMIT);
    }

    #[tokio::test]
    async fn a_protocol_method_reaches_studio_only_while_its_page_registered_it() {
        let (broker, peers) = test_broker();
        let mut catalog = registration(
            json!([{ "name": "pixeldoll_overview", "inputSchema": { "type": "object" } }]),
        );
        catalog["methods"] = json!(["prompts/list"]);
        broker
            .renderer_ready(0, RENDERER_ABI, Some(catalog))
            .unwrap();
        let session = uuid::Uuid::new_v4().to_string();
        let (lease, _stream, _task) = peers.open(&session).await;
        let method_call = |method: &str| {
            let mut call = test_call(session.clone());
            call.name = String::new();
            call.method = Some(method.into());
            call.arguments =
                json!({ "params": { "cursor": "c1" }, "protocolVersion": "2025-06-18" });
            call.reported_client_name = Some("Fi\nxture".into());
            call.input = Some(CallInput {
                modes: Vec::new(),
                client: None,
                resume: None,
                watch: None,
                profile: None,
                protocol_version: None,
                request: None,
            });
            call
        };

        let mut call = method_call("prompts/list");
        let (sender, _receiver) = oneshot::channel();
        let (timeout, deadline) = oneshot::channel();
        let _pending = PendingCall::insert(
            broker.state.clone(),
            &call,
            &lease,
            0,
            sender,
            Some(timeout),
            peers.outgoing.cancellations.clone(),
        )
        .unwrap_or_else(|error| panic!("{error:?}"));
        assert!(mark_delivered(&broker.state, &mut call, 0, 0));
        assert_eq!(deadline.await.unwrap(), STANDARD_CALL_TIMEOUT);
        // Studio learns which AI app asks and its profile, as for a tool call.
        let input = call.input.as_ref().unwrap();
        assert_eq!(input.client.as_deref(), Some("Fixture"));
        assert_eq!(input.profile, Some(Profile::full()));
        let sent = serde_json::to_value(&call).unwrap();
        assert_eq!(sent["method"], "prompts/list");
        assert_eq!(sent["name"], "");

        // A method the running page did not register is refused before Studio sees it.
        let mut call = method_call("resources/list");
        let (sender, mut receiver) = oneshot::channel();
        let _pending = PendingCall::insert(
            broker.state.clone(),
            &call,
            &lease,
            0,
            sender,
            None,
            peers.outgoing.cancellations.clone(),
        )
        .unwrap_or_else(|error| panic!("{error:?}"));
        assert!(!mark_delivered(&broker.state, &mut call, 0, 0));
        assert!(matches!(
            receiver.try_recv(),
            Ok(Err(RemoteError::InvalidMessage))
        ));
    }

    #[test]
    fn a_newer_registration_keeps_its_tools_and_skips_what_this_binary_cannot_use() {
        let tools = json!([{ "name": "pixeldoll_overview", "inputSchema": { "type": "object" }, "annotations": { "desktop": { "list": ["full", "compact"] } } }]);
        let with = |profiles: Value, instructions: Value| {
            catalog_packet(json!({
                "tools": tools,
                "instructions": instructions,
                "profiles": profiles,
                "futureField": true
            }))
            .unwrap()
        };
        let long = "x".repeat(81);
        let table = with(
            json!({
                "apps": [
                    ["Acme", "compact"], ["beta", "Huge!"], ["", "full"], [long, "full"],
                    ["gamma"], "delta", ["Omega", "full"]
                ],
                "default": "compact",
                "futureTable": 1
            }),
            Value::Null,
        )
        .profiles;
        assert_eq!(
            table,
            ProfileTable {
                apps: vec![
                    ("acme".into(), named("compact")),
                    ("omega".into(), named("full"))
                ],
                default: named("compact")
            }
        );
        let many = with(
            json!({
                "apps": vec![json!(["acme", "full"]); PROFILE_TABLE_LIMIT + 1],
                "default": "full"
            }),
            Value::Null,
        );
        assert_eq!(many.profiles.apps.len(), PROFILE_TABLE_LIMIT);
        // Without a usable default, Full; the shell has no table of its own to fall back to.
        for (profiles, apps) in [
            (json!({ "apps": [["acme", "full"]], "default": "auto" }), 1),
            (json!({ "apps": [["acme", "full"]] }), 1),
            (json!("compact"), 0),
            (Value::Null, 0),
        ] {
            assert_eq!(
                with(profiles, Value::Null).profiles,
                ProfileTable {
                    apps: vec![("acme".into(), named("full")); apps],
                    default: named("full")
                }
            );
        }
        let table = json!({ "apps": [], "default": "full" });
        assert_eq!(
            with(table.clone(), json!("Start here."))
                .instructions
                .as_deref(),
            Some("Start here.")
        );
        for invalid in [
            json!("x".repeat(crate::state::INSTRUCTIONS_LIMIT + 1)),
            json!("  "),
            json!("Bell\u{7}"),
            json!(7),
        ] {
            assert_eq!(with(table.clone(), invalid).instructions, None);
        }
        // Only the tools can refuse a registration.
        assert!(matches!(
            catalog_packet(json!({ "profiles": table })),
            Err(BridgeError::InvalidMessage)
        ));
        // A registration with only tools: no table and no instructions.
        let bare = catalog_packet(json!({ "tools": tools })).unwrap();
        assert_eq!(
            bare.profiles,
            ProfileTable {
                apps: Vec::new(),
                default: named("full")
            }
        );
        assert_eq!(bare.instructions, None);
        assert_eq!(bare.packets, with(Value::Null, Value::Null).packets);
        assert!(matches!(
            catalog_packet(json!([])),
            Err(BridgeError::InvalidMessage)
        ));
    }

    #[test]
    fn one_definition_this_binary_cannot_use_costs_only_that_tool() {
        let catalog = catalog_packet(registration(json!([
                { "name": "kept", "inputSchema": { "type": "object" } },
                { "name": "wrong_type", "description": 5, "inputSchema": { "type": "object" } },
                { "name": "no_schema" },
                { "name": "array_schema", "inputSchema": { "type": "array" } },
                { "name": "$reserved", "inputSchema": { "type": "object" } },
                { "inputSchema": { "type": "object" } },
                "not a tool",
                // Fields the SDK reads strictly never cost the tool: an odd one is left out, a good one passes.
                { "name": "odd_extras", "inputSchema": { "type": "object" }, "icons": "star", "_meta": 3 },
                { "name": "extras", "inputSchema": { "type": "object" },
                  "icons": [{ "src": "https://pixeldoll.app/icon.png", "futureField": 1 }],
                  "_meta": { "site/key": [1, 2] } }
            ])),
        )
        .unwrap();
        for name in ["wrong_type", "no_schema", "array_schema", "$reserved"] {
            assert!(catalog.refused.contains(name), "{name}");
            assert!(!catalog.policies.contains_key(name), "{name}");
        }
        let Ok(Response::Catalog(tools)) = serde_json::from_slice(&catalog.packets[0]) else {
            panic!("catalog")
        };
        assert_eq!(
            tools,
            [
                json!({ "name": "kept", "inputSchema": { "type": "object" } }),
                json!({ "name": "odd_extras", "inputSchema": { "type": "object" } }),
                json!({ "name": "extras", "inputSchema": { "type": "object" },
                  "icons": [{ "src": "https://pixeldoll.app/icon.png", "futureField": 1 }],
                  "_meta": { "site/key": [1, 2] } }),
            ]
        );
    }

    #[test]
    fn a_tool_that_requires_a_feature_this_shell_lacks_is_refused() {
        let known = crate::RENDERER_FEATURES[0];
        let catalog = catalog_packet(registration(json!([
            { "name": "plain", "inputSchema": { "type": "object" } },
            { "name": "supported", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "requires": [known] } } },
            { "name": "nothing_needed", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "requires": [] } } },
            { "name": "newer", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "requires": [known, "a-feature-from-next-year"] } } },
            { "name": "odd", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "requires": "live-tool-catalog" } } },
            { "name": "odd_entry", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "requires": [7] } } }
        ])))
        .unwrap();
        for name in ["newer", "odd", "odd_entry"] {
            assert!(catalog.refused.contains(name), "{name}");
        }
        assert_eq!(
            listed(&catalog, &named("full"), false),
            ["plain", "supported", "nothing_needed"]
        );
    }

    #[test]
    fn fields_this_binary_does_not_know_reach_the_ai_app() {
        let definition = json!({
            "name": "future_tool",
            "title": "Future tool",
            "description": "A tool from a later site build.",
            "inputSchema": { "type": "object", "futureKeyword": { "a": 1 } },
            "outputSchema": { "type": "object" },
            "annotations": { "readOnlyHint": true, "consequentialHint": true, "hintFromNextYear": "x" },
            "execution": { "taskSupport": "optional", "later": true },
            "fieldFromNextYear": { "nested": [1, 2, 3] }
        });
        let mut registered = definition.clone();
        registered["annotations"]["desktop"] = json!({ "list": ["full", "compact"] });
        let catalog = catalog_packet(registration(json!([registered]))).unwrap();
        let Ok(Response::Catalog(tools)) = serde_json::from_slice(&catalog.packets[0]) else {
            panic!("catalog")
        };
        assert_eq!(tools, [definition]);
    }

    #[test]
    fn a_loading_hint_is_the_sites_to_write_and_reaches_the_ai_app() {
        // The site marks the tools an AI app loads up front in `_meta`; the shell has no policy for it.
        let catalog = catalog_packet(registration(json!([
            { "name": "loaded", "inputSchema": { "type": "object" },
              "_meta": { "anthropic/alwaysLoad": true },
              "annotations": { "desktop": { "list": "full" } } },
            { "name": "deferred", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "alwaysLoad": true } } },
            { "name": "plain", "inputSchema": { "type": "object" } }
        ])))
        .unwrap();
        assert!(catalog.refused.is_empty());
        let Ok(Response::Catalog(tools)) = serde_json::from_slice(&catalog.packets[0]) else {
            panic!("catalog")
        };
        let loaded: Vec<_> = tools
            .iter()
            .map(|tool| {
                let meta = tool.get("_meta").and_then(Value::as_object).cloned();
                (tool["name"].as_str().unwrap().to_owned(), meta)
            })
            .collect();
        let mut always = serde_json::Map::new();
        always.insert("anthropic/alwaysLoad".into(), Value::Bool(true));
        assert_eq!(
            loaded,
            [
                ("loaded".to_owned(), Some(always)),
                ("deferred".to_owned(), None),
                ("plain".to_owned(), None)
            ]
        );
    }

    #[test]
    fn a_list_names_profiles_and_anything_it_cannot_read_refuses_the_tool() {
        let catalog = catalog_packet(registration(json!([
            { "name": "everywhere", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "list": ["full", "compact", "minimal", "minimal", "none"] } } },
            { "name": "alias", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "list": [] } } },
            { "name": "lean", "inputSchema": { "type": "object" },
              "annotations": { "desktop": { "list": ["minimal"] } } }
        ])))
        .unwrap();
        assert!(catalog.refused.is_empty());
        assert_eq!(
            catalog.names,
            [named("full"), named("compact"), named("minimal")]
        );
        assert_eq!(listed(&catalog, &named("full"), false), ["everywhere"]);
        assert_eq!(listed(&catalog, &named("compact"), false), ["everywhere"]);
        assert_eq!(
            listed(&catalog, &named("minimal"), false),
            ["everywhere", "lean"]
        );
        // An empty list is an alias: listed nowhere, still routed.
        assert!(catalog.policies.contains_key("alias"));
        for unreadable in [
            json!(7),
            json!(null),
            json!({ "full": true }),
            json!("Bad Name"),
            json!("auto"),
            json!(["full", 3]),
            json!(["full", "Bad Name"]),
            json!(["auto"]),
        ] {
            let catalog = catalog_packet(registration(json!([
                { "name": "kept", "inputSchema": { "type": "object" } },
                { "name": "odd", "inputSchema": { "type": "object" },
                  "annotations": { "desktop": { "list": unreadable } } }
            ])))
            .unwrap();
            assert!(catalog.refused.contains("odd"), "{unreadable}");
            assert!(!catalog.policies.contains_key("odd"), "{unreadable}");
            assert_eq!(listed(&catalog, &named("full"), false), ["kept"]);
        }
        for reserved in ["auto", "none"] {
            assert_eq!(Profile::parse(reserved), None);
        }
    }

    #[tokio::test]
    async fn a_profile_exists_only_when_a_tool_lists_it_and_past_the_limit_lists_the_default() {
        let (broker, _peers) = test_broker();
        // The table sends VS Code to compact and names a default no tool lists: both resolve to Full, never to an
        // empty list.
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(json!({
                    "tools": [{ "name": "overview", "inputSchema": { "type": "object" } }],
                    "profiles": { "apps": [["vscode", "compact"]], "default": "lean" }
                })),
            )
            .unwrap();
        {
            let state = broker.state.lock().unwrap();
            assert_eq!(state.profile(Some("vscode"), None), Some(named("full")));
            assert_eq!(state.profile(Some("other"), None), Some(named("full")));
            assert_eq!(state.view(Some("vscode"), None), Some(0));
        }
        // No tool lists Full: the default becomes the first listed profile, not an empty Full.
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(json!({
                    "tools": [{ "name": "proxy_only", "inputSchema": { "type": "object" },
                                "annotations": { "desktop": { "list": "compact" } } }],
                    "profiles": { "apps": [], "default": "lean" }
                })),
            )
            .unwrap();
        {
            let state = broker.state.lock().unwrap();
            assert_eq!(state.profile(Some("other"), None), Some(named("compact")));
            assert_eq!(
                state.profile(Some("other"), Some(&named("full"))),
                Some(named("compact"))
            );
        }
        // Nine profiles: the ninth is dropped, and an app sent to it lists the default and is told so.
        let tools: Vec<Value> = (1..=9)
            .map(|index| {
                json!({ "name": format!("tool_{index}"), "inputSchema": { "type": "object" },
                        "annotations": { "desktop": { "list": format!("p{index}") } } })
            })
            .collect();
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(json!({
                    "tools": tools,
                    "profiles": { "apps": [["ninth", "p9"], ["eighth", "p8"]], "default": "p1" }
                })),
            )
            .unwrap();
        let state = broker.state.lock().unwrap();
        let current = state.renderer.0.borrow();
        let catalog = current.catalog.as_ref().unwrap();
        assert_eq!(catalog.names.len(), PROFILE_LIMIT);
        assert!(!catalog.names.contains(&named("p9")));
        assert_eq!(listed(catalog, &named("p9"), false), ["tool_1"]);
        assert_eq!(listed(catalog, &named("p8"), false), ["tool_8"]);
        drop(current);
        assert_eq!(state.profile(Some("ninth"), None), Some(named("p1")));
        assert_eq!(
            state.profile(Some("x"), Some(&named("p9"))),
            Some(named("p1"))
        );
        assert_eq!(state.profile(Some("eighth"), None), Some(named("p8")));
    }

    #[tokio::test]
    async fn a_settings_choice_or_a_new_profile_changes_the_catalog_revision() {
        let (broker, _peers) = test_broker();
        let both = |extra: Value| {
            let mut tools = vec![
                json!({ "name": "overview", "inputSchema": { "type": "object" },
                        "annotations": { "desktop": { "list": ["full", "compact"] } } }),
                json!({ "name": "full_only", "inputSchema": { "type": "object" } }),
            ];
            tools.push(extra);
            registration(Value::Array(tools))
        };
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(both(
                    json!({ "name": "spare", "inputSchema": { "type": "object" } }),
                )),
            )
            .unwrap();
        broker
            .state
            .lock()
            .unwrap()
            .renderer
            .0
            .send_modify(|renderer| renderer.polling = true);
        let revision = || current_catalog_revision(&broker.state, Some("Acme"), None).unwrap();
        let full = revision();
        broker.set_profiles([("Acme".to_owned(), named("compact"))]);
        let compact = revision();
        assert_ne!(full, compact);
        // A registration that adds a profile, and moves Acme's choice onto it, changes what Acme lists.
        broker.set_profiles([("Acme".to_owned(), named("lean"))]);
        assert_eq!(revision(), full, "an undefined choice lists the default");
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(both(
                    json!({ "name": "spare", "inputSchema": { "type": "object" },
                                  "annotations": { "desktop": { "list": "lean" } } }),
                )),
            )
            .unwrap();
        broker
            .state
            .lock()
            .unwrap()
            .renderer
            .0
            .send_modify(|renderer| renderer.polling = true);
        let lean = revision();
        assert_ne!(lean, full);
        assert_ne!(lean, compact);
    }

    #[tokio::test]
    async fn a_timeout_in_seconds_reaches_the_delivered_deadline_directly_and_through_a_proxy() {
        let (broker, peers) = test_broker();
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(registration(json!([
                    { "name": "slow", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "timeout": 45 } } },
                    { "name": "huge", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "timeout": u64::MAX } } },
                    { "name": "quoted", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "timeout": "45" } } },
                    { "name": "empty", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "timeout": null } } },
                    { "name": "flag", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "timeout": true } } },
                    { "name": "fixture_proxy", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "list": "compact", "proxy": true } } }
                ]))),
            )
            .unwrap();
        let session = uuid::Uuid::new_v4().to_string();
        let (lease, _stream, _task) = peers.open(&session).await;
        for (name, arguments, expected) in [
            ("slow", json!({}), Duration::from_secs(45)),
            (
                "fixture_proxy",
                json!({ "tool": "slow", "arguments": {} }),
                Duration::from_secs(45),
            ),
            ("huge", json!({}), LONGEST_CALL_TIMEOUT),
            ("quoted", json!({}), STANDARD_CALL_TIMEOUT),
            ("empty", json!({}), STANDARD_CALL_TIMEOUT),
            ("flag", json!({}), STANDARD_CALL_TIMEOUT),
        ] {
            let mut call = test_call(session.clone());
            call.name = name.into();
            call.arguments = arguments;
            let (sender, _receiver) = oneshot::channel();
            let (timeout, deadline) = oneshot::channel();
            let _pending = PendingCall::insert(
                broker.state.clone(),
                &call,
                &lease,
                0,
                sender,
                Some(timeout),
                peers.outgoing.cancellations.clone(),
            )
            .unwrap_or_else(|error| panic!("{error:?}"));
            assert!(mark_delivered(&broker.state, &mut call, 0, 0), "{name}");
            assert_eq!(deadline.await.unwrap(), expected, "{name}");
        }
    }

    #[tokio::test]
    async fn a_proxy_marked_in_the_catalog_waits_and_names_the_client_as_its_target_would() {
        let (broker, peers) = test_broker();
        broker
            .renderer_ready(
                0,
                RENDERER_ABI,
                Some(registration(json!([
                    { "name": "export_item", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "timeout": "interactive", "clientName": true } } },
                    { "name": "fixture_proxy", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "list": "compact", "proxy": true } } },
                    // A name the compiled binary once treated as a proxy is a plain tool unless the catalog marks it.
                    { "name": "pixeldoll_change", "inputSchema": { "type": "object" },
                      "annotations": { "desktop": { "list": "compact" } } }
                ]))),
            )
            .unwrap();
        let session = uuid::Uuid::new_v4().to_string();
        let (lease, _stream, _task) = peers.open(&session).await;
        for (name, arguments, expected, named) in [
            (
                "fixture_proxy",
                json!({ "delivery": "picker" }),
                MAX_CALL_TIMEOUT,
                true,
            ),
            // The target's policy decides, whatever its arguments say.
            (
                "fixture_proxy",
                json!({ "delivery": "folder" }),
                MAX_CALL_TIMEOUT,
                true,
            ),
            (
                "pixeldoll_change",
                json!({ "delivery": "picker" }),
                STANDARD_CALL_TIMEOUT,
                false,
            ),
        ] {
            let mut call = test_call(session.clone());
            call.name = name.into();
            call.arguments = json!({ "tool": "export_item", "arguments": arguments });
            call.reported_client_name = Some("Fixture".into());
            call.input = Some(CallInput {
                modes: Vec::new(),
                client: None,
                resume: None,
                watch: None,
                profile: Profile::parse("compact"),
                protocol_version: None,
                request: None,
            });
            let (sender, _receiver) = oneshot::channel();
            let (timeout, deadline) = oneshot::channel();
            let _pending = PendingCall::insert(
                broker.state.clone(),
                &call,
                &lease,
                0,
                sender,
                Some(timeout),
                peers.outgoing.cancellations.clone(),
            )
            .unwrap_or_else(|error| panic!("{error:?}"));
            assert!(mark_delivered(&broker.state, &mut call, 0, 0));
            assert_eq!(deadline.await.unwrap(), expected);
            assert_eq!(call.client_name.as_deref(), named.then_some("Fixture"));
            assert_eq!(call.input.unwrap().profile, Profile::parse("compact"));
        }
    }

    #[tokio::test]
    async fn native_restart_requires_a_fence_and_no_live_session() {
        let (broker, peers) = test_broker();
        assert_eq!(broker.with_idle_restart(0, || Ok(())), Err("update_busy"));
        let session = uuid::Uuid::new_v4().to_string();
        let (_, stream, session_task) = peers.open(&session).await;
        broker.fence_reload(0, true).unwrap();
        assert_eq!(broker.with_idle_restart(0, || Ok(())), Err("update_busy"));
        drop(stream);
        session_task.await.unwrap();
        assert_eq!(broker.with_idle_restart(0, || Ok(())), Ok(()));
    }

    #[tokio::test]
    async fn site_reload_fences_calls_until_the_next_renderer_registers() {
        let (broker, peers) = test_broker();
        let definitions =
            registration(json!([{ "name": "inspect", "inputSchema": { "type": "object" } }]));
        broker
            .renderer_ready(0, RENDERER_ABI, Some(definitions.clone()))
            .unwrap();
        let session = uuid::Uuid::new_v4().to_string();
        let (lease, _stream, _task) = peers.open(&session).await;
        let call = test_call(session.clone());
        let (sender, receiver) = oneshot::channel();
        let _pending = PendingCall::insert(
            broker.state.clone(),
            &call,
            &lease,
            0,
            sender,
            None,
            peers.outgoing.cancellations.clone(),
        )
        .unwrap_or_else(|error| panic!("{error:?}"));
        broker.fence_reload(0, true).unwrap();
        assert!(matches!(
            receiver.await.unwrap(),
            Err(RemoteError::Reloading)
        ));
        assert!(matches!(
            ready_catalog(&broker.state, None, None).await,
            Err(RemoteError::Reloading)
        ));
        broker.fence_reload(0, false).unwrap();

        let mut call = test_call(session.clone());
        let (sender, mut receiver) = oneshot::channel();
        let _pending = PendingCall::insert(
            broker.state.clone(),
            &call,
            &lease,
            0,
            sender,
            None,
            peers.outgoing.cancellations.clone(),
        )
        .unwrap_or_else(|error| panic!("{error:?}"));
        assert!(mark_delivered(&broker.state, &mut call, 0, 0));
        broker.fence_reload(0, true).unwrap();
        assert!(matches!(
            receiver.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        ));
        broker.renderer_loading(1);
        assert!(matches!(
            receiver.await.unwrap(),
            Err(RemoteError::Reloading)
        ));
        assert!(matches!(
            broker.fence_reload(0, false),
            Err(BridgeError::Disconnected)
        ));
        assert!(matches!(
            ready_catalog(&broker.state, None, None).await,
            Err(RemoteError::Reloading)
        ));
        let call = test_call(session);
        let admit = |sender| {
            PendingCall::insert(
                broker.state.clone(),
                &call,
                &lease,
                0,
                sender,
                None,
                peers.outgoing.cancellations.clone(),
            )
        };
        assert!(matches!(
            admit(oneshot::channel().0),
            Err(RemoteError::Reloading)
        ));
        broker
            .renderer_ready(1, RENDERER_ABI, Some(definitions))
            .unwrap();
        assert!(admit(oneshot::channel().0).is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn abandoned_reload_fence_expires() {
        let (broker, _) = test_broker();
        broker.fence_reload(0, true).unwrap();
        assert!(matches!(
            ready_catalog(&broker.state, None, None).await,
            Err(RemoteError::Reloading)
        ));
        tokio::time::advance(Duration::from_secs(46)).await;
        tokio::task::yield_now().await;
        assert!(
            broker
                .state
                .lock()
                .unwrap()
                .renderer
                .0
                .borrow()
                .reload_from
                .is_none()
        );
    }

    #[tokio::test]
    async fn studio_notifies_only_an_open_connection_and_its_running_calls() {
        timeout(Duration::from_secs(5), async {
            let (broker, peers) = test_broker();
            let session = uuid::Uuid::new_v4().to_string();
            let (lease, mut stream, task) = peers.open(&session).await;
            let mut waiting = Vec::new();
            let (to_call, mut on_call) = mpsc::channel(NOTICE_QUEUE);
            for (id, owner, delivered) in [
                ("running", session.as_str(), true),
                ("queued", session.as_str(), false),
                ("theirs", "another connection", true),
            ] {
                let (sender, receiver) = oneshot::channel();
                waiting.push(receiver);
                broker.state.lock().unwrap().pending.insert(
                    id.into(),
                    PendingReply {
                        session: owner.into(),
                        generation: 0,
                        sender: Some(sender),
                        delivered,
                        timeout: None,
                        elicits: false,
                        notices: Some(to_call.clone()),
                    },
                );
            }
            let notify = |call: Option<&str>, method: &str, params: Value| {
                broker.client_notify_with(&session, call, method, params, || Ok(true))
            };
            // A running call of this connection, and the connection itself.
            notify(
                Some("running"),
                "notifications/progress",
                json!({"progress": 1}),
            )
            .unwrap();
            notify(None, "notifications/fromNextYear", Value::Null).unwrap();
            for (call, method, params) in [
                (
                    Some("running"),
                    "notifications/progress",
                    json!({"progress": 1}),
                ),
                (None, "notifications/fromNextYear", Value::Null),
            ] {
                // A call's leaves on the call's own connection, the connection's on its lease.
                let frame = match call {
                    Some(_) => {
                        let frame = on_call.try_recv().unwrap();
                        serde_json::from_slice(&frame).unwrap()
                    }
                    None => ipc::read_frame(&mut stream, NOTICE_LIMIT).await.unwrap(),
                };
                let Response::Notify(notice) = frame else {
                    panic!("something other than a notification");
                };
                assert_eq!(
                    notice,
                    Notice {
                        call: call.map(str::to_owned),
                        method: method.to_owned(),
                        params,
                    }
                );
            }
            // A call Studio has not been handed, another connection's call and one that never was.
            for call in ["queued", "theirs", "unknown"] {
                assert!(matches!(
                    notify(Some(call), "notifications/message", json!({})),
                    Err(BridgeError::UnknownCall)
                ));
            }
            // What this binary sends itself, a request, a shape that is no notification, and progress for no call.
            for (call, method, params) in [
                (None, "notifications/tools/list_changed", json!({})),
                (None, "notifications/cancelled", json!({})),
                (None, "notifications/elicitation/complete", json!({})),
                (None, "notifications/tasks/status", json!({})),
                (None, "notifications/subscriptions/acknowledged", json!({})),
                (None, "sampling/createMessage", json!({})),
                (None, "notifications/", json!({})),
                (None, "notifications/message", json!([1])),
                (None, "notifications/progress", json!({"progress": 1})),
            ] {
                assert!(
                    matches!(
                        notify(call, method, params),
                        Err(BridgeError::InvalidMessage)
                    ),
                    "{method}"
                );
            }
            assert!(matches!(
                notify(
                    None,
                    "notifications/message",
                    json!({"data": "x".repeat(NOTICE_LIMIT)})
                ),
                Err(BridgeError::TooLarge)
            ));
            assert!(matches!(
                broker.client_notify_with(
                    &session,
                    None,
                    "notifications/message",
                    json!({}),
                    || Ok(false)
                ),
                Err(BridgeError::Disabled)
            ));
            assert!(matches!(
                broker.client_notify_with(
                    "no connection",
                    None,
                    "notifications/message",
                    json!({}),
                    || Ok(true)
                ),
                Err(BridgeError::UnknownCall)
            ));
            // A page that loops is refused past the bound for the second.
            broker
                .state
                .lock()
                .unwrap()
                .sessions
                .get_mut(&session)
                .unwrap()
                .noticed = (Instant::now(), 0);
            let sent = (0..NOTICES_PER_SECOND * 2)
                .filter(|_| notify(None, "notifications/message", json!({})).is_ok())
                .count();
            assert_eq!(sent, NOTICES_PER_SECOND as usize);
            assert!(matches!(
                notify(None, "notifications/message", json!({})),
                Err(BridgeError::Busy)
            ));
            // A call that has replied takes nothing more.
            broker
                .state
                .lock()
                .unwrap()
                .sessions
                .get_mut(&session)
                .unwrap()
                .noticed = (Instant::now(), 0);
            broker
                .reply_with("running", json!({"content": []}), || Ok(true))
                .unwrap();
            assert!(matches!(
                notify(Some("running"), "notifications/message", json!({})),
                Err(BridgeError::UnknownCall)
            ));
            // Sent just before the reply, a call's notifications still reach its connection first and in order.
            let call = test_call(session.clone());
            let id = call.id.clone();
            let (mut calling, call_task) = peers.request(Request::Call { call, lease }).await;
            while !broker.state.lock().unwrap().pending.contains_key(&id) {
                tokio::task::yield_now().await;
            }
            broker
                .state
                .lock()
                .unwrap()
                .pending
                .get_mut(&id)
                .unwrap()
                .delivered = true;
            for step in 1..=3 {
                broker
                    .client_notify_with(
                        &session,
                        Some(&id),
                        "notifications/progress",
                        json!({"progress": step}),
                        || Ok(true),
                    )
                    .unwrap();
            }
            broker
                .reply_with(&id, json!({"content": []}), || Ok(true))
                .unwrap();
            for step in 1..=3 {
                let Response::Notify(notice) =
                    ipc::read_frame(&mut calling, REPLY_LIMIT).await.unwrap()
                else {
                    panic!("the reply overtook a notification");
                };
                assert_eq!(notice.params, json!({"progress": step}));
            }
            assert!(matches!(
                ipc::read_frame(&mut calling, REPLY_LIMIT).await.unwrap(),
                Response::Result(_)
            ));
            drop(calling);
            call_task.await.unwrap();
            // Nor does a connection that has closed.
            drop(stream);
            task.await.unwrap();
            assert!(matches!(
                notify(None, "notifications/message", json!({})),
                Err(BridgeError::UnknownCall)
            ));
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn replies_require_a_call_delivered_to_the_current_renderer() {
        let (broker, _) = test_broker();
        let (queued, mut queued_result) = oneshot::channel();
        let (delivered, delivered_result) = oneshot::channel();
        for (id, sender, delivered) in [("queued", queued, false), ("delivered", delivered, true)] {
            broker.state.lock().unwrap().pending.insert(
                id.into(),
                PendingReply {
                    session: "fixture".into(),
                    generation: 0,
                    sender: Some(sender),
                    delivered,
                    timeout: None,
                    elicits: false,
                    notices: None,
                },
            );
        }
        assert!(matches!(
            broker.reply("queued", json!({})).await,
            Err(BridgeError::UnknownCall)
        ));
        assert!(matches!(
            queued_result.try_recv(),
            Err(oneshot::error::TryRecvError::Empty)
        ));
        broker.renderer_loading(1);
        assert!(matches!(
            delivered_result.await.unwrap(),
            Err(RemoteError::Disconnected)
        ));
        for id in ["delivered", "unknown"] {
            assert!(matches!(
                broker.reply(id, json!({})).await,
                Err(BridgeError::UnknownCall)
            ));
        }
    }

    #[tokio::test]
    async fn discovery_waits_for_current_renderer_and_requires_consent() {
        timeout(Duration::from_secs(5), async {
            let (broker, peers) = test_broker();
            let (mut disabled, task) = peers
                .request_with_access(
                    Request::ListTools {
                        client: None,
                        profile: None,
                    },
                    false,
                )
                .await;
            assert!(matches!(
                ipc::read_frame(&mut disabled, CATALOG_LIMIT).await.unwrap(),
                Response::Error(RemoteError::Disabled)
            ));
            drop(disabled);
            task.await.unwrap();

            for (generation, name) in [(0, "first"), (1, "second")] {
                broker.renderer_loading(generation);
                let (mut cold, task) = peers
                    .request(Request::ListTools {
                        client: None,
                        profile: None,
                    })
                    .await;
                assert!(
                    timeout(Duration::from_millis(30), cold.read_u8())
                        .await
                        .is_err()
                );
                let catalog = registration(json!([{
                    "name": name,
                    "inputSchema": {"type": "object", "properties": {"facing": {"type": "string"}}},
                    "annotations": {"consequentialHint": true}
                }]));
                assert!(matches!(
                    broker.renderer_ready(generation, RENDERER_ABI - 1, Some(catalog.clone())),
                    Err(BridgeError::Incompatible)
                ));
                assert!(matches!(
                    broker.renderer_ready(generation, RENDERER_ABI + 1, Some(catalog.clone())),
                    Err(BridgeError::Incompatible)
                ));
                assert!(matches!(
                    broker.renderer_ready(
                        generation.wrapping_sub(1),
                        RENDERER_ABI,
                        Some(catalog.clone())
                    ),
                    Err(BridgeError::Disconnected)
                ));
                broker
                    .renderer_ready(generation, RENDERER_ABI, Some(catalog))
                    .unwrap();
                broker
                    .renderer_ready(generation, RENDERER_ABI, None)
                    .unwrap();
                let mut poll = std::pin::pin!(broker.next(generation));
                assert!(
                    poll.as_mut()
                        .poll(&mut Context::from_waker(Waker::noop()))
                        .is_pending()
                );
                let Response::Catalog(tools) =
                    ipc::read_frame(&mut cold, CATALOG_LIMIT).await.unwrap()
                else {
                    panic!("discovery did not return the renderer catalog");
                };
                assert_eq!(tools.len(), 1);
                assert_eq!(tools[0]["name"], name);
                assert_eq!(
                    tools[0]["inputSchema"]["properties"]["facing"]["type"],
                    "string"
                );
                assert!(tools[0].get("_meta").is_none());
                drop(cold);
                task.await.unwrap();
            }
            assert!(broker.state.lock().unwrap().sessions.is_empty());
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn renderer_catalog_requires_live_polls_and_recovers_after_an_interruption() {
        let (broker, peers) = test_broker();
        let catalog =
            registration(json!([{"name": "overview", "inputSchema": {"type": "object"}}]));
        let cx = &mut Context::from_waker(Waker::noop());
        let mut discovery = std::pin::pin!(ready_catalog(&broker.state, None, None));
        broker
            .renderer_ready(0, RENDERER_ABI, Some(catalog.clone()))
            .unwrap();
        assert!(discovery.as_mut().poll(cx).is_pending());

        {
            let mut poll = std::pin::pin!(broker.next(0));
            assert!(poll.as_mut().poll(cx).is_pending());
            assert!(matches!(discovery.as_mut().poll(cx), Poll::Ready(Ok(_))));
        }
        let mut discovery = std::pin::pin!(ready_catalog(&broker.state, None, None));
        assert!(matches!(discovery.as_mut().poll(cx), Poll::Ready(Ok(_))));
        broker
            .state
            .lock()
            .unwrap()
            .renderer
            .0
            .send_modify(|renderer| renderer.last_poll = Some(Instant::now() - POLL_GRACE));
        let mut discovery = std::pin::pin!(ready_catalog(&broker.state, None, None));
        assert!(discovery.as_mut().poll(cx).is_pending());

        broker
            .renderer_ready(0, RENDERER_ABI, Some(catalog.clone()))
            .unwrap();
        assert!(discovery.as_mut().poll(cx).is_pending());
        let mut old_poll = Box::pin(broker.next(0));
        assert!(old_poll.as_mut().poll(cx).is_pending());
        assert!(matches!(discovery.as_mut().poll(cx), Poll::Ready(Ok(_))));

        broker.renderer_loading(1);
        broker
            .renderer_ready(1, RENDERER_ABI, Some(catalog))
            .unwrap();
        peers
            .outgoing
            .cancellations
            .send(Call::notification(
                "notice".into(),
                String::new(),
                "$disconnected",
            ))
            .unwrap();
        assert!(matches!(old_poll.as_mut().poll(cx), Poll::Ready(None)));
        assert!(matches!(
            std::pin::pin!(broker.next(0)).poll(cx),
            Poll::Ready(None)
        ));
        let mut discovery = std::pin::pin!(ready_catalog(&broker.state, None, None));
        assert!(discovery.as_mut().poll(cx).is_pending());
        let mut current_poll = std::pin::pin!(broker.next(1));
        assert!(matches!(
            current_poll.as_mut().poll(cx),
            Poll::Ready(Some(call)) if call.id == "notice"
        ));
    }

    #[test]
    fn renderer_catalog_bounds_and_validates_definitions() {
        let baseline = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../app/src/studio/automation/catalog.json"
        ))
        .unwrap();
        let catalog =
            catalog_packet(registration(serde_json::from_str(&baseline).unwrap())).unwrap();
        // The site's catalog is readable as a whole: no tool refused. Studio adds the listings when it registers.
        assert!(catalog.refused.is_empty());
        assert!(matches!(
            catalog_packet(registration(
                json!([{"unknown": "x".repeat(CATALOG_LIMIT)}])
            )),
            Err(BridgeError::TooLarge)
        ));
        // A name used twice keeps its first definition instead of refusing the catalog.
        let twice = catalog_packet(registration(json!([
            {"name": "duplicate", "description": "first", "inputSchema": {"type": "object"}},
            {"name": "duplicate", "description": "second", "inputSchema": {"type": "object"}},
            {"name": "duplicate", "inputSchema": {"type": "object"},
             "annotations": {"desktop": {"list": 7}}},
        ])))
        .unwrap();
        assert!(twice.refused.is_empty());
        let Ok(Response::Catalog(tools)) = serde_json::from_slice(&twice.packets[0]) else {
            panic!("catalog")
        };
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0]["description"], "first");
        for metadata in [
            json!({"proxy": "yes"}),
            json!({"clientName": "true"}),
            Value::Null,
        ] {
            assert!(matches!(
                catalog_packet(registration(json!([{
                    "name": "fixture",
                    "inputSchema": {"type": "object"},
                    "annotations": {"desktop": metadata},
                }]))),
                Err(BridgeError::InvalidMessage)
            ));
        }
    }

    #[tokio::test]
    async fn tool_policy_is_bound_to_the_negotiated_renderer_and_hidden_from_discovery() {
        let (broker, peers) = test_broker();
        let definitions = registration(json!([{
            "name": "hosted_tool",
            "inputSchema": {"type": "object"},
            "annotations": {
                "desktop": {"timeout": "interactive", "clientName": true, "futureHint": true},
                "untrustedContentHint": true,
                "idempotentHint": true,
            },
            "_meta": {"grant": "localFiles"},
        }, {
            "name": "export_library_backup",
            "inputSchema": {"type": "object"},
            "annotations": {
                "desktop": {"timeout": "futureClass"},
            },
        }]));
        broker
            .renderer_ready(0, RENDERER_ABI, Some(definitions.clone()))
            .unwrap();
        assert!(matches!(
            broker.renderer_ready(0, RENDERER_ABI - 1, None),
            Err(BridgeError::Incompatible)
        ));

        let session = uuid::Uuid::new_v4().to_string();
        let (lease, _stream, _task) = peers.open(&session).await;
        for (generation, name, with_picker, expected_name, expected_deadline) in [
            (0, "hosted_tool", true, Some("Fixture"), MAX_CALL_TIMEOUT),
            (1, "hosted_tool", false, Some("Fixture"), MAX_CALL_TIMEOUT),
            (
                1,
                "export_library_backup",
                false,
                None,
                STANDARD_CALL_TIMEOUT,
            ),
        ] {
            if broker.state.lock().unwrap().renderer.0.borrow().generation != generation {
                broker.renderer_loading(generation);
                broker
                    .renderer_ready(generation, RENDERER_ABI, Some(definitions.clone()))
                    .unwrap();
            }
            let mut call = test_call(session.clone());
            call.name = name.into();
            call.reported_client_name = Some("Fi\nxture".into());
            if with_picker {
                call.arguments = json!({"delivery": "picker"});
            }
            let (sender, _receiver) = oneshot::channel();
            let (timeout, deadline) = oneshot::channel();
            let _pending = PendingCall::insert(
                broker.state.clone(),
                &call,
                &lease,
                0,
                sender,
                Some(timeout),
                peers.outgoing.cancellations.clone(),
            )
            .unwrap_or_else(|error| panic!("{error:?}"));
            assert!(mark_delivered(&broker.state, &mut call, 0, generation));
            assert_eq!(deadline.await.unwrap(), expected_deadline);
            assert_eq!(call.client_name.as_deref(), expected_name);
            assert!(call.reported_client_name.is_none());
        }

        let registered = catalog_packet(definitions).unwrap();
        let discovery: Value = serde_json::from_slice(&registered.packets[0]).unwrap();
        let advertised = &discovery["catalog"][0];
        assert_eq!(advertised["name"], "hosted_tool");
        // The shell's own policy stays private; everything else the site wrote reaches the AI app unchanged.
        assert_eq!(advertised["_meta"], json!({"grant": "localFiles"}));
        assert_eq!(advertised["annotations"]["untrustedContentHint"], true);
        assert!(advertised["annotations"].get("desktop").is_none());
        assert_eq!(advertised["annotations"]["idempotentHint"], true);
    }

    fn ready_state() -> Shared {
        let state = State::default();
        state.renderer.0.send_replace(RendererState {
            catalog: Some(RendererCatalog {
                names: vec![Profile::full()],
                packets: vec![Vec::new(); 2],
                revisions: vec![0; 2],
                policies: HashMap::new(),
                profiles: ProfileTable {
                    apps: Vec::new(),
                    default: Profile::full(),
                },
                instructions: None,
                server: None,
                methods: HashSet::new(),
                refused: HashSet::new(),
            }),
            ..RendererState::default()
        });
        Arc::new(Mutex::new(state))
    }

    #[tokio::test]
    async fn consent_generation_expires_a_lease_before_renderer_delivery() {
        timeout(Duration::from_secs(5), async {
            let (outgoing, incoming) = channels();
            let (generation, revoked) = watch::channel(0);
            let peers = TestPeers {
                outgoing,
                state: Shared::default(),
                revoked,
                call_slots: Arc::new(Semaphore::new(MAX_CALLS)),
            };
            let session = uuid::Uuid::new_v4().to_string();
            let (old_token, _lease, old_task) = peers.open(&session).await;
            generation.send_replace(1);
            let (mut stream, task) = peers
                .request(Request::Call {
                    call: test_call(session.clone()),
                    lease: old_token,
                })
                .await;
            assert!(matches!(
                ipc::read_frame(&mut stream, REPLY_LIMIT).await.unwrap(),
                Response::Error(RemoteError::LeaseExpired)
            ));
            assert!(incoming.requests.is_empty());
            drop(stream);
            task.await.unwrap();
            old_task.await.unwrap();
            let (_, replacement, replacement_task) = peers.open(&session).await;
            drop(replacement);
            replacement_task.await.unwrap();
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn dropped_and_revoked_calls_leave_no_pending_replies() {
        timeout(std::time::Duration::from_secs(5), async {
            let state = ready_state();
            let (outgoing, mut incoming) = channels();
            let (revocation, revoked) = watch::channel(0);
            let session = uuid::Uuid::new_v4().to_string();
            let lease = uuid::Uuid::new_v4().to_string();
            state.lock().unwrap().sessions.insert(
                session.clone(),
                LeaseEntry {
                    token: Some(lease.clone()),
                    generation: 0,
                    delivered: false,
                    notices: mpsc::channel(1).0,
                    noticed: (Instant::now(), 0),
                },
            );
            for (delivered, should_revoke) in [(false, false), (true, false), (true, true)] {
                let call = test_call(session.clone());
                let id = call.id.clone();
                let (client, mut peer) = tokio::io::duplex(64);
                let outgoing = outgoing.clone();
                let state_task = state.clone();
                let revoked = revoked.clone();
                let lease = lease.clone();
                let task = tokio::spawn(async move {
                    wait_for_gui(
                        call,
                        &lease,
                        &mut peer,
                        outgoing,
                        state_task,
                        revoked,
                        || Ok(true),
                    )
                    .await
                });
                let mut queued = incoming.requests.recv().await.unwrap();
                assert_eq!(queued.id, id);
                if delivered {
                    assert!(mark_delivered(&state, &mut queued, 0, 0));
                }
                if should_revoke {
                    revocation.send_replace(1);
                    assert!(matches!(
                        task.await.unwrap(),
                        Some(Err(RemoteError::Disabled))
                    ));
                } else {
                    drop(client);
                    assert!(task.await.unwrap().is_none());
                }
                assert!(state.lock().unwrap().pending.is_empty());
                assert!(incoming.requests.try_recv().is_err());
                if delivered {
                    let cancel = incoming.cancellations.try_recv().unwrap();
                    assert_eq!(cancel.id, id);
                    assert_eq!(cancel.session, session);
                    assert_eq!(cancel.name, "$cancel");
                    assert_eq!(cancel.arguments, json!({}));
                }
                assert!(incoming.cancellations.try_recv().is_err());
            }
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn wire_calls_cannot_impersonate_broker_notifications() {
        let (outgoing, mut incoming) = channels();
        let (_cancel, revoked) = watch::channel(0);
        let session = uuid::Uuid::new_v4().to_string();
        let (_client, mut peer) = tokio::io::duplex(64);
        // Nor can a call name both a tool and a protocol method, or neither.
        for (name, method) in [
            ("$cancel", None),
            ("$session.closed", None),
            ("pixeldoll_overview", Some("prompts/list")),
            ("", None),
        ] {
            let mut call =
                Call::notification(uuid::Uuid::new_v4().to_string(), session.clone(), name);
            call.method = method.map(str::to_owned);
            let reply = wait_for_gui(
                call,
                "unused",
                &mut peer,
                outgoing.clone(),
                Shared::default(),
                revoked.clone(),
                || Ok(true),
            )
            .await;
            assert!(matches!(reply, Some(Err(RemoteError::InvalidMessage))));
        }
        assert!(incoming.requests.try_recv().is_err());
    }

    #[tokio::test]
    async fn abrupt_lease_eof_revokes_a_completed_session_even_with_a_full_request_queue() {
        timeout(Duration::from_secs(5), async {
            let (outgoing, mut incoming) = channels();
            let (_revocation, revoked) = watch::channel(0);
            let peers = TestPeers {
                outgoing,
                revoked,
                state: ready_state(),
                call_slots: Arc::new(Semaphore::new(MAX_CALLS)),
            };
            let session = uuid::Uuid::new_v4().to_string();
            let (token, lease, lease_task) = peers.open(&session).await;
            let (mut completed, completed_task) = peers
                .request(Request::Call {
                    call: test_call(session.clone()),
                    lease: token.clone(),
                })
                .await;
            let mut delivered = incoming.requests.recv().await.unwrap();
            assert!(mark_delivered(&peers.state, &mut delivered, 0, 0));
            let reply = ipc::encode(&Response::Result(json!({})), REPLY_LIMIT).unwrap();
            peers
                .state
                .lock()
                .unwrap()
                .pending
                .get_mut(&delivered.id)
                .unwrap()
                .sender
                .take()
                .unwrap()
                .send(Ok(reply))
                .unwrap();
            assert!(matches!(
                ipc::read_frame(&mut completed, REPLY_LIMIT).await.unwrap(),
                Response::Result(_)
            ));
            drop(completed);
            completed_task.await.unwrap();

            let (active, active_task) = peers
                .request(Request::Call {
                    call: test_call(session.clone()),
                    lease: token.clone(),
                })
                .await;
            let mut active_call = incoming.requests.recv().await.unwrap();
            assert!(mark_delivered(&peers.state, &mut active_call, 0, 0));

            // Keep one live queued call and fill the rest of the ordinary queue.
            let (queued, queued_task) = peers
                .request(Request::Call {
                    call: test_call(session.clone()),
                    lease: token.clone(),
                })
                .await;
            let mut queued_call = incoming.requests.recv().await.unwrap();
            for _ in 0..QUEUE_LIMIT {
                peers
                    .outgoing
                    .requests
                    .try_send(test_call(session.clone()))
                    .unwrap();
            }
            drop(lease);
            lease_task.await.unwrap();
            assert!(!mark_delivered(&peers.state, &mut queued_call, 0, 0));
            for (mut stream, task) in [(queued, queued_task), (active, active_task)] {
                assert!(matches!(
                    ipc::read_frame(&mut stream, REPLY_LIMIT).await.unwrap(),
                    Response::Error(RemoteError::Disconnected)
                ));
                drop(stream);
                task.await.unwrap();
            }
            let cancel = incoming.cancellations.try_recv().unwrap();
            assert_eq!(cancel.id, active_call.id);
            assert_eq!(cancel.name, "$cancel");
            let event = incoming.cancellations.try_recv().unwrap();
            assert_eq!(event.session, session);
            assert_eq!(event.name, "$session.closed");
            assert_eq!(event.arguments, json!({}));
            assert!(incoming.cancellations.try_recv().is_err());
            assert_eq!(incoming.requests.len(), QUEUE_LIMIT);

            // Both this broker and a fresh broker reject the old token before queueing a call.
            let restarted = TestPeers {
                state: Shared::default(),
                ..peers.clone()
            };
            let (new_token, new_lease, new_task) = restarted.open(&session).await;
            assert_ne!(new_token, token);
            for broker in [peers, restarted] {
                let (mut stale, task) = broker
                    .request(Request::Call {
                        call: test_call(session.clone()),
                        lease: token.clone(),
                    })
                    .await;
                assert!(matches!(
                    ipc::read_frame(&mut stale, REPLY_LIMIT).await.unwrap(),
                    Response::Error(RemoteError::LeaseExpired)
                ));
                drop(stale);
                task.await.unwrap();
            }
            drop(new_lease);
            new_task.await.unwrap();
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn held_leases_leave_all_ordinary_call_slots_available() {
        timeout(Duration::from_secs(5), async {
            let (outgoing, mut incoming) = channels();
            let (_revocation, revoked) = watch::channel(0);
            let peers = TestPeers {
                outgoing,
                revoked,
                state: Shared::default(),
                call_slots: Arc::new(Semaphore::new(MAX_CALLS)),
            };
            let mut leases = Vec::new();
            for _ in 0..MAX_LEASES {
                let session = uuid::Uuid::new_v4().to_string();
                let (token, stream, task) = peers.open(&session).await;
                leases.push((session, token, stream, task));
            }
            let (mut excess, task) = peers
                .request(Request::OpenSession {
                    session: uuid::Uuid::new_v4().to_string(),
                })
                .await;
            assert!(matches!(
                ipc::read_frame(&mut excess, REPLY_LIMIT).await.unwrap(),
                Response::Error(RemoteError::Busy)
            ));
            drop(excess);
            task.await.unwrap();

            let (session, token, _, _) = &leases[0];
            let mut calls = Vec::new();
            for _ in 0..MAX_CALLS {
                let call = test_call(session.clone());
                let id = call.id.clone();
                calls.push(
                    peers
                        .request(Request::Call {
                            call,
                            lease: token.clone(),
                        })
                        .await,
                );
                assert_eq!(incoming.requests.recv().await.unwrap().id, id);
            }
            assert_eq!(peers.call_slots.available_permits(), 0);
            assert_eq!(leases.len() + calls.len() + 1, MAX_PEERS);
            let (mut excess, task) = peers
                .request(Request::Call {
                    call: test_call(session.clone()),
                    lease: token.clone(),
                })
                .await;
            assert!(matches!(
                ipc::read_frame(&mut excess, REPLY_LIMIT).await.unwrap(),
                Response::Error(RemoteError::Busy)
            ));
            drop(excess);
            task.await.unwrap();
            for (_, _, stream, task) in leases {
                drop(stream);
                task.await.unwrap();
            }
            for (stream, task) in calls {
                drop(stream);
                task.await.unwrap();
            }
        })
        .await
        .unwrap();
    }
}
