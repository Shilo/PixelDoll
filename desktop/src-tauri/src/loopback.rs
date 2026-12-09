//! One-time pages on 127.0.0.1 that let an AI app's user finish a step without PixelDoll's window (MCP URL-mode
//! elicitation, docs/architecture/desktop-mcp.md):
//!
//! - `/k/<ticket>`: the user pastes their PixelLab key. The key goes only to Studio's main webview over the
//!   exact-origin event channel; it is never in a URL, log, MCP message or reply.
//! - `/s/<ticket>`: redirects once to a Cloud Sync provider's consent page, which returns through pixeldoll://oauth.
//!
//! The listener binds 127.0.0.1 on an ephemeral port only while a ticket lives. A ticket is 256 random bits, single
//! use and short lived. Every request must name exactly this host and port (no DNS rebinding); a key arrives only
//! by a same-origin POST that carries the ticket's current form token. Nothing here logs a request or body.

use std::{
    collections::HashMap,
    io::{ErrorKind, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use zeroize::{Zeroize, Zeroizing};

/// Studio listens for this on the main webview only.
pub const KEY_EVENT: &str = "pixeldoll-key-page";

const TICKET_LIFE: Duration = Duration::from_secs(10 * 60);
/// How long a finished or closed ticket still shows its last state, so the open page can say how it ended.
const ENDED_LIFE: Duration = Duration::from_secs(60);
/// How long Studio may take to answer a submitted key before the page offers another try.
const CHECK_LIFE: Duration = Duration::from_secs(60);
const MAX_FAILURES: u8 = 5;
const MAX_TICKETS: usize = 8;
const MAX_CONNECTIONS: usize = 8;
const MAX_HEAD: usize = 8 * 1024;
const MAX_BODY: usize = 4 * 1024;
const MAX_KEY: usize = 256;
const MAX_TEXT: usize = 600;
const IO_TIMEOUT: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_millis(100);

const CSP: &str = "default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'";

/// Consent pages a Cloud Sync launcher may redirect to (app/src/lib/sync/auth/auth.ts signInUrl).
const SIGN_IN_PAGES: [&str; 3] = [
    "https://accounts.google.com/o/oauth2/v2/auth",
    "https://github.com/login/oauth/authorize",
    "https://www.dropbox.com/oauth2/authorize",
];
/// Desktop sign-ins carry this state prefix (auth.ts DESKTOP_STATE), so they return through pixeldoll://oauth.
const DESKTOP_STATE: &str = "d.";

/// The key page's wording, localized by Studio (app/src/locales). Every value is escaped before it is shown. Text a
/// newer site adds is ignored, so it never breaks the page on an older shell.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyPage {
    pub lang: String,
    pub title: String,
    /// Names the AI app and quotes its reason.
    pub asks: String,
    pub key_label: String,
    /// Absent where a key is never remembered (a workspace copy).
    pub remember: Option<String>,
    pub remember_default: bool,
    pub submit: String,
    pub get_key: String,
    pub checking: String,
    pub connected: String,
    pub rejected: String,
    pub unverified: String,
    pub changed: String,
    pub busy: String,
    pub locked: String,
    pub undelivered: String,
    pub ended: String,
}

impl KeyPage {
    fn valid(&self) -> bool {
        let texts = [
            &self.title,
            &self.asks,
            &self.key_label,
            &self.submit,
            &self.get_key,
            &self.checking,
            &self.connected,
            &self.rejected,
            &self.unverified,
            &self.changed,
            &self.busy,
            &self.locked,
            &self.undelivered,
            &self.ended,
        ];
        (1..=16).contains(&self.lang.len())
            && self
                .lang
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            && texts
                .into_iter()
                .chain(self.remember.as_ref())
                .all(|text| !text.trim().is_empty() && text.len() <= MAX_TEXT)
    }
}

/// How Studio's check of a submitted key ended.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum KeyOutcome {
    Connected,
    Rejected,
    Unverified,
    Changed,
    Busy,
}

/// What a submitted key page hands Studio. Only ever emitted to the main webview.
#[derive(Serialize)]
pub struct KeyHandoff<'a> {
    pub ticket: &'a str,
    pub key: &'a str,
    pub remember: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Problem {
    Outcome(KeyOutcome),
    Undelivered,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum KeyState {
    Open(Option<Problem>),
    Checking(Instant),
    Connected,
    Locked,
    Ended,
}

#[derive(Debug)]
enum Kind {
    Key {
        page: Box<KeyPage>,
        form_token: String,
        failures: u8,
        state: KeyState,
    },
    SignIn {
        target: Option<String>,
    },
}

#[derive(Debug)]
struct Ticket {
    kind: Kind,
    expires: Instant,
}

/// One HTTP request, as far as these pages read it.
#[derive(Debug, Default)]
struct Request {
    method: String,
    path: String,
    host: Option<String>,
    origin: Option<String>,
    fetch_site: Option<String>,
    form: bool,
    body: Zeroizing<Vec<u8>>,
}

#[derive(Debug, PartialEq, Eq)]
struct Response {
    status: u16,
    location: Option<String>,
    body: String,
}

impl Response {
    fn page(body: String) -> Self {
        Response {
            status: 200,
            location: None,
            body,
        }
    }

    fn status(status: u16) -> Self {
        Response {
            status,
            location: None,
            body: String::new(),
        }
    }

    fn redirect(status: u16, location: String) -> Self {
        Response {
            status,
            location: Some(location),
            body: String::new(),
        }
    }
}

/// A key a page received, for Studio. Zeroed when dropped.
struct Submission {
    ticket: String,
    key: Zeroizing<String>,
    remember: bool,
}

#[derive(Default)]
struct Pages {
    tickets: HashMap<String, Ticket>,
    /// The shell's language, for a link no ticket answers.
    locale: Option<crate::i18n::Locale>,
    port: Option<u16>,
    /// A sign-in launched from a page: its return through pixeldoll://oauth leaves the window as it is.
    quiet_sign_in: Option<Instant>,
}

impl Pages {
    fn prune(&mut self, now: Instant) {
        self.tickets.retain(|_, ticket| ticket.expires > now);
        for ticket in self.tickets.values_mut() {
            if let Kind::Key {
                state, failures, ..
            } = &mut ticket.kind
                && let KeyState::Checking(since) = *state
                && now.duration_since(since) >= CHECK_LIFE
            {
                *failures += 1;
                *state = if *failures >= MAX_FAILURES {
                    KeyState::Locked
                } else {
                    KeyState::Open(Some(Problem::Undelivered))
                };
            }
        }
    }

    fn add(&mut self, kind: Kind, now: Instant) -> Result<String, &'static str> {
        self.prune(now);
        if self.tickets.len() >= MAX_TICKETS {
            return Err("Too many PixelDoll pages are open. Finish or close one, then try again.");
        }
        let ticket = random_token()?;
        self.tickets.insert(
            ticket.clone(),
            Ticket {
                kind,
                expires: now + TICKET_LIFE,
            },
        );
        Ok(ticket)
    }

    /// Records how Studio's check of a key ended. Only a ticket waiting for that check takes an outcome.
    fn key_result(&mut self, ticket: &str, outcome: KeyOutcome, now: Instant) -> bool {
        self.prune(now);
        let Some(Ticket {
            kind: Kind::Key {
                state, failures, ..
            },
            expires,
        }) = self.tickets.get_mut(ticket)
        else {
            return false;
        };
        if !matches!(state, KeyState::Checking(_)) {
            return false;
        }
        if outcome == KeyOutcome::Connected {
            *state = KeyState::Connected;
            *expires = (*expires).min(now + ENDED_LIFE);
        } else {
            *failures += 1;
            *state = if *failures >= MAX_FAILURES {
                KeyState::Locked
            } else {
                KeyState::Open(Some(Problem::Outcome(outcome)))
            };
        }
        true
    }

    /// The call that asked ended: no more submissions, and the page keeps its last word briefly.
    fn close(&mut self, ticket: &str, now: Instant) {
        let Some(entry) = self.tickets.get_mut(ticket) else {
            return;
        };
        match &mut entry.kind {
            Kind::Key { state, .. } => {
                if !matches!(state, KeyState::Connected | KeyState::Locked) {
                    *state = KeyState::Ended;
                }
                entry.expires = entry.expires.min(now + ENDED_LIFE);
            }
            Kind::SignIn { .. } => {
                self.tickets.remove(ticket);
            }
        }
    }

    /// Answers one request. A valid key submission is returned for Studio; the page then shows it as being checked.
    fn respond(
        &mut self,
        request: &Request,
        port: u16,
        now: Instant,
    ) -> (Response, Option<Submission>) {
        self.prune(now);
        let own = format!("127.0.0.1:{port}");
        if request.host.as_deref() != Some(own.as_str()) {
            return (Response::status(421), None);
        }
        let (prefix, ticket) = match request.path.split('/').collect::<Vec<_>>()[..] {
            ["", prefix @ ("k" | "s"), ticket] if is_token(ticket) => (prefix, ticket),
            _ => return (Response::status(404), None),
        };
        let Some(entry) = self.tickets.get_mut(ticket) else {
            return (
                Response::page(gone_page(self.locale.unwrap_or(crate::i18n::Locale::En))),
                None,
            );
        };
        match (prefix, &mut entry.kind) {
            ("s", Kind::SignIn { target }) => {
                if request.method != "GET" {
                    return (Response::status(405), None);
                }
                let Some(target) = target.take() else {
                    return (
                        Response::page(gone_page(self.locale.unwrap_or(crate::i18n::Locale::En))),
                        None,
                    );
                };
                self.tickets.remove(ticket);
                self.quiet_sign_in = Some(now + TICKET_LIFE);
                (Response::redirect(302, target), None)
            }
            (
                "k",
                Kind::Key {
                    page,
                    form_token,
                    failures,
                    state,
                },
            ) => match request.method.as_str() {
                "GET" => (Response::page(key_page(page, *state, form_token)), None),
                "POST" => {
                    let origin = format!("http://{own}");
                    if request.origin.as_deref() != Some(origin.as_str())
                        || request
                            .fetch_site
                            .as_deref()
                            .is_some_and(|site| site != "same-origin")
                        || !request.form
                    {
                        return (Response::status(403), None);
                    }
                    let again = Response::redirect(303, format!("/k/{ticket}"));
                    if !matches!(state, KeyState::Open(_)) {
                        return (again, None);
                    }
                    let Some(form) = parse_form(&request.body) else {
                        return (Response::status(400), None);
                    };
                    if form.token != *form_token {
                        return (again, None);
                    }
                    // A form token is good for one submission.
                    match random_token() {
                        Ok(token) => *form_token = token,
                        Err(_) => return (Response::status(500), None),
                    }
                    let key = form.key.trim();
                    if key.is_empty()
                        || key.len() > MAX_KEY
                        || !key.bytes().all(|byte| byte.is_ascii_graphic())
                    {
                        *failures += 1;
                        *state = if *failures >= MAX_FAILURES {
                            KeyState::Locked
                        } else {
                            KeyState::Open(Some(Problem::Outcome(KeyOutcome::Rejected)))
                        };
                        return (again, None);
                    }
                    *state = KeyState::Checking(now);
                    let submission = Submission {
                        ticket: ticket.to_owned(),
                        key: Zeroizing::new(key.to_owned()),
                        remember: form.remember && page.remember.is_some(),
                    };
                    (again, Some(submission))
                }
                _ => (Response::status(405), None),
            },
            _ => (Response::status(404), None),
        }
    }

    /// The key never reached Studio: the page offers another try.
    fn undelivered(&mut self, ticket: &str) {
        if let Some(Ticket {
            kind: Kind::Key {
                state, failures, ..
            },
            ..
        }) = self.tickets.get_mut(ticket)
            && matches!(state, KeyState::Checking(_))
        {
            *failures += 1;
            *state = if *failures >= MAX_FAILURES {
                KeyState::Locked
            } else {
                KeyState::Open(Some(Problem::Undelivered))
            };
        }
    }
}

struct Form {
    key: Zeroizing<String>,
    remember: bool,
    token: String,
}

/// Reads `application/x-www-form-urlencoded` fields `key`, `remember` and `token`, each at most once.
fn parse_form(body: &[u8]) -> Option<Form> {
    let mut key = None;
    let mut remember = false;
    let mut token = None;
    for pair in body
        .split(|byte| *byte == b'&')
        .filter(|pair| !pair.is_empty())
    {
        let split = pair.iter().position(|byte| *byte == b'=')?;
        let value = decode(&pair[split + 1..])?;
        match &pair[..split] {
            b"key" if key.is_none() => {
                key = Some(Zeroizing::new(String::from_utf8(value.to_vec()).ok()?))
            }
            b"remember" if !remember => remember = &value[..] == b"1",
            b"token" if token.is_none() => token = Some(String::from_utf8(value.to_vec()).ok()?),
            _ => return None,
        }
    }
    Some(Form {
        key: key?,
        remember,
        token: token?,
    })
}

fn decode(value: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let mut out = Zeroizing::new(Vec::with_capacity(value.len()));
    let mut bytes = value.iter();
    while let Some(&byte) = bytes.next() {
        out.push(match byte {
            b'+' => b' ',
            b'%' => {
                let high = (*bytes.next()? as char).to_digit(16)?;
                let low = (*bytes.next()? as char).to_digit(16)?;
                (high * 16 + low) as u8
            }
            _ => byte,
        });
    }
    Some(out)
}

fn random_token() -> Result<String, &'static str> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "PixelDoll could not create a secure link.")?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn is_token(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for char in text.chars() {
        match char {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(char),
        }
    }
    out
}

const STYLE: &str = "body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#141317;color:#ece9f1;display:grid;place-items:center;min-height:100vh}\
main{width:min(30rem,100% - 2rem);padding:1.5rem 0}h1{font-size:1.4rem;margin:0 0 .75rem}p{margin:.5rem 0}\
label{display:block;margin:1rem 0 .25rem}input[type=password]{box-sizing:border-box;width:100%;padding:.6rem;font:inherit;border-radius:.5rem;border:1px solid #5b5566;background:#1f1d24;color:inherit}\
.check{display:flex;gap:.5rem;align-items:center}button{margin-top:1rem;padding:.6rem 1.2rem;font:inherit;border:0;border-radius:.5rem;background:#c98b4f;color:#141317;font-weight:600}\
.note{color:#b8b2c4}.problem{color:#ffb4a8}a{color:#e7b27c}\
@media (prefers-color-scheme:light){body{background:#f7f5f2;color:#211f26}input[type=password]{background:#fff;border-color:#a39cae}.note{color:#5d5768}.problem{color:#a3261b}a{color:#8a4f16}}";

fn document(lang: &str, title: &str, refresh: bool, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"{lang}\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">{refresh}<meta name=\"referrer\" content=\"no-referrer\"><title>{title}</title><style>{STYLE}</style></head><body><main>{body}</main></body></html>",
        lang = escape(lang),
        title = escape(title),
        refresh = if refresh {
            "<meta http-equiv=\"refresh\" content=\"1\">"
        } else {
            ""
        },
    )
}

fn key_page(page: &KeyPage, state: KeyState, form_token: &str) -> String {
    let heading = format!("<h1>{}</h1>", escape(&page.title));
    let note = |text: &str| format!("<p class=\"note\" role=\"status\">{}</p>", escape(text));
    let body = match state {
        KeyState::Checking(_) => format!("{heading}{}", note(&page.checking)),
        KeyState::Connected => format!("{heading}{}", note(&page.connected)),
        KeyState::Locked => format!("{heading}{}", note(&page.locked)),
        KeyState::Ended => format!("{heading}{}", note(&page.ended)),
        KeyState::Open(problem) => {
            let problem = problem.map(|problem| match problem {
                Problem::Outcome(KeyOutcome::Rejected) => &page.rejected,
                Problem::Outcome(KeyOutcome::Unverified) => &page.unverified,
                Problem::Outcome(KeyOutcome::Changed) => &page.changed,
                Problem::Outcome(KeyOutcome::Busy) => &page.busy,
                Problem::Outcome(KeyOutcome::Connected) | Problem::Undelivered => &page.undelivered,
            });
            let remember = page.remember.as_ref().map_or(String::new(), |label| {
                format!(
                    "<label class=\"check\"><input type=\"checkbox\" name=\"remember\" value=\"1\"{}> {}</label>",
                    if page.remember_default { " checked" } else { "" },
                    escape(label)
                )
            });
            format!(
                "{heading}<p>{asks}</p>{problem}<form method=\"post\" autocomplete=\"off\"><input type=\"hidden\" name=\"token\" value=\"{token}\"><label for=\"key\">{label}</label><input id=\"key\" name=\"key\" type=\"password\" required maxlength=\"{MAX_KEY}\" autocomplete=\"off\" spellcheck=\"false\" autofocus>{remember}<button type=\"submit\">{submit}</button></form><p class=\"note\"><a href=\"https://www.pixellab.ai/account\" target=\"_blank\" rel=\"noreferrer noopener\">{get_key}</a></p>",
                asks = escape(&page.asks),
                problem = problem.map_or(String::new(), |text| format!(
                    "<p class=\"problem\" role=\"alert\">{}</p>",
                    escape(text)
                )),
                token = form_token,
                label = escape(&page.key_label),
                submit = escape(&page.submit),
                get_key = escape(&page.get_key),
            )
        }
    };
    document(
        &page.lang,
        &page.title,
        matches!(state, KeyState::Checking(_)),
        &body,
    )
}

/// An unknown, used or expired link: the shell's own wording in its current locale, since no ticket says who asked.
fn gone_page(locale: crate::i18n::Locale) -> String {
    let text = locale.text(crate::i18n::Text::LinkEnded);
    document(
        locale.tag(),
        "PixelDoll",
        false,
        &format!("<p>{}</p>", escape(text)),
    )
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        302 => "Found",
        303 => "See Other",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Content Too Large",
        421 => "Misdirected Request",
        _ => "Internal Server Error",
    }
}

fn write_response(stream: &mut TcpStream, response: &Response) {
    let mut head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nPragma: no-cache\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nCross-Origin-Resource-Policy: same-origin\r\nContent-Security-Policy: {CSP}\r\nConnection: close\r\n",
        response.status,
        reason(response.status),
        response.body.len(),
    );
    if let Some(location) = &response.location {
        head.push_str("Location: ");
        head.push_str(location);
        head.push_str("\r\n");
    }
    head.push_str("\r\n");
    let _ = stream
        .write_all(head.as_bytes())
        .and_then(|()| stream.write_all(response.body.as_bytes()));
}

/// Reads one request head and body within the size limits, or the status to refuse it with.
fn read_request(stream: &mut TcpStream) -> Result<Request, u16> {
    let mut buffer = Zeroizing::new(Vec::with_capacity(1024));
    let mut chunk = [0u8; 1024];
    let head_end = loop {
        if let Some(end) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
            break end;
        }
        if buffer.len() > MAX_HEAD {
            return Err(413);
        }
        let read = stream.read(&mut chunk).map_err(|_| 400u16)?;
        if read == 0 {
            return Err(400);
        }
        buffer.extend_from_slice(&chunk[..read]);
        chunk.zeroize();
    };
    let head = std::str::from_utf8(&buffer[..head_end]).map_err(|_| 400u16)?;
    let mut lines = head.split("\r\n");
    let mut start = lines.next().ok_or(400u16)?.split(' ');
    let (Some(method), Some(path), Some(version), None) =
        (start.next(), start.next(), start.next(), start.next())
    else {
        return Err(400);
    };
    if !matches!(version, "HTTP/1.1" | "HTTP/1.0") {
        return Err(400);
    }
    let mut request = Request {
        method: method.to_owned(),
        path: path.to_owned(),
        ..Request::default()
    };
    let mut length = 0usize;
    for line in lines {
        let (name, value) = line.split_once(':').ok_or(400u16)?;
        let value = value.trim();
        let slot = match name.trim().to_ascii_lowercase().as_str() {
            "host" => &mut request.host,
            "origin" => &mut request.origin,
            "sec-fetch-site" => &mut request.fetch_site,
            "content-type" => {
                request.form = value
                    .split(';')
                    .next()
                    .is_some_and(|kind| kind.trim() == "application/x-www-form-urlencoded");
                continue;
            }
            "content-length" => {
                length = value.parse().map_err(|_| 400u16)?;
                continue;
            }
            "transfer-encoding" => return Err(400),
            _ => continue,
        };
        // A repeated identity header could mean different things to different readers.
        if slot.replace(value.to_owned()).is_some() {
            return Err(400);
        }
    }
    if length > MAX_BODY {
        return Err(413);
    }
    let mut body = Zeroizing::new(buffer[head_end + 4..].to_vec());
    while body.len() < length {
        let read = stream.read(&mut chunk).map_err(|_| 400u16)?;
        if read == 0 {
            return Err(400);
        }
        body.extend_from_slice(&chunk[..read]);
        chunk.zeroize();
    }
    body.truncate(length);
    request.body = body;
    Ok(request)
}

type Deliver = dyn Fn(&KeyHandoff<'_>) -> bool + Send + Sync;

/// The pages and their listener. Managed by the shell; tests build one with their own delivery.
pub struct Loopback {
    pages: Arc<Mutex<Pages>>,
    deliver: Arc<Deliver>,
    locale: Box<dyn Fn() -> crate::i18n::Locale + Send + Sync>,
    connections: Arc<AtomicUsize>,
}

impl Loopback {
    pub fn new(
        deliver: impl Fn(&KeyHandoff<'_>) -> bool + Send + Sync + 'static,
        locale: impl Fn() -> crate::i18n::Locale + Send + Sync + 'static,
    ) -> Self {
        Loopback {
            pages: Arc::default(),
            deliver: Arc::new(deliver),
            locale: Box::new(locale),
            connections: Arc::default(),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Pages> {
        self.pages
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }

    /// Adds a ticket and returns it with its page address, starting the listener if none runs.
    fn open(&self, kind: Kind, prefix: &str) -> Result<(String, String), &'static str> {
        let locale = (self.locale)();
        let mut pages = self.lock();
        pages.locale = Some(locale);
        let ticket = pages.add(kind, Instant::now())?;
        let port = match pages.port {
            Some(port) => port,
            None => match self.listen() {
                Ok(port) => {
                    pages.port = Some(port);
                    port
                }
                Err(error) => {
                    pages.tickets.remove(&ticket);
                    return Err(error);
                }
            },
        };
        Ok((format!("http://127.0.0.1:{port}/{prefix}/{ticket}"), ticket))
    }

    fn listen(&self) -> Result<u16, &'static str> {
        const FAILED: &str = "PixelDoll could not open a page on this computer.";
        let listener =
            TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0))).map_err(|_| FAILED)?;
        listener.set_nonblocking(true).map_err(|_| FAILED)?;
        let port = listener.local_addr().map_err(|_| FAILED)?.port();
        let pages = Arc::clone(&self.pages);
        let deliver = Arc::clone(&self.deliver);
        let connections = Arc::clone(&self.connections);
        std::thread::Builder::new()
            .name("pixeldoll-pages".into())
            .spawn(move || serve(listener, port, pages, deliver, connections))
            .map_err(|_| FAILED)?;
        Ok(port)
    }

    pub fn key_ticket(&self, page: KeyPage) -> Result<(String, String), &'static str> {
        if !page.valid() {
            return Err("PixelDoll could not prepare the PixelLab key page.");
        }
        let form_token = random_token()?;
        self.open(
            Kind::Key {
                page: Box::new(page),
                form_token,
                failures: 0,
                state: KeyState::Open(None),
            },
            "k",
        )
    }

    pub fn sign_in_ticket(&self, target: &str) -> Result<(String, String), &'static str> {
        if !sign_in_target(target) {
            return Err("PixelDoll can open only a Cloud Sync sign-in it started.");
        }
        self.open(
            Kind::SignIn {
                target: Some(target.to_owned()),
            },
            "s",
        )
    }

    pub fn key_result(&self, ticket: &str, outcome: KeyOutcome) -> bool {
        self.lock().key_result(ticket, outcome, Instant::now())
    }

    pub fn close(&self, ticket: &str) {
        self.lock().close(ticket, Instant::now());
    }

    /// Whether a sign-in coming back now was launched from a page, so the window stays as the user left it.
    pub fn take_quiet_sign_in(&self) -> bool {
        self.lock()
            .quiet_sign_in
            .take()
            .is_some_and(|until| until > Instant::now())
    }
}

/// A Desktop sign-in URL PixelDoll built: one of the known consent pages, with a Desktop state.
fn sign_in_target(target: &str) -> bool {
    let Ok(url) = tauri::Url::parse(target) else {
        return false;
    };
    let page = format!(
        "{}://{}{}",
        url.scheme(),
        url.host_str().unwrap_or_default(),
        url.path()
    );
    target.len() <= 4096
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
        && SIGN_IN_PAGES.contains(&page.as_str())
        && url
            .query_pairs()
            .filter(|(name, _)| name == "state")
            .map(|(_, value)| value.starts_with(DESKTOP_STATE))
            .collect::<Vec<_>>()
            == [true]
}

fn serve(
    listener: TcpListener,
    port: u16,
    pages: Arc<Mutex<Pages>>,
    deliver: Arc<Deliver>,
    connections: Arc<AtomicUsize>,
) {
    loop {
        match listener.accept() {
            Ok((stream, peer)) => {
                if !peer.ip().is_loopback()
                    || connections.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS
                {
                    if peer.ip().is_loopback() {
                        connections.fetch_sub(1, Ordering::SeqCst);
                    }
                    continue;
                }
                let pages = Arc::clone(&pages);
                let deliver = Arc::clone(&deliver);
                let done = Arc::clone(&connections);
                let spawned = std::thread::Builder::new()
                    .name("pixeldoll-page".into())
                    .spawn(move || {
                        handle(stream, port, &pages, &*deliver);
                        done.fetch_sub(1, Ordering::SeqCst);
                    });
                if spawned.is_err() {
                    connections.fetch_sub(1, Ordering::SeqCst);
                }
            }
            Err(error) if error.kind() == ErrorKind::WouldBlock => std::thread::sleep(POLL),
            Err(_) => std::thread::sleep(POLL),
        }
        let mut state = pages.lock().unwrap_or_else(|poison| poison.into_inner());
        state.prune(Instant::now());
        // No page left to serve: stop listening. A new ticket starts a new listener under this same lock.
        if state.tickets.is_empty() {
            state.port = None;
            return;
        }
    }
}

fn handle(mut stream: TcpStream, port: u16, pages: &Mutex<Pages>, deliver: &Deliver) {
    if stream.set_nonblocking(false).is_err()
        || stream.set_read_timeout(Some(IO_TIMEOUT)).is_err()
        || stream.set_write_timeout(Some(IO_TIMEOUT)).is_err()
    {
        return;
    }
    let request = match read_request(&mut stream) {
        Ok(request) => request,
        Err(status) => return write_response(&mut stream, &Response::status(status)),
    };
    let (response, submission) = pages
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .respond(&request, port, Instant::now());
    drop(request);
    if let Some(submission) = submission {
        let delivered = deliver(&KeyHandoff {
            ticket: &submission.ticket,
            key: &submission.key,
            remember: submission.remember,
        });
        if !delivered {
            pages
                .lock()
                .unwrap_or_else(|poison| poison.into_inner())
                .undelivered(&submission.ticket);
        }
    }
    write_response(&mut stream, &response);
}

/// Hands a key to Studio: only to the main webview, and only while it shows the live Studio origin.
pub fn deliver(app: &AppHandle, handoff: &KeyHandoff<'_>) -> bool {
    use tauri::{Emitter, EventTarget};
    if !crate::main_is_live_studio(app) {
        eprintln!("PixelDoll did not hand over a PixelLab key: Studio is not open.");
        return false;
    }
    match app.emit_to(EventTarget::webview(crate::MAIN), KEY_EVENT, handoff) {
        Ok(()) => true,
        Err(_) => {
            eprintln!("PixelDoll could not hand a PixelLab key to Studio.");
            false
        }
    }
}

#[derive(Serialize)]
pub struct Opened {
    url: String,
    ticket: String,
}

#[tauri::command]
pub fn desktop_key_ticket(
    pages: State<'_, Loopback>,
    page: KeyPage,
) -> Result<Opened, &'static str> {
    let (url, ticket) = pages.key_ticket(page)?;
    Ok(Opened { url, ticket })
}

#[tauri::command]
pub fn desktop_key_result(pages: State<'_, Loopback>, ticket: String, outcome: KeyOutcome) -> bool {
    pages.key_result(&ticket, outcome)
}

#[tauri::command]
pub fn desktop_signin_ticket(
    pages: State<'_, Loopback>,
    url: String,
) -> Result<Opened, &'static str> {
    let (url, ticket) = pages.sign_in_ticket(&url)?;
    Ok(Opened { url, ticket })
}

#[tauri::command]
pub fn desktop_ticket_close(pages: State<'_, Loopback>, ticket: String) {
    pages.close(&ticket);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    const PORT: u16 = 49152;

    fn page() -> KeyPage {
        KeyPage {
            lang: "en".into(),
            title: "Connect PixelLab".into(),
            asks: "Claude <script> asks you to connect PixelLab. Reason given: “Make a knight”"
                .into(),
            key_label: "Paste your Secret API key".into(),
            remember: Some("Remember on this device".into()),
            remember_default: false,
            submit: "Connect".into(),
            get_key: "Get Secret API key".into(),
            checking: "Checking…".into(),
            connected: "Connected".into(),
            rejected: "Rejected".into(),
            unverified: "Unverified".into(),
            changed: "Changed".into(),
            busy: "Busy".into(),
            locked: "Locked".into(),
            undelivered: "Undelivered".into(),
            ended: "Ended".into(),
        }
    }

    fn key_ticket(pages: &mut Pages, now: Instant) -> String {
        pages
            .add(
                Kind::Key {
                    page: Box::new(page()),
                    form_token: "t".repeat(64),
                    failures: 0,
                    state: KeyState::Open(None),
                },
                now,
            )
            .unwrap()
    }

    fn get(path: &str) -> Request {
        Request {
            method: "GET".into(),
            path: path.into(),
            host: Some(format!("127.0.0.1:{PORT}")),
            ..Request::default()
        }
    }

    fn post(ticket: &str, body: &str) -> Request {
        Request {
            method: "POST".into(),
            path: format!("/k/{ticket}"),
            host: Some(format!("127.0.0.1:{PORT}")),
            origin: Some(format!("http://127.0.0.1:{PORT}")),
            fetch_site: Some("same-origin".into()),
            form: true,
            body: Zeroizing::new(body.as_bytes().to_vec()),
        }
    }

    fn token(pages: &Pages, ticket: &str) -> String {
        match &pages.tickets[ticket].kind {
            Kind::Key { form_token, .. } => form_token.clone(),
            Kind::SignIn { .. } => unreachable!(),
        }
    }

    fn state(pages: &Pages, ticket: &str) -> KeyState {
        match &pages.tickets[ticket].kind {
            Kind::Key { state, .. } => *state,
            Kind::SignIn { .. } => unreachable!(),
        }
    }

    fn submit(pages: &mut Pages, ticket: &str, key: &str, now: Instant) -> Option<Submission> {
        let body = format!("token={}&key={key}&remember=1", token(pages, ticket));
        pages.respond(&post(ticket, &body), PORT, now).1
    }

    #[test]
    fn tickets_are_random_hex_and_bounded() {
        let mut pages = Pages::default();
        let now = Instant::now();
        let first = key_ticket(&mut pages, now);
        assert!(is_token(&first));
        assert_ne!(first, key_ticket(&mut pages, now));
        for _ in 2..MAX_TICKETS {
            key_ticket(&mut pages, now);
        }
        assert!(pages.add(Kind::SignIn { target: None }, now).is_err());
    }

    #[test]
    fn requests_must_name_this_host_and_port_exactly() {
        let mut pages = Pages::default();
        let now = Instant::now();
        let ticket = key_ticket(&mut pages, now);
        let path = format!("/k/{ticket}");
        for host in [
            None,
            Some("localhost:49152".to_owned()),
            Some("127.0.0.1".to_owned()),
            Some("127.0.0.1:1".to_owned()),
            Some("attacker.example:49152".to_owned()),
        ] {
            let request = Request { host, ..get(&path) };
            assert_eq!(pages.respond(&request, PORT, now).0.status, 421);
        }
        let (page, _) = pages.respond(&get(&path), PORT, now);
        assert_eq!(page.status, 200);
        assert!(page.body.contains("Claude &lt;script&gt;"));
        assert!(!page.body.contains("<script>"));
        assert!(page.body.contains(&token(&pages, &ticket)));
    }

    #[test]
    fn a_key_arrives_only_by_a_same_origin_form_post_with_the_current_token() {
        let mut pages = Pages::default();
        let now = Instant::now();
        let ticket = key_ticket(&mut pages, now);
        let body = format!("token={}&key=abc-123", token(&pages, &ticket));
        let cross = [
            Request {
                origin: None,
                ..post(&ticket, &body)
            },
            Request {
                origin: Some("http://localhost:49152".into()),
                ..post(&ticket, &body)
            },
            Request {
                origin: Some("null".into()),
                ..post(&ticket, &body)
            },
            Request {
                fetch_site: Some("cross-site".into()),
                ..post(&ticket, &body)
            },
            Request {
                form: false,
                ..post(&ticket, &body)
            },
        ];
        for request in cross {
            let (response, submission) = pages.respond(&request, PORT, now);
            assert_eq!(response.status, 403);
            assert!(submission.is_none());
        }
        // A stale form token submits nothing and leaves the page as it was.
        let (response, submission) = pages.respond(&post(&ticket, "token=old&key=abc"), PORT, now);
        assert_eq!(response.status, 303);
        assert!(submission.is_none());
        assert_eq!(state(&pages, &ticket), KeyState::Open(None));

        let before = token(&pages, &ticket);
        let submission = submit(&mut pages, &ticket, "abc%2D123", now).unwrap();
        assert_eq!(&*submission.key, "abc-123");
        assert!(submission.remember);
        assert_eq!(submission.ticket, ticket);
        assert_ne!(
            token(&pages, &ticket),
            before,
            "a token is good for one submission"
        );
        assert_eq!(state(&pages, &ticket), KeyState::Checking(now));
        // While Studio checks, the page refreshes and takes no second key.
        let (page, _) = pages.respond(&get(&format!("/k/{ticket}")), PORT, now);
        assert!(page.body.contains("http-equiv=\"refresh\""));
        assert!(submit(&mut pages, &ticket, "other", now).is_none());
    }

    #[test]
    fn a_connected_ticket_takes_no_other_key_and_ends_soon() {
        let mut pages = Pages::default();
        let now = Instant::now();
        let ticket = key_ticket(&mut pages, now);
        submit(&mut pages, &ticket, "abc", now).unwrap();
        assert!(pages.key_result(&ticket, KeyOutcome::Connected, now));
        assert!(
            !pages.key_result(&ticket, KeyOutcome::Connected, now),
            "one outcome per submission"
        );
        assert!(submit(&mut pages, &ticket, "attacker", now).is_none());
        let (page, _) = pages.respond(&get(&format!("/k/{ticket}")), PORT, now);
        assert!(page.body.contains("Connected"));
        pages.prune(now + ENDED_LIFE);
        assert!(!pages.tickets.contains_key(&ticket));
        let (gone, _) = pages.respond(&get(&format!("/k/{ticket}")), PORT, now + ENDED_LIFE);
        assert!(!gone.body.contains("<form"));
    }

    #[test]
    fn failures_offer_another_try_until_the_ticket_locks() {
        let mut pages = Pages::default();
        let now = Instant::now();
        let ticket = key_ticket(&mut pages, now);
        for attempt in 1..MAX_FAILURES {
            submit(&mut pages, &ticket, "abc", now).unwrap();
            assert!(pages.key_result(&ticket, KeyOutcome::Rejected, now));
            assert_eq!(
                state(&pages, &ticket),
                KeyState::Open(Some(Problem::Outcome(KeyOutcome::Rejected))),
                "attempt {attempt}"
            );
        }
        // A malformed key counts as a failure without reaching Studio.
        assert!(submit(&mut pages, &ticket, "%20", now).is_none());
        assert_eq!(state(&pages, &ticket), KeyState::Locked);
        assert!(submit(&mut pages, &ticket, "abc", now).is_none());
    }

    #[test]
    fn a_key_studio_never_answers_reopens_the_form() {
        let mut pages = Pages::default();
        let now = Instant::now();
        let ticket = key_ticket(&mut pages, now);
        submit(&mut pages, &ticket, "abc", now).unwrap();
        pages.prune(now + CHECK_LIFE);
        assert_eq!(
            state(&pages, &ticket),
            KeyState::Open(Some(Problem::Undelivered))
        );
        submit(&mut pages, &ticket, "abc", now).unwrap();
        pages.undelivered(&ticket);
        assert_eq!(
            state(&pages, &ticket),
            KeyState::Open(Some(Problem::Undelivered))
        );
    }

    #[test]
    fn tickets_expire_and_closing_ends_submissions() {
        let mut pages = Pages::default();
        let now = Instant::now();
        let ticket = key_ticket(&mut pages, now);
        pages.close(&ticket, now);
        assert_eq!(state(&pages, &ticket), KeyState::Ended);
        assert!(submit(&mut pages, &ticket, "abc", now).is_none());
        let other = key_ticket(&mut pages, now);
        pages.prune(now + TICKET_LIFE);
        assert!(pages.tickets.is_empty(), "{other} outlived its life");
    }

    #[test]
    fn paths_and_kinds_must_match() {
        let mut pages = Pages::default();
        let now = Instant::now();
        let ticket = key_ticket(&mut pages, now);
        for path in [
            format!("/s/{ticket}"),
            format!("/k/{ticket}/"),
            format!("/k/{}", ticket.to_uppercase()),
            format!("/k/{ticket}?x=1"),
            "/".to_owned(),
            "/favicon.ico".to_owned(),
        ] {
            assert_eq!(
                pages.respond(&get(&path), PORT, now).0.status,
                404,
                "{path}"
            );
        }
        let put = Request {
            method: "PUT".into(),
            ..get(&format!("/k/{ticket}"))
        };
        assert_eq!(pages.respond(&put, PORT, now).0.status, 405);
    }

    #[test]
    fn a_sign_in_launcher_redirects_once_without_a_referrer() {
        let target = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=d.abcdefghijklmnop&code_challenge=y";
        let mut pages = Pages::default();
        let now = Instant::now();
        let ticket = pages
            .add(
                Kind::SignIn {
                    target: Some(target.into()),
                },
                now,
            )
            .unwrap();
        let path = format!("/s/{ticket}");
        let (response, _) = pages.respond(&get(&path), PORT, now);
        assert_eq!(response.status, 302);
        assert_eq!(response.location.as_deref(), Some(target));
        assert!(pages.quiet_sign_in.is_some());
        let (again, _) = pages.respond(&get(&path), PORT, now);
        assert_eq!(again.status, 200);
        assert!(again.location.is_none());
    }

    #[test]
    fn sign_in_targets_are_known_desktop_consent_pages() {
        for good in [
            "https://accounts.google.com/o/oauth2/v2/auth?state=d.abc&client_id=x",
            "https://github.com/login/oauth/authorize?client_id=x&state=d.abc",
            "https://www.dropbox.com/oauth2/authorize?state=d.abc",
        ] {
            assert!(sign_in_target(good), "{good}");
        }
        for bad in [
            "http://accounts.google.com/o/oauth2/v2/auth?state=d.abc",
            "https://accounts.google.com.evil.example/o/oauth2/v2/auth?state=d.abc",
            "https://user@accounts.google.com/o/oauth2/v2/auth?state=d.abc",
            "https://accounts.google.com:8443/o/oauth2/v2/auth?state=d.abc",
            "https://accounts.google.com/o/oauth2/v2/auth?state=abc",
            "https://accounts.google.com/o/oauth2/v2/auth?state=d.a&state=d.b",
            "https://accounts.google.com/o/oauth2/v2/auth?state=d.abc#x",
            "https://example.com/?state=d.abc",
            "javascript:alert(1)",
        ] {
            assert!(!sign_in_target(bad), "{bad}");
        }
    }

    #[test]
    fn forms_parse_strictly() {
        let form = parse_form(b"token=abc&key=a%2Bb+c&remember=1").unwrap();
        assert_eq!(&*form.key, "a+b c");
        assert!(form.remember);
        assert_eq!(form.token, "abc");
        assert!(!parse_form(b"token=abc&key=k").unwrap().remember);
        for bad in [
            &b"key=a"[..],
            b"token=a",
            b"token=a&key=b&key=c",
            b"token=a&key=b&other=c",
            b"token=a&key=%zz",
            b"token=a&key",
        ] {
            assert!(parse_form(bad).is_none());
        }
    }

    #[test]
    fn page_text_is_validated() {
        assert!(page().valid());
        let mut long = page();
        long.asks = "x".repeat(MAX_TEXT + 1);
        assert!(!long.valid());
        let mut lang = page();
        lang.lang = "en\"><script>".into();
        assert!(!lang.valid());
        let mut empty = page();
        empty.title = " ".into();
        assert!(!empty.valid());
    }

    fn exchange(port: u16, request: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        stream.write_all(request.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn the_listener_serves_loopback_with_strict_headers_and_hands_keys_over() {
        let (sent, received) = mpsc::channel::<(String, String, bool)>();
        let sent = Mutex::new(sent);
        let pages = Loopback::new(
            move |handoff| {
                sent.lock()
                    .unwrap()
                    .send((
                        handoff.ticket.to_owned(),
                        handoff.key.to_owned(),
                        handoff.remember,
                    ))
                    .is_ok()
            },
            || crate::i18n::Locale::En,
        );
        let (url, ticket) = pages.key_ticket(page()).unwrap();
        let port: u16 = url
            .strip_prefix("http://127.0.0.1:")
            .and_then(|rest| rest.split('/').next())
            .unwrap()
            .parse()
            .unwrap();
        assert_eq!(url, format!("http://127.0.0.1:{port}/k/{ticket}"));
        let host = format!("127.0.0.1:{port}");

        let form = exchange(
            port,
            &format!("GET /k/{ticket} HTTP/1.1\r\nHost: {host}\r\n\r\n"),
        );
        assert!(form.starts_with("HTTP/1.1 200 OK\r\n"));
        for header in [
            "Cache-Control: no-store",
            "Referrer-Policy: no-referrer",
            "X-Content-Type-Options: nosniff",
            "Content-Security-Policy: default-src 'none'",
            "X-Frame-Options: DENY",
        ] {
            assert!(form.contains(header), "{header}");
        }
        let rebound = exchange(
            port,
            &format!("GET /k/{ticket} HTTP/1.1\r\nHost: evil.example:{port}\r\n\r\n"),
        );
        assert!(rebound.starts_with("HTTP/1.1 421 "));

        let token = token(&pages.lock(), &ticket);
        let body = format!("token={token}&key=secret-key&remember=1");
        let posted = exchange(
            port,
            &format!(
                "POST /k/{ticket} HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        );
        assert!(posted.starts_with("HTTP/1.1 303 "));
        assert!(posted.contains(&format!("Location: /k/{ticket}\r\n")));
        assert!(!posted.contains("secret-key"));
        assert_eq!(
            received.recv_timeout(Duration::from_secs(5)).unwrap(),
            (ticket.clone(), "secret-key".to_owned(), true)
        );
        assert!(pages.key_result(&ticket, KeyOutcome::Connected));
    }
}
