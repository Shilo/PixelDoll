mod clients;
mod edit;
mod file;

#[cfg(test)]
mod tests;

use clients::{client, Client, Roots, Target};
use edit::{Entry, Format, Insertion};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ready,
    Connected,
    Manual,
    Conflict,
    Error,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientRow {
    pub id: &'static str,
    pub name: &'static str,
    pub status: Status,
    pub managed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail_code: Option<&'static str>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientOutcome {
    #[serde(flatten)]
    pub row: ClientRow,
    pub changed: bool,
    pub recovery_available: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryStatus {
    pub id: String,
    pub config_path: PathBuf,
    pub backup_path: Option<PathBuf>,
    pub detail_code: &'static str,
}

/// The exact config files one client change will write, resolved for confirmation.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ClientChange {
    pub id: String,
    pub name: &'static str,
    pub add: bool,
    pub config_paths: Vec<PathBuf>,
}

pub struct Registration {
    installed_launcher: PathBuf,
    state: PathBuf,
    test_root: Option<PathBuf>,
}

impl Registration {
    pub fn new(installed_launcher: PathBuf, state_directory: PathBuf) -> Self {
        Self {
            installed_launcher,
            state: state_directory.join("registration-v1"),
            test_root: None,
        }
    }

    /// Override all discovery roots for offline fixtures.
    pub fn with_test_root(mut self, root: PathBuf) -> Self {
        self.test_root = Some(root);
        self
    }

    pub fn detect(&self) -> Vec<ClientRow> {
        self.detect_with_state()
            .unwrap_or_else(|code| vec![global_error(code)])
    }

    #[cfg(test)]
    pub fn connect(&self) -> Vec<ClientOutcome> {
        self.change_clients(true, None)
            .unwrap_or_else(|code| vec![outcome(global_error(code), false, false)])
    }

    pub fn disconnect(&self) -> Vec<ClientOutcome> {
        self.change_clients(false, None)
            .unwrap_or_else(|code| vec![outcome(global_error(code), false, false)])
    }

    #[cfg(test)]
    pub fn add_client(&self, id: &str) -> Result<ClientOutcome, &'static str> {
        self.apply_client(&self.prepare_client(id, true)?)
    }

    #[cfg(test)]
    pub fn remove_client(&self, id: &str) -> Result<ClientOutcome, &'static str> {
        self.apply_client(&self.prepare_client(id, false)?)
    }

    /// Resolve the config files an Add or Remove would write so the user can
    /// confirm them before [`Registration::apply_client`] runs.
    pub fn prepare_client(&self, id: &str, add: bool) -> Result<ClientChange, &'static str> {
        let client = client(id).ok_or("client_not_found")?;
        let roots = add.then(|| self.roots()).transpose()?;
        let tasks = self.plan(roots.as_ref(), &self.records()?, Some(id));
        if tasks.is_empty() {
            return Err("client_not_found");
        }
        if add && tasks.len() > 1 {
            return Err("ambiguous_profile");
        }
        Ok(ClientChange {
            id: id.into(),
            name: client.name,
            add,
            config_paths: config_paths(&tasks),
        })
    }

    /// Apply a confirmed change only while it still targets the same files.
    pub fn apply_client(&self, change: &ClientChange) -> Result<ClientOutcome, &'static str> {
        let selection = (change.id.as_str(), change.config_paths.as_slice());
        let mut outcomes = self
            .change_clients(change.add, Some(selection))?
            .into_iter();
        let mut combined = outcomes.next().ok_or("client_not_found")?;
        for result in outcomes {
            combined.changed |= result.changed;
            combined.recovery_available |= result.recovery_available;
            if combined.row.status == Status::Ready && result.row.status != Status::Ready {
                combined.row = result.row;
            }
        }
        Ok(combined)
    }

    pub fn unregister(&self) -> Result<(), &'static str> {
        if self
            .disconnect()
            .iter()
            .all(|outcome| outcome.row.status == Status::Ready)
        {
            Ok(())
        } else {
            Err("Registration cleanup failed")
        }
    }

    pub fn setup(&self, client_id: &str) -> Option<String> {
        let client = client(client_id)?;
        Some(client.format.setup(self.launcher().ok()?))
    }

    pub fn recovery(&self) -> Vec<RecoveryStatus> {
        match self.records() {
            Ok(records) => records
                .iter()
                .map(|record| self.recovery_status(record))
                .collect(),
            Err(detail_code) => vec![RecoveryStatus {
                id: "registration".into(),
                config_path: self.state.clone(),
                backup_path: None,
                detail_code,
            }],
        }
    }

    fn launcher(&self) -> Result<&str, &'static str> {
        self.check_path(&self.installed_launcher)?;
        self.installed_launcher.to_str().ok_or("invalid_launcher")
    }

    fn roots(&self) -> Result<Roots, &'static str> {
        self.check_path(&self.state)?;
        self.launcher()?;
        match &self.test_root {
            Some(root) => Ok(Roots::fixture(root)),
            None => Roots::current().ok_or("profile_unavailable"),
        }
    }

    fn validate_scope(&self, path: &Path) -> Result<(), &'static str> {
        file::validate_absolute(path)?;
        if let Some(root) = &self.test_root {
            file::safe_path(root)?;
            if path
                .strip_prefix(root)
                .ok()
                .is_none_or(|rest| rest.as_os_str().is_empty())
            {
                return Err("outside_test_root");
            }
        }
        Ok(())
    }

    fn check_path(&self, path: &Path) -> Result<(), &'static str> {
        self.validate_scope(path)?;
        file::safe_path(path)
    }

    fn detect_with_state(&self) -> Result<Vec<ClientRow>, &'static str> {
        let targets = self.roots()?.detect();
        let records = self.records()?;
        Ok(tasks(targets, &records)
            .into_iter()
            .map(|task| {
                let mut row = self
                    .status(&task, &records)
                    .unwrap_or_else(|code| error_row(task.client, code));
                row.managed = active_records(&records).any(|record| {
                    record.id == task.client.id && task.target.as_ref() == Ok(&record.config_path)
                });
                row
            })
            .collect())
    }

    fn status(&self, task: &Task, records: &[Record]) -> Result<ClientRow, &'static str> {
        let path = match &task.target {
            Ok(path) => path,
            Err(code) => return Ok(discovery_error(task.client, code)),
        };
        self.check_path(path)?;
        let record = find_record(records, task.client.id, path);
        let config = Config::read(path, task.client.format)?;
        let current = self.launcher()?;
        let owner = owner_for(record, &config)?;
        let launcher = owner.map_or(current, |owner| owner.launcher.as_str());
        let entry = task.client.format.inspect(config.input(), launcher)?;
        let row = match (entry, owner) {
            (Entry::Exact, Some(_)) if !task.discovered => row(
                task.client,
                Status::Manual,
                Some("previous_profile_registered"),
            ),
            (Entry::Exact, Some(_)) if launcher == current => {
                row(task.client, Status::Connected, None)
            }
            (Entry::Exact, Some(_)) => row(task.client, Status::Conflict, Some("launcher_changed")),
            (Entry::Absent, _) if task.discovered => row(task.client, Status::Ready, None),
            (Entry::Absent, _) => row(task.client, Status::Manual, Some("profile_unverified")),
            _ => row(task.client, Status::Conflict, Some("entry_not_owned")),
        };
        Ok(row)
    }

    fn change_clients(
        &self,
        connect: bool,
        selected: Option<(&str, &[PathBuf])>,
    ) -> Result<Vec<ClientOutcome>, &'static str> {
        let roots = connect.then(|| self.roots()).transpose()?;
        let launcher = connect
            .then(|| self.launcher())
            .transpose()?
            .unwrap_or_default();
        let id = selected.map(|(id, _)| id);
        let records = self.records()?;
        if self.plan(roots.as_ref(), &records, id).is_empty() {
            return Ok(vec![]);
        }
        let _lock = file::lock(&self.state)?;
        // Refresh detection and state under the lock. A second PixelDoll process
        // may have completed a transaction while this operation was starting.
        let mut records = self.records()?;
        let tasks = self.plan(roots.as_ref(), &records, id);
        if connect && selected.is_some() && tasks.len() > 1 {
            return Err("ambiguous_profile");
        }
        if selected.is_some_and(|(_, confirmed)| config_paths(&tasks) != confirmed) {
            return Err("target_changed");
        }
        Ok(tasks
            .into_iter()
            .map(|task| {
                let changed = self.change(&task, &mut records, connect, launcher);
                let available = task
                    .target
                    .as_ref()
                    .ok()
                    .and_then(|path| find_record(&records, task.client.id, path))
                    .is_some_and(|record| self.recovery_status(record).backup_path.is_some());
                match changed {
                    Ok((row, changed)) => outcome(row, changed, available),
                    Err(code) => outcome(error_row(task.client, code), false, available),
                }
            })
            .collect())
    }

    fn plan(&self, roots: Option<&Roots>, records: &[Record], selected: Option<&str>) -> Vec<Task> {
        let mut candidates = match roots {
            Some(roots) => tasks(roots.detect(), records),
            None => active_records(records).map(Task::recorded).collect(),
        };
        if let Some(id) = selected {
            candidates.retain(|task| task.client.id == id);
        }
        candidates
    }

    fn change(
        &self,
        task: &Task,
        records: &mut Vec<Record>,
        connect: bool,
        launcher: &str,
    ) -> Result<(ClientRow, bool), &'static str> {
        let client = task.client;
        let path = match &task.target {
            Ok(path) => path,
            Err(code) => return Ok((discovery_error(client, code), false)),
        };
        self.check_path(path)?;
        let record = find_record(records, client.id, path);
        let config = Config::read(path, client.format)?;
        let owner = owner_for(record, &config)?;
        let launcher_to_check = owner.map_or(launcher, |owner| &owner.launcher);
        let entry = if connect {
            client.format.inspect(config.input(), launcher_to_check)?
        } else {
            client
                .format
                .inspect_for_disconnect(config.input(), launcher_to_check)?
        };

        if entry == Entry::Other || (entry == Entry::Exact && owner.is_none()) {
            return Err("entry_not_owned");
        }
        if connect && !task.discovered {
            let code = if owner.is_some() && entry == Entry::Exact {
                "previous_profile_registered"
            } else {
                "profile_unverified"
            };
            return Ok((row(client, Status::Manual, Some(code)), false));
        }
        if connect && entry == Entry::Exact {
            let owner = owner.expect("exact entry already checked");
            let row = if owner.launcher == launcher {
                if let Some(record) =
                    record.filter(|record| matches!(record.link, Link::PendingConnect { .. }))
                {
                    let mut committed = record.clone();
                    committed.link = Link::Owned(owner.clone());
                    self.store_record(records, committed)?;
                }
                row(client, Status::Connected, None)
            } else {
                row(client, Status::Conflict, Some("launcher_changed"))
            };
            return Ok((row, false));
        }
        if !connect && entry == Entry::Absent {
            if let Some(record) = record.filter(|record| !matches!(record.link, Link::Inactive)) {
                let mut inactive = record.clone();
                inactive.link = Link::Inactive;
                self.store_record(records, inactive)?;
            }
            return Ok((row(client, Status::Ready, None), false));
        }

        let first_registration = record.is_none();
        let mut record = record.cloned().unwrap_or_else(|| Record {
            id: client.id.into(),
            config_path: path.clone(),
            format: client.format,
            first_original: config.fingerprint(),
            link: Link::PreparingBackup,
        });
        let (replacement, pending, finished, status) = if connect {
            if !self.installed_launcher.is_file() {
                return Err("launcher_missing");
            }
            let insertion = record.format.insert(config.input(), launcher)?;
            let replacement = insertion.apply(config.input());
            if record.format.inspect(&replacement, launcher)? != Entry::Exact {
                return Err("invalid_edit");
            }
            let owner = Owner {
                launcher: launcher.to_owned(),
                insertion,
            };
            let pending = Link::PendingConnect {
                before: config.fingerprint(),
                after: fingerprint(replacement.as_bytes()),
                owner: owner.clone(),
            };
            (replacement, pending, Link::Owned(owner), Status::Connected)
        } else {
            let owner = owner.expect("only connected entries reach disconnect");
            let replacement =
                record
                    .format
                    .remove(config.input(), &owner.launcher, &owner.insertion)?;
            let pending = Link::PendingDisconnect {
                before: config.fingerprint().expect("owned entry has a file"),
                after: fingerprint(replacement.as_bytes()),
                owner: owner.clone(),
            };
            (replacement, pending, Link::Inactive, Status::Ready)
        };

        if connect {
            if matches!(record.link, Link::PreparingBackup)
                && (first_registration || file::read_bytes(&self.backup_path(&record))?.is_none())
            {
                // The previous attempt did not reach the config write. If the
                // user saved in the meantime, back up the new first original.
                record.first_original = config.fingerprint();
                self.store_record(records, record.clone())?;
            }
            self.ensure_backup(&record, &config)?;
        }
        let previous = std::mem::replace(&mut record.link, pending);
        self.store_record(records, record.clone())?;
        if let Err(code) = file::atomic(path, config.bytes(), replacement.as_bytes(), false) {
            // A recheck failure happens before replacement. Keep the earlier
            // ownership and permit a later attempt against the edited file.
            if code == "config_changed" {
                record.link = previous;
                self.store_record(records, record)?;
            }
            return Err(code);
        }
        record.link = finished;
        self.store_record(records, record)?;
        Ok((row(client, status, None), true))
    }

    fn records(&self) -> Result<Vec<Record>, &'static str> {
        self.check_path(&self.state)?;
        let files = match self.state.read_dir() {
            Ok(files) => files,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
            Err(_) => return Err("state_unavailable"),
        };
        let mut records = Vec::new();
        for file in files {
            let path = file.map_err(|_| "state_unavailable")?.path();
            if path.extension().is_none_or(|extension| extension != "json") {
                continue;
            }
            let bytes = file::read_bytes(&path)?.ok_or("state_changed")?;
            let record: Record = serde_json::from_slice(&bytes).map_err(|_| "invalid_state")?;
            self.validate_scope(&record.config_path)?;
            if client(&record.id).is_none_or(|client| client.format != record.format)
                || self.record_path(&record) != path
            {
                return Err("invalid_state");
            }
            records.push(record);
        }
        records.sort_by(|a, b| (&a.id, &a.config_path).cmp(&(&b.id, &b.config_path)));
        Ok(records)
    }

    fn record_path(&self, record: &Record) -> PathBuf {
        // Store fingerprints instead of raw profile paths in filenames.
        let key = format!("{}\0{}", record.id, record.config_path.to_string_lossy());
        self.state
            .join(fingerprint(key.as_bytes()))
            .with_extension("json")
    }

    fn backup_path(&self, record: &Record) -> PathBuf {
        self.record_path(record).with_extension("original")
    }

    fn store_record(&self, records: &mut Vec<Record>, record: Record) -> Result<(), &'static str> {
        let path = self.record_path(&record);
        let before = file::read_bytes(&path)?;
        let after = serde_json::to_vec(&record).map_err(|_| "invalid_state")?;
        file::atomic(&path, before.as_deref(), &after, true)?;
        let prior = records
            .iter_mut()
            .find(|item| item.id == record.id && item.config_path == record.config_path);
        match prior {
            Some(prior) => *prior = record,
            None => records.push(record),
        }
        Ok(())
    }

    fn ensure_backup(&self, record: &Record, config: &Config) -> Result<(), &'static str> {
        let Some(expected) = record.first_original.as_deref() else {
            return Ok(());
        };
        let path = self.backup_path(record);
        if let Some(bytes) = file::read_bytes(&path)? {
            if fingerprint(&bytes) == expected {
                return Ok(());
            }
            return Err("backup_changed");
        }
        let bytes = config
            .bytes()
            .filter(|bytes| fingerprint(bytes) == expected)
            .ok_or("backup_missing")?;
        file::atomic(&path, None, bytes, true).map_err(|_| "backup_failed")
    }

    fn recovery_status(&self, record: &Record) -> RecoveryStatus {
        let path = self.backup_path(record);
        let (backup_path, detail_code) =
            match (record.first_original.as_deref(), file::read_bytes(&path)) {
                (None, Ok(None)) => (None, "original_missing"),
                (Some(expected), Ok(Some(bytes))) if fingerprint(&bytes) == expected => {
                    (Some(path), "backup_available")
                }
                (Some(_), Ok(None)) => (None, "backup_missing"),
                _ => (None, "backup_changed"),
            };
        RecoveryStatus {
            id: record.id.clone(),
            config_path: record.config_path.clone(),
            backup_path,
            detail_code,
        }
    }
}

struct Task {
    client: Client,
    target: Target,
    discovered: bool,
}

impl Task {
    fn recorded(record: &Record) -> Self {
        Self {
            client: client(&record.id).expect("record checked on load"),
            target: Ok(record.config_path.clone()),
            discovered: false,
        }
    }
}

fn config_paths(tasks: &[Task]) -> Vec<PathBuf> {
    let mut paths: Vec<_> = tasks
        .iter()
        .filter_map(|task| task.target.as_ref().ok().cloned())
        .collect();
    paths.sort();
    paths
}

fn active_records(records: &[Record]) -> impl Iterator<Item = &Record> {
    records
        .iter()
        .filter(|record| !matches!(record.link, Link::PreparingBackup | Link::Inactive))
}

fn tasks(targets: Vec<(Client, Target)>, records: &[Record]) -> Vec<Task> {
    let mut tasks: Vec<_> = targets
        .into_iter()
        .map(|(client, target)| Task {
            client,
            target,
            discovered: true,
        })
        .collect();
    for record in active_records(records) {
        if tasks.iter().any(|task| {
            task.client.id == record.id && task.target.as_ref() == Ok(&record.config_path)
        }) {
            continue;
        }
        // Keep one row for an ambiguous client when a former automatic
        // registration is still eligible for cleanup.
        tasks.retain(|task| task.client.id != record.id);
        for task in &mut tasks {
            if related(task.client.id, &record.id) && task.target.is_ok() {
                task.target = Err("previous_profile_registered");
            }
        }
        tasks.push(Task::recorded(record));
    }
    tasks
}

fn related(first: &str, second: &str) -> bool {
    (first.starts_with("opencode-") && second.starts_with("opencode-"))
        || (first.starts_with("vscode-") && second.starts_with("vscode-"))
}

#[derive(Clone, Deserialize, Serialize)]
struct Record {
    id: String,
    config_path: PathBuf,
    format: Format,
    first_original: Option<String>,
    link: Link,
}

#[derive(Clone, Deserialize, Serialize)]
enum Link {
    PreparingBackup,
    Inactive,
    PendingConnect {
        before: Option<String>,
        after: String,
        owner: Owner,
    },
    Owned(Owner),
    PendingDisconnect {
        before: String,
        after: String,
        owner: Owner,
    },
}

#[derive(Clone, Deserialize, Serialize)]
struct Owner {
    launcher: String,
    insertion: Insertion,
}

fn find_record<'a>(records: &'a [Record], id: &str, path: &Path) -> Option<&'a Record> {
    records
        .iter()
        .find(|record| record.id == id && record.config_path == path)
}

fn owner_for<'a>(
    record: Option<&'a Record>,
    config: &Config,
) -> Result<Option<&'a Owner>, &'static str> {
    let Some(record) = record else {
        return Ok(None);
    };
    match &record.link {
        Link::PreparingBackup | Link::Inactive => Ok(None),
        Link::Owned(owner) => Ok(Some(owner)),
        Link::PendingConnect {
            before,
            after,
            owner,
        } => {
            let current = config.fingerprint();
            if current.as_ref() == Some(after) {
                Ok(Some(owner))
            } else if &current == before {
                Ok(None)
            } else {
                Err("interrupted_update")
            }
        }
        Link::PendingDisconnect {
            before,
            after,
            owner,
        } => {
            let current = config.fingerprint();
            if current.as_ref() == Some(before) {
                Ok(Some(owner))
            } else if current.as_ref() == Some(after) {
                Ok(None)
            } else {
                Err("interrupted_update")
            }
        }
    }
}

struct Config {
    original: Option<String>,
    format: Format,
}

impl Config {
    fn read(path: &Path, format: Format) -> Result<Self, &'static str> {
        Ok(Self {
            original: file::read_config(path)?,
            format,
        })
    }

    fn bytes(&self) -> Option<&[u8]> {
        self.original.as_deref().map(str::as_bytes)
    }

    fn fingerprint(&self) -> Option<String> {
        self.bytes().map(fingerprint)
    }

    fn input(&self) -> &str {
        self.original
            .as_deref()
            .unwrap_or(if self.format == Format::Codex {
                ""
            } else {
                "{}\n"
            })
    }
}

fn fingerprint(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn row(client: Client, status: Status, detail_code: Option<&'static str>) -> ClientRow {
    ClientRow {
        id: client.id,
        name: client.name,
        status,
        managed: false,
        detail_code,
    }
}

fn outcome(row: ClientRow, changed: bool, recovery_available: bool) -> ClientOutcome {
    ClientOutcome {
        row,
        changed,
        recovery_available,
    }
}

fn error_row(client: Client, code: &'static str) -> ClientRow {
    let status = match code {
        "entry_not_owned"
        | "entry_changed"
        | "interrupted_update"
        | "entry_layout_changed"
        | "entry_exists"
        | "invalid_section"
        | "config_changed"
        | "duplicate_key" => Status::Conflict,
        "unsupported_layout" => Status::Manual,
        _ => Status::Error,
    };
    row(client, status, Some(code))
}

fn discovery_error(client: Client, code: &'static str) -> ClientRow {
    match code {
        "ambiguous_profile"
        | "ambiguous_dialect"
        | "ambiguous_harness"
        | "unverified_dialect"
        | "provider_profile_unverified"
        | "profile_unverified"
        | "previous_profile_registered" => row(client, Status::Manual, Some(code)),
        _ => error_row(client, code),
    }
}

fn global_error(code: &'static str) -> ClientRow {
    ClientRow {
        id: "registration",
        name: "AI app registration",
        status: Status::Error,
        managed: false,
        detail_code: Some(code),
    }
}
