use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::{Mutex as AsyncMutex, mpsc, oneshot, watch},
    task::{JoinHandle, JoinSet},
    time::{sleep, timeout},
};

use crate::{
    BridgeError,
    ipc::{
        self, CALL_TIMEOUT, GREETING, HANDSHAKE_TIMEOUT, REPLY_LIMIT, REQUEST_LIMIT, RemoteError,
        Request, Response, platform,
    },
};

pub(crate) const MAX_PEERS: usize = 16;
const QUEUE_LIMIT: usize = 8;

#[derive(Serialize, Deserialize)]
pub struct Call {
    pub id: String,
    pub session: String,
    pub name: String,
    pub arguments: Value,
}

impl Call {
    fn notification(id: String, session: String, name: &str) -> Self {
        Self {
            id,
            session,
            name: name.into(),
            arguments: Value::Object(Default::default()),
        }
    }
}

type Reply = Result<Vec<u8>, RemoteError>;
type Pending = Arc<Mutex<HashMap<String, PendingReply>>>;

struct PendingReply {
    generation: u64,
    sender: Option<oneshot::Sender<Reply>>,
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
    pending: Pending,
    controls: mpsc::UnboundedSender<Call>,
    revocation: watch::Sender<u64>,
    consent_update: Mutex<()>,
}

impl Broker {
    pub fn new() -> Result<Self, BridgeError> {
        let handle = tokio::runtime::Handle::try_current().map_err(|_| BridgeError::Transport)?;
        let listener = platform::Listener::bind().map_err(|_| BridgeError::Transport)?;
        let pending = Pending::default();
        let (outgoing, incoming) = channels();
        let controls = outgoing.cancellations.clone();
        let (revocation, revoked) = watch::channel(0);
        Ok(Self {
            listener: handle.spawn(listen(listener, outgoing, pending.clone(), revoked)),
            incoming: AsyncMutex::new(incoming),
            pending,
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

    pub async fn next(&self) -> Option<Call> {
        let mut incoming = self.incoming.lock().await;
        let Incoming {
            requests,
            cancellations,
        } = &mut *incoming;
        loop {
            let call = tokio::select! {
                biased;
                Some(cancel) = cancellations.recv() => return Some(cancel),
                call = requests.recv() => call?,
            };
            if call.name == "$session.closed" {
                return Some(call);
            }
            let generation = *self.revocation.borrow();
            if crate::is_enabled().is_ok_and(|enabled| enabled)
                && mark_delivered(&self.pending, &call.id, generation)
            {
                return Some(call);
            }
        }
    }

    pub fn renderer_loading(&self) {
        if let Ok(mut pending) = self.pending.lock() {
            for reply in pending.values_mut().filter(|reply| reply.delivered) {
                if let Some(sender) = reply.sender.take() {
                    let _ = sender.send(Err(RemoteError::Disconnected));
                }
            }
        }
    }

    pub async fn reply(&self, id: &str, value: Value) -> Result<(), BridgeError> {
        let sender = self
            .pending
            .lock()
            .map_err(|_| BridgeError::Transport)?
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
    // Only delivered calls can produce one cancellation each, and next drains them before
    // delivering any more calls. The active peer limit bounds this backlog without lossy sends.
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

fn mark_delivered(pending: &Pending, id: &str, generation: u64) -> bool {
    let Ok(mut pending) = pending.lock() else {
        return false;
    };
    let Some(reply) = pending.get_mut(id) else {
        return false;
    };
    if reply.generation != generation || reply.sender.is_none() {
        return false;
    }
    reply.delivered = true;
    true
}

async fn listen(
    mut listener: platform::Listener,
    outgoing: Outgoing,
    pending: Pending,
    revoked: watch::Receiver<u64>,
) {
    let mut peers = JoinSet::new();
    loop {
        tokio::select! {
            Some(_) = peers.join_next(), if !peers.is_empty() => {}
            accepted = listener.accept(), if peers.len() < MAX_PEERS => match accepted {
                Ok(Some(peer)) => {
                    peers.spawn(handle_peer(peer, outgoing.clone(), pending.clone(), revoked.clone()));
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
    mut stream: platform::Peer,
    outgoing: Outgoing,
    pending: Pending,
    revoked: watch::Receiver<u64>,
) {
    let request = timeout(HANDSHAKE_TIMEOUT, async {
        stream
            .write_all(GREETING)
            .await
            .map_err(|_| BridgeError::Disconnected)?;
        ipc::read_frame::<Request<Call>>(&mut stream, REQUEST_LIMIT).await
    })
    .await;
    let response = match request {
        Ok(Ok(Request::Call(call))) => {
            match wait_for_gui(
                call,
                &mut stream,
                outgoing,
                pending,
                revoked,
                crate::is_enabled,
            )
            .await
            {
                Some(reply) => reply,
                None => return,
            }
        }
        Ok(Ok(Request::CloseSession { session })) => session_closed(session, outgoing).await,
        Ok(Err(BridgeError::TooLarge)) => Err(RemoteError::TooLarge),
        Ok(Err(BridgeError::InvalidMessage)) => Err(RemoteError::InvalidMessage),
        _ => return,
    };
    let bytes = match response {
        Ok(bytes) => bytes,
        Err(error) => match ipc::encode(&Response::Error(error), REPLY_LIMIT) {
            Ok(bytes) => bytes,
            Err(error) => {
                crate::log_error(&error);
                return;
            }
        },
    };
    match timeout(HANDSHAKE_TIMEOUT, ipc::write_frame(&mut stream, &bytes)).await {
        Ok(Ok(())) => {
            // Keep the Windows server handle alive until the client drains the response and closes.
            let _ = timeout(HANDSHAKE_TIMEOUT, stream.read_u8()).await;
        }
        _ => crate::log_error(&BridgeError::Disconnected),
    }
}

async fn session_closed(session: String, outgoing: Outgoing) -> Reply {
    if uuid::Uuid::parse_str(&session).is_err() {
        return Err(RemoteError::InvalidMessage);
    }
    let event = Call::notification(uuid::Uuid::new_v4().to_string(), session, "$session.closed");
    match timeout(HANDSHAKE_TIMEOUT, outgoing.requests.send(event)).await {
        Ok(Ok(())) => ipc::encode(&Response::SessionClosed, REPLY_LIMIT)
            .map_err(|_| RemoteError::InvalidMessage),
        _ => Err(RemoteError::Busy),
    }
}

async fn wait_for_gui(
    call: Call,
    stream: &mut (impl AsyncReadExt + Unpin),
    outgoing: Outgoing,
    pending: Pending,
    mut revoked: watch::Receiver<u64>,
    is_enabled: impl FnOnce() -> Result<bool, BridgeError>,
) -> Option<Reply> {
    let generation = *revoked.borrow_and_update();
    match is_enabled() {
        Ok(true) => (),
        Ok(false) => return Some(Err(RemoteError::Disabled)),
        Err(_) => return Some(Err(RemoteError::State)),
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
    let mut guard =
        PendingCall::insert(pending, &call, generation, sender, outgoing.cancellations)?;
    if outgoing.requests.try_send(call).is_err() {
        return Some(Err(RemoteError::Busy));
    }
    let response = tokio::select! {
        biased;
        _ = revoked.changed() => Some(Err(RemoteError::Disabled)),
        // Each connection carries one request. Extra bytes and EOF both end this request.
        _ = stream.read_u8() => None,
        result = timeout(CALL_TIMEOUT, receiver) => match result {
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
    session: String,
    pending: Pending,
    cancellations: mpsc::UnboundedSender<Call>,
    abandoned: bool,
}

impl PendingCall {
    fn insert(
        pending: Pending,
        call: &Call,
        generation: u64,
        sender: oneshot::Sender<Reply>,
        cancellations: mpsc::UnboundedSender<Call>,
    ) -> Option<Self> {
        let id = call.id.clone();
        {
            use std::collections::hash_map::Entry;

            let mut calls = pending.lock().ok()?;
            let Entry::Vacant(slot) = calls.entry(id.clone()) else {
                return None;
            };
            slot.insert(PendingReply {
                generation,
                sender: Some(sender),
                delivered: false,
            });
        }
        Some(Self {
            id,
            session: call.session.clone(),
            pending,
            cancellations,
            abandoned: true,
        })
    }
}

impl Drop for PendingCall {
    fn drop(&mut self) {
        if let Ok(mut calls) = self.pending.lock() {
            let reply = calls.remove(&self.id);
            if self.abandoned && reply.is_some_and(|reply| reply.delivered) {
                let event = Call::notification(self.id.clone(), self.session.clone(), "$cancel");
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

    #[tokio::test]
    async fn dropped_and_revoked_calls_leave_no_pending_replies() {
        timeout(std::time::Duration::from_secs(5), async {
            let pending = Pending::default();
            let (outgoing, mut incoming) = channels();
            let (revocation, revoked) = watch::channel(0);
            let session = uuid::Uuid::new_v4().to_string();
            for (delivered, should_revoke) in [(false, false), (true, false), (true, true)] {
                let call = Call {
                    id: uuid::Uuid::new_v4().to_string(),
                    session: session.clone(),
                    name: "pixeldoll_overview".into(),
                    arguments: json!({}),
                };
                let id = call.id.clone();
                let (client, mut peer) = tokio::io::duplex(64);
                let outgoing = outgoing.clone();
                let pending_task = pending.clone();
                let revoked = revoked.clone();
                let task = tokio::spawn(async move {
                    wait_for_gui(call, &mut peer, outgoing, pending_task, revoked, || {
                        Ok(true)
                    })
                    .await
                });
                assert_eq!(incoming.requests.recv().await.unwrap().id, id);
                if delivered {
                    assert!(mark_delivered(&pending, &id, 0));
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
                assert!(pending.lock().unwrap().is_empty());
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
                &mut peer,
                outgoing.clone(),
                Pending::default(),
                revoked.clone(),
                || Ok(true),
            )
            .await;
            assert!(matches!(reply, Some(Err(RemoteError::InvalidMessage))));
        }
        assert!(incoming.requests.try_recv().is_err());

        let reply = session_closed(session.clone(), outgoing).await.unwrap();
        assert!(matches!(
            serde_json::from_slice(&reply).unwrap(),
            Response::SessionClosed
        ));
        let event = incoming.requests.try_recv().unwrap();
        assert_eq!(event.session, session);
        assert_eq!(event.name, "$session.closed");
        assert_eq!(event.arguments, json!({}));
    }
}
