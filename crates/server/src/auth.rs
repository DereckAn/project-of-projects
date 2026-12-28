//! Sign in with GitHub, for a server that anyone can reach. Only the owner gets in, and the
//! session is a cookie with their GitHub token, encrypted: the server keeps nothing.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::Json;
use axum::extract::{Query, Request, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use axum_extra::extract::cookie::{Cookie, Key, PrivateCookieJar, SameSite};
use pop_core::gh;
use pop_core::oauth::{self, App};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{ApiError, Shared};

// `__Host-`: the browser only takes it over HTTPS (or localhost) and from this exact host.
const SESSION: &str = "__Host-session";
const STATE: &str = "__Host-state";

/// How long a session lasts, unless its GitHub token expires sooner.
const LONGEST: Duration = Duration::from_secs(7 * 24 * 3600);
/// How long signing in may take; GitHub's code lasts as much.
const SIGN_IN: Duration = Duration::from_secs(600);

pub struct Auth {
    app: App,
    /// The only GitHub login that gets in.
    owner: String,
    key: Key,
}

impl Auth {
    /// None when none of its variables are set: running locally, with no sign-in. Having
    /// only some is an error, so a typo can't leave the server open.
    pub fn from_env() -> Result<Option<Self>, String> {
        let names = [
            "POP_OWNER",
            "POP_GITHUB_CLIENT_ID",
            "POP_GITHUB_CLIENT_SECRET",
        ];
        let [owner, id, secret] = names.map(|n| std::env::var(n).unwrap_or_default());
        if [&owner, &id, &secret].iter().all(|v| v.is_empty()) {
            return Ok(None);
        }
        Self::new(owner, id, secret)
            .map(Some)
            .map_err(|e| format!("{e}. Signing in needs {}", names.join(", ")))
    }

    fn new(owner: String, id: String, secret: String) -> Result<Self, String> {
        if owner.is_empty() {
            return Err("there is no owner".into());
        }
        if secret.len() < 32 {
            return Err("the OAuth app's secret is too short".into());
        }
        Ok(Self {
            key: Key::derive_from(secret.as_bytes()),
            app: App::new(id, secret)?,
            owner,
        })
    }

    fn jar(&self, headers: &HeaderMap) -> PrivateCookieJar {
        PrivateCookieJar::from_headers(headers, self.key.clone())
    }

    /// The owner's GitHub token, if the request comes from their session.
    fn token(&self, headers: &HeaderMap) -> Option<String> {
        let cookie = self.jar(headers).get(SESSION)?;
        let (expires, token) = cookie.value().split_once(' ')?;
        (now() < expires.parse().ok()?).then(|| token.to_string())
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(u64::MAX, |d| d.as_secs())
}

fn cookie(name: &'static str, value: String, lasts: Duration) -> Cookie<'static> {
    Cookie::build((name, value))
        .path("/")
        .secure(true)
        .http_only(true)
        // Lax, not Strict: coming back from GitHub has to send the state.
        .same_site(SameSite::Lax)
        .max_age(lasts.try_into().unwrap_or_default())
        .build()
}

/// Lets only the owner through, and runs the request with their GitHub token. Without
/// sign-in (locally) everything passes and `gh` uses its own login.
pub async fn owner_only(State(s): State<Shared>, req: Request, next: Next) -> Response {
    let Some(auth) = &s.auth else {
        return next.run(req).await;
    };
    match auth.token(req.headers()) {
        Some(token) => gh::with_token(Some(token), next.run(req)).await,
        None => ApiError(StatusCode::UNAUTHORIZED, "sign in first".into()).into_response(),
    }
}

/// Whether this server has a sign-in, and whether the visitor is signed in.
pub async fn session(State(s): State<Shared>, headers: HeaderMap) -> Json<Value> {
    let signed_in = s.auth.as_ref().map(|a| a.token(&headers).is_some());
    Json(json!({ "signIn": signed_in.is_some(), "signedIn": signed_in.unwrap_or(true) }))
}

/// This server's callback address as the browser sees it. GitHub only accepts the ones
/// registered in the app, so a made-up `Host` leads nowhere.
fn callback_url(headers: &HeaderMap) -> String {
    let host = headers
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default();
    let name = host.split(':').next().unwrap_or_default();
    let scheme = if matches!(name, "localhost" | "127.0.0.1") {
        "http"
    } else {
        "https"
    };
    format!("{scheme}://{host}/api/auth/callback")
}

/// Sends the browser to GitHub.
pub async fn sign_in(State(s): State<Shared>, headers: HeaderMap) -> Response {
    let Some(auth) = &s.auth else {
        return Redirect::to("/").into_response();
    };
    // A fresh key is random bytes from the system's secure generator.
    let state: String = Key::generate().signing()[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let url = auth.app.authorize_url(&state, &callback_url(&headers));
    let jar = auth.jar(&headers).add(cookie(STATE, state, SIGN_IN));
    (jar, Redirect::to(&url)).into_response()
}

#[derive(Deserialize)]
pub struct Callback {
    code: Option<String>,
    state: Option<String>,
}

/// GitHub sends the browser back here. Any problem ends on the sign-in page, which says why.
pub async fn callback(
    State(s): State<Shared>,
    headers: HeaderMap,
    Query(q): Query<Callback>,
) -> Response {
    let Some(auth) = &s.auth else {
        return Redirect::to("/").into_response();
    };
    let jar = auth.jar(&headers);
    let started = jar.get(STATE).map(|c| c.value().to_string());
    let jar = jar.remove(cookie(STATE, String::new(), Duration::ZERO));
    let failed = |why| Redirect::to(&format!("/sign-in?error={why}"));

    // Without the state from this browser, the code could be someone else's.
    let code = match (q.code, q.state) {
        (Some(code), Some(state)) if started.as_deref() == Some(state.as_str()) => code,
        _ => return (jar, failed("cancelled")).into_response(),
    };
    let access = match auth.app.exchange(&code, &callback_url(&headers)).await {
        Ok(access) => access,
        Err(e) => {
            eprintln!("sign-in: {e}");
            return (jar, failed("github")).into_response();
        }
    };
    let why = match oauth::login_of(&access.token).await {
        Ok(login) if login.eq_ignore_ascii_case(&auth.owner) => {
            let lasts = access
                .expires_in
                .map_or(LONGEST, |s| LONGEST.min(Duration::from_secs(s)));
            let value = format!("{} {}", now() + lasts.as_secs(), access.token);
            return (jar.add(cookie(SESSION, value, lasts)), Redirect::to("/")).into_response();
        }
        Ok(_) => "not-owner",
        Err(e) => {
            eprintln!("sign-in: {e}");
            "github"
        }
    };
    // This token won't be used, so it shouldn't work either.
    revoke(auth, &access.token).await;
    (jar, failed(why)).into_response()
}

/// Forgets the session, and makes its token useless in case the cookie was copied.
pub async fn sign_out(State(s): State<Shared>, headers: HeaderMap) -> Response {
    let Some(auth) = &s.auth else {
        return StatusCode::NO_CONTENT.into_response();
    };
    if let Some(token) = auth.token(&headers) {
        revoke(auth, &token).await;
    }
    let jar = auth
        .jar(&headers)
        .remove(cookie(SESSION, String::new(), Duration::ZERO));
    (jar, StatusCode::NO_CONTENT).into_response()
}

async fn revoke(auth: &Auth, token: &str) {
    if let Err(e) = auth.app.revoke(token).await {
        eprintln!("can't revoke a token: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn auth(secret: &str) -> Auth {
        Auth::new("me".into(), "id".into(), secret.into()).unwrap()
    }

    /// A request's headers after `auth` set `value` as its session.
    fn with_session(auth: &Auth, value: String) -> HeaderMap {
        let jar = auth
            .jar(&HeaderMap::new())
            .add(cookie(SESSION, value, LONGEST));
        let set = jar.into_response().headers()[header::SET_COOKIE].clone();
        let set = set.to_str().unwrap();
        for flag in ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"] {
            assert!(set.contains(flag), "{set}");
        }
        assert!(!set.contains("gho_"), "the token is readable: {set}");
        let pair = set.split(';').next().unwrap();
        HeaderMap::from_iter([(header::COOKIE, pair.parse().unwrap())])
    }

    #[test]
    fn sessions() {
        let ours = auth(&"a".repeat(40));
        let good = with_session(&ours, format!("{} gho_x", now() + 60));
        assert_eq!(ours.token(&good).as_deref(), Some("gho_x"));
        // Expired, made with another secret, not encrypted, or none at all.
        let old = with_session(&ours, format!("{} gho_x", now() - 1));
        assert_eq!(ours.token(&old), None);
        assert_eq!(auth(&"b".repeat(40)).token(&good), None);
        let plain = format!("{SESSION}={} gho_x", now() + 60).parse().unwrap();
        assert_eq!(
            ours.token(&HeaderMap::from_iter([(header::COOKIE, plain)])),
            None
        );
        assert_eq!(ours.token(&HeaderMap::new()), None);
    }

    #[test]
    fn needs_every_setting() {
        let secret = "a".repeat(40);
        assert!(Auth::new(String::new(), "id".into(), secret.clone()).is_err());
        assert!(Auth::new("me".into(), String::new(), secret).is_err());
        assert!(Auth::new("me".into(), "id".into(), "short".into()).is_err());
    }
}
