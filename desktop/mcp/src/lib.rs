mod broker;
mod ipc;
mod server;
mod state;
mod stdio;

use std::{io, path::PathBuf};

pub use broker::{Broker, Call, Profile};
pub use server::serve_stdio;
pub use state::{forget_site, is_enabled, set_enabled, state_directory};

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

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub fn install_lease(exclusive: bool) -> io::Result<std::fs::File> {
    ipc::platform::install_lease(exclusive)
}

/// The version of the desktop webview's dispatcher commands and payloads. Frozen: new behavior goes through renderer
/// features, so a shell never stops working because the site changed. The number stays only as an emergency brake.
pub const RENDERER_ABI: u32 = 1;

/// What this shell can do beyond renderer ABI 1, as the page reads it from `desktop_build`. A shell adds a name here for
/// each new native ability, and the site offers what depends on it only to shells that list it. A tool whose policy
/// `requires` a feature missing here is refused, so a restriction a newer site adds fails closed on this shell.
/// - `native-save-as`: `desktop_save_artifact` saves a ZIP, PNG or GIF through the OS save dialog, for webviews
///   without the File System Access API (macOS and Linux).
/// - `native-project-folder`: project folders link through the shell's own grants (`desktop_choose_project_folder`
///   and the `desktop_project_folder_*` commands) where the webview has no folder picker.
#[cfg(not(test))]
pub const RENDERER_FEATURES: &[&str] = &["native-save-as", "native-project-folder"];
/// The unit tests need one feature this shell has.
#[cfg(test)]
pub const RENDERER_FEATURES: &[&str] = &["a-feature-of-this-shell"];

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
    #[error(
        "PixelDoll was updated while it was running. Quit PixelDoll, open it again, then restart this AI app's PixelDoll connection."
    )]
    Replaced,
    #[error("The PixelDoll MCP protocol could not start.")]
    Protocol,
}

impl BridgeError {
    /// The agent error code Studio's tool errors use, so an agent reads one `{ error, code }` shape from both.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Disabled | Self::Replaced => "needs_user",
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
    let current = std::env::current_exe()?;
    if replaced(&current) {
        return Err(io::Error::other(REPLACED));
    }
    let mut path = current.canonicalize()?;
    path.set_file_name(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    Ok(path)
}

/// The message of an io::Error raised because a package manager replaced a running executable.
const REPLACED: &str = "replaced while running";

/// Linux names an executable that was deleted or replaced on disk after it started "<path> (deleted)". An upgrade of
/// the Debian package does that to every running PixelDoll process: the old processes keep running, but their paths no
/// longer match the installed files, so they cannot authenticate each other.
fn replaced(path: &std::path::Path) -> bool {
    cfg!(target_os = "linux") && path.to_string_lossy().ends_with(" (deleted)")
}

fn is_replaced(error: &io::Error) -> bool {
    error
        .get_ref()
        .is_some_and(|inner| inner.to_string() == REPLACED)
}

/// The bridge error for a failed launch: a replaced executable is reported as such, so the owner knows to restart.
fn launch_error(error: io::Error) -> BridgeError {
    if is_replaced(&error) {
        BridgeError::Replaced
    } else {
        BridgeError::Launch
    }
}
