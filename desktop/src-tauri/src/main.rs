#![cfg_attr(windows, windows_subsystem = "windows")]

mod commands;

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
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    utils::config::BackgroundThrottlingPolicy,
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent},
};

const MAIN: &str = "main";
const HIDDEN_ARG: &str = "--mcp-hidden";
const UNREGISTER_ARG: &str = "--mcp-unregister";

fn main() {
    let context = tauri::generate_context!();
    let expected_identifier = if cfg!(feature = "test-isolation") {
        "app.pixeldoll.desktop-test"
    } else {
        "app.pixeldoll.desktop"
    };
    assert_eq!(context.config().identifier, expected_identifier);

    if std::env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == UNREGISTER_ARG)
    {
        if let Err(error) = commands::unregister() {
            eprintln!("PixelDoll cleanup: {error}");
            std::process::exit(1);
        }
        return;
    }
    let hidden = std::env::args_os().skip(1).any(|arg| arg == HIDDEN_ARG);

    let show_on_start = Arc::new(AtomicBool::new(!hidden));
    let show_on_duplicate = Arc::clone(&show_on_start);
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(move |app, args, _| {
            if !args.iter().skip(1).any(|arg| arg == HIDDEN_ARG) {
                show_on_duplicate.store(true, Ordering::Relaxed);
                reopen(app);
            }
        }))
        .invoke_handler(tauri::generate_handler![
            commands::desktop_build,
            commands::desktop_next,
            commands::desktop_reply,
            commands::desktop_show,
            commands::desktop_clients,
            commands::desktop_enabled,
            commands::desktop_session_active,
            commands::desktop_set_enabled,
            commands::desktop_register_client,
            commands::desktop_setup
        ])
        .setup(move |app| {
            #[cfg(all(windows, feature = "test-isolation"))]
            eprintln!("Isolated Studio: claiming profile");
            app.manage(own_profile(app)?);
            #[cfg(all(windows, feature = "test-isolation"))]
            eprintln!("Isolated Studio: starting MCP IPC");
            app.manage(commands::Desktop::start()?);
            #[cfg(all(windows, feature = "test-isolation"))]
            eprintln!("Isolated Studio: creating tray");
            create_tray(app)?;
            #[cfg(all(windows, feature = "test-isolation"))]
            eprintln!("Isolated Studio: creating WebView2 window");
            let window = create_window(app)?;
            #[cfg(all(windows, feature = "test-isolation"))]
            eprintln!("Isolated Studio: WebView2 window created");
            if show_on_start.load(Ordering::Relaxed) {
                show(&window)?;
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
                match window.hide() {
                    Ok(()) => api.prevent_close(),
                    Err(error) => eprintln!("PixelDoll window: {error}"),
                }
            }
        })
        .build(context)
        .expect("Start PixelDoll desktop");

    app.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            reopen(_app);
        }
    });
}

fn own_profile(app: &App) -> Result<std::fs::File, Box<dyn std::error::Error>> {
    #[cfg(feature = "test-isolation")]
    let state = commands::test_root()?;
    #[cfg(not(feature = "test-isolation"))]
    let state = app.path().app_local_data_dir()?;
    #[cfg(feature = "test-isolation")]
    let _ = app;
    std::fs::create_dir_all(&state)?;
    // The window mutex is logon-scoped on Windows. The profile is shared across the user's logons.
    let lock = std::fs::File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(state.join("profile.lock"))?;
    lock.try_lock()
        .map_err(|_| std::io::Error::other("PixelDoll's library is in use by another session."))?;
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

    // Elevated WebView2 hosts ignore WEBVIEW2_* overrides. Keep Wry's defaults
    // when supplying the isolated debugger and rejecting proxy via the API.
    Ok(Some(format!(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
         --autoplay-policy=no-user-gesture-required \
         --remote-debugging-port={debug} --remote-debugging-address=127.0.0.1 \
         --proxy-server=http://127.0.0.1:{proxy} \
         --proxy-bypass-list=<-loopback>;tauri.localhost;ipc.localhost \
         --disable-background-networking --disable-quic"
    )))
}

fn create_window(app: &App) -> Result<WebviewWindow, Box<dyn std::error::Error>> {
    #[cfg(not(target_os = "macos"))]
    let window = {
        #[cfg(feature = "test-isolation")]
        let profile = commands::test_profile()?;
        #[cfg(not(feature = "test-isolation"))]
        let profile = app.path().app_local_data_dir()?.join("webview");
        WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
            .data_directory(profile)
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
        WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
            .data_store_identifier(identifier)
    };
    #[cfg(all(windows, feature = "test-isolation"))]
    let window = if let Some(args) = test_webview_args()? {
        window.additional_browser_args(&args)
    } else {
        window
    };
    let downloads = Mutex::new(HashMap::new());
    Ok(window
        .title(&app.package_info().name)
        .inner_size(1120.0, 760.0)
        .visible(false)
        .disable_drag_drop_handler()
        .use_https_scheme(false)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .on_navigation(|url| {
            if is_studio_origin(url) {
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

fn is_studio_origin(url: &Url) -> bool {
    if url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let origin = (url.scheme(), url.host_str());
    if cfg!(windows) {
        origin == ("http", Some("tauri.localhost"))
    } else {
        origin == ("tauri", Some("localhost"))
    }
}

fn open_product_link(url: &Url) {
    if url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some("pixeldoll.app" | "pixellab.ai" | "www.pixellab.ai" | "github.com")
        )
        && let Err(error) = open::that_detached(url.as_str())
    {
        eprintln!("PixelDoll browser: {error}");
    }
}

fn create_tray(app: &App) -> tauri::Result<()> {
    let product = &app.package_info().name;
    let reopen_item = MenuItem::with_id(app, "reopen", product, true, None::<&str>)?;
    let quit_text = PredefinedMenuItem::quit(app, None)?.text()?;
    let quit_item = MenuItem::with_id(app, "quit", quit_text, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&reopen_item, &quit_item])?;
    let icon = app
        .default_window_icon()
        .expect("Bundled PixelDoll icon")
        .clone();

    TrayIconBuilder::with_id("pixeldoll")
        .icon(icon)
        .tooltip(product)
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "linux"))
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => app.exit(0),
            "reopen" => reopen(app),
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
    Ok(())
}

fn reopen(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN)
        && let Err(error) = show(&window)
    {
        eprintln!("PixelDoll window: {error}");
    }
}

fn show(window: &WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    window.unminimize()?;
    window.set_focus()
}
