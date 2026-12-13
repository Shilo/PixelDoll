//! Uninstalling from the app on macOS and Linux, which have no uninstaller of their own. It does what the Windows
//! uninstaller does: PixelDoll quits the way the tray's Quit does (Studio saves first, or asks), then AI access is
//! turned off, AI apps forget PixelDoll and the cached site text is removed. The library and settings are kept unless
//! the owner chooses to delete them and confirms it a second time. The Mac app then moves to the Trash. A Debian
//! package belongs to the system, so the owner removes it with apt; nothing here asks for an administrator.
//!
//! Only the tray menu starts this. No MCP tool and no page can: uninstalling is outside any AI app's power.

use std::{path::PathBuf, sync::Mutex};

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

use crate::i18n::{self, Text};

/// The owner's choice, from confirmation until PixelDoll exits: whether to also delete the library and settings.
#[derive(Default)]
pub struct Pending(Mutex<Option<bool>>);

/// The command that removes the Debian package. Its name is the package's, fixed in tauri.linux.conf.json.
#[cfg(target_os = "linux")]
pub const REMOVE_COMMAND: &str = "sudo apt remove pixel-doll";

pub fn ask(app: &AppHandle) {
    let locale = i18n::current(app);
    // A copy on a disk image or a translocated copy is not the installed app: uninstalling from it would turn off AI
    // access and could delete the library the installed copy uses, then fail to move the image's read-only bundle.
    #[cfg(all(target_os = "macos", not(feature = "test-isolation")))]
    if crate::commands::mac_install_is_temporary() {
        let mut dialog = app
            .dialog()
            .message(locale.text(Text::MoveToApplications))
            .title("PixelDoll Desktop")
            .kind(MessageDialogKind::Warning);
        if let Some(window) = app.get_webview_window(crate::MAIN) {
            dialog = dialog.parent(&window);
        }
        return dialog.show(|_| {});
    }
    #[cfg(target_os = "macos")]
    let message = format!(
        "{}\n\n{}",
        locale.text(Text::UninstallConfirm),
        locale.text(Text::UninstallTrashMac)
    );
    #[cfg(target_os = "linux")]
    let message = format!(
        "{}\n\n{}",
        locale.text(Text::UninstallConfirm),
        locale
            .text(Text::UninstallFinishLinux)
            .replace("{command}", REMOVE_COMMAND)
    );
    let app = app.clone();
    dialog(&app, message, Text::UninstallButton, Text::Cancel, true).show_with_result(
        move |result| {
            if pressed(&app, &result, Text::UninstallButton) {
                ask_delete(&app);
            }
        },
    );
}

// Keeping the library is the default (Return) answer to both questions. Only a pressed button counts: closing either
// dialog calls the whole uninstall off, and nothing is deleted unless Delete itself was pressed.
fn ask_delete(app: &AppHandle) {
    let locale = i18n::current(app);
    let app = app.clone();
    dialog(
        &app,
        locale.text(Text::DeleteDataQuestion).to_owned(),
        Text::KeepLibrary,
        Text::DeleteEllipsis,
        false,
    )
    .show_with_result(move |result| {
        if pressed(&app, &result, Text::KeepLibrary) {
            return start(&app, false);
        }
        if !pressed(&app, &result, Text::DeleteEllipsis) {
            return;
        }
        let locale = i18n::current(&app);
        let confirm = app.clone();
        dialog(
            &app,
            locale.text(Text::DeleteDataConfirm).to_owned(),
            Text::KeepLibrary,
            Text::Delete,
            true,
        )
        .show_with_result(move |result| {
            if pressed(&confirm, &result, Text::Delete) {
                start(&confirm, true);
            } else if pressed(&confirm, &result, Text::KeepLibrary) {
                start(&confirm, false);
            }
        });
    })
}

/// Whether the dialog closed through the button labeled `button`. The dialogs report a pressed custom button by its
/// label and a dismissal otherwise.
fn pressed(app: &AppHandle, result: &MessageDialogResult, button: Text) -> bool {
    matches!(result, MessageDialogResult::Custom(label) if label == i18n::current(app).text(button))
}

fn dialog(
    app: &AppHandle,
    message: String,
    ok: Text,
    cancel: Text,
    warning: bool,
) -> tauri_plugin_dialog::MessageDialogBuilder<tauri::Wry> {
    let locale = i18n::current(app);
    let mut dialog = app
        .dialog()
        .message(message)
        .title("PixelDoll Desktop")
        .kind(if warning {
            MessageDialogKind::Warning
        } else {
            MessageDialogKind::Info
        })
        .buttons(MessageDialogButtons::OkCancelCustom(
            locale.text(ok).into(),
            locale.text(cancel).into(),
        ));
    if let Some(window) = app.get_webview_window(crate::MAIN) {
        dialog = dialog.parent(&window);
    }
    dialog
}

fn start(app: &AppHandle, delete_data: bool) {
    if let Some(pending) = app.try_state::<Pending>() {
        *pending.0.lock().unwrap_or_else(|error| error.into_inner()) = Some(delete_data);
    }
    crate::request_quit(app);
}

/// Whether quitting is part of an uninstall, which must not install a staged update on the way out.
pub fn is_pending(app: &AppHandle) -> bool {
    app.try_state::<Pending>().is_some_and(|pending| {
        pending
            .0
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .is_some()
    })
}

/// The owner kept PixelDoll open when quitting asked about unsaved work: the uninstall is called off with the quit.
pub fn cancel(app: &AppHandle) {
    if let Some(pending) = app.try_state::<Pending>() {
        *pending.0.lock().unwrap_or_else(|error| error.into_inner()) = None;
    }
}

/// Runs as PixelDoll exits, after Studio saved or the owner chose to quit anyway.
pub fn finish(app: &AppHandle) {
    let Some(delete_data) = app.try_state::<Pending>().and_then(|pending| {
        pending
            .0
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take()
    }) else {
        return;
    };
    // Every step runs even if an earlier one fails, as the Windows uninstaller does, and failures are logged.
    let mut failures = Vec::new();
    if let Err(error) = pixeldoll_mcp::set_enabled(false) {
        failures.push(format!("revoke AI access: {error}"));
    }
    if let Err(error) = pixeldoll_mcp::forget_site() {
        failures.push(format!("remove cached site data: {error}"));
    }
    if let Err(error) = crate::commands::unregister() {
        failures.push(format!("remove PixelDoll from AI apps: {error}"));
    }
    if delete_data {
        for directory in app_data(app) {
            match std::fs::remove_dir_all(&directory) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    failures.push(format!("delete {}: {error}", directory.display()))
                }
                _ => {}
            }
        }
    }
    #[cfg(target_os = "macos")]
    if let Err(error) = move_bundle_to_trash() {
        failures.push(format!("move PixelDoll to the Trash: {error}"));
    }
    for failure in failures {
        eprintln!("PixelDoll uninstall could not {failure}");
    }
}

/// The folders Delete app data removes, as the Windows uninstaller removes %APPDATA% and %LOCALAPPDATA%\<identifier>
/// (the library, settings and the webview profile). AI app setup recovery backups live in the MCP state folder and are
/// kept, as on Windows.
fn app_data(app: &AppHandle) -> Vec<PathBuf> {
    let paths = app.path();
    let mut directories: Vec<PathBuf> = [
        paths.app_data_dir(),
        paths.app_local_data_dir(),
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

#[cfg(target_os = "macos")]
fn move_bundle_to_trash() -> Result<(), String> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};

    let binary = std::env::current_exe().map_err(|error| error.to_string())?;
    let bundle = binary
        .ancestors()
        .find(|path| path.extension().is_some_and(|extension| extension == "app"))
        .ok_or("PixelDoll is not running from an app bundle")?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(&bundle.to_string_lossy()));
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, None)
        .map_err(|error| error.localizedDescription().to_string())
}
