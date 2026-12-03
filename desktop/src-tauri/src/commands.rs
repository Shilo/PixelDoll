use pixeldoll_mcp::{BridgeError, Broker, Call};
use pixeldoll_registration::Registration;
use serde_json::Value;
#[cfg(feature = "test-isolation")]
use std::path::PathBuf;
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, State, WebviewWindow, async_runtime};
use tokio::sync::{Mutex as AsyncMutex, watch};

pub struct Desktop {
    broker: Arc<Broker>,
    polling: AsyncMutex<()>,
    renderer: watch::Sender<u64>,
    registration: Arc<Mutex<Registration>>,
}

#[tauri::command]
pub fn desktop_build(app: AppHandle) -> Value {
    serde_json::json!({
        "version": app.package_info().version.to_string(),
        "platform": format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
        "updates": !cfg!(feature = "test-isolation")
            && option_env!("PIXELDOLL_DESKTOP_UPDATE_CHECK") == Some("1")
    })
}

impl Desktop {
    pub fn start() -> Result<Self, Box<dyn std::error::Error>> {
        let registration = registration()?;
        let broker = async_runtime::block_on(async { Broker::new() })?;
        Ok(Self {
            broker: Arc::new(broker),
            polling: AsyncMutex::new(()),
            renderer: watch::channel(0).0,
            registration: Arc::new(Mutex::new(registration)),
        })
    }

    pub fn renderer_loading(&self) {
        self.renderer
            .send_modify(|revision| *revision = revision.wrapping_add(1));
        self.broker.renderer_loading();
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
    pixeldoll_mcp::set_enabled(false)?;
    registration.unregister().map_err(std::io::Error::other)?;
    Ok(())
}

#[tauri::command]
pub async fn desktop_next(state: State<'_, Desktop>) -> Result<Option<Call>, &'static str> {
    let mut renderer = state.renderer.subscribe();
    let _poll = state.polling.lock().await;
    Ok(tokio::select! {
        biased;
        _ = renderer.changed() => None,
        call = tokio::time::timeout(Duration::from_secs(20), state.broker.next()) => call.unwrap_or(None),
    })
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
pub fn desktop_show(window: WebviewWindow) -> Result<(), &'static str> {
    crate::show(&window).map_err(|_| "window_unavailable")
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
pub fn desktop_session_active(state: State<'_, Desktop>, session: String) -> bool {
    state.broker.session_is_active(&session)
}

#[tauri::command]
pub async fn desktop_connect(state: State<'_, Desktop>) -> Result<Value, &'static str> {
    register_action(&state, |registration, broker| {
        broker
            .set_enabled(true)
            .map_err(|_| "connection_unavailable")?;
        serde_json::to_value(registration.connect()).map_err(|_| "registration_unavailable")
    })
    .await
}

#[tauri::command]
pub async fn desktop_disconnect(state: State<'_, Desktop>) -> Result<Value, &'static str> {
    register_action(&state, |registration, broker| {
        broker
            .set_enabled(false)
            .map_err(|_| "connection_unavailable")?;
        serde_json::to_value(registration.disconnect()).map_err(|_| "registration_unavailable")
    })
    .await
}

#[tauri::command]
pub async fn desktop_setup(
    state: State<'_, Desktop>,
    client_id: String,
) -> Result<String, &'static str> {
    register_action(&state, move |registration, broker| {
        let text = registration.setup(&client_id).ok_or("setup_unavailable")?;
        broker
            .set_enabled(true)
            .map_err(|_| "connection_unavailable")?;
        Ok(text)
    })
    .await
}
