use std::{io, path::Path, process::Stdio, time::Duration};

use serde::{Serialize, de::DeserializeOwned};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    time::{Instant, sleep, timeout},
};

use crate::{BridgeError, broker::Call, is_enabled, sibling};

#[cfg(unix)]
#[path = "ipc/unix.rs"]
pub(crate) mod platform;
#[cfg(windows)]
#[path = "ipc/windows.rs"]
pub(crate) mod platform;

pub(crate) const GREETING: &[u8] = b"PixelDoll MCP IPC 1\n";
pub(crate) const REQUEST_LIMIT: usize = 64 * 1024;
pub(crate) const REPLY_LIMIT: usize = 2 * 1024 * 1024;
pub(crate) const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(3);
pub(crate) const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const STARTUP_TIMEOUT: Duration = Duration::from_secs(20);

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
    SessionClosed,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Request<T> {
    Call(T),
    CloseSession { session: String },
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RemoteError {
    Disabled,
    Disconnected,
    Busy,
    TooLarge,
    InvalidMessage,
    CallTimeout,
    State,
}

impl From<RemoteError> for BridgeError {
    fn from(error: RemoteError) -> Self {
        match error {
            RemoteError::Disabled => Self::Disabled,
            RemoteError::Disconnected => Self::Disconnected,
            RemoteError::Busy => Self::Busy,
            RemoteError::TooLarge => Self::TooLarge,
            RemoteError::InvalidMessage => Self::InvalidMessage,
            RemoteError::CallTimeout => Self::CallTimeout,
            RemoteError::State => Self::State,
        }
    }
}

pub(crate) async fn call(
    call: &Call,
    dispatched: &std::sync::atomic::AtomicBool,
) -> Result<serde_json::Value, BridgeError> {
    if !is_enabled()? {
        return Err(BridgeError::Disabled);
    }
    let request = encode(&Request::Call(call), REQUEST_LIMIT)?;
    let path = sibling("pixeldoll").map_err(|_| BridgeError::Launch)?;
    let mut stream = timeout(STARTUP_TIMEOUT, connect(&path))
        .await
        .map_err(|_| BridgeError::StartupTimeout)??;
    // After the first write, the call may have reached Studio. Never send it again.
    dispatched.store(true, std::sync::atomic::Ordering::Relaxed);
    let response = timeout(CALL_TIMEOUT, async {
        write_frame(&mut stream, &request).await?;
        read_frame(&mut stream, REPLY_LIMIT).await
    })
    .await
    .map_err(|_| BridgeError::CallTimeout)??;
    match response {
        Response::Result(result) => Ok(result),
        Response::Error(error) => Err(error.into()),
        Response::SessionClosed => Err(BridgeError::InvalidMessage),
    }
}

pub(crate) async fn close_session(session: String) {
    let close = async {
        let gui = sibling("pixeldoll").map_err(|_| BridgeError::Transport)?;
        let Some(mut stream) = open_ready(&gui).await? else {
            return Ok(());
        };
        let request = encode(&Request::CloseSession::<Call> { session }, REQUEST_LIMIT)?;
        write_frame(&mut stream, &request).await?;
        match read_frame::<Response>(&mut stream, REPLY_LIMIT).await? {
            Response::SessionClosed => Ok(()),
            Response::Error(error) => Err(error.into()),
            Response::Result(_) => Err(BridgeError::InvalidMessage),
        }
    };
    // Closing a stdio session is best effort. Never start the GUI just to close a session.
    if let Ok(Err(error)) = timeout(HANDSHAKE_TIMEOUT, close).await {
        crate::log_error(&error);
    }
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
        if let Some(stream) = open_ready(gui).await? {
            return Ok(stream);
        }
        // Give another companion already starting the GUI a chance to publish its endpoint.
        if !spawned && start.elapsed() >= Duration::from_millis(250) {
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
