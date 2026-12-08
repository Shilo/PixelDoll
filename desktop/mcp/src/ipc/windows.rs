use std::{
    ffi::{OsStr, OsString, c_void},
    fs::{self, Metadata},
    io,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::MetadataExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr::null_mut,
    sync::atomic::{AtomicU32, Ordering},
};

use tokio::{
    net::windows::named_pipe::{ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions},
    process::{Child, Command},
};
use windows_sys::Win32::{
    Foundation::{
        ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS, ERROR_FILE_NOT_FOUND, ERROR_PIPE_BUSY, HANDLE,
        LocalFree,
    },
    Security::{
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
            SDDL_REVISION_1,
        },
        GetTokenInformation, SECURITY_ATTRIBUTES, TOKEN_GROUPS, TOKEN_QUERY, TOKEN_USER,
        TokenLogonSid, TokenUser,
    },
    Storage::FileSystem::{
        CreateDirectoryW, FILE_ATTRIBUTE_REPARSE_POINT, SECURITY_IDENTIFICATION,
    },
    System::{
        Pipes::{GetNamedPipeClientProcessId, GetNamedPipeServerProcessId},
        Threading::{
            CREATE_BREAKAWAY_FROM_JOB, DETACHED_PROCESS, GetCurrentProcess, OpenProcess,
            OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
        },
    },
    UI::WindowsAndMessaging::AllowSetForegroundWindow,
};

use crate::{BridgeError, sibling};

pub type Client = NamedPipeClient;
pub type Peer = NamedPipeServer;

pub struct Listener {
    server: NamedPipeServer,
    name: String,
    logon_sid: String,
    companion: PathBuf,
}

impl Listener {
    pub fn bind() -> io::Result<Self> {
        // SAFETY: GetCurrentProcess returns a valid process pseudo-handle.
        let logon_sid = token_sid(unsafe { GetCurrentProcess() }, SidKind::Logon)?;
        let name = pipe_name(&logon_sid).map_err(io::Error::other)?;
        Self::bind_named(name, logon_sid, sibling("pixeldoll-mcp")?)
    }

    fn bind_named(name: String, logon_sid: String, companion: PathBuf) -> io::Result<Self> {
        let server = create_server(&name, &logon_sid, true)?;
        Ok(Self {
            server,
            name,
            logon_sid,
            companion,
        })
    }

    pub async fn accept(&mut self) -> io::Result<Option<Peer>> {
        self.server.connect().await?;
        let next = create_server(&self.name, &self.logon_sid, false)?;
        let stream = std::mem::replace(&mut self.server, next);
        let mut pid = 0;
        // SAFETY: the pipe is open and the output points to an initialized u32.
        let ok = unsafe { GetNamedPipeClientProcessId(stream.as_raw_handle(), &mut pid) };
        if ok == 0 || authenticate(pid, &self.companion, &self.logon_sid).is_err() {
            return Ok(None);
        }
        Ok(Some(stream))
    }
}

fn pipe_name(logon_sid: &str) -> Result<String, BridgeError> {
    Ok(format!(
        r"\\.\pipe\{}-{logon_sid}",
        crate::state::namespace()?
    ))
}

fn create_server(name: &str, logon_sid: &str, first: bool) -> io::Result<Peer> {
    let acl = SecurityDescriptor::new(&format!("D:P(A;;GA;;;{logon_sid})"))?;
    let mut attributes = acl.attributes();
    // SAFETY: the descriptor stays alive and Tokio uses these attributes only during creation.
    unsafe {
        ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .max_instances(crate::broker::MAX_PEERS + 1)
            .create_with_security_attributes_raw(
                name,
                (&mut attributes as *mut SECURITY_ATTRIBUTES).cast(),
            )
    }
}

pub async fn connect(gui: &Path) -> Result<Option<Client>, BridgeError> {
    // SAFETY: GetCurrentProcess returns a valid process pseudo-handle.
    let sid = token_sid(unsafe { GetCurrentProcess() }, SidKind::Logon)
        .map_err(|_| BridgeError::Unauthorized)?;
    connect_named(&pipe_name(&sid)?, &sid, gui)
}

fn connect_named(name: &str, sid: &str, gui: &Path) -> Result<Option<Client>, BridgeError> {
    // Forget the last PixelDoll process until this connection authenticates one, so a grant never reaches a PID that
    // exited and may have been reused.
    GUI_PROCESS.store(0, Ordering::Relaxed);
    let stream = match ClientOptions::new()
        .security_qos_flags(SECURITY_IDENTIFICATION)
        .open(name)
    {
        Ok(stream) => stream,
        Err(error) => {
            return match error.raw_os_error().map(|code| code as u32) {
                Some(ERROR_FILE_NOT_FOUND) => Ok(None),
                Some(ERROR_PIPE_BUSY) => Err(BridgeError::Busy),
                Some(ERROR_ACCESS_DENIED) => Err(BridgeError::Unauthorized),
                _ => Err(BridgeError::Transport),
            };
        }
    };
    let mut pid = 0;
    // SAFETY: the pipe is open and the output points to an initialized u32.
    if unsafe { GetNamedPipeServerProcessId(stream.as_raw_handle(), &mut pid) } == 0 {
        return Err(BridgeError::Unauthorized);
    }
    authenticate(pid, gui, sid).map_err(|_| BridgeError::Unauthorized)?;
    GUI_PROCESS.store(pid, Ordering::Relaxed);
    Ok(Some(stream))
}

/// The authenticated PixelDoll process this companion last reached.
static GUI_PROCESS: AtomicU32 = AtomicU32::new(0);

/// Lets PixelDoll bring a window it opens for this AI app, such as the folder dialog, to the front. Windows grants
/// that only when this companion may itself set the foreground, typically because the AI app in front started it;
/// otherwise the call fails and the window opens behind, as before.
pub fn allow_foreground() {
    let pid = GUI_PROCESS.load(Ordering::Relaxed);
    if pid != 0 {
        // SAFETY: AllowSetForegroundWindow takes a process ID and has no memory preconditions.
        unsafe { AllowSetForegroundWindow(pid) };
    }
}

fn authenticate(pid: u32, expected: &Path, logon_sid: &str) -> io::Result<()> {
    // SAFETY: OpenProcess returns an owned handle on success, with the requested limited access.
    let peer = owned(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) })?;
    if token_sid(peer.as_raw_handle(), SidKind::Logon)? != logon_sid {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let mut path = vec![0; 32768];
    let mut len = path.len() as u32;
    // SAFETY: the handle is open and the path buffer and length belong to this call.
    if unsafe { QueryFullProcessImageNameW(peer.as_raw_handle(), 0, path.as_mut_ptr(), &mut len) }
        == 0
    {
        return Err(io::Error::last_os_error());
    }
    let path = PathBuf::from(OsString::from_wide(&path[..len as usize])).canonicalize()?;
    if path != expected.canonicalize()? {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(())
}

enum SidKind {
    Logon,
    User,
}

fn token_sid(process: HANDLE, kind: SidKind) -> io::Result<String> {
    let mut token = null_mut();
    // SAFETY: process is open for queries and token is writable.
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let token = owned(token)?;
    let class = match kind {
        SidKind::Logon => TokenLogonSid,
        SidKind::User => TokenUser,
    };
    let mut len = 0;
    // SAFETY: the null buffer asks for the required size only.
    unsafe { GetTokenInformation(token.as_raw_handle(), class, null_mut(), 0, &mut len) };
    if len == 0 {
        return Err(io::Error::last_os_error());
    }
    let mut buffer = vec![0usize; (len as usize).div_ceil(size_of::<usize>())];
    let buffer_ptr = buffer.as_mut_ptr().cast::<c_void>();
    // SAFETY: the buffer is aligned for the queried structures and at least len bytes long.
    if unsafe { GetTokenInformation(token.as_raw_handle(), class, buffer_ptr, len, &mut len) } == 0
    {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: Windows initialized the structures corresponding to the information class.
    let sid = unsafe {
        match kind {
            SidKind::Logon => {
                let groups = &*buffer_ptr.cast::<TOKEN_GROUPS>();
                if groups.GroupCount != 1 {
                    return Err(io::ErrorKind::PermissionDenied.into());
                }
                groups.Groups[0].Sid
            }
            SidKind::User => (*buffer_ptr.cast::<TOKEN_USER>()).User.Sid,
        }
    };
    let mut string = null_mut();
    // SAFETY: sid belongs to the live token information buffer.
    if unsafe { ConvertSidToStringSidW(sid, &mut string) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: Windows allocated a NUL-terminated UTF-16 string to release with LocalFree.
    unsafe {
        let mut end = 0;
        while *string.add(end) != 0 {
            end += 1;
        }
        let result =
            String::from_utf16(std::slice::from_raw_parts(string, end)).map_err(io::Error::other);
        LocalFree(string.cast());
        result
    }
}

fn owned(handle: HANDLE) -> io::Result<OwnedHandle> {
    if handle.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: callers pass successful OpenProcess/OpenProcessToken handles and relinquish ownership.
    Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
}

struct SecurityDescriptor(*mut c_void);

impl SecurityDescriptor {
    fn new(sddl: &str) -> io::Result<Self> {
        let sddl = wide(OsStr::new(sddl));
        let mut ptr = null_mut();
        // SAFETY: the string is NUL-terminated and the descriptor out pointer is writable.
        let ok = unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut ptr,
                null_mut(),
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(ptr))
    }

    fn attributes(&self) -> SECURITY_ATTRIBUTES {
        SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: self.0,
            bInheritHandle: 0,
        }
    }
}

impl Drop for SecurityDescriptor {
    fn drop(&mut self) {
        // SAFETY: Windows allocated this descriptor for LocalFree in new.
        unsafe { LocalFree(self.0) };
    }
}

fn wide(value: &OsStr) -> Vec<u16> {
    value.encode_wide().chain(std::iter::once(0)).collect()
}

pub fn private_directory_exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(metadata)
            if metadata.is_dir()
                && metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0 =>
        {
            Ok(true)
        }
        Ok(_) => Err(io::ErrorKind::PermissionDenied.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

pub fn create_private_directory(path: &Path) -> io::Result<()> {
    // SAFETY: GetCurrentProcess returns a valid process pseudo-handle.
    let user = token_sid(unsafe { GetCurrentProcess() }, SidKind::User)?;
    let descriptor = SecurityDescriptor::new(&format!("D:P(A;OICI;GA;;;{user})"))?;
    let attributes = descriptor.attributes();
    let name = wide(path.as_os_str());
    // SAFETY: name is NUL-terminated and the attributes outlive the call.
    if unsafe { CreateDirectoryW(name.as_ptr(), &attributes) } != 0 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    if error.raw_os_error() == Some(ERROR_ALREADY_EXISTS as i32) && private_directory_exists(path)?
    {
        return Ok(());
    }
    Err(error)
}

pub fn plain_file(metadata: &Metadata) -> bool {
    metadata.is_file() && metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
}

pub fn spawn_detached(command: &mut Command) -> io::Result<Child> {
    let result = command
        .creation_flags(DETACHED_PROCESS | CREATE_BREAKAWAY_FROM_JOB)
        .spawn();
    if result
        .as_ref()
        .is_err_and(|error| error.raw_os_error() == Some(ERROR_ACCESS_DENIED as i32))
    {
        return command.creation_flags(DETACHED_PROCESS).spawn();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::time::timeout;

    #[tokio::test]
    async fn private_pipe_authenticates_peers_and_accepts_multiple_clients() {
        timeout(std::time::Duration::from_secs(5), async {
            // SAFETY: the pseudo-handle remains valid for this call.
            let sid = token_sid(unsafe { GetCurrentProcess() }, SidKind::Logon).unwrap();
            let name = format!(r"\\.\pipe\pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4());
            let image = std::env::current_exe().unwrap();
            let mut listener =
                Listener::bind_named(name.clone(), sid.clone(), image.clone()).unwrap();
            assert!(Listener::bind_named(name.clone(), sid.clone(), image.clone()).is_err());

            let first = connect_named(&name, &sid, &image).unwrap().unwrap();
            let mut first_peer = listener.accept().await.unwrap().unwrap();
            let mut second = connect_named(&name, &sid, &image).unwrap().unwrap();
            let mut second_peer = listener.accept().await.unwrap().unwrap();
            drop(first);
            assert!(first_peer.read_u8().await.is_err());
            second_peer.write_u8(42).await.unwrap();
            assert_eq!(second.read_u8().await.unwrap(), 42);

            let wrong_image = image.with_file_name("wrong-peer.exe");
            let wrong_client_name = format!("{name}-wrong-client");
            let mut other =
                Listener::bind_named(wrong_client_name.clone(), sid.clone(), wrong_image.clone())
                    .unwrap();
            let _client = connect_named(&wrong_client_name, &sid, &image)
                .unwrap()
                .unwrap();
            assert!(other.accept().await.unwrap().is_none());
            assert!(matches!(
                connect_named(&name, &sid, &wrong_image),
                Err(BridgeError::Unauthorized)
            ));
        })
        .await
        .unwrap();
    }
}
