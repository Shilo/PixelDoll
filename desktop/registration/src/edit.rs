use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::ops::Range;

pub(crate) const ENTRY: &str = "pixeldoll";
pub(crate) type EditError = &'static str;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub(crate) enum Format {
    Claude,
    Common,
    Codex,
    OpenCodeV1,
    OpenCodeV2,
    VsCodeNative,
    VsCodeLegacy,
    Zed,
}

impl Format {
    fn section(self) -> &'static [&'static str] {
        match self {
            Self::OpenCodeV1 => &["mcp"],
            Self::OpenCodeV2 => &["mcp", "servers"],
            Self::VsCodeLegacy => &["servers"],
            Self::Zed => &["context_servers"],
            _ => &["mcpServers"],
        }
    }

    fn jsonc(self) -> bool {
        matches!(
            self,
            Self::OpenCodeV1
                | Self::OpenCodeV2
                | Self::VsCodeLegacy
                | Self::Zed
                | Self::VsCodeNative
        )
    }

    fn value(self, launcher: &str) -> Value {
        // These clients load every tool up front (VS Code caps a request at 128), so they list the Compact profile.
        let compact = ["--profile", "compact"];
        match self {
            Self::Claude => json!({"type":"stdio","command":launcher,"args":[]}),
            Self::VsCodeLegacy => json!({"type":"stdio","command":launcher,"args":compact}),
            Self::VsCodeNative => {
                json!({"type":"stdio","command":launcher,"args":compact,"tools":["*"]})
            }
            Self::OpenCodeV1 => {
                json!({"type":"local","command":[launcher, compact[0], compact[1]],"enabled":true})
            }
            // Direct tools carry PNG content to the provider, so OpenCode loads them up front.
            Self::OpenCodeV2 => {
                json!({"type":"local","command":[launcher, compact[0], compact[1]],"codemode":false})
            }
            Self::Zed => json!({"command":launcher,"args":[],"env":{}}),
            _ => json!({"command":launcher,"args":[]}),
        }
    }

    pub(crate) fn setup(self, launcher: &str) -> String {
        if self == Self::Codex {
            return toml_block(launcher, "\n");
        }
        let entry = json!({ENTRY: self.value(launcher)});
        serde_json::to_string_pretty(&wrap(entry, self.section())).expect("only JSON values") + "\n"
    }

    pub(crate) fn inspect(self, input: &str, launcher: &str) -> Result<Entry, EditError> {
        self.inspect_entry(input, launcher, false)
    }

    pub(crate) fn inspect_for_disconnect(
        self,
        input: &str,
        launcher: &str,
    ) -> Result<Entry, EditError> {
        self.inspect_entry(input, launcher, true)
    }

    fn inspect_entry(
        self,
        input: &str,
        launcher: &str,
        allow_auth_if_absent: bool,
    ) -> Result<Entry, EditError> {
        if self == Self::Codex {
            let document = parse_toml(input)?;
            let Some(section) = document.get("mcp_servers") else {
                return Ok(Entry::Absent);
            };
            let section = section.as_table_like().ok_or("invalid_section")?;
            return Ok(match section.get(ENTRY) {
                Some(item) if toml_matches(item, launcher) => Entry::Exact,
                Some(_) => Entry::Other,
                None => Entry::Absent,
            });
        }
        let document = parse_json(input, self.jsonc())?;
        let section = find_section(&document, self.section());
        // Disconnect can retire a record after manual removal without writing
        // the auth-bearing config or staging another copy for replacement.
        if self == Self::Claude
            && !(allow_auth_if_absent && matches!(&section, Ok((_, None))))
            && has_claude_credentials(&document)
        {
            return Err("unsupported_layout");
        }
        let (_, item) = section?;
        Ok(match item {
            Some(member) if member.value.matches(&self.value(launcher)) => Entry::Exact,
            Some(_) => Entry::Other,
            None => Entry::Absent,
        })
    }

    pub(crate) fn insert(self, input: &str, launcher: &str) -> Result<Insertion, EditError> {
        if self.inspect(input, launcher)? != Entry::Absent {
            return Err("entry_exists");
        }
        let newline = if input.contains("\r\n") { "\r\n" } else { "\n" };
        if self == Self::Codex {
            let document = parse_toml(input)?;
            if let Some(section) = document
                .get("mcp_servers")
                .and_then(toml_edit::Item::as_inline_table)
            {
                let span = section.span().ok_or("unsupported_layout")?;
                let separator = if section.is_empty() { " " } else { ", " };
                let entry = toml_inline_entry(launcher);
                return Ok(Insertion {
                    at: span.end - 1 + usize::from(input.starts_with('\u{feff}')) * 3,
                    text: format!("{separator}{entry} "),
                });
            }
            let prefix = if input.is_empty() || input.ends_with('\n') {
                ""
            } else {
                newline
            };
            return Ok(Insertion {
                at: input.len(),
                text: format!("{prefix}{}", toml_block(launcher, newline)),
            });
        }

        let document = parse_json(input, self.jsonc())?;
        let mut node = &document;
        let mut path = self.section();
        while let Some((key, rest)) = path.split_first() {
            let Some(member) = node.member(key) else {
                break;
            };
            node = &member.value;
            path = rest;
        }
        let entry = wrap(json!({ENTRY: self.value(launcher)}), path);
        let one_member = entry.as_object().unwrap().iter().next().unwrap();
        let member = format!(
            "{}: {}",
            serde_json::to_string(one_member.0).unwrap(),
            serde_json::to_string(one_member.1).unwrap()
        );
        // Prepend at the opening brace so an existing member's leading comments stay with it.
        let text = if node.members().ok_or("invalid_section")?.is_empty() {
            format!("{newline}  {member}{newline}")
        } else {
            format!("{newline}  {member},")
        };
        Ok(Insertion {
            at: node.span.start + 1,
            text,
        })
    }

    pub(crate) fn remove(
        self,
        input: &str,
        launcher: &str,
        insertion: &Insertion,
    ) -> Result<String, EditError> {
        if self.inspect(input, launcher)? != Entry::Exact {
            return Err("entry_changed");
        }
        // Prefer the original splice. A single match plus revalidation lets us undo
        // created containers without removing any of their newly added contents.
        let mut matches = input.match_indices(&insertion.text);
        if let Some((at, patch)) = matches.next().filter(|_| matches.next().is_none()) {
            let end = at + patch.len();
            let suffix = &input[end..];
            // An appended TOML block can carry the only separator between the
            // original last line and a table added after registration.
            let keep =
                if self == Self::Codex && !suffix.is_empty() && !suffix.starts_with(['\r', '\n']) {
                    if patch.starts_with("\r\n") {
                        2
                    } else {
                        usize::from(patch.starts_with('\n'))
                    }
                } else {
                    0
                };
            let span = at + keep..end;
            let result = omit(input, span);
            if self.inspect(&result, launcher) == Ok(Entry::Absent) {
                return Ok(result);
            }
        }

        if self == Self::Codex {
            let result = remove_toml(input)?;
            return match self.inspect(&result, launcher) {
                Ok(Entry::Absent) => Ok(result),
                _ => Err("entry_layout_changed"),
            };
        }
        let document = parse_json(input, self.jsonc())?;
        let (section, member) = find_section(&document, self.section())?;
        let member = member.ok_or("entry_changed")?;
        let mut result = input.to_owned();
        let comma = member.comma.or_else(|| {
            section
                .members()?
                .iter()
                .rev()
                .find(|other| other.key_span.start < member.key_span.start)?
                .comma
        });
        // Remove the property, value, and separator individually so comments
        // between this entry and its neighbors remain byte-for-byte intact.
        if let Some(index) = comma.filter(|index| *index >= member.value.span.end) {
            result.remove(index);
        }
        result.replace_range(member.value.span.clone(), "");
        result.remove(member.colon);
        result.replace_range(member.key_span.clone(), "");
        if let Some(index) = comma.filter(|index| *index < member.key_span.start) {
            result.remove(index);
        }
        if self.inspect(&result, launcher) != Ok(Entry::Absent) {
            return Err("invalid_edit");
        }
        Ok(result)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Entry {
    Absent,
    Exact,
    Other,
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Insertion {
    at: usize,
    text: String,
}

impl Insertion {
    pub(crate) fn apply(&self, input: &str) -> String {
        let mut output = input.to_owned();
        output.insert_str(self.at, &self.text);
        output
    }
}

fn omit(input: &str, span: Range<usize>) -> String {
    let mut output = input.to_owned();
    output.replace_range(span, "");
    output
}

fn wrap(mut value: Value, section: &[&str]) -> Value {
    for key in section.iter().rev() {
        value = json!({*key: value});
    }
    value
}

fn parse_toml(input: &str) -> Result<toml_edit::ImDocument<&str>, EditError> {
    toml_edit::ImDocument::parse(input.strip_prefix('\u{feff}').unwrap_or(input))
        .map_err(|_| "malformed_config")
}

fn toml_matches(item: &toml_edit::Item, launcher: &str) -> bool {
    let Some(table) = item.as_table_like() else {
        return false;
    };
    table.len() == 2
        && table.get("command").and_then(toml_edit::Item::as_str) == Some(launcher)
        && table
            .get("args")
            .and_then(toml_edit::Item::as_array)
            .is_some_and(|args| args.is_empty())
}

fn toml_block(launcher: &str, newline: &str) -> String {
    // toml_edit escapes strings for TOML rather than relying on JSON escapes.
    let command = toml_edit::Value::from(launcher);
    format!("[mcp_servers.pixeldoll]{newline}command = {command}{newline}args = []{newline}")
}

fn toml_inline_entry(launcher: &str) -> String {
    let command = toml_edit::Value::from(launcher);
    format!("{ENTRY} = {{ command = {command}, args = [] }}")
}

fn remove_toml(input: &str) -> Result<String, EditError> {
    let offset = usize::from(input.starts_with('\u{feff}')) * 3;
    let source = &input[offset..];
    let document = parse_toml(input)?;
    let section = &document["mcp_servers"];
    let servers = section.as_table_like().ok_or("entry_layout_changed")?;
    let entry = servers.get(ENTRY).ok_or("entry_layout_changed")?;
    let mut spans = Vec::new();
    if let Some(settings) = entry.as_table() {
        let table = settings.span().ok_or("entry_layout_changed")?;
        if !source[table.start..].starts_with('[') {
            return Err("entry_layout_changed");
        }
        let header_end = table.start
            + source[table.start..table.end]
                .find(']')
                .ok_or("entry_layout_changed")?
            + 1;
        spans.push(table.start..header_end);
        for name in ["command", "args"] {
            let key = settings
                .key(name)
                .and_then(toml_edit::Key::span)
                .ok_or("entry_layout_changed")?;
            let value = settings
                .get(name)
                .and_then(toml_edit::Item::span)
                .ok_or("entry_layout_changed")?;
            spans.push(key.start..value.end);
        }
    } else if entry.is_inline_table() {
        if section.as_table().is_some_and(toml_edit::Table::is_dotted) {
            return Err("entry_layout_changed");
        }
        let key = servers
            .key(ENTRY)
            .and_then(toml_edit::Key::span)
            .ok_or("entry_layout_changed")?;
        let value = entry.span().ok_or("entry_layout_changed")?;
        spans.push(key.start..value.end);
        if section.is_inline_table() {
            let after = source[value.end..].trim_start();
            let before = source[..key.start].trim_end();
            if after.starts_with(',') {
                let comma = source.len() - after.len();
                spans.push(comma..comma + 1);
            } else if before.ends_with(',') {
                spans.push(before.len() - 1..before.len());
            }
        }
    } else {
        return Err("entry_layout_changed");
    }

    // The spans cover just the entry's syntax and delimiters. In particular,
    // comments attached to statements outside the values survive.
    spans.sort_by_key(|span| std::cmp::Reverse(span.start));
    let mut output = input.to_owned();
    for span in spans {
        output.replace_range(span.start + offset..span.end + offset, "");
    }
    Ok(output)
}

struct Node {
    span: Range<usize>,
    kind: Kind,
}

enum Kind {
    Object(Vec<Member>),
    Array(Vec<Node>),
    Scalar(Value),
}

struct Member {
    key: String,
    key_span: Range<usize>,
    colon: usize,
    value: Node,
    comma: Option<usize>,
}

impl Node {
    fn members(&self) -> Option<&[Member]> {
        match &self.kind {
            Kind::Object(members) => Some(members),
            _ => None,
        }
    }

    fn member(&self, key: &str) -> Option<&Member> {
        self.members()?.iter().find(|member| member.key == key)
    }

    fn as_str(&self) -> Option<&str> {
        match &self.kind {
            Kind::Scalar(value) => value.as_str(),
            _ => None,
        }
    }

    fn matches(&self, expected: &Value) -> bool {
        match (&self.kind, expected) {
            (Kind::Object(actual), Value::Object(expected)) => {
                actual.len() == expected.len()
                    && actual.iter().all(|member| {
                        expected
                            .get(&member.key)
                            .is_some_and(|value| member.value.matches(value))
                    })
            }
            (Kind::Array(actual), Value::Array(expected)) => {
                actual.len() == expected.len()
                    && actual.iter().zip(expected).all(|(a, b)| a.matches(b))
            }
            (Kind::Scalar(actual), expected) => actual == expected,
            _ => false,
        }
    }
}

fn find_section<'a>(
    mut node: &'a Node,
    section: &[&str],
) -> Result<(&'a Node, Option<&'a Member>), EditError> {
    for key in section {
        let Some(member) = node.member(key) else {
            return Ok((node, None));
        };
        node = &member.value;
        if node.members().is_none() {
            return Err("invalid_section");
        }
    }
    Ok((node, node.member(ENTRY)))
}

fn has_claude_credentials(root: &Node) -> bool {
    // These client authentication fields must stay out of exact config backups.
    let has_secret = |node: &Node, key| {
        node.member(key)
            .and_then(|member| member.value.as_str())
            .is_some_and(|value| !value.is_empty())
    };
    has_secret(root, "primaryApiKey")
        || root.member("claudeAiOauth").is_some()
        || [
            Some(root),
            root.member("oauthAccount").map(|member| &member.value),
        ]
        .into_iter()
        .flatten()
        .any(|node| {
            ["accessToken", "refreshToken", "oauthToken"]
                .into_iter()
                .any(|key| has_secret(node, key))
        })
}

pub(crate) fn opencode_format(input: &str) -> Result<Option<Format>, EditError> {
    let root = parse_json(input, true)?;
    let Some(mcp) = root.member("mcp") else {
        return Ok(None);
    };
    let mcp = &mcp.value;
    let entries = mcp.members().ok_or("invalid_section")?;
    let is_server = |entry: &Member| {
        matches!(
            entry
                .value
                .member("type")
                .and_then(|kind| kind.value.as_str()),
            Some("local" | "remote")
        )
    };
    // A V1 server may itself be named "servers". Inspect its value before
    // treating the key as the V2 container, and reject mixed layouts.
    if !entries.is_empty() && entries.iter().all(is_server) {
        return Ok(Some(Format::OpenCodeV1));
    }
    if let Some(servers) = mcp
        .member("servers")
        .and_then(|entry| entry.value.members())
    {
        if mcp.member(ENTRY).is_none()
            && !entries.iter().any(is_server)
            && servers.iter().all(is_server)
        {
            return Ok(Some(Format::OpenCodeV2));
        }
    }
    Ok(None)
}

fn parse_json(input: &str, jsonc: bool) -> Result<Node, EditError> {
    let mut parser = Parser {
        input,
        pos: if input.starts_with('\u{feff}') { 3 } else { 0 },
        jsonc,
    };
    let root = parser.node(0)?;
    parser.trivia()?;
    if root.members().is_none() || parser.pos != input.len() {
        return Err("malformed_config");
    }
    Ok(root)
}

struct Parser<'a> {
    input: &'a str,
    pos: usize,
    jsonc: bool,
}

impl Parser<'_> {
    fn byte(&self) -> Option<u8> {
        self.input.as_bytes().get(self.pos).copied()
    }

    fn consume(&mut self, byte: u8) -> bool {
        if self.byte() != Some(byte) {
            return false;
        }
        self.pos += 1;
        true
    }

    fn trivia(&mut self) -> Result<(), EditError> {
        loop {
            while matches!(self.byte(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
                self.pos += 1;
            }
            let rest = &self.input[self.pos..];
            if self.jsonc && rest.starts_with("//") {
                self.pos += rest.find(['\r', '\n']).unwrap_or(rest.len());
            } else if self.jsonc && rest.starts_with("/*") {
                self.pos += 2 + rest[2..].find("*/").ok_or("malformed_config")? + 2;
            } else {
                return Ok(());
            }
        }
    }

    fn string(&mut self) -> Result<(Range<usize>, String), EditError> {
        let start = self.pos;
        if !self.consume(b'"') {
            return Err("malformed_config");
        }
        while let Some(byte) = self.byte() {
            self.pos += 1;
            match byte {
                b'\\' if self.byte().is_some() => self.pos += 1,
                b'"' => {
                    let span = start..self.pos;
                    let value = serde_json::from_str(&self.input[span.clone()])
                        .map_err(|_| "malformed_config")?;
                    return Ok((span, value));
                }
                _ => {}
            }
        }
        Err("malformed_config")
    }

    fn node(&mut self, depth: usize) -> Result<Node, EditError> {
        if depth > 96 {
            return Err("malformed_config");
        }
        self.trivia()?;
        let start = self.pos;
        let kind = match self.byte() {
            Some(b'{') => {
                self.pos += 1;
                let mut keys = HashSet::new();
                let mut members = Vec::new();
                self.trivia()?;
                if !self.consume(b'}') {
                    loop {
                        let (key_span, key) = self.string()?;
                        self.trivia()?;
                        let colon = self.pos;
                        if !self.consume(b':') {
                            return Err("malformed_config");
                        }
                        let value = self.node(depth + 1)?;
                        if !keys.insert(key.clone()) {
                            return Err("duplicate_key");
                        }
                        self.trivia()?;
                        let comma = self.pos;
                        let comma = self.consume(b',').then_some(comma);
                        members.push(Member {
                            key_span,
                            key,
                            colon,
                            value,
                            comma,
                        });
                        self.trivia()?;
                        if self.consume(b'}') {
                            if comma.is_some() && !self.jsonc {
                                return Err("malformed_config");
                            }
                            break;
                        }
                        if comma.is_none() {
                            return Err("malformed_config");
                        }
                    }
                }
                Kind::Object(members)
            }
            Some(b'[') => {
                self.pos += 1;
                let mut array = Vec::new();
                self.trivia()?;
                if !self.consume(b']') {
                    loop {
                        array.push(self.node(depth + 1)?);
                        self.trivia()?;
                        let comma = self.consume(b',');
                        self.trivia()?;
                        if self.consume(b']') {
                            if comma && !self.jsonc {
                                return Err("malformed_config");
                            }
                            break;
                        }
                        if !comma {
                            return Err("malformed_config");
                        }
                    }
                }
                Kind::Array(array)
            }
            Some(b'"') => Kind::Scalar(Value::String(self.string()?.1)),
            _ => {
                // Scan only ASCII number/literal bytes so every slice ends at
                // a UTF-8 boundary, even for invalid input.
                while matches!(
                    self.byte(),
                    Some(b'0'..=b'9' | b'a'..=b'z' | b'-' | b'+' | b'.' | b'E')
                ) {
                    self.pos += 1;
                }
                Kind::Scalar(
                    serde_json::from_str(&self.input[start..self.pos])
                        .map_err(|_| "malformed_config")?,
                )
            }
        };
        Ok(Node {
            span: start..self.pos,
            kind,
        })
    }
}
