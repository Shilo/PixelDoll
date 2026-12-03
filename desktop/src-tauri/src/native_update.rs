use std::{
    fs::{self, File},
    io::{self, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};

use reqwest::{Client, redirect::Policy};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, Runtime, Url, WebviewWindow,
    plugin::{Plugin, TauriPlugin},
    utils::{config::BundleType, platform::bundle_type},
};
use tauri_plugin_updater::{Config, Update, Updater, UpdaterExt};

type UpdateResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

struct Channel {
    manifest_url: &'static str,
    hosts: &'static [&'static str],
}

#[cfg(not(feature = "test-isolation"))]
const CHANNEL: Channel = Channel {
    manifest_url: "https://pixeldoll.app/releases/desktop.json",
    hosts: &[
        "pixeldoll.app",
        "github.com",
        "release-assets.githubusercontent.com",
    ],
};
#[cfg(feature = "test-isolation")]
const CHANNEL: Channel = Channel {
    manifest_url: "https://127.0.0.1:43179/desktop.json",
    hosts: &["127.0.0.1"],
};
const MAX_MANIFEST_BYTES: usize = 256 * 1024;
const MAX_INSTALLER_BYTES: usize = 256 * 1024 * 1024;
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);

struct NativeUpdate {
    status: Mutex<Status>,
    authorization: Mutex<Option<(String, Instant)>>,
    updater: std::sync::Arc<Updater>,
    client: Client,
    cache: PathBuf,
}

enum Status {
    Checking,
    Current,
    Failed,
    Ready(Box<Staged>),
}

struct Staged {
    update: Update,
    bytes: Vec<u8>,
}

// UpdaterExt needs the plugin's state. Delegate its initialization only so
// even an updater capability added by mistake cannot expose an IPC handler.
struct NativeUpdaterPlugin<R: Runtime>(TauriPlugin<R, Config>);

impl<R: Runtime> Plugin<R> for NativeUpdaterPlugin<R> {
    fn name(&self) -> &'static str {
        self.0.name()
    }

    fn initialize(
        &mut self,
        app: &AppHandle<R>,
        config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.0.initialize(app, config)
    }
}

pub(super) fn start(app: &AppHandle) {
    if cfg!(debug_assertions)
        || !cfg!(all(windows, target_arch = "x86_64"))
        || bundle_type() != Some(BundleType::Nsis)
        || !app.config().plugins.0.contains_key("updater")
    {
        return;
    }

    match prepare(app) {
        Ok(state) => {
            app.manage(state);
            check(app.clone());
        }
        Err(error) => eprintln!("PixelDoll native updater setup: {error}"),
    }
}

pub(super) fn enabled(app: &AppHandle) -> bool {
    app.try_state::<NativeUpdate>().is_some()
}

fn check(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<NativeUpdate>();
        let status = match stage(&state.updater, &state.client, &state.cache).await {
            Ok(Some(staged)) => Status::Ready(Box::new(staged)),
            Ok(None) => Status::Current,
            Err(error) => {
                eprintln!("PixelDoll native update: {error}");
                Status::Failed
            }
        };
        *state.status.lock().unwrap() = status;
        notify_settings(&app);
    });
}

fn notify_settings(app: &AppHandle) {
    if let Err(error) = app.emit_to(
        EventTarget::webview(crate::SETTINGS),
        "pixeldoll-native-update-status",
        (),
    ) {
        eprintln!("PixelDoll native update status: {error}");
    }
}

fn prepare(app: &AppHandle) -> UpdateResult<NativeUpdate> {
    let endpoint = Url::parse(CHANNEL.manifest_url)?;
    let raw = app
        .config()
        .plugins
        .0
        .get("updater")
        .ok_or("missing native updater configuration")?;
    let config: Config = serde_json::from_value(raw.clone())?;
    if !config.require_signed_version
        || config.pubkey.trim().is_empty()
        || config.allow_downgrades
        || config.dangerous_insecure_transport_protocol
        || config.dangerous_accept_invalid_certs
        || config.dangerous_accept_invalid_hostnames
        || !config.endpoints.is_empty()
        || config.windows.is_some()
    {
        return Err("invalid native updater configuration".into());
    }

    app.plugin(NativeUpdaterPlugin(
        tauri_plugin_updater::Builder::new().build(),
    ))?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])?
        .target("windows-x86_64")
        // Let the installer wait for this process. A failed launch leaves Studio visible.
        .on_before_exit(|| {})
        .installer_arg("/PIXELDOLLNATIVERESTART")
        .version_comparator(|current, release| {
            release.version.pre.is_empty()
                && release.version.build.is_empty()
                && release.version.cmp_precedence(&current).is_gt()
        })
        .build()?;
    // Tauri installs Ring when it fetches updates itself. The bounded downloader
    // uses reqwest directly, so initialize the same provider here.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = Client::builder()
        .https_only(true)
        .redirect(Policy::custom(|attempt| {
            if allowed_url(attempt.url()) && attempt.previous().len() < 5 {
                attempt.follow()
            } else {
                attempt.error("blocked native updater redirect")
            }
        }));
    #[cfg(feature = "test-isolation")]
    let directory = crate::commands::test_root()?;
    #[cfg(feature = "test-isolation")]
    let client = client
        .no_proxy()
        .tls_certs_only([reqwest::Certificate::from_pem(&fs::read(
            directory.join("updater-test-ca.pem"),
        )?)?]);
    #[cfg(not(feature = "test-isolation"))]
    let directory = app.path().app_local_data_dir()?;
    Ok(NativeUpdate {
        updater: std::sync::Arc::new(updater),
        client: client.build()?,
        cache: directory.join("native-update.stage"),
        status: Mutex::new(Status::Checking),
        authorization: Mutex::new(None),
    })
}

fn allowed_url(url: &Url) -> bool {
    #[cfg(feature = "test-isolation")]
    let valid_port = url.port() == Some(43179);
    #[cfg(not(feature = "test-isolation"))]
    let valid_port = url.port().is_none();
    url.scheme() == "https"
        && valid_port
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url
            .host_str()
            .is_some_and(|host| CHANNEL.hosts.contains(&host))
}

fn allowed_installer(url: &Url) -> bool {
    #[cfg(feature = "test-isolation")]
    let valid_path = url.path() == "/setup.exe";
    #[cfg(not(feature = "test-isolation"))]
    let valid_path = url.host_str() == Some("github.com")
        && url
            .path()
            .starts_with("/Shilo/PixelDoll/releases/download/")
        && url.path().ends_with("-setup.exe");
    allowed_url(url) && valid_path && url.query().is_none()
}

fn native_manifest(manifest: &[u8]) -> UpdateResult<serde_json::Value> {
    let manifest: serde_json::Value = serde_json::from_slice(manifest)?;
    if manifest["schema"] != 1 {
        return Err("unsupported desktop release manifest".into());
    }
    // Other platforms may have manual release links without updater signatures.
    manifest
        .pointer("/platforms/windows-x86_64")
        .cloned()
        .ok_or_else(|| "the desktop release manifest has no Windows updater entry".into())
}

async fn fetch(
    client: &Client,
    url: Url,
    limit: usize,
    timeout: Duration,
) -> UpdateResult<Vec<u8>> {
    let mut response = client
        .get(url)
        .timeout(timeout)
        .send()
        .await
        .map_err(reqwest::Error::without_url)?
        .error_for_status()
        .map_err(reqwest::Error::without_url)?;
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err("native update response exceeds the staging limit".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(reqwest::Error::without_url)?
    {
        if chunk.len() > limit - bytes.len() {
            return Err("native update response exceeds the staging limit".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn stage(
    updater: &std::sync::Arc<Updater>,
    client: &Client,
    cache: &Path,
) -> UpdateResult<Option<Staged>> {
    let offered = fetch(
        client,
        Url::parse(CHANNEL.manifest_url)?,
        MAX_MANIFEST_BYTES,
        CHECK_TIMEOUT,
    )
    .await;
    let manifest = match offered {
        Ok(bytes) => Some(bytes),
        Err(error) => {
            let status = error
                .downcast_ref::<reqwest::Error>()
                .and_then(reqwest::Error::status);
            if status.is_some_and(|status| matches!(status.as_u16(), 404 | 410)) {
                clear_cache(cache)?;
                return Ok(None);
            }
            if error.downcast_ref::<reqwest::Error>().is_none()
                || status.is_some_and(|status| !status.is_server_error())
            {
                return Err(error);
            }
            eprintln!("PixelDoll native update feed temporarily unavailable: {error}");
            None
        }
    };
    let update = match &manifest {
        Some(bytes) => {
            let Some(update) = updater.restore_update(native_manifest(bytes)?)? else {
                clear_cache(cache)?;
                return Ok(None);
            };
            if !allowed_installer(&update.download_url) {
                return Err("the installer URL is outside the native update allowlist".into());
            }
            Some(update)
        }
        None => None,
    };

    let cache_path = cache.to_owned();
    let cached_updater = updater.clone();
    let restored =
        tauri::async_runtime::spawn_blocking(move || restore(&cached_updater, &cache_path)).await?;
    match restored {
        Ok(Some(staged))
            if update.as_ref().is_none_or(|offered| {
                offered.version == staged.update.version
                    && offered.download_url == staged.update.download_url
                    && offered.signature == staged.update.signature
            }) =>
        {
            return Ok(Some(staged));
        }
        Ok(Some(_)) => clear_cache(cache)?,
        Ok(None) => {}
        Err(error) => eprintln!("PixelDoll cached native update: {error}"),
    }

    let (Some(manifest), Some(update)) = (manifest, update) else {
        return Err("the desktop update feed and cached installer are unavailable".into());
    };
    let bytes = fetch(
        client,
        update.download_url.clone(),
        MAX_INSTALLER_BYTES,
        DOWNLOAD_TIMEOUT,
    )
    .await?;

    let cache = cache.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        update.verify(&bytes)?;
        if let Err(error) = save(&cache, &manifest, &bytes) {
            eprintln!("PixelDoll native update cache write: {error}");
        }
        Ok(Some(Staged { update, bytes }))
    })
    .await?
}

fn restore(updater: &Updater, cache: &Path) -> UpdateResult<Option<Staged>> {
    let file = match File::open(cache) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let mut file = BufReader::new(file);
    let mut manifest_length = [0; 4];
    file.read_exact(&mut manifest_length)?;
    let manifest_length = u32::from_le_bytes(manifest_length) as usize;
    if manifest_length > MAX_MANIFEST_BYTES {
        return Err("cached native update manifest exceeds the staging limit".into());
    }
    let mut manifest = vec![0; manifest_length];
    file.read_exact(&mut manifest)?;
    let Some(update) = updater.restore_update(native_manifest(&manifest)?)? else {
        drop(file);
        clear_cache(cache)?;
        return Ok(None);
    };
    if !allowed_installer(&update.download_url) {
        return Err("the cached installer URL is outside the native update allowlist".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_INSTALLER_BYTES as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > MAX_INSTALLER_BYTES {
        return Err("cached native installer exceeds the staging limit".into());
    }
    update.verify(&bytes)?;
    Ok(Some(Staged { update, bytes }))
}

fn clear_cache(cache: &Path) -> io::Result<()> {
    match fs::remove_file(cache) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn save(cache: &Path, manifest: &[u8], bytes: &[u8]) -> UpdateResult<()> {
    let directory = cache
        .parent()
        .ok_or("missing native update cache directory")?;
    let mut file = tempfile::NamedTempFile::new_in(directory)?;
    file.write_all(&(manifest.len() as u32).to_le_bytes())?;
    file.write_all(manifest)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(cache)?;
    Ok(())
}

#[tauri::command]
pub(super) fn desktop_native_update(app: AppHandle, retry: bool) -> serde_json::Value {
    use serde_json::json;
    let Some(state) = app.try_state::<NativeUpdate>() else {
        return json!({ "kind": "unavailable" });
    };
    // Installer verification can briefly hold this lock while restarting.
    let Ok(mut status) = state.status.try_lock() else {
        return json!({ "kind": "checking" });
    };
    if retry && matches!(*status, Status::Current | Status::Failed) {
        *status = Status::Checking;
        check(app.clone());
    }
    match &*status {
        Status::Checking => json!({ "kind": "checking" }),
        Status::Current => json!({ "kind": "current" }),
        Status::Failed => json!({ "kind": "failed" }),
        Status::Ready(staged) => json!({ "kind": "ready", "version": staged.update.version }),
    }
}

#[tauri::command]
pub(super) async fn desktop_authorize_update_restart(
    window: WebviewWindow,
) -> Result<(), &'static str> {
    if window.label() != crate::SETTINGS {
        return Err("update_unavailable");
    }
    let app = window.app_handle();
    let state = app
        .try_state::<NativeUpdate>()
        .ok_or("update_unavailable")?;
    let selected = {
        let mut status = state.status.try_lock().map_err(|_| "update_busy")?;
        let Status::Ready(candidate) = &*status else {
            return Err("update_unavailable");
        };
        let version = candidate.update.version.clone();
        *status = Status::Checking;
        version
    };
    let ready = match stage(&state.updater, &state.client, &state.cache).await {
        Ok(Some(staged)) => staged,
        Ok(None) => {
            *state.status.lock().unwrap() = Status::Current;
            notify_settings(app);
            return Err("update_unavailable");
        }
        Err(error) => {
            eprintln!("PixelDoll native update recheck: {error}");
            *state.status.lock().unwrap() = Status::Failed;
            notify_settings(app);
            return Err("update_failed");
        }
    };
    let unchanged = selected == ready.update.version;
    *state.status.lock().unwrap() = Status::Ready(Box::new(ready));
    notify_settings(app);
    if !unchanged {
        return Err("update_changed");
    }
    let studio = app
        .get_webview_window(crate::MAIN)
        .ok_or("update_unavailable")?;
    crate::show(&studio).map_err(|_| "update_unavailable")?;
    window.hide().map_err(|_| "update_unavailable")?;
    let mut authorization = state.authorization.try_lock().map_err(|_| "update_busy")?;
    *authorization = Some((selected, Instant::now() + Duration::from_secs(45)));
    if let Err(error) = app.emit_to(
        EventTarget::webview(crate::MAIN),
        "pixeldoll-native-update-restart",
        (),
    ) {
        *authorization = None;
        eprintln!("PixelDoll native update handoff: {error}");
        return Err("update_failed");
    }
    Ok(())
}

#[tauri::command]
pub(super) async fn desktop_restart_to_update(
    window: WebviewWindow,
    renderer_generation: String,
) -> Result<(), &'static str> {
    if window.label() != crate::MAIN {
        return Err("update_unavailable");
    }
    let generation = renderer_generation.parse().map_err(|_| "update_busy")?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app
            .try_state::<NativeUpdate>()
            .ok_or("update_unavailable")?;
        let status = state.status.try_lock().map_err(|_| "update_busy")?;
        let Status::Ready(candidate) = &*status else {
            return Err("update_unavailable");
        };
        let authorization = state
            .authorization
            .lock()
            .map_err(|_| "update_busy")?
            .take();
        if !authorization.is_some_and(|(version, deadline)| {
            version == candidate.update.version && deadline > Instant::now()
        }) {
            return Err("update_confirmation_required");
        }
        let desktop = app
            .try_state::<crate::commands::Desktop>()
            .ok_or("update_busy")?;
        desktop.with_idle_restart(generation, || {
            let _lease = exclusive_install_lease()?;
            // On Windows the plugin exits only after a successful installer launch.
            candidate.update.install(&candidate.bytes).map_err(|error| {
                eprintln!("PixelDoll native update launch: {error}");
                "update_failed"
            })
        })
    })
    .await
    .map_err(|_| "update_failed")?
}

#[cfg(windows)]
fn exclusive_install_lease() -> Result<File, &'static str> {
    pixeldoll_mcp::install_lease(true).map_err(|error| match error.raw_os_error() {
        Some(32 | 33) => "update_companion_running",
        _ => {
            eprintln!("PixelDoll native update companion: {error}");
            "update_failed"
        }
    })
}

#[cfg(not(windows))]
fn exclusive_install_lease() -> Result<File, &'static str> {
    Err("update_unavailable")
}
