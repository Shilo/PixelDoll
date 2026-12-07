use crate::agent_folder::{self, FolderStatus, Grant};
use cap_fs_ext::{FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, OpenOptions};
use std::{
    fs,
    io::{self, Read},
    path::PathBuf,
    sync::Mutex,
};
use tauri::{
    AppHandle, Manager, WebviewWindow, async_runtime,
    ipc::{Channel, InvokeResponseBody},
};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const UNAVAILABLE: &str = "import_folder_unavailable";
const EXPIRED: &str = "import_folder_expired";
const MAX_ZIP: u64 = 64 * 1024 * 1024;

#[derive(Default)]
pub struct ImportFolder(Mutex<u64>);

fn grant_path(app: &AppHandle) -> Result<PathBuf, &'static str> {
    agent_folder::record_path(app, "agent-import-folder.json").map_err(|_| UNAVAILABLE)
}

#[cfg(feature = "test-isolation")]
pub fn initialize_fixture_grant(app: &AppHandle) -> Result<(), &'static str> {
    if std::env::var("PIXELDOLL_DESKTOP_TEST_IMPORT_FOLDER").as_deref() != Ok("1") {
        return Ok(());
    }
    let record = grant_path(app)?;
    let folder = record.parent().ok_or(UNAVAILABLE)?.join("fixture-imports");
    if !folder.exists() {
        fs::create_dir(&folder).map_err(|_| UNAVAILABLE)?;
        let grant = Grant::choose(&folder).map_err(|_| UNAVAILABLE)?;
        agent_folder::store_record(&record, &grant).map_err(|_| UNAVAILABLE)?;
    }
    Ok(())
}

fn current_grant(app: &AppHandle, expected: Uuid) -> Result<Grant, &'static str> {
    let grant = agent_folder::read_grant(&grant_path(app)?)
        .map_err(|_| UNAVAILABLE)?
        .ok_or(EXPIRED)?;
    if grant.id != expected {
        return Err("import_folder_changed");
    }
    Ok(grant)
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
        let state = app.state::<ImportFolder>();
        let mut revision = state.0.lock().map_err(|_| UNAVAILABLE)?;
        work(&app, &mut revision)
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub async fn desktop_import_folder_status(
    window: WebviewWindow,
) -> Result<Option<FolderStatus>, &'static str> {
    let grant = folder_work(&window, |app, _| {
        agent_folder::read_grant(&grant_path(app)?).map_err(|_| UNAVAILABLE)
    })
    .await?;
    async_runtime::spawn_blocking(move || grant.map(|grant| grant.status()))
        .await
        .map_err(|_| UNAVAILABLE)
}

/// `path`: a folder the user typed in their AI app instead of choosing one in the OS dialog.
#[tauri::command]
pub async fn desktop_choose_import_folder(
    window: WebviewWindow,
    path: Option<String>,
) -> Result<(), &'static str> {
    let revision = folder_work(&window, |_, revision| Ok(*revision)).await?;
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
                return Ok(());
            };
            path.into_path().map_err(|_| UNAVAILABLE)?
        }
    };
    folder_work(&window, move |app, current| {
        if *current != revision {
            return Err(EXPIRED);
        }
        let grant = Grant::choose(&path).map_err(|_| UNAVAILABLE)?;
        agent_folder::store_record(&grant_path(app)?, &grant).map_err(|_| UNAVAILABLE)?;
        *current = current.wrapping_add(1);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn desktop_remove_import_folder(window: WebviewWindow) -> Result<(), &'static str> {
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

fn read_zip(dir: &Dir, filename: &str) -> Result<Vec<u8>, &'static str> {
    if !agent_folder::zip_name(filename) {
        return Err("invalid_import_zip");
    }
    let info = dir.symlink_metadata(filename).map_err(|error| {
        if error.kind() == io::ErrorKind::NotFound {
            "import_zip_not_found"
        } else {
            UNAVAILABLE
        }
    })?;
    if !info.is_file() {
        return Err("import_zip_not_found");
    }
    if info.len() > MAX_ZIP {
        return Err("import_zip_too_large");
    }
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    #[cfg(unix)]
    {
        use cap_std::fs::OpenOptionsExt;
        // A pathname changed to a FIFO between the metadata check and open must not block intake.
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = dir.open_with(filename, &options).map_err(|_| UNAVAILABLE)?;
    if !file.metadata().map_err(|_| UNAVAILABLE)?.is_file() {
        return Err("import_zip_not_found");
    }
    let mut bytes = Vec::new();
    file.take(MAX_ZIP + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    if bytes.len() as u64 > MAX_ZIP {
        return Err("import_zip_too_large");
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn desktop_read_agent_zip(
    window: WebviewWindow,
    grant_id: Uuid,
    filename: String,
    bytes: Channel<InvokeResponseBody>,
) -> Result<(), &'static str> {
    let grant = folder_work(&window, move |app, _| current_grant(app, grant_id)).await?;
    // Revoking the grant must stay available while the filesystem resolves the selected file.
    let data = async_runtime::spawn_blocking(move || {
        let dir = grant.reopen().map_err(|_| EXPIRED)?;
        read_zip(&dir, &filename)
    })
    .await
    .map_err(|_| UNAVAILABLE)??;
    folder_work(&window, move |app, _| {
        current_grant(app, grant_id)?;
        bytes
            .send(InvokeResponseBody::Raw(data))
            .map_err(|_| UNAVAILABLE)
    })
    .await
}

#[tauri::command]
pub async fn desktop_check_import_grant(
    window: WebviewWindow,
    grant_id: Uuid,
    check_folder: bool,
) -> Result<(), &'static str> {
    if check_folder {
        let grant = folder_work(&window, move |app, _| current_grant(app, grant_id)).await?;
        async_runtime::spawn_blocking(move || grant.reopen().map(|_| ()).map_err(|_| EXPIRED))
            .await
            .map_err(|_| UNAVAILABLE)??;
    }
    folder_work(&window, move |app, _| {
        current_grant(app, grant_id)?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_bounded_zip_files_inside_the_grant() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("approved");
        fs::create_dir(&folder).unwrap();
        fs::write(root.path().join("outside.zip"), b"outside").unwrap();
        let dir = Grant::choose(&folder).unwrap().reopen().unwrap();
        dir.write("Look.zip", b"PK\x03\x04fixture").unwrap();
        assert_eq!(read_zip(&dir, "Look.zip").unwrap(), b"PK\x03\x04fixture");
        assert_eq!(read_zip(&dir, "../outside.zip"), Err("invalid_import_zip"));
        assert_eq!(read_zip(&dir, "missing.zip"), Err("import_zip_not_found"));
        dir.create_dir("folder.zip").unwrap();
        assert_eq!(read_zip(&dir, "folder.zip"), Err("import_zip_not_found"));
        dir.create("big.zip").unwrap().set_len(MAX_ZIP + 1).unwrap();
        assert_eq!(read_zip(&dir, "big.zip"), Err("import_zip_too_large"));
        #[cfg(unix)]
        {
            dir.symlink("../outside.zip", "redirect.zip").unwrap();
            assert_eq!(read_zip(&dir, "redirect.zip"), Err("import_zip_not_found"));
        }
    }
}
