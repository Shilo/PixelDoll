use crate::i18n::Text;
use pixeldoll_mcp::{BridgeError, Broker, Call, RENDERER_ABI, RENDERER_ABI_MIN};
use pixeldoll_registration::Registration;
use serde_json::Value;
#[cfg(feature = "test-isolation")]
use std::path::PathBuf;
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State, WebviewWindow, async_runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tokio::sync::{Mutex as AsyncMutex, watch};

pub struct Desktop {
    broker: Option<Arc<Broker>>,
    spending: Arc<crate::spending::Spending>,
    polling: AsyncMutex<()>,
    renderer: watch::Sender<u64>,
    fallback_fence: Mutex<Option<(u64, Instant)>>,
    registration: Option<Arc<Mutex<Registration>>>,
    pub(super) confirmation: AsyncMutex<Option<Instant>>,
    consent_revision: Arc<Mutex<u64>>,
}

#[tauri::command]
pub fn desktop_build(app: AppHandle) -> Value {
    let desktop = app.try_state::<Desktop>();
    serde_json::json!({
        "version": app.package_info().version.to_string(),
        "platform": format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
        "rendererAbi": RENDERER_ABI_MIN,
        "rendererAbiMin": RENDERER_ABI_MIN,
        "rendererAbiMax": RENDERER_ABI,
        "rendererGeneration": desktop.as_ref().map(|state| state.renderer_generation().to_string()),
        "brokerAvailable": desktop.is_some_and(|state| state.broker_available()),
        "rendererReloadFence": true,
        "rendererFeatures": ["reload-fence", "spending-policy", "hosted-ai-settings", "native-locale"],
        "nativeUpdater": crate::native_update::enabled(&app),
        "testIsolation": cfg!(feature = "test-isolation")
    })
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
        let _confirmation = self.confirmation.try_lock().map_err(|_| "update_busy")?;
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
        Ok(Self {
            broker,
            spending: Arc::new(spending),
            polling: AsyncMutex::new(()),
            renderer: watch::channel(0).0,
            fallback_fence: Mutex::new(None),
            registration,
            confirmation: AsyncMutex::new(None),
            consent_revision: Arc::new(Mutex::new(0)),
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

    pub(super) async fn set_enabled(
        &self,
        allow_revision: Option<u64>,
    ) -> Result<(), &'static str> {
        let broker = self.broker.clone();
        let consent_revision = Arc::clone(&self.consent_revision);
        async_runtime::spawn_blocking(move || {
            let mut revision = consent_revision
                .lock()
                .map_err(|_| "connection_unavailable")?;
            if let Some(expected) = allow_revision
                && expected != *revision
            {
                return Err("connection_busy");
            }
            let enabled = allow_revision.is_some();
            if !enabled {
                // An offline or in-app revoke supersedes any enable prompt already open.
                *revision = revision.wrapping_add(1);
            }
            match &broker {
                Some(broker) => broker.set_enabled(enabled),
                None if !enabled => pixeldoll_mcp::set_enabled(false),
                None => return Err("connection_unavailable"),
            }
            .map_err(|_| "connection_unavailable")
        })
        .await
        .map_err(|_| "connection_unavailable")?
    }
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
    if !std::env::current_exe()?
        .canonicalize()?
        .starts_with(&canonical_root)
    {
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

fn registration() -> Result<Registration, Box<dyn std::error::Error>> {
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

pub(super) async fn confirm(
    state: &Desktop,
    last_prompt: &mut Option<Instant>,
    window: &WebviewWindow,
    message: String,
    action: &str,
) -> Result<(), &'static str> {
    // The test fixture drives registration through the app commands without OS UI.
    if cfg!(feature = "test-isolation") && crate::live_studio_url().is_ok_and(|url| url.is_none()) {
        return Ok(());
    }
    if window.label() != crate::MAIN || !window.is_focused().unwrap_or(false) {
        return Err("window_not_focused");
    }
    if last_prompt.is_some_and(|last| last.elapsed() < Duration::from_secs(2)) {
        return Err("connection_busy");
    }
    let generation = state.renderer_generation();
    let (answer, received) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .message(message)
        .title("PixelDoll Desktop")
        .parent(window)
        .buttons(MessageDialogButtons::OkCancelCustom(
            action.into(),
            crate::i18n::current(window.app_handle())
                .text(crate::i18n::Text::Cancel)
                .into(),
        ))
        .show(move |approved| {
            let _ = answer.send(approved);
        });
    let approved = received.await.unwrap_or(false);
    *last_prompt = Some(Instant::now());
    if approved && state.renderer_generation() == generation {
        Ok(())
    } else {
        Err("user_cancelled")
    }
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
            Action::Status | Action::Settings { .. } => {}
            Action::Request { .. } | Action::Verify { .. } if current && session_active() => {}
            Action::Manual { .. } if current => {}
            Action::Manual { .. } => return Err("spending_invalid_request"),
            Action::Cancel { .. } | Action::Settle { .. } | Action::Reset { .. } if current => {}
            _ => return Err("spending_unavailable"),
        }
        spending.dispatch(
            action,
            session.as_deref(),
            Some(*generation),
            session_active,
        )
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
    if !enabled {
        return state.set_enabled(None).await;
    }
    if !state.broker_available() {
        return Err("connection_unavailable");
    }
    let mut operation = state
        .confirmation
        .try_lock()
        .map_err(|_| "connection_busy")?;
    let revision = *state
        .consent_revision
        .lock()
        .map_err(|_| "connection_unavailable")?;
    let locale = crate::i18n::current(window.app_handle());
    confirm(
        &state,
        &mut operation,
        &window,
        locale.text(Text::AllowAccessPrompt).into(),
        locale.text(Text::AllowAccess),
    )
    .await?;
    state.set_enabled(Some(revision)).await
}

#[tauri::command]
pub async fn desktop_register_client(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    client_id: String,
    add: bool,
) -> Result<Value, &'static str> {
    let mut operation = state
        .confirmation
        .try_lock()
        .map_err(|_| "connection_busy")?;
    let change = register_action(&state, move |registration| {
        registration.prepare_client(&client_id, add)
    })
    .await?;
    let locale = crate::i18n::current(window.app_handle());
    let (prompt, action) = if add {
        (Text::AddSetupPrompt, Text::Add)
    } else {
        (Text::RemoveSetupPrompt, Text::Remove)
    };
    let mut message = locale.format(prompt, "{name}", &change.name);
    message.push('\n');
    for path in &change.config_paths {
        message.push_str(&format!("\n{}", path.display()));
    }
    confirm(
        &state,
        &mut operation,
        &window,
        message,
        locale.text(action),
    )
    .await?;
    register_action(&state, move |registration| {
        let outcome = registration.apply_client(&change)?;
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
