use std::{
    fs::{self, File},
    io::{self, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU8, Ordering},
    },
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

fn platform_target() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => Some("macos-aarch64"),
        ("macos", "x86_64") => Some("macos-x86_64"),
        ("windows", "x86_64") => Some("windows-x86_64"),
        // The Debian package is the only Linux format that updates itself. Its feed entry is the one the site's download
        // check reads, so both name it after the OS and architecture alone.
        ("linux", "x86_64") => Some("linux-x86_64"),
        _ => None,
    }
}

struct NativeUpdate {
    status: Mutex<Status>,
    authorization: Mutex<Option<Authorization>>,
    renderer_ready: AtomicBool,
    resume_attempted: AtomicBool,
    quitting: AtomicBool,
    install: AtomicU8,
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

// NativeUpdate::install. Quitting while an update installs would leave apt running behind a closed app, so a quit then
// waits and goes ahead once the install ends; a successful install is in place for the next launch.
// Quit and the install each claim the idle state, so once PixelDoll is exiting no install starts, and no quit slips in
// between the install's checks and its start.
const IDLE: u8 = 0;
const INSTALLING: u8 = 1;
const QUIT_AFTER_INSTALL: u8 = 2;
const EXITING: u8 = 3;

/// Moves `install` to the state `next` names for the one it finds, if any, and returns the state it found.
fn transition(install: &AtomicU8, next: impl Fn(u8) -> Option<u8>) -> u8 {
    let mut current = install.load(Ordering::Acquire);
    while let Some(target) = next(current) {
        match install.compare_exchange_weak(current, target, Ordering::AcqRel, Ordering::Acquire) {
            Ok(_) => break,
            Err(actual) => current = actual,
        }
    }
    current
}

/// On macOS and Linux a quit waits for a running install. On Windows the plugin exits by itself once the installer
/// starts, and a quit there still exits at once, as it did before macOS and Linux shared this path.
const WAIT_FOR_INSTALL: bool = cfg!(unix);

/// A quit marks PixelDoll as exiting and reports false, or waits for a running install and reports true.
fn quit_waits(install: &AtomicU8) -> bool {
    let found = transition(install, |current| match current {
        IDLE => Some(EXITING),
        INSTALLING if WAIT_FOR_INSTALL => Some(QUIT_AFTER_INSTALL),
        _ => None,
    });
    WAIT_FOR_INSTALL && matches!(found, INSTALLING | QUIT_AFTER_INSTALL)
}

/// An install claims the idle state, and none starts once PixelDoll is exiting. A quit's own update installs while
/// PixelDoll is exiting, as if a quit waited on it, so it exits however it ends.
fn claim_install(install: &AtomicU8, handoff: Handoff) -> bool {
    let (from, to) = if handoff == Handoff::Quit {
        (EXITING, QUIT_AFTER_INSTALL)
    } else {
        (IDLE, INSTALLING)
    };
    install
        .compare_exchange(from, to, Ordering::AcqRel, Ordering::Acquire)
        .is_ok()
}

/// Holds a quit while an update installs, and reports whether it did. The owner sees the password prompt or apt's
/// progress meanwhile, and the quit goes ahead once the install ends.
fn hold_quit_for_install(app: &AppHandle) -> bool {
    app.try_state::<NativeUpdate>()
        .is_some_and(|state| quit_waits(&state.install))
}

/// A claimed install. It ends however the install ends, a panic included, and exits for a quit that waited on it.
struct InstallClaim<'a> {
    install: &'a AtomicU8,
    app: &'a AppHandle,
    finished: bool,
}

impl InstallClaim<'_> {
    fn finish(&mut self, exiting: bool) -> bool {
        self.finished = true;
        finish_install(self.install, exiting)
    }
}

/// Returns to idle, or to exiting after a successful install, which exits, or when a quit waited. Reports whether a
/// quit waited.
fn finish_install(install: &AtomicU8, exiting: bool) -> bool {
    transition(install, |current| match current {
        INSTALLING if !exiting => Some(IDLE),
        INSTALLING | QUIT_AFTER_INSTALL => Some(EXITING),
        _ => None,
    }) == QUIT_AFTER_INSTALL
}

impl Drop for InstallClaim<'_> {
    fn drop(&mut self) {
        if !self.finished && self.finish(false) {
            self.app.exit(0);
        }
    }
}

struct Staged {
    update: Update,
    bytes: Vec<u8>,
}

#[derive(Clone, Copy, PartialEq)]
enum Handoff {
    Restart,
    Quit,
    Resume,
}

struct Authorization {
    version: String,
    generation: u64,
    deadline: Instant,
    handoff: Handoff,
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
    let supported = (cfg!(all(windows, target_arch = "x86_64"))
        && bundle_type() == Some(BundleType::Nsis))
        || (cfg!(target_os = "macos") && bundle_type() == Some(BundleType::App))
        || (cfg!(all(target_os = "linux", target_arch = "x86_64"))
            && bundle_type() == Some(BundleType::Deb));
    if cfg!(debug_assertions)
        || !supported
        || platform_target().is_none()
        || !app.config().plugins.0.contains_key("updater")
    {
        return;
    }

    match prepare(app) {
        Ok(state) => {
            app.manage(state);
            check(app.clone());
        }
        Err(error) => eprintln!("PixelDoll native updater setup: {error:?}"),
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
        notify_status(&app);
        resume_if_ready(&app, &state);
    });
}

fn notify_status(app: &AppHandle) {
    if let Err(error) = app.emit_to(
        EventTarget::webview(crate::MAIN),
        "pixeldoll-native-update-status",
        (),
    ) {
        eprintln!("PixelDoll native update status: {error}");
    }
}

fn prepare(app: &AppHandle) -> UpdateResult<NativeUpdate> {
    let target = platform_target().ok_or("native update unavailable on this platform")?;
    #[cfg(target_os = "macos")]
    writable_mac_bundle(app)?;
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
    let builder = app
        .updater_builder()
        .endpoints(vec![endpoint])?
        .target(target);
    #[cfg(windows)]
    let builder = builder
        // Let the installer wait for this process. A failed launch leaves Studio visible.
        .on_before_exit(|| {})
        .installer_arg("/PIXELDOLLNATIVERESTART");
    let updater = builder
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
        .tls_backend_rustls()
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
        renderer_ready: AtomicBool::new(false),
        resume_attempted: AtomicBool::new(false),
        quitting: AtomicBool::new(false),
        install: AtomicU8::new(IDLE),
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
    let suffix = if cfg!(target_os = "macos") {
        ".app.tar.gz"
    } else if cfg!(target_os = "linux") {
        "_amd64.deb"
    } else {
        "-setup.exe"
    };
    #[cfg(feature = "test-isolation")]
    let valid_path = url.path()
        == if cfg!(target_os = "macos") {
            "/update.app.tar.gz"
        } else if cfg!(target_os = "linux") {
            "/update.deb"
        } else {
            "/setup.exe"
        };
    #[cfg(not(feature = "test-isolation"))]
    let valid_path = url.host_str() == Some("github.com")
        && url
            .path()
            .starts_with("/Shilo/PixelDoll/releases/download/")
        && url.path().ends_with(suffix);
    #[cfg(feature = "test-isolation")]
    let _ = suffix;
    allowed_url(url) && valid_path && url.query().is_none()
}

fn native_manifest(manifest: &[u8]) -> UpdateResult<serde_json::Value> {
    let target = platform_target().ok_or("native update unavailable on this platform")?;
    let manifest: serde_json::Value = serde_json::from_slice(manifest)?;
    if manifest["schema"] != 1 {
        return Err("unsupported desktop release manifest".into());
    }
    // Other platforms may have manual release links without updater signatures.
    manifest
        .get("platforms")
        .and_then(|platforms| platforms.get(target))
        .cloned()
        .ok_or_else(|| "the desktop release manifest has no updater entry for this platform".into())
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
                clear_cache(&cache.with_extension("deferred"))?;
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
                clear_cache(&cache.with_extension("deferred"))?;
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
pub(super) fn desktop_native_update(
    app: AppHandle,
    window: WebviewWindow,
    retry: bool,
    renderer_ready: Option<bool>,
    fixture_handoff: Option<String>,
) -> serde_json::Value {
    use serde_json::json;
    #[cfg(feature = "test-isolation")]
    if window.label() == crate::MAIN && fixture_handoff.as_deref() == Some("quit") {
        crate::request_quit(&app);
    }
    #[cfg(not(feature = "test-isolation"))]
    let _ = fixture_handoff;
    let Some(state) = app.try_state::<NativeUpdate>() else {
        return json!({ "kind": "unavailable" });
    };
    if renderer_ready == Some(true) && window.label() == crate::MAIN {
        state.renderer_ready.store(true, Ordering::Release);
        let app = app.clone();
        tauri::async_runtime::spawn(
            async move { resume_if_ready(&app, &app.state::<NativeUpdate>()) },
        );
    }
    // Restarting to update holds this lock through the install, which on Linux waits for an administrator and apt.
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
    if window.label() != crate::MAIN {
        return Err("update_unavailable");
    }
    let app = window.app_handle();
    let desktop = app
        .try_state::<crate::commands::Desktop>()
        .ok_or("update_unavailable")?;
    let generation = desktop.renderer_generation();
    let state = app
        .try_state::<NativeUpdate>()
        .ok_or("update_unavailable")?;
    let selected = staged_version(&state).ok_or("update_unavailable")?;
    {
        let mut status = state.status.try_lock().map_err(|_| "update_busy")?;
        let Status::Ready(candidate) = &*status else {
            return Err("update_unavailable");
        };
        if candidate.update.version != selected {
            return Err("update_changed");
        }
        *status = Status::Checking;
    }
    let ready = match stage(&state.updater, &state.client, &state.cache).await {
        Ok(Some(staged)) => staged,
        Ok(None) => {
            *state.status.lock().unwrap() = Status::Current;
            notify_status(app);
            return Err("update_unavailable");
        }
        Err(error) => {
            eprintln!("PixelDoll native update recheck: {error}");
            *state.status.lock().unwrap() = Status::Failed;
            notify_status(app);
            return Err("update_failed");
        }
    };
    let unchanged = selected == ready.update.version;
    *state.status.lock().unwrap() = Status::Ready(Box::new(ready));
    notify_status(app);
    if !unchanged {
        return Err("update_changed");
    }
    if desktop.renderer_generation() != generation {
        return Err("update_busy");
    }
    authorize(
        app,
        &state,
        selected,
        Handoff::Restart,
        Duration::from_secs(45),
        Some(generation),
    )
}

fn authorize(
    app: &AppHandle,
    state: &NativeUpdate,
    version: String,
    handoff: Handoff,
    timeout: Duration,
    generation: Option<u64>,
) -> Result<(), &'static str> {
    let generation = generation
        .or_else(|| {
            app.try_state::<crate::commands::Desktop>()
                .map(|state| state.renderer_generation())
        })
        .ok_or("update_unavailable")?;
    let mut authorization = state.authorization.try_lock().map_err(|_| "update_busy")?;
    if handoff != Handoff::Quit
        && (state.quitting.load(Ordering::Acquire)
            || authorization.as_ref().is_some_and(|pending| {
                pending.generation == generation && pending.deadline > Instant::now()
            }))
    {
        return Err("update_busy");
    }
    *authorization = Some(Authorization {
        version,
        generation,
        deadline: Instant::now() + timeout,
        handoff,
    });
    if let Err(error) = app.emit_to(
        EventTarget::webview(crate::MAIN),
        "pixeldoll-native-update-restart",
        handoff != Handoff::Restart,
    ) {
        *authorization = None;
        eprintln!("PixelDoll native update handoff: {error}");
        return Err("update_failed");
    }
    Ok(())
}

fn staged_version(state: &NativeUpdate) -> Option<String> {
    match &*state.status.try_lock().ok()? {
        Status::Ready(candidate) => Some(candidate.update.version.clone()),
        _ => None,
    }
}

fn resume_if_ready(app: &AppHandle, state: &NativeUpdate) {
    if state.quitting.load(Ordering::Acquire)
        || !state.renderer_ready.load(Ordering::Acquire)
        || !app
            .get_webview_window(crate::MAIN)
            .is_some_and(|window| window.is_visible().unwrap_or(false))
    {
        return;
    }
    let Some(version) = staged_version(state) else {
        return;
    };
    match claim_deferred_resume(&state.cache, &version, &state.resume_attempted) {
        Ok(true) => {
            if let Err(error) = authorize(
                app,
                state,
                version,
                Handoff::Resume,
                Duration::from_secs(8),
                None,
            ) {
                eprintln!("PixelDoll deferred update: {error}");
            }
        }
        Ok(false) => {}
        Err(error) => eprintln!("PixelDoll deferred update: {error}"),
    }
}

fn claim_deferred_resume(cache: &Path, version: &str, attempted: &AtomicBool) -> io::Result<bool> {
    // Keep the marker through a busy launch. The next launch must pass the same safety checks.
    match fs::read_to_string(cache.with_extension("deferred")) {
        Ok(deferred) => Ok(deferred == version && !attempted.swap(true, Ordering::AcqRel)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

pub(super) fn quit_without_studio(app: &AppHandle) {
    confirm_uninstall(app);
    if hold_quit_for_install(app) {
        return;
    }
    if !INSTALL_ON_QUIT || uninstalling(app) {
        app.exit(0);
        return;
    }
    if let Some(state) = app.try_state::<NativeUpdate>()
        && let Some(version) = staged_version(&state)
    {
        defer(&state.cache, &version);
    }
    app.exit(0);
}

pub(super) fn quit(app: &AppHandle) {
    confirm_uninstall(app);
    if hold_quit_for_install(app) {
        return;
    }
    if !INSTALL_ON_QUIT || uninstalling(app) {
        app.exit(0);
        return;
    }
    let Some(state) = app.try_state::<NativeUpdate>() else {
        app.exit(0);
        return;
    };
    let Some(version) = staged_version(&state) else {
        app.exit(0);
        return;
    };
    if state.quitting.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<NativeUpdate>();
        // Check for withdrawal without delaying normal quit for a download or an offline feed.
        let offered = fetch(
            &state.client,
            Url::parse(CHANNEL.manifest_url).unwrap(),
            MAX_MANIFEST_BYTES,
            Duration::from_secs(3),
        )
        .await;
        let same_offer = match offered {
            Ok(bytes) => native_manifest(&bytes).ok()
                .and_then(|manifest| state.updater.restore_update(manifest).ok().flatten())
                .is_some_and(|offered| state.status.lock().is_ok_and(|status| {
                    matches!(&*status, Status::Ready(candidate) if offered.version == candidate.update.version
                        && offered.download_url == candidate.update.download_url && offered.signature == candidate.update.signature)
                })),
            Err(error) => {
                if error.downcast_ref::<reqwest::Error>().is_some_and(|error| error.status().is_none() || error.status().is_some_and(|status| status.is_server_error())) {
                    defer(&state.cache, &version);
                }
                false
            }
        };
        if !same_offer {
            app.exit(0);
            return;
        }
        let timeout = Duration::from_secs(8);
        if let Err(error) = authorize(&app, &state, version.clone(), Handoff::Quit, timeout, None) {
            eprintln!("PixelDoll update on quit: {error}");
            defer(&state.cache, &version);
            app.exit(0);
            return;
        }
        tokio::time::sleep(timeout).await;
        let expired = state.authorization.lock().ok().and_then(|mut pending| {
            let expired = pending.as_ref().is_some_and(|request| {
                request.handoff == Handoff::Quit && request.deadline <= Instant::now()
            });
            if expired { pending.take() } else { None }
        });
        if let Some(request) = expired {
            defer(&state.cache, &request.version);
            app.exit(0);
        }
    });
}

/// Whether a staged update installs when PixelDoll quits or on the next launch. On Linux installing asks for an
/// administrator password, which must never appear after the owner closed the app, so it installs only on Restart to
/// update.
const INSTALL_ON_QUIT: bool = !cfg!(target_os = "linux");

/// Both quit paths run once the quit is confirmed, which lets a pending uninstall act at exit.
pub(crate) fn confirm_uninstall(app: &AppHandle) {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    crate::uninstall::confirm(app);
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let _ = app;
}

/// An uninstall quits through the same path; installing a staged update there would only update the app it removes.
fn uninstalling(app: &AppHandle) -> bool {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    return crate::uninstall::is_pending(app);
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = app;
        false
    }
}

fn defer(cache: &Path, version: &str) {
    if let Err(error) = fs::write(cache.with_extension("deferred"), version) {
        eprintln!("PixelDoll deferred update: {error}");
    }
}

#[tauri::command]
pub(super) async fn desktop_restart_to_update(
    window: WebviewWindow,
    renderer_generation: String,
    declined: Option<bool>,
) -> Result<(), &'static str> {
    if window.label() != crate::MAIN {
        return Err("update_unavailable");
    }
    let generation = renderer_generation.parse().map_err(|_| "update_busy")?;
    let app = window.app_handle().clone();
    if declined == Some(true) {
        let state = app
            .try_state::<NativeUpdate>()
            .ok_or("update_unavailable")?;
        let declined = state
            .authorization
            .lock()
            .map_err(|_| "update_busy")?
            .take_if(|pending| {
                pending.handoff != Handoff::Restart && pending.generation == generation
            });
        if let Some(authorization) = declined {
            if authorization.handoff == Handoff::Quit {
                defer(&state.cache, &authorization.version);
                app.exit(0);
            }
        }
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state = app
            .try_state::<NativeUpdate>()
            .ok_or("update_unavailable")?;
        let status = state.status.try_lock().map_err(|_| "update_busy")?;
        let Status::Ready(candidate) = &*status else {
            return Err("update_unavailable");
        };
        let authorization = {
            let mut pending = state.authorization.lock().map_err(|_| "update_busy")?;
            if !pending.as_ref().is_some_and(|pending| {
                pending.version == candidate.update.version
                    && pending.generation == generation
                    && pending.deadline > Instant::now()
                    && (!state.quitting.load(Ordering::Acquire) || pending.handoff == Handoff::Quit)
            }) {
                return Err("update_confirmation_required");
            }
            pending.take().ok_or("update_confirmation_required")?
        };
        let mut quit_requested = false;
        let result = app
            .try_state::<crate::commands::Desktop>()
            .ok_or("update_busy")
            .and_then(|desktop| {
                let mut launch = || {
                    // An uninstall chosen while the quit checked the feed removes the app, so it is not updated first.
                    if authorization.handoff == Handoff::Quit && uninstalling(&app) {
                        return Err("update_busy");
                    }
                    if !claim_install(&state.install, authorization.handoff) {
                        return Err("update_busy");
                    }
                    let mut claim = InstallClaim {
                        install: &state.install,
                        app: &app,
                        finished: false,
                    };
                    let result = install(&app, candidate, authorization.handoff).map_err(|error| {
                        eprintln!("PixelDoll native update launch: {error}");
                        "update_failed"
                    });
                    quit_requested = claim.finish(result.is_ok());
                    result
                };
                // On Linux installing waits for a password and then for apt, possibly for minutes. The install lease,
                // taken while Studio is idle, already keeps companions out, so the broker and registration are
                // released before the prompt rather than blocking page loads and AI app setup behind it.
                if cfg!(target_os = "linux") {
                    let _lease = desktop.with_idle_restart(generation, exclusive_install_lease)?;
                    return launch();
                }
                desktop.with_idle_restart(generation, || {
                    let _lease = exclusive_install_lease()?;
                    launch()
                })
            });
        drop(status);
        if authorization.handoff == Handoff::Quit {
            if let Err(error) = result
                && !uninstalling(&app)
            {
                eprintln!("PixelDoll update deferred at quit: {error}");
                defer(&state.cache, &authorization.version);
            }
            app.exit(0);
        } else if cfg!(unix) && result == Err("update_failed") {
            // The update could not be installed (on Linux no administrator, a canceled prompt or a busy package
            // manager; on macOS a bundle it cannot replace). Studio then offers the release download, as for a build
            // without the updater, rather than a restart that would fail again.
            *state.status.lock().unwrap() = Status::Failed;
            notify_status(&app);
        }
        if quit_requested {
            app.exit(0);
        }
        result
    })
    .await
    .map_err(|_| "update_failed")?
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
fn exclusive_install_lease() -> Result<File, &'static str> {
    pixeldoll_mcp::install_lease(true).map_err(|error| {
        if error.kind() == io::ErrorKind::WouldBlock
            || (cfg!(windows) && matches!(error.raw_os_error(), Some(32 | 33)))
        {
            "update_companion_running"
        } else {
            eprintln!("PixelDoll native update companion: {error}");
            "update_failed"
        }
    })
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn exclusive_install_lease() -> Result<File, &'static str> {
    Err("update_unavailable")
}

#[cfg(windows)]
fn install(_app: &AppHandle, candidate: &Staged, handoff: Handoff) -> UpdateResult<()> {
    // On Windows the plugin exits only after a successful installer launch.
    candidate
        .update
        .clone()
        .restart_after_install(handoff != Handoff::Quit)
        .install(&candidate.bytes)?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn writable_mac_bundle(app: &AppHandle) -> UpdateResult<PathBuf> {
    let binary = tauri::process::current_binary(&app.env())?;
    let contents = binary
        .parent()
        .filter(|path| path.ends_with("MacOS"))
        .and_then(Path::parent);
    let bundle = contents
        .filter(|path| path.ends_with("Contents"))
        .and_then(Path::parent)
        .filter(|path| path.extension().is_some_and(|extension| extension == "app"))
        .ok_or("native updates require an installed .app bundle")?;
    // Prefer the manual download path for disk images, translocated apps and protected installs. The plugin swaps the
    // bundle with its folder, and on a permission error asks for an administrator instead, so both must be writable.
    let _probe = tempfile::tempdir_in(bundle.parent().ok_or("missing application directory")?)?;
    let path = std::ffi::CString::new(bundle.as_os_str().as_encoded_bytes())
        .map_err(|_| "the app bundle path is not valid")?;
    // SAFETY: path is NUL-terminated and access only reads it.
    if unsafe { libc::access(path.as_ptr(), libc::W_OK) } != 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    // Only APFS swaps the old and new bundles in one step. Elsewhere the plugin falls back to two renames, and a crash
    // between them would leave no app at all, so those installs update through the download instead.
    let mut volume = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: path is NUL-terminated and statfs writes only into the caller-owned buffer.
    if unsafe { libc::statfs(path.as_ptr(), volume.as_mut_ptr()) } != 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    // SAFETY: statfs succeeded, so it initialized the buffer, and f_fstypename is NUL-terminated.
    let volume = unsafe { volume.assume_init() };
    let kind = unsafe { std::ffi::CStr::from_ptr(volume.f_fstypename.as_ptr()) };
    if kind.to_bytes() != b"apfs" {
        return Err(format!(
            "native updates require APFS, not {}",
            kind.to_string_lossy()
        )
        .into());
    }
    Ok(binary)
}

#[cfg(target_os = "macos")]
fn install(app: &AppHandle, candidate: &Staged, handoff: Handoff) -> UpdateResult<()> {
    let binary = writable_mac_bundle(app)?;
    candidate.update.install(&candidate.bytes)?;
    if handoff != Handoff::Quit {
        relaunch(app, binary);
    }
    Ok(())
}

/// Exits, and launches the updated binary once this process has released the profile and broker locks.
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn relaunch(app: &AppHandle, binary: PathBuf) {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    // A quit that waited on this install is honored: the update is in place, and the next launch runs it. That covers
    // an uninstall whose quit was confirmed. One still asking whether to quit is called off: the updated PixelDoll opens
    // instead, and nothing is deleted. Ending the install here, before the relaunch is committed, makes a later quit
    // exit straight away rather than wait on an install that is already done.
    let quit_waited = app
        .try_state::<NativeUpdate>()
        .is_some_and(|state| finish_install(&state.install, true));
    if crate::uninstall::confirmed_or_call_off(app) || quit_waited {
        app.exit(0);
        return;
    }
    let launch = Command::new("/bin/sh")
        .args(["-c", "for n in 1 2 3 4 5 6 7 8 9 10; do if ! kill -0 \"$1\" 2>/dev/null; then exec \"$2\"; fi; sleep 1; done", "pixeldoll-relaunch"])
        .arg(std::process::id().to_string())
        .arg(binary)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn();
    if let Err(error) = launch {
        eprintln!("PixelDoll was updated but could not relaunch: {error}");
    }
    app.exit(0);
}

#[cfg(target_os = "linux")]
const PKEXEC: &str = "/usr/bin/pkexec";
#[cfg(target_os = "linux")]
/// Installed by the package with its own polkit action (linux/install-update, linux/dev.shilogic.pixeldoll.policy).
const INSTALL_UPDATE: &str = "/usr/libexec/pixeldoll/install-update";

#[cfg(target_os = "linux")]
fn install(app: &AppHandle, candidate: &Staged, _handoff: Handoff) -> UpdateResult<()> {
    use sha2::Digest;
    use std::process::{Command, Stdio};

    // After the package replaces the file, Linux reports the running binary as "<path> (deleted)".
    let binary = tauri::process::current_binary(&app.env())?;
    let binary = PathBuf::from(
        binary
            .to_string_lossy()
            .strip_suffix(" (deleted)")
            .map(str::to_owned)
            .unwrap_or_else(|| binary.to_string_lossy().into_owned()),
    );
    let digest = sha2::Sha256::digest(&candidate.bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    // The desktop's own authentication agent asks for the password. Without one pkexec fails instead of prompting in a
    // terminal nobody sees, and nothing falls back to sudo. The verified bytes go to the package's install-update helper
    // on standard input; it installs them only if they still have this SHA-256. apt resolves the package's
    // dependencies, waits a bounded time for another package manager to finish, and leaves the installed version in
    // place on any failure before it unpacks.
    let mut child = Command::new(PKEXEC)
        .arg("--disable-internal-agent")
        .arg(INSTALL_UPDATE)
        .arg(&digest)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .map_err(|error| {
            format!("could not ask for an administrator to install the update: {error}")
        })?;
    let mut input = child.stdin.take().expect("the helper's input is piped");
    let status = std::thread::scope(|scope| {
        scope.spawn(move || {
            // pkexec ends without reading when the prompt is refused, which cuts the write short and installs nothing.
            // Any other failed write also fails the helper's hash check; it is logged so it is not mistaken for a
            // changed update.
            if let Err(error) = input.write_all(&candidate.bytes)
                && error.kind() != io::ErrorKind::BrokenPipe
            {
                eprintln!("PixelDoll update: could not hand the update to the installer: {error}");
            }
        });
        child.wait()
    })?;
    match status.code() {
        Some(0) => {}
        Some(126) => return Err("the administrator prompt was dismissed or refused".into()),
        Some(127) => {
            return Err(
                "no administrator was authorized, or this desktop has no prompt to ask".into(),
            );
        }
        Some(3) => return Err("the update changed after it was verified".into()),
        Some(4) => {
            return Err("the update is not a newer version of this PixelDoll package".into());
        }
        // apt can still fail after dpkg configured the new version, for example in another package's trigger. The
        // update is then complete and the new binary takes over. Anything short of that keeps this process running
        // and offers the download, which repairs a half-installed package.
        _ if updated(&binary, &candidate.update.version.to_string()) => {
            eprintln!("PixelDoll update: installed, though the package manager reported {status}");
        }
        _ => {
            return Err(
                format!("the package manager could not install the update ({status})").into(),
            );
        }
    }
    relaunch(app, binary);
    Ok(())
}

/// Whether the package that owns `binary` is fully installed at `version`, as dpkg compares versions.
#[cfg(target_os = "linux")]
fn updated(binary: &Path, version: &str) -> bool {
    use std::process::Command;

    let query = |args: &[&std::ffi::OsStr]| {
        // dpkg translates its diversion lines, so they are read in the C locale.
        Command::new("/usr/bin/dpkg-query")
            .env("LC_ALL", "C")
            .args(args)
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
    };
    let Some(search) = query(&["--search".as_ref(), binary.as_os_str()]) else {
        return false;
    };
    let Some(owner) = package_owner(&search) else {
        return false;
    };
    let Some(answer) = query(&[
        "--show".as_ref(),
        "--showformat=${db:Status-Abbrev}|${Version}".as_ref(),
        owner.as_ref(),
    ]) else {
        return false;
    };
    let Some(installed) = fully_installed(&answer) else {
        return false;
    };
    Command::new("/usr/bin/dpkg")
        .args(["--compare-versions", installed, "eq", version])
        .status()
        .is_ok_and(|status| status.success())
}

/// Reads `dpkg-query --search`: "<package>[:<architecture>]: <path>", after any diversion lines ("diversion by ..."
/// or "local diversion ..."). Package names have no spaces, which tells the owner's line apart.
#[cfg(any(target_os = "linux", test))]
fn package_owner(search: &str) -> Option<&str> {
    search
        .lines()
        .filter_map(|line| line.split_once(": "))
        .map(|(owner, _)| owner)
        .find(|owner| !owner.is_empty() && !owner.contains(' '))
}

/// Reads dpkg-query's `${db:Status-Abbrev}|${Version}` and returns the version when the package is installed and
/// configured without errors ("ii").
#[cfg(any(target_os = "linux", test))]
fn fully_installed(answer: &str) -> Option<&str> {
    let (status, version) = answer.split_once('|')?;
    let version = version.trim();
    (status.trim() == "ii" && !version.is_empty()).then_some(version)
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn install(_app: &AppHandle, _candidate: &Staged, _handoff: Handoff) -> UpdateResult<()> {
    Err("native update unavailable".into())
}

#[cfg(all(test, feature = "test-isolation"))]
mod tests {
    use super::*;

    #[test]
    fn deferred_resume_is_version_bound_and_can_retry_on_a_later_launch() {
        let directory = tempfile::tempdir().unwrap();
        let cache = directory.path().join("native-update.stage");
        let launch = AtomicBool::new(false);
        assert!(!claim_deferred_resume(&cache, "0.0.92", &launch).unwrap());

        defer(&cache, "0.0.92");
        assert_eq!(
            fs::read_to_string(directory.path().join("native-update.deferred")).unwrap(),
            "0.0.92"
        );
        assert!(!claim_deferred_resume(&cache, "0.0.93", &launch).unwrap());
        assert!(claim_deferred_resume(&cache, "0.0.92", &launch).unwrap());
        assert!(!claim_deferred_resume(&cache, "0.0.92", &launch).unwrap());

        let next_launch = AtomicBool::new(false);
        assert!(claim_deferred_resume(&cache, "0.0.92", &next_launch).unwrap());
    }

    /// The feed keys the release writes (desktop/scripts/build-signed-updater.mjs platforms) are the ones each shell reads.
    #[test]
    fn quit_and_install_never_both_proceed() {
        // Quit first: PixelDoll exits and no restart install starts, but the quit's own update still installs.
        let install = AtomicU8::new(IDLE);
        assert!(!quit_waits(&install));
        assert!(!claim_install(&install, Handoff::Restart));
        assert!(!claim_install(&install, Handoff::Resume));
        assert!(!quit_waits(&install));
        assert!(claim_install(&install, Handoff::Quit));
        // A quit's own update exits however it ends.
        assert!(finish_install(&install, false));
        assert_eq!(install.load(Ordering::Acquire), EXITING);

        // Install first: on macOS and Linux a quit waits and goes ahead once the install fails; on Windows it exits at
        // once, as before.
        let install = AtomicU8::new(IDLE);
        assert!(claim_install(&install, Handoff::Restart));
        assert!(!claim_install(&install, Handoff::Restart));
        assert_eq!(quit_waits(&install), cfg!(unix));
        assert_eq!(finish_install(&install, false), cfg!(unix));
        assert_eq!(
            install.load(Ordering::Acquire),
            if cfg!(unix) { EXITING } else { IDLE }
        );

        // No quit: a failed install returns to idle and may be retried; a successful one is exiting.
        let install = AtomicU8::new(IDLE);
        assert!(claim_install(&install, Handoff::Restart));
        assert!(!finish_install(&install, false));
        assert!(claim_install(&install, Handoff::Restart));
        assert!(!finish_install(&install, true));
        assert_eq!(install.load(Ordering::Acquire), EXITING);
        assert!(!claim_install(&install, Handoff::Restart));

        // A quit that waited on a successful install still reports it, and PixelDoll is exiting.
        let install = AtomicU8::new(IDLE);
        assert!(claim_install(&install, Handoff::Restart));
        assert_eq!(quit_waits(&install), cfg!(unix));
        assert_eq!(finish_install(&install, true), cfg!(unix));
        assert_eq!(install.load(Ordering::Acquire), EXITING);

        // The relaunch ends the install before committing to it: a quit after that exits at once, and the claim's own
        // finish finds nothing left to report.
        let install = AtomicU8::new(IDLE);
        assert!(claim_install(&install, Handoff::Restart));
        assert!(!finish_install(&install, true));
        assert!(!quit_waits(&install));
        assert!(!finish_install(&install, true));
        assert_eq!(install.load(Ordering::Acquire), EXITING);
    }

    #[test]
    fn relaunches_only_into_a_fully_installed_package() {
        assert_eq!(fully_installed("ii |0.0.92"), Some("0.0.92"));
        // Unpacked or half-configured after a failed apt run.
        assert_eq!(fully_installed("iU |0.0.92"), None);
        assert_eq!(fully_installed("iF |0.0.92"), None);
        assert_eq!(fully_installed("ii |"), None);
        assert_eq!(fully_installed(""), None);
        assert_eq!(
            package_owner("pixel-doll: /usr/bin/pixeldoll\n"),
            Some("pixel-doll")
        );
        assert_eq!(
            package_owner("pixel-doll:amd64: /usr/bin/pixeldoll\n"),
            Some("pixel-doll:amd64")
        );
        assert_eq!(
            package_owner(
                "diversion by other from: /usr/bin/pixeldoll\ndiversion by other to: /usr/bin/pixeldoll.real\npixel-doll: /usr/bin/pixeldoll\n"
            ),
            Some("pixel-doll")
        );
        assert_eq!(
            package_owner(
                "local diversion from: /usr/bin/pixeldoll\nlocal diversion to: /usr/bin/pixeldoll.real\npixel-doll: /usr/bin/pixeldoll\n"
            ),
            Some("pixel-doll")
        );
        assert_eq!(package_owner(""), None);
    }

    #[test]
    fn each_platform_reads_its_own_feed_entry() {
        let expected = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("windows", "x86_64") => Some("windows-x86_64"),
            ("macos", "aarch64") => Some("macos-aarch64"),
            ("macos", "x86_64") => Some("macos-x86_64"),
            ("linux", "x86_64") => Some("linux-x86_64"),
            _ => None,
        };
        assert_eq!(platform_target(), expected);
        let Some(target) = expected else { return };
        // Each platform carries its own version: a platform held back from a release keeps offering its older build,
        // and every other platform still reads only its own entry.
        let feed = br#"{"schema":1,"platforms":{
            "windows-x86_64":{"version":"1.0.9"},"macos-aarch64":{"version":"1.0.8"},
            "macos-x86_64":{"version":"1.0.7"},"linux-x86_64":{"version":"1.0.6"}}}"#;
        let entry = native_manifest(feed).unwrap();
        let own =
            serde_json::from_slice::<serde_json::Value>(feed).unwrap()["platforms"][target].clone();
        assert_eq!(entry, own);
        assert!(native_manifest(br#"{"schema":1,"platforms":{"other-platform":{}}}"#).is_err());
    }
}
