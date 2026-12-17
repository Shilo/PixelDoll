use crate::agent_folder::{self, FolderStatus, Grant};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, OpenOptions};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read, Seek, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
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
pub struct ExportFolders {
    export: Mutex<u64>,
    backup: Mutex<u64>,
}

#[derive(Clone, Copy)]
enum Destination {
    Export,
    Backup,
}

impl Destination {
    fn grant_path(self, app: &AppHandle) -> Result<PathBuf, &'static str> {
        let file = match self {
            Self::Export => "agent-export-folder.json",
            Self::Backup => "agent-backup-folder.json",
        };
        agent_folder::record_path(app, file).map_err(|_| UNAVAILABLE)
    }

    fn receipt_dir(self) -> &'static str {
        match self {
            Self::Export => "agent-export-receipts",
            Self::Backup => "agent-backup-receipts",
        }
    }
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
    fn receipt_path(
        &self,
        destination: Destination,
        grant_path: &Path,
    ) -> Result<PathBuf, &'static str> {
        if self.id.get_version() != Some(uuid::Version::Random)
            || self.id.get_variant() != uuid::Variant::RFC4122
            || self.fingerprint.len() != 64
            || !self
                .fingerprint
                .bytes()
                .all(|digit| digit.is_ascii_hexdigit())
        {
            return Err("invalid_export_zip");
        }
        Ok(grant_path
            .with_file_name(destination.receipt_dir())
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
    #[serde(skip_serializing_if = "Option::is_none")]
    backup: Option<BackupSummary>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupSummary {
    characters: u32,
    has_omissions: bool,
}

#[derive(Serialize, Deserialize)]
struct SavedExport {
    fingerprint: String,
    grant: Uuid,
    receipt: ExportReceipt,
}

fn read_grant(path: &Path) -> Result<Option<Grant>, &'static str> {
    agent_folder::read_grant(path).map_err(|_| UNAVAILABLE)
}

fn matching_grant(path: &Path, id: Uuid) -> Result<Grant, &'static str> {
    read_grant(path)?
        .filter(|grant| grant.id == id)
        .ok_or(EXPIRED)
}

fn store_record(path: &Path, value: &impl Serialize) -> Result<(), &'static str> {
    agent_folder::store_record(path, value).map_err(|_| UNAVAILABLE)
}

#[cfg(feature = "test-isolation")]
pub fn initialize_fixture_grant(app: &AppHandle) -> Result<(), &'static str> {
    for (destination, variable, name) in [
        (
            Destination::Export,
            "PIXELDOLL_DESKTOP_TEST_EXPORT_FOLDER",
            "fixture-exports",
        ),
        (
            Destination::Backup,
            "PIXELDOLL_DESKTOP_TEST_BACKUP_FOLDER",
            "fixture-backups",
        ),
    ] {
        if std::env::var(variable).as_deref() != Ok("1") {
            continue;
        }
        let record = destination.grant_path(app)?;
        let folder = record.parent().ok_or(UNAVAILABLE)?.join(name);
        if !folder.exists() {
            fs::create_dir(&folder).map_err(|_| UNAVAILABLE)?;
            store_record(&record, &Grant::choose(&folder).map_err(|_| UNAVAILABLE)?)?;
        }
    }
    Ok(())
}

async fn folder_work<T: Send + 'static>(
    window: &WebviewWindow,
    destination: Destination,
    work: impl FnOnce(&AppHandle, &mut u64) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    if window.label() != crate::MAIN {
        return Err(UNAVAILABLE);
    }
    let app = window.app_handle().clone();
    async_runtime::spawn_blocking(move || {
        let state = app.state::<ExportFolders>();
        let lock = match destination {
            Destination::Export => &state.export,
            Destination::Backup => &state.backup,
        };
        let mut revision = lock.lock().map_err(|_| UNAVAILABLE)?;
        work(&app, &mut revision)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub async fn desktop_export_folder_status(
    window: WebviewWindow,
) -> Result<Option<FolderStatus>, &'static str> {
    folder_status(window, Destination::Export).await
}

#[tauri::command]
pub async fn desktop_backup_folder_status(
    window: WebviewWindow,
) -> Result<Option<FolderStatus>, &'static str> {
    folder_status(window, Destination::Backup).await
}

async fn folder_status(
    window: WebviewWindow,
    destination: Destination,
) -> Result<Option<FolderStatus>, &'static str> {
    let grant = folder_work(&window, destination, move |app, _| {
        read_grant(&destination.grant_path(app)?)
    })
    .await?;
    async_runtime::spawn_blocking(move || grant.map(|grant| grant.status()))
        .await
        .map_err(|_| UNAVAILABLE)
}

/// `path`: a folder the user typed in their AI app instead of choosing one in the OS dialog.
#[tauri::command]
pub async fn desktop_choose_export_folder(
    window: WebviewWindow,
    path: Option<String>,
) -> Result<(), &'static str> {
    choose_folder(window, Destination::Export, path).await
}

#[tauri::command]
pub async fn desktop_choose_backup_folder(
    window: WebviewWindow,
    path: Option<String>,
) -> Result<(), &'static str> {
    choose_folder(window, Destination::Backup, path).await
}

async fn choose_folder(
    window: WebviewWindow,
    destination: Destination,
    typed: Option<String>,
) -> Result<(), &'static str> {
    let revision = folder_work(&window, destination, |_, revision| Ok(*revision)).await?;
    let path = match typed {
        Some(typed) => agent_folder::resolve_typed(window.app_handle(), typed).await?,
        None => {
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
            path.into_path().map_err(|_| UNAVAILABLE)?
        }
    };
    folder_work(&window, destination, move |app, current| {
        if *current != revision {
            return Err(EXPIRED);
        }
        let grant = Grant::choose(&path).map_err(|_| UNAVAILABLE)?;
        check_publish_support(&grant.reopen().map_err(|_| EXPIRED)?)?;
        store_record(&destination.grant_path(app)?, &grant)?;
        *current = current.wrapping_add(1);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn desktop_remove_export_folder(window: WebviewWindow) -> Result<(), &'static str> {
    remove_folder(window, Destination::Export).await
}

#[tauri::command]
pub async fn desktop_remove_backup_folder(window: WebviewWindow) -> Result<(), &'static str> {
    remove_folder(window, Destination::Backup).await
}

async fn remove_folder(
    window: WebviewWindow,
    destination: Destination,
) -> Result<(), &'static str> {
    folder_work(&window, destination, move |app, revision| {
        match fs::remove_file(destination.grant_path(app)?) {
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

/// The suffix a saved name keeps when it is made unique, for the files approved folders accept: ZIP packages, and the PNG
/// and GIF images Share saves.
fn package_kind(filename: &str) -> Option<&'static str> {
    const KINDS: [&str; 6] = [
        ".backup.zip",
        ".archived.zip",
        ".pixeldoll.zip",
        ".zip",
        ".png",
        ".gif",
    ];
    let lower = filename.to_ascii_lowercase();
    let kind = KINDS.into_iter().find(|kind| lower.ends_with(kind))?;
    agent_folder::safe_name(filename, &kind[kind.rfind('.')?..]).then_some(kind)
}

/// Whether `bytes` start as a file of `kind` does.
fn has_signature(kind: &str, bytes: &[u8]) -> bool {
    match kind {
        ".png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        ".gif" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
        _ => bytes.starts_with(b"PK\x03\x04"),
    }
}

fn publish_new(dir: &Dir, staged: &str, filename: &str) -> Result<String, &'static str> {
    let extension = package_kind(filename).ok_or("invalid_export_zip")?;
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
    if !package_kind(filename).is_some_and(|kind| has_signature(kind, bytes))
        || bytes.len() > MAX_PACKAGE
    {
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
    // A Save As publishes by renaming, which leaves nothing to remove.
    match dir.remove_file(&staged) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            eprintln!("PixelDoll could not remove an export staging file: {error}");
        }
        _ => {}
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
    if package_kind(&delivery.filename).is_none() || delivery.size_bytes > MAX_PACKAGE as u64 {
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
    backup: Option<BackupSummary>,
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
                backup,
            });
        };
        // Keep one name for this request, even if Studio loses the reply after the link succeeds.
        let extension = package_kind(filename).ok_or("invalid_export_zip")?;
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
            backup,
        };
        let saved = SavedExport {
            fingerprint: request.fingerprint.clone(),
            grant: grant.id,
            receipt,
        };
        fs::create_dir_all(path.parent().ok_or(UNAVAILABLE)?).map_err(|_| UNAVAILABLE)?;
        // The approval is locked during staging, but the folder can move outside PixelDoll.
        let target = grant.reopen().map_err(|_| EXPIRED)?;
        // Persist before publishing so a crash after publication cannot lead to a second file.
        store_record(path, &saved)?;
        let final_name = &saved.receipt.delivery.filename;
        if let Err(error) = dir.hard_link(staged, &target, final_name) {
            let missing = target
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
    recover_zip(window, Destination::Export, grant_id, request).await
}

#[tauri::command]
pub async fn desktop_recover_backup_zip(
    window: WebviewWindow,
    grant_id: Uuid,
    request: ExportRequest,
) -> Result<Option<ExportReceipt>, &'static str> {
    recover_zip(window, Destination::Backup, grant_id, request).await
}

async fn recover_zip(
    window: WebviewWindow,
    destination: Destination,
    grant_id: Uuid,
    request: ExportRequest,
) -> Result<Option<ExportReceipt>, &'static str> {
    folder_work(&window, destination, move |app, _| {
        let path = destination.grant_path(app)?;
        let grant = matching_grant(&path, grant_id)?;
        recover_export(
            &request.receipt_path(destination, &path)?,
            &request,
            &grant,
            &grant.reopen().map_err(|_| EXPIRED)?,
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
    write_zip(window, Destination::Export, request).await
}

#[tauri::command]
pub async fn desktop_write_backup_zip(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<ExportReceipt, &'static str> {
    write_zip(window, Destination::Backup, request).await
}

async fn write_zip(
    window: WebviewWindow,
    destination: Destination,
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
    let Some(kind) = package_kind(&filename) else {
        return Err("invalid_export_zip");
    };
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
    let backup = if matches!(destination, Destination::Backup) {
        if replay.is_none() || !matches!(kind, ".backup.zip" | ".archived.zip") {
            return Err("invalid_export_zip");
        }
        Some(BackupSummary {
            characters: header("x-pixeldoll-characters")
                .and_then(|count| count.parse().ok())
                .ok_or("invalid_export_zip")?,
            has_omissions: match header("x-pixeldoll-omissions") {
                Some("1") => true,
                Some("0") => false,
                _ => return Err("invalid_export_zip"),
            },
        })
    } else {
        None
    };
    let bytes = package_bytes(request.body())?;
    folder_work(&window, destination, move |app, _| {
        let path = destination.grant_path(app)?;
        let grant = matching_grant(&path, id)?;
        let receipt_path = replay
            .as_ref()
            .map(|request| request.receipt_path(destination, &path))
            .transpose()?;
        write_export(
            &grant.reopen().map_err(|_| EXPIRED)?,
            &filename,
            &bytes,
            flags,
            backup,
            receipt_path
                .as_deref()
                .zip(replay.as_ref())
                .map(|(path, request)| (path, request, &grant)),
        )
    })
    .await
}

const SAVE_FAILED: &str = "save_failed";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedArtifact {
    name: String,
    size_bytes: u64,
}

/// One Save As dialog at a time: the page lets go of its prompt once the dialog opens.
static SAVING: AtomicBool = AtomicBool::new(false);

struct SaveTurn;

impl SaveTurn {
    fn take() -> Result<Self, &'static str> {
        SAVING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| "save_busy")
    }
}

impl Drop for SaveTurn {
    fn drop(&mut self) {
        SAVING.store(false, Ordering::Release);
    }
}

/// The extension a saved file must keep: `.zip`, `.png` or `.gif`.
fn saved_extension(kind: &str) -> &str {
    &kind[kind.rfind('.').unwrap_or(0)..]
}

/// The folder and name the user chose in the save dialog, refused when the name lost its file type (a Linux dialog does
/// not add it) or is a name PixelDoll would not write.
fn save_target(chosen: &Path, kind: &str) -> Result<(PathBuf, String), &'static str> {
    let name = chosen
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(SAVE_FAILED)?;
    let extension = saved_extension(kind);
    if package_kind(name).map(saved_extension) != Some(extension) {
        return Err("save_wrong_type");
    }
    let folder = chosen.parent().ok_or(SAVE_FAILED)?;
    Ok((folder.to_path_buf(), name.to_owned()))
}

/// Writes `bytes` beside the chosen file, syncs and verifies them, then renames them over it: the dialog already asked
/// before replacing a file, and a failed save leaves any earlier file as it was.
fn save_into(dir: &Dir, name: &str, bytes: &[u8]) -> Result<SavedArtifact, &'static str> {
    stage_zip(dir, name, bytes, |staged, delivery| {
        dir.rename(staged, dir, name).map_err(|_| SAVE_FAILED)?;
        Ok(SavedArtifact {
            name: delivery.filename,
            size_bytes: delivery.size_bytes,
        })
    })
    .map_err(|error| match error {
        "invalid_export_zip" | "export_verification_failed" => error,
        _ => SAVE_FAILED,
    })
}

/// Confirmed Save As for shells whose webview has no File System Access API (macOS and Linux): opens the OS save dialog
/// for a ZIP, PNG or GIF the page sent and writes it where the user chose. Null when the user closed the dialog.
#[tauri::command]
pub async fn desktop_save_artifact(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<Option<SavedArtifact>, &'static str> {
    if window.label() != crate::MAIN {
        return Err(SAVE_FAILED);
    }
    let filename = request
        .headers()
        .get("x-pixeldoll-filename")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            percent_encoding::percent_decode_str(value)
                .decode_utf8()
                .ok()
        })
        .ok_or("invalid_export_zip")?
        .into_owned();
    let bytes = package_bytes(request.body())?;
    let kind = package_kind(&filename)
        .filter(|kind| has_signature(kind, &bytes))
        .ok_or("invalid_export_zip")?;
    let turn = SaveTurn::take()?;
    let extension = &saved_extension(kind)[1..];
    let (send, receive) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(&filename)
        .add_filter(extension.to_ascii_uppercase(), &[extension])
        .save_file(move |chosen| {
            let _ = send.send(chosen);
        });
    let Some(chosen) = receive.await.map_err(|_| SAVE_FAILED)? else {
        return Ok(None);
    };
    let chosen = chosen.into_path().map_err(|_| SAVE_FAILED)?;
    let saved = async_runtime::spawn_blocking(move || {
        let (folder, name) = save_target(&chosen, kind)?;
        let dir =
            Dir::open_ambient_dir(folder, cap_std::ambient_authority()).map_err(|_| SAVE_FAILED)?;
        save_into(&dir, &name, &bytes)
    })
    .await
    .map_err(|_| SAVE_FAILED)?;
    drop(turn);
    saved.map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_as_keeps_the_file_type_and_refuses_names_pixeldoll_would_not_write() {
        let folder = Path::new("/home/user/Games");
        let (parent, name) = save_target(&folder.join("Hero.zip"), ".pixeldoll.zip").unwrap();
        assert_eq!(parent, folder);
        assert_eq!(name, "Hero.zip");
        assert_eq!(
            save_target(&folder.join("hero.PNG"), ".png").unwrap().1,
            "hero.PNG"
        );
        for (chosen, kind) in [
            ("Hero", ".zip"),
            ("Hero.png", ".zip"),
            ("Hero.zip", ".gif"),
            ("CON.zip", ".zip"),
            (".zip", ".zip"),
            ("bad\u{202e}piz.zip", ".zip"),
        ] {
            assert_eq!(
                save_target(&folder.join(chosen), kind).unwrap_err(),
                "save_wrong_type",
                "{chosen}"
            );
        }
    }

    #[test]
    fn save_as_replaces_the_chosen_file_and_leaves_no_staging_file() {
        let root = tempfile::tempdir().unwrap();
        let dir = Dir::open_ambient_dir(root.path(), cap_std::ambient_authority()).unwrap();
        fs::write(root.path().join("Hero.zip"), b"old").unwrap();
        let saved = save_into(&dir, "Hero.zip", b"PK\x03\x04new").unwrap();
        assert_eq!(saved.name, "Hero.zip");
        assert_eq!(saved.size_bytes, 7);
        assert_eq!(
            fs::read(root.path().join("Hero.zip")).unwrap(),
            b"PK\x03\x04new"
        );
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn save_as_refuses_bytes_that_are_not_the_named_type() {
        let root = tempfile::tempdir().unwrap();
        let dir = Dir::open_ambient_dir(root.path(), cap_std::ambient_authority()).unwrap();
        fs::write(root.path().join("Hero.png"), b"keep").unwrap();
        assert_eq!(
            save_into(&dir, "Hero.png", b"PK\x03\x04zip").unwrap_err(),
            "invalid_export_zip"
        );
        assert_eq!(fs::read(root.path().join("Hero.png")).unwrap(), b"keep");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    fn write_zip(dir: &Dir, filename: &str, bytes: &[u8]) -> Result<Delivery, &'static str> {
        write_export(dir, filename, bytes, (false, false), None, None)
            .map(|receipt| receipt.delivery)
    }

    #[test]
    fn backup_approvals_and_receipts_are_independent_even_for_the_same_folder() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("shared");
        fs::create_dir(&folder).unwrap();
        let export = Grant::choose(&folder).unwrap();
        let backup = Grant::choose(&folder).unwrap();
        let export_grant = root.path().join("agent-export-folder.json");
        let backup_grant = root.path().join("agent-backup-folder.json");
        store_record(&export_grant, &export).unwrap();
        assert!(matches!(
            matching_grant(&backup_grant, export.id),
            Err(EXPIRED)
        ));
        store_record(&backup_grant, &backup).unwrap();
        assert!(matches!(
            matching_grant(&backup_grant, export.id),
            Err(EXPIRED)
        ));
        let dir = backup.reopen().unwrap();
        let request = ExportRequest {
            id: Uuid::new_v4(),
            fingerprint: "a".repeat(64),
        };
        let export_receipt = request
            .receipt_path(Destination::Export, &export_grant)
            .unwrap();
        let backup_receipt = request
            .receipt_path(Destination::Backup, &backup_grant)
            .unwrap();
        let bytes = b"PK\x03\x04private";
        let original = write_export(
            &dir,
            "library.backup.zip",
            bytes,
            (false, false),
            Some(BackupSummary {
                characters: 5,
                has_omissions: true,
            }),
            Some((&backup_receipt, &request, &backup)),
        )
        .unwrap();
        assert!(original.delivery.filename.ends_with(".backup.zip"));
        assert_eq!(
            original.delivery.sha256,
            format!("{:x}", Sha256::digest(bytes))
        );
        assert!(
            recover_export(&export_receipt, &request, &export, &dir)
                .unwrap()
                .is_none()
        );
        let recovered = recover_export(&backup_receipt, &request, &backup, &dir)
            .unwrap()
            .unwrap();
        assert_eq!(recovered.replayed, Some(true));
        assert_eq!(recovered.delivery.sha256, original.delivery.sha256);
        let summary = recovered.backup.unwrap();
        assert_eq!(summary.characters, 5);
        assert!(summary.has_omissions);
        fs::remove_file(&backup_grant).unwrap();
        assert!(matches!(
            matching_grant(&backup_grant, backup.id),
            Err(EXPIRED)
        ));
        assert!(matching_grant(&export_grant, export.id).is_ok());
        assert_eq!(dir.entries().unwrap().count(), 1);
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
            .receipt_path(Destination::Export, &root.path().join("grant.json"))
            .unwrap();
        let replay = Some((path.as_path(), &request, &grant));
        let original = write_export(
            &dir,
            "look.pixeldoll.zip",
            b"PK\x03\x04original",
            (true, true),
            None,
            replay,
        )
        .unwrap();
        let retry = write_export(
            &dir,
            "changed-name.zip",
            b"PK\x03\x04different",
            (false, false),
            None,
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
                None,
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
            .receipt_path(Destination::Export, &root.path().join("grant.json"))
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
                None,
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

    #[cfg(unix)]
    #[test]
    fn an_open_handle_does_not_publish_after_the_approved_directory_is_replaced() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("exports");
        fs::create_dir(&folder).unwrap();
        let grant = Grant::choose(&folder).unwrap();
        let dir = grant.reopen().unwrap();
        fs::rename(&folder, root.path().join("previous")).unwrap();
        fs::create_dir(&folder).unwrap();
        let request = ExportRequest {
            id: Uuid::new_v4(),
            fingerprint: "a".repeat(64),
        };
        let path = request
            .receipt_path(Destination::Export, &root.path().join("grant.json"))
            .unwrap();
        assert!(matches!(
            write_export(
                &dir,
                "look.zip",
                b"PK\x03\x04example",
                (false, false),
                None,
                Some((&path, &request, &grant)),
            ),
            Err(EXPIRED)
        ));
        assert!(!path.exists());
        assert_eq!(dir.entries().unwrap().count(), 0);
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 0);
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
        assert!(!agent_folder::zip_name("COM¹.zip"));
        assert_eq!(dir.read(&delivery.filename).unwrap(), original);
        assert_eq!(dir.read(&another.filename).unwrap(), b"PK\x03\x04another");
        assert_eq!(dir.entries().unwrap().count(), 2);
    }

    #[test]
    fn saves_share_images_and_archived_data_only_with_their_signatures() {
        let folder = tempfile::tempdir().unwrap();
        let grant = Grant::choose(folder.path()).unwrap();
        let dir = grant.reopen().unwrap();
        let png = b"\x89PNG\r\n\x1a\nimage";
        let first = write_zip(&dir, "Knight walk.png", png).unwrap();
        let second = write_zip(&dir, &first.filename, png).unwrap();
        assert_eq!(second.filename, "Knight walk (2).png");
        assert!(write_zip(&dir, "Knight walk.gif", b"GIF89aframes").is_ok());
        assert!(matches!(
            write_zip(&dir, "Knight walk.gif", png),
            Err("invalid_export_zip")
        ));
        assert!(matches!(
            write_zip(&dir, "Knight walk.webp", png),
            Err("invalid_export_zip")
        ));
        assert_eq!(
            package_kind("pixeldoll-2026-12-06.archived.zip"),
            Some(".archived.zip")
        );
        let archived = write_zip(&dir, "pixeldoll.archived.zip", b"PK\x03\x04data").unwrap();
        let again = write_zip(&dir, &archived.filename, b"PK\x03\x04data").unwrap();
        assert_eq!(again.filename, "pixeldoll (2).archived.zip");
    }

    #[test]
    fn a_recreated_folder_requires_a_fresh_grant() {
        let root = tempfile::tempdir().unwrap();
        let original = root.path().join("chosen");
        fs::create_dir(&original).unwrap();
        let grant = Grant::choose(&original).unwrap();
        let record = root.path().join("grant.json");
        store_record(&record, &grant).unwrap();
        let saved = read_grant(&record).unwrap().unwrap();
        assert_eq!(saved.id, grant.id);
        fs::rename(&original, root.path().join("previous")).unwrap();
        fs::create_dir(&original).unwrap();
        assert!(saved.reopen().is_err());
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
