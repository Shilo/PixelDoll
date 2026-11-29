use std::{
    fs, io,
    path::{Path, PathBuf},
};

use crate::{BridgeError, ipc::platform};

const ENABLED: &str = "enabled-v1";

pub fn state_directory() -> Result<PathBuf, BridgeError> {
    #[cfg(feature = "test-isolation")]
    return Ok(test_root()?.join("mcp"));
    #[cfg(not(feature = "test-isolation"))]
    {
        let base = dirs::data_local_dir()
            .filter(|path| path.is_absolute())
            .ok_or(BridgeError::State)?;
        Ok(base.join("PixelDoll MCP"))
    }
}

#[cfg(feature = "test-isolation")]
fn test_root() -> Result<PathBuf, BridgeError> {
    let path = std::env::var_os("PIXELDOLL_DESKTOP_TEST_ROOT")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .ok_or(BridgeError::State)?;
    let path = path.canonicalize().map_err(|_| BridgeError::State)?;
    if !path.is_dir() {
        return Err(BridgeError::State);
    }
    Ok(path)
}

pub(crate) fn namespace() -> Result<String, BridgeError> {
    #[cfg(feature = "test-isolation")]
    {
        use std::hash::{DefaultHasher, Hash, Hasher};

        let mut hash = DefaultHasher::new();
        test_root()?.hash(&mut hash);
        Ok(format!("pixeldoll-mcp-v1-test-{:016x}", hash.finish()))
    }
    #[cfg(not(feature = "test-isolation"))]
    Ok("pixeldoll-mcp-v1-production".into())
}

fn create_new(path: &Path) -> io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

pub fn is_enabled() -> Result<bool, BridgeError> {
    is_enabled_at(&state_directory()?)
}

fn is_enabled_at(directory: &Path) -> Result<bool, BridgeError> {
    if !platform::private_directory_exists(directory).map_err(|_| BridgeError::State)? {
        return Ok(false);
    }
    match fs::symlink_metadata(directory.join(ENABLED)) {
        Ok(metadata) if platform::plain_file(&metadata) && metadata.len() == 0 => Ok(true),
        Ok(_) => Err(BridgeError::State),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(BridgeError::State),
    }
}

pub fn set_enabled(enabled: bool) -> Result<(), BridgeError> {
    set_enabled_at(&state_directory()?, enabled)
}

fn set_enabled_at(directory: &Path, enabled: bool) -> Result<(), BridgeError> {
    if !enabled {
        if !platform::private_directory_exists(directory).map_err(|_| BridgeError::State)? {
            return Ok(());
        }
        return match fs::remove_file(directory.join(ENABLED)) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(BridgeError::State),
        };
    }

    let base = directory.parent().ok_or(BridgeError::State)?;
    fs::create_dir_all(base).map_err(|_| BridgeError::State)?;
    platform::create_private_directory(directory).map_err(|_| BridgeError::State)?;
    match create_new(&directory.join(ENABLED)) {
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists && is_enabled_at(directory)? => {
            Ok(())
        }
        Err(_) => Err(BridgeError::State),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn consent_is_explicit_revocable_and_fails_closed_on_invalid_marker() {
        let directory =
            std::env::temp_dir().join(format!("pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4()));
        assert!(!is_enabled_at(&directory).unwrap());
        set_enabled_at(&directory, false).unwrap();
        assert!(!directory.exists());
        set_enabled_at(&directory, true).unwrap();
        set_enabled_at(&directory, true).unwrap();
        assert!(is_enabled_at(&directory).unwrap());
        fs::write(directory.join(ENABLED), b"unexpected").unwrap();
        assert!(matches!(is_enabled_at(&directory), Err(BridgeError::State)));
        set_enabled_at(&directory, false).unwrap();
        assert!(!is_enabled_at(&directory).unwrap());
        fs::remove_dir(&directory).unwrap();
    }
}

pub(crate) fn log_error(error: &BridgeError) {
    use std::io::Write;

    // Keep one bounded diagnostic and use only bridge-owned, static error text.
    let write = || -> io::Result<()> {
        let directory = state_directory().map_err(io::Error::other)?;
        if !platform::private_directory_exists(&directory)? {
            return Ok(());
        }
        let temporary = directory.join(format!("log-{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| {
            let mut file = create_new(&temporary)?;
            writeln!(file, "{error}")?;
            drop(file);
            fs::rename(&temporary, directory.join("last-error.log"))
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result
    };
    if write().is_err() {
        eprintln!("PixelDoll MCP: could not write its local diagnostic.");
    }
}
