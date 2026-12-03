use pixeldoll_mcp::{BridgeError, Broker, Call, RENDERER_ABI, RENDERER_ABI_MIN};
use pixeldoll_registration::Registration;
use serde_json::Value;
#[cfg(feature = "test-isolation")]
use std::path::PathBuf;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager, State, WebviewWindow, async_runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tokio::sync::{Mutex as AsyncMutex, watch};

pub struct Desktop {
    broker: Arc<Broker>,
    spending: Arc<crate::spending::Spending>,
    polling: AsyncMutex<()>,
    renderer: watch::Sender<u64>,
    registration: Arc<Mutex<Registration>>,
    confirmation: AsyncMutex<()>,
    pub(crate) settings_window: AsyncMutex<()>,
}

#[tauri::command]
pub fn desktop_build(app: AppHandle) -> Value {
    let generation = app
        .try_state::<Desktop>()
        .map(|state| state.renderer.borrow().to_string());
    serde_json::json!({
        "version": app.package_info().version.to_string(),
        "platform": format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
        "rendererAbi": RENDERER_ABI_MIN,
        "rendererAbiMin": RENDERER_ABI_MIN,
        "rendererAbiMax": RENDERER_ABI,
        "rendererGeneration": generation,
        "brokerAvailable": generation.is_some(),
        "rendererReloadFence": true,
        "rendererFeatures": ["reload-fence", "spending-policy"],
        "nativeUpdater": crate::native_update::enabled(&app),
        "testIsolation": cfg!(feature = "test-isolation")
    })
}

impl Desktop {
    pub(super) fn with_idle_restart<T>(
        &self,
        generation: u64,
        restart: impl FnOnce() -> Result<T, &'static str>,
    ) -> Result<T, &'static str> {
        let _confirmation = self.confirmation.try_lock().map_err(|_| "update_busy")?;
        let _registration = self.registration.try_lock().map_err(|_| "update_busy")?;
        self.broker.with_idle_restart(generation, restart)
    }

    pub fn start(app: &AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        let registration = registration()?;
        #[cfg(feature = "test-isolation")]
        let spending_root = {
            let _ = app;
            test_root()?
        };
        #[cfg(not(feature = "test-isolation"))]
        let spending_root = app.path().app_local_data_dir()?;
        let spending = crate::spending::Spending::new(spending_root.join("spending-v1.json"));
        let broker = async_runtime::block_on(async { Broker::new() })?;
        Ok(Self {
            broker: Arc::new(broker),
            spending: Arc::new(spending),
            polling: AsyncMutex::new(()),
            renderer: watch::channel(0).0,
            registration: Arc::new(Mutex::new(registration)),
            confirmation: AsyncMutex::new(()),
            settings_window: AsyncMutex::new(()),
        })
    }

    pub fn renderer_loading(&self) {
        self.renderer.send_modify(|revision| {
            *revision = revision.wrapping_add(1);
            self.broker.renderer_loading(*revision);
        });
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
    let mut renderer = state.renderer.subscribe();
    let generation = *renderer.borrow_and_update();
    let _poll = state.polling.lock().await;
    if renderer_generation != generation.to_string() {
        return Err(BridgeError::Disconnected);
    }
    state.broker.renderer_ready(generation, abi, catalog)?;
    tokio::select! {
        biased;
        _ = renderer.changed() => Err(BridgeError::Disconnected),
        call = tokio::time::timeout(Duration::from_secs(20), state.broker.next(generation)) => Ok(call.unwrap_or(None)),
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
    state.broker.fence_reload(generation, pending)
}

#[tauri::command]
pub async fn desktop_reply(
    state: State<'_, Desktop>,
    id: String,
    value: Value,
) -> Result<(), BridgeError> {
    match state.broker.reply(&id, value).await {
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
        return crate::show_settings(window.app_handle())
            .await
            .map_err(|_| "window_unavailable");
    }
    crate::show(&window).map_err(|_| "window_unavailable")
}

async fn confirm(
    window: &WebviewWindow,
    message: String,
    action: &str,
) -> Result<(), &'static str> {
    // The test fixture drives registration through the app commands without OS UI.
    if cfg!(feature = "test-isolation") && crate::live_studio_url().is_ok_and(|url| url.is_none()) {
        return Ok(());
    }
    if window.label() != crate::SETTINGS {
        return Err("settings_window_required");
    }
    let (answer, received) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .message(message)
        .title("PixelDoll Desktop")
        .parent(window)
        .buttons(MessageDialogButtons::OkCancelCustom(
            action.into(),
            "Cancel".into(),
        ))
        .show(move |approved| {
            let _ = answer.send(approved);
        });
    if received.await.unwrap_or(false) {
        Ok(())
    } else {
        Err("user_cancelled")
    }
}

async fn register_action<T: Send + 'static>(
    state: &Desktop,
    action: impl FnOnce(&Registration, &Broker) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, &'static str> {
    let registration = Arc::clone(&state.registration);
    let broker = Arc::clone(&state.broker);
    async_runtime::spawn_blocking(move || {
        let registration = registration
            .lock()
            .map_err(|_| "registration_unavailable")?;
        action(&registration, &broker)
    })
    .await
    .map_err(|_| "registration_unavailable")?
}

#[tauri::command]
pub async fn desktop_clients(state: State<'_, Desktop>) -> Result<Value, &'static str> {
    register_action(&state, |registration, _| {
        serde_json::to_value(registration.detect()).map_err(|_| "registration_unavailable")
    })
    .await
}

#[tauri::command]
pub async fn desktop_enabled(state: State<'_, Desktop>) -> Result<bool, &'static str> {
    register_action(&state, |_, _| {
        pixeldoll_mcp::is_enabled().map_err(|_| "connection_unavailable")
    })
    .await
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
    let local = window.label() == crate::SETTINGS;
    let main = window.label() == crate::MAIN;
    let renderer = state.renderer.clone();
    let broker = Arc::clone(&state.broker);
    let spending = Arc::clone(&state.spending);
    async_runtime::spawn_blocking(move || {
        let generation = renderer.borrow();
        let current = renderer_generation.as_deref() == Some(generation.to_string().as_str());
        let session_active = || {
            session
                .as_deref()
                .is_some_and(|id| broker.session_is_active(id))
        };
        match &action {
            Action::Status if main || local => {}
            Action::Settings { .. } if local => {}
            Action::Request { .. } | Action::Verify { .. }
                if main && current && session_active() => {}
            Action::Manual { .. } if main && current => {}
            Action::Manual { .. } => return Err("spending_invalid_request"),
            Action::Cancel { .. } | Action::Settle { .. } | Action::Reset { .. }
                if main && current => {}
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
    state.broker.session_is_active(&session)
}

#[tauri::command]
pub async fn desktop_set_enabled(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    enabled: bool,
) -> Result<(), &'static str> {
    if window.label() != crate::SETTINGS
        && !(cfg!(feature = "test-isolation")
            && crate::live_studio_url().is_ok_and(|url| url.is_none()))
    {
        return Err("settings_window_required");
    }
    let _operation = state
        .confirmation
        .try_lock()
        .map_err(|_| "connection_busy")?;
    if enabled {
        confirm(
            &window,
            "Allow AI apps on this device to read and edit your PixelDoll library?".into(),
            "Allow access",
        )
        .await?;
    }
    register_action(&state, move |_, broker| {
        broker
            .set_enabled(enabled)
            .map_err(|_| "connection_unavailable")
    })
    .await
}

#[tauri::command]
pub async fn desktop_register_client(
    window: WebviewWindow,
    state: State<'_, Desktop>,
    client_id: String,
    add: bool,
) -> Result<Value, &'static str> {
    let _operation = state
        .confirmation
        .try_lock()
        .map_err(|_| "connection_busy")?;
    let selected = client_id.clone();
    let name = register_action(&state, move |registration, _| {
        registration
            .detect()
            .into_iter()
            .find(|row| row.id == selected)
            .map(|row| row.name)
            .ok_or("client_not_found")
    })
    .await?;
    let action = if add { "Add" } else { "Remove" };
    confirm(
        &window,
        format!("{action} PixelDoll setup for {name}?"),
        action,
    )
    .await?;
    register_action(&state, move |registration, _| {
        let outcome = if add {
            registration.add_client(&client_id)
        } else {
            registration.remove_client(&client_id)
        }?;
        serde_json::to_value(outcome).map_err(|_| "registration_unavailable")
    })
    .await
}

#[tauri::command]
pub async fn desktop_setup(
    state: State<'_, Desktop>,
    client_id: String,
) -> Result<String, &'static str> {
    register_action(&state, move |registration, _| {
        registration.setup(&client_id).ok_or("setup_unavailable")
    })
    .await
}
