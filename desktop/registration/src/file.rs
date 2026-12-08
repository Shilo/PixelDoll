use fs2::FileExt;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path};

const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
pub(crate) type FileError = &'static str;

pub(crate) fn validate_absolute(path: &Path) -> Result<(), FileError> {
    if !path.is_absolute()
        || path
            .components()
            .any(|component| component == Component::ParentDir)
    {
        return Err("unsafe_path");
    }
    Ok(())
}

pub(crate) fn safe_path(path: &Path) -> Result<(), FileError> {
    validate_absolute(path)?;
    let mut ancestor = std::path::PathBuf::new();
    for component in path.components() {
        ancestor.push(component);
        if matches!(component, Component::Prefix(_)) {
            continue;
        }
        match fs::symlink_metadata(&ancestor) {
            Ok(metadata) if is_redirect(&metadata) => return Err("unsafe_path"),
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => break,
            Err(_) => return Err("read_failed"),
        }
    }
    Ok(())
}

#[cfg(windows)]
fn is_redirect(metadata: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
    metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
fn is_redirect(metadata: &fs::Metadata) -> bool {
    metadata.file_type().is_symlink()
}

pub(crate) fn read_bytes(path: &Path) -> Result<Option<Vec<u8>>, FileError> {
    Ok(read_snapshot(path, OpenOptions::new().read(true))?.map(|(_, bytes)| bytes))
}

fn read_snapshot(path: &Path, options: &OpenOptions) -> Result<Option<(File, Vec<u8>)>, FileError> {
    safe_path(path)?;
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() && !is_redirect(&metadata) => metadata,
        Ok(_) => return Err("unsafe_path"),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("read_failed"),
    };
    if metadata.len() > MAX_FILE_BYTES {
        return Err("file_too_large");
    }
    #[cfg(windows)]
    let mut options = options.clone();
    #[cfg(windows)]
    win::open_reparse_point(&mut options);
    let file = options.open(path).map_err(|_| "read_failed")?;
    let opened = file.metadata().map_err(|_| "read_failed")?;
    if !opened.is_file() || is_redirect(&opened) {
        return Err("unsafe_path");
    }
    let mut bytes = Vec::new();
    (&file)
        .take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "read_failed")?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err("file_too_large");
    }
    safe_path(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let latest = fs::symlink_metadata(path).map_err(|_| "config_changed")?;
        if [metadata, latest]
            .iter()
            .any(|metadata| metadata.dev() != opened.dev() || metadata.ino() != opened.ino())
        {
            return Err("config_changed");
        }
    }
    Ok(Some((file, bytes)))
}

pub(crate) fn read_config(path: &Path) -> Result<Option<String>, FileError> {
    read_bytes(path)?
        .map(|bytes| String::from_utf8(bytes).map_err(|_| "malformed_config"))
        .transpose()
}

pub(crate) fn lock(state: &Path) -> Result<File, FileError> {
    safe_path(state)?;
    let parent = state.parent().ok_or("unsafe_path")?;
    fs::create_dir_all(parent).map_err(|_| "state_unavailable")?;
    ensure_private_directory(state).map_err(|_| "state_unavailable")?;
    let path = state.join("write.lock");
    safe_path(&path)?;
    if path.exists() && !path.is_file() {
        return Err("unsafe_path");
    }
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)
        .map_err(|_| "state_unavailable")?;
    FileExt::try_lock_exclusive(&lock).map_err(|_| "registration_busy")?;
    Ok(lock)
}

fn ensure_private_directory(path: &Path) -> io::Result<()> {
    match create_private_directory(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => check_private_directory(path),
        Err(error) => Err(error),
    }
}

#[cfg(unix)]
fn create_private_directory(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new().mode(0o700).create(path)
}

#[cfg(unix)]
fn check_private_directory(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let metadata = fs::symlink_metadata(path)?;
    if metadata.is_dir() && !is_redirect(&metadata) && metadata.permissions().mode() & 0o077 == 0 {
        Ok(())
    } else {
        Err(io::ErrorKind::PermissionDenied.into())
    }
}

#[cfg(windows)]
fn create_private_directory(path: &Path) -> io::Result<()> {
    win::private_directory(path)
}

#[cfg(windows)]
fn check_private_directory(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_dir() || is_redirect(&metadata) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    win::protect(path, true)
}

pub(crate) fn atomic(
    path: &Path,
    expected: Option<&[u8]>,
    replacement: &[u8],
    private: bool,
) -> Result<(), FileError> {
    atomic_impl(path, expected, replacement, private, || {})
}

fn atomic_impl(
    path: &Path,
    expected: Option<&[u8]>,
    replacement: &[u8],
    private: bool,
    before_recheck: impl FnOnce(),
) -> Result<(), FileError> {
    if replacement.len() as u64 > MAX_FILE_BYTES {
        return Err("file_too_large");
    }
    safe_path(path)?;
    let parent = path.parent().ok_or("unsafe_path")?;
    fs::create_dir_all(parent).map_err(|_| "write_failed")?;
    safe_path(parent)?;
    #[cfg(windows)]
    let _parents = win::hold_directories(parent).map_err(|_| "unsafe_path")?;
    let mut temp = tempfile::Builder::new()
        .prefix(".pixeldoll-")
        .tempfile_in(parent)
        .map_err(|_| "write_failed")?;
    #[cfg(windows)]
    win::protect(temp.path(), false).map_err(|_| "write_failed")?;
    temp.write_all(replacement).map_err(|_| "write_failed")?;
    #[cfg(unix)]
    if !private && expected.is_some() {
        let permissions = fs::metadata(path)
            .map_err(|_| "config_changed")?
            .permissions();
        temp.as_file()
            .set_permissions(permissions)
            .map_err(|_| "write_failed")?;
    }
    // Windows ReplaceFileW retains the existing config's DACL.
    let _ = private;
    temp.as_file().sync_all().map_err(|_| "write_failed")?;
    let staged = temp.into_temp_path();
    before_recheck();
    if let Some(expected) = expected {
        replace_existing(&staged, path, expected, replacement)?;
    } else {
        if read_bytes(path)?.is_some() {
            return Err("config_changed");
        }
        safe_path(&staged)?;
        staged.persist_noclobber(path).map_err(|error| {
            if error.error.kind() == io::ErrorKind::AlreadyExists {
                "config_changed"
            } else {
                "write_failed"
            }
        })?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn replace_existing(
    staged: &Path,
    destination: &Path,
    expected: &[u8],
    _replacement: &[u8],
) -> Result<(), FileError> {
    safe_path(staged)?;
    if read_bytes(destination)?.as_deref() != Some(expected) {
        return Err("config_changed");
    }
    fs::rename(staged, destination).map_err(|_| "write_failed")
}

#[cfg(windows)]
fn replace_existing(
    staged: &Path,
    destination: &Path,
    expected: &[u8],
    replacement: &[u8],
) -> Result<(), FileError> {
    replace_with_recovery(staged, destination, expected, replacement, win::replace)
}

#[cfg(windows)]
fn recovery_backup(
    destination: &Path,
) -> Result<(tempfile::TempDir, File, std::path::PathBuf), FileError> {
    let recovery = tempfile::Builder::new()
        .prefix(".pixeldoll-recovery-")
        .tempdir_in(destination.parent().ok_or("unsafe_path")?)
        .map_err(|_| "write_failed")?;
    let recovery_guard = win::hold_directory(recovery.path()).map_err(|_| "unsafe_path")?;
    win::protect(recovery.path(), true).map_err(|_| "write_failed")?;
    let backup = recovery
        .path()
        .join(destination.file_name().ok_or("unsafe_path")?);
    Ok((recovery, recovery_guard, backup))
}

#[cfg(windows)]
fn guard_expected(destination: &Path, expected: &[u8]) -> Result<File, FileError> {
    // Deny ordinary in-place writes through the entire replace call. Delete
    // sharing is required by ReplaceFileW, so the name may still be swapped.
    let mut options = OpenOptions::new();
    win::read_for_replace(&mut options);
    let Some((guard, current)) = read_snapshot(destination, &options).map_err(|code| {
        if code == "read_failed" {
            "config_changed"
        } else {
            code
        }
    })?
    else {
        return Err("config_changed");
    };
    if current != expected {
        return Err("config_changed");
    }
    Ok(guard)
}

#[cfg(windows)]
fn replace_with_recovery(
    staged: &Path,
    destination: &Path,
    expected: &[u8],
    replacement: &[u8],
    mut replace: impl FnMut(&Path, &Path, &Path) -> io::Result<()>,
) -> Result<(), FileError> {
    let (recovery, recovery_guard, backup) = recovery_backup(destination)?;
    safe_path(staged)?;
    let guard = guard_expected(destination, expected)?;
    let result = replace(staged, destination, &backup);
    drop(guard);
    let result =
        finish_windows_replace(result, destination, &backup, expected, replacement, replace);
    drop(recovery_guard);
    if result == Err("interrupted_update") {
        // A conflict may have left the only copy of an external edit here.
        // Remove the directory only if the recovery consumed its contents.
        let _ = fs::remove_dir(recovery.keep());
    }
    result
}

#[cfg(windows)]
fn finish_windows_replace(
    result: io::Result<()>,
    destination: &Path,
    backup: &Path,
    expected: &[u8],
    replacement: &[u8],
    replace: impl FnOnce(&Path, &Path, &Path) -> io::Result<()>,
) -> Result<(), FileError> {
    match (result, read_bytes(backup)) {
        (Ok(()), Ok(Some(bytes))) if bytes == expected => Ok(()),
        (Ok(()), Ok(Some(_))) => {
            restore_replaced(backup, destination, replacement, replace);
            Err("interrupted_update")
        }
        (Err(_), Ok(None)) if matches!(read_bytes(destination), Ok(Some(bytes)) if bytes == expected) => {
            Err("write_failed")
        }
        (Err(_), Ok(Some(_))) => {
            // Windows can have moved the displaced file to the recovery path
            // already. A no-clobber move restores its bytes and file metadata
            // only if the destination is still vacant.
            safe_path(destination).map_err(|_| "interrupted_update")?;
            win::restore(backup, destination).map_err(|_| "interrupted_update")?;
            Err("write_failed")
        }
        // An unexpected result may have left recoverable bytes on disk.
        _ => Err("interrupted_update"),
    }
}

#[cfg(windows)]
fn restore_replaced(
    backup: &Path,
    destination: &Path,
    replacement: &[u8],
    replace: impl FnOnce(&Path, &Path, &Path) -> io::Result<()>,
) {
    let Ok((recovery, recovery_guard, displaced)) = recovery_backup(destination) else {
        return;
    };
    let Ok(guard) = guard_expected(destination, replacement) else {
        return;
    };
    // The name can still be swapped after the read. Capture whatever this
    // call actually displaces and keep any version other than our staged edit.
    let result = replace(backup, destination, &displaced);
    drop(guard);
    if result.is_ok() {
        if let Ok(stale) = guard_expected(&displaced, replacement) {
            // Keep the write-denying guard until the verified copy is unlinked.
            let _ = fs::remove_file(&displaced);
            drop(stale);
        }
    }
    drop(recovery_guard);
    let _ = fs::remove_dir(recovery.keep());
}

#[cfg(windows)]
mod win {
    use std::fs::{File, OpenOptions};
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::fs::OpenOptionsExt;
    use std::path::{Component, Path, PathBuf};
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW;
    use windows_sys::Win32::Security::{
        SetFileSecurityW, DACL_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION,
        PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        CreateDirectoryW, MoveFileExW, ReplaceFileW, FILE_FLAG_BACKUP_SEMANTICS,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_READ,
        FILE_SHARE_WRITE,
    };

    pub(super) fn open_reparse_point(options: &mut OpenOptions) {
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }

    pub(super) fn read_for_replace(options: &mut OpenOptions) {
        options
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE);
    }

    pub(super) fn hold_directory(path: &Path) -> io::Result<File> {
        let file = OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)?;
        let metadata = file.metadata()?;
        if !metadata.is_dir() || super::is_redirect(&metadata) {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(file)
    }

    pub(super) fn hold_directories(path: &Path) -> io::Result<Vec<File>> {
        let mut ancestor = PathBuf::new();
        let mut guards = Vec::new();
        for component in path.components() {
            ancestor.push(component);
            if !matches!(component, Component::Prefix(_)) {
                guards.push(hold_directory(&ancestor)?);
            }
        }
        Ok(guards)
    }

    fn wide(path: &Path) -> Vec<u16> {
        // Use backslashes for paths built from slash-delimited relative names.
        let path: std::path::PathBuf = path.components().collect();
        path.as_os_str().encode_wide().chain(Some(0)).collect()
    }

    struct Descriptor(PSECURITY_DESCRIPTOR);

    impl Descriptor {
        fn new(directory: bool) -> io::Result<Self> {
            // OW restricts access to the object's owner, while inheritance
            // applies the same restriction to children of the state directory.
            let sddl = if directory {
                "D:P(A;OICI;FA;;;OW)(A;OICI;FA;;;SY)"
            } else {
                "D:P(A;;FA;;;OW)(A;;FA;;;SY)"
            };
            let sddl: Vec<_> = sddl.encode_utf16().chain(Some(0)).collect();
            let mut descriptor = null_mut();
            if unsafe {
                ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    sddl.as_ptr(),
                    1,
                    &mut descriptor,
                    null_mut(),
                )
            } == 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(Self(descriptor))
        }
    }

    impl Drop for Descriptor {
        fn drop(&mut self) {
            unsafe { LocalFree(self.0) };
        }
    }

    pub(super) fn private_directory(path: &Path) -> io::Result<()> {
        let descriptor = Descriptor::new(true)?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: 0,
        };
        success(unsafe { CreateDirectoryW(wide(path).as_ptr(), &attributes) })
    }

    pub(super) fn protect(path: &Path, directory: bool) -> io::Result<()> {
        let descriptor = Descriptor::new(directory)?;
        success(unsafe {
            SetFileSecurityW(
                wide(path).as_ptr(),
                DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                descriptor.0,
            )
        })
    }

    pub(super) fn replace(staged: &Path, destination: &Path, backup: &Path) -> io::Result<()> {
        success(unsafe {
            ReplaceFileW(
                wide(destination).as_ptr(),
                wide(staged).as_ptr(),
                wide(backup).as_ptr(),
                0,
                null_mut(),
                null_mut(),
            )
        })
    }

    pub(super) fn restore(backup: &Path, destination: &Path) -> io::Result<()> {
        success(unsafe { MoveFileExW(wide(backup).as_ptr(), wide(destination).as_ptr(), 0) })
    }

    #[cfg(test)]
    pub(super) fn read_dacl(path: &Path) -> io::Result<String> {
        use windows_sys::Win32::Security::Authorization::ConvertSecurityDescriptorToStringSecurityDescriptorW;
        use windows_sys::Win32::Security::GetFileSecurityW;
        let name = wide(path);
        let mut size = 0;
        unsafe {
            GetFileSecurityW(
                name.as_ptr(),
                DACL_SECURITY_INFORMATION,
                null_mut(),
                0,
                &mut size,
            )
        };
        if size == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut buffer = vec![0u32; (size as usize).div_ceil(4)];
        let descriptor = buffer.as_mut_ptr().cast();
        success(unsafe {
            GetFileSecurityW(
                name.as_ptr(),
                DACL_SECURITY_INFORMATION,
                descriptor,
                size,
                &mut size,
            )
        })?;
        let mut output = null_mut();
        let mut length = 0;
        success(unsafe {
            ConvertSecurityDescriptorToStringSecurityDescriptorW(
                descriptor,
                1,
                DACL_SECURITY_INFORMATION,
                &mut output,
                &mut length,
            )
        })?;
        let text = String::from_utf16_lossy(unsafe {
            std::slice::from_raw_parts(output, length as usize)
        });
        unsafe { LocalFree(output.cast()) };
        Ok(text.trim_end_matches('\0').to_owned())
    }

    fn success(ok: i32) -> io::Result<()> {
        if ok == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_edit_survives_the_recheck() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap().join("config.json");
        fs::write(&path, b"old").unwrap();
        assert_eq!(
            atomic_impl(&path, Some(b"old"), b"new", false, || {
                fs::write(&path, b"external").unwrap();
            }),
            Err("config_changed")
        );
        assert_eq!(fs::read(&path).unwrap(), b"external");
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
    }

    #[test]
    fn concurrent_creation_is_not_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap().join("config.json");
        assert_eq!(
            atomic_impl(&path, None, b"new", false, || {
                fs::write(&path, b"external").unwrap();
            }),
            Err("config_changed")
        );
        assert_eq!(fs::read(&path).unwrap(), b"external");
    }

    #[cfg(windows)]
    #[test]
    fn partial_replace_restores_the_latest_file_without_clobbering_a_new_path() {
        for recreate in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("config.json");
            let staged = dir.path().join("staged");
            fs::write(&path, b"reviewed").unwrap();
            fs::write(&staged, b"new").unwrap();
            let mut retained = None;
            let outcome =
                replace_with_recovery(&staged, &path, b"reviewed", b"new", |_, dest, backup| {
                    // Model a rename in the final name race, then the partial
                    // failure state documented by ReplaceFileW.
                    fs::rename(dest, dest.with_extension("earlier")).unwrap();
                    fs::write(dest, b"latest\r\n").unwrap();
                    fs::rename(dest, backup).unwrap();
                    if recreate {
                        fs::write(dest, b"newer").unwrap();
                    }
                    retained = Some(backup.to_owned());
                    Err(io::Error::from_raw_os_error(1177))
                });
            let retained = retained.unwrap();
            if recreate {
                assert_eq!(outcome, Err("interrupted_update"));
                assert_eq!(fs::read(&path).unwrap(), b"newer");
                assert_eq!(fs::read(&retained).unwrap(), b"latest\r\n");
                let acl = win::read_dacl(retained.parent().unwrap()).unwrap();
                assert!(acl.starts_with("D:P"));
                assert_eq!(acl.matches('(').count(), 2);
            } else {
                assert_eq!(outcome, Err("write_failed"));
                assert_eq!(fs::read(&path).unwrap(), b"latest\r\n");
                assert!(!retained.parent().unwrap().exists());
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn late_name_swap_restores_displaced_bytes_and_preserves_subsequent_writes() {
        for write in [None, Some("before recheck"), Some("after recheck")] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("config.json");
            let staged = dir.path().join("staged");
            fs::write(&path, b"reviewed").unwrap();
            fs::write(&staged, b"new").unwrap();
            let mut backups = Vec::new();
            let outcome = replace_with_recovery(
                &staged,
                &path,
                b"reviewed",
                b"new",
                |staged, dest, backup| {
                    assert!(fs::write(dest, b"in-place changes are blocked").is_err());
                    backups.push(backup.to_owned());
                    if backups.len() == 1 {
                        fs::rename(dest, dest.with_extension("earlier")).unwrap();
                        fs::write(dest, b"external\r\n").unwrap();
                        win::replace(staged, dest, backup)?;
                        if write == Some("before recheck") {
                            fs::write(dest, b"newer").unwrap();
                        }
                        return Ok(());
                    }

                    assert_eq!(backups.len(), 2);
                    assert_ne!(backups[0].parent(), backup.parent());
                    if write == Some("after recheck") {
                        fs::rename(dest, dest.with_extension("superseded")).unwrap();
                        fs::write(dest, b"newer").unwrap();
                    }
                    win::replace(staged, dest, backup)
                },
            );
            assert_eq!(outcome, Err("interrupted_update"));
            if write == Some("before recheck") {
                assert_eq!(backups.len(), 1);
                assert_eq!(fs::read(&path).unwrap(), b"newer");
                assert_eq!(fs::read(&backups[0]).unwrap(), b"external\r\n");
            } else {
                assert_eq!(backups.len(), 2);
                assert_eq!(fs::read(&path).unwrap(), b"external\r\n");
                assert!(!backups[0].parent().unwrap().exists());
                if write == Some("after recheck") {
                    assert_eq!(fs::read(&backups[1]).unwrap(), b"newer");
                    let acl = win::read_dacl(backups[1].parent().unwrap()).unwrap();
                    assert!(acl.starts_with("D:P"));
                    assert_eq!(acl.matches('(').count(), 2);
                } else {
                    assert!(!backups[1].parent().unwrap().exists());
                }
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn private_state_and_backup_dacls_allow_only_owner_and_system() {
        let dir = tempfile::tempdir().unwrap();
        let state = dir.path().join("state");
        let _lock = lock(&state).unwrap();
        let backup = state.join("original");
        atomic(&backup, None, b"example bytes", true).unwrap();
        for path in [&state, &backup] {
            let acl = win::read_dacl(path).unwrap();
            assert!(acl.starts_with("D:P"), "{acl}");
            assert_eq!(acl.matches('(').count(), 2, "{acl}");
            assert!(acl.contains(";;;OW)") && acl.contains(";;;SY)"), "{acl}");
        }
    }
}
