#![cfg_attr(windows, windows_subsystem = "windows")]

mod agent_export;
mod agent_folder;
mod agent_import;
mod commands;
#[cfg(any(test, unix, not(feature = "test-isolation")))]
#[cfg_attr(feature = "test-isolation", allow(dead_code))]
mod data_dirs;
mod i18n;
mod loopback;
mod native_update;
mod notify;
mod oauth_link;
mod project_folder;
mod spending;
#[cfg(any(target_os = "linux", target_os = "macos"))]
mod uninstall;

use std::{
    collections::HashMap,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{
    App, AppHandle, Emitter, EventTarget, Manager, Url, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    utils::config::BackgroundThrottlingPolicy,
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent},
};

use i18n::Text;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

const MAIN: &str = "main";
#[cfg(not(feature = "test-isolation"))]
const LIVE_STUDIO: &str = "https://pixeldoll.app/";
const HIDDEN_ARG: &str = "--mcp-hidden";
const UNREGISTER_ARG: &str = "--mcp-unregister";
/// Setup and the uninstaller ask a running PixelDoll to quit as the tray's Quit does: Studio saves first, or asks.
const QUIT_ARG: &str = "--quit";
/// The Linux launcher's Uninstall action asks PixelDoll to uninstall itself, as the tray's Uninstall does. GNOME without
/// the AppIndicator extension shows no tray.
const UNINSTALL_ARG: &str = "--uninstall";
#[cfg(windows)]
const OFFLINE_URL: &str = "http://tauri.localhost/offline.html";
#[cfg(not(windows))]
const OFFLINE_URL: &str = "tauri://localhost/offline.html";

#[derive(Default)]
struct AiAppsRequest(AtomicBool);

#[cfg(any(target_os = "linux", target_os = "macos"))]
type UninstallPending = uninstall::Pending;
/// Windows uninstalls with its own uninstaller.
#[cfg(windows)]
#[derive(Default)]
struct UninstallPending;

struct AiAccessTray(MenuItem<tauri::Wry>);

fn main() {
    let context = tauri::generate_context!();
    let expected_identifier = if cfg!(feature = "test-isolation") {
        "dev.shilogic.pixeldoll.test"
    } else {
        "dev.shilogic.pixeldoll"
    };
    assert_eq!(context.config().identifier, expected_identifier);

    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == UNREGISTER_ARG)
    {
        if let Err(error) = pixeldoll_mcp::set_enabled(false) {
            eprintln!("PixelDoll could not revoke AI access: {error}");
            std::process::exit(1);
        }
        // An uninstall leaves none of the site's cached text behind. Failing to remove it does not stop the uninstall.
        if let Err(error) = pixeldoll_mcp::forget_site() {
            eprintln!("PixelDoll could not remove its cached site data: {error}");
        }
        if let Err(error) = commands::unregister() {
            eprintln!("PixelDoll cleanup: {error}");
            std::process::exit(2);
        }
        return;
    }
    let hidden = std::env::args_os().skip(1).any(|arg| arg == HIDDEN_ARG);
    // Setup is in the foreground when it asks PixelDoll to quit. Pass that on, so a question about unsaved work
    // comes up in front of setup instead of behind it.
    #[cfg(windows)]
    if std::env::args_os().skip(1).any(|arg| arg == QUIT_ARG) {
        const ASFW_ANY: u32 = u32::MAX;
        #[link(name = "user32")]
        unsafe extern "system" {
            fn AllowSetForegroundWindow(process: u32) -> i32;
        }
        // SAFETY: the call takes a plain value and has no memory effects.
        unsafe { AllowSetForegroundWindow(ASFW_ANY) };
    }

    let show_on_start = Arc::new(AtomicBool::new(!hidden));
    let show_on_duplicate = Arc::clone(&show_on_start);
    // Single instance comes first so a second launch, including one for a pixeldoll:// link, reaches this app.
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(move |app, args, _| {
            if args.iter().skip(1).any(|arg| arg == QUIT_ARG) {
                request_quit(app);
            } else if cfg!(any(target_os = "linux", target_os = "macos"))
                && args.iter().skip(1).any(|arg| arg == UNINSTALL_ARG)
            {
                #[cfg(any(target_os = "linux", target_os = "macos"))]
                uninstall::ask(app);
            } else if args.iter().skip(1).any(|arg| oauth_link::is_link(arg)) {
                // The deep-link plugin hands the link to oauth_link::receive, which shows Studio unless a sign-in
                // should finish quietly; reopening here too would show it anyway and start a second navigation.
                if args.iter().skip(1).any(|arg| oauth_link::shows_studio(arg)) {
                    show_on_duplicate.store(true, Ordering::Relaxed);
                }
            } else if !args.iter().skip(1).any(|arg| arg == HIDDEN_ARG) {
                show_on_duplicate.store(true, Ordering::Relaxed);
                reopen(app);
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(i18n::Language::new())
        .manage(agent_export::ExportFolders::default())
        .manage(agent_import::ImportFolder::default())
        .manage(oauth_link::PendingCallback::default())
        .manage(project_folder::ProjectFolders::default())
        .manage(notify::Questions::default())
        .manage(UninstallPending::default())
        .invoke_handler(tauri::generate_handler![
            commands::desktop_build,
            commands::desktop_next,
            commands::desktop_prepare_reload,
            commands::desktop_close_response,
            commands::desktop_close_listener,
            native_update::desktop_native_update,
            native_update::desktop_authorize_update_restart,
            native_update::desktop_restart_to_update,
            commands::desktop_reply,
            commands::desktop_client_notify,
            commands::desktop_show,
            desktop_take_ai_apps_request,
            oauth_link::desktop_take_oauth_callback,
            loopback::desktop_key_ticket,
            loopback::desktop_key_result,
            loopback::desktop_signin_ticket,
            loopback::desktop_ticket_close,
            commands::desktop_clients,
            commands::desktop_enabled,
            commands::desktop_session_active,
            commands::desktop_spending,
            commands::desktop_set_enabled,
            commands::desktop_register_client,
            commands::desktop_setup,
            i18n::desktop_set_locale,
            agent_export::desktop_export_folder_status,
            agent_export::desktop_choose_export_folder,
            agent_export::desktop_remove_export_folder,
            agent_export::desktop_write_export_zip,
            agent_export::desktop_recover_export_zip,
            agent_export::desktop_backup_folder_status,
            agent_export::desktop_choose_backup_folder,
            agent_export::desktop_remove_backup_folder,
            agent_export::desktop_write_backup_zip,
            agent_export::desktop_recover_backup_zip,
            agent_export::desktop_save_artifact,
            agent_import::desktop_import_folder_status,
            agent_import::desktop_choose_import_folder,
            agent_import::desktop_remove_import_folder,
            agent_import::desktop_read_agent_zip,
            agent_import::desktop_check_import_grant,
            project_folder::desktop_choose_project_folder,
            project_folder::desktop_project_folder_check,
            project_folder::desktop_project_folder_read,
            project_folder::desktop_project_folder_entry,
            project_folder::desktop_project_folder_within,
            project_folder::desktop_project_folder_stage,
            project_folder::desktop_project_folder_commit,
            project_folder::desktop_project_folder_discard,
            notify::desktop_notify
        ])
        .setup(move |app| {
            // The single instance plugin has already handed a quit request to a running PixelDoll. With none running
            // there is nothing to quit, so this launch must not open one.
            if std::env::args_os().skip(1).any(|arg| arg == QUIT_ARG) {
                std::process::exit(0);
            }
            notify::listen(app.handle());
            match own_profile(app) {
                Ok(profile) => app.manage(profile),
                Err(error) => {
                    eprintln!("PixelDoll profile: {error}");
                    let handle = app.handle().clone();
                    let text = if error
                        .downcast_ref::<std::io::Error>()
                        .is_some_and(|error| error.kind() == std::io::ErrorKind::WouldBlock)
                    {
                        Text::ProfileInUse
                    } else {
                        Text::ProfileUnavailable
                    };
                    let message = i18n::current(app.handle()).text(text);
                    app.dialog()
                        .message(message)
                        .title("PixelDoll Desktop")
                        .kind(MessageDialogKind::Error)
                        .show(move |_| handle.exit(1));
                    return Ok(());
                }
            };
            #[cfg(feature = "test-isolation")]
            agent_export::initialize_fixture_grant(app.handle())?;
            #[cfg(feature = "test-isolation")]
            agent_import::initialize_fixture_grant(app.handle())?;
            #[cfg(all(target_os = "macos", not(feature = "test-isolation")))]
            if commands::mac_install_is_temporary() {
                app.dialog()
                    .message(i18n::current(app.handle()).text(Text::MoveToApplications))
                    .title("PixelDoll Desktop")
                    .kind(MessageDialogKind::Warning)
                    .show(|_| {});
            }
            let live = live_studio_url()?;
            let desktop = commands::Desktop::start(app.handle())?;
            let broker_available = desktop.broker_available();
            app.manage(desktop);
            app.manage(AiAppsRequest::default());
            let (delivery, language) = (app.handle().clone(), app.handle().clone());
            app.manage(loopback::Loopback::new(
                move |handoff| loopback::deliver(&delivery, handoff),
                move || i18n::current(&language),
            ));
            let window = create_window(app, live.as_ref())?;
            let links = app.handle().clone();
            app.deep_link()
                .on_open_url(move |event| oauth_link::receive(&links, &event.urls()));
            match app.deep_link().get_current() {
                Ok(Some(urls)) => oauth_link::receive(app.handle(), &urls),
                Ok(None) => {}
                Err(error) => eprintln!("PixelDoll launch link: {error}"),
            }
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            if std::env::args_os().skip(1).any(|arg| arg == UNINSTALL_ARG) {
                uninstall::ask(app.handle());
            }
            let show_studio = show_on_start.load(Ordering::Relaxed);
            if show_studio {
                show(&window)?;
            }
            let tray_available = create_tray(app)
                .map_err(|error| {
                    eprintln!("PixelDoll tray: {error}");
                })
                .is_ok();
            if !show_studio && (!broker_available || !tray_available) {
                show(&window)?;
            }
            native_update::start(app.handle());
            #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
            if let Some(url) = live {
                let retry = url.clone();
                if let Err(error) = start_live_window(&window, url) {
                    eprintln!("PixelDoll offline recovery: {error}");
                    if let Err(error) = window.navigate(retry) {
                        eprintln!("PixelDoll Studio navigation: {error}");
                    }
                }
            }
            Ok(())
        })
        .on_page_load(|webview, payload| {
            if webview.label() == MAIN
                && payload.event() == PageLoadEvent::Started
                && let Some(state) = webview.try_state::<commands::Desktop>()
            {
                state.renderer_loading();
            }
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event
                && window.label() == MAIN
            {
                api.prevent_close();
                let app = window.app_handle();
                if ai_access_enabled() == Some(true) && tray_shown(app) {
                    match window.hide() {
                        Ok(()) => return,
                        Err(error) => eprintln!("PixelDoll window: {error}"),
                    }
                }
                request_quit(app);
            }
        })
        .build(context)
        .expect("Start PixelDoll desktop");

    app.run(|_app, _event| {
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        if let tauri::RunEvent::Exit = _event {
            uninstall::finish(_app);
        }
        #[cfg(target_os = "macos")]
        match _event {
            tauri::RunEvent::Reopen { .. } => reopen(_app),
            // Native Quit (including Cmd+Q) has no code. Programmatic exit after handoff does.
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } => {
                api.prevent_exit();
                request_quit(_app);
            }
            _ => {}
        }
    });
}

fn request_quit(app: &AppHandle) {
    if app.get_webview_window(MAIN).is_none_or(|window| {
        window
            .url()
            .is_ok_and(|url| is_offline(&url) || url.as_str() == "about:blank")
    }) {
        native_update::quit_without_studio(app);
    } else if let Some(state) = app.try_state::<commands::Desktop>() {
        state.request_window_close(app);
    } else {
        native_update::quit_without_studio(app);
    }
}

fn own_profile(app: &App) -> Result<std::fs::File, Box<dyn std::error::Error>> {
    #[cfg(feature = "test-isolation")]
    let state = commands::test_root()?;
    #[cfg(not(feature = "test-isolation"))]
    let state = {
        let state = app.path().app_local_data_dir()?;
        let folders = data_dirs::all(app.handle());
        data_dirs::adopt_former(&state, &folders, std::time::Duration::from_secs(10))?;
        state
    };
    #[cfg(feature = "test-isolation")]
    let _ = app;
    std::fs::create_dir_all(&state)?;
    // The window mutex is logon-scoped on Windows. The profile is shared across the user's logons.
    let lock = std::fs::File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(state.join("profile.lock"))?;
    lock.try_lock().map_err(std::io::Error::from)?;
    Ok(lock)
}

#[cfg(all(windows, feature = "test-isolation"))]
fn test_webview_args() -> std::io::Result<Option<String>> {
    let Some(ports) = std::env::var_os("PIXELDOLL_DESKTOP_TEST_WEBVIEW_PORTS") else {
        return Ok(None);
    };
    let valid = ports
        .to_str()
        .and_then(|ports| ports.split_once(','))
        .and_then(|(debug, proxy)| Some((debug.parse::<u16>().ok()?, proxy.parse::<u16>().ok()?)))
        .filter(|&(debug, proxy)| debug != 0 && proxy != 0 && debug != proxy);
    let (debug, proxy) = valid.ok_or_else(|| {
        std::io::Error::other("Expected two distinct ports in PIXELDOLL_DESKTOP_TEST_WEBVIEW_PORTS")
    })?;
    let fixture_origin = live_studio_url()?
        .and_then(|url| url.port())
        .map_or_else(String::new, |port| format!(";127.0.0.1:{port}"));

    // Elevated WebView2 hosts ignore WEBVIEW2_* overrides. Keep Wry's defaults
    // when supplying the isolated debugger and rejecting proxy via the API.
    Ok(Some(format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
         --autoplay-policy=no-user-gesture-required \
         --remote-debugging-port={debug} --remote-debugging-address=127.0.0.1 \
         --proxy-server=http://127.0.0.1:{proxy} \
         --proxy-bypass-list=<-loopback>;tauri.localhost;ipc.localhost{fixture_origin} \
         --disable-background-networking --disable-quic"
    )))
}

fn live_studio_url() -> std::io::Result<Option<Url>> {
    #[cfg(feature = "test-isolation")]
    {
        let Some(value) = std::env::var_os("PIXELDOLL_DESKTOP_TEST_LIVE_URL") else {
            return Ok(None);
        };
        value
            .to_str()
            .and_then(|value| value.parse::<Url>().ok())
            .filter(|url| {
                url.scheme() == "http"
                    && url.host_str() == Some("127.0.0.1")
                    && url.port().is_some()
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.path() == "/"
                    && url.query().is_none()
                    && url.fragment().is_none()
            })
            .map(Some)
            .ok_or_else(|| std::io::Error::other("Expected a loopback Studio root fixture URL"))
    }
    #[cfg(not(feature = "test-isolation"))]
    Ok(Some(LIVE_STUDIO.parse().expect("valid Studio URL")))
}

fn create_window(
    app: &App,
    live: Option<&Url>,
) -> Result<WebviewWindow, Box<dyn std::error::Error>> {
    let entry = match live {
        // Register native failure handlers before the first hosted navigation.
        Some(url) => WebviewUrl::External(
            if cfg!(any(windows, target_os = "linux", target_os = "macos")) {
                "about:blank".parse()?
            } else {
                url.clone()
            },
        ),
        None => WebviewUrl::App("index.html".into()),
    };
    #[cfg(not(target_os = "macos"))]
    let window = {
        #[cfg(feature = "test-isolation")]
        let profile = commands::test_profile()?;
        #[cfg(not(feature = "test-isolation"))]
        let profile = app.path().app_local_data_dir()?.join("webview");
        WebviewWindowBuilder::new(app, MAIN, entry).data_directory(profile)
    };
    #[cfg(target_os = "macos")]
    let window = {
        #[cfg(feature = "test-isolation")]
        let identifier = {
            use std::hash::{DefaultHasher, Hash, Hasher};

            let mut hash = DefaultHasher::new();
            commands::test_root()?.hash(&mut hash);
            let mut identifier = *b"PD-Test-00000000";
            identifier[8..].copy_from_slice(&hash.finish().to_be_bytes());
            identifier
        };
        #[cfg(not(feature = "test-isolation"))]
        let identifier = *b"PixelDollStudio!";
        WebviewWindowBuilder::new(app, MAIN, entry).data_store_identifier(identifier)
    };
    #[cfg(all(windows, feature = "test-isolation"))]
    let window = if let Some(args) = test_webview_args()? {
        window.additional_browser_args(&args)
    } else {
        window
    };
    let downloads = Mutex::new(HashMap::new());
    let live = live.cloned();
    Ok(window
        .title(&app.package_info().name)
        .inner_size(1120.0, 760.0)
        .visible(false)
        .disable_drag_drop_handler()
        .use_https_scheme(false)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .on_navigation(move |url| {
            if is_studio_origin(url, live.as_ref()) {
                return true;
            }
            open_product_link(url);
            false
        })
        .on_new_window(|url, _| {
            open_product_link(&url);
            NewWindowResponse::Deny
        })
        .on_download(move |webview, event| {
            match event {
                DownloadEvent::Requested { url, destination } if url.scheme() == "blob" => {
                    // Wry already resolved collisions. macOS omits the final path at completion.
                    let mut pending = downloads.lock().unwrap_or_else(|error| error.into_inner());
                    pending.insert(url, download_name(destination));
                }
                DownloadEvent::Finished { url, path, success } => {
                    let started = downloads
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .remove(&url);
                    if let Some(started) = started {
                        let name = path.as_deref().and_then(download_name).or(started);
                        let payload = serde_json::json!({ "name": name, "success": success });
                        if let Err(error) = webview.emit_to(
                            EventTarget::webview(MAIN),
                            "pixeldoll-download-finished",
                            payload,
                        ) {
                            eprintln!("PixelDoll download feedback: {error}");
                        }
                    }
                }
                _ => {}
            }
            true
        })
        .build()?)
}

fn download_name(path: &Path) -> Option<String> {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
}

fn is_studio_origin(url: &Url, live: Option<&Url>) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let origin = (url.scheme(), url.host_str());
    if let Some(live) = live {
        return is_hosted_studio(url, live)
            || (cfg!(any(target_os = "linux", target_os = "macos"))
                && matches!(url.as_str(), "about:blank" | OFFLINE_URL))
            || (cfg!(windows)
                && ((origin == ("http", Some("tauri.localhost"))
                    && url.port().is_none()
                    && url.path() == "/offline.html")
                    || url.as_str() == "about:blank"));
    }
    url.port().is_none()
        && if cfg!(windows) {
            origin == ("http", Some("tauri.localhost"))
        } else {
            origin == ("tauri", Some("localhost"))
        }
}

/// Whether the main webview shows the hosted Studio, the only page that may receive a PixelLab key from the shell.
fn main_is_live_studio(app: &AppHandle) -> bool {
    let Ok(Some(live)) = live_studio_url() else {
        return false;
    };
    app.get_webview_window(MAIN)
        .and_then(|window| window.url().ok())
        .is_some_and(|url| is_hosted_studio(&url, &live))
}

// Studio owns every path on its exact origin, so in-app navigation and service
// worker reloads stay inside the shell and its broker capability.
fn is_hosted_studio(url: &Url, live: &Url) -> bool {
    url.username().is_empty() && url.password().is_none() && url.origin() == live.origin()
}

// Match the bundled recovery page exactly; the hosted origin may serve any path.
fn is_offline(url: &Url) -> bool {
    url.as_str() == OFFLINE_URL
}

#[cfg(windows)]
fn start_live_window(window: &WebviewWindow, live: Url) -> tauri::Result<()> {
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED,
        NavigationCompletedEventHandler,
    };

    let handle = window.clone();
    window.with_webview(move |webview| {
        let fallback = handle.clone();
        let install = (|| unsafe {
            let core = webview.controller().CoreWebView2()?;
            core.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |_, result| {
                    if let Some(result) = result {
                        let mut ok = false.into();
                        result.IsSuccess(&mut ok)?;
                        let mut status = Default::default();
                        result.WebErrorStatus(&mut status)?;
                        if !ok.as_bool()
                            && status != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED
                            && !fallback.url().is_ok_and(|url| is_offline(&url))
                        {
                            let _ = fallback.navigate(OFFLINE_URL.parse().unwrap());
                        }
                    }
                    Ok(())
                })),
                &mut 0,
            )
        })();
        if let Err(error) = install {
            eprintln!("PixelDoll offline fallback: {error}");
        }
        if let Err(error) = handle.navigate(live) {
            eprintln!("PixelDoll Studio navigation: {error}");
        }
    })
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn start_live_window(window: &WebviewWindow, live: Url) -> tauri::Result<()> {
    let handle = window.clone();
    window.with_webview(move |webview| {
        #[cfg(target_os = "linux")]
        install_gtk_recovery(webview.inner(), live.clone());
        #[cfg(target_os = "macos")]
        macos_recovery::install(&webview, live.clone());

        if let Err(error) = handle.navigate(live) {
            eprintln!("PixelDoll Studio navigation: {error}");
        }
    })
}

#[cfg(target_os = "linux")]
fn install_gtk_recovery(webview: webkit2gtk::WebView, live: Url) {
    use webkit2gtk::{
        LoadEvent, NetworkError, WebViewExt,
        gio::{IOErrorEnum, ResolverError},
        glib::{self, prelude::ObjectExt},
    };

    webview.connect_load_failed(move |webview, event, uri, error| {
        if event != LoadEvent::Started
            || !uri
                .parse::<Url>()
                .is_ok_and(|url| is_hosted_studio(&url, &live))
        {
            return false;
        }
        let transport_failed = error.matches(NetworkError::Transport)
            || matches!(
                error.kind::<IOErrorEnum>(),
                Some(
                    IOErrorEnum::TimedOut
                        | IOErrorEnum::HostNotFound
                        | IOErrorEnum::HostUnreachable
                        | IOErrorEnum::NetworkUnreachable
                        | IOErrorEnum::ConnectionRefused
                        | IOErrorEnum::BrokenPipe
                        | IOErrorEnum::NotConnected
                )
            )
            || matches!(
                error.kind::<ResolverError>(),
                Some(ResolverError::NotFound | ResolverError::TemporaryFailure)
            );
        if !transport_failed {
            return false;
        }

        // WebKit emits LoadEvent::Finished after this signal returns.
        let webview = webview.downgrade();
        glib::idle_add_local_once(move || {
            if let Some(webview) = webview.upgrade()
                && !webview.is_loading()
            {
                webview.load_uri(OFFLINE_URL);
            }
        });
        true
    });
}

#[cfg(target_os = "macos")]
mod macos_recovery {
    use super::{OFFLINE_URL, Url, is_hosted_studio};
    use objc2::{
        DefinedClass, MainThreadOnly, define_class,
        ffi::{OBJC_ASSOCIATION_RETAIN_NONATOMIC, objc_setAssociatedObject},
        msg_send,
        rc::{Retained, Weak},
        runtime::{AnyObject, NSObject, ProtocolObject, Sel},
    };
    use objc2_foundation::{
        MainThreadMarker, NSError, NSObjectProtocol, NSString, NSURL,
        NSURLErrorCannotConnectToHost, NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed,
        NSURLErrorDomain, NSURLErrorFailingURLErrorKey, NSURLErrorNetworkConnectionLost,
        NSURLErrorNotConnectedToInternet, NSURLErrorTimedOut, NSURLRequest,
    };
    use objc2_web_kit::{WKNavigation, WKNavigationDelegate, WKWebView};

    struct Recovery {
        original: Weak<AnyObject>,
        live: Url,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = Recovery]
        struct PixelDollNavigationDelegate;

        impl PixelDollNavigationDelegate {
            #[unsafe(method_id(forwardingTargetForSelector:))]
            fn forwarding_target(&self, _selector: Sel) -> Option<Retained<AnyObject>> {
                self.ivars().original.load()
            }
        }

        unsafe impl NSObjectProtocol for PixelDollNavigationDelegate {
            #[unsafe(method(respondsToSelector:))]
            fn responds_to_selector(&self, selector: Sel) -> bool {
                let responds: bool = unsafe { msg_send![super(self), respondsToSelector: selector] };
                responds || self.ivars().original.load().is_some_and(|original| unsafe {
                    msg_send![&*original, respondsToSelector: selector]
                })
            }
        }

        unsafe impl WKNavigationDelegate for PixelDollNavigationDelegate {
            #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
            fn did_fail_provisional_navigation(
                &self,
                webview: &WKWebView,
                _navigation: Option<&WKNavigation>,
                error: &NSError,
            ) {
                if !error.domain().isEqualToString(unsafe { NSURLErrorDomain })
                    || !matches!(
                        error.code(),
                        NSURLErrorTimedOut
                            | NSURLErrorCannotFindHost
                            | NSURLErrorCannotConnectToHost
                            | NSURLErrorNetworkConnectionLost
                            | NSURLErrorDNSLookupFailed
                            | NSURLErrorNotConnectedToInternet
                    )
                {
                    return;
                }
                let failing_url = error
                    .userInfo()
                    .objectForKey(unsafe { NSURLErrorFailingURLErrorKey })
                    .and_then(|value| value.downcast::<NSURL>().ok())
                    .and_then(|value| value.absoluteString())
                    .and_then(|value| value.to_string().parse::<Url>().ok());
                if failing_url.is_some_and(|url| is_hosted_studio(&url, &self.ivars().live)) {
                    let offline = NSURL::URLWithString(&NSString::from_str(OFFLINE_URL))
                        .expect("valid offline URL");
                    let request = NSURLRequest::requestWithURL(&offline);
                    if unsafe { webview.loadRequest(&request) }.is_none() {
                        eprintln!("PixelDoll offline fallback: WKWebView rejected the request");
                    }
                }
            }
        }
    );

    pub(super) fn install(webview: &tauri::webview::PlatformWebview, live: Url) {
        static DELEGATE_KEY: u8 = 0;
        let mtm = MainThreadMarker::new().expect("Tauri webview callback runs on the main thread");
        // Tauri 2.12.7 exposes Wry's live WKWebView pointer on the main thread.
        let webview = unsafe { &*webview.inner().cast::<WKWebView>() };
        let Some(original) = (unsafe { webview.navigationDelegate() }) else {
            eprintln!("PixelDoll offline fallback: WKWebView has no navigation delegate");
            return;
        };
        let original: &AnyObject = original.as_ref();
        let delegate = mtm
            .alloc::<PixelDollNavigationDelegate>()
            .set_ivars(Recovery {
                original: Weak::new(original),
                live,
            });
        let delegate: Retained<PixelDollNavigationDelegate> =
            unsafe { msg_send![super(delegate), init] };
        // WebKit holds its delegate weakly. Tie our proxy to Wry's delegate
        // so navigation policy, downloads, and page-load callbacks keep running.
        unsafe {
            objc_setAssociatedObject(
                std::ptr::from_ref(original).cast_mut(),
                std::ptr::from_ref(&DELEGATE_KEY).cast(),
                Retained::as_ptr(&delegate).cast_mut().cast(),
                OBJC_ASSOCIATION_RETAIN_NONATOMIC,
            );
            webview.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        }
    }
}

#[tauri::command]
fn desktop_take_ai_apps_request(request: tauri::State<'_, AiAppsRequest>) -> bool {
    request.0.swap(false, Ordering::AcqRel)
}

fn open_ai_apps(app: &AppHandle) -> Result<(), &'static str> {
    let window = app.get_webview_window(MAIN).ok_or("window_unavailable")?;
    // Keep the request until Studio claims it, even if the tray click precedes page startup.
    app.state::<AiAppsRequest>()
        .0
        .store(true, Ordering::Release);
    show_main(&window).map_err(|_| "window_unavailable")?;
    if let Err(error) = window.emit_to(EventTarget::webview(MAIN), "pixeldoll-open-ai-apps", ()) {
        eprintln!("PixelDoll AI apps navigation: {error}");
    }
    Ok(())
}

fn ai_access_enabled() -> Option<bool> {
    match pixeldoll_mcp::is_enabled() {
        Ok(enabled) => Some(enabled),
        Err(error) => {
            eprintln!("PixelDoll AI access status: {error}");
            None
        }
    }
}

fn ai_access_changed(app: &AppHandle, enabled: bool) {
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if let Some(item) = handle.try_state::<AiAccessTray>()
            && let Err(error) = item.0.set_enabled(enabled)
        {
            eprintln!("PixelDoll AI access tray: {error}");
        }
        if let Err(error) = handle.emit_to(
            EventTarget::webview(MAIN),
            "pixeldoll-ai-access-changed",
            enabled,
        ) {
            eprintln!("PixelDoll AI access status: {error}");
        }
    }) {
        eprintln!("PixelDoll AI access notification: {error}");
    }
}

async fn turn_off_ai_access(app: AppHandle) {
    if let Err(error) = commands::set_ai_access(app.clone(), None).await {
        eprintln!("PixelDoll could not revoke AI access: {error}");
        app.dialog()
            .message(i18n::current(&app).text(Text::TurnOffAiAccessFailed))
            .title("PixelDoll Desktop")
            .kind(MessageDialogKind::Error)
            .show(|_| {});
    }
}

fn open_product_link(url: &Url) {
    if (url.scheme() == "mailto"
        || (url.scheme() == "https" && url.username().is_empty() && url.password().is_none()))
        && let Err(error) = open::that_detached(url.as_str())
    {
        eprintln!("PixelDoll browser: {error}");
    }
}

fn create_tray(app: &App) -> tauri::Result<()> {
    let product = &app.package_info().name;
    let locale = i18n::current(app.handle());
    let reopen_item = MenuItem::with_id(app, "reopen", product, true, None::<&str>)?;
    let ai_apps = MenuItem::with_id(
        app,
        "ai-apps",
        locale.text(Text::AiApps),
        true,
        None::<&str>,
    )?;
    let ai_off = MenuItem::with_id(
        app,
        "ai-off",
        locale.text(Text::TurnOffAiAccess),
        // Keep revoke available if the access marker cannot be read.
        ai_access_enabled().unwrap_or(true),
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", locale.text(Text::Quit), true, None::<&str>)?;
    // Windows uninstalls from Settings > Apps; macOS and Linux have no uninstaller of their own.
    let uninstall_item = if cfg!(windows) {
        None
    } else {
        Some(MenuItem::with_id(
            app,
            "uninstall",
            locale.text(Text::UninstallMenu),
            true,
            None::<&str>,
        )?)
    };
    let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> =
        vec![&reopen_item, &ai_apps, &ai_off];
    if let Some(item) = &uninstall_item {
        items.push(item);
    }
    items.push(&quit_item);
    let menu = Menu::with_items(app, &items)?;
    app.state::<i18n::Language>().attach_tray(i18n::TrayText {
        ai_apps: ai_apps.clone(),
        ai_off: ai_off.clone(),
        uninstall: uninstall_item.clone(),
        quit: quit_item.clone(),
    });
    let mut tray = TrayIconBuilder::with_id("pixeldoll");
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.tooltip(product)
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "linux"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => request_quit(app),
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            "uninstall" => uninstall::ask(app),
            "reopen" => reopen(app),
            "ai-apps" => {
                if let Err(error) = open_ai_apps(app) {
                    eprintln!("PixelDoll AI apps window: {error}");
                }
            }
            "ai-off" => {
                tauri::async_runtime::spawn(turn_off_ai_access(app.clone()));
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                reopen(tray.app_handle());
            }
        })
        .build(app)?;
    app.manage(AiAccessTray(ai_off));
    Ok(())
}

/// Whether closing the window can leave PixelDoll in a tray the owner can see. A desktop without a status notifier host,
/// such as GNOME without the AppIndicator extension, shows no tray, so closing the window quits instead of hiding it.
fn tray_shown(app: &AppHandle) -> bool {
    app.tray_by_id("pixeldoll").is_some() && status_notifier_host()
}

#[cfg(target_os = "linux")]
fn status_notifier_host() -> bool {
    use webkit2gtk::{
        gio,
        glib::{Variant, prelude::ToVariant},
    };

    let Ok(bus) = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE) else {
        return false;
    };
    // A watcher can outlive the panel that hosts the icons, so ask it whether a host is registered right now. With no
    // watcher at all the call fails, which also means no tray.
    bus.call_sync(
        Some("org.kde.StatusNotifierWatcher"),
        "/StatusNotifierWatcher",
        "org.freedesktop.DBus.Properties",
        "Get",
        Some(
            &(
                "org.kde.StatusNotifierWatcher",
                "IsStatusNotifierHostRegistered",
            )
                .to_variant(),
        ),
        None,
        gio::DBusCallFlags::NO_AUTO_START,
        1000,
        gio::Cancellable::NONE,
    )
    .ok()
    .and_then(|reply| reply.get::<(Variant,)>())
    .and_then(|(value,)| value.get::<bool>())
    .unwrap_or(false)
}

#[cfg(not(target_os = "linux"))]
fn status_notifier_host() -> bool {
    true
}

fn reopen(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    if let Err(error) = show_main(&window) {
        eprintln!("PixelDoll window: {error}");
    }
}

fn show_main(window: &WebviewWindow) -> tauri::Result<()> {
    if window.url().is_ok_and(|url| is_offline(&url))
        && let Ok(Some(live)) = live_studio_url()
        && let Err(error) = window.navigate(live)
    {
        eprintln!("PixelDoll Studio retry: {error}");
    }
    show(window)
}

fn show(window: &WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    window.unminimize()?;
    window.set_focus()
}
