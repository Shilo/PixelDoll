use crate::edit::{opencode_format, Format};
use crate::file::{read_config, safe_path};
use std::env;
use std::path::{Path, PathBuf};

#[derive(Clone, Copy)]
pub(crate) struct Client {
    pub id: &'static str,
    pub name: &'static str,
    pub format: Format,
}

const CLIENTS: &[Client] = &[
    Client {
        id: "claude-code",
        name: "Claude Code",
        format: Format::Claude,
    },
    Client {
        id: "claude-desktop",
        name: "Claude Desktop",
        format: Format::Common,
    },
    Client {
        id: "codex",
        name: "Codex (CLI, desktop, IDE)",
        format: Format::Codex,
    },
    Client {
        id: "t3-native",
        name: "T3 Code",
        format: Format::Common,
    },
    Client {
        id: "t3-claude",
        name: "T3 Code (Claude provider)",
        format: Format::Claude,
    },
    Client {
        id: "t3-codex",
        name: "T3 Code (Codex provider)",
        format: Format::Codex,
    },
    Client {
        id: "opencode-v1",
        name: "OpenCode v1",
        format: Format::OpenCodeV1,
    },
    Client {
        id: "opencode-v2",
        name: "OpenCode v2",
        format: Format::OpenCodeV2,
    },
    Client {
        id: "cursor",
        name: "Cursor",
        format: Format::Common,
    },
    Client {
        id: "vscode-native",
        name: "VS Code (Copilot harness)",
        format: Format::VsCodeNative,
    },
    Client {
        id: "vscode-legacy",
        name: "VS Code (Local harness)",
        format: Format::VsCodeLegacy,
    },
    Client {
        id: "gemini",
        name: "Gemini CLI",
        format: Format::Common,
    },
    Client {
        id: "windsurf",
        name: "Windsurf (legacy profile)",
        format: Format::Common,
    },
    Client {
        id: "devin",
        name: "Devin Desktop",
        format: Format::Common,
    },
    Client {
        id: "zed",
        name: "Zed",
        format: Format::Zed,
    },
];

pub(crate) fn client(id: &str) -> Option<Client> {
    CLIENTS.iter().copied().find(|client| client.id == id)
}

pub(crate) type Target = Result<PathBuf, &'static str>;

pub(crate) struct Roots {
    home: PathBuf,
    roaming: PathBuf,
    local: PathBuf,
    config: PathBuf,
    data: PathBuf,
    programs: Vec<PathBuf>,
    path: Vec<PathBuf>,
    overrides: Vec<&'static str>,
    fixture: bool,
}

impl Roots {
    pub(crate) fn fixture(root: &Path) -> Self {
        Self {
            home: root.join("home"),
            roaming: root.join("appdata"),
            local: root.join("localappdata"),
            config: root.join(if cfg!(target_os = "linux") {
                "xdg/config"
            } else {
                "home/.config"
            }),
            data: root.join(if cfg!(target_os = "linux") {
                "xdg/data"
            } else {
                "home/.local/share"
            }),
            programs: vec![root.join("programs")],
            path: vec![root.join("bin")],
            overrides: vec![],
            fixture: true,
        }
    }

    pub(crate) fn current() -> Option<Self> {
        let absolute = |key| {
            env::var_os(key)
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
        };
        let home = absolute(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
        let roaming = if cfg!(windows) {
            absolute("APPDATA").unwrap_or_else(|| home.join("AppData/Roaming"))
        } else if cfg!(target_os = "macos") {
            home.join("Library/Application Support")
        } else {
            absolute("XDG_CONFIG_HOME").unwrap_or_else(|| home.join(".config"))
        };
        let local = absolute("LOCALAPPDATA")
            .filter(|_| cfg!(windows))
            .unwrap_or_else(|| roaming.clone());
        let config = absolute("XDG_CONFIG_HOME").unwrap_or_else(|| home.join(".config"));
        let data = absolute("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local/share"));
        let programs = if cfg!(windows) {
            ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
                .into_iter()
                .filter_map(absolute)
                .collect()
        } else if cfg!(target_os = "macos") {
            vec![PathBuf::from("/Applications"), home.join("Applications")]
        } else {
            vec![]
        };
        let overrides = [
            "CLAUDE_CONFIG_DIR",
            "CODEX_HOME",
            "OPENCODE_CONFIG",
            "OPENCODE_CONFIG_CONTENT",
            "OPENCODE_CONFIG_DIR",
            "COPILOT_HOME",
            "GEMINI_CLI_HOME",
            "VSCODE_PORTABLE",
        ]
        .into_iter()
        .filter(|key| env::var_os(key).is_some_and(|value| !value.is_empty()))
        .collect();
        let path = env::var_os("PATH")
            .map(|value| {
                env::split_paths(&value)
                    .filter(|path| path.is_absolute())
                    .collect()
            })
            .unwrap_or_default();
        Some(Self {
            home,
            roaming,
            local,
            config,
            data,
            programs,
            path,
            overrides,
            fixture: false,
        })
    }

    pub(crate) fn detect(&self) -> Vec<(Client, Target)> {
        let mut rows = Vec::new();
        let mut add = |id, target| rows.push((client(id).expect("known client"), target));
        let claude = self.binary(&["claude"]);
        if claude {
            add(
                "claude-code",
                self.default_target("CLAUDE_CONFIG_DIR", self.home.join(".claude.json")),
            );
        }
        let desktop_profiles = self.claude_desktop();
        if let Some(profile) = desktop_profiles {
            add("claude-desktop", profile);
        }

        let codex = self.binary(&["codex"])
            || self.application(&["Codex.app", "OpenAI Codex.app"])
            || self.package_names(&["OpenAI.Codex_"]).next().is_some()
            || self
                .read_dir(&self.home.join(".vscode/extensions"))
                .into_iter()
                .flatten()
                .filter_map(Result::ok)
                .any(|entry| {
                    entry.file_type().is_ok_and(|kind| kind.is_dir())
                        && entry
                            .file_name()
                            .to_string_lossy()
                            .starts_with("openai.chatgpt-")
                });
        if codex {
            add(
                "codex",
                self.default_target("CODEX_HOME", self.home.join(".codex/config.toml")),
            );
        }
        let t3 = self.binary(&["t3", "t3code"])
            || self.application(&["T3 Code.app", "T3 Code/T3 Code.exe", "t3code/T3 Code.exe"])
            || self.is_dir(&self.roaming.join("t3code-v2"))
            || self.is_dir(&self.roaming.join("t3code"))
            || self.is_dir(&self.home.join(".t3"));
        if t3 {
            add("t3-native", Err("profile_unverified"));
            // Explicit aliases explain where custom providers must be set up and
            // never write a second copy. The default rows own the shared files.
            if !claude || self.overrides.contains(&"CLAUDE_CONFIG_DIR") {
                add("t3-claude", Err("provider_profile_unverified"));
            }
            if !codex || self.overrides.contains(&"CODEX_HOME") {
                add("t3-codex", Err("provider_profile_unverified"));
            }
        }

        if self.binary(&["opencode"])
            || self.application(&["OpenCode.app", "OpenCode/OpenCode.exe"])
        {
            match self.opencode() {
                Ok((Format::OpenCodeV2, path)) => add("opencode-v2", Ok(path)),
                Ok((Format::OpenCodeV1, _)) => {
                    add("opencode-v1", Err("unverified_dialect"));
                    add("opencode-v2", Err("unverified_dialect"));
                }
                Ok(_) => unreachable!("OpenCode has two formats"),
                Err(code) => {
                    add("opencode-v1", Err(code));
                    add("opencode-v2", Err(code));
                }
            }
        }
        if self.binary(&["cursor"])
            || self.application(&["Cursor.app", "cursor/Cursor.exe", "Cursor/Cursor.exe"])
        {
            add("cursor", Ok(self.home.join(".cursor/mcp.json")));
        }

        let vscode = self.binary(&["code"])
            || self.application(&["Visual Studio Code.app", "Microsoft VS Code/Code.exe"]);
        let copilot = self.binary(&["copilot"]);
        if vscode || copilot {
            let native = self.home.join(".copilot/mcp-config.json");
            let user = self.roaming.join("Code/User");
            let legacy = user.join("mcp.json");
            let native_profile =
                self.is_file(&native) || self.is_file(&native.with_file_name("config.json"));
            let other_profiles = self
                .read_dir(&user.join("profiles"))
                .into_iter()
                .flatten()
                .next()
                .is_some();
            let legacy_profile = self.is_file(&legacy) && !other_profiles;
            let custom_profile = self.overrides.contains(&"VSCODE_PORTABLE");
            // VS Code, a Copilot shim and a profile file can all outlive the
            // effective local harness. Offer its native format for manual setup.
            add("vscode-native", Err("ambiguous_harness"));
            if vscode {
                add(
                    "vscode-legacy",
                    if native_profile || self.overrides.contains(&"COPILOT_HOME") {
                        Err("ambiguous_harness")
                    } else if legacy_profile && !custom_profile {
                        Ok(legacy)
                    } else {
                        Err("ambiguous_profile")
                    },
                );
            }
        }

        if self.binary(&["gemini"]) {
            add(
                "gemini",
                self.default_target("GEMINI_CLI_HOME", self.home.join(".gemini/settings.json")),
            );
        }
        let windsurf = self.binary(&["windsurf"])
            || self.application(&["Windsurf.app", "Windsurf/Windsurf.exe"]);
        let devin_config = if cfg!(windows) {
            self.roaming.join("devin")
        } else {
            self.config.join("devin")
        };
        let devin = self.binary(&["devin"])
            || self.application(&["Devin.app", "Devin/Devin.exe"])
            || self.present(&devin_config.join("mcp_config.json"))
            || self.present(&devin_config.join("config.json"))
            || self.present(&self.config.join("devin/mcp_config.json"));
        if windsurf {
            let path = self.home.join(".codeium/windsurf/mcp_config.json");
            if self.present(&path) && !devin {
                add("windsurf", Ok(path));
            } else {
                add("windsurf", Err("unverified_dialect"));
            }
        }
        if devin {
            add("devin", Err("profile_unverified"));
        }
        if self.binary(&["zed"]) || self.application(&["Zed.app", "Zed/Zed.exe"]) {
            let base = if cfg!(windows) {
                self.roaming.join("Zed")
            } else {
                self.config.join("zed")
            };
            add("zed", Ok(base.join("settings.json")));
        }
        rows
    }

    fn opencode(&self) -> Result<(Format, PathBuf), &'static str> {
        if self
            .overrides
            .iter()
            .any(|key| key.starts_with("OPENCODE_"))
        {
            return Err("ambiguous_profile");
        }
        let directory = self.config.join("opencode");
        let candidates = [
            directory.join("opencode.json"),
            directory.join("opencode.jsonc"),
        ];
        let mut present = candidates.into_iter().filter(|path| self.present(path));
        let path = present.next().ok_or("ambiguous_dialect")?;
        if present.next().is_some() {
            return Err("ambiguous_profile");
        }
        let input = read_config(&path)?.ok_or("ambiguous_dialect")?;
        let format = opencode_format(&input)?.ok_or("ambiguous_dialect")?;
        Ok((format, path))
    }

    fn claude_desktop(&self) -> Option<Target> {
        let standard = self.roaming.join("Claude/claude_desktop_config.json");
        let installed = self.application(&["Claude.app", "Claude/Claude.exe", "claude/Claude.exe"])
            || self.is_file(&self.local.join("AnthropicClaude/Claude.exe"))
            || self.is_file(&self.local.join("AnthropicClaude/app/Claude.exe"));
        let package_names: Vec<_> = self
            .package_names(&["Claude_", "Anthropic.Claude_", "AnthropicPBC.Claude_"])
            .collect();
        let third_party = self.local.join("Claude-3p/claude_desktop_config.json");
        let mut candidate_paths = Vec::new();
        if self.present(&standard) {
            candidate_paths.push(standard.clone());
        }
        if self.present(&third_party) {
            candidate_paths.push(third_party);
        }
        for package in &package_names {
            let before = candidate_paths.len();
            for path in [
                self.local
                    .join("Packages")
                    .join(package)
                    .join("LocalCache/Roaming/Claude/claude_desktop_config.json"),
                self.local
                    .join("Claude-Data")
                    .join(package)
                    .join("claude_desktop_config.json"),
            ] {
                if self.present(&path) {
                    candidate_paths.push(path);
                }
            }
            if before == candidate_paths.len() {
                return Some(Err("ambiguous_profile"));
            }
        }
        if !installed && package_names.is_empty() && candidate_paths.is_empty() {
            return None;
        }
        if !installed && package_names.is_empty() {
            return Some(Err("ambiguous_profile"));
        }
        if installed && package_names.is_empty() && candidate_paths.is_empty() {
            return Some(Ok(standard));
        }
        match candidate_paths.as_slice() {
            [path] => Some(Ok(path.clone())),
            _ => Some(Err("ambiguous_profile")),
        }
    }

    fn default_target(&self, variable: &str, path: PathBuf) -> Target {
        if self.overrides.contains(&variable) {
            Err("ambiguous_profile")
        } else {
            Ok(path)
        }
    }

    fn binary(&self, names: &[&str]) -> bool {
        let hints = [
            self.home.join(".local/bin"),
            self.home.join(".cargo/bin"),
            self.roaming.join("npm"),
        ];
        self.path.iter().chain(hints.iter()).any(|dir| {
            names.iter().any(|name| {
                let path = dir.join(name);
                self.executable(&path)
                    || (cfg!(windows)
                        && ["exe", "cmd", "ps1"]
                            .into_iter()
                            .any(|extension| self.executable(&path.with_extension(extension))))
            })
        })
    }

    fn is_file(&self, path: &Path) -> bool {
        (!self.fixture || safe_path(path).is_ok()) && path.is_file()
    }

    fn executable(&self, path: &Path) -> bool {
        if !self.is_file(path) {
            return false;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            path.metadata()
                .is_ok_and(|metadata| metadata.permissions().mode() & 0o111 != 0)
        }
        #[cfg(not(unix))]
        true
    }

    fn present(&self, path: &Path) -> bool {
        (!self.fixture
            || path
                .parent()
                .is_some_and(|parent| safe_path(parent).is_ok()))
            && path.symlink_metadata().is_ok()
    }

    fn is_dir(&self, path: &Path) -> bool {
        (!self.fixture || safe_path(path).is_ok()) && path.is_dir()
    }

    fn read_dir(&self, path: &Path) -> Option<std::fs::ReadDir> {
        if self.is_dir(path) {
            path.read_dir().ok()
        } else {
            None
        }
    }

    fn application(&self, names: &[&str]) -> bool {
        let hints = [self.local.join("Programs"), self.data.join("applications")];
        self.programs.iter().chain(hints.iter()).any(|dir| {
            names.iter().any(|name| {
                let path = dir.join(name);
                if name.ends_with(".app") {
                    self.is_dir(&path)
                } else {
                    self.is_file(&path)
                }
            })
        })
    }

    fn package_names<'a>(
        &self,
        prefixes: &'a [&'a str],
    ) -> impl Iterator<Item = std::ffi::OsString> + 'a {
        let path = self.local.join("Packages");
        let entries = self.read_dir(&path);
        entries
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .filter_map(move |entry| {
                let name = entry.file_name();
                (entry.file_type().is_ok_and(|kind| kind.is_dir())
                    && prefixes
                        .iter()
                        .any(|prefix| name.to_string_lossy().starts_with(prefix)))
                .then_some(name)
            })
    }
}
