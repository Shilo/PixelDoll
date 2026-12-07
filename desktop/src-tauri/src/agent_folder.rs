use cap_fs_ext::MetadataExt;
use cap_std::{ambient_authority, fs::Dir};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::AppHandle;
#[cfg(not(feature = "test-isolation"))]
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
    let device = matches!(stem, "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
        || ["com", "lpt"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|n| {
                matches!(
                    n,
                    "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        });
    name.len() <= 255
        && !stem.is_empty()
        && lower.ends_with(extension)
        && !device
        && !name.chars().any(|c| {
            c.is_control()
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
                || r#"\/:*?"<>|"#.contains(c)
        })
}
