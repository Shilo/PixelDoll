//! Project folders the user linked on Desktop, as native grants: the shell reads and replaces files inside one without
//! the browser's per-session permission, so a folder linked once keeps working after a restart, and an AI app can link
//! one through a folder the user chose in the OS dialog or typed in the AI app's form. Each grant is a folder the user
//! chose; paths are relative to it, never leave it, and every write stages the new bytes beside the file and replaces
//! it in one step. There is deliberately no delete.
use crate::agent_folder::{self, Grant};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, OpenOptions};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::{self, Read, Write},
    path::PathBuf,
    sync::Mutex,
};
use tauri::{
    AppHandle, Manager, WebviewWindow, async_runtime,
    ipc::{InvokeBody, Request, Response},
};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const UNAVAILABLE: &str = "project_folder_unavailable";
/// The grant is gone from PixelDoll's records.
const UNKNOWN: &str = "project_folder_unknown";
/// The chosen folder was moved or deleted, or another folder now sits at its path.
const MISSING: &str = "project_folder_missing";
const UNSAFE: &str = "project_folder_unsafe_path";
const NOT_FOUND: &str = "project_file_not_found";
const NOT_A_FILE: &str = "project_file_not_a_file";
const CHANGED: &str = "project_file_changed";
const LOCKED: &str = "project_file_locked";
const SPACE: &str = "project_folder_full";
const NOT_WRITABLE: &str = "project_folder_not_writable";
/// Larger than any sheet or runtime file an export writes.
const MAX_FILE: u64 = 256 * 1024 * 1024;

#[derive(Default)]
pub struct ProjectFolders {
    record: Mutex<()>,
    stages: Mutex<HashMap<Uuid, Stage>>,
}

/// New bytes waiting beside their file, and what the file looked like when they were staged.
struct Stage {
    grant: Uuid,
    parent: Vec<String>,
    name: String,
    staged: String,
    before: Option<Seen>,
}

#[derive(PartialEq, Debug)]
struct Seen {
    len: u64,
    modified: Option<std::time::SystemTime>,
}

#[derive(Serialize, Deserialize, Default)]
struct Record {
    grants: Vec<Grant>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChosenFolder {
    id: String,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedWrite {
    stage: String,
    created_here: bool,
}

fn record_path(app: &AppHandle) -> Result<PathBuf, &'static str> {
    agent_folder::record_path(app, "project-folders.json").map_err(|_| UNAVAILABLE)
}

fn read_record(app: &AppHandle) -> Result<Record, &'static str> {
    match std::fs::read(record_path(app)?) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(Record::default()),
        Err(_) => Err(UNAVAILABLE),
    }
}

fn grant(app: &AppHandle, id: Uuid) -> Result<Grant, &'static str> {
    let state = app.state::<ProjectFolders>();
    let _record = state.record.lock().map_err(|_| UNAVAILABLE)?;
    read_record(app)?
        .grants
        .into_iter()
        .find(|grant| grant.id == id)
        .ok_or(UNKNOWN)
}

/// Runs file work off the async runtime, for the main window only.
async fn blocking<T: Send + 'static>(
    window: &WebviewWindow,
    work: impl FnOnce(&AppHandle) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    if window.label() != crate::MAIN {
        return Err(UNAVAILABLE);
    }
    let app = window.app_handle().clone();
    async_runtime::spawn_blocking(move || work(&app))
        .await
        .map_err(|_| UNAVAILABLE)?
}

/// Splits a folder-relative path like the renderer's `pathParts`, refusing anything that could leave the folder or that
/// Windows cannot store.
fn parts(path: &str) -> Result<Vec<String>, &'static str> {
    let parts: Vec<String> = path.split('/').map(str::to_owned).collect();
    let bad = |part: &String| {
        part.is_empty()
            || part == "."
            || part == ".."
            || part.len() > 255
            || part
                .chars()
                .any(|c| c.is_control() || r#"<>:"\|?*"#.contains(c))
            || part.ends_with('.')
            || part.ends_with(' ')
            || agent_folder::windows_device(part)
    };
    if path.is_empty() || parts.iter().any(bad) {
        return Err(UNSAFE);
    }
    Ok(parts)
}

fn io_error(error: &io::Error) -> &'static str {
    match error.kind() {
        io::ErrorKind::NotFound => NOT_FOUND,
        io::ErrorKind::PermissionDenied | io::ErrorKind::ResourceBusy => LOCKED,
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => SPACE,
        io::ErrorKind::IsADirectory | io::ErrorKind::NotADirectory => NOT_A_FILE,
        _ => UNAVAILABLE,
    }
}

fn open_root(grant: &Grant) -> Result<Dir, &'static str> {
    grant.reopen().map_err(|_| MISSING)
}

/// The folder holding a file, created on the way when `create` is set. Symlinks never lead outside the grant.
fn open_parent(root: &Dir, parent: &[String], create: bool) -> Result<Dir, &'static str> {
    let mut dir = root.try_clone().map_err(|_| UNAVAILABLE)?;
    for part in parent {
        if create {
            match dir.create_dir(part) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(io_error(&error)),
            }
        }
        dir = dir.open_dir(part).map_err(|error| match io_error(&error) {
            // A file where a folder belongs is in the way like a folder where a file belongs.
            UNAVAILABLE => NOT_A_FILE,
            code => code,
        })?;
    }
    Ok(dir)
}

fn seen(dir: &Dir, name: &str) -> Result<Option<Seen>, &'static str> {
    match dir.symlink_metadata(name) {
        Ok(info) if info.is_file() => Ok(Some(Seen {
            len: info.len(),
            modified: info.modified().ok().map(|time| time.into_std()),
        })),
        Ok(_) => Err(NOT_A_FILE),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(io_error(&error)),
    }
}

fn read_file(root: &Dir, path: &str) -> Result<Vec<u8>, &'static str> {
    let parts = parts(path)?;
    let (name, parent) = parts.split_last().ok_or(UNSAFE)?;
    let dir = open_parent(root, parent, false)?;
    if seen(&dir, name)?.is_none() {
        return Err(NOT_FOUND);
    }
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    let file = dir.open_with(name, &options).map_err(|e| io_error(&e))?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| io_error(&e))?;
    if bytes.len() as u64 > MAX_FILE {
        return Err(UNAVAILABLE);
    }
    Ok(bytes)
}

/// Writes `bytes` beside the file at `path`, noting what the file looks like now. `existing`: the caller saw a file
/// there, so a file gone since is a change, never created again.
fn stage(
    root: &Dir,
    grant: Uuid,
    path: &str,
    bytes: &[u8],
    existing: bool,
) -> Result<Stage, &'static str> {
    let parts = parts(path)?;
    let (name, parent) = parts.split_last().ok_or(UNSAFE)?;
    let dir = open_parent(root, parent, true)?;
    let before = seen(&dir, name)?;
    if existing && before.is_none() {
        return Err(CHANGED);
    }
    let staged = format!(".pixeldoll-{}.tmp", Uuid::new_v4());
    let written = (|| {
        let mut file = dir.open_with(&staged, OpenOptions::new().write(true).create_new(true))?;
        file.write_all(bytes)?;
        file.sync_all()
    })();
    if let Err(error) = written {
        let _ = dir.remove_file(&staged);
        return Err(io_error(&error));
    }
    Ok(Stage {
        grant,
        parent: parent.to_vec(),
        name: name.clone(),
        staged,
        before,
    })
}

/// Replaces the file with the staged bytes in one step, unless it changed since they were staged. A new file never
/// replaces one that appeared meanwhile.
fn commit(root: &Dir, stage: &Stage) -> Result<(), &'static str> {
    let dir = open_parent(root, &stage.parent, false)?;
    let result = (|| {
        if seen(&dir, &stage.name)? != stage.before {
            return Err(CHANGED);
        }
        if stage.before.is_some() {
            return dir
                .rename(&stage.staged, &dir, &stage.name)
                .map_err(|e| io_error(&e));
        }
        match dir.hard_link(&stage.staged, &dir, &stage.name) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Err(CHANGED),
            // A file system without hard links (FAT, some network shares) gets the plain rename, just checked above.
            Err(_) => dir
                .rename(&stage.staged, &dir, &stage.name)
                .map_err(|e| io_error(&e)),
        }
    })();
    // After a rename the staged name is gone; after a hard link or a refusal it is removed here.
    let _ = dir.remove_file(&stage.staged);
    result
}

fn discard(root: &Dir, stage: &Stage) {
    if let Ok(dir) = open_parent(root, &stage.parent, false) {
        let _ = dir.remove_file(&stage.staged);
    }
}

/// Creates and removes a file, so a typed folder PixelDoll cannot write into is refused when chosen, not at publish.
fn check_writable(dir: &Dir) -> Result<(), &'static str> {
    let probe = format!(".pixeldoll-{}.tmp", Uuid::new_v4());
    dir.open_with(&probe, OpenOptions::new().write(true).create_new(true))
        .map_err(|_| NOT_WRITABLE)?;
    dir.remove_file(&probe).map_err(|_| UNAVAILABLE)
}

/// Stores a grant for `path`, or reuses the one already naming that folder, so the same folder always has one id.
fn remember(app: &AppHandle, path: &std::path::Path) -> Result<ChosenFolder, &'static str> {
    let chosen = Grant::choose(path).map_err(|_| MISSING)?;
    check_writable(&open_root(&chosen)?)?;
    let state = app.state::<ProjectFolders>();
    let _record = state.record.lock().map_err(|_| UNAVAILABLE)?;
    let mut record = read_record(app)?;
    let grant = match record
        .grants
        .iter()
        .position(|known| known.same_folder(&chosen))
    {
        Some(index) => &record.grants[index],
        None => {
            record.grants.push(chosen);
            agent_folder::store_record(&record_path(app)?, &record).map_err(|_| UNAVAILABLE)?;
            record.grants.last().ok_or(UNAVAILABLE)?
        }
    };
    Ok(ChosenFolder {
        id: grant.id.to_string(),
        name: grant.path().file_name().map_or_else(
            || grant.path().display().to_string(),
            |name| name.to_string_lossy().into_owned(),
        ),
    })
}

/// Opens the OS folder dialog, or (`path`) uses a folder the user typed in their AI app, checked like
/// request_folder_access's. Null when the user closed the dialog.
#[tauri::command]
pub async fn desktop_choose_project_folder(
    window: WebviewWindow,
    path: Option<String>,
) -> Result<Option<ChosenFolder>, &'static str> {
    if window.label() != crate::MAIN {
        return Err(UNAVAILABLE);
    }
    let path = match path {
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
                return Ok(None);
            };
            path.into_path().map_err(|_| UNAVAILABLE)?
        }
    };
    blocking(&window, move |app| remember(app, &path).map(Some)).await
}

/// Fails with project_folder_missing once the chosen folder was moved or deleted.
#[tauri::command]
pub async fn desktop_project_folder_check(
    window: WebviewWindow,
    grant_id: Uuid,
) -> Result<(), &'static str> {
    blocking(&window, move |app| {
        open_root(&grant(app, grant_id)?).map(|_| ())
    })
    .await
}

/// The file's bytes. project_file_not_found when there is none.
#[tauri::command]
pub async fn desktop_project_folder_read(
    window: WebviewWindow,
    grant_id: Uuid,
    path: String,
) -> Result<Response, &'static str> {
    blocking(&window, move |app| {
        read_file(&open_root(&grant(app, grant_id)?)?, &path).map(Response::new)
    })
    .await
}

/// What sits at `path`: "file", "directory" or "missing".
#[tauri::command]
pub async fn desktop_project_folder_entry(
    window: WebviewWindow,
    grant_id: Uuid,
    path: String,
) -> Result<&'static str, &'static str> {
    blocking(&window, move |app| {
        let root = open_root(&grant(app, grant_id)?)?;
        let parts = parts(&path)?;
        let (name, parent) = parts.split_last().ok_or(UNSAFE)?;
        let dir = match open_parent(&root, parent, false) {
            Ok(dir) => dir,
            Err(NOT_FOUND) => return Ok("missing"),
            Err(code) => return Err(code),
        };
        match dir.symlink_metadata(name) {
            Ok(info) if info.is_dir() => Ok("directory"),
            Ok(_) => Ok("file"),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok("missing"),
            Err(error) => Err(io_error(&error)),
        }
    })
    .await
}

/// Where `inner` sits inside `outer`, as folder names (empty for the same folder), or null when it is not inside.
#[tauri::command]
pub async fn desktop_project_folder_within(
    window: WebviewWindow,
    outer: Uuid,
    inner: Uuid,
) -> Result<Option<Vec<String>>, &'static str> {
    blocking(&window, move |app| {
        let (outer, inner) = (grant(app, outer)?, grant(app, inner)?);
        Ok(inner.path().strip_prefix(outer.path()).ok().map(|rest| {
            rest.components()
                .map(|part| part.as_os_str().to_string_lossy().into_owned())
                .collect()
        }))
    })
    .await
}

/// Stages a write: the body is the new bytes, the headers name the grant, the path (percent-encoded) and whether the
/// caller saw a file there. Nothing changes until desktop_project_folder_commit.
#[tauri::command]
pub async fn desktop_project_folder_stage(
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<StagedWrite, &'static str> {
    let header = |name| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
    };
    let grant_id =
        Uuid::parse_str(header("x-pixeldoll-grant").ok_or(UNKNOWN)?).map_err(|_| UNKNOWN)?;
    let path = percent_encoding::percent_decode_str(header("x-pixeldoll-path").ok_or(UNSAFE)?)
        .decode_utf8()
        .map_err(|_| UNSAFE)?
        .into_owned();
    let existing = header("x-pixeldoll-existing") == Some("1");
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) if bytes.len() as u64 <= MAX_FILE => bytes.clone(),
        _ => return Err(UNAVAILABLE),
    };
    blocking(&window, move |app| {
        let root = open_root(&grant(app, grant_id)?)?;
        let stage = stage(&root, grant_id, &path, &bytes, existing)?;
        let created_here = stage.before.is_none();
        let id = Uuid::new_v4();
        let state = app.state::<ProjectFolders>();
        let mut stages = state.stages.lock().map_err(|_| {
            discard(&root, &stage);
            UNAVAILABLE
        })?;
        stages.insert(id, stage);
        Ok(StagedWrite {
            stage: id.to_string(),
            created_here,
        })
    })
    .await
}

fn take_stage(app: &AppHandle, id: Uuid) -> Result<Stage, &'static str> {
    let state = app.state::<ProjectFolders>();
    let mut stages = state.stages.lock().map_err(|_| UNAVAILABLE)?;
    stages.remove(&id).ok_or(CHANGED)
}

/// Replaces the file with its staged bytes, or fails with project_file_changed when it changed since.
#[tauri::command]
pub async fn desktop_project_folder_commit(
    window: WebviewWindow,
    stage: Uuid,
) -> Result<(), &'static str> {
    blocking(&window, move |app| {
        let stage = take_stage(app, stage)?;
        let root = open_root(&grant(app, stage.grant)?)?;
        commit(&root, &stage)
    })
    .await
}

/// Drops staged bytes, leaving the file as it was.
#[tauri::command]
pub async fn desktop_project_folder_discard(
    window: WebviewWindow,
    stage: Uuid,
) -> Result<(), &'static str> {
    blocking(&window, move |app| {
        let stage = take_stage(app, stage)?;
        discard(&open_root(&grant(app, stage.grant)?)?, &stage);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn folder() -> (tempfile::TempDir, Dir) {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("Game");
        fs::create_dir(&path).unwrap();
        fs::write(temp.path().join("outside.txt"), b"outside").unwrap();
        let dir = Grant::choose(&path).unwrap().reopen().unwrap();
        (temp, dir)
    }

    fn write(dir: &Dir, path: &str, bytes: &[u8], existing: bool) -> Result<bool, &'static str> {
        let stage = stage(dir, Uuid::nil(), path, bytes, existing)?;
        let created = stage.before.is_none();
        commit(dir, &stage).map(|()| created)
    }

    #[test]
    fn agent_project_folder_paths_stay_inside_the_folder() {
        for bad in [
            "",
            "../outside.txt",
            "a/../../outside.txt",
            "a//b",
            "./a",
            "a\\b",
            "C:/x",
            "con.png",
            "a/trailing. ",
            "a/trailing.",
            "line\nbreak",
        ] {
            assert_eq!(parts(bad), Err(UNSAFE), "{bad:?}");
        }
        assert_eq!(
            parts("Hero/sheets/idle.png").unwrap(),
            ["Hero", "sheets", "idle.png"]
        );
        let (_temp, dir) = folder();
        assert_eq!(read_file(&dir, "../outside.txt"), Err(UNSAFE));
    }

    #[test]
    fn agent_project_folder_writes_create_replace_and_read_back() {
        let (_temp, dir) = folder();
        assert_eq!(read_file(&dir, "Hero/a.png"), Err(NOT_FOUND));
        assert_eq!(write(&dir, "Hero/a.png", b"one", false), Ok(true));
        assert_eq!(read_file(&dir, "Hero/a.png").unwrap(), b"one");
        assert_eq!(write(&dir, "Hero/a.png", b"two", true), Ok(false));
        assert_eq!(read_file(&dir, "Hero/a.png").unwrap(), b"two");
        // Only the file itself is left: staged copies are gone.
        let names: Vec<_> = dir
            .open_dir("Hero")
            .unwrap()
            .entries()
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        assert_eq!(names, ["a.png"]);
    }

    #[test]
    fn agent_project_folder_writes_refuse_files_that_changed_after_staging() {
        let (_temp, dir) = folder();
        write(&dir, "a.png", b"one", false).unwrap();
        let staged = stage(&dir, Uuid::nil(), "a.png", b"two", true).unwrap();
        dir.write("a.png", b"someone else's longer bytes").unwrap();
        assert_eq!(commit(&dir, &staged), Err(CHANGED));
        assert_eq!(
            read_file(&dir, "a.png").unwrap(),
            b"someone else's longer bytes"
        );

        // A new file never replaces one that appeared meanwhile.
        let staged = stage(&dir, Uuid::nil(), "b.png", b"mine", false).unwrap();
        dir.write("b.png", b"theirs").unwrap();
        assert_eq!(commit(&dir, &staged), Err(CHANGED));
        assert_eq!(read_file(&dir, "b.png").unwrap(), b"theirs");

        // A file the caller saw that is gone since is not created again.
        assert_eq!(write(&dir, "c.png", b"x", true), Err(CHANGED));
        assert_eq!(read_file(&dir, "c.png"), Err(NOT_FOUND));

        // Discarding leaves the file as it was.
        let staged = stage(&dir, Uuid::nil(), "a.png", b"three", true).unwrap();
        discard(&dir, &staged);
        assert_eq!(dir.entries().unwrap().count(), 2);
    }

    #[test]
    fn agent_project_folder_reports_folders_in_the_way() {
        let (_temp, dir) = folder();
        dir.create_dir_all("Hero/a.png").unwrap();
        assert_eq!(read_file(&dir, "Hero/a.png"), Err(NOT_A_FILE));
        assert_eq!(write(&dir, "Hero/a.png", b"x", false), Err(NOT_A_FILE));
        dir.write("file", b"x").unwrap();
        assert_eq!(write(&dir, "file/a.png", b"x", false), Err(NOT_A_FILE));
    }

    #[cfg(unix)]
    #[test]
    fn agent_project_folder_never_follows_links_outside() {
        let (temp, dir) = folder();
        std::os::unix::fs::symlink(
            temp.path().join("outside.txt"),
            temp.path().join("Game/link.txt"),
        )
        .unwrap();
        assert!(read_file(&dir, "link.txt").is_err());
        std::os::unix::fs::symlink(temp.path(), temp.path().join("Game/up")).unwrap();
        assert!(write(&dir, "up/outside.txt", b"x", true).is_err());
        assert_eq!(
            fs::read(temp.path().join("outside.txt")).unwrap(),
            b"outside"
        );
    }
}
