//! The folders the system names after PixelDoll's app ID, and their one-time move from the ID of version 1.0.0.

use std::{
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use tauri::{AppHandle, Manager};

/// The app ID of desktop version 1.0.0, the only release under it.
const FORMER_IDENTIFIER: &str = "app.pixeldoll.desktop";

/// Every folder named after the app ID: the library, settings and the webview profile. On Linux settings live apart, in
/// ~/.config/<identifier>.
pub fn all(app: &AppHandle) -> Vec<PathBuf> {
    let paths = app.path();
    let mut directories: Vec<PathBuf> = [
        paths.app_data_dir(),
        paths.app_local_data_dir(),
        paths.app_config_dir(),
        paths.app_cache_dir(),
    ]
    .into_iter()
    .flatten()
    .collect();
    // WebKit keeps a Mac app's website data under ~/Library/WebKit/<identifier> and its cookies under
    // ~/Library/HTTPStorages/<identifier>.
    #[cfg(target_os = "macos")]
    if let Ok(home) = paths.home_dir() {
        for folder in ["Library/WebKit", "Library/HTTPStorages"] {
            directories.push(home.join(folder).join(&app.config().identifier));
        }
    }
    directories.sort();
    directories.dedup();
    directories
}

/// Renames the folders version 1.0.0 left under its app ID, so an update keeps the library. Call it before anything
/// creates the new folders. It never merges, replaces or deletes: a folder that already exists under the current ID
/// wins, and the former one stays. An error means the library is still under the former ID, so PixelDoll must not start
/// with an empty one; the next launch tries again.
pub fn adopt_former(library: &Path, folders: &[PathBuf], wait: Duration) -> io::Result<()> {
    if former(library)?.is_some_and(|former| in_use(&former)) {
        return Err(io::ErrorKind::WouldBlock.into());
    }
    // The library goes last: while it is still under the former ID, its lock shows whether version 1.0.0 runs.
    let others = folders.iter().map(PathBuf::as_path);
    for folder in others.filter(|folder| *folder != library).chain([library]) {
        if let Some(former) = former(folder)? {
            rename_when_free(&former, folder, wait)?;
        }
    }
    Ok(())
}

/// The folder's former location, when only that one exists.
fn former(folder: &Path) -> io::Result<Option<PathBuf>> {
    let former = folder.with_file_name(FORMER_IDENTIFIER);
    Ok((!folder.try_exists()? && former.try_exists()?).then_some(former))
}

/// Whether a running PixelDoll holds the library's lock (see own_profile). macOS and Linux would rename it regardless.
fn in_use(library: &Path) -> bool {
    File::options()
        .write(true)
        .open(library.join("profile.lock"))
        .is_ok_and(|lock| matches!(lock.try_lock(), Err(fs::TryLockError::WouldBlock)))
}

/// Windows refuses to rename a folder with an open file in it, and WebView2's processes close theirs a moment after the
/// updater closed PixelDoll.
fn rename_when_free(from: &Path, to: &Path, wait: Duration) -> io::Result<()> {
    const ERROR_ACCESS_DENIED: i32 = 5;
    const ERROR_SHARING_VIOLATION: i32 = 32;
    let deadline = Instant::now() + wait;
    loop {
        match fs::rename(from, to) {
            Err(error)
                if cfg!(windows)
                    && matches!(
                        error.raw_os_error(),
                        Some(ERROR_ACCESS_DENIED | ERROR_SHARING_VIOLATION)
                    ) =>
            {
                if Instant::now() >= deadline {
                    return Err(io::ErrorKind::WouldBlock.into());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            result => return result,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CURRENT: &str = "dev.shilogic.pixeldoll";

    /// A library folder and a second folder, as `local` and `webkit` in a temporary home.
    fn home() -> (tempfile::TempDir, PathBuf, Vec<PathBuf>) {
        let home = tempfile::tempdir().unwrap();
        let folders = ["local", "webkit"].map(|name| home.path().join(name).join(CURRENT));
        (home, folders[0].clone(), folders.to_vec())
    }

    fn write(folder: &Path, text: &str) {
        fs::create_dir_all(folder).unwrap();
        fs::write(folder.join("library"), text).unwrap();
    }

    fn read(folder: &Path) -> Option<String> {
        fs::read_to_string(folder.join("library")).ok()
    }

    #[test]
    fn an_update_keeps_the_library_and_never_replaces_a_newer_one() {
        let (_home, library, folders) = home();
        let former = |folder: &Path| folder.with_file_name(FORMER_IDENTIFIER);

        // A new install has nothing to move and creates nothing.
        adopt_former(&library, &folders, Duration::ZERO).unwrap();
        assert!(!library.exists());

        for folder in &folders {
            write(&former(folder), "from 1.0.0");
        }
        adopt_former(&library, &folders, Duration::ZERO).unwrap();
        for folder in &folders {
            assert_eq!(read(folder).as_deref(), Some("from 1.0.0"));
            assert!(!former(folder).exists());
        }

        // Version 1.0.0 ran again later: both libraries stay as they are.
        write(&former(&library), "started over");
        adopt_former(&library, &folders, Duration::ZERO).unwrap();
        assert_eq!(read(&library).as_deref(), Some("from 1.0.0"));
        assert_eq!(read(&former(&library)).as_deref(), Some("started over"));
    }

    #[test]
    fn a_library_in_use_stays_until_a_later_launch() {
        let (_home, library, folders) = home();
        let former = library.with_file_name(FORMER_IDENTIFIER);
        write(&former, "from 1.0.0");
        write(&folders[1].with_file_name(FORMER_IDENTIFIER), "from 1.0.0");
        let lock = File::create(former.join("profile.lock")).unwrap();
        lock.try_lock().unwrap();
        let error = adopt_former(&library, &folders, Duration::ZERO).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::WouldBlock);
        assert!(folders.iter().all(|folder| !folder.exists()));
        drop(lock);
        adopt_former(&library, &folders, Duration::ZERO).unwrap();
        assert_eq!(read(&library).as_deref(), Some("from 1.0.0"));
    }

    #[cfg(windows)]
    #[test]
    fn waits_for_a_closing_webview_to_let_go_of_the_profile() {
        let (_home, library, folders) = home();
        let former = library.with_file_name(FORMER_IDENTIFIER);
        write(&former, "from 1.0.0");
        let open = File::open(former.join("library")).unwrap();
        let error = adopt_former(&library, &folders, Duration::ZERO).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::WouldBlock);
        let closing = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            drop(open);
        });
        adopt_former(&library, &folders, Duration::from_secs(10)).unwrap();
        closing.join().unwrap();
        assert_eq!(read(&library).as_deref(), Some("from 1.0.0"));
    }
}
