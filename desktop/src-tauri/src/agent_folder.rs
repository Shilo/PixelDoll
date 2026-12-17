use cap_fs_ext::MetadataExt;
use cap_std::{ambient_authority, fs::Dir};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::AppHandle;
use tauri::Manager;
use uuid::Uuid;

#[derive(Serialize, Deserialize)]
pub(crate) struct Grant {
    pub id: Uuid,
    path: PathBuf,
    device: u64,
    inode: u64,
}

impl Grant {
    pub fn choose(path: &Path) -> io::Result<Self> {
        let path = path.canonicalize()?;
        let dir = Dir::open_ambient_dir(&path, ambient_authority())?;
        let info = dir.dir_metadata()?;
        Ok(Self {
            id: Uuid::new_v4(),
            path,
            device: info.dev(),
            inode: info.ino(),
        })
    }

    pub fn reopen(&self) -> io::Result<Dir> {
        let dir = Dir::open_ambient_dir(&self.path, ambient_authority())?;
        let info = dir.dir_metadata()?;
        if (info.dev(), info.ino()) != (self.device, self.inode) {
            return Err(io::Error::other("The approved directory changed"));
        }
        Ok(dir)
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Whether both grants name the same folder, even when it was reached through another path.
    pub fn same_folder(&self, other: &Self) -> bool {
        (self.device, self.inode) == (other.device, other.inode)
    }

    pub fn status(&self) -> FolderStatus {
        FolderStatus {
            id: self.id.to_string(),
            name: self.path.file_name().map_or_else(
                || self.path.display().to_string(),
                |name| name.to_string_lossy().into_owned(),
            ),
            ready: self.reopen().is_ok(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderStatus {
    id: String,
    name: String,
    ready: bool,
}

/// Why a folder path the user typed in their AI app cannot be granted.
pub(crate) const PATH_INVALID: &str = "folder_path_invalid";
pub(crate) const PATH_NOT_FOUND: &str = "folder_path_not_found";
pub(crate) const PATH_NETWORK: &str = "folder_path_network";
pub(crate) const PATH_NOT_ALLOWED: &str = "folder_path_not_allowed";

/// A folder path the user typed in their AI app's form, resolved like a folder picked in the OS dialog. It must be an
/// existing local folder, given in full, and never a drive root, the home folder itself, a system folder or one of
/// PixelDoll's own data folders. Symlinks and junctions are resolved before every check, and the grant stores the
/// resolved folder.
pub(crate) fn typed_folder(
    typed: &str,
    home: Option<&Path>,
    own: &[PathBuf],
) -> Result<PathBuf, &'static str> {
    let typed = typed.trim();
    if typed.is_empty() || typed.len() > 1024 || typed.chars().any(char::is_control) {
        return Err(PATH_INVALID);
    }
    #[cfg(windows)]
    if typed.starts_with(r"\\") || typed.starts_with("//") {
        return Err(PATH_NETWORK);
    }
    let path = Path::new(typed);
    if !path.is_absolute() {
        return Err(PATH_INVALID);
    }
    let resolved = path.canonicalize().map_err(|_| PATH_NOT_FOUND)?;
    if !resolved.is_dir() {
        return Err(PATH_NOT_FOUND);
    }
    #[cfg(windows)]
    if resolved.to_string_lossy().starts_with(r"\\?\UNC\") {
        return Err(PATH_NETWORK);
    }
    let mut system: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    for name in [
        "WINDIR",
        "SystemRoot",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "ProgramData",
    ] {
        if let Some(value) = std::env::var_os(name) {
            system.push(PathBuf::from(value));
        }
    }
    #[cfg(unix)]
    system.extend(
        [
            "/System",
            "/Library",
            "/Applications",
            "/usr",
            "/etc",
            "/bin",
            "/sbin",
            "/var",
            "/private",
            "/dev",
            "/proc",
            "/sys",
            "/boot",
            "/opt",
            "/lib",
        ]
        .map(PathBuf::from),
    );
    let inside = |roots: &[PathBuf]| {
        roots
            .iter()
            .filter_map(|root| root.canonicalize().ok())
            .any(|root| resolved.starts_with(root))
    };
    if resolved.parent().is_none()
        || home
            .and_then(|home| home.canonicalize().ok())
            .is_some_and(|home| home == resolved)
        || inside(&system)
        || inside(own)
    {
        return Err(PATH_NOT_ALLOWED);
    }
    Ok(resolved)
}

/// The folder the user typed, checked off the async runtime because it touches the file system.
pub(crate) async fn resolve_typed(app: &AppHandle, typed: String) -> Result<PathBuf, &'static str> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().ok();
        typed_folder(&typed, home.as_deref(), &own_folders(&app))
    })
    .await
    .map_err(|_| PATH_INVALID)?
}

/// PixelDoll's own data folders, which an AI app can never be granted.
pub(crate) fn own_folders(app: &AppHandle) -> Vec<PathBuf> {
    let mut folders = Vec::new();
    #[cfg(not(feature = "test-isolation"))]
    {
        let paths = app.path();
        folders.extend(
            [
                paths.app_local_data_dir(),
                paths.app_data_dir(),
                paths.app_config_dir(),
                paths.app_cache_dir(),
            ]
            .into_iter()
            .flatten(),
        );
    }
    #[cfg(feature = "test-isolation")]
    {
        let _ = app;
        folders.extend(crate::commands::test_root());
    }
    folders.extend(pixeldoll_mcp::state_directory());
    folders
}

pub(crate) fn record_path(app: &AppHandle, name: &str) -> Result<PathBuf, ()> {
    #[cfg(feature = "test-isolation")]
    let root = {
        let _ = app;
        crate::commands::test_root().map_err(|_| ())?
    };
    #[cfg(not(feature = "test-isolation"))]
    let root = app.path().app_local_data_dir().map_err(|_| ())?;
    Ok(root.join(name))
}

pub(crate) fn read_grant(path: &Path) -> io::Result<Option<Grant>> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(io::Error::other),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

pub(crate) fn store_record(path: &Path, value: &impl Serialize) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("Missing record directory"))?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut file, value)?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

pub(crate) fn zip_name(name: &str) -> bool {
    safe_name(name, ".zip")
}

/// A plain file name directly in an approved folder, ending in `extension` (lowercase), never a device or a path.
pub(crate) fn safe_name(name: &str, extension: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let stem = lower.split('.').next().unwrap_or_default().trim_end();
    name.len() <= 255
        && !stem.is_empty()
        && lower.ends_with(extension)
        && !windows_device(name)
        && !name.chars().any(|c| {
            c.is_control()
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
                || r#"\/:*?"<>|"#.contains(c)
        })
}

/// Whether Windows reads `name` as a device (CON, NUL, COM1 and the like), whatever follows its first dot.
pub(crate) fn windows_device(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let stem = lower.split('.').next().unwrap_or_default().trim_end();
    matches!(stem, "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
        || ["com", "lpt"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|n| {
                matches!(
                    n,
                    "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_typed_folders_must_be_full_local_folders_outside_protected_places() {
        // macOS keeps temporary folders under /private/var, itself a protected place.
        let temp = if cfg!(target_os = "macos") {
            tempfile::tempdir_in(std::env::var_os("HOME").unwrap())
        } else {
            tempfile::tempdir()
        }
        .unwrap();
        let home = temp.path().join("home");
        let own = home.join("PixelDoll");
        let chosen = home.join("Exports");
        for folder in [&own, &chosen] {
            fs::create_dir_all(folder).unwrap();
        }
        let typed =
            |path: &Path| typed_folder(&path.to_string_lossy(), Some(&home), &[own.clone()]);
        assert_eq!(typed(&chosen), Ok(chosen.canonicalize().unwrap()));
        assert_eq!(
            typed_folder(&format!("  {}  ", chosen.display()), Some(&home), &[]),
            Ok(chosen.canonicalize().unwrap())
        );
        assert_eq!(typed(&home), Err(PATH_NOT_ALLOWED));
        assert_eq!(typed(&own), Err(PATH_NOT_ALLOWED));
        assert_eq!(
            typed(&chosen.join("..").join("PixelDoll")),
            Err(PATH_NOT_ALLOWED)
        );
        let root = chosen.ancestors().last().unwrap().to_path_buf();
        assert!(root.has_root());
        assert_eq!(typed(&root), Err(PATH_NOT_ALLOWED));
        assert_eq!(typed(&home.join("missing")), Err(PATH_NOT_FOUND));
        let file = chosen.join("notes.txt");
        fs::write(&file, "x").unwrap();
        assert_eq!(typed(&file), Err(PATH_NOT_FOUND));
        assert_eq!(typed(Path::new("Exports")), Err(PATH_INVALID));
        assert_eq!(typed_folder("", None, &[]), Err(PATH_INVALID));
        assert_eq!(typed_folder("C:\\a\nb", None, &[]), Err(PATH_INVALID));
        #[cfg(windows)]
        {
            assert_eq!(
                typed_folder(r"\\server\share\exports", None, &[]),
                Err(PATH_NETWORK)
            );
            let windows = std::env::var("WINDIR").unwrap();
            assert_eq!(
                typed_folder(&format!("{windows}\\System32"), None, &[]),
                Err(PATH_NOT_ALLOWED)
            );
        }
        #[cfg(unix)]
        assert_eq!(typed_folder("/usr/bin", None, &[]), Err(PATH_NOT_ALLOWED));
    }
}
