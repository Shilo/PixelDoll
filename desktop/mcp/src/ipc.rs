use std::{io, path::Path, process::Stdio, time::Duration};

use serde::{Serialize, de::DeserializeOwned};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::{Mutex, mpsc, oneshot, watch},
    task::JoinHandle,
    time::{Instant, sleep, timeout},
};

use crate::{
    BridgeError,
    broker::{Call, Profile},
    is_enabled, sibling,
};

#[cfg(unix)]
#[path = "ipc/unix.rs"]
pub(crate) mod platform;
#[cfg(windows)]
#[path = "ipc/windows.rs"]
pub(crate) mod platform;

pub(crate) const GREETING: &[u8] = b"PixelDoll MCP IPC 1\n";
// These sizes and times are safety bounds of the bridge, not product limits: what a tool may take or how long it may
// run is the site's to decide, inside them, so a site change never waits for a new shell.
pub(crate) const REQUEST_LIMIT: usize = 1024 * 1024;
pub(crate) const REPLY_LIMIT: usize = 2 * 1024 * 1024;
pub(crate) const CATALOG_LIMIT: usize = 4 * 1024 * 1024;
/// One notification from Studio to an AI app.
pub(crate) const NOTICE_LIMIT: usize = 16 * 1024;
/// Notifications that may wait for one AI app's connection; one past that is refused, never queued.
pub(crate) const NOTICE_QUEUE: usize = 32;
/// How long a reply waits for the client to take the notifications sent before it. It matches the time one write to
/// the client may take: a client that reads slower than that has lost its connection anyway.
const NOTICE_DRAIN: Duration = Duration::from_secs(5);
pub(crate) const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(3);
pub(crate) const STARTUP_TIMEOUT: Duration = Duration::from_secs(20);
pub(crate) const STANDARD_CALL_TIMEOUT: Duration = Duration::from_secs(120);
/// The wait of the named classes (`interactive`, a picker delivery) and of a question being answered.
pub(crate) const MAX_CALL_TIMEOUT: Duration = Duration::from_secs(300);
/// The longest wait a tool may ask for in seconds.
pub(crate) const LONGEST_CALL_TIMEOUT: Duration = Duration::from_secs(900);

pub(crate) fn encode(value: &impl Serialize, limit: usize) -> Result<Vec<u8>, BridgeError> {
    struct Frame {
        limit: usize,
        bytes: Vec<u8>,
    }
    impl io::Write for Frame {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            if bytes.len() > self.limit - self.bytes.len() {
                return Err(io::Error::from(io::ErrorKind::FileTooLarge));
            }
            self.bytes.extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    let mut frame = Frame {
        limit,
        bytes: Vec::new(),
    };
    serde_json::to_writer(&mut frame, value).map_err(|error| match error.io_error_kind() {
        Some(io::ErrorKind::FileTooLarge) => BridgeError::TooLarge,
        _ => BridgeError::InvalidMessage,
    })?;
    Ok(frame.bytes)
}

pub(crate) async fn read_frame<T: DeserializeOwned>(
    stream: &mut (impl AsyncReadExt + Unpin),
    limit: usize,
) -> Result<T, BridgeError> {
    let size = stream
        .read_u32()
        .await
        .map_err(|_| BridgeError::Disconnected)? as usize;
    if size > limit {
        return Err(BridgeError::TooLarge);
    }
    let mut bytes = vec![0; size];
    stream
        .read_exact(&mut bytes)
        .await
        .map_err(|_| BridgeError::Disconnected)?;
    serde_json::from_slice(&bytes).map_err(|_| BridgeError::InvalidMessage)
}

pub(crate) async fn write_frame(
    stream: &mut (impl AsyncWriteExt + Unpin),
    frame: &[u8],
) -> Result<(), BridgeError> {
    stream
        .write_u32(frame.len() as u32)
        .await
        .map_err(|_| BridgeError::Disconnected)?;
    stream
        .write_all(frame)
        .await
        .map_err(|_| BridgeError::Disconnected)
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Response {
    Result(serde_json::Value),
    Error(RemoteError),
    LeaseOpened {
        token: String,
    },
    /// Tool definitions as the site wrote them, less PixelDoll's own routing policy. The broker has checked each one.
    Catalog(Vec<serde_json::Value>),
    CatalogRevision(u64),
    /// Sent on a session's lease connection, any number of times after `LeaseOpened`.
    Notify(Notice),
}

/// A notification Studio sends to one AI app: an MCP `notifications/` method and its params, as the site wrote them.
/// With `call` it belongs to that running call (progress, a log line); without, to the connection.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Notice {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub call: Option<String>,
    pub method: String,
    #[serde(default)]
    pub params: serde_json::Value,
}

/// What waits, in order, for the client to take it.
pub(crate) enum Delivery {
    /// One of Studio's notifications.
    Notice(Notice),
    /// Told once everything queued before it has gone to the client or been dropped. A call's reply waits for this,
    /// so it never overtakes a notification Studio sent first.
    Sent(oneshot::Sender<()>),
}

/// Reads a call's reply. Studio's notifications for the call come ahead of it. Each is queued for the client at once
/// and dropped when the queue is full, so a client that reads slowly never holds up the broker's side of the
/// connection: the reply is read as soon as the broker writes it. Returns whether any notification was queued.
async fn read_reply(
    stream: &mut (impl AsyncReadExt + Unpin),
    notices: &mpsc::Sender<Delivery>,
) -> Result<(Response, bool), BridgeError> {
    let mut queued = false;
    loop {
        match read_frame(stream, REPLY_LIMIT).await? {
            Response::Notify(notice) => {
                queued |= notices.try_send(Delivery::Notice(notice)).is_ok();
            }
            response => return Ok((response, queued)),
        }
    }
}

/// Waits until the client has every notification queued so far, for at most `wait`. A reply that was read is never
/// lost to this: after the wait it goes to the client either way.
async fn settle(notices: &mpsc::Sender<Delivery>, wait: Duration) {
    let (done, sent) = oneshot::channel();
    let _ = timeout(wait, async {
        if notices.send(Delivery::Sent(done)).await.is_ok() {
            let _ = sent.await;
        }
    })
    .await;
}

/// Whether Studio may send this notification to an AI app. Every `notifications/` method passes, a later protocol's
/// too, except the ones this binary sends itself: the request lifecycle, the list changes it derives from Studio's
/// registration, and what belongs to features it keeps for itself (questions, tasks, subscription streams).
pub(crate) fn client_notice(method: &str) -> bool {
    let Some(name) = method.strip_prefix("notifications/") else {
        return false;
    };
    !name.is_empty()
        && !matches!(name, "cancelled" | "initialized")
        && !name.ends_with("list_changed")
        && !name.starts_with("elicitation/")
        && !name.starts_with("tasks/")
        && !name.starts_with("subscriptions/")
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"/_-.".contains(&byte))
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Request {
    Call {
        call: Call,
        lease: String,
    },
    OpenSession {
        session: String,
    },
    /// `client`: the AI app's self-reported name, which decides whether chat-only tools are listed. `profile`: the
    /// companion's launch argument, which a Settings choice for that app overrides.
    ListTools {
        #[serde(default)]
        client: Option<String>,
        #[serde(default)]
        profile: Option<Profile>,
    },
    CatalogRevision {
        client: Option<String>,
        #[serde(default)]
        profile: Option<Profile>,
    },
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RemoteError {
    Disabled,
    Disconnected,
    Reloading,
    LeaseExpired,
    Busy,
    TooLarge,
    InvalidMessage,
    CallTimeout,
    StartupTimeout,
    State,
    /// An error a newer broker added, so a new error never needs an IPC revision.
    #[serde(other)]
    Unknown,
}

impl From<RemoteError> for BridgeError {
    fn from(error: RemoteError) -> Self {
        match error {
            RemoteError::Disabled => Self::Disabled,
            RemoteError::Disconnected | RemoteError::LeaseExpired => Self::Disconnected,
            RemoteError::Reloading => Self::Reloading,
            RemoteError::Busy => Self::Busy,
            RemoteError::TooLarge => Self::TooLarge,
            RemoteError::InvalidMessage => Self::InvalidMessage,
            RemoteError::CallTimeout => Self::CallTimeout,
            RemoteError::StartupTimeout => Self::StartupTimeout,
            RemoteError::State => Self::State,
            RemoteError::Unknown => Self::Failed,
        }
    }
}

pub(crate) struct Session {
    pub id: String,
    lease: Mutex<Option<Lease>>,
    closed: watch::Receiver<()>,
    /// Where the notifications Studio sends this connection go.
    notices: mpsc::Sender<Delivery>,
}

impl Session {
    pub fn new(closed: watch::Receiver<()>, notices: mpsc::Sender<Delivery>) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            lease: Mutex::new(None),
            closed,
            notices,
        }
    }

    pub fn closed(&self) -> watch::Receiver<()> {
        self.closed.clone()
    }

    pub async fn call(&self, call: Call) -> Result<serde_json::Value, BridgeError> {
        let mut closed = self.closed.clone();
        tokio::select! {
            biased;
            _ = closed.changed() => Err(BridgeError::Disconnected),
            result = self.send_call(call) => result,
        }
    }

    pub async fn list_tools(
        &self,
        client: Option<String>,
        profile: Option<Profile>,
    ) -> Result<Vec<serde_json::Value>, BridgeError> {
        let mut closed = self.closed.clone();
        tokio::select! {
            biased;
            _ = closed.changed() => Err(BridgeError::Disconnected),
            result = timeout(STARTUP_TIMEOUT, list_tools(client, profile)) => {
                result.map_err(|_| BridgeError::StartupTimeout)?
            }
        }
    }

    async fn send_call(&self, call: Call) -> Result<serde_json::Value, BridgeError> {
        if !is_enabled()? {
            return Err(BridgeError::Disabled);
        }
        let gui = sibling("pixeldoll").map_err(|_| BridgeError::Launch)?;
        for renew in [true, false] {
            let token = self.lease_token(&gui).await?;
            let request = encode(
                &Request::Call {
                    call: call.clone(),
                    lease: token.clone(),
                },
                REQUEST_LIMIT,
            )?;
            let mut stream = connect_with_deadline(&gui).await?;
            // Any tool may open a PixelDoll window (a folder picker, an approval), which may need this AI app's
            // permission to come to the front. Granted only now, to the process this connection authenticated; the
            // grant only allows it, PixelDoll decides when, and no tool name is compiled in.
            platform::allow_foreground(&stream);
            // The broker applies the tool deadline. Allow it time to write the
            // terminal response before the companion closes its end of the pipe.
            let (response, noticed) = timeout(LONGEST_CALL_TIMEOUT + HANDSHAKE_TIMEOUT, async {
                write_frame(&mut stream, &request).await?;
                read_reply(&mut stream, &self.notices).await
            })
            .await
            .map_err(|_| BridgeError::CallTimeout)??;
            if noticed {
                settle(&self.notices, NOTICE_DRAIN).await;
            }
            match response {
                // The broker emits this only before queueing the call. A timeout, EOF or generic
                // disconnect is ambiguous and never enters this retry path.
                Response::Error(RemoteError::LeaseExpired) if renew => {
                    let mut lease = self.lease.lock().await;
                    if lease.as_ref().is_some_and(|current| current.token == token) {
                        lease.take();
                    }
                }
                Response::Result(result) => return Ok(result),
                Response::Error(error) => return Err(error.into()),
                _ => return Err(BridgeError::InvalidMessage),
            }
        }
        Err(BridgeError::Disconnected)
    }

    async fn lease_token(&self, gui: &Path) -> Result<String, BridgeError> {
        let mut lease = self.lease.lock().await;
        if let Some(active) = lease.as_ref().filter(|lease| !lease.monitor.is_finished()) {
            return Ok(active.token.clone());
        }
        let mut stream = connect_with_deadline(gui).await?;
        let request = encode(
            &Request::OpenSession {
                session: self.id.clone(),
            },
            REQUEST_LIMIT,
        )?;
        let response = timeout(HANDSHAKE_TIMEOUT, async {
            write_frame(&mut stream, &request).await?;
            read_frame(&mut stream, REPLY_LIMIT).await
        })
        .await
        .map_err(|_| BridgeError::StartupTimeout)??;
        let token = match response {
            Response::LeaseOpened { token } if uuid::Uuid::parse_str(&token).is_ok() => token,
            Response::Error(error) => return Err(error.into()),
            _ => return Err(BridgeError::InvalidMessage),
        };
        let mut closed = self.closed.clone();
        let notices = self.notices.clone();
        // The broker writes Studio's notifications on this connection; its end closes the lease.
        let monitor = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = closed.changed() => break,
                    frame = read_frame::<Response>(&mut stream, NOTICE_LIMIT) => match frame {
                        // A full queue drops the notification: none of them is a reply anyone waits for.
                        Ok(Response::Notify(notice)) => {
                            let _ = notices.try_send(Delivery::Notice(notice));
                        }
                        _ => break,
                    },
                }
            }
        });
        *lease = Some(Lease {
            token: token.clone(),
            monitor,
        });
        Ok(token)
    }
}

pub(crate) fn catalog_revision(packet: &[u8]) -> u64 {
    // FNV-1a keeps the revision stable across Rust versions and processes.
    packet.iter().fold(0xcbf29ce484222325, |hash, &byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
    })
}

/// Observe an existing broker without starting Studio again if the user closes it.
pub(crate) async fn live_catalog_revision(
    client: Option<String>,
    profile: Option<Profile>,
) -> Option<u64> {
    if !is_enabled().ok()? {
        return None;
    }
    let gui = sibling("pixeldoll").ok()?;
    let mut stream = open_ready(&gui).await.ok()??;
    let request = encode(&Request::CatalogRevision { client, profile }, REQUEST_LIMIT).ok()?;
    let reply = timeout(HANDSHAKE_TIMEOUT, async {
        write_frame(&mut stream, &request).await?;
        read_frame(&mut stream, REQUEST_LIMIT).await
    })
    .await
    .ok()?
    .ok()?;
    match reply {
        Response::CatalogRevision(revision) => Some(revision),
        _ => None,
    }
}

async fn list_tools(
    client: Option<String>,
    profile: Option<Profile>,
) -> Result<Vec<serde_json::Value>, BridgeError> {
    if !is_enabled()? {
        return Err(BridgeError::Disabled);
    }
    let gui = sibling("pixeldoll").map_err(|_| BridgeError::Launch)?;
    let mut stream = connect(&gui).await?;
    let request = encode(&Request::ListTools { client, profile }, REQUEST_LIMIT)?;
    write_frame(&mut stream, &request).await?;
    match read_frame(&mut stream, CATALOG_LIMIT).await? {
        Response::Catalog(tools) => Ok(tools),
        Response::Error(error) => Err(error.into()),
        _ => Err(BridgeError::InvalidMessage),
    }
}

struct Lease {
    token: String,
    monitor: JoinHandle<()>,
}

impl Drop for Lease {
    fn drop(&mut self) {
        self.monitor.abort();
    }
}

async fn connect_with_deadline(gui: &Path) -> Result<platform::Client, BridgeError> {
    timeout(STARTUP_TIMEOUT, connect(gui))
        .await
        .map_err(|_| BridgeError::StartupTimeout)?
}

async fn open_ready(gui: &Path) -> Result<Option<platform::Client>, BridgeError> {
    let Some(mut stream) = platform::connect(gui).await? else {
        return Ok(None);
    };
    let mut greeting = [0; GREETING.len()];
    timeout(HANDSHAKE_TIMEOUT, stream.read_exact(&mut greeting))
        .await
        .map_err(|_| BridgeError::StartupTimeout)?
        .map_err(|_| BridgeError::Disconnected)?;
    if greeting != GREETING {
        return Err(BridgeError::Incompatible);
    }
    Ok(Some(stream))
}

async fn connect(gui: &Path) -> Result<platform::Client, BridgeError> {
    let mut spawned = false;
    let start = Instant::now();
    loop {
        if !is_enabled()? {
            return Err(BridgeError::Disabled);
        }
        let absent = match open_ready(gui).await {
            Ok(Some(stream)) => return Ok(stream),
            Ok(None) | Err(BridgeError::Disconnected) => true,
            // Windows can report a busy pipe in the gap before the listener creates its next
            // instance. Give it time to accept the next peer without starting a second GUI.
            Err(BridgeError::Busy) => false,
            Err(error) => return Err(error),
        };
        // Give another companion already starting the GUI a chance to publish its endpoint.
        if absent && !spawned && start.elapsed() >= Duration::from_millis(250) {
            if !is_enabled()? {
                return Err(BridgeError::Disabled);
            }
            if !gui.is_file() {
                return Err(BridgeError::Launch);
            }
            let mut command = Command::new(gui);
            command
                .arg("--mcp-hidden")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            let mut child =
                platform::spawn_detached(&mut command).map_err(|_| BridgeError::Launch)?;
            tokio::spawn(async move {
                if child.wait().await.is_err() {
                    crate::log_error(&BridgeError::Launch);
                }
            });
            spawned = true;
        }
        sleep(Duration::from_millis(75)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use tokio::io::duplex;

    #[test]
    fn studio_may_send_any_notification_this_binary_does_not_send_itself() {
        for method in [
            "notifications/progress",
            "notifications/message",
            "notifications/resources/updated",
            "notifications/fromNextYear",
            "notifications/next-year/some_thing.v2",
        ] {
            assert!(client_notice(method), "{method}");
        }
        for method in [
            "notifications/",
            "notifications/cancelled",
            "notifications/initialized",
            "notifications/tools/list_changed",
            "notifications/prompts/list_changed",
            "notifications/resources/list_changed",
            "notifications/elicitation/complete",
            "notifications/tasks/status",
            "notifications/subscriptions/acknowledged",
            "notifications/has space",
            "tools/call",
            "sampling/createMessage",
            "",
        ] {
            assert!(!client_notice(method), "{method}");
        }
    }

    #[test]
    fn catalog_revision_is_stable_across_the_ipc_round_trip() {
        assert_eq!(catalog_revision(b"hello"), 0xa430d84680aabd0b);
        let tool = json!({
            "name": "get_activity",
            "title": "Get activity",
            "description": "Read work.",
            "inputSchema": {
                "type": "object",
                "properties": {"waitSeconds": {"type": "integer", "maximum": 50}}
            },
            "annotations": {"readOnlyHint": true},
            "_meta": {"anthropic/alwaysLoad": true}
        });
        let packet = encode(&Response::Catalog(vec![tool]), CATALOG_LIMIT).unwrap();
        let decoded: Response = serde_json::from_slice(&packet).unwrap();
        let reencoded = encode(&decoded, CATALOG_LIMIT).unwrap();
        assert_eq!(catalog_revision(&packet), catalog_revision(&reencoded));
        assert_ne!(
            catalog_revision(&packet),
            catalog_revision(b"{\"catalog\":[]}")
        );
    }

    #[test]
    fn an_error_a_newer_broker_added_decodes_as_a_failure_to_check() {
        let decoded: Response = serde_json::from_slice(br#"{"error":"quota_exceeded"}"#).unwrap();
        let Response::Error(error) = decoded else {
            panic!("expected an error");
        };
        assert!(matches!(error, RemoteError::Unknown));
        let error = BridgeError::from(error);
        assert_eq!(error.code(), "failed");
        assert!(error.to_string().contains("get_activity"));
        // Known errors still decode as themselves.
        let known: Response = serde_json::from_slice(br#"{"error":"reloading"}"#).unwrap();
        assert!(matches!(known, Response::Error(RemoteError::Reloading)));
    }

    fn notice(step: u64) -> Notice {
        Notice {
            call: Some("c".into()),
            method: "notifications/progress".into(),
            params: json!({"progress": step}),
        }
    }

    async fn write(writer: &mut (impl AsyncWriteExt + Unpin), response: &Response) {
        write_frame(writer, &encode(response, REPLY_LIMIT).unwrap())
            .await
            .unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn a_client_that_does_not_read_never_holds_up_a_calls_reply() {
        let (mut writer, mut reader) = duplex(64);
        // Nothing takes the notifications: the client has stopped reading.
        let (notices, mut stalled) = mpsc::channel(NOTICE_QUEUE);
        let broker = tokio::spawn(async move {
            for step in 0..NOTICE_QUEUE as u64 * 2 {
                write(&mut writer, &Response::Notify(notice(step))).await;
            }
            write(&mut writer, &Response::Result(json!({"content": []}))).await;
            writer
        });
        // Every frame is read as the broker writes it, more notifications than can wait included.
        let (reply, noticed) = read_reply(&mut reader, &notices).await.unwrap();
        assert!(matches!(reply, Response::Result(_)) && noticed);
        broker.await.unwrap();
        // The reply waits for the client only so long, then goes on.
        let started = Instant::now();
        settle(&notices, NOTICE_DRAIN).await;
        assert_eq!(started.elapsed(), NOTICE_DRAIN);
        // What could wait is in order, and the rest was dropped.
        for step in 0..NOTICE_QUEUE as u64 {
            let Some(Delivery::Notice(queued)) = stalled.recv().await else {
                panic!("a notification was lost before the queue was full");
            };
            assert_eq!(queued, notice(step));
        }
        assert!(stalled.try_recv().is_err());
    }

    #[tokio::test]
    async fn a_calls_reply_follows_the_notifications_sent_before_it() {
        let (mut writer, mut reader) = duplex(4096);
        let (notices, mut inbox) = mpsc::channel(NOTICE_QUEUE);
        let taken = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let log = taken.clone();
        // The client takes each notification slowly.
        let client = tokio::spawn(async move {
            while let Some(delivery) = inbox.recv().await {
                match delivery {
                    Delivery::Notice(notice) => {
                        sleep(Duration::from_millis(5)).await;
                        log.lock().unwrap().push(notice);
                    }
                    Delivery::Sent(done) => {
                        let _ = done.send(());
                    }
                }
            }
        });
        for step in 0..3 {
            write(&mut writer, &Response::Notify(notice(step))).await;
        }
        write(&mut writer, &Response::Result(json!({"content": []}))).await;
        let (reply, noticed) = read_reply(&mut reader, &notices).await.unwrap();
        assert!(matches!(reply, Response::Result(_)) && noticed);
        settle(&notices, NOTICE_DRAIN).await;
        assert_eq!(*taken.lock().unwrap(), [notice(0), notice(1), notice(2)]);
        // A call that sent none waits for nothing.
        write(&mut writer, &Response::Result(json!({"content": []}))).await;
        let (_, noticed) = read_reply(&mut reader, &notices).await.unwrap();
        assert!(!noticed);
        drop(notices);
        client.await.unwrap();
    }

    #[tokio::test]
    async fn rejects_oversize_header_without_reading_payload() {
        let (mut writer, mut reader) = duplex(64);
        writer.write_u32((REQUEST_LIMIT + 1) as u32).await.unwrap();
        let result = timeout(
            Duration::from_secs(1),
            read_frame::<Value>(&mut reader, REQUEST_LIMIT),
        )
        .await
        .unwrap();
        assert!(matches!(result, Err(BridgeError::TooLarge)));
        assert!(matches!(
            encode(&json!({"large": "a".repeat(128)}), 64),
            Err(BridgeError::TooLarge)
        ));
    }
}
