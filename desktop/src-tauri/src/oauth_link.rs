//! Cloud Sync sign-in on Desktop: the provider returns to https://pixeldoll.app/ in the system browser, which holds no
//! PKCE verifier and hands the callback to pixeldoll://oauth instead (app/src/lib/sync/auth/auth.ts). The shell keeps
//! one well-formed callback until Studio takes it; Studio's completeSignIn still requires its own pending sign-in for
//! that state, so a code without the verifier in this profile cannot connect anything.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, EventTarget, Manager, Url};

/// Studio listens for this, then takes the callback with `desktop_take_oauth_callback`.
pub const EVENT: &str = "pixeldoll-oauth-callback";
const SCHEME: &str = "pixeldoll";
const HOST: &str = "oauth";
/// Desktop sign-ins carry this state prefix (auth.ts DESKTOP_STATE).
const STATE_PREFIX: &str = "d.";
const MAX_URL: usize = 4096;
const MAX_CODE: usize = 2048;

#[derive(Default)]
pub struct PendingCallback(Mutex<Option<String>>);

/// The callback query Studio completes, rebuilt from only the expected parameters, or None for any other link.
pub fn callback_query(url: &Url) -> Option<String> {
    if url.scheme() != SCHEME
        || url.host_str() != Some(HOST)
        || !matches!(url.path(), "" | "/")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
        || url.as_str().len() > MAX_URL
    {
        return None;
    }
    let (mut state, mut code, mut error) = (None, None, None);
    for (name, value) in url.query_pairs() {
        let slot = match name.as_ref() {
            "state" => &mut state,
            "code" => &mut code,
            "error" => &mut error,
            _ => return None,
        };
        if slot.replace(value.into_owned()).is_some() {
            return None;
        }
    }
    let state = state?;
    let token = state.strip_prefix(STATE_PREFIX)?;
    if !(16..=128).contains(&token.len())
        || !token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return None;
    }
    let mut out = Url::parse("pixeldoll://oauth").ok()?;
    {
        let mut query = out.query_pairs_mut();
        query.append_pair("state", &state);
        match (code, error) {
            (Some(code), None)
                if !code.is_empty()
                    && code.len() <= MAX_CODE
                    && code.bytes().all(|byte| byte.is_ascii_graphic()) =>
            {
                query.append_pair("code", &code);
            }
            (None, Some(error))
                if (1..=64).contains(&error.len())
                    && error
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_') =>
            {
                query.append_pair("error", &error);
            }
            _ => return None,
        }
    }
    out.query().map(str::to_owned)
}

/// Any other pixeldoll:// link, such as the site's pixeldoll://open, only asks for Studio. Every platform delivers a
/// link to the running app here (Windows and Linux through single instance), so this is what shows it.
fn opens_studio(url: &Url) -> bool {
    url.scheme() == SCHEME && url.host_str() != Some(HOST)
}

/// Whether a launch argument is a pixeldoll:// link, which the deep-link plugin delivers to `receive`.
pub fn is_link(arg: &str) -> bool {
    Url::parse(arg).is_ok_and(|url| url.scheme() == SCHEME)
}

/// Whether a launch argument is a link that shows Studio rather than a sign-in callback.
pub fn shows_studio(arg: &str) -> bool {
    Url::parse(arg).is_ok_and(|url| opens_studio(&url))
}

/// Keeps the last well-formed callback for Studio, tells the main webview, and brings the window back.
pub fn receive(app: &AppHandle, urls: &[Url]) {
    let Some(query) = urls.iter().rev().find_map(callback_query) else {
        if urls.iter().any(opens_studio) {
            crate::reopen(app);
        } else if !urls.is_empty() {
            eprintln!("PixelDoll ignored a malformed pixeldoll://oauth link.");
        }
        return;
    };
    let pending = app.state::<PendingCallback>();
    *pending
        .0
        .lock()
        .unwrap_or_else(|poison| poison.into_inner()) = Some(query);
    // A sign-in an AI app's user started from a PixelDoll page finishes without bringing the window forward.
    if !app
        .try_state::<crate::loopback::Loopback>()
        .is_some_and(|pages| pages.take_quiet_sign_in())
    {
        crate::reopen(app);
    }
    if let Err(error) = app.emit_to(EventTarget::webview(crate::MAIN), EVENT, ()) {
        eprintln!("PixelDoll sign-in handoff: {error}");
    }
}

#[tauri::command]
pub fn desktop_take_oauth_callback(pending: tauri::State<'_, PendingCallback>) -> Option<String> {
    pending
        .0
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .take()
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATE: &str = "d.AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";

    fn query(link: &str) -> Option<String> {
        callback_query(&Url::parse(link).unwrap())
    }

    #[test]
    fn other_pixeldoll_links_show_studio_and_sign_in_links_never_do() {
        let opens = |link: &str| opens_studio(&Url::parse(link).unwrap());
        assert!(
            is_link("PixelDoll://open") && is_link(&format!("pixeldoll://oauth?state={STATE}"))
        );
        assert!(
            !is_link("--mcp-hidden") && !is_link("https://pixeldoll.app/") && !is_link("C:\\x")
        );
        assert!(shows_studio("pixeldoll://open") && !shows_studio("pixeldoll://oauth"));
        assert!(opens("pixeldoll://open"));
        assert!(opens("pixeldoll://open/anything?x=1"));
        assert!(!opens(&format!("pixeldoll://oauth?state={STATE}&code=c")));
        assert!(!opens("pixeldoll://oauth/extra"));
        assert!(!opens("https://pixeldoll.app/"));
    }

    #[test]
    fn accepts_a_desktop_code_or_refusal() {
        assert_eq!(
            query(&format!("pixeldoll://oauth?code=4%2F0Ab.c-d&state={STATE}")).as_deref(),
            Some(format!("state={STATE}&code=4%2F0Ab.c-d").as_str())
        );
        assert_eq!(
            query(&format!(
                "pixeldoll://oauth/?state={STATE}&error=access_denied"
            ))
            .as_deref(),
            Some(format!("state={STATE}&error=access_denied").as_str())
        );
    }

    #[test]
    fn refuses_anything_else() {
        let code = format!("code=abc&state={STATE}");
        for link in [
            format!("pixeldoll://other?{code}"),
            format!("pixeldoll://oauth/extra?{code}"),
            format!("pixeldoll://user@oauth?{code}"),
            format!("pixeldoll://oauth:1?{code}"),
            format!("pixeldoll://oauth?{code}#x"),
            format!("pixeldoll://oauth?{code}&scope=x"),
            format!("pixeldoll://oauth?{code}&code=def"),
            format!("pixeldoll://oauth?{code}&error=x"),
            "pixeldoll://oauth?code=abc&state=AbCdEfGhIjKlMnOpQrSt".into(),
            "pixeldoll://oauth?code=abc&state=d.short".into(),
            "pixeldoll://oauth?code=abc&state=d.AbCdEfGhIjKlMnOpQr%2Bt".into(),
            format!("pixeldoll://oauth?state={STATE}"),
            format!("pixeldoll://oauth?code=a%20b&state={STATE}"),
            format!("pixeldoll://oauth?error=no%2Fpe&state={STATE}"),
            format!(
                "pixeldoll://oauth?code={}&state={STATE}",
                "a".repeat(MAX_CODE + 1)
            ),
            format!("https://oauth/?{code}"),
        ] {
            assert_eq!(query(&link), None, "{link}");
        }
    }
}
