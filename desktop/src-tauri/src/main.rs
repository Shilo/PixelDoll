#![cfg_attr(windows, windows_subsystem = "windows")]

mod commands;
mod native_update;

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
const SETTINGS: &str = "ai-settings";
#[cfg(not(feature = "test-isolation"))]
const LIVE_STUDIO: &str = "https://pixeldoll.app/desktop/";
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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(move |app, args, _| {
            if !args.iter().skip(1).any(|arg| arg == HIDDEN_ARG) {
                show_on_duplicate.store(true, Ordering::Relaxed);
                reopen(app);
            }
        }))
        .invoke_handler(tauri::generate_handler![
            commands::desktop_build,
            commands::desktop_next,
            commands::desktop_prepare_reload,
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
            native_update::start(app.handle());
            #[cfg(all(windows, feature = "test-isolation"))]
            eprintln!("Isolated Studio: starting MCP IPC");
            app.manage(commands::Desktop::start()?);
            #[cfg(all(windows, feature = "test-isolation"))]
            eprintln!("Isolated Studio: creating tray");
            create_tray(app)?;
            #[cfg(all(windows, feature = "test-isolation"))]
            eprintln!("Isolated Studio: creating WebView2 window");
            let live = live_studio_url()?;
            let window = create_window(app, live.as_ref())?;
            #[cfg(windows)]
            if let Some(url) = live {
                start_live_window(&window, url)?;
            }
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
                    && url.path() == "/desktop/"
                    && url.query().is_none()
                    && url.fragment().is_none()
            })
            .map(Some)
            .ok_or_else(|| std::io::Error::other("Expected a loopback desktop fixture URL"))
    }
    #[cfg(not(feature = "test-isolation"))]
    Ok(Some(LIVE_STUDIO.parse().expect("valid Studio URL")))
}

fn create_window(
    app: &App,
    live: Option<&Url>,
) -> Result<WebviewWindow, Box<dyn std::error::Error>> {
    let entry = match live {
        Some(url) => WebviewUrl::External(if cfg!(windows) {
            "about:blank".parse()?
        } else {
            url.clone()
        }),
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
        return (url.origin() == live.origin() && url.path().starts_with("/desktop/"))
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
                            && !fallback
                                .url()
                                .is_ok_and(|url| url.path() == "/offline.html")
                        {
                            let _ = fallback
                                .navigate("http://tauri.localhost/offline.html".parse().unwrap());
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

async fn show_settings(app: &AppHandle) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let desktop = app.state::<commands::Desktop>();
    let _opening = desktop.settings_window.lock().await;
    if let Some(window) = app.get_webview_window(SETTINGS) {
        return Ok(show(&window)?);
    }
    let window = WebviewWindowBuilder::new(app, SETTINGS, WebviewUrl::App("settings.html".into()));
    #[cfg(windows)]
    let window = {
        #[cfg(feature = "test-isolation")]
        let profile = commands::test_profile()?;
        #[cfg(not(feature = "test-isolation"))]
        let profile = app.path().app_local_data_dir()?.join("webview");
        let window = window.data_directory(profile).use_https_scheme(false);
        #[cfg(feature = "test-isolation")]
        let window = if let Some(args) = test_webview_args()? {
            window.additional_browser_args(&args)
        } else {
            window
        };
        window
    };
    let window = window
        .title("PixelDoll AI apps")
        .inner_size(540., 640.)
        .min_inner_size(360., 400.)
        .on_navigation(|url| {
            let local = if cfg!(windows) {
                ("http", Some("tauri.localhost"))
            } else {
                ("tauri", Some("localhost"))
            };
            (url.scheme(), url.host_str()) == local
                && url.port().is_none()
                && url.path() == "/settings.html"
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .build()?;
    Ok(show(&window)?)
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
    let ai_apps = MenuItem::with_id(app, "ai-apps", "AI apps", true, None::<&str>)?;
    let quit_text = PredefinedMenuItem::quit(app, None)?.text()?;
    let quit_item = MenuItem::with_id(app, "quit", quit_text, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&reopen_item, &ai_apps, &quit_item])?;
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
            "ai-apps" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = show_settings(&app).await {
                        eprintln!("PixelDoll AI apps window: {error}");
                    }
                });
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
    Ok(())
}

fn reopen(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN) else {
        return;
    };
    if window.url().is_ok_and(|url| url.path() == "/offline.html")
        && let Ok(Some(live)) = live_studio_url()
        && let Err(error) = window.navigate(live)
    {
        eprintln!("PixelDoll Studio retry: {error}");
    }
    if let Err(error) = show(&window) {
        eprintln!("PixelDoll window: {error}");
    }
}

fn show(window: &WebviewWindow) -> tauri::Result<()> {
    window.show()?;
    window.unminimize()?;
    window.set_focus()
}
