use std::{io, sync::Arc, time::Duration};

use rmcp::{
    RoleServer,
    service::{RxJsonRpcMessage, TxJsonRpcMessage},
    transport::Transport,
};
use tokio::{
    sync::{Semaphore, watch},
    time::timeout,
};

const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_PENDING_WRITES: usize = 16;

/// Keep the SDK's framing and lifecycle, with bounded writes through its shared output lock.
pub(crate) struct Stdio<T> {
    transport: T,
    writes: Arc<Semaphore>,
    failed: watch::Sender<bool>,
    write_timeout: Duration,
}

impl<T> Stdio<T> {
    pub(crate) fn new(transport: T) -> Self {
        Self {
            transport,
            writes: Arc::new(Semaphore::new(MAX_PENDING_WRITES)),
            failed: watch::Sender::new(false),
            write_timeout: WRITE_TIMEOUT,
        }
    }
}

impl<T: Transport<RoleServer, Error = io::Error>> Transport<RoleServer> for Stdio<T> {
    type Error = io::Error;

    fn send(
        &mut self,
        item: TxJsonRpcMessage<RoleServer>,
    ) -> impl Future<Output = io::Result<()>> + Send + 'static {
        let permit = self.writes.clone().try_acquire_owned();
        let mut failure = self.failed.subscribe();
        let should_send = permit.is_ok() && !*failure.borrow();
        let send = should_send.then(|| self.transport.send(item));
        let failed = self.failed.clone();
        let deadline = self.write_timeout;
        async move {
            let (_permit, send) = match (permit, send) {
                (Ok(permit), Some(send)) => (permit, send),
                _ => {
                    failed.send_replace(true);
                    return Err(io::ErrorKind::BrokenPipe.into());
                }
            };
            let result = tokio::select! {
                biased;
                _ = failure.wait_for(|failed| *failed) => Err(io::ErrorKind::BrokenPipe.into()),
                result = timeout(deadline, send) => result.unwrap_or_else(|_| Err(io::ErrorKind::TimedOut.into())),
            };
            if result.is_err() {
                failed.send_replace(true);
            }
            result
        }
    }

    async fn receive(&mut self) -> Option<RxJsonRpcMessage<RoleServer>> {
        let mut failed = self.failed.subscribe();
        tokio::select! {
            biased;
            _ = failed.wait_for(|failed| *failed) => None,
            message = self.transport.receive() => message,
        }
    }

    async fn close(&mut self) -> io::Result<()> {
        timeout(self.write_timeout, self.transport.close())
            .await
            .unwrap_or_else(|_| Err(io::ErrorKind::TimedOut.into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rmcp::{ErrorData, transport::async_rw::AsyncRwTransport};
    use tokio::io::{duplex, split};

    #[tokio::test]
    async fn stops_a_session_whose_output_pipe_is_not_read() {
        let (_client, server) = duplex(20);
        let (r, w) = split(server);
        let mut transport = Stdio::new(AsyncRwTransport::new_server(r, w));
        transport.write_timeout = Duration::from_millis(40);
        let write = transport.send(TxJsonRpcMessage::<RoleServer>::error(
            ErrorData::invalid_request("Mock response larger than the pipe", None),
            None,
        ));
        let (result, received) = tokio::join!(write, transport.receive());
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::TimedOut);
        assert!(received.is_none());
        let closed = timeout(Duration::from_secs(1), transport.close()).await;
        assert!(closed.is_ok());
    }
}
