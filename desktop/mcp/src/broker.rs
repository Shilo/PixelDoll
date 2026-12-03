use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{Mutex as AsyncMutex, Semaphore, mpsc, oneshot, watch},
    task::{JoinHandle, JoinSet},
    time::{sleep, timeout},
};

use crate::{
    BridgeError,
    ipc::{
        self, GREETING, HANDSHAKE_TIMEOUT, REPLY_LIMIT, REQUEST_LIMIT, RemoteError, Request,
        Response, platform,
    },
};

const MAX_CALLS: usize = 16;
const MAX_LEASES: usize = 8;
// Leave room to classify a new peer even when both pools are full. The platform
// listener reserves its own additional instance for accepting connections.
pub(crate) const MAX_PEERS: usize = MAX_CALLS + MAX_LEASES + 1;
const QUEUE_LIMIT: usize = 8;

#[derive(Clone, Serialize, Deserialize)]
pub struct Call {
    pub id: String,
    pub session: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_name: Option<String>,
    pub name: String,
    pub arguments: Value,
}

impl Call {
    fn notification(id: String, session: String, name: &str) -> Self {
        Self {
            id,
            session,
            client_name: None,
            name: name.into(),
            arguments: Value::Object(Default::default()),
        }
    }
}

type Reply = Result<Vec<u8>, RemoteError>;
type Shared = Arc<Mutex<State>>;

#[derive(Default)]
struct State {
    pending: HashMap<String, PendingReply>,
    sessions: HashMap<String, LeaseEntry>,
}

struct PendingReply {
    session: String,
    generation: u64,
    sender: Option<oneshot::Sender<Reply>>,
    delivered: bool,
}

struct LeaseEntry {
    token: Option<String>,
    generation: u64,
    delivered: bool,
}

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
        })
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<(), BridgeError> {
        // Serialize marker and generation updates if GUI commands overlap.
        let _update = self.consent_update.lock().map_err(|_| BridgeError::State)?;
        crate::set_enabled(enabled)?;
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

    pub async fn next(&self) -> Option<Call> {
        let mut incoming = self.incoming.lock().await;
        let Incoming {
            requests,
            cancellations,
        } = &mut *incoming;
        loop {
            let call = tokio::select! {
                biased;
                Some(control) = cancellations.recv() => {
                    if control.name == "$session.closed" && let Ok(mut state) = self.state.lock() {
                        state.sessions.remove(&control.session);
                    }
                    return Some(control);
                }
                call = requests.recv() => call?,
            };
            let generation = *self.revocation.borrow();
            if crate::is_enabled().is_ok_and(|enabled| enabled)
                && mark_delivered(&self.state, &call.id, generation)
            {
                return Some(call);
            }
        }
    }

    pub fn renderer_loading(&self) {
        if let Ok(mut state) = self.state.lock() {
            for reply in state.pending.values_mut().filter(|reply| reply.delivered) {
                if let Some(sender) = reply.sender.take() {
                    let _ = sender.send(Err(RemoteError::Disconnected));
                }
            }
        }
    }

    pub async fn reply(&self, id: &str, value: Value) -> Result<(), BridgeError> {
        let sender = self
            .state
            .lock()
            .map_err(|_| BridgeError::Transport)?
            .pending
            .get_mut(id)
            .and_then(|reply| reply.sender.take())
            .ok_or(BridgeError::UnknownCall)?;
        let result = match crate::is_enabled() {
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

fn mark_delivered(state: &Shared, id: &str, generation: u64) -> bool {
    let Ok(mut state) = state.lock() else {
        return false;
    };
    let State { pending, sessions } = &mut *state;
    let Some(reply) = pending.get_mut(id) else {
        return false;
    };
    if reply.generation != generation || reply.sender.is_none() {
        return false;
    }
    let Some(lease) = sessions.get_mut(&reply.session) else {
        return false;
    };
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
    is_enabled: impl FnOnce() -> Result<bool, BridgeError>,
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
        Ok(Err(BridgeError::TooLarge)) => Err(RemoteError::TooLarge),
        Ok(Err(BridgeError::InvalidMessage)) => Err(RemoteError::InvalidMessage),
        _ => return,
    };
    send_reply(&mut stream, response).await;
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
            },
        );
    }
    let _lease = LeaseGuard {
        session,
        state,
        controls: outgoing.cancellations,
    };
    if write_reply(stream, Ok(opened)).await {
        // The companion holds the stream open and never writes again.
        tokio::select! {
            _ = stream.read_u8() => {},
            _ = revoked.changed() => {},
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
    stream: &mut (impl AsyncReadExt + Unpin),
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
        || call.name.is_empty()
        || call.name.starts_with('$')
        || !call.arguments.is_object()
    {
        return Some(Err(RemoteError::InvalidMessage));
    }
    let (sender, receiver) = oneshot::channel();
    let mut guard = match PendingCall::insert(
        state,
        &call,
        lease,
        generation,
        sender,
        outgoing.cancellations,
    ) {
        Ok(guard) => guard,
        Err(error) => return Some(Err(error)),
    };
    let deadline = ipc::call_timeout(&call);
    if outgoing.requests.try_send(call).is_err() {
        return Some(Err(RemoteError::Busy));
    }
    let response = tokio::select! {
        biased;
        _ = revoked.changed() => Some(Err(RemoteError::Disabled)),
        // Each connection carries one request. Extra bytes and EOF both end this request.
        _ = stream.read_u8() => None,
        result = timeout(deadline, receiver) => match result {
            Ok(Ok(reply)) => {
                guard.abandoned = false;
                Some(reply)
            }
            Ok(Err(_)) => None,
            Err(_) => Some(Err(RemoteError::CallTimeout)),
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
            let Entry::Vacant(slot) = state.pending.entry(id.clone()) else {
                return Err(RemoteError::InvalidMessage);
            };
            slot.insert(PendingReply {
                session: call.session.clone(),
                generation,
                sender: Some(sender),
                delivered: false,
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
    use serde_json::json;
    use std::time::Duration;
    use tokio::io::{DuplexStream, duplex};

    fn test_call(session: String) -> Call {
        Call {
            id: uuid::Uuid::new_v4().to_string(),
            session,
            client_name: None,
            name: "pixeldoll_overview".into(),
            arguments: json!({}),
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
                || Ok(true),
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
            let state = Shared::default();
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
                assert_eq!(incoming.requests.recv().await.unwrap().id, id);
                if delivered {
                    assert!(mark_delivered(&state, &id, 0));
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
        for name in ["$cancel", "$session.closed"] {
            let call = Call::notification(uuid::Uuid::new_v4().to_string(), session.clone(), name);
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
                state: Shared::default(),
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
            let delivered = incoming.requests.recv().await.unwrap();
            assert!(mark_delivered(&peers.state, &delivered.id, 0));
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
            let active_call = incoming.requests.recv().await.unwrap();
            assert!(mark_delivered(&peers.state, &active_call.id, 0));

            // Keep one live queued call and fill the rest of the ordinary queue.
            let (queued, queued_task) = peers
                .request(Request::Call {
                    call: test_call(session.clone()),
                    lease: token.clone(),
                })
                .await;
            let queued_call = incoming.requests.recv().await.unwrap();
            for _ in 0..QUEUE_LIMIT {
                peers
                    .outgoing
                    .requests
                    .try_send(test_call(session.clone()))
                    .unwrap();
            }
            drop(lease);
            lease_task.await.unwrap();
            assert!(!mark_delivered(&peers.state, &queued_call.id, 0));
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
