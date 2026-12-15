use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs::{self, File},
    io::{Read, Write},
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant},
};

use chrono::{Local, NaiveDate, Utc};
use pixeldoll_mcp::Profile;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const UNAVAILABLE: &str = "spending_unavailable";
const INVALID_REQUEST: &str = "spending_invalid_request";
const APPROVAL_EXPIRED: &str = "spending_approval_expired";
const INVALID_GRANT: &str = "spending_invalid_grant";
const FULL: &str = "spending_journal_full";
const HOST_LIMIT: &str = "spending_host_limit";
const CLIENTS_FULL: &str = "spending_clients_full";
const CHAT_LIMIT: &str = "spending_chat_limit";
/// Generations a day that AI apps may approve in their own UI, in hundredths.
const DEFAULT_HOST_LIMIT: u64 = 20_000;
/// What one request confirmed in chat may approve, in hundredths: 10 generations, at most 50.
const DEFAULT_CHAT_REQUEST_LIMIT: u64 = 1_000;
const MAX_CHAT_REQUEST_LIMIT: u64 = 5_000;
/// Generations a day that requests confirmed in chat may approve, in hundredths.
const DEFAULT_CHAT_LIMIT: u64 = 3_000;
const MAX_CHAT_REPLY: usize = 500;
const MAX_CLIENTS: usize = 32;
const MAX_AMOUNT: u64 = 50_000;
const MAX_DAILY_LIMIT: u64 = 9_007_199_254_740_991;
const MAX_ENTRIES: usize = 4096;
const MAX_FILE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_PENDING: usize = 128;
const PENDING_AGE: Duration = Duration::from_secs(5 * 60);
const GRANT_AGE: Duration = Duration::from_secs(15 * 60);
const RETENTION_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    Status,
    Settings {
        enabled: bool,
        limit: f64,
    },
    Request {
        id: String,
        maximum: f64,
        client: String,
        credential: String,
    },
    Manual {
        id: String,
        limit: Option<f64>,
        /// The question the AI app answered in its own UI, which the broker must attest.
        #[serde(default)]
        host: Option<String>,
        /// Confirmed in chat: the AI app whose owner turned on chat confirmation, and the user's words as the AI app
        /// reported them. Neither is verified; the chat allowance bounds what they can approve.
        #[serde(default)]
        chat: Option<ChatAnswer>,
    },
    HostSettings {
        limit: f64,
    },
    /// The owner's limits for requests confirmed in chat. Only PixelDoll's own UI can change them.
    ChatSettings {
        #[serde(rename = "requestLimit")]
        request_limit: f64,
        limit: f64,
        irreversible: Irreversible,
    },
    /// Whether questions an AI app cannot show are also posted as system notifications.
    NotifySettings {
        enabled: bool,
    },
    Client {
        name: String,
        #[serde(default, rename = "answerInAiApp")]
        answer_in_ai_app: Option<bool>,
        #[serde(default, rename = "confirmInChat")]
        confirm_in_chat: Option<bool>,
        /// The tools this AI app lists: `auto` leaves it to the launch argument and the app's name.
        #[serde(default)]
        profile: Option<ProfileChoice>,
    },
    Cancel {
        id: String,
    },
    Settle {
        id: String,
        used: f64,
    },
    Verify {
        id: String,
    },
    Reset {
        credential: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ChatAnswer {
    client: String,
    reply: String,
}

/// Which actions that cannot be undone an AI app may confirm in chat. There is no "all": deleting forever and the
/// rest of the severe class always need PixelDoll.
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Irreversible {
    Never,
    #[default]
    Recoverable,
}

pub(crate) struct Spending {
    path: PathBuf,
    runtime: Mutex<Runtime>,
}

#[derive(Default)]
struct Runtime {
    loaded: bool,
    reset_required: bool,
    pending: HashMap<String, Pending>,
    policy_revision: u64,
    issued: HashMap<String, Instant>,
}

struct Pending {
    approval: Approval,
    created: Instant,
    policy_revision: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    version: u32,
    last_day: NaiveDate,
    enabled: bool,
    limit: u64,
    epoch: u64,
    #[serde(default)]
    credential: Option<String>,
    entries: Vec<Entry>,
    #[serde(default = "default_host_limit")]
    host_limit: u64,
    /// Each AI app that asked a question, by its self-reported name: whether it may ask in its own UI.
    #[serde(default)]
    clients: BTreeMap<String, bool>,
    /// The listed AI apps whose owner lets them confirm requests in chat. Cleared when the PixelLab key changes.
    #[serde(default)]
    chat_clients: BTreeSet<String>,
    /// The listed AI apps whose owner chose which tools they list; an app on Auto is absent.
    #[serde(default)]
    profiles: BTreeMap<String, Profile>,
    #[serde(default = "default_chat_request_limit")]
    chat_request_limit: u64,
    #[serde(default = "default_chat_limit")]
    chat_limit: u64,
    #[serde(default)]
    chat_irreversible: Irreversible,
    #[serde(default = "default_notify")]
    notify: bool,
}

fn default_host_limit() -> u64 {
    DEFAULT_HOST_LIMIT
}

fn default_chat_request_limit() -> u64 {
    DEFAULT_CHAT_REQUEST_LIMIT
}

fn default_chat_limit() -> u64 {
    DEFAULT_CHAT_LIMIT
}

fn default_notify() -> bool {
    true
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    day: NaiveDate,
    at: i64,
    event: Event,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Approval {
    id: String,
    client: String,
    session: String,
    renderer: u64,
    maximum: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
enum Event {
    Auto {
        approval: Approval,
        reservation: Reservation,
        epoch: u64,
    },
    Manual(Approval),
    /// Approved in the AI app's own UI. It counts its full maximum against the host allowance.
    Host(Approval),
    /// Confirmed in the AI app's chat, which PixelDoll cannot tell from the AI's own decision. It counts its full
    /// maximum against the chat allowance and keeps the reply the AI app reported.
    Chat {
        approval: Approval,
        reply: String,
    },
    Settings {
        enabled: bool,
        limit: u64,
    },
}

#[derive(Serialize, Deserialize)]
enum Reservation {
    Reserved,
    Settled(u64),
}

#[derive(Clone, Copy)]
struct Reading {
    day: NaiveDate,
    at: i64,
    instant: Instant,
}

impl Reading {
    fn now() -> Self {
        let now = Utc::now();
        Self {
            day: now.with_timezone(&Local).date_naive(),
            at: now.timestamp_millis(),
            instant: Instant::now(),
        }
    }
}

fn credential_id(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn valid_text(value: &str, max_bytes: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max_bytes && !value.chars().any(char::is_control)
}

/// An AI app's self-reported name as the broker cleans it: at most 80 characters, none of them control characters.
/// The owner's choice of which tools an AI app lists: `auto`, or a profile the site defines. The broker lists the
/// site's default for a name the registered catalog no longer defines.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub(crate) enum ProfileChoice {
    Auto,
    Named(Profile),
}

impl TryFrom<String> for ProfileChoice {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        match value.as_str() {
            "auto" => Ok(Self::Auto),
            name => Profile::parse(name)
                .map(Self::Named)
                .ok_or("invalid profile name"),
        }
    }
}

impl From<ProfileChoice> for String {
    fn from(choice: ProfileChoice) -> Self {
        match choice {
            ProfileChoice::Auto => "auto".into(),
            ProfileChoice::Named(profile) => profile.into(),
        }
    }
}

impl ProfileChoice {
    fn profile(self) -> Option<Profile> {
        match self {
            Self::Auto => None,
            Self::Named(profile) => Some(profile),
        }
    }
}

fn client_name(value: &str) -> bool {
    valid_text(value, 320) && value.chars().count() <= 80
}

fn amount(value: f64, ceiling: u64) -> Result<u64, &'static str> {
    let cents = value * 100.0;
    let whole = cents.round();
    if !(0.0..=ceiling as f64).contains(&cents)
        || (cents - whole).abs() > 1e-8
        || (whole == 0.0 && value != 0.0)
    {
        return Err("spending_invalid_amount");
    }
    Ok(whole as u64)
}

fn generations(cents: u64) -> f64 {
    cents as f64 / 100.0
}

fn within(now: Instant, created: Instant, age: Duration) -> bool {
    now.checked_duration_since(created)
        .is_some_and(|elapsed| elapsed <= age)
}

impl Approval {
    fn valid(&self) -> bool {
        valid_text(&self.id, 128)
            && valid_text(&self.client, 256)
            && valid_text(&self.session, 128)
            && (1..=MAX_AMOUNT).contains(&self.maximum)
    }

    fn belongs_to(&self, session: Option<&str>, renderer: Option<u64>) -> bool {
        session == Some(self.session.as_str()) && renderer == Some(self.renderer)
    }

    fn audit(&self, kind: &str, at: i64, used: u64) -> Value {
        json!({
            "kind": kind,
            "at": at,
            "client": self.client,
            "maximum": generations(self.maximum),
            "used": generations(used),
        })
    }
}

impl Reservation {
    fn used(&self, maximum: u64) -> u64 {
        match self {
            Self::Reserved => maximum,
            Self::Settled(used) => *used,
        }
    }
}

impl Entry {
    fn approval(&self) -> Option<&Approval> {
        match &self.event {
            Event::Auto { approval, .. }
            | Event::Manual(approval)
            | Event::Host(approval)
            | Event::Chat { approval, .. } => Some(approval),
            Event::Settings { .. } => None,
        }
    }

    fn audit(&self) -> Value {
        match &self.event {
            Event::Auto {
                approval,
                reservation,
                ..
            } => approval.audit("auto", self.at, reservation.used(approval.maximum)),
            Event::Manual(approval) => approval.audit("manual", self.at, approval.maximum),
            Event::Host(approval) => approval.audit("host", self.at, approval.maximum),
            Event::Chat { approval, reply } => {
                let mut audit = approval.audit("chat", self.at, approval.maximum);
                audit["reply"] = json!(reply);
                audit
            }
            Event::Settings { enabled, limit } => json!({
                "kind": "settings",
                "at": self.at,
                "enabled": enabled,
                "limit": generations(*limit),
            }),
        }
    }
}

impl Journal {
    fn new(day: NaiveDate) -> Self {
        Self {
            version: 1,
            last_day: day,
            enabled: false,
            limit: 10_000,
            epoch: 0,
            credential: None,
            entries: Vec::new(),
            host_limit: DEFAULT_HOST_LIMIT,
            clients: BTreeMap::new(),
            chat_clients: BTreeSet::new(),
            profiles: BTreeMap::new(),
            chat_request_limit: DEFAULT_CHAT_REQUEST_LIMIT,
            chat_limit: DEFAULT_CHAT_LIMIT,
            chat_irreversible: Irreversible::Recoverable,
            notify: true,
        }
    }

    fn valid(&self) -> bool {
        if self.version != 1
            || self
                .credential
                .as_deref()
                .is_some_and(|value| !credential_id(value))
            || self.limit > MAX_DAILY_LIMIT
            || self.host_limit > MAX_DAILY_LIMIT
            || self.clients.len() > MAX_CLIENTS
            || self.clients.keys().any(|name| !client_name(name))
            || self
                .chat_clients
                .iter()
                .any(|name| !self.clients.contains_key(name))
            || self.chat_request_limit > MAX_CHAT_REQUEST_LIMIT
            || self.chat_limit > MAX_DAILY_LIMIT
            || self.entries.len() > MAX_ENTRIES
            || (self.enabled && self.entries.len() == MAX_ENTRIES)
        {
            return false;
        }
        let mut ids = HashSet::new();
        let mut previous_day = None;
        let mut last_settings = None;
        for entry in &self.entries {
            if entry.day > self.last_day
                || previous_day.is_some_and(|day| entry.day < day)
                || chrono::DateTime::from_timestamp_millis(entry.at).is_none()
                || entry
                    .approval()
                    .is_some_and(|approval| !approval.valid() || !ids.insert(approval.id.as_str()))
            {
                return false;
            }
            match &entry.event {
                Event::Auto {
                    approval,
                    reservation,
                    epoch,
                } if reservation.used(approval.maximum) > approval.maximum
                    || *epoch > self.epoch =>
                {
                    return false;
                }
                Event::Settings { enabled, limit } => {
                    if *limit > MAX_DAILY_LIMIT {
                        return false;
                    }
                    last_settings = Some((*enabled, *limit));
                }
                _ => {}
            }
            previous_day = Some(entry.day);
        }
        last_settings.is_none_or(|settings| settings == (self.enabled, self.limit))
    }

    fn today(&self) -> impl Iterator<Item = &Entry> {
        self.entries
            .iter()
            .filter(|entry| entry.day == self.last_day)
    }

    fn totals(&self) -> (u64, u64) {
        self.today()
            .fold((0, 0), |(used, approved), entry| match &entry.event {
                Event::Auto {
                    approval,
                    reservation,
                    ..
                } => (
                    used + reservation.used(approval.maximum),
                    approved + approval.maximum,
                ),
                Event::Manual(approval) | Event::Host(approval) | Event::Chat { approval, .. } => {
                    (used, approved + approval.maximum)
                }
                Event::Settings { .. } => (used, approved),
            })
    }

    fn host_used(&self) -> u64 {
        self.today()
            .filter_map(|entry| match &entry.event {
                Event::Host(approval) => Some(approval.maximum),
                _ => None,
            })
            .sum()
    }

    fn chat_used(&self) -> u64 {
        self.today()
            .filter_map(|entry| match &entry.event {
                Event::Chat { approval, .. } => Some(approval.maximum),
                _ => None,
            })
            .sum()
    }

    /// What the AI app named `name` may do: answer in its own UI, confirm in chat, and the chat limits.
    fn client(&self, name: &str) -> Value {
        json!({
            "answerInAiApp": self.clients.get(name).copied().unwrap_or(true),
            "confirmInChat": self.chat_clients.contains(name),
            "profile": self.profile(name),
            "notify": self.notify,
            "chat": self.chat_policy(),
        })
    }

    fn profile(&self, name: &str) -> ProfileChoice {
        match self.profiles.get(name) {
            Some(profile) => ProfileChoice::Named(profile.clone()),
            None => ProfileChoice::Auto,
        }
    }

    fn chat_policy(&self) -> Value {
        json!({
            "requestLimit": generations(self.chat_request_limit),
            "limit": generations(self.chat_limit),
            "usedToday": generations(self.chat_used()),
            "irreversible": self.chat_irreversible,
        })
    }

    /// A new PixelLab key ends every chat confirmation the owner allowed for the old one.
    fn change_credential(&mut self, credential: Option<String>) {
        if self.credential.is_some() && self.credential != credential {
            self.chat_clients.clear();
        }
        self.credential = credential;
    }

    fn summary(&self) -> Value {
        let (used, approved) = self.totals();
        json!({
            "enabled": self.enabled,
            "limit": generations(self.limit),
            "usedToday": generations(used),
            "approvedToday": generations(approved),
            "hostLimit": generations(self.host_limit),
            "hostUsedToday": generations(self.host_used()),
        })
    }

    fn status(&self) -> Value {
        let mut value = self.summary();
        value["audit"] = Value::Array(self.today().map(Entry::audit).collect());
        value["clients"] = self
            .clients
            .iter()
            .map(|(name, answer)| {
                json!({
                    "name": name,
                    "answerInAiApp": answer,
                    "confirmInChat": self.chat_clients.contains(name),
                    "profile": self.profile(name),
                })
            })
            .collect();
        value["chat"] = self.chat_policy();
        value["notify"] = json!(self.notify);
        value
    }

    fn append(&mut self, at: i64, event: Event) -> Result<(), &'static str> {
        // Keep one slot available for revocation even after a full day of activity.
        let capacity = if matches!(event, Event::Settings { enabled: false, .. }) {
            MAX_ENTRIES
        } else {
            MAX_ENTRIES - 1
        };
        if self.entries.len() >= capacity {
            return Err(FULL);
        }
        self.entries.push(Entry {
            day: self.last_day,
            at,
            event,
        });
        Ok(())
    }

    fn settings(&mut self, at: i64, enabled: bool, limit: u64) -> Result<(), &'static str> {
        if self.entries.len() == MAX_ENTRIES && !enabled && !self.enabled && limit == self.limit {
            return Ok(());
        }
        self.append(at, Event::Settings { enabled, limit })?;
        if self.enabled && !enabled {
            self.epoch = self.epoch.checked_add(1).ok_or(UNAVAILABLE)?;
        }
        self.enabled = enabled;
        self.limit = limit;
        Ok(())
    }

    fn entry_mut(&mut self, id: &str) -> Result<&mut Entry, &'static str> {
        self.entries
            .iter_mut()
            .find(|entry| entry.approval().is_some_and(|approval| approval.id == id))
            .ok_or(INVALID_GRANT)
    }
}

impl Spending {
    pub(crate) fn new(path: PathBuf) -> Self {
        Self {
            path,
            runtime: Mutex::new(Runtime::default()),
        }
    }

    pub(crate) fn dispatch(
        &self,
        action: Action,
        session: Option<&str>,
        renderer: Option<u64>,
        session_active: impl FnOnce() -> bool,
        host_attested: impl FnOnce(&str) -> bool,
    ) -> Result<Value, &'static str> {
        self.dispatch_with(
            action,
            session,
            renderer,
            Reading::now,
            session_active,
            host_attested,
        )
    }

    /// The AI apps whose owner lets them confirm requests in chat, which the broker lists `confirm_request` for.
    pub(crate) fn chat_clients(&self) -> Result<Vec<String>, &'static str> {
        let mut runtime = self.runtime.lock().map_err(|_| UNAVAILABLE)?;
        let journal = self.load(&mut runtime, Reading::now())?;
        Ok(journal.chat_clients.into_iter().collect())
    }

    /// The tool profile the owner chose per AI app, which the broker lists tools by.
    pub(crate) fn profiles(&self) -> Result<Vec<(String, Profile)>, &'static str> {
        let mut runtime = self.runtime.lock().map_err(|_| UNAVAILABLE)?;
        let journal = self.load(&mut runtime, Reading::now())?;
        Ok(journal.profiles.into_iter().collect())
    }

    fn load(&self, runtime: &mut Runtime, now: Reading) -> Result<Journal, &'static str> {
        let mut journal = match File::open(&self.path) {
            Ok(file) => {
                runtime.loaded = true;
                let mut bytes = Vec::new();
                file.take(MAX_FILE_BYTES + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| UNAVAILABLE)?;
                if bytes.len() as u64 > MAX_FILE_BYTES {
                    return Err(UNAVAILABLE);
                }
                let journal: Journal = serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE)?;
                if !journal.valid() {
                    return Err(UNAVAILABLE);
                }
                journal
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && !runtime.loaded => {
                let journal = Journal::new(now.day);
                self.save(&journal)?;
                runtime.loaded = true;
                journal
            }
            Err(_) => return Err(UNAVAILABLE),
        };
        if now.day > journal.last_day {
            journal.last_day = now.day;
            // Drop a prefix so a wall-clock correction cannot remove a later policy event
            // while keeping an earlier one. Keep grants still live on the monotonic clock.
            let first_retained = journal.entries.iter().position(|entry| {
                entry.at >= now.at.saturating_sub(RETENTION_MS)
                    || entry
                        .approval()
                        .is_some_and(|approval| runtime.issued.contains_key(&approval.id))
            });
            journal
                .entries
                .drain(..first_retained.unwrap_or(journal.entries.len()));
            self.save(&journal)?;
        }
        Ok(journal)
    }

    fn save(&self, journal: &Journal) -> Result<(), &'static str> {
        self.replace(journal)?;
        self.sync_parent()
    }

    fn replace(&self, journal: &Journal) -> Result<(), &'static str> {
        let parent = self.path.parent().ok_or(UNAVAILABLE)?;
        fs::create_dir_all(parent).map_err(|_| UNAVAILABLE)?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(|_| UNAVAILABLE)?;
        {
            let mut writer = std::io::BufWriter::new(temporary.as_file_mut());
            serde_json::to_writer(&mut writer, journal).map_err(|_| UNAVAILABLE)?;
            writer.flush().map_err(|_| UNAVAILABLE)?;
        }
        temporary.as_file().sync_all().map_err(|_| UNAVAILABLE)?;
        temporary.persist(&self.path).map_err(|_| UNAVAILABLE)?;
        Ok(())
    }

    fn sync_parent(&self) -> Result<(), &'static str> {
        #[cfg(unix)]
        File::open(self.path.parent().ok_or(UNAVAILABLE)?)
            .and_then(|directory| directory.sync_all())
            .map_err(|_| UNAVAILABLE)?;
        Ok(())
    }

    fn dispatch_with(
        &self,
        action: Action,
        session: Option<&str>,
        renderer: Option<u64>,
        clock: impl Fn() -> Reading,
        session_active: impl FnOnce() -> bool,
        host_attested: impl FnOnce(&str) -> bool,
    ) -> Result<Value, &'static str> {
        let mut runtime = self.runtime.lock().map_err(|_| UNAVAILABLE)?;
        let now = clock();
        if matches!(action, Action::Reset { .. }) {
            runtime.reset_required = true;
            runtime.pending.clear();
            runtime.issued.clear();
        } else if runtime.reset_required {
            return Err(UNAVAILABLE);
        }
        runtime.pending.retain(|id, pending| {
            matches!(&action, Action::Manual { id: submitted, .. } if submitted == id)
                || within(now.instant, pending.created, PENDING_AGE)
        });
        runtime
            .issued
            .retain(|_, created| within(now.instant, *created, GRANT_AGE));
        let mut journal = self.load(&mut runtime, now)?;

        match action {
            Action::Status => Ok(journal.status()),
            Action::Settings { enabled, limit } => {
                journal.settings(now.at, enabled, amount(limit, MAX_DAILY_LIMIT)?)?;
                self.save(&journal)?;
                runtime.policy_revision += 1;
                Ok(journal.status())
            }
            Action::HostSettings { limit } => {
                journal.host_limit = amount(limit, MAX_DAILY_LIMIT)?;
                self.save(&journal)?;
                Ok(journal.status())
            }
            Action::ChatSettings {
                request_limit,
                limit,
                irreversible,
            } => {
                journal.chat_request_limit = amount(request_limit, MAX_CHAT_REQUEST_LIMIT)?;
                journal.chat_limit = amount(limit, MAX_DAILY_LIMIT)?;
                journal.chat_irreversible = irreversible;
                self.save(&journal)?;
                Ok(journal.status())
            }
            Action::NotifySettings { enabled } => {
                journal.notify = enabled;
                self.save(&journal)?;
                Ok(journal.status())
            }
            Action::Client {
                name,
                answer_in_ai_app,
                confirm_in_chat,
                profile,
            } => {
                if !client_name(&name) {
                    return Err(INVALID_REQUEST);
                }
                let known = journal.clients.contains_key(&name);
                let changes =
                    answer_in_ai_app.is_some() || confirm_in_chat.is_some() || profile.is_some();
                if !known && journal.clients.len() >= MAX_CLIENTS {
                    // The list is full: a new app keeps the defaults and is not listed.
                    if changes {
                        return Err(CLIENTS_FULL);
                    }
                } else {
                    let answer = answer_in_ai_app
                        .or_else(|| journal.clients.get(&name).copied())
                        .unwrap_or(true);
                    let chat = confirm_in_chat.unwrap_or(journal.chat_clients.contains(&name));
                    let profile = profile.unwrap_or(journal.profile(&name));
                    if !known
                        || journal.clients.get(&name) != Some(&answer)
                        || journal.chat_clients.contains(&name) != chat
                        || journal.profile(&name) != profile
                    {
                        journal.clients.insert(name.clone(), answer);
                        if chat {
                            journal.chat_clients.insert(name.clone());
                        } else {
                            journal.chat_clients.remove(&name);
                        }
                        match profile.profile() {
                            Some(profile) => journal.profiles.insert(name.clone(), profile),
                            None => journal.profiles.remove(&name),
                        };
                        self.save(&journal)?;
                    }
                }
                Ok(journal.client(&name))
            }
            Action::Reset { credential } => {
                if credential.as_deref().is_some_and(|id| !credential_id(id)) {
                    return Err(INVALID_REQUEST);
                }
                journal.settings(now.at, false, journal.limit)?;
                journal.change_credential(credential);
                self.save(&journal)?;
                runtime.reset_required = false;
                Ok(journal.status())
            }
            Action::Request {
                id,
                maximum,
                client,
                credential,
            } => {
                if !credential_id(&credential) {
                    return Err(INVALID_REQUEST);
                }
                let policy_changed = journal.credential.as_ref() != Some(&credential);
                if policy_changed {
                    if journal.credential.is_some() {
                        // A new connection must opt in again, even if the renderer that changed it exited.
                        journal.settings(now.at, false, journal.limit)?;
                        runtime.pending.clear();
                        runtime.issued.clear();
                        runtime.policy_revision += 1;
                    }
                    journal.change_credential(Some(credential));
                }
                let approval = Approval {
                    id: id.clone(),
                    client,
                    session: session.ok_or(INVALID_REQUEST)?.to_owned(),
                    renderer: renderer.ok_or(INVALID_REQUEST)?,
                    maximum: amount(maximum, MAX_AMOUNT)?,
                };
                if !approval.valid()
                    || runtime.pending.contains_key(&id)
                    || journal
                        .entries
                        .iter()
                        .any(|entry| entry.approval().is_some_and(|approval| approval.id == id))
                {
                    return Err(INVALID_REQUEST);
                }
                let (used, _) = journal.totals();
                let automatic = journal.enabled
                    && (journal.limit == 0 || used + approval.maximum <= journal.limit);
                if automatic {
                    journal.append(
                        now.at,
                        Event::Auto {
                            approval,
                            reservation: Reservation::Reserved,
                            epoch: journal.epoch,
                        },
                    )?;
                    self.save(&journal)?;
                    runtime.issued.insert(id, now.instant);
                } else {
                    if runtime.pending.len() >= MAX_PENDING {
                        return Err("spending_pending_full");
                    }
                    if policy_changed {
                        self.save(&journal)?;
                    }
                    let policy_revision = runtime.policy_revision;
                    runtime.pending.insert(
                        id,
                        Pending {
                            approval,
                            created: now.instant,
                            policy_revision,
                        },
                    );
                }
                let mut value = journal.summary();
                value["automatic"] = json!(automatic);
                Ok(value)
            }
            Action::Manual {
                id,
                limit,
                host,
                chat,
            } => {
                let pending = runtime.pending.get(&id).ok_or(INVALID_REQUEST)?;
                if !pending.approval.belongs_to(session, renderer)
                    || !session_active()
                    || journal
                        .entries
                        .iter()
                        .any(|entry| entry.approval().is_some_and(|approval| approval.id == id))
                {
                    return Err(INVALID_REQUEST);
                }
                // The pending decision is claimed under the journal mutex before saving either outcome.
                let now = clock();
                if !within(now.instant, pending.created, PENDING_AGE) {
                    runtime.pending.remove(&id);
                    return Err(APPROVAL_EXPIRED);
                }
                let event = match (host, chat) {
                    // An answer in the AI app cannot change policy, and stays within its own allowance.
                    (Some(_), _) | (_, Some(_)) if limit.is_some() => return Err(INVALID_REQUEST),
                    (Some(_), Some(_)) => return Err(INVALID_REQUEST),
                    (None, Some(ChatAnswer { client, reply })) => {
                        let maximum = pending.approval.maximum;
                        if !journal.chat_clients.contains(&client)
                            || !valid_text(&reply, MAX_CHAT_REPLY)
                        {
                            return Err(INVALID_REQUEST);
                        }
                        if maximum > journal.chat_request_limit
                            || journal.chat_limit == 0
                            || journal.chat_used() + maximum > journal.chat_limit
                        {
                            return Err(CHAT_LIMIT);
                        }
                        Event::Chat {
                            approval: pending.approval.clone(),
                            reply,
                        }
                    }
                    (Some(continuation), None) => {
                        let maximum = pending.approval.maximum;
                        if journal.host_limit == 0
                            || journal.host_used() + maximum > journal.host_limit
                        {
                            return Err(HOST_LIMIT);
                        }
                        if !host_attested(&continuation) {
                            return Err(INVALID_REQUEST);
                        }
                        Event::Host(pending.approval.clone())
                    }
                    (None, None) => Event::Manual(pending.approval.clone()),
                };
                let policy_saved =
                    limit.is_some() && pending.policy_revision == runtime.policy_revision;
                if policy_saved {
                    journal.settings(now.at, true, amount(limit.unwrap(), MAX_DAILY_LIMIT)?)?;
                }
                journal.append(now.at, event)?;
                self.replace(&journal)?;
                runtime.pending.remove(&id);
                if policy_saved {
                    runtime.policy_revision += 1;
                }
                if self.sync_parent().is_err() {
                    // The replacement is visible. Report the committed decision even if crash durability is uncertain.
                    eprintln!("PixelDoll could not sync the spending journal directory.");
                }
                Ok(json!({ "policySaved": policy_saved }))
            }
            Action::Cancel { id } => {
                if let Some(pending) = runtime.pending.get(&id) {
                    if !pending.approval.belongs_to(session, renderer) {
                        return Err(INVALID_REQUEST);
                    }
                    runtime.pending.remove(&id);
                }
                Ok(Value::Null)
            }
            Action::Settle { id, used } => {
                let used = amount(used, MAX_AMOUNT)?;
                let entry = journal.entry_mut(&id)?;
                let Event::Auto {
                    approval,
                    reservation,
                    ..
                } = &mut entry.event
                else {
                    return Err(INVALID_GRANT);
                };
                if !approval.belongs_to(session, renderer) || used > approval.maximum {
                    return Err(INVALID_GRANT);
                }
                match reservation {
                    Reservation::Reserved => {
                        *reservation = Reservation::Settled(used);
                        // Stop verification before making released budget available to another grant.
                        runtime.issued.remove(&id);
                        self.save(&journal)?;
                    }
                    Reservation::Settled(previous) if *previous == used => {}
                    Reservation::Settled(_) => return Err(INVALID_GRANT),
                }
                Ok(Value::Null)
            }
            Action::Verify { id } => {
                if !journal.enabled || !runtime.issued.contains_key(&id) {
                    return Err(INVALID_GRANT);
                }
                let epoch = journal.epoch;
                let entry = journal.entry_mut(&id)?;
                // Check the session last: it may have ended while this waited for the journal.
                match &entry.event {
                    Event::Auto {
                        approval,
                        reservation: Reservation::Reserved,
                        epoch: granted_epoch,
                    } if *granted_epoch == epoch
                        && approval.belongs_to(session, renderer)
                        && session_active() =>
                    {
                        Ok(Value::Null)
                    }
                    _ => Err(INVALID_GRANT),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture {
        _directory: tempfile::TempDir,
        spending: Spending,
        now: Reading,
    }

    impl Fixture {
        fn new() -> Self {
            let directory = tempfile::tempdir().unwrap();
            Self {
                spending: Spending::new(directory.path().join("spending.json")),
                _directory: directory,
                now: Reading::now(),
            }
        }

        fn run(&self, action: Action) -> Result<Value, &'static str> {
            self.as_owner(action, "session", 7)
        }

        fn as_owner(
            &self,
            action: Action,
            session: &str,
            renderer: u64,
        ) -> Result<Value, &'static str> {
            self.spending.dispatch_with(
                action,
                Some(session),
                Some(renderer),
                || self.now,
                || true,
                |_| false,
            )
        }

        fn settings(&self, enabled: bool, limit: f64) {
            self.run(Action::Settings { enabled, limit }).unwrap();
        }

        fn elapsed(&mut self, duration: Duration) {
            self.now.at += duration.as_millis() as i64;
            self.now.instant += duration;
        }
    }

    fn request(id: &str, maximum: f64) -> Action {
        Action::Request {
            id: id.into(),
            maximum,
            client: "Test AI app".into(),
            credential: "1".repeat(64),
        }
    }

    fn verify(id: &str) -> Action {
        Action::Verify { id: id.into() }
    }

    fn settle(id: &str, used: f64) -> Action {
        Action::Settle {
            id: id.into(),
            used,
        }
    }

    fn manual(id: &str, limit: Option<f64>) -> Action {
        Action::Manual {
            id: id.into(),
            limit,
            host: None,
            chat: None,
        }
    }

    fn hosted(id: &str) -> Action {
        Action::Manual {
            id: id.into(),
            limit: None,
            host: Some(format!("asked-{id}")),
            chat: None,
        }
    }

    #[test]
    fn spending_host_answers_need_attestation_and_stay_within_their_allowance() {
        let mut fixture = Fixture::new();
        let attested = |action: Action, answered: bool| {
            fixture.spending.dispatch_with(
                action,
                Some("session"),
                Some(7),
                || fixture.now,
                || true,
                |continuation: &str| answered && continuation.starts_with("asked-"),
            )
        };
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(status["hostLimit"], 200.0);
        assert_eq!(status["hostUsedToday"], 0.0);

        fixture.run(request("unanswered", 20.0)).unwrap();
        assert_eq!(attested(hosted("unanswered"), false), Err(INVALID_REQUEST));
        // A host answer can never turn on automatic approval.
        assert_eq!(
            attested(
                Action::Manual {
                    id: "unanswered".into(),
                    limit: Some(50.0),
                    host: Some("asked-unanswered".into()),
                    chat: None,
                },
                true
            ),
            Err(INVALID_REQUEST)
        );
        assert_eq!(
            attested(hosted("unanswered"), true),
            Ok(json!({ "policySaved": false }))
        );
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(status["enabled"], false);
        assert_eq!(status["hostUsedToday"], 20.0);
        assert_eq!(status["approvedToday"], 20.0);
        assert_eq!(status["audit"][0]["kind"], "host");

        fixture.run(request("over", 180.01)).unwrap();
        assert_eq!(attested(hosted("over"), true), Err(HOST_LIMIT));
        // Refused over the allowance, the same prompt can still be answered in PixelDoll.
        assert_eq!(
            fixture.run(manual("over", None)),
            Ok(json!({ "policySaved": false }))
        );
        fixture.run(request("fits", 180.0)).unwrap();
        assert_eq!(
            attested(hosted("fits"), true),
            Ok(json!({ "policySaved": false }))
        );
        assert_eq!(fixture.run(Action::Status).unwrap()["hostUsedToday"], 200.0);

        let status = fixture.run(Action::HostSettings { limit: 0.0 }).unwrap();
        assert_eq!(status["hostLimit"], 0.0);
        fixture.run(request("off", 0.01)).unwrap();
        assert_eq!(attested(hosted("off"), true), Err(HOST_LIMIT));
        fixture.spending = Spending::new(fixture.spending.path.clone());
        assert_eq!(fixture.run(Action::Status).unwrap()["hostLimit"], 0.0);
    }

    #[test]
    fn spending_remembers_each_ai_app_answer_preference() {
        let fixture = Fixture::new();
        let client = |name: &str, answer: Option<bool>| {
            fixture
                .run(Action::Client {
                    name: name.into(),
                    answer_in_ai_app: answer,
                    confirm_in_chat: None,
                    profile: None,
                })
                .map(|value| value["answerInAiApp"].clone())
        };
        assert_eq!(client("claude-code", None), Ok(json!(true)));
        assert_eq!(client("claude-code", Some(false)), Ok(json!(false)));
        assert_eq!(client("claude-code", None), Ok(json!(false)));
        assert_eq!(client("bad\nname", None), Err(INVALID_REQUEST));
        assert_eq!(client(&"x".repeat(81), None), Err(INVALID_REQUEST));
        assert_eq!(
            fixture.run(Action::Status).unwrap()["clients"],
            json!([{ "name": "claude-code", "answerInAiApp": false, "confirmInChat": false, "profile": "auto" }])
        );
        let choose = |choice: ProfileChoice| {
            fixture
                .run(Action::Client {
                    name: "claude-code".into(),
                    answer_in_ai_app: None,
                    confirm_in_chat: None,
                    profile: Some(choice),
                })
                .unwrap()["profile"]
                .clone()
        };
        let compact = Profile::parse("compact").unwrap();
        assert_eq!(
            choose(ProfileChoice::Named(compact.clone())),
            json!("compact")
        );
        assert_eq!(
            fixture.spending.profiles(),
            Ok(vec![("claude-code".into(), compact)])
        );
        // A profile a newer site defines is stored as named; the broker resolves it against the catalog.
        assert_eq!(
            choose(ProfileChoice::Named(Profile::parse("minimal").unwrap())),
            json!("minimal")
        );
        for profile in ["Full", "", "two words"] {
            assert!(
                serde_json::from_value::<Action>(
                    json!({ "kind": "client", "name": "claude-code", "profile": profile })
                )
                .is_err()
            );
        }
        assert_eq!(
            client("claude-code", None),
            Ok(json!(false)),
            "a later answer keeps the profile"
        );
        assert_eq!(choose(ProfileChoice::Auto), json!("auto"));
        assert_eq!(fixture.spending.profiles(), Ok(vec![]));
        for index in 1..MAX_CLIENTS {
            client(&format!("app {index}"), None).unwrap();
        }
        assert_eq!(client("one more", None), Ok(json!(true)));
        assert_eq!(client("one more", Some(false)), Err(CLIENTS_FULL));
        assert_eq!(
            fixture.run(Action::Status).unwrap()["clients"]
                .as_array()
                .unwrap()
                .len(),
            MAX_CLIENTS
        );
    }

    fn chatted(id: &str, client: &str) -> Action {
        Action::Manual {
            id: id.into(),
            limit: None,
            host: None,
            chat: Some(ChatAnswer {
                client: client.into(),
                reply: "Yes, go ahead".into(),
            }),
        }
    }

    fn confirm_in_chat(fixture: &Fixture, name: &str, on: bool) -> Value {
        fixture
            .run(Action::Client {
                name: name.into(),
                answer_in_ai_app: None,
                confirm_in_chat: Some(on),
                profile: None,
            })
            .unwrap()
    }

    #[test]
    fn spending_chat_confirmation_is_opt_in_per_app_and_capped() {
        let fixture = Fixture::new();
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(
            status["chat"],
            json!({ "requestLimit": 10.0, "limit": 30.0, "usedToday": 0.0, "irreversible": "recoverable" })
        );
        assert_eq!(status["notify"], true);

        // Off by default: an app that never got the owner's opt-in cannot confirm in chat.
        fixture.run(request("off", 5.0)).unwrap();
        assert_eq!(fixture.run(chatted("off", "Claude")), Err(INVALID_REQUEST));
        let client = confirm_in_chat(&fixture, "Claude", true);
        assert_eq!(client["confirmInChat"], true);
        assert_eq!(client["answerInAiApp"], true);
        assert_eq!(fixture.run(chatted("off", "Other")), Err(INVALID_REQUEST));

        // Per request: at most 10 generations by default.
        fixture.run(request("large", 10.01)).unwrap();
        assert_eq!(fixture.run(chatted("large", "Claude")), Err(CHAT_LIMIT));
        // An answer in chat can never change policy.
        assert_eq!(
            fixture.run(Action::Manual {
                id: "off".into(),
                limit: Some(50.0),
                host: None,
                chat: Some(ChatAnswer {
                    client: "Claude".into(),
                    reply: "yes".into()
                }),
            }),
            Err(INVALID_REQUEST)
        );
        assert_eq!(
            fixture.run(chatted("off", "Claude")),
            Ok(json!({ "policySaved": false }))
        );
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(status["chat"]["usedToday"], 5.0);
        assert_eq!(status["audit"][0]["kind"], "chat");
        assert_eq!(status["audit"][0]["reply"], "Yes, go ahead");

        // Per day: 30 generations by default, separate from the host allowance.
        for id in ["a", "b"] {
            fixture.run(request(id, 10.0)).unwrap();
            fixture.run(chatted(id, "Claude")).unwrap();
        }
        fixture.run(request("over", 5.01)).unwrap();
        assert_eq!(fixture.run(chatted("over", "Claude")), Err(CHAT_LIMIT));
        assert_eq!(fixture.run(Action::Status).unwrap()["hostUsedToday"], 0.0);

        // The owner's limits: the per-request ceiling is 50, and 0 a day turns chat approvals off.
        assert_eq!(
            fixture.run(Action::ChatSettings {
                request_limit: 50.01,
                limit: 30.0,
                irreversible: Irreversible::Never
            }),
            Err("spending_invalid_amount")
        );
        let status = fixture
            .run(Action::ChatSettings {
                request_limit: 50.0,
                limit: 0.0,
                irreversible: Irreversible::Never,
            })
            .unwrap();
        assert_eq!(status["chat"]["irreversible"], "never");
        fixture.run(request("closed", 1.0)).unwrap();
        assert_eq!(fixture.run(chatted("closed", "Claude")), Err(CHAT_LIMIT));

        let status = fixture
            .run(Action::NotifySettings { enabled: false })
            .unwrap();
        assert_eq!(status["notify"], false);
    }

    #[test]
    fn spending_chat_confirmation_ends_with_the_pixellab_key() {
        let fixture = Fixture::new();
        fixture.run(request("first", 1.0)).unwrap();
        confirm_in_chat(&fixture, "Claude", true);
        assert_eq!(
            fixture.spending.chat_clients(),
            Ok(vec!["Claude".to_owned()])
        );
        // The same key keeps it.
        fixture
            .run(Action::Reset {
                credential: Some("1".repeat(64)),
            })
            .unwrap();
        assert_eq!(fixture.spending.chat_clients().unwrap().len(), 1);
        fixture
            .run(Action::Reset {
                credential: Some("2".repeat(64)),
            })
            .unwrap();
        assert!(fixture.spending.chat_clients().unwrap().is_empty());
        assert_eq!(
            fixture.run(Action::Status).unwrap()["clients"][0]["confirmInChat"],
            false
        );
    }

    #[test]
    fn spending_manual_is_bound_to_pending_and_consumed_once() {
        let fixture = Fixture::new();
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(status["enabled"], false);
        assert_eq!(status["limit"], 100.0);
        assert_eq!(
            fixture.run(manual("absent", Some(10.0))),
            Err(INVALID_REQUEST)
        );
        assert_eq!(
            fixture.run(request("exact", 20.25)).unwrap()["automatic"],
            false
        );
        assert_eq!(
            fixture.as_owner(manual("exact", None), "different", 7),
            Err(INVALID_REQUEST)
        );
        assert_eq!(
            fixture.as_owner(manual("exact", None), "session", 8),
            Err(INVALID_REQUEST)
        );
        assert_eq!(
            fixture.run(manual("exact", Some(15.0))),
            Ok(json!({ "policySaved": true }))
        );
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(status["limit"], 15.0);
        assert_eq!(status["enabled"], true);
        assert_eq!(status["usedToday"], 0.0);
        assert_eq!(status["approvedToday"], 20.25);
        assert_eq!(status["audit"][0]["kind"], "settings");
        assert_eq!(status["audit"][1]["kind"], "manual");
        assert_eq!(status["audit"][1]["client"], "Test AI app");
        assert_eq!(
            fixture.run(manual("exact", Some(30.0))),
            Err(INVALID_REQUEST)
        );
        assert_eq!(fixture.run(verify("exact")), Err(INVALID_GRANT));
    }

    #[test]
    fn spending_pending_expires_and_cancel_checks_owner() {
        let mut fixture = Fixture::new();
        let cancel = || Action::Cancel {
            id: "cancel".into(),
        };
        fixture.run(request("cancel", 5.0)).unwrap();
        assert_eq!(
            fixture.as_owner(cancel(), "session", 8),
            Err(INVALID_REQUEST)
        );
        assert_eq!(fixture.run(cancel()), Ok(Value::Null));
        assert_eq!(fixture.run(manual("cancel", None)), Err(INVALID_REQUEST));
        fixture.run(request("expire", 5.0)).unwrap();
        fixture.elapsed(PENDING_AGE + Duration::from_millis(1));
        assert_eq!(
            fixture.run(manual("expire", Some(50.0))),
            Err(APPROVAL_EXPIRED)
        );
        assert_eq!(fixture.run(Action::Status).unwrap()["enabled"], false);
    }

    #[test]
    fn spending_manual_checks_expiry_and_session_at_the_commit_point() {
        let fixture = Fixture::new();
        fixture.run(request("slow", 5.0)).unwrap();
        let readings = std::cell::Cell::new(0);
        assert_eq!(
            fixture.spending.dispatch_with(
                manual("slow", Some(50.0)),
                Some("session"),
                Some(7),
                || {
                    let mut now = fixture.now;
                    if readings.replace(readings.get() + 1) > 0 {
                        now.instant += PENDING_AGE + Duration::from_millis(1);
                    }
                    now
                },
                || true,
                |_| false,
            ),
            Err(APPROVAL_EXPIRED)
        );
        fixture.run(request("closed", 5.0)).unwrap();
        assert_eq!(
            fixture.spending.dispatch_with(
                manual("closed", Some(50.0)),
                Some("session"),
                Some(7),
                || fixture.now,
                || false,
                |_| false,
            ),
            Err(INVALID_REQUEST)
        );
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(status["enabled"], false);
        assert_eq!(status["approvedToday"], 0.0);
    }

    #[test]
    fn spending_reservation_survives_restart_and_settlement_is_idempotent() {
        let mut fixture = Fixture::new();
        fixture.settings(true, 10.0);
        assert_eq!(
            fixture.run(request("held", 9.0)).unwrap()["automatic"],
            true
        );
        assert_eq!(fixture.run(verify("held")), Ok(Value::Null));
        assert_eq!(
            fixture.as_owner(verify("held"), "session", 8),
            Err(INVALID_GRANT)
        );
        assert_eq!(
            fixture.spending.dispatch_with(
                verify("held"),
                Some("session"),
                Some(7),
                || fixture.now,
                || false,
                |_| false,
            ),
            Err(INVALID_GRANT)
        );
        fixture.spending = Spending::new(fixture.spending.path.clone());
        assert_eq!(fixture.run(Action::Status).unwrap()["usedToday"], 9.0);
        assert_eq!(
            fixture.run(request("new", 2.0)).unwrap()["automatic"],
            false
        );
        assert_eq!(
            fixture.as_owner(settle("held", 2.0), "other", 7),
            Err(INVALID_GRANT)
        );
        assert_eq!(
            fixture.as_owner(settle("held", 2.0), "session", 8),
            Err(INVALID_GRANT)
        );
        assert_eq!(fixture.run(settle("held", 9.01)), Err(INVALID_GRANT));
        assert_eq!(fixture.run(settle("held", 2.0)), Ok(Value::Null));
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(status["usedToday"], 2.0);
        assert_eq!(status["approvedToday"], 9.0);
        assert_eq!(status["audit"][1]["used"], 2.0);
        assert_eq!(fixture.run(settle("held", 2.0)), Ok(Value::Null));
        assert_eq!(fixture.run(Action::Status).unwrap(), status);
        assert_eq!(fixture.run(settle("held", 0.0)), Err(INVALID_GRANT));
        assert_eq!(fixture.run(verify("held")), Err(INVALID_GRANT));
        assert_eq!(
            fixture.run(request("fits", 8.0)).unwrap()["automatic"],
            true
        );
    }

    #[test]
    fn spending_policy_epochs_and_age_control_verification() {
        let mut fixture = Fixture::new();
        fixture.settings(true, 10.0);
        fixture.run(request("old", 5.0)).unwrap();
        fixture.settings(true, 1.0);
        assert_eq!(fixture.run(verify("old")), Ok(Value::Null));
        fixture.settings(false, 1.0);
        fixture.settings(true, 10.0);
        assert_eq!(fixture.run(verify("old")), Err(INVALID_GRANT));
        fixture.run(request("after", 5.0)).unwrap();
        fixture.elapsed(GRANT_AGE);
        assert_eq!(fixture.run(verify("after")), Ok(Value::Null));
        fixture.elapsed(Duration::from_millis(1));
        assert_eq!(fixture.run(verify("after")), Err(INVALID_GRANT));
        fixture.run(request("pending", 5.0)).unwrap();
        fixture.run(Action::Reset { credential: None }).unwrap();
        assert_eq!(
            fixture.run(manual("pending", Some(10.0))),
            Err(INVALID_REQUEST)
        );
        fixture.spending = Spending::new(fixture.spending.path.clone());
        assert_eq!(fixture.run(Action::Status).unwrap()["enabled"], false);
        assert_eq!(fixture.run(Action::Status).unwrap()["usedToday"], 10.0);
    }

    #[test]
    fn spending_day_floor_persists_and_live_grants_cross_rollover() {
        let mut fixture = Fixture::new();
        fixture.settings(true, 10.0);
        fixture.run(request("yesterday", 10.0)).unwrap();
        fixture.now.day = fixture.now.day.succ_opt().unwrap();
        fixture.elapsed(Duration::from_secs(1));
        // A calendar or wall-clock correction does not change the grant's monotonic age.
        fixture.now.at += 2 * RETENTION_MS;
        assert_eq!(fixture.run(Action::Status).unwrap()["usedToday"], 0.0);
        assert_eq!(fixture.run(verify("yesterday")), Ok(Value::Null));
        fixture.run(request("today", 10.0)).unwrap();
        assert_eq!(fixture.run(settle("yesterday", 1.0)), Ok(Value::Null));
        assert_eq!(fixture.run(Action::Status).unwrap()["usedToday"], 10.0);
        fixture.spending = Spending::new(fixture.spending.path.clone());
        fixture.now.day = fixture.now.day.pred_opt().unwrap();
        assert_eq!(
            fixture.run(request("rollback", 0.01)).unwrap()["automatic"],
            false
        );
        assert_eq!(
            fixture.run(Action::Status).unwrap()["audit"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn spending_rejects_incomplete_storage_and_invalid_amounts() {
        let fixture = Fixture::new();
        fixture.settings(true, 0.0);
        assert_eq!(
            fixture.run(request("unlimited", 500.0)).unwrap()["automatic"],
            true
        );
        assert_eq!(fixture.run(request("zero", 0.0)), Err(INVALID_REQUEST));
        for invalid in [
            f64::NAN,
            f64::INFINITY,
            -0.01,
            0.001,
            0.000_000_000_001,
            500.01,
        ] {
            assert_eq!(
                fixture.run(request("invalid", invalid)),
                Err("spending_invalid_amount")
            );
        }
        fs::write(&fixture.spending.path, r#"{"version":1,"enabled":true}"#).unwrap();
        assert_eq!(fixture.run(request("corrupt", 0.0)), Err(UNAVAILABLE));
        fs::remove_file(&fixture.spending.path).unwrap();
        assert_eq!(fixture.run(Action::Status), Err(UNAVAILABLE));
    }

    #[test]
    fn spending_policy_does_not_follow_a_replaced_credential_after_restart() {
        let fixture = Fixture::new();
        fixture.settings(true, 100.0);
        assert_eq!(
            fixture.run(request("before", 60.0)).unwrap()["automatic"],
            true
        );

        let reloaded = Spending::new(fixture.spending.path.clone());
        let result = reloaded
            .dispatch_with(
                Action::Request {
                    id: "after".into(),
                    maximum: 40.0,
                    client: "Other AI app".into(),
                    credential: "2".repeat(64),
                },
                Some("session"),
                Some(7),
                || fixture.now,
                || true,
                |_| false,
            )
            .unwrap();
        assert_eq!(result["automatic"], false);
        assert_eq!(result["enabled"], false);
        assert_eq!(result["usedToday"], 60.0);
    }

    #[test]
    fn spending_fresh_settings_consent_uses_the_replacement_credential() {
        let mut fixture = Fixture::new();
        fixture.settings(true, 100.0);
        fixture.run(request("before", 60.0)).unwrap();
        let replacement = "2".repeat(64);
        fixture
            .run(Action::Reset {
                credential: Some(replacement.clone()),
            })
            .unwrap();
        fixture.settings(true, 100.0);
        fixture.spending = Spending::new(fixture.spending.path.clone());
        let result = fixture
            .run(Action::Request {
                id: "after".into(),
                maximum: 40.0,
                client: "Test AI app".into(),
                credential: replacement,
            })
            .unwrap();
        assert_eq!(result["automatic"], true);
        assert_eq!(result["enabled"], true);
        assert_eq!(result["usedToday"], 100.0);
    }

    #[test]
    fn spending_a_stale_prompt_cannot_turn_policy_back_on() {
        let fixture = Fixture::new();
        assert_eq!(
            fixture.run(request("earlier", 12.0)).unwrap()["automatic"],
            false
        );
        fixture.settings(true, 100.0);
        fixture.settings(false, 100.0);
        let result = fixture.run(manual("earlier", Some(0.0))).unwrap();
        assert_eq!(result["policySaved"], false);
        let status = fixture.run(Action::Status).unwrap();
        assert_eq!(status["enabled"], false);
        assert_eq!(status["approvedToday"], 12.0);
    }

    #[test]
    fn spending_full_journal_keeps_a_slot_for_revocation() {
        let fixture = Fixture::new();
        let mut journal = Journal::new(fixture.now.day);
        for _ in 0..MAX_ENTRIES - 1 {
            journal.settings(fixture.now.at, true, 10_000).unwrap();
        }
        fixture.spending.save(&journal).unwrap();
        assert_eq!(fixture.run(request("overflow", 1.0)), Err(FULL));
        assert_eq!(
            fixture.run(Action::Reset { credential: None }).unwrap()["enabled"],
            false
        );
        assert_eq!(
            fixture.run(Action::Reset { credential: None }).unwrap()["enabled"],
            false
        );
    }
}
