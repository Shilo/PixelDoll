use cap_fs_ext::{FollowSymlinks, MetadataExt, OpenOptionsFollowExt};
use cap_std::{
    ambient_authority,
    fs::{Dir, OpenOptions},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read, Seek, Write},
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

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Delivery {
    filename: String,
    size_bytes: u64,
    sha256: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    id: Uuid,
    fingerprint: String,
}

impl ExportRequest {
    fn receipt_path(&self, grant_path: &Path) -> Result<PathBuf, &'static str> {
        if self.id.get_version() != Some(uuid::Version::Random)
            || self.fingerprint.len() != 64
            || !self
                .fingerprint
                .bytes()
                .all(|digit| digit.is_ascii_hexdigit())
        {
            return Err("invalid_export_zip");
        }
        Ok(grant_path
            .with_file_name("agent-export-receipts")
            .join(format!("{}.json", self.id)))
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReceipt {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(default)]
    replayed: Option<bool>,
    #[serde(flatten)]
    delivery: Delivery,
    recovery: bool,
    has_notes: bool,
}

#[derive(Serialize, Deserialize)]
struct SavedExport {
    fingerprint: String,
    grant: Uuid,
    receipt: ExportReceipt,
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
    store_record(path, grant)
}

fn store_record(path: &Path, value: &impl Serialize) -> Result<(), &'static str> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or(UNAVAILABLE)?)
        .map_err(|_| UNAVAILABLE)?;
    serde_json::to_writer(&mut file, value).map_err(|_| UNAVAILABLE)?;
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

fn stage_zip<T>(
    dir: &Dir,
    filename: &str,
    bytes: &[u8],
    publish: impl FnOnce(&str, Delivery) -> Result<T, &'static str>,
) -> Result<T, &'static str> {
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
        publish(
            &staged,
            Delivery {
                filename: filename.to_owned(),
                size_bytes,
                sha256: format!("{verified:x}"),
            },
        )
    })();
    drop(file);
    if let Err(error) = dir.remove_file(&staged) {
        eprintln!("PixelDoll could not remove an export staging file: {error}");
    }
    result
}

fn recover_export(
    path: &Path,
    request: &ExportRequest,
    grant: &Grant,
    dir: &Dir,
) -> Result<Option<ExportReceipt>, &'static str> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(UNAVAILABLE),
    };
    let saved: SavedExport = serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE)?;
    if saved.fingerprint != request.fingerprint {
        return Err("export_request_mismatch");
    }
    if saved.grant != grant.id {
        return Err("export_request_other_grant");
    }
    let mut receipt = saved.receipt;
    let delivery = &receipt.delivery;
    if !zip_name(&delivery.filename) || delivery.size_bytes > MAX_PACKAGE as u64 {
        return Err(UNAVAILABLE);
    }
    let metadata = dir.symlink_metadata(&delivery.filename).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            "export_receipt_missing"
        } else {
            UNAVAILABLE
        }
    })?;
    if !metadata.is_file() || metadata.len() != delivery.size_bytes {
        return Err("export_receipt_changed");
    }
    let file = dir
        .open_with(
            &delivery.filename,
            OpenOptions::new().read(true).follow(FollowSymlinks::No),
        )
        .map_err(|_| UNAVAILABLE)?;
    let mut hash = Sha256::new();
    let size =
        io::copy(&mut file.take(delivery.size_bytes + 1), &mut hash).map_err(|_| UNAVAILABLE)?;
    if size != delivery.size_bytes || format!("{:x}", hash.finalize()) != delivery.sha256 {
        return Err("export_receipt_changed");
    }
    receipt.replayed = Some(true);
    Ok(Some(receipt))
}

fn write_export(
    dir: &Dir,
    filename: &str,
    bytes: &[u8],
    (recovery, has_notes): (bool, bool),
    replay: Option<(&Path, &ExportRequest, &Grant)>,
) -> Result<ExportReceipt, &'static str> {
    if let Some((path, request, grant)) = replay {
        if let Some(receipt) = recover_export(path, request, grant, dir)? {
            return Ok(receipt);
        }
    }
    stage_zip(dir, filename, bytes, |staged, mut delivery| {
        let Some((path, request, grant)) = replay else {
            delivery.filename = publish_new(dir, staged, filename)?;
            return Ok(ExportReceipt {
                replayed: None,
                delivery,
                recovery,
                has_notes,
            });
        };
        // Keep one name for this request, even if Studio loses the reply after the link succeeds.
        let extension = if filename.ends_with(".pixeldoll.zip") {
            ".pixeldoll.zip"
        } else {
            ".zip"
        };
        let stem = &filename[..filename.len() - extension.len()];
        let suffix = format!(" ({}){extension}", request.id);
        let mut end = stem.len().min(255 - suffix.len());
        while !stem.is_char_boundary(end) {
            end -= 1;
        }
        delivery.filename = format!("{}{suffix}", &stem[..end]);
        let receipt = ExportReceipt {
            replayed: None,
            delivery,
            recovery,
            has_notes,
        };
        let saved = SavedExport {
            fingerprint: request.fingerprint.clone(),
            grant: grant.id,
            receipt,
        };
        fs::create_dir_all(path.parent().ok_or(UNAVAILABLE)?).map_err(|_| UNAVAILABLE)?;
        // Persist before publishing so a crash after publication cannot lead to a second file.
        store_record(path, &saved)?;
        let final_name = &saved.receipt.delivery.filename;
        if let Err(error) = dir.hard_link(staged, dir, final_name) {
            let missing = dir
                .symlink_metadata(final_name)
                .is_err_and(|failure| failure.kind() == io::ErrorKind::NotFound);
            return Err(publication_error(path, error.kind(), missing));
        }
        Ok(saved.receipt)
    })
}

fn publication_error(path: &Path, kind: io::ErrorKind, missing: bool) -> &'static str {
    let occupied = kind == io::ErrorKind::AlreadyExists;
    // A remote filesystem can leave publication uncertain. Keep the receipt in that case.
    if !occupied && !missing {
        return "export_publish_uncertain";
    }
    if let Err(cleanup) = fs::remove_file(path) {
        eprintln!("PixelDoll could not clear an unpublished ZIP receipt: {cleanup}");
        return "export_publish_uncertain";
    }
    if occupied {
        "export_request_name_taken"
    } else {
        "export_publish_failed"
    }
}

#[tauri::command]
pub async fn desktop_recover_export_zip(
    window: WebviewWindow,
    grant_id: Uuid,
    request: ExportRequest,
) -> Result<Option<ExportReceipt>, &'static str> {
    folder_work(&window, move |app, _| {
        let path = grant_path(app)?;
        let grant = read_grant(&path)?
            .filter(|grant| grant.id == grant_id)
            .ok_or(EXPIRED)?;
        recover_export(
            &request.receipt_path(&path)?,
            &request,
            &grant,
            &grant.reopen()?,
        )
    })
    .await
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
) -> Result<ExportReceipt, &'static str> {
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
    let replay = match (
        header("x-pixeldoll-request"),
        header("x-pixeldoll-fingerprint"),
    ) {
        (None, None) => None,
        (Some(id), Some(fingerprint)) => Some(ExportRequest {
            id: Uuid::parse_str(id).map_err(|_| "invalid_export_zip")?,
            fingerprint: fingerprint.to_owned(),
        }),
        _ => return Err("invalid_export_zip"),
    };
    let flags = (
        header("x-pixeldoll-recovery") == Some("1"),
        header("x-pixeldoll-notes") == Some("1"),
    );
    let bytes = package_bytes(request.body())?;
    folder_work(&window, move |app, _| {
        let path = grant_path(app)?;
        let grant = read_grant(&path)?
            .filter(|grant| grant.id == id)
            .ok_or(EXPIRED)?;
        let receipt_path = replay
            .as_ref()
            .map(|request| request.receipt_path(&path))
            .transpose()?;
        write_export(
            &grant.reopen()?,
            &filename,
            &bytes,
            flags,
            receipt_path
                .as_deref()
                .zip(replay.as_ref())
                .map(|(path, request)| (path, request, &grant)),
        )
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_zip(dir: &Dir, filename: &str, bytes: &[u8]) -> Result<Delivery, &'static str> {
        write_export(dir, filename, bytes, (false, false), None).map(|receipt| receipt.delivery)
    }

    #[test]
    fn a_recorded_export_recovers_one_file_and_refuses_a_missing_or_changed_file() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("exports");
        fs::create_dir(&folder).unwrap();
        let grant = Grant::choose(&folder).unwrap();
        let dir = grant.reopen().unwrap();
        let request = ExportRequest {
            id: Uuid::new_v4(),
            fingerprint: "a".repeat(64),
        };
        let path = request
            .receipt_path(&root.path().join("grant.json"))
            .unwrap();
        let replay = Some((path.as_path(), &request, &grant));
        let original = write_export(
            &dir,
            "look.pixeldoll.zip",
            b"PK\x03\x04original",
            (true, true),
            replay,
        )
        .unwrap();
        let retry = write_export(
            &dir,
            "changed-name.zip",
            b"PK\x03\x04different",
            (false, false),
            replay,
        )
        .unwrap();
        assert_eq!(retry.replayed, Some(true));
        assert!(retry.recovery && retry.has_notes);
        assert_eq!(original.delivery.filename, retry.delivery.filename);
        assert_eq!(original.delivery.sha256, retry.delivery.sha256);
        assert_eq!(dir.entries().unwrap().count(), 1);
        let other = ExportRequest {
            id: request.id,
            fingerprint: "b".repeat(64),
        };
        assert!(matches!(
            recover_export(&path, &other, &grant, &dir),
            Err("export_request_mismatch")
        ));
        let new_grant = Grant::choose(&folder).unwrap();
        assert!(matches!(
            recover_export(&path, &request, &new_grant, &dir),
            Err("export_request_other_grant")
        ));
        dir.write(&original.delivery.filename, b"PK\x03\x04modified")
            .unwrap();
        assert!(matches!(
            recover_export(&path, &request, &grant, &dir),
            Err("export_receipt_changed")
        ));
        dir.remove_file(&original.delivery.filename).unwrap();
        assert!(matches!(
            write_export(
                &dir,
                "look.zip",
                b"PK\x03\x04original",
                (false, false),
                replay
            ),
            Err("export_receipt_missing")
        ));
        assert_eq!(dir.entries().unwrap().count(), 0);
    }

    #[test]
    fn a_known_publish_failure_leaves_no_receipt_and_allows_a_retry() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("exports");
        fs::create_dir(&folder).unwrap();
        let grant = Grant::choose(&folder).unwrap();
        let dir = grant.reopen().unwrap();
        let request = ExportRequest {
            id: Uuid::new_v4(),
            fingerprint: "a".repeat(64),
        };
        let path = request
            .receipt_path(&root.path().join("grant.json"))
            .unwrap();
        let replay = Some((path.as_path(), &request, &grant));
        let occupied = format!("look ({}).zip", request.id);
        dir.write(&occupied, b"existing file").unwrap();

        let publish = || {
            write_export(
                &dir,
                "look.zip",
                b"PK\x03\x04example",
                (false, false),
                replay,
            )
        };
        assert!(matches!(publish(), Err("export_request_name_taken")));
        assert!(!path.exists());
        assert_eq!(dir.read(&occupied).unwrap(), b"existing file");
        dir.remove_file(&occupied).unwrap();
        assert_eq!(publish().unwrap().delivery.filename, occupied);
        assert_eq!(dir.entries().unwrap().count(), 1);
    }

    #[test]
    fn an_uncertain_publish_preserves_the_receipt_but_a_confirmed_failure_clears_it() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("receipt.json");
        fs::write(&path, b"receipt").unwrap();
        let failed_link = io::ErrorKind::PermissionDenied;
        assert_eq!(
            publication_error(&path, failed_link, false),
            "export_publish_uncertain"
        );
        assert_eq!(fs::read(&path).unwrap(), b"receipt");
        assert_eq!(
            publication_error(&path, failed_link, true),
            "export_publish_failed"
        );
        assert!(!path.exists());
    }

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
