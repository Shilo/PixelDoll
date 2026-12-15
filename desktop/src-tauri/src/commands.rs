use pixeldoll_mcp::{BridgeError, Broker, Call, RENDERER_ABI, RENDERER_FEATURES};
use pixeldoll_registration::{Registration, Status};
use serde_json::Value;
#[cfg(feature = "test-isolation")]
use std::path::PathBuf;
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, EventTarget, Manager, State, WebviewWindow, async_runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio::sync::{Mutex as AsyncMutex, watch};

pub struct Desktop {
    broker: Option<Arc<Broker>>,
    spending: Arc<crate::spending::Spending>,
    polling: AsyncMutex<()>,
    renderer: watch::Sender<u64>,
    close: Mutex<WindowClose>,
    fallback_fence: Mutex<Option<(u64, Instant)>>,
    registration: Option<Arc<Mutex<Registration>>>,
    consent_revision: Mutex<u64>,
}

#[derive(Default)]
struct WindowClose {
    last_id: u64,
    pending: Option<CloseRequest>,
    /// The renderer generation whose page listens for close requests.
    listener: Option<u64>,
    prompting: bool,
}

struct CloseRequest {
    id: u64,
    generation: u64,
    deadline: Instant,
    /// Studio saved and the quit went ahead. Every accepted quit ends in an exit, which an uninstall started meanwhile
    /// relies on; a quit path that accepts and then stays open would let that uninstall act on unsaved work.
    accepted: bool,
}

const CLOSE_TIMEOUT: Duration = Duration::from_secs(8);

#[tauri::command]
pub fn desktop_build(app: AppHandle) -> Value {
    let desktop = app.try_state::<Desktop>();
    serde_json::json!({
        "version": app.package_info().version.to_string(),
        "platform": format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
        "rendererAbiMin": RENDERER_ABI,
        "rendererAbiMax": RENDERER_ABI,
        "rendererGeneration": desktop.as_ref().map(|state| state.renderer_generation().to_string()),
        "brokerAvailable": desktop.is_some_and(|state| state.broker_available()),
        "rendererFeatures": RENDERER_FEATURES,
        "nativeUpdater": crate::native_update::enabled(&app),
        "testIsolation": cfg!(feature = "test-isolation")
    })
}

/// Lists `confirm_request` only for the AI apps whose owner lets them confirm in chat, and each app's tools by the
/// profile its owner chose. Without the journal, no chat confirmation and no chosen profiles.
fn sync_clients(spending: &crate::spending::Spending, broker: &Broker) {
    let clients = spending.chat_clients().unwrap_or_else(|error| {
        eprintln!("PixelDoll could not read which AI apps confirm in chat: {error}");
        Vec::new()
    });
    broker.set_chat_clients(clients);
    let profiles = spending.profiles().unwrap_or_else(|error| {
        eprintln!("PixelDoll could not read which tools each AI app lists: {error}");
        Vec::new()
    });
    broker.set_profiles(profiles);
}

/// Adds what Automatic resolved to for each AI app that has listed tools, so Settings can name it.
fn name_automatic_profiles(status: &mut Value, broker: &Broker) {
    let Some(clients) = status.get_mut("clients").and_then(Value::as_array_mut) else {
        return;
    };
    for client in clients {
        let automatic = client
            .get("name")
            .and_then(Value::as_str)
            .and_then(|name| broker.automatic_profile(name));
        if let Some(profile) = automatic {
            client["automatic"] = serde_json::to_value(profile).unwrap_or(Value::Null);
        }
    }
}

impl Desktop {
    pub(super) fn renderer_generation(&self) -> u64 {
        *self.renderer.borrow()
    }

    pub(super) fn broker_available(&self) -> bool {
        self.broker.is_some()
    }

    pub(super) fn with_idle_restart<T>(
        &self,
        generation: u64,
        restart: impl FnOnce() -> Result<T, &'static str>,
    ) -> Result<T, &'static str> {
        let _registration = self
            .registration
            .as_ref()
            .map(|registration| registration.try_lock())
            .transpose()
            .map_err(|_| "update_busy")?;
        if let Some(broker) = &self.broker {
            return broker.with_idle_restart(generation, restart);
        }
        let renderer = self.renderer.borrow();
        let fence = self.fallback_fence.lock().map_err(|_| "update_busy")?;
        if *renderer != generation
            || !fence
                .is_some_and(|(origin, deadline)| origin == generation && deadline > Instant::now())
        {
            return Err("update_busy");
        }
        restart()
    }

    pub fn start(app: &AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        #[cfg(feature = "test-isolation")]
        let spending_root = {
            let _ = app;
            test_root()?
        };
        #[cfg(not(feature = "test-isolation"))]
        let spending_root = app.path().app_local_data_dir()?;
        let spending = crate::spending::Spending::new(spending_root.join("spending-v1.json"));
        let registration = match registration() {
            Ok(registration) => Some(Arc::new(Mutex::new(registration))),
            Err(error) => {
                eprintln!("PixelDoll AI app configuration: {error}");
                None
            }
        };
        let broker = match async_runtime::block_on(async { Broker::new() }) {
            Ok(broker) => Some(Arc::new(broker)),
            Err(error) => {
                eprintln!("PixelDoll AI apps broker: {error}");
                None
            }
        };
        if let Some(broker) = &broker {
            sync_clients(&spending, broker);
        }
        Ok(Self {
            broker,
            spending: Arc::new(spending),
            polling: AsyncMutex::new(()),
            renderer: watch::channel(0).0,
            close: Mutex::default(),
            fallback_fence: Mutex::new(None),
            registration,
            consent_revision: Mutex::new(0),
        })
    }

    pub fn renderer_loading(&self) {
        self.renderer.send_modify(|revision| {
            *revision = revision.wrapping_add(1);
            if let Some(broker) = &self.broker {
                broker.renderer_loading(*revision);
            }
        });
    }

    pub(super) fn request_window_close(&self, app: &AppHandle) {
        let generation = self.renderer_generation();
        let id = {
            let mut close = self.close.lock().unwrap();
            if close.prompting
                || close
                    .pending
                    .as_ref()
                    .is_some_and(|request| request.accepted || request.generation == generation)
            {
                // A quit already under way, for example one waiting on an update install, takes an uninstall started
                // meanwhile with it rather than dropping it. Only the page that saved counts: after a reload the new page
                // never saved, so the uninstall is called off and the quit goes ahead as it would have.
                let accepted = close
                    .pending
                    .as_ref()
                    .filter(|request| request.accepted)
                    .map(|request| request.generation);
                drop(close);
                if accepted == Some(generation) {
                    crate::native_update::confirm_uninstall(app);
                } else if accepted.is_some() {
                    // An uninstall confirmed before the reload still goes ahead with the quit.
                    #[cfg(any(target_os = "linux", target_os = "macos"))]
                    if crate::uninstall::is_pending(app)
                        && !crate::uninstall::confirmed_or_call_off(app)
                    {
                        eprintln!(
                            "PixelDoll uninstall: called off, since the page that saved for this quit reloaded"
                        );
                    }
                }
                return;
            }
            // A page that never listens, such as one that failed to load, has no work to save and would never answer.
            if close.listener != Some(generation) {
                drop(close);
                crate::native_update::quit_without_studio(app);
                return;
            }
            close.last_id = close.last_id.wrapping_add(1);
            let id = close.last_id;
            close.pending = Some(CloseRequest {
                id,
                generation,
                deadline: Instant::now() + CLOSE_TIMEOUT,
                accepted: false,
            });
            id
        };
        let emitted = app.emit_to(
            EventTarget::webview(crate::MAIN),
            "pixeldoll-close-requested",
            serde_json::json!({
                "requestId": id.to_string(),
                "rendererGeneration": generation.to_string(),
            }),
        );
        let app = app.clone();
        async_runtime::spawn(async move {
            match emitted {
                Ok(()) => tokio::time::sleep(CLOSE_TIMEOUT).await,
                Err(error) => eprintln!("PixelDoll window close request: {error}"),
            }
            let state = app.state::<Desktop>();
            let expired = state
                .close
                .lock()
                .unwrap()
                .pending
                .take_if(|request| request.id == id && !request.accepted);
            if expired.is_some() {
                state.confirm_quit(&app, generation, crate::i18n::Text::CloseUnconfirmed);
            }
        });
    }

    /// Asks whether to quit a page that could not confirm its work is saved. The answer applies only to that page:
    /// after a reload the new page gets its own chance to save first.
    fn confirm_quit(&self, app: &AppHandle, generation: u64, text: crate::i18n::Text) {
        if self.renderer_generation() != generation {
            self.request_window_close(app);
            return;
        }
        {
            let mut close = self.close.lock().unwrap();
            if close.prompting {
                return;
            }
            close.prompting = true;
        }
        let window = app.get_webview_window(crate::MAIN);
        if let Some(window) = &window
            && let Err(error) = crate::show(window)
        {
            eprintln!("PixelDoll could not show the work blocking quit: {error}");
        }
        let locale = crate::i18n::current(app);
        let mut dialog = app
            .dialog()
            .message(locale.text(text))
            .title("PixelDoll Desktop")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                locale.text(crate::i18n::Text::QuitAnyway).into(),
                locale.text(crate::i18n::Text::KeepOpen).into(),
            ));
        if let Some(window) = &window {
            dialog = dialog.parent(window);
        }
        let app = app.clone();
        dialog.show(move |quit| {
            let state = app.state::<Desktop>();
            state.close.lock().unwrap().prompting = false;
            if !quit {
                #[cfg(any(target_os = "linux", target_os = "macos"))]
                crate::uninstall::cancel(&app);
                return;
            }
            if state.renderer_generation() == generation {
                crate::native_update::quit_without_studio(&app);
            } else {
                state.request_window_close(&app);
            }
        });
    }

    fn allow_revision(&self) -> Result<u64, &'static str> {
        self.consent_revision
            .lock()
            .map(|revision| *revision)
            .map_err(|_| "connection_unavailable")
    }

    fn set_enabled(
        &self,
        app: &AppHandle,
        allow_revision: Option<u64>,
    ) -> Result<(), &'static str> {
        let mut revision = self
            .consent_revision
            .lock()
            .map_err(|_| "connection_unavailable")?;
        if let Some(expected) = allow_revision
            && expected != *revision
        {
            return Err("connection_busy");
        }
        let enabled = allow_revision.is_some();
        if !enabled {
            // A revoke supersedes an enable that is waiting on a registration write.
            *revision = revision.wrapping_add(1);
        }
        match &self.broker {
            Some(broker) => broker.set_enabled(enabled),
            None if !enabled => pixeldoll_mcp::set_enabled(false),
            None => return Err("connection_unavailable"),
        }
        .map_err(|_| "connection_unavailable")?;
        crate::ai_access_changed(app, enabled);
        Ok(())
    }
}

#[tauri::command]
pub fn desktop_close_response(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    request_id: String,
    renderer_generation: String,
    ready: bool,
) -> Result<(), &'static str> {
    if window.label() != crate::MAIN {
        return Err("close_request_expired");
    }
    let generation = {
        let renderer = state.renderer.borrow();
        let mut close = state.close.lock().unwrap();
        let request = close
            .pending
            .as_mut()
            .filter(|request| {
                !request.accepted
                    && request.deadline > Instant::now()
                    && request.generation == *renderer
                    && request.id.to_string() == request_id
                    && request.generation.to_string() == renderer_generation
            })
            .ok_or("close_request_expired")?;
        let generation = request.generation;
        if ready {
            request.accepted = true;
        } else {
            close.pending = None;
        }
        generation
    };
    let app = window.app_handle();
    if ready {
        crate::native_update::quit(app);
    } else {
        state.confirm_quit(app, generation, crate::i18n::Text::CloseBusy);
    }
    Ok(())
}

/// Records that the current page listens for close requests and can save its work before quitting.
#[tauri::command]
pub fn desktop_close_listener(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    renderer_generation: String,
) -> Result<(), &'static str> {
    let renderer = state.renderer.borrow();
    if window.label() != crate::MAIN || renderer.to_string() != renderer_generation {
        return Err("close_request_expired");
    }
    state.close.lock().unwrap().listener = Some(*renderer);
    Ok(())
}

pub(super) async fn set_ai_access(
    app: AppHandle,
    allow_revision: Option<u64>,
) -> Result<(), &'static str> {
    async_runtime::spawn_blocking(move || app.state::<Desktop>().set_enabled(&app, allow_revision))
        .await
        .map_err(|_| "connection_unavailable")?
}

#[cfg(feature = "test-isolation")]
pub(crate) fn test_root() -> std::io::Result<PathBuf> {
    let root = std::env::var_os("PIXELDOLL_DESKTOP_TEST_ROOT")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_dir())
        .ok_or_else(|| {
            std::io::Error::other("Set PIXELDOLL_DESKTOP_TEST_ROOT to a fixture directory")
        })?;
    let canonical_root = root.canonicalize()?;
    let executable = std::env::current_exe()?.canonicalize()?;
    // The Debian updater rehearsal installs its package, which always puts the binary in /usr/bin. Its state still lives
    // under the fixture root.
    let packaged =
        cfg!(target_os = "linux") && executable.parent() == Some(std::path::Path::new("/usr/bin"));
    if !packaged && !executable.starts_with(&canonical_root) {
        return Err(std::io::Error::other(
            "Stage both isolated executables under the fixture root",
        ));
    }
    // On macOS a scratch directory under /tmp resolves through a system symlink.
    // The registration writer needs its actual path for ancestor checks.
    #[cfg(unix)]
    return Ok(canonical_root);
    #[cfg(windows)]
    Ok(root)
}

#[cfg(all(feature = "test-isolation", not(target_os = "macos")))]
pub fn test_profile() -> std::io::Result<PathBuf> {
    let root = test_root()?;
    let profile = root.join("webview");
    std::fs::create_dir_all(&profile)?;
    if profile.canonicalize()? != root.canonicalize()?.join("webview") {
        return Err(std::io::Error::other(
            "The webview profile must be inside the fixture root",
        ));
    }
    Ok(profile)
}

/// Whether this Mac copy runs from a place that does not last: a disk image, or a copy macOS translocated because it was
/// opened from Downloads. AI apps would be set up with a companion path that disappears, so they are not set up, and the
/// owner is asked to move PixelDoll to Applications.
#[cfg(all(target_os = "macos", not(feature = "test-isolation")))]
pub fn mac_install_is_temporary() -> bool {
    let Ok(executable) = std::env::current_exe() else {
        return false;
    };
    if executable
        .components()
        .any(|part| part.as_os_str() == "AppTranslocation")
    {
        return true;
    }
    let Ok(path) = std::ffi::CString::new(executable.as_os_str().as_encoded_bytes()) else {
        return false;
    };
    let mut volume = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: path is NUL-terminated and statfs writes only into the caller-owned buffer.
    if unsafe { libc::statfs(path.as_ptr(), volume.as_mut_ptr()) } != 0 {
        return false;
    }
    // SAFETY: statfs succeeded, so it initialized the buffer.
    let flags = unsafe { volume.assume_init() }.f_flags;
    flags & libc::MNT_RDONLY as u32 != 0
}

fn registration() -> Result<Registration, Box<dyn std::error::Error>> {
    #[cfg(all(target_os = "macos", not(feature = "test-isolation")))]
    if mac_install_is_temporary() {
        return Err(
            "PixelDoll runs from a disk image or a temporary copy. Move it to Applications first."
                .into(),
        );
    }
    let executable = std::env::current_exe()?;
    #[cfg(unix)]
    let executable = executable.canonicalize()?;
    let launcher =
        executable.with_file_name(format!("pixeldoll-mcp{}", std::env::consts::EXE_SUFFIX));
    #[cfg(feature = "test-isolation")]
    {
        let root = test_root()?;
        let state = root.join("mcp").join("registration");
        Ok(Registration::new(launcher, state).with_test_root(root))
    }
    #[cfg(not(feature = "test-isolation"))]
    {
        let state = pixeldoll_mcp::state_directory()?.join("registration");
        Ok(Registration::new(launcher, state))
    }
}

pub fn unregister() -> Result<(), Box<dyn std::error::Error>> {
    let registration = registration()?;
    registration.unregister().map_err(std::io::Error::other)?;
    Ok(())
}

#[tauri::command]
pub async fn desktop_next(
    state: State<'_, Desktop>,
    abi: u32,
    renderer_generation: String,
    catalog: Option<Value>,
) -> Result<Option<Call>, BridgeError> {
    let broker = state.broker.as_ref().ok_or(BridgeError::Transport)?;
    let mut renderer = state.renderer.subscribe();
    let generation = *renderer.borrow_and_update();
    let _poll = state.polling.lock().await;
    if renderer_generation != generation.to_string() {
        return Err(BridgeError::Disconnected);
    }
    broker.renderer_ready(generation, abi, catalog)?;
    tokio::select! {
        biased;
        _ = renderer.changed() => Err(BridgeError::Disconnected),
        call = tokio::time::timeout(Duration::from_secs(20), broker.next(generation)) => Ok(call.unwrap_or(None)),
    }
}

#[tauri::command]
pub async fn desktop_prepare_reload(
    state: State<'_, Desktop>,
    renderer_generation: String,
    pending: bool,
) -> Result<(), BridgeError> {
    let generation = renderer_generation
        .parse()
        .map_err(|_| BridgeError::InvalidMessage)?;
    if let Some(broker) = &state.broker {
        return broker.fence_reload(generation, pending);
    }
    let renderer = state.renderer.borrow();
    if *renderer != generation {
        return Err(BridgeError::Disconnected);
    }
    let mut fence = state
        .fallback_fence
        .lock()
        .map_err(|_| BridgeError::State)?;
    *fence = pending.then(|| (generation, Instant::now() + Duration::from_secs(45)));
    Ok(())
}

#[tauri::command]
pub async fn desktop_reply(
    state: State<'_, Desktop>,
    id: String,
    value: Value,
) -> Result<(), BridgeError> {
    let broker = state.broker.as_ref().ok_or(BridgeError::Transport)?;
    match broker.reply(&id, value).await {
        Err(BridgeError::UnknownCall) => Ok(()),
        result => result,
    }
}

/// Passes one notification from Studio to an AI app: to a running call of its, or to its connection. `false` when
/// there was nowhere to send it (the call has ended, the connection is closed, AI access is off) or the connection
/// has had as many as it takes for now. A notification is never a reply, so Studio does not send it again.
#[tauri::command]
pub async fn desktop_client_notify(
    state: State<'_, Desktop>,
    session: String,
    call: Option<String>,
    method: String,
    params: Option<Value>,
) -> Result<bool, BridgeError> {
    let broker = state.broker.as_ref().ok_or(BridgeError::Transport)?;
    match broker.client_notify(
        &session,
        call.as_deref(),
        &method,
        params.unwrap_or(Value::Null),
    ) {
        Ok(()) => Ok(true),
        Err(BridgeError::UnknownCall | BridgeError::Busy | BridgeError::Disabled) => Ok(false),
        Err(error) => Err(error),
    }
}

#[tauri::command]
pub async fn desktop_show(
    window: WebviewWindow,
    settings: Option<bool>,
) -> Result<(), &'static str> {
    if settings == Some(true) {
        return crate::open_ai_apps(window.app_handle());
    }
    crate::show(&window).map_err(|_| "window_unavailable")
}

async fn register_action<T: Send + 'static>(
    state: &Desktop,
    action: impl FnOnce(&Registration) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    let registration = state
        .registration
        .clone()
        .ok_or("registration_unavailable")?;
    async_runtime::spawn_blocking(move || {
        let registration = registration
            .lock()
            .map_err(|_| "registration_unavailable")?;
        action(&registration)
    })
    .await
    .map_err(|_| "registration_unavailable")?
}

#[tauri::command]
pub async fn desktop_clients(state: State<'_, Desktop>) -> Result<Value, &'static str> {
    register_action(&state, |registration| {
        serde_json::to_value(registration.detect()).map_err(|_| "registration_unavailable")
    })
    .await
}

#[tauri::command]
pub async fn desktop_enabled() -> Result<bool, &'static str> {
    async_runtime::spawn_blocking(pixeldoll_mcp::is_enabled)
        .await
        .map_err(|_| "connection_unavailable")?
        .map_err(|_| "connection_unavailable")
}

#[tauri::command]
pub async fn desktop_spending(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    action: crate::spending::Action,
    session: Option<String>,
    renderer_generation: Option<String>,
) -> Result<Value, &'static str> {
    use crate::spending::Action;
    if window.label() != crate::MAIN {
        return Err("spending_unavailable");
    }
    let renderer = state.renderer.clone();
    let broker = state.broker.clone();
    let spending = Arc::clone(&state.spending);
    async_runtime::spawn_blocking(move || {
        let generation = renderer.borrow();
        let current = renderer_generation.as_deref() == Some(generation.to_string().as_str());
        let session_active = || {
            session.as_deref().is_some_and(|id| {
                broker
                    .as_ref()
                    .is_some_and(|broker| broker.session_is_active(id))
            })
        };
        match &action {
            Action::Status
            | Action::Settings { .. }
            | Action::HostSettings { .. }
            | Action::ChatSettings { .. }
            | Action::NotifySettings { .. }
            | Action::Client { .. } => {}
            Action::Request { .. } | Action::Verify { .. } if current && session_active() => {}
            Action::Manual { .. } if current => {}
            Action::Manual { .. } => return Err("spending_invalid_request"),
            Action::Cancel { .. } | Action::Settle { .. } | Action::Reset { .. } if current => {}
            _ => return Err("spending_unavailable"),
        }
        let host_attested = |continuation: &str| {
            session.as_deref().is_some_and(|id| {
                broker
                    .as_ref()
                    .is_some_and(|broker| broker.take_host_answer(id, continuation))
            })
        };
        // Which AI apps may confirm in chat, and their profiles, change only through these, so the broker's listing follows them.
        let chat_changed = matches!(
            action,
            Action::Client { .. } | Action::Request { .. } | Action::Reset { .. }
        );
        let status = matches!(action, Action::Status);
        let mut result = spending.dispatch(
            action,
            session.as_deref(),
            Some(*generation),
            session_active,
            host_attested,
        );
        if chat_changed && let Some(broker) = &broker {
            sync_clients(&spending, broker);
        }
        if status && let (Ok(value), Some(broker)) = (&mut result, &broker) {
            name_automatic_profiles(value, broker);
        }
        result
    })
    .await
    .map_err(|_| "spending_unavailable")?
}

#[tauri::command]
pub fn desktop_session_active(state: State<'_, Desktop>, session: String) -> bool {
    state
        .broker
        .as_ref()
        .is_some_and(|broker| broker.session_is_active(&session))
}

#[tauri::command]
pub async fn desktop_set_enabled(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    enabled: bool,
) -> Result<(), &'static str> {
    if window.label() != crate::MAIN {
        return Err("window_unavailable");
    }
    let revision = enabled.then(|| state.allow_revision()).transpose()?;
    set_ai_access(window.app_handle().clone(), revision).await
}

#[tauri::command]
pub async fn desktop_register_client(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    client_id: String,
    add: bool,
) -> Result<Value, &'static str> {
    if window.label() != crate::MAIN {
        return Err("window_unavailable");
    }
    let app = window.app_handle().clone();
    // Client setup is still available if the broker could not start.
    let revision = (add && state.broker_available())
        .then(|| state.allow_revision())
        .transpose()?;
    register_action(&state, move |registration| {
        let change = registration.prepare_client(&client_id, add)?;
        let outcome = registration.apply_client(&change)?;
        if let Some(revision) = revision
            && outcome.row.status == Status::Connected
            && let Err(error) = app.state::<Desktop>().set_enabled(&app, Some(revision))
        {
            eprintln!("PixelDoll AI access after adding client setup: {error}");
            return Err("access_enable_failed");
        }
        serde_json::to_value(outcome).map_err(|_| "registration_unavailable")
    })
    .await
}

#[tauri::command]
pub async fn desktop_setup(
    state: State<'_, Desktop>,
    client_id: String,
) -> Result<String, &'static str> {
    register_action(&state, move |registration| {
        registration.setup(&client_id).ok_or("setup_unavailable")
    })
    .await
}
