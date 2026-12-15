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

pub(crate) fn set_enabled_at(directory: &Path, enabled: bool) -> Result<(), BridgeError> {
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
    #[test]
    fn uninstall_forgets_the_site_and_keeps_what_is_not_its_own() {
        let directory =
            std::env::temp_dir().join(format!("pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4()));
        // Nothing to forget before AI access ever created the directory.
        forget_site_at(&directory).unwrap();
        assert!(!directory.exists());

        set_enabled_at(&directory, true).unwrap();
        store_instructions(&directory, Some("Start with pixeldoll_overview.")).unwrap();
        store_server(&directory, Some("{}")).unwrap();
        fs::write(directory.join(LAST_ERROR), b"error").unwrap();
        fs::create_dir(directory.join("registration")).unwrap();
        set_enabled_at(&directory, false).unwrap();
        forget_site_at(&directory).unwrap();
        // The AI app setup's recovery copies stay, so the directory does.
        assert_eq!(
            fs::read_dir(&directory)
                .unwrap()
                .map(|entry| entry.unwrap().file_name())
                .collect::<Vec<_>>(),
            ["registration"]
        );

        fs::remove_dir(directory.join("registration")).unwrap();
        forget_site_at(&directory).unwrap();
        assert!(!directory.exists());
    }

    #[test]
    fn registered_instructions_are_kept_and_invalid_ones_fall_back() {
        let directory =
            std::env::temp_dir().join(format!("pixeldoll-mcp-unit-{}", uuid::Uuid::new_v4()));
        // Nothing is stored before AI access creates the private directory.
        store_instructions(&directory, Some("Start with pixeldoll_overview.")).unwrap();
        assert!(!directory.exists());
        set_enabled_at(&directory, true).unwrap();
        assert_eq!(stored_instructions(&directory), None);
        store_instructions(&directory, Some("  Start with pixeldoll_overview.\n")).unwrap();
        assert_eq!(
            stored_instructions(&directory).as_deref(),
            Some("Start with pixeldoll_overview.")
        );
        for invalid in [
            "x".repeat(INSTRUCTIONS_LIMIT + 1),
            " \n ".into(),
            "Start\u{7}here".into(),
        ] {
            store_instructions(&directory, Some("Kept")).unwrap();
            store_instructions(&directory, Some(&invalid)).unwrap();
            assert_eq!(stored_instructions(&directory), None, "{invalid:?}");
        }
        store_instructions(&directory, Some("Kept")).unwrap();
        store_instructions(&directory, None).unwrap();
        assert_eq!(stored_instructions(&directory), None);
        // A copy edited on disk past the limit is ignored too.
        fs::write(
            directory.join(INSTRUCTIONS),
            "x".repeat(INSTRUCTIONS_LIMIT + 1),
        )
        .unwrap();
        assert_eq!(stored_instructions(&directory), None);

        // The server's registered part is kept the same way.
        assert_eq!(stored_server(&directory), None);
        store_server(&directory, Some(r#"{"methods":["prompts/list"]}"#)).unwrap();
        assert_eq!(
            stored_server(&directory),
            Some(serde_json::json!({"methods": ["prompts/list"]}))
        );
        store_server(&directory, Some(&"x".repeat(SERVER_LIMIT + 1))).unwrap();
        assert_eq!(stored_server(&directory), None);
        store_server(&directory, Some("{}")).unwrap();
        store_server(&directory, None).unwrap();
        assert_eq!(stored_server(&directory), None);
        fs::write(directory.join(SERVER), "not json").unwrap();
        assert_eq!(stored_server(&directory), None);
        fs::remove_dir_all(&directory).unwrap();
    }
}

const INSTRUCTIONS: &str = "instructions.md";
/// The most server instructions a renderer may register: a safety bound. How long the text should be for AI apps is
/// the site's to decide and test.
pub(crate) const INSTRUCTIONS_LIMIT: usize = 16 * 1024;

/// Instructions an AI app may receive: plain text within the limit, with only line breaks and tabs as control characters.
pub(crate) fn valid_instructions(text: &str) -> bool {
    text.len() <= INSTRUCTIONS_LIMIT
        && !text.trim().is_empty()
        && !text
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
}

/// Keeps one small file beside the consent marker, or removes it when there is nothing to keep. A directory that does
/// not exist yet (AI access never turned on) stores nothing.
fn store(directory: &Path, name: &str, contents: Option<&[u8]>) -> io::Result<()> {
    if !platform::private_directory_exists(directory)? {
        return Ok(());
    }
    let path = directory.join(name);
    let Some(contents) = contents else {
        return match fs::remove_file(&path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        };
    };
    let temporary = directory.join(format!("{name}-{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        use std::io::Write;
        let mut file = create_new(&temporary)?;
        file.write_all(contents)?;
        drop(file);
        fs::rename(&temporary, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

/// A file `store` kept, if it is still a plain file within `limit`.
fn stored(directory: &Path, name: &str, limit: usize) -> Option<String> {
    let path = directory.join(name);
    let metadata = fs::symlink_metadata(&path).ok()?;
    if !platform::plain_file(&metadata) || metadata.len() > limit as u64 {
        return None;
    }
    fs::read_to_string(path).ok()
}

/// Keeps the instructions Studio registered for the companion's next `initialize`. Text that is absent or invalid
/// removes the copy, so the companion falls back to its compiled instructions.
pub(crate) fn store_instructions(directory: &Path, text: Option<&str>) -> io::Result<()> {
    let text = text.filter(|text| valid_instructions(text));
    store(
        directory,
        INSTRUCTIONS,
        text.map(|text| text.trim().as_bytes()),
    )
}

/// The instructions Studio last registered, if a valid copy is stored. Reads one small local file, so `initialize`
/// never waits for Studio.
pub(crate) fn stored_instructions(directory: &Path) -> Option<String> {
    let text = stored(directory, INSTRUCTIONS, INSTRUCTIONS_LIMIT)?;
    valid_instructions(&text).then(|| text.trim().to_owned())
}

const SERVER: &str = "server.json";
/// The most a renderer may register about the server besides its tools and instructions (its capabilities and the
/// protocol methods Studio answers): a safety bound.
pub(crate) const SERVER_LIMIT: usize = 16 * 1024;

/// Keeps what Studio registered about the server for the companion's next start, as the JSON text the broker checked.
/// Absent or too long removes the copy, so the companion offers tools only.
pub(crate) fn store_server(directory: &Path, text: Option<&str>) -> io::Result<()> {
    let text = text.filter(|text| text.len() <= SERVER_LIMIT);
    store(directory, SERVER, text.map(str::as_bytes))
}

/// What Studio last registered about the server, if a readable copy is stored. One small local file, like the
/// instructions.
pub(crate) fn stored_server(directory: &Path) -> Option<serde_json::Value> {
    serde_json::from_str(&stored(directory, SERVER, SERVER_LIMIT)?).ok()
}

const LAST_ERROR: &str = "last-error.log";

/// Removes what this binary keeps beside the consent marker: the site's instructions and server description and the
/// last error. The directory goes too when nothing else is in it. For uninstall, after AI access is turned off: what
/// the owner's AI app setup left for recovery is not this binary's to delete.
pub fn forget_site() -> Result<(), BridgeError> {
    forget_site_at(&state_directory()?)
}

fn forget_site_at(directory: &Path) -> Result<(), BridgeError> {
    if !platform::private_directory_exists(directory).map_err(|_| BridgeError::State)? {
        return Ok(());
    }
    for name in [INSTRUCTIONS, SERVER, LAST_ERROR] {
        match fs::remove_file(directory.join(name)) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => {
                return Err(BridgeError::State);
            }
            _ => {}
        }
    }
    // Fails when anything is left, which is the point.
    let _ = fs::remove_dir(directory);
    Ok(())
}

pub(crate) fn log_error(error: &BridgeError) {
    use std::io::Write;

    // Unit tests never write the owner's diagnostic in the real state directory. cfg!(test) covers only this crate's
    // unit tests: an integration test or another crate's tests must build with `test-isolation` instead.
    if cfg!(test) {
        return;
    }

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
            fs::rename(&temporary, directory.join(LAST_ERROR))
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
