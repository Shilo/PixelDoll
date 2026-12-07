use std::{
    io,
    pin::Pin,
    task::{Context, Poll},
};

use rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
        ListToolsResult, PaginatedRequestParams, ResultType, ServerCapabilities, ServerConfig,
    },
    service::RequestContext,
    transport::async_rw::AsyncRwTransport,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    sync::{Semaphore, watch},
};

use crate::{
    BridgeError,
    broker::{Call, sanitize_client_name},
    ipc,
    stdio::Stdio,
};

const MAX_STDIO_LINE: usize = 128 * 1024;
const CALLS_PER_SESSION: usize = 8;
/// Shared with Studio's pixeldoll_overview guide, so clients that read server instructions get the same workflow.
const INSTRUCTIONS: &str = include_str!("../../../app/src/studio/automation/instructions.md");

struct PixelDoll {
    session: ipc::Session,
    calls: Semaphore,
    #[cfg(test)]
    fixture_catalog: Option<Vec<rmcp::model::Tool>>,
}

impl PixelDoll {
    fn new(closed: watch::Receiver<()>) -> Self {
        Self {
            session: ipc::Session::new(closed),
            calls: Semaphore::new(CALLS_PER_SESSION),
            #[cfg(test)]
            fixture_catalog: None,
        }
    }
}

impl ServerHandler for PixelDoll {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(
                Implementation::new(
                    "pixeldoll",
                    option_env!("PIXELDOLL_DESKTOP_VERSION").unwrap_or(env!("CARGO_PKG_VERSION")),
                )
                .with_title("PixelDoll"),
            )
            .with_instructions(INSTRUCTIONS.trim())
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        #[cfg(test)]
        if let Some(tools) = &self.fixture_catalog {
            return Ok(ListToolsResult::with_all_items(tools.clone()));
        }
        let Ok(_permit) = self.calls.try_acquire() else {
            return Err(list_error(BridgeError::Busy));
        };
        tokio::select! {
            biased;
            _ = context.ct.cancelled() => Err(ErrorData::internal_error("Tool discovery was canceled.", None)),
            result = self.session.list_tools() => result.map(ListToolsResult::with_all_items).map_err(list_error),
        }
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
            arguments: serde_json::Value::Object(request.arguments.unwrap_or_default()),
        };
        tokio::select! {
            biased;
            _ = context.ct.cancelled() => Ok(coded_error(
                "The call was canceled. Check its outcome with get_activity before retrying.",
                "canceled",
            ).into()),
            result = self.session.call(call) => Ok(result
                .and_then(decode_result)
                .unwrap_or_else(tool_error).into()),
        }
    }
}

fn list_error(error: BridgeError) -> ErrorData {
    crate::log_error(&error);
    ErrorData::internal_error(error.to_string(), None)
}

fn decode_result(value: serde_json::Value) -> Result<CallToolResult, BridgeError> {
    let mut result: CallToolResult =
        serde_json::from_value(value).map_err(|_| BridgeError::InvalidMessage)?;
    // Only Studio's supported result content crosses the boundary. The
    // renderer cannot attach protocol metadata or resource links to a reply.
    for content in &mut result.content {
        match content {
            ContentBlock::Text(text) => {
                text.meta = None;
                text.annotations = None;
            }
            ContentBlock::Image(image) if image.mime_type == "image/png" => {
                image.meta = None;
                image.annotations = None;
            }
            _ => return Err(BridgeError::InvalidMessage),
        }
    }
    result.meta = None;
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

pub async fn serve_stdio() -> Result<(), BridgeError> {
    let (stdin, stdout) = rmcp::transport::io::stdio();
    serve(stdin, stdout).await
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
                let mut handler = PixelDoll::new(closed);
                let tools = serde_json::from_value(json!([{
                    "name": "live_fixture",
                    "inputSchema": {"type": "object", "properties": {"facing": {"type": "string"}}}
                }]))
                .unwrap();
                handler.fixture_catalog = Some(tools);
                let server = tokio::spawn(async move {
                    handler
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
                    (version == ProtocolVersion::LATEST).then_some(0)
                );
                client.cancel().await.unwrap();
                server.await.unwrap().unwrap();
            })
            .await
            .unwrap();
        }
    }

    #[test]
    fn instructions_stay_concise() {
        let instructions = INSTRUCTIONS.trim();
        assert!(instructions.len() < 2048, "{} bytes", instructions.len());
        assert!(instructions.contains("pixeldoll_overview"));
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
        let mut input = SessionInput {
            input,
            close: Some(close),
        };
        assert!(closed.has_changed().is_ok());
        drop(writer);
        assert_eq!(input.read(&mut [0]).await.unwrap(), 0);
        assert!(closed.changed().await.is_err());
    }

    #[test]
    fn preserves_native_image_content() {
        let image = json!({"type":"image","data":"AA==","mimeType":"image/png"});
        let value = json!({
            "_meta": {"grant": "localFiles"},
            "content":[{"_meta": {"grant": "localFiles"}, "annotations": {"priority": 1}, "type":"text","text":"data"}, image],
        });
        let result = serde_json::to_value(decode_result(value).unwrap()).unwrap();
        assert_eq!(result["content"][0], json!({"type":"text","text":"data"}));
        assert_eq!(result["content"][1], image);
        assert!(result.get("_meta").is_none());
        assert_eq!(result["resultType"], "complete");
        assert!(matches!(
            decode_result(json!({"content": 0})),
            Err(BridgeError::InvalidMessage)
        ));
        assert!(matches!(
            decode_result(
                json!({"content":[{"type":"image","data":"AA==","mimeType":"image/svg+xml"}]})
            ),
            Err(BridgeError::InvalidMessage)
        ));
    }
}

async fn serve(
    input: impl AsyncRead + Send + Unpin + 'static,
    output: impl AsyncWrite + Send + Unpin + 'static,
) -> Result<(), BridgeError> {
    let (close, closed) = watch::channel(());
    let input = SessionInput {
        input,
        close: Some(close),
    };
    let transport =
        AsyncRwTransport::new_server(input, output).with_max_line_length(MAX_STDIO_LINE);
    let server = PixelDoll::new(closed);
    let service = server
        .serve(Stdio::new(transport))
        .await
        .map_err(|_| BridgeError::Protocol)?;
    service
        .waiting()
        .await
        .map(|_| ())
        .map_err(|_| BridgeError::Protocol)
}

struct SessionInput<R> {
    input: R,
    close: Option<watch::Sender<()>>,
}

impl<R: AsyncRead + Unpin> AsyncRead for SessionInput<R> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        let remaining = buf.remaining();
        let result = Pin::new(&mut self.input).poll_read(cx, buf);
        if matches!(result, Poll::Ready(Err(_)))
            || matches!(result, Poll::Ready(Ok(())) if remaining != 0 && remaining == buf.remaining())
        {
            // rmcp may drain responses after EOF. Revoke the lease as soon as stdin ends.
            self.close.take();
        }
        result
    }
}
