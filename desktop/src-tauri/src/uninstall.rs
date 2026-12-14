//! Uninstalling from the app on macOS and Linux, which have no uninstaller of their own. It does what the Windows
//! uninstaller does: PixelDoll quits the way the tray's Quit does (Studio saves first, or asks), then AI access is
//! turned off, AI apps forget PixelDoll and the cached site text is removed. The library and settings are kept unless
//! the owner chooses to delete them and confirms it a second time. The Mac app then moves to the Trash. A Debian
//! package belongs to the system, so the owner removes it with apt; nothing here asks for an administrator.
//!
//! Only the tray menu and, on Linux, the launcher's Uninstall action (`pixeldoll --uninstall`) start this. No MCP tool
//! and no page can: uninstalling is outside any AI app's power.

use std::{path::PathBuf, sync::Mutex};

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

use crate::i18n::{self, Locale, Text};

/// The owner's uninstall, from its dialogs until PixelDoll exits. It acts at exit only once its quit was confirmed, so
/// an exit for another reason, such as an update relaunching PixelDoll, never deletes anything.
#[derive(Default)]
pub struct Pending(Mutex<Option<Request>>);

struct Request {
    /// Whether to also delete the library and settings.
    delete_data: bool,
    /// Studio saved, or the owner chose to quit anyway.
    confirmed: bool,
}

fn pending(app: &AppHandle) -> Option<std::sync::MutexGuard<'_, Option<Request>>> {
    app.try_state::<Pending>().map(|pending| {
        pending
            .inner()
            .0
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    })
}

/// The command that removes the Debian package. Its name is the package's, fixed in tauri.linux.conf.json.
#[cfg(target_os = "linux")]
pub const REMOVE_COMMAND: &str = "sudo apt remove pixel-doll";

pub fn ask(app: &AppHandle) {
    // The tray and the launcher action can ask while Studio is hidden; its dialogs belong over a visible window.
    if let Some(window) = app.get_webview_window(crate::MAIN)
        && let Err(error) = crate::show(&window)
    {
        eprintln!("PixelDoll could not show Studio for uninstall: {error}");
    }
    let locale = i18n::current(app);
    // A copy on a disk image or a translocated copy is not the installed app: uninstalling from it would turn off AI
    // access and could delete the library the installed copy uses, then fail to move the image's read-only bundle.
    #[cfg(all(target_os = "macos", not(feature = "test-isolation")))]
    if crate::commands::mac_install_is_temporary() {
        let mut dialog = app
            .dialog()
            .message(locale.text(Text::UninstallTemporaryMac))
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
    let buttons = MessageDialogButtons::OkCancelCustom(
        locale.text(Text::UninstallButton).into(),
        locale.text(Text::Cancel).into(),
    );
    dialog(&app, message, buttons, true).show_with_result(move |result| {
        if pressed(locale, &result, Text::UninstallButton) {
            ask_delete(&app);
        }
    });
}

// The dialog plugin reports closing a dialog (Escape, the close button) as its last button, so each question about
// data ends in Cancel, which calls the whole uninstall off; Delete is never the last button. Keeping the library is
// first, the default (Return) answer to both questions, and nothing is deleted unless Delete itself was pressed.
fn ask_delete(app: &AppHandle) {
    let locale = i18n::current(app);
    let app = app.clone();
    dialog(
        &app,
        locale.text(Text::DeleteDataQuestion).to_owned(),
        data_buttons(locale, Text::DeleteEllipsis),
        false,
    )
    .show_with_result(move |result| {
        if pressed(locale, &result, Text::KeepLibrary) {
            return start(&app, false);
        }
        if !pressed(locale, &result, Text::DeleteEllipsis) {
            return;
        }
        let confirm = app.clone();
        dialog(
            &app,
            locale.text(Text::DeleteDataConfirm).to_owned(),
            data_buttons(locale, Text::Delete),
            true,
        )
        .show_with_result(move |result| {
            if pressed(locale, &result, Text::Delete) {
                start(&confirm, true);
            } else if pressed(locale, &result, Text::KeepLibrary) {
                start(&confirm, false);
            }
        });
    })
}

/// Keep library, `delete`, then Cancel.
fn data_buttons(locale: Locale, delete: Text) -> MessageDialogButtons {
    MessageDialogButtons::YesNoCancelCustom(
        locale.text(Text::KeepLibrary).into(),
        locale.text(delete).into(),
        locale.text(Text::Cancel).into(),
    )
}

/// Whether the dialog closed through the button labeled `button` in the dialog's `locale`.
fn pressed(locale: Locale, result: &MessageDialogResult, button: Text) -> bool {
    matches!(result, MessageDialogResult::Custom(label) if label == locale.text(button))
}

fn dialog(
    app: &AppHandle,
    message: String,
    buttons: MessageDialogButtons,
    warning: bool,
) -> tauri_plugin_dialog::MessageDialogBuilder<tauri::Wry> {
    let mut dialog = app
        .dialog()
        .message(message)
        .title("PixelDoll Desktop")
        .kind(if warning {
            MessageDialogKind::Warning
        } else {
            MessageDialogKind::Info
        })
        .buttons(buttons);
    if let Some(window) = app.get_webview_window(crate::MAIN) {
        dialog = dialog.parent(&window);
    }
    dialog
}

fn start(app: &AppHandle, delete_data: bool) {
    if let Some(mut pending) = pending(app) {
        // Starting again while a confirmed quit is under way keeps that confirmation: the quit still goes ahead.
        let confirmed = pending.as_ref().is_some_and(|request| request.confirmed);
        *pending = Some(Request {
            delete_data,
            confirmed,
        });
    }
    crate::request_quit(app);
}

/// The quit went ahead: Studio saved, or the owner chose to quit anyway.
pub fn confirm(app: &AppHandle) {
    if let Some(request) = pending(app).as_deref_mut().and_then(Option::as_mut) {
        request.confirmed = true;
    }
}

/// For an update that is about to relaunch PixelDoll: whether a confirmed uninstall should make it quit for good
/// instead. One whose quit is not confirmed yet is called off, so the update and the uninstall never both proceed.
pub fn confirmed_or_call_off(app: &AppHandle) -> bool {
    pending(app).is_some_and(|mut pending| {
        let confirmed = pending.as_ref().is_some_and(|request| request.confirmed);
        if !confirmed {
            *pending = None;
        }
        confirmed
    })
}

/// Whether quitting is part of an uninstall, which must not install a staged update on the way out.
pub fn is_pending(app: &AppHandle) -> bool {
    pending(app).is_some_and(|pending| pending.is_some())
}

/// The owner kept PixelDoll open when quitting asked about unsaved work: the uninstall is called off with the quit.
pub fn cancel(app: &AppHandle) {
    if let Some(mut pending) = pending(app) {
        *pending = None;
    }
}

/// Runs as PixelDoll exits, after Studio saved or the owner chose to quit anyway.
pub fn finish(app: &AppHandle) {
    let Some(delete_data) = pending(app)
        .and_then(|mut pending| pending.take())
        .filter(|request| request.confirmed)
        .map(|request| request.delete_data)
    else {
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
        let directories = app_data(app);
        for directory in &directories {
            match std::fs::remove_dir_all(directory) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    failures.push(format!("delete {}: {error}", directory.display()))
                }
                _ => {}
            }
        }
        if let Err(error) = delete_after_exit(&directories) {
            failures.push(format!("delete app data again after exit: {error}"));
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
/// (the library, settings and the webview profile). On Linux settings live apart, in ~/.config/<identifier>. AI app
/// setup recovery backups live in the MCP state folder and are kept, as on Windows.
fn app_data(app: &AppHandle) -> Vec<PathBuf> {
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

/// WebKit's helper processes outlive this exit by a moment and can write the profile again, which recreated
/// ~/Library/WebKit/<identifier> on a Mac. A detached shell deletes the folders once more after PixelDoll is gone,
/// as the Windows uninstaller only runs after the app has exited.
fn delete_after_exit(directories: &[PathBuf]) -> std::io::Result<()> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    Command::new("/bin/sh")
        .arg("-c")
        .arg(r#"pid=$1; shift; while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done; sleep 2; rm -rf -- "$@""#)
        .arg("sh")
        .arg(std::process::id().to_string())
        .args(directories)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        // Its own process group, so a signal to PixelDoll's group as it exits does not stop it.
        .process_group(0)
        .spawn()
        .map(drop)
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

#[cfg(test)]
mod tests {
    use super::*;

    const LOCALES: [Locale; 10] = [
        Locale::En,
        Locale::De,
        Locale::Es,
        Locale::Fr,
        Locale::Id,
        Locale::Ja,
        Locale::Ko,
        Locale::PtBr,
        Locale::Tr,
        Locale::ZhHans,
    ];

    #[test]
    fn closing_a_data_question_never_deletes_or_continues() {
        for locale in LOCALES {
            for delete in [Text::DeleteEllipsis, Text::Delete] {
                let MessageDialogButtons::YesNoCancelCustom(_, _, last) =
                    data_buttons(locale, delete)
                else {
                    panic!("data questions offer three buttons");
                };
                // The dialog plugin reports Escape or the close button as the last button, or as Cancel.
                for dismissed in [
                    MessageDialogResult::Custom(last),
                    MessageDialogResult::Cancel,
                ] {
                    assert!(!pressed(locale, &dismissed, delete), "{locale:?}");
                    assert!(
                        !pressed(locale, &dismissed, Text::KeepLibrary),
                        "{locale:?}"
                    );
                }
                let chosen = MessageDialogResult::Custom(locale.text(delete).into());
                assert!(pressed(locale, &chosen, delete), "{locale:?}");
            }
        }
    }
}
