//! Who may do what on a server that anyone can reach. The owner signs in with GitHub, and
//! the session is a cookie with their GitHub token, encrypted: the server keeps nothing.
//! Visitors, if they're let in, only read, with a token that sees nothing private.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::Json;
use axum::RequestExt;
use axum::body::to_bytes;
use axum::extract::{MatchedPath, Query, RawPathParams, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Redirect, Response};
use axum_extra::extract::cookie::{Cookie, Key, PrivateCookieJar, SameSite};
use pop_core::gh;
use pop_core::oauth::{self, App};
use pop_core::store::Store;
use serde::Deserialize;
use serde_json::json;
use tokio::sync::OnceCell;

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
    /// None: nobody gets in without signing in.
    pub visitors: Option<Visitors>,
}

/// What's needed to let people look around without signing in.
pub struct Visitors {
    /// A token that only sees public repos.
    token: String,
    /// Reads the selection when it's in a private repo. Used for nothing else.
    pub store_token: Option<String>,
    /// Set once `token` turned out to be as weak as it has to be.
    checked: OnceCell<()>,
    /// How much one visitor may ask for, and all of them together.
    each: Mutex<Limiter>,
    all: Mutex<Limiter>,
}

/// The only scope a visitors' token may have. The status of issues comes from Project
/// boards, which nothing weaker can read.
const VISITOR_SCOPE: &str = "read:project";

impl Visitors {
    fn new(token: String, store_token: String, store: &Store) -> Result<Self, String> {
        let store_token = Some(store_token).filter(|t| !t.is_empty());
        if matches!(store, Store::Repo(_)) && store_token.is_none() {
            return Err("visitors need POP_STORE_TOKEN to read POP_STORE_REPO".into());
        }
        Ok(Self {
            token,
            store_token,
            checked: OnceCell::new(),
            each: Mutex::new(Limiter::new(EACH)),
            all: Mutex::new(Limiter::new(ALL)),
        })
    }

    /// Refuses a token that could see something private, as it would be the wrong one.
    async fn check(&self) -> Result<(), String> {
        let check = async {
            let scopes = gh::with_token(Some(self.token.clone()), gh::granted_scopes());
            match scopes.await.map_err(|e| e.to_string())? {
                Some(scopes) if scopes.iter().all(|s| s == VISITOR_SCOPE) => Ok(()),
                Some(scopes) => Err(format!(
                    "POP_PUBLIC_TOKEN may only have the {VISITOR_SCOPE} scope, not {}",
                    scopes.join(", ")
                )),
                None => Err("POP_PUBLIC_TOKEN has to be a classic token".into()),
            }
        };
        self.checked.get_or_try_init(|| check).await.map(drop)
    }
}

/// How many requests can be made at once, and how many come back each second after that.
type Limit = (f64, f64);

/// For one visitor: enough for a page with many images, then 1200 an hour.
const EACH: Limit = (200.0, 1.0 / 3.0);
/// For all of them: 1800 an hour. GitHub allows the owner 5000, counting what they do
/// themselves here and elsewhere, so many visitors can't use those up.
const ALL: Limit = (1000.0, 0.5);

/// How many requests each visitor has left, and when that was counted.
// ponytail: per server instance; the host's own firewall if someone really attacks it.
struct Limiter {
    limit: Limit,
    left: HashMap<String, (f64, Instant)>,
}

impl Limiter {
    fn new(limit: Limit) -> Self {
        Self {
            limit,
            left: HashMap::new(),
        }
    }

    /// Whether `who` may make one more request.
    fn allow(&mut self, who: &str, now: Instant) -> bool {
        let (burst, per_second) = self.limit;
        let refilled = |(left, at): (f64, Instant)| {
            let since = now.saturating_duration_since(at).as_secs_f64();
            (left + since * per_second).min(burst)
        };
        // Whoever has everything back is as good as new.
        if self.left.len() > 10_000 {
            self.left.retain(|_, entry| refilled(*entry) < burst);
        }
        let left = self.left.get(who).map_or(burst, |entry| refilled(*entry));
        let allowed = left >= 1.0;
        let left = if allowed { left - 1.0 } else { left };
        self.left.insert(who.to_string(), (left, now));
        allowed
    }
}

impl Auth {
    /// None when none of its variables are set: running locally, with no sign-in. Having
    /// only some is an error, so a typo can't leave the server open.
    pub fn from_env(store: &Store) -> Result<Option<Self>, String> {
        let names = [
            "POP_OWNER",
            "POP_GITHUB_CLIENT_ID",
            "POP_GITHUB_CLIENT_SECRET",
        ];
        let [owner, id, secret] = names.map(|n| std::env::var(n).unwrap_or_default());
        let public = std::env::var("POP_PUBLIC_TOKEN").unwrap_or_default();
        if [&owner, &id, &secret, &public].iter().all(|v| v.is_empty()) {
            // Vercel sets this one. Anyone can reach the server there.
            if std::env::var_os("VERCEL").is_some() {
                return Err(format!("online it needs {}", names.join(", ")));
            }
            return Ok(None);
        }
        let mut auth = Self::new(owner, id, secret)
            .map_err(|e| format!("{e}. Signing in needs {}", names.join(", ")))?;
        if !public.is_empty() {
            let store_token = std::env::var("POP_STORE_TOKEN").unwrap_or_default();
            auth.visitors = Some(Visitors::new(public, store_token, store)?);
        }
        Ok(Some(auth))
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
            visitors: None,
        })
    }

    /// Set while handling a visitor's request, which runs with their token.
    pub fn visiting(&self) -> Option<&Visitors> {
        let visitors = self.visitors.as_ref()?;
        (gh::current_token().as_ref() == Some(&visitors.token)).then_some(visitors)
    }

    pub fn owner(&self) -> &str {
        &self.owner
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
        Some(token) => not_stored(gh::with_token(Some(token), next.run(req)).await),
        None => ApiError(StatusCode::UNAUTHORIZED, "sign in first".into()).into_response(),
    }
}

/// Like [`owner_only`], but also lets visitors in, to read: with their own token, not too
/// fast, and only what's about a project that is selected and public.
pub async fn visitors_too(State(s): State<Shared>, req: Request, next: Next) -> Response {
    let visitors = match &s.auth {
        Some(auth) if auth.token(req.headers()).is_none() && req.method().is_safe() => {
            auth.visitors.as_ref()
        }
        _ => None,
    };
    let Some(visitors) = visitors else {
        return owner_only(State(s), req, next).await;
    };
    let now = Instant::now();
    let allowed = |limiter: &Mutex<Limiter>, who| limiter.lock().unwrap().allow(who, now);
    // In this order, so someone who is already refused doesn't use up what others have.
    if !(allowed(&visitors.each, address(req.headers())) && allowed(&visitors.all, "")) {
        let slow = ApiError(
            StatusCode::TOO_MANY_REQUESTS,
            "too many requests; wait a minute".into(),
        );
        return ([(header::RETRY_AFTER, "60")], slow).into_response();
    }
    if let Err(e) = visitors.check().await {
        eprintln!("visitors: {e}");
        return broken();
    }
    let response = gh::with_token(Some(visitors.token.clone()), async {
        match names_visible_project(&s, req).await {
            Ok(req) => next.run(req).await,
            Err(e) => e.into_response(),
        }
    })
    .await;
    if !response.status().is_server_error() {
        return not_stored(response);
    }
    // The message can name private things, such as the repo with the selection.
    let body = to_bytes(response.into_body(), 10_000).await;
    eprintln!(
        "visitors: {}",
        String::from_utf8_lossy(&body.unwrap_or_default())
    );
    broken()
}

fn broken() -> Response {
    let message = "the dashboard can't be read right now";
    ApiError(StatusCode::BAD_GATEWAY, message.into()).into_response()
}

/// Gives the request back if its path names no repo, or one that visitors can see.
async fn names_visible_project(s: &Shared, mut req: Request) -> Result<Request, ApiError> {
    let pattern = req.extensions().get::<MatchedPath>();
    if pattern.is_some_and(|p| !p.as_str().contains("{repo}")) {
        return Ok(req);
    }
    let missing = || ApiError(StatusCode::NOT_FOUND, "no such project here".into());
    let params = req.extract_parts::<RawPathParams>().await;
    let params = params.map_err(|_| missing())?;
    let get = |name| params.iter().find(|(n, _)| *n == name).map(|(_, v)| v);
    let (Some(owner), Some(repo)) = (get("owner"), get("repo")) else {
        return Err(missing());
    };
    let repo = format!("{owner}/{repo}");
    let visible = crate::selected(s).await?;
    if visible.iter().any(|p| p.repo.eq_ignore_ascii_case(&repo)) {
        Ok(req)
    } else {
        Err(missing())
    }
}

/// Who a request comes from. Vercel sets this header itself, so visitors can't make it up;
/// without it they all share one limit.
fn address(headers: &HeaderMap) -> &str {
    headers
        .get("x-real-ip")
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default()
}

/// Keeps caches between the server and the browser from holding on to an answer, which
/// depends on who asked.
fn not_stored(mut response: Response) -> Response {
    let headers = response.headers_mut();
    if !headers.contains_key(header::CACHE_CONTROL) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    response
}

/// Whether this server has a sign-in, whether the browser is signed in, and whether it can
/// look around without.
pub async fn session(State(s): State<Shared>, headers: HeaderMap) -> Response {
    let (sign_in, signed_in, visitors) = match &s.auth {
        None => (false, true, false),
        Some(a) => (true, a.token(&headers).is_some(), a.visitors.is_some()),
    };
    let session = json!({ "signIn": sign_in, "signedIn": signed_in, "visitors": visitors });
    not_stored(Json(session).into_response())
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
    use axum::body::Body;
    use tower::ServiceExt;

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

    #[test]
    fn visitors_are_slowed_down() {
        let mut limiter = Limiter::new(EACH);
        let t0 = Instant::now();
        assert!((0..200).all(|_| limiter.allow("a", t0)));
        assert!(!limiter.allow("a", t0));
        assert!(limiter.allow("b", t0));
        // One more after three seconds, and never more than the burst.
        let later = t0 + Duration::from_secs(4);
        assert!(limiter.allow("a", later) && !limiter.allow("a", later));
        let tomorrow = t0 + Duration::from_secs(86_400);
        assert!((0..200).all(|_| limiter.allow("a", tomorrow)));
        assert!(!limiter.allow("a", tomorrow));
    }

    #[test]
    fn visitors_need_a_token_for_a_private_selection() {
        let repo = Store::Repo("me/data".into());
        assert!(Visitors::new("t".into(), String::new(), &repo).is_err());
        assert!(Visitors::new("t".into(), "s".into(), &repo).is_ok());
        let file = Store::File("projects.toml".into());
        assert!(Visitors::new("t".into(), String::new(), &file).is_ok());
    }

    /// Every method on every route, without a sign-in. The routes are read from the source, so
    /// a new one is tested too.
    #[tokio::test]
    async fn nothing_but_reading_without_a_sign_in() {
        let mut auth = auth(&"a".repeat(40));
        // Never reached: an answer that needs GitHub would fail the test.
        let store = Store::File("/no/such/folder/projects.toml".into());
        auth.visitors = Some(Visitors::new("t".into(), String::new(), &store).unwrap());
        let app = crate::api(Shared::new(crate::AppState {
            store,
            auth: Some(auth),
        }));

        let source = include_str!("main.rs");
        let between = |from, to| {
            let start = source.find(from).unwrap();
            &source[start..start + source[start..].find(to).unwrap()]
        };
        let routes = |part: &'static str| part.split('"').filter(|s| s.starts_with("/api/"));
        let visitor = between("let visitor = Router", "let owner = Router");
        let owner = between("let owner = Router", "let open = Router");
        // Changing what visitors can read means changing this number, on purpose.
        assert_eq!(routes(visitor).count(), 16);
        assert!(routes(owner).count() > 15);

        for route in routes(visitor).chain(routes(owner)) {
            let path = route.replace("{*path}", "1").replace(['{', '}'], "");
            let path = path.replace("number", "1").replace("id", "1");
            for method in ["GET", "POST", "PUT", "PATCH", "DELETE"] {
                if method == "GET" && routes(visitor).any(|r| r == route) {
                    continue;
                }
                let request = Request::builder().method(method).uri(&path);
                let request = request.body(Body::empty()).unwrap();
                let status = app.clone().oneshot(request).await.unwrap().status();
                // 405 when the route has no such method at all.
                assert!(
                    matches!(status.as_u16(), 401 | 405),
                    "{method} {path}: {status}"
                );
            }
        }
    }
}
