use std::{
    fs::{self, DirBuilder, File, Metadata, OpenOptions},
    io,
    os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};

use tokio::{
    net::{UnixListener, UnixStream},
    process::{Child, Command},
};

use crate::{BridgeError, sibling};

pub type Client = UnixStream;
pub type Peer = UnixStream;

pub struct Listener {
    listener: UnixListener,
    path: PathBuf,
    companion: PathBuf,
    _lock: File,
}

impl Listener {
    pub fn bind() -> io::Result<Self> {
        let directory = runtime_directory().map_err(io::Error::other)?;
        create_private_directory(&directory)?;
        let companion = sibling("pixeldoll-mcp")?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(directory.join("bridge.lock"))?;
        if !plain_file(&lock.metadata()?) {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        lock.try_lock()?;
        let path = directory.join("bridge.sock");
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.file_type().is_socket() => fs::remove_file(&path)?,
            Ok(_) => return Err(io::ErrorKind::PermissionDenied.into()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => return Err(error),
        }
        let listener = UnixListener::bind(&path)?;
        let listener = Self {
            listener,
            path,
            companion,
            _lock: lock,
        };
        fs::set_permissions(&listener.path, fs::Permissions::from_mode(0o600))?;
        Ok(listener)
    }

    pub async fn accept(&mut self) -> io::Result<Option<Peer>> {
        let (stream, _) = self.listener.accept().await?;
        Ok(authenticate(&stream, &self.companion)
            .is_ok()
            .then_some(stream))
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        if fs::remove_file(&self.path).is_err() {
            crate::log_error(&BridgeError::Transport);
        }
    }
}

/// Windows alone restricts which process may take the foreground.
pub fn allow_foreground(_stream: &Client) {}

pub async fn connect(gui: &Path) -> Result<Option<Client>, BridgeError> {
    let directory = runtime_directory()?;
    if !private_directory_exists(&directory).map_err(|_| BridgeError::Unauthorized)? {
        return Ok(None);
    }
    match UnixStream::connect(directory.join("bridge.sock")).await {
        Ok(stream) => {
            authenticate(&stream, gui).map_err(|error| {
                if crate::is_replaced(&error) {
                    BridgeError::Replaced
                } else {
                    BridgeError::Unauthorized
                }
            })?;
            Ok(Some(stream))
        }
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
            ) =>
        {
            Ok(None)
        }
        Err(_) => Err(BridgeError::Transport),
    }
}

fn user_id() -> u32 {
    // SAFETY: geteuid takes no arguments and has no memory side effects.
    unsafe { libc::geteuid() }
}

fn runtime_directory() -> Result<PathBuf, BridgeError> {
    // A fixed short path fits sockaddr_un on both Linux and macOS.
    Ok(PathBuf::from(format!(
        "/tmp/{}-{}",
        crate::state::namespace()?,
        user_id()
    )))
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) fn install_lease(exclusive: bool) -> io::Result<File> {
    let directory = runtime_directory().map_err(io::Error::other)?;
    create_private_directory(&directory)?;
    // The lease must outlive replacement of the entire application bundle.
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(directory.join("install.lock"))?;
    if !plain_file(&lock.metadata()?) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    if exclusive {
        lock.try_lock()?;
    } else {
        lock.try_lock_shared()?;
    }
    Ok(lock)
}

pub fn private_directory_exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(metadata)
            if metadata.is_dir()
                && metadata.uid() == user_id()
                && metadata.mode() & 0o777 == 0o700 =>
        {
            Ok(true)
        }
        Ok(_) => Err(io::ErrorKind::PermissionDenied.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

pub fn create_private_directory(path: &Path) -> io::Result<()> {
    match DirBuilder::new().mode(0o700).create(path) {
        Ok(()) => (),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error),
    }
    private_directory_exists(path)?
        .then_some(())
        .ok_or_else(|| io::ErrorKind::NotFound.into())
}

pub fn plain_file(metadata: &Metadata) -> bool {
    metadata.is_file() && metadata.uid() == user_id() && metadata.mode() & 0o077 == 0
}

fn authenticate(stream: &UnixStream, expected: &Path) -> io::Result<()> {
    let credentials = stream.peer_cred()?;
    if credentials.uid() != user_id() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        let pid = credentials.pid().ok_or(io::ErrorKind::PermissionDenied)?;
        let image = process_image(pid)?;
        // The installed PixelDoll after an upgrade replaced its file. Never trust it; report it so the owner restarts it.
        if crate::replaced(&image)
            && image.to_string_lossy().strip_suffix(" (deleted)")
                == Some(&*expected.to_string_lossy())
        {
            return Err(io::Error::other(crate::REPLACED));
        }
        if image.canonicalize()? != expected.canonicalize()? {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let _ = expected;
    Ok(())
}

#[cfg(target_os = "linux")]
fn process_image(pid: libc::pid_t) -> io::Result<PathBuf> {
    fs::read_link(format!("/proc/{pid}/exe"))
}

#[cfg(target_os = "macos")]
fn process_image(pid: libc::pid_t) -> io::Result<PathBuf> {
    use std::{
        ffi::{CStr, OsStr},
        os::unix::ffi::OsStrExt,
    };

    let mut name = [0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: name points at the caller-owned output buffer of the supplied size.
    let read = unsafe { libc::proc_pidpath(pid, name.as_mut_ptr().cast(), name.len() as u32) };
    if read <= 0 {
        return Err(io::Error::last_os_error());
    }
    let path = CStr::from_bytes_until_nul(&name).map_err(io::Error::other)?;
    Ok(PathBuf::from(OsStr::from_bytes(path.to_bytes())))
}

pub fn spawn_detached(command: &mut Command) -> io::Result<Child> {
    // SAFETY: setsid is async-signal-safe and the callback touches no shared state.
    unsafe {
        command.pre_exec(|| {
            if libc::setsid() < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
    command.spawn()
}
