use super::*;
use std::fs;

struct Fixture {
    directory: tempfile::TempDir,
    registry: Registration,
}

impl Fixture {
    fn new() -> Self {
        let directory = tempfile::tempdir().unwrap();
        // macOS's temporary directory may be exposed through a system symlink.
        let root = directory.path().canonicalize().unwrap();
        let launcher = root.join("installed/PixelDoll Å Space/pixeldoll-mcp.exe");
        write(&launcher, "fake installer launcher");
        let registry = Registration::new(launcher, root.join("data")).with_test_root(root);
        Self {
            directory,
            registry,
        }
    }

    fn root(&self) -> &Path {
        self.registry.test_root.as_deref().unwrap()
    }

    fn path(&self, path: &str) -> PathBuf {
        self.root().join(path)
    }

    fn install(&self, command: &str) {
        let path = self.path(&format!("bin/{command}"));
        write(&path, "fake client, never executed");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    fn status(&self, id: &str) -> Status {
        self.registry
            .detect()
            .into_iter()
            .find(|row| row.id == id)
            .unwrap()
            .status
    }

    fn connect(&self, id: &str) -> ClientOutcome {
        result(self.registry.connect(), id)
    }

    fn disconnect(&self, id: &str) -> ClientOutcome {
        result(self.registry.disconnect(), id)
    }
}

fn result(outcomes: Vec<ClientOutcome>, id: &str) -> ClientOutcome {
    let output = format!("{outcomes:?}");
    outcomes
        .into_iter()
        .find(|outcome| outcome.row.id == id)
        .unwrap_or_else(|| panic!("missing {id} in {output}"))
}

fn write(path: &Path, bytes: impl AsRef<[u8]>) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}

#[test]
fn selected_edits_leave_other_client_files_and_records_unchanged() {
    let fixture = Fixture::new();
    fixture.install("claude");
    fixture.install("cursor");
    let cursor = fixture.path("home/.cursor/mcp.json");
    let claude = fixture.path("home/.claude.json");
    write(&cursor, "{}\n");
    write(&claude, "{}\n");

    assert!(fixture.registry.add_client("claude-code").unwrap().changed);
    assert_eq!(read(&cursor), "{}\n");
    assert!(fixture.registry.add_client("cursor").unwrap().changed);
    let cursor_setup = read(&cursor);
    let cursor_before = fixture
        .registry
        .records()
        .unwrap()
        .into_iter()
        .find(|record| record.id == "cursor")
        .unwrap();
    assert!(
        fixture
            .registry
            .remove_client("claude-code")
            .unwrap()
            .changed
    );
    assert_eq!(read(&claude), "{}\n");
    assert_eq!(read(&cursor), cursor_setup);
    let cursor_after = fixture
        .registry
        .records()
        .unwrap()
        .into_iter()
        .find(|record| record.id == "cursor")
        .unwrap();
    assert_eq!(
        serde_json::to_value(cursor_before).unwrap(),
        serde_json::to_value(cursor_after).unwrap()
    );
    assert_eq!(fixture.status("cursor"), Status::Connected);
}

#[test]
fn selected_remove_cleans_all_owned_profiles_and_reports_a_blocked_profile() {
    let fixture = Fixture::new();
    fixture.install("claude");
    let current = fixture.path("home/.claude.json");
    let prior = fixture.path("home/prior/.claude.json");
    write(&current, "{}\n");
    write(&prior, "{}\n");
    assert!(fixture.registry.add_client("claude-code").unwrap().changed);

    // Seed another approved target as an earlier installation could have recorded it.
    let mut records = fixture.registry.records().unwrap();
    let task = Task {
        client: client("claude-code").unwrap(),
        target: Ok(prior.clone()),
        discovered: true,
    };
    let launcher = fixture.registry.launcher().unwrap();
    let lock = file::lock(&fixture.registry.state).unwrap();
    assert!(
        fixture
            .registry
            .change(&task, &mut records, true, launcher)
            .unwrap()
            .1
    );
    drop(lock);

    let installed = read(&prior);
    let edited = installed.replace("pixeldoll-mcp.exe", "someone-elses-launcher.exe");
    assert_ne!(installed, edited);
    write(&prior, &edited);
    let result = fixture.registry.remove_client("claude-code").unwrap();
    assert!(result.changed && result.recovery_available);
    assert_eq!(result.row.status, Status::Conflict);
    assert_eq!(read(&current), "{}\n");
    assert_eq!(read(&prior), edited);
    assert_eq!(
        active_records(&fixture.registry.records().unwrap()).count(),
        1
    );

    write(&prior, installed);
    let result = fixture.registry.remove_client("claude-code").unwrap();
    assert!(result.changed);
    assert_eq!(result.row.status, Status::Ready);
    assert_eq!(read(&prior), "{}\n");
    assert_eq!(
        active_records(&fixture.registry.records().unwrap()).count(),
        0
    );
}

#[test]
fn confirmed_changes_apply_only_to_the_displayed_config_paths() {
    let fixture = Fixture::new();
    fixture.install("claude");
    let current = fixture.path("home/.claude.json");
    write(
        &current, "{}
",
    );

    let add = fixture
        .registry
        .prepare_client("claude-code", true)
        .unwrap();
    assert_eq!(add.config_paths, vec![current.clone()]);
    assert!(fixture.registry.apply_client(&add).unwrap().changed);
    let installed = read(&current);

    // Seed a second owned profile after the user confirmed a one-path removal.
    let prior = fixture.path("home/prior/.claude.json");
    write(
        &prior, "{}
",
    );
    let remove = fixture
        .registry
        .prepare_client("claude-code", false)
        .unwrap();
    assert_eq!(remove.config_paths, vec![current.clone()]);
    let mut records = fixture.registry.records().unwrap();
    let task = Task {
        client: client("claude-code").unwrap(),
        target: Ok(prior.clone()),
        discovered: true,
    };
    let launcher = fixture.registry.launcher().unwrap();
    let lock = file::lock(&fixture.registry.state).unwrap();
    fixture
        .registry
        .change(&task, &mut records, true, launcher)
        .unwrap();
    drop(lock);
    let prior_installed = read(&prior);

    assert_eq!(
        fixture.registry.apply_client(&remove).unwrap_err(),
        "target_changed"
    );
    assert_eq!(read(&current), installed);
    assert_eq!(read(&prior), prior_installed);

    let remove = fixture
        .registry
        .prepare_client("claude-code", false)
        .unwrap();
    let mut both = vec![current.clone(), prior.clone()];
    both.sort();
    assert_eq!(remove.config_paths, both);
    assert!(fixture.registry.apply_client(&remove).unwrap().changed);
    assert_eq!(
        read(&current),
        "{}
"
    );
    assert_eq!(
        read(&prior),
        "{}
"
    );
}

#[test]
fn json_preserves_surrounding_bytes_and_recovers_first_original() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let path = fixture.path("home/.cursor/mcp.json");
    let first = "{\r\n  \"mcpServers\": { \"other\": {\"command\":\"old command\"} },\r\n  \"theme\": \"dark\"\r\n}\r\n";
    write(&path, first);

    assert_eq!(fixture.status("cursor"), Status::Ready);
    assert!(!fixture.registry.state.exists());
    let outcome = fixture.connect("cursor");
    assert_eq!(outcome.row.status, Status::Connected, "{outcome:?}");
    assert!(outcome.changed && outcome.recovery_available);
    let connected = read(&path);
    assert!(connected.contains("\"other\": {\"command\":\"old command\"}"));
    assert_eq!(connected.matches("\"pixeldoll\"").count(), 1);
    let value: serde_json::Value = serde_json::from_str(&connected).unwrap();
    assert_eq!(
        value["mcpServers"]["pixeldoll"]["command"],
        fixture.registry.launcher().unwrap()
    );
    assert!(!fixture.connect("cursor").changed);
    assert_eq!(read(&path), connected);

    let updated = connected
        .replace("old command", "my new command")
        .replace("\"dark\"", "\"light\"");
    write(&path, updated);
    let outcome = fixture.disconnect("cursor");
    assert!(outcome.changed, "{outcome:?}");
    let latest = first
        .replace("old command", "my new command")
        .replace("\"dark\"", "\"light\"");
    assert_eq!(read(&path), latest);
    assert!(fixture.registry.disconnect().is_empty());

    // Reconnecting must never replace the first backup with the newer config.
    assert!(fixture.connect("cursor").changed);
    let backups = fixture.registry.recovery();
    assert_eq!(backups.len(), 1);
    assert_eq!(backups[0].detail_code, "backup_available");
    let backup = backups[0].backup_path.as_ref().unwrap();
    assert_eq!(read(backup), first);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(backup).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(backup.parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o700
        );
    }
}

#[test]
fn jsonc_v2_preserves_comments_trailing_commas_and_new_neighbors() {
    let fixture = Fixture::new();
    fixture.install("opencode");
    let path = fixture.path(if cfg!(target_os = "linux") {
        "xdg/config/opencode/opencode.jsonc"
    } else {
        "home/.config/opencode/opencode.jsonc"
    });
    let original = "\u{feff}{\n  /* keep this */\n  \"mcp\": { \"servers\": {\n    // user server\n    \"other\": {\"type\":\"local\",\"command\":[\"x\"]},\n  } },\n}\n";
    write(&path, original);
    assert_eq!(fixture.status("opencode-v2"), Status::Ready);
    assert_eq!(fixture.registry.detect().len(), 1);
    let outcome = fixture.connect("opencode-v2");
    assert!(outcome.changed, "{outcome:?}");
    let input = read(&path);
    assert!(input.contains("// user server"));
    assert_eq!(
        Format::OpenCodeV2.inspect(&input, fixture.registry.launcher().unwrap()),
        Ok(Entry::Exact)
    );
    assert!(fixture.disconnect("opencode-v2").changed);
    assert_eq!(read(&path), original);

    // Reformat the property to force the structural removal path. Comments
    // adjacent to it and the new neighbor are still kept.
    assert!(fixture.connect("opencode-v2").changed);
    let reformatted = read(&path)
        .replace("\"pixeldoll\": ", "\"pixeldoll\" /* retained */ : ")
        .replace(
            "// user server",
            "\"new\": {\"type\":\"remote\"},\n    // user server",
        );
    write(&path, reformatted);
    let outcome = fixture.disconnect("opencode-v2");
    assert!(outcome.changed, "{outcome:?}");
    let cleared = read(&path);
    assert!(cleared.contains("/* retained */"));
    assert!(cleared.contains("\"new\": {\"type\":\"remote\"},"));
    assert!(cleared.contains("// user server"));
    assert!(!cleared.contains("\"pixeldoll\""));
}

#[test]
fn toml_preserves_comments_crlf_and_tables_added_after_registration() {
    let fixture = Fixture::new();
    fixture.install("codex");
    let path = fixture.path("home/.codex/config.toml");
    let original = "# user comment\r\nmodel = 'chosen'\r\n\r\n[mcp_servers.other]\r\ncommand = 'another' # trailing comment";
    write(&path, original);
    assert_eq!(fixture.status("codex"), Status::Ready);
    let outcome = fixture.connect("codex");
    assert!(outcome.changed, "{outcome:?}");
    let registered = read(&path);
    assert!(registered.starts_with(original));
    assert!(registered.contains("[mcp_servers.pixeldoll]\r\n"));
    assert!(!fixture.connect("codex").changed);

    for separator in ["", "\r\n"] {
        let extra = "[profile]\r\nnew = true\r\n";
        write(&path, format!("{registered}{separator}{extra}"));
        let before = read(&path).parse::<toml_edit::DocumentMut>().unwrap();
        let outcome = fixture.disconnect("codex");
        assert!(outcome.changed, "{outcome:?}");
        let removed = read(&path);
        let after = removed.parse::<toml_edit::DocumentMut>().unwrap();
        assert_eq!(before["profile"]["new"].as_bool(), Some(true));
        assert_eq!(
            after["profile"]["new"].as_bool(),
            before["profile"]["new"].as_bool()
        );
        assert_eq!(removed, format!("{original}\r\n{extra}"));
        if separator.is_empty() {
            write(&path, original);
            assert!(fixture.connect("codex").changed);
        }
    }
}

#[test]
fn toml_inline_servers_preserve_original_spelling() {
    let fixture = Fixture::new();
    fixture.install("codex");
    let path = fixture.path("home/.codex/config.toml");
    let original = "\u{feff}mcp_servers = { other = { command = 'somewhere' } } # Keep this\n";
    write(&path, original);
    let outcome = fixture.connect("codex");
    assert!(outcome.changed, "{outcome:?}");
    let registered = read(&path);
    assert!(registered.contains("other = { command = 'somewhere' }"));
    assert!(registered.ends_with("} # Keep this\n"));
    assert!(fixture.disconnect("codex").changed);
    assert_eq!(read(&path), original);
}

#[test]
fn installed_client_can_start_with_missing_file() {
    let fixture = Fixture::new();
    fixture.install("gemini");
    let path = fixture.path("home/.gemini/settings.json");
    assert_eq!(fixture.status("gemini"), Status::Ready);
    let outcome = fixture.connect("gemini");
    assert!(
        outcome.changed && !outcome.recovery_available,
        "{outcome:?}"
    );
    assert!(read(&path).contains("\"pixeldoll\""));
    assert_eq!(
        fixture.registry.recovery()[0].detail_code,
        "original_missing"
    );
    assert!(fixture.disconnect("gemini").changed);
    assert_eq!(read(&path), "{}\n");
}

#[test]
fn malformed_files_and_manual_entries_are_untouched() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    fixture.install("codex");
    let cursor = fixture.path("home/.cursor/mcp.json");
    let codex = fixture.path("home/.codex/config.toml");
    let manual = fixture.registry.setup("cursor").unwrap();
    write(&cursor, &manual);
    write(&codex, "[mcp_servers.\n");
    let results = fixture.registry.connect();
    let cursor_result = result(results.clone(), "cursor");
    assert_eq!(cursor_result.row.status, Status::Conflict);
    assert_eq!(cursor_result.row.detail_code, Some("entry_not_owned"));
    let codex_result = result(results, "codex");
    assert_eq!(codex_result.row.status, Status::Error);
    assert_eq!(codex_result.row.detail_code, Some("malformed_config"));
    assert_eq!(read(&cursor), manual);
    assert_eq!(read(&codex), "[mcp_servers.\n");
    assert!(fixture.registry.disconnect().is_empty());
    assert!(fixture.registry.recovery().is_empty());
}

#[test]
fn owned_but_changed_entries_stay_in_place_and_report_conflict() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let path = fixture.path("home/.cursor/mcp.json");
    write(&path, "{}");
    assert!(fixture.connect("cursor").changed);
    let changed = read(&path).replace("\"args\":[]", "\"args\":[\"--custom\"]");
    write(&path, &changed);
    assert_eq!(fixture.status("cursor"), Status::Conflict);
    let outcome = fixture.disconnect("cursor");
    assert_eq!(outcome.row.detail_code, Some("entry_not_owned"));
    assert!(outcome.recovery_available);
    assert_eq!(read(&path), changed);
}

#[test]
fn uninstall_reads_only_active_ownership_and_works_without_launcher_or_client() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let path = fixture.path("home/.cursor/mcp.json");
    write(&path, "{}");
    assert!(fixture.connect("cursor").changed);
    fixture.install("codex");
    let unrelated = fixture.path("home/.codex/config.toml");
    write(&unrelated, "malformed TOML");
    fs::remove_file(&fixture.registry.installed_launcher).unwrap();
    fs::remove_file(fixture.path("bin/cursor")).unwrap();

    let outcomes = fixture.registry.disconnect();
    assert_eq!(outcomes.len(), 1);
    assert!(result(outcomes, "cursor").changed);
    assert_eq!(read(&path), "{}");
    assert_eq!(read(&unrelated), "malformed TOML");
}

#[test]
fn ambiguous_profiles_offer_dialect_specific_copy_setup() {
    let fixture = Fixture::new();
    fixture.install("opencode");
    fixture.install("code");
    let claude_1 = fixture.path("appdata/Claude/claude_desktop_config.json");
    let claude_2 = fixture.path("localappdata/Claude-3p/claude_desktop_config.json");
    write(&claude_1, "{}");
    write(&claude_2, "{}");

    for id in [
        "opencode-v1",
        "opencode-v2",
        "vscode-native",
        "vscode-legacy",
        "claude-desktop",
    ] {
        assert_eq!(fixture.status(id), Status::Manual, "{id}");
        assert!(!fixture.connect(id).changed);
    }

    let snippet = |id| {
        serde_json::from_str::<serde_json::Value>(&fixture.registry.setup(id).unwrap()).unwrap()
    };
    assert_eq!(snippet("opencode-v1")["mcp"]["pixeldoll"]["enabled"], true);
    let opencode_v2 = snippet("opencode-v2");
    assert_eq!(opencode_v2["mcp"]["servers"]["pixeldoll"]["type"], "local");
    assert_eq!(
        opencode_v2["mcp"]["servers"]["pixeldoll"]["codemode"],
        false
    );
    assert_eq!(
        snippet("vscode-native")["mcpServers"]["pixeldoll"]["tools"][0],
        "*"
    );
    assert_eq!(
        snippet("vscode-legacy")["servers"]["pixeldoll"]["type"],
        "stdio"
    );
    // Clients that load every tool up front list the Compact profile.
    let compact = serde_json::json!(["--profile", "compact"]);
    assert_eq!(
        snippet("vscode-native")["mcpServers"]["pixeldoll"]["args"],
        compact
    );
    assert_eq!(
        snippet("vscode-legacy")["servers"]["pixeldoll"]["args"],
        compact
    );
    for (id, entry) in [
        ("opencode-v1", &snippet("opencode-v1")["mcp"]["pixeldoll"]),
        ("opencode-v2", &opencode_v2["mcp"]["servers"]["pixeldoll"]),
    ] {
        let command = entry["command"].as_array().unwrap();
        assert_eq!(command[1..], compact.as_array().unwrap()[..], "{id}");
    }
    assert_eq!(
        snippet("cursor")["mcpServers"]["pixeldoll"]["args"],
        serde_json::json!([])
    );
    assert_eq!(read(&claude_1), "{}");
    assert_eq!(read(&claude_2), "{}");
}

#[test]
fn t3_default_providers_reuse_the_same_claude_and_codex_files() {
    let fixture = Fixture::new();
    fixture.install("claude");
    fixture.install("codex");
    let t3_settings = fixture.path("home/.t3/userdata/settings.json");
    write(&t3_settings, "{}\n");
    let outcomes = fixture.registry.connect();
    assert_eq!(outcomes.len(), 3, "{outcomes:?}");
    assert!(result(outcomes.clone(), "claude-code").changed);
    assert!(result(outcomes.clone(), "codex").changed);
    let native = result(outcomes, "t3-native");
    assert_eq!(native.row.status, Status::Manual);
    assert!(!native.changed);
    assert_eq!(
        read(&fixture.path("home/.claude.json"))
            .matches("\"pixeldoll\"")
            .count(),
        1
    );
    assert_eq!(
        read(&fixture.path("home/.codex/config.toml"))
            .matches("[mcp_servers.pixeldoll]")
            .count(),
        1
    );
    let setup: serde_json::Value =
        serde_json::from_str(&fixture.registry.setup("t3-native").unwrap()).unwrap();
    assert_eq!(
        setup["mcpServers"]["pixeldoll"],
        serde_json::json!({"command": fixture.registry.launcher().unwrap(), "args": []})
    );
    assert_eq!(read(&t3_settings), "{}\n");
}

#[test]
fn devin_profile_enables_copy_setup_and_blocks_windsurf_auto_write() {
    let fixture = Fixture::new();
    fixture.install("windsurf");
    let windsurf = fixture.path("home/.codeium/windsurf/mcp_config.json");
    let devin = fixture.path(if cfg!(windows) {
        "appdata/devin/mcp_config.json"
    } else if cfg!(target_os = "linux") {
        "xdg/config/devin/mcp_config.json"
    } else {
        "home/.config/devin/mcp_config.json"
    });
    write(&windsurf, "{}\n");
    write(&devin, "{\"mcpServers\":{}}\n");
    assert_eq!(fixture.status("devin"), Status::Manual);
    assert!(!fixture.connect("devin").changed);
    assert_eq!(fixture.status("windsurf"), Status::Manual);
    let setup: serde_json::Value =
        serde_json::from_str(&fixture.registry.setup("devin").unwrap()).unwrap();
    assert_eq!(
        setup["mcpServers"]["pixeldoll"],
        serde_json::json!({"command": fixture.registry.launcher().unwrap(), "args": []})
    );
    assert_eq!(read(&windsurf), "{}\n");
    assert_eq!(read(&devin), "{\"mcpServers\":{}}\n");
}

#[test]
fn fixture_rejects_paths_outside_root() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let unrelated = tempfile::tempdir().unwrap();
    let wrong = Registration::new(
        fixture.registry.installed_launcher.clone(),
        unrelated.path().join("data"),
    )
    .with_test_root(fixture.root().to_owned());
    assert_eq!(
        wrong.connect()[0].row.detail_code,
        Some("outside_test_root")
    );
    assert_eq!(
        wrong.disconnect()[0].row.detail_code,
        Some("outside_test_root")
    );
    assert_eq!(unrelated.path().read_dir().unwrap().count(), 0);
    assert_eq!(fixture.directory.path().read_dir().unwrap().count(), 2);
}

#[cfg(unix)]
#[test]
fn fixture_rejects_a_config_directory_link_outside_root() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let unrelated = tempfile::tempdir().unwrap();
    let config = unrelated.path().join("mcp.json");
    write(&config, "{}");
    fs::create_dir_all(fixture.path("home")).unwrap();
    std::os::unix::fs::symlink(unrelated.path(), fixture.path("home/.cursor")).unwrap();
    let outcome = fixture.connect("cursor");
    assert_eq!(outcome.row.detail_code, Some("unsafe_path"));
    assert_eq!(read(&config), "{}");
    assert!(fixture.registry.recovery().is_empty());
}

#[test]
fn toml_removes_reformatted_owned_table_and_retains_comments() {
    let fixture = Fixture::new();
    fixture.install("codex");
    let path = fixture.path("home/.codex/config.toml");
    write(&path, "# untouched\nmodel = 'old'\n");
    assert!(fixture.connect("codex").changed);
    let user_edit = read(&path)
        .replace(
            "[mcp_servers.pixeldoll]",
            "[ 'mcp_servers' . 'pixeldoll' ] # header comment",
        )
        .replace("args = []", "   args=[] # args comment")
        .replace("model = 'old'", "model = 'new'");
    write(&path, user_edit);
    let outcome = fixture.disconnect("codex");
    assert!(outcome.changed, "{outcome:?}");
    let cleared = read(&path);
    assert!(!cleared.contains("pixeldoll"));
    assert!(cleared.contains("model = 'new'"));
    assert!(cleared.contains("# header comment"));
    assert!(cleared.contains("# args comment"));
}

#[test]
fn claude_desktop_safely_selects_a_single_package_profile() {
    let fixture = Fixture::new();
    let package = "Claude_contoso";
    fs::create_dir_all(fixture.path(&format!("localappdata/Packages/{package}"))).unwrap();
    let config = fixture.path(&format!(
        "localappdata/Claude-Data/{package}/claude_desktop_config.json"
    ));
    write(&config, "{}");
    assert_eq!(fixture.status("claude-desktop"), Status::Ready);
    let outcome = fixture.connect("claude-desktop");
    assert!(outcome.changed, "{outcome:?}");
    assert!(read(&config).contains("\"pixeldoll\""));
    let standard = fixture.path("appdata/Claude/claude_desktop_config.json");
    write(&standard, "{}");
    assert!(!fixture.connect("claude-desktop").changed);
    assert_eq!(read(&standard), "{}");
    assert!(fixture.disconnect("claude-desktop").changed);
    assert_eq!(read(&config), "{}");
}

#[test]
fn anthropicpbc_package_with_unknown_profile_blocks_roaming_write() {
    let fixture = Fixture::new();
    fs::create_dir_all(fixture.path("localappdata/Packages/AnthropicPBC.Claude_fnn82j28hfe8t"))
        .unwrap();
    let standard = fixture.path("appdata/Claude/claude_desktop_config.json");
    write(&standard, "{}\n");
    let outcome = fixture.connect("claude-desktop");
    assert_eq!(outcome.row.status, Status::Manual);
    assert!(!outcome.changed);
    assert_eq!(read(&standard), "{}\n");
}

#[test]
fn stale_v1_and_copilot_profiles_use_manual_setup() {
    let fixture = Fixture::new();
    fixture.install("opencode");
    fixture.install("code");
    let opencode = fixture.path(if cfg!(target_os = "linux") {
        "xdg/config/opencode/opencode.json"
    } else {
        "home/.config/opencode/opencode.json"
    });
    let stale_v1 = r#"{"mcp":{"servers":{"type":"local","command":["exe"]}}}"#;
    write(&opencode, stale_v1);
    let legacy = fixture.path("appdata/Code/User/mcp.json");
    write(&legacy, "{\n // comment\n}");
    assert_eq!(fixture.status("opencode-v1"), Status::Manual);
    assert_eq!(fixture.status("opencode-v2"), Status::Manual);
    assert_eq!(fixture.status("vscode-legacy"), Status::Ready);
    let results = fixture.registry.connect();
    assert!(!result(results.clone(), "opencode-v1").changed);
    assert!(result(results, "vscode-legacy").changed);
    assert!(read(&legacy).contains("// comment"));
    assert_eq!(read(&opencode), stale_v1);
    let native = fixture.path("home/.copilot/mcp-config.json");
    write(&native, "{}");
    assert!(!fixture.connect("vscode-native").changed);
    assert_eq!(read(&native), "{}");
    assert!(fixture.disconnect("vscode-legacy").changed);
    fs::remove_file(&legacy).unwrap();
    fixture.install("copilot");
    let outcome = fixture.connect("vscode-native");
    assert_eq!(outcome.row.status, Status::Manual, "{outcome:?}");
    assert!(!outcome.changed);
    assert_eq!(read(&native), "{}");
}

#[test]
fn failed_first_backup_can_retry_against_an_edited_original() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let path = fixture.path("home/.cursor/mcp.json");
    write(&path, "{}");
    let record = Record {
        id: "cursor".into(),
        config_path: path.clone(),
        format: Format::Common,
        first_original: Some(fingerprint(b"{}")),
        link: Link::PreparingBackup,
    };
    let _lock = file::lock(&fixture.registry.state).unwrap();
    let obstructed = fixture.registry.backup_path(&record);
    fs::create_dir(&obstructed).unwrap();
    drop(_lock);
    assert_eq!(fixture.connect("cursor").row.status, Status::Error);
    assert_eq!(read(&path), "{}");
    assert!(matches!(
        fixture.registry.records().unwrap()[0].link,
        Link::PreparingBackup
    ));
    fs::remove_dir(&obstructed).unwrap();
    let edited = "{\"new\":true}\r\n";
    write(&path, edited);
    assert!(fixture.connect("cursor").changed);
    assert_eq!(read(&obstructed), edited);
    assert!(fixture.disconnect("cursor").changed);
    assert_eq!(read(&path), edited);
}

#[test]
fn claude_code_configs_with_inline_authentication_use_manual_setup() {
    let fixture = Fixture::new();
    fixture.install("claude");
    let path = fixture.path("home/.claude.json");
    let input = r#"{"primaryApiKey":"synthetic-marker","mcpServers":{}}"#;
    write(&path, input);
    assert_eq!(fixture.status("claude-code"), Status::Manual);
    assert!(!fixture.connect("claude-code").changed);
    assert!(fixture.registry.setup("claude-code").is_some());
    assert!(fixture.registry.recovery().is_empty());
    assert_eq!(read(&path), input);
}

#[test]
fn uninstall_blocks_on_owned_config_that_gained_inline_authentication() {
    let fixture = Fixture::new();
    fixture.install("claude");
    let path = fixture.path("home/.claude.json");
    let original = "{\"mcpServers\":{}}\n";
    write(&path, original);
    assert!(fixture.connect("claude-code").changed);
    let owned = read(&path);
    let with_auth = owned.replacen('{', "{\"primaryApiKey\":\"synthetic-marker\",", 1);
    write(&path, &with_auth);

    let outcome = fixture.disconnect("claude-code");
    assert_eq!(outcome.row.status, Status::Manual);
    assert!(!outcome.changed);
    assert!(fixture.registry.unregister().is_err());
    assert_eq!(read(&path), with_auth);
    let recovery = fixture.registry.recovery();
    assert_eq!(read(recovery[0].backup_path.as_ref().unwrap()), original);

    let manual_cleanup = "{\"primaryApiKey\":\"synthetic-marker\",\"mcpServers\":{}}\n";
    write(&path, manual_cleanup);
    assert_eq!(fixture.registry.unregister(), Ok(()));
    assert!(fixture.registry.disconnect().is_empty());
    assert_eq!(read(&path), manual_cleanup);
}

#[test]
fn duplicate_json_keys_are_refused_even_with_different_escape_spelling() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let path = fixture.path("home/.cursor/mcp.json");
    let invalid = r#"{"mcpServers":{},"mcpServer\u0073":{}}"#;
    write(&path, invalid);
    let outcome = fixture.connect("cursor");
    assert_eq!(outcome.row.detail_code, Some("duplicate_key"));
    assert_eq!(read(&path), invalid);
    assert!(fixture.registry.recovery().is_empty());
}

#[test]
fn pending_connect_recovers_if_the_recorded_result_matches() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let path = fixture.path("home/.cursor/mcp.json");
    write(&path, "{}");
    assert!(fixture.connect("cursor").changed);
    let mut records = fixture.registry.records().unwrap();
    let mut record = records[0].clone();
    let Link::Owned(owner) = record.link else {
        panic!("registered")
    };
    record.link = Link::PendingConnect {
        before: Some(fingerprint(b"{}")),
        after: fingerprint(read(&path).as_bytes()),
        owner,
    };
    fixture.registry.store_record(&mut records, record).unwrap();
    assert_eq!(fixture.status("cursor"), Status::Connected);
    assert!(!fixture.connect("cursor").changed);
    let latest = read(&path).replace("\"args\":[]", "\"args\" : [ ]");
    write(&path, latest);
    assert!(fixture.disconnect("cursor").changed);
}

#[test]
fn missing_first_backup_is_reported_and_does_not_block_owned_cleanup() {
    let fixture = Fixture::new();
    fixture.install("cursor");
    let path = fixture.path("home/.cursor/mcp.json");
    write(&path, "{}");
    assert!(fixture.connect("cursor").changed);
    let recovery = fixture.registry.recovery();
    fs::remove_file(recovery[0].backup_path.as_ref().unwrap()).unwrap();
    assert_eq!(fixture.registry.recovery()[0].detail_code, "backup_missing");
    let outcome = fixture.disconnect("cursor");
    assert!(
        outcome.changed && !outcome.recovery_available,
        "{outcome:?}"
    );
    assert_eq!(read(&path), "{}");
}
