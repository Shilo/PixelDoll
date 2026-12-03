use std::{
    fs::{self, File},
    io::{self, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use reqwest::redirect::Policy;
use tauri::{
    AppHandle, Manager, Runtime, Url,
    plugin::{Plugin, TauriPlugin},
    utils::{config::BundleType, platform::bundle_type},
};
use tauri_plugin_updater::{Config, Update, Updater, UpdaterExt};

type UpdateResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

struct Channel {
    manifest_url: &'static str,
    hosts: &'static [&'static str],
    bundles: &'static [BundleType],
}

// Enable only after the private signed upgrade rehearsal qualifies the channel and
// safe restart path. Hosted Studio release links do not authorize native updates.
const CHANNEL: Option<Channel> = None;
const MAX_MANIFEST_BYTES: usize = 256 * 1024;
const MAX_INSTALLER_BYTES: usize = 256 * 1024 * 1024;
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Default)]
struct NativeUpdate(Mutex<Option<Staged>>);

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
    if cfg!(any(debug_assertions, feature = "test-isolation")) {
        return;
    }
    let Some(channel) = CHANNEL.as_ref() else {
        return;
    };
    let Some(bundle) = bundle_type() else {
        return;
    };
    if !channel.bundles.contains(&bundle) {
        return;
    }

    match prepare(app, channel) {
        Ok((updater, cache)) => {
            app.manage(NativeUpdate::default());
            let app = app.clone();
            let hosts = channel.hosts;
            tauri::async_runtime::spawn(async move {
                match stage(updater, &cache, hosts).await {
                    Ok(staged) => {
                        *app.state::<NativeUpdate>().0.lock().unwrap() = staged;
                    }
                    Err(error) => eprintln!("PixelDoll native update: {error}"),
                }
            });
        }
        Err(error) => eprintln!("PixelDoll native updater setup: {error}"),
    }
}

fn prepare(app: &AppHandle, channel: &Channel) -> UpdateResult<(Updater, PathBuf)> {
    let endpoint = Url::parse(channel.manifest_url)?;
    if !allowed_url(&endpoint, channel.hosts) {
        return Err("the manifest URL is outside the native update allowlist".into());
    }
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
    let hosts = channel.hosts;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])?
        .timeout(CHECK_TIMEOUT)
        .version_comparator(|current, release| release.version.cmp_precedence(&current).is_gt())
        .configure_client(move |client| {
            client
                .https_only(true)
                .redirect(Policy::custom(move |attempt| {
                    if allowed_url(attempt.url(), hosts) && attempt.previous().len() < 5 {
                        attempt.follow()
                    } else {
                        attempt.error("blocked native updater redirect")
                    }
                }))
        })
        .build()?;
    let cache = app.path().app_local_data_dir()?.join("native-update.stage");
    Ok((updater, cache))
}

fn allowed_url(url: &Url, hosts: &[&str]) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url.host_str().is_some_and(|host| hosts.contains(&host))
}

async fn stage(
    updater: Updater,
    cache: &Path,
    hosts: &'static [&'static str],
) -> UpdateResult<Option<Staged>> {
    let cache_path = cache.to_owned();
    let (updater, restored) = tauri::async_runtime::spawn_blocking(move || {
        let restored = restore(&updater, &cache_path, hosts);
        (updater, restored)
    })
    .await?;
    match restored {
        Ok(Some(staged)) => return Ok(Some(staged)),
        Ok(None) => {}
        Err(error) => eprintln!("PixelDoll cached native update: {error}"),
    }

    let Some(mut update) = updater.check().await? else {
        return Ok(None);
    };
    if !allowed_url(&update.download_url, hosts) {
        return Err("the installer URL is outside the native update allowlist".into());
    }
    let manifest = serde_json::to_vec(&update.raw_json)?;
    if manifest.len() > MAX_MANIFEST_BYTES {
        return Err("native update manifest exceeds the staging limit".into());
    }
    update.timeout = Some(DOWNLOAD_TIMEOUT);
    let bytes = update.download(|_, _| {}, || {}).await?;
    if bytes.len() > MAX_INSTALLER_BYTES {
        return Err("native installer exceeds the staging limit".into());
    }

    let cache = cache.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = save(&cache, &manifest, &bytes) {
            eprintln!("PixelDoll native update cache write: {error}");
        }
        Some(Staged { update, bytes })
    })
    .await
    .map_err(Into::into)
}

fn restore(updater: &Updater, cache: &Path, hosts: &[&str]) -> UpdateResult<Option<Staged>> {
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
    let Some(update) = updater.restore_update(serde_json::from_slice(&manifest)?)? else {
        drop(file);
        fs::remove_file(cache)?;
        return Ok(None);
    };
    if !allowed_url(&update.download_url, hosts) {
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

/// Call only from the approved native restart path after Studio and companions have drained.
/// Windows exits on a successful launch of NSIS. Other platforms return true for the caller to restart.
#[expect(dead_code, reason = "the native restart gate is pending qualification")]
pub(super) fn install_at_safe_restart(app: &AppHandle) -> UpdateResult<bool> {
    let Some(state) = app.try_state::<NativeUpdate>() else {
        return Ok(false);
    };
    let mut staged = state.0.lock().unwrap();
    let Some(candidate) = staged.as_ref() else {
        return Ok(false);
    };
    candidate.update.install(&candidate.bytes)?;
    *staged = None;
    Ok(true)
}
