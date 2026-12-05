use cap_fs_ext::MetadataExt;
use cap_std::{
    ambient_authority,
    fs::{Dir, OpenOptions},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Seek, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{
    AppHandle, Manager, WebviewWindow, async_runtime,
    ipc::{InvokeBody, Request},
};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const MAX_PACKAGE: usize = 64 * 1024 * 1024;
const UNAVAILABLE: &str = "export_folder_unavailable";
const EXPIRED: &str = "export_folder_expired";
const UNSUPPORTED_FS: &str = "export_folder_no_safe_write";

#[derive(Default)]
pub struct ExportFolder(Mutex<u64>);

#[derive(Serialize, Deserialize)]
struct Grant {
    id: Uuid,
    path: PathBuf,
    device: u64,
    inode: u64,
}

impl Grant {
    fn choose(path: &Path) -> Result<Self, &'static str> {
        let path = path.canonicalize().map_err(|_| UNAVAILABLE)?;
        let dir = Dir::open_ambient_dir(&path, ambient_authority()).map_err(|_| UNAVAILABLE)?;
        let info = dir.dir_metadata().map_err(|_| UNAVAILABLE)?;
        Ok(Self {
            id: Uuid::new_v4(),
            path,
            device: info.dev(),
            inode: info.ino(),
        })
    }

    fn reopen(&self) -> Result<Dir, &'static str> {
        let dir = Dir::open_ambient_dir(&self.path, ambient_authority()).map_err(|_| EXPIRED)?;
        let info = dir.dir_metadata().map_err(|_| EXPIRED)?;
        if (info.dev(), info.ino()) != (self.device, self.inode) {
            return Err(EXPIRED);
        }
        Ok(dir)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderStatus {
    id: String,
    name: String,
    ready: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Delivery {
    filename: String,
    size_bytes: u64,
    sha256: String,
}

fn grant_path(app: &AppHandle) -> Result<PathBuf, &'static str> {
    #[cfg(feature = "test-isolation")]
    let root = {
        let _ = app;
        crate::commands::test_root().map_err(|_| UNAVAILABLE)?
    };
    #[cfg(not(feature = "test-isolation"))]
    let root = app.path().app_local_data_dir().map_err(|_| UNAVAILABLE)?;
    Ok(root.join("agent-export-folder.json"))
}

fn read_grant(path: &Path) -> Result<Option<Grant>, &'static str> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| UNAVAILABLE),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err(UNAVAILABLE),
    }
}

fn store_grant(path: &Path, grant: &Grant) -> Result<(), &'static str> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or(UNAVAILABLE)?)
        .map_err(|_| UNAVAILABLE)?;
    serde_json::to_writer(&mut file, grant).map_err(|_| UNAVAILABLE)?;
    file.as_file().sync_all().map_err(|_| UNAVAILABLE)?;
    file.persist(path).map_err(|_| UNAVAILABLE)?;
    Ok(())
}

#[cfg(feature = "test-isolation")]
pub fn initialize_fixture_grant(app: &AppHandle) -> Result<(), &'static str> {
    if std::env::var("PIXELDOLL_DESKTOP_TEST_EXPORT_FOLDER").as_deref() != Ok("1") {
        return Ok(());
    }
    let record = grant_path(app)?;
    let folder = record.parent().ok_or(UNAVAILABLE)?.join("fixture-exports");
    if !folder.exists() {
        fs::create_dir(&folder).map_err(|_| UNAVAILABLE)?;
        store_grant(&record, &Grant::choose(&folder)?)?;
    }
    Ok(())
}

async fn folder_work<T: Send + 'static>(
    window: &WebviewWindow,
    work: impl FnOnce(&AppHandle, &mut u64) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    if window.label() != crate::MAIN {
        return Err(UNAVAILABLE);
    }
    let app = window.app_handle().clone();
    async_runtime::spawn_blocking(move || {
        let state = app.state::<ExportFolder>();
        let mut revision = state.0.lock().map_err(|_| UNAVAILABLE)?;
        work(&app, &mut revision)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub async fn desktop_export_folder_status(
    window: WebviewWindow,
) -> Result<Option<FolderStatus>, &'static str> {
    let grant = folder_work(&window, |app, _| read_grant(&grant_path(app)?)).await?;
    async_runtime::spawn_blocking(move || {
        grant.map(|grant| FolderStatus {
            id: grant.id.to_string(),
            name: grant.path.file_name().map_or_else(
                || grant.path.display().to_string(),
                |name| name.to_string_lossy().into_owned(),
            ),
            ready: grant.reopen().is_ok(),
        })
    })
    .await
    .map_err(|_| UNAVAILABLE)
}

#[tauri::command]
pub async fn desktop_choose_export_folder(window: WebviewWindow) -> Result<(), &'static str> {
    let revision = folder_work(&window, |_, revision| Ok(*revision)).await?;
    let (send, receive) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .pick_folder(move |chosen| {
            let _ = send.send(chosen);
        });
    let Some(path) = receive.await.map_err(|_| UNAVAILABLE)? else {
        return Ok(());
    };
    let path = path.into_path().map_err(|_| UNAVAILABLE)?;
    folder_work(&window, move |app, current| {
        if *current != revision {
            return Err(EXPIRED);
        }
        let grant = Grant::choose(&path)?;
        check_publish_support(&grant.reopen()?)?;
        store_grant(&grant_path(app)?, &grant)?;
        *current = current.wrapping_add(1);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn desktop_remove_export_folder(window: WebviewWindow) -> Result<(), &'static str> {
    folder_work(&window, |app, revision| {
        match fs::remove_file(grant_path(app)?) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return Err(UNAVAILABLE),
        }
        *revision = revision.wrapping_add(1);
        Ok(())
    })
    .await
}

fn check_publish_support(dir: &Dir) -> Result<(), &'static str> {
    let source = format!(".pixeldoll-{}.tmp", Uuid::new_v4());
    let link = format!("{source}.link");
    dir.open_with(&source, OpenOptions::new().write(true).create_new(true))
        .map_err(|_| UNSUPPORTED_FS)?;
    let published = dir.hard_link(&source, dir, &link);
    let cleanup_link = published.is_ok().then(|| dir.remove_file(&link));
    let cleanup_source = dir.remove_file(&source);
    if cleanup_link.is_some_and(|result| result.is_err()) || cleanup_source.is_err() {
        return Err(UNAVAILABLE);
    }
    published.map_err(|_| UNSUPPORTED_FS)
}

fn zip_name(name: &str) -> bool {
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
        && lower.ends_with(".zip")
        && !device
        && !name.chars().any(|c| {
            c.is_control()
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
                || r#"\/:*?"<>|"#.contains(c)
        })
}

fn publish_new(dir: &Dir, staged: &str, filename: &str) -> Result<String, &'static str> {
    let extension = if filename.ends_with(".pixeldoll.zip") {
        ".pixeldoll.zip"
    } else {
        ".zip"
    };
    let stem = &filename[..filename.len() - extension.len()];
    for index in 1..=1000 {
        let name = if index == 1 {
            filename.to_owned()
        } else {
            let suffix = format!(" ({index}){extension}");
            let mut end = stem.len().min(255 - suffix.len());
            while !stem.is_char_boundary(end) {
                end -= 1;
            }
            format!("{}{suffix}", &stem[..end])
        };
        match dir.hard_link(staged, dir, &name) {
            Ok(()) => return Ok(name),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(_) => return Err(UNAVAILABLE),
        }
    }
    Err("export_file_exists")
}

fn write_zip(dir: &Dir, filename: &str, bytes: &[u8]) -> Result<Delivery, &'static str> {
    if !zip_name(filename) || bytes.len() > MAX_PACKAGE || !bytes.starts_with(b"PK\x03\x04") {
        return Err("invalid_export_zip");
    }
    let staged = format!(".pixeldoll-{}.tmp", Uuid::new_v4());
    let mut file = dir
        .open_with(
            &staged,
            OpenOptions::new().read(true).write(true).create_new(true),
        )
        .map_err(|_| UNAVAILABLE)?;
    let result = (|| {
        file.write_all(bytes).map_err(|_| UNAVAILABLE)?;
        file.sync_all().map_err(|_| UNAVAILABLE)?;
        file.rewind().map_err(|_| UNAVAILABLE)?;
        let mut hasher = Sha256::new();
        let size_bytes = io::copy(&mut file, &mut hasher).map_err(|_| UNAVAILABLE)?;
        let verified = hasher.finalize();
        if size_bytes != bytes.len() as u64 || verified != Sha256::digest(bytes) {
            return Err("export_verification_failed");
        }
        let filename = publish_new(dir, &staged, filename)?;
        Ok(Delivery {
            filename,
            size_bytes,
            sha256: format!("{verified:x}"),
        })
    })();
    drop(file);
    if let Err(error) = dir.remove_file(&staged) {
        eprintln!("PixelDoll could not remove an export staging file: {error}");
    }
    result
}

fn package_bytes(body: &InvokeBody) -> Result<Vec<u8>, &'static str> {
    let bytes = match body {
        InvokeBody::Raw(bytes) if bytes.len() <= MAX_PACKAGE => bytes.clone(),
        InvokeBody::Json(serde_json::Value::Array(items)) if items.len() <= MAX_PACKAGE => items
            .iter()
            .map(|item| {
                item.as_u64()
                    .and_then(|n| u8::try_from(n).ok())
                    .ok_or("invalid_export_zip")
            })
            .collect::<Result<Vec<_>, _>>()?,
        _ => return Err("invalid_export_zip"),
    };
    Ok(bytes)
}

#[tauri::command]
pub async fn desktop_write_export_zip(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<Delivery, &'static str> {
    if window.label() != crate::MAIN {
        return Err(UNAVAILABLE);
    }
    let header = |name| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
    };
    let id = Uuid::parse_str(header("x-pixeldoll-grant").ok_or(EXPIRED)?).map_err(|_| EXPIRED)?;
    let filename = percent_encoding::percent_decode_str(
        header("x-pixeldoll-filename").ok_or("invalid_export_zip")?,
    )
    .decode_utf8()
    .map_err(|_| "invalid_export_zip")?
    .into_owned();
    if !zip_name(&filename) {
        return Err("invalid_export_zip");
    }
    let bytes = package_bytes(request.body())?;
    folder_work(&window, move |app, _| {
        let grant = read_grant(&grant_path(app)?)?
            .filter(|grant| grant.id == id)
            .ok_or(EXPIRED)?;
        write_zip(&grant.reopen()?, &filename, &bytes)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_bytes_without_replacing_existing_exports() {
        let folder = tempfile::tempdir().unwrap();
        let grant = Grant::choose(folder.path()).unwrap();
        let dir = grant.reopen().unwrap();
        let original = b"PK\x03\x04example";
        let delivery = write_zip(&dir, "Knight's look.zip", original).unwrap();
        assert_eq!(delivery.size_bytes, original.len() as u64);
        assert_eq!(delivery.sha256, format!("{:x}", Sha256::digest(original)));
        let another = write_zip(&dir, &delivery.filename, b"PK\x03\x04another").unwrap();
        assert_eq!(another.filename, "Knight's look (2).zip");
        assert!(matches!(
            write_zip(&dir, "../outside.zip", original),
            Err("invalid_export_zip")
        ));
        assert!(!zip_name("COM¹.zip"));
        assert_eq!(dir.read(&delivery.filename).unwrap(), original);
        assert_eq!(dir.read(&another.filename).unwrap(), b"PK\x03\x04another");
        assert_eq!(dir.entries().unwrap().count(), 2);
    }

    #[test]
    fn a_recreated_folder_requires_a_fresh_grant() {
        let root = tempfile::tempdir().unwrap();
        let original = root.path().join("chosen");
        fs::create_dir(&original).unwrap();
        let grant = Grant::choose(&original).unwrap();
        let record = root.path().join("grant.json");
        store_grant(&record, &grant).unwrap();
        let saved = read_grant(&record).unwrap().unwrap();
        assert_eq!(saved.id, grant.id);
        fs::rename(&original, root.path().join("previous")).unwrap();
        fs::create_dir(&original).unwrap();
        assert!(matches!(saved.reopen(), Err(EXPIRED)));
    }

    #[test]
    fn raw_and_message_fallback_payloads_decode_to_the_same_bytes() {
        let raw = InvokeBody::Raw(vec![80, 75, 3, 4, 255]);
        let fallback = InvokeBody::Json(serde_json::json!([80, 75, 3, 4, 255]));
        assert_eq!(
            package_bytes(&raw).unwrap(),
            package_bytes(&fallback).unwrap()
        );
        assert_eq!(
            package_bytes(&InvokeBody::Json(serde_json::json!([256, -1]))),
            Err("invalid_export_zip")
        );
    }
}
