use std::{
    collections::HashSet,
    io,
    pin::Pin,
    task::{Context, Poll},
};

use rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    model::{
        CacheScope, CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock,
        Implementation, ListToolsResult, MetaObject, PaginatedRequestParams, ResultType,
        ServerCapabilities, ServerConfig, Tool,
    },
    service::RequestContext,
    transport::async_rw::AsyncRwTransport,
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    sync::{Semaphore, watch},
};

use crate::{BridgeError, broker::Call, ipc, stdio::Stdio};

const CATALOG: &str = include_str!("../../../app/src/studio/automation/catalog.json");
const MAX_STDIO_LINE: usize = 128 * 1024;
const CALLS_PER_SESSION: usize = 8;

struct PixelDoll {
    tools: Vec<Tool>,
    session: ipc::Session,
    calls: Semaphore,
}

impl PixelDoll {
    fn new(closed: watch::Receiver<()>) -> Result<Self, BridgeError> {
        let definitions: Vec<serde_json::Value> =
            serde_json::from_str(CATALOG).map_err(|_| BridgeError::Protocol)?;
        let tools: Vec<Tool> = definitions
            .into_iter()
            .map(|definition| {
                // Preserve the registry's browser hints as vendor metadata in native MCP.
                let hints = ["consequentialHint", "untrustedContentHint"]
                    .into_iter()
                    .filter_map(|name| {
                        definition["annotations"][name]
                            .as_bool()
                            .map(|hint| (format!("pixeldoll.app/{name}"), hint.into()))
                    })
                    .collect::<serde_json::Map<_, _>>();
                let mut tool: Tool = serde_json::from_value(definition)?;
                if !hints.is_empty() {
                    tool = tool.with_meta(MetaObject(hints));
                }
                Ok::<_, serde_json::Error>(tool)
            })
            .collect::<Result<_, _>>()
            .map_err(|_| BridgeError::Protocol)?;
        let mut names = HashSet::new();
        if tools.is_empty()
            || !tools
                .iter()
                .all(|tool| !tool.name.is_empty() && names.insert(tool.name.as_ref()))
        {
            return Err(BridgeError::Protocol);
        }
        Ok(Self {
            tools,
            session: ipc::Session::new(closed),
            calls: Semaphore::new(CALLS_PER_SESSION),
        })
    }
}

impl ServerHandler for PixelDoll {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build()).with_server_info(
            Implementation::new(
                "pixeldoll",
                option_env!("PIXELDOLL_DESKTOP_VERSION").unwrap_or(env!("CARGO_PKG_VERSION")),
            )
            .with_title("PixelDoll"),
        )
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(self.tools.clone())
            .with_ttl_ms(60_000)
            .with_cache_scope(CacheScope::Public))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.tools.iter().find(|tool| tool.name == name).cloned()
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        if self.get_tool(&request.name).is_none() {
            return Err(ErrorData::invalid_params("Unknown PixelDoll tool.", None));
        }
        let Ok(_permit) = self.calls.try_acquire() else {
            return Ok(tool_error(BridgeError::Busy).into());
        };
        let call = Call {
            id: uuid::Uuid::new_v4().to_string(),
            session: self.session.id.clone(),
            client_name: if matches!(
                request.name.as_ref(),
                "request_budget"
                    | "export_character"
                    | "export_item"
                    | "export_move"
                    | "share_media"
                    | "export_library_backup"
            ) {
                context.client_info().map(|client| {
                    client
                        .name
                        .chars()
                        .filter(|c| !c.is_control())
                        .take(80)
                        .collect()
                })
            } else {
                None
            },
            name: request.name.into_owned(),
            arguments: serde_json::Value::Object(request.arguments.unwrap_or_default()),
        };
        tokio::select! {
            biased;
            _ = context.ct.cancelled() => Ok(CallToolResult::error(vec![ContentBlock::text(
                "The call was canceled. Check Activity for its outcome before retrying.",
            )]).into()),
            result = self.session.call(call) => Ok(result
                .and_then(decode_result)
                .unwrap_or_else(tool_error).into()),
        }
    }
}

fn decode_result(value: serde_json::Value) -> Result<CallToolResult, BridgeError> {
    let mut result: CallToolResult =
        serde_json::from_value(value).map_err(|_| BridgeError::InvalidMessage)?;
    result.result_type = Some(ResultType::COMPLETE);
    Ok(result)
}

fn tool_error(error: BridgeError) -> CallToolResult {
    crate::log_error(&error);
    CallToolResult::error(vec![ContentBlock::text(error.to_string())])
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
                let server = tokio::spawn(serve(read, write));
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
                assert_eq!(client.peer_info().unwrap().protocol_version, version);
                let list = client.list_tools(None).await.unwrap();
                let (_close, closed) = watch::channel(());
                assert_eq!(list.tools, PixelDoll::new(closed).unwrap().tools);
                assert_eq!(
                    list.result_type.is_some(),
                    version == ProtocolVersion::LATEST
                );
                assert_eq!(
                    list.ttl_ms,
                    (version == ProtocolVersion::LATEST).then_some(60_000)
                );
                client.cancel().await.unwrap();
                server.await.unwrap().unwrap();
            })
            .await
            .unwrap();
        }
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
        let value = json!({"content":[image]});
        let result = serde_json::to_value(decode_result(value).unwrap()).unwrap();
        assert_eq!(result["content"][0], image);
        assert_eq!(result["resultType"], "complete");
        assert!(matches!(
            decode_result(json!({"content": 0})),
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
    let server = PixelDoll::new(closed)?;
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
