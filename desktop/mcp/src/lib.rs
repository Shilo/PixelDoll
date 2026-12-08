mod broker;
mod ipc;
mod server;
mod state;
mod stdio;

use std::{io, path::PathBuf};

pub use broker::{Broker, Call, Profile};
pub use server::serve_stdio;
pub use state::{is_enabled, set_enabled, state_directory};

/// Hold a shared lease from companion startup through stdio and transport shutdown.
/// The NSIS installer uses a matching exclusive open before replacing the native pair.
#[cfg(windows)]
pub fn install_lease(exclusive: bool) -> io::Result<std::fs::File> {
    use std::os::windows::fs::OpenOptionsExt;

    let lock = std::env::current_exe()?.with_file_name(".pixeldoll-update.lock");
    std::fs::File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(if exclusive { 0 } else { 3 }) // FILE_SHARE_READ | FILE_SHARE_WRITE
        .open(lock)
}

#[cfg(target_os = "macos")]
pub fn install_lease(exclusive: bool) -> io::Result<std::fs::File> {
    ipc::platform::install_lease(exclusive)
}

/// Versions of the desktop webview's dispatcher commands and payloads. Frozen at 2 (the tool array) through 3 (the
/// registration object): new behavior goes through renderer features, so a shell never stops working because the site
/// changed. The range stays only as an emergency brake.
pub const RENDERER_ABI: u32 = 3;
pub const RENDERER_ABI_MIN: u32 = 2;

/// What this shell can do beyond the frozen ABI, as the page reads it from `desktop_build`. A tool whose policy
/// `requires` a feature missing here is refused, so a restriction a newer site adds fails closed on this shell.
pub const RENDERER_FEATURES: &[&str] = &[
    "reload-fence",
    "spending-policy",
    "hosted-ai-settings",
    "native-locale",
    "agent-export-folder",
    "agent-export-replay",
    "agent-import-folder",
    "agent-backup-folder",
    "agent-export-media",
    "agent-backup-archive",
    "oauth-deep-link",
    "agent-elicitation",
    "agent-key-page",
    "native-project-folder",
    "agent-answer-routes",
    "live-tool-catalog",
    "tool-policy-2",
    // A tool policy may name the features it needs; this shell refuses a tool that needs one it lacks.
    "tool-requires",
    // tools/list sends the site's own definitions, so a field this shell does not know still reaches AI apps.
    "site-tool-fields",
];

#[derive(Debug, Clone, thiserror::Error, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BridgeError {
    #[error("Turn on AI access in PixelDoll → Settings → AI apps.")]
    Disabled,
    #[error("The PixelDoll connection could not authenticate its local peer.")]
    Unauthorized,
    #[error("The PixelDoll bridge version is incompatible. Reopen or reinstall PixelDoll.")]
    Incompatible,
    #[error(
        "The installed PixelDoll application could not be launched. Check the desktop installation."
    )]
    Launch,
    #[error(
        "PixelDoll did not become ready in time. Open the desktop app and try again. If PixelDoll asks for an update, install it first."
    )]
    StartupTimeout,
    #[error(
        "PixelDoll disconnected during the call. Check its outcome with get_activity before retrying."
    )]
    Disconnected,
    #[error(
        "PixelDoll is reloading. Try again shortly. For paid work, check get_activity before retrying."
    )]
    Reloading,
    #[error(
        "PixelDoll did not answer in time. Check its outcome with get_activity before retrying."
    )]
    CallTimeout,
    #[error("PixelDoll is handling too many calls. Try again shortly.")]
    Busy,
    #[error("The request or response exceeded the PixelDoll bridge size limit.")]
    TooLarge,
    #[error("The PixelDoll bridge received an invalid request or response.")]
    InvalidMessage,
    #[error("The PixelDoll call is no longer pending.")]
    UnknownCall,
    #[error("PixelDoll could not access its private connection settings.")]
    State,
    #[error(
        "PixelDoll could not finish the call. Check its outcome with get_activity before retrying."
    )]
    Failed,
    #[error("PixelDoll could not open its private connection.")]
    Transport,
    #[error("The PixelDoll MCP protocol could not start.")]
    Protocol,
}

impl BridgeError {
    /// The agent error code Studio's tool errors use, so an agent reads one `{ error, code }` shape from both.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Disabled => "needs_user",
            Self::Incompatible => "unsupported",
            Self::StartupTimeout => "not_ready",
            Self::Reloading | Self::Busy => "busy",
            Self::TooLarge => "invalid",
            Self::Unauthorized
            | Self::Launch
            | Self::Disconnected
            | Self::CallTimeout
            | Self::InvalidMessage
            | Self::UnknownCall
            | Self::State
            | Self::Failed
            | Self::Transport
            | Self::Protocol => "failed",
        }
    }
}

pub fn log_error(error: &BridgeError) {
    state::log_error(error);
}

fn sibling(name: &str) -> io::Result<PathBuf> {
    let mut path = std::env::current_exe()?.canonicalize()?;
    path.set_file_name(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    Ok(path)
}
