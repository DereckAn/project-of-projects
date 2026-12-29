//! The only place that talks to GitHub: shells out to the user's `gh` login.

use std::cell::Cell;
use std::collections::HashMap;
use std::fmt;
use std::future::Future;
use std::io::ErrorKind;
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::activity::raw::Nodes;
use crate::{init, meta, releases};

#[derive(Debug)]
pub enum GhError {
    /// `gh` is not on PATH.
    NotInstalled,
    /// `gh` is installed but has no login (or the token is invalid).
    NotLoggedIn,
    /// The login can't list packages: its token lacks `read:packages`.
    MissingPackagesScope,
    /// GitHub answered with GraphQL errors.
    GraphQl(Vec<String>),
    /// A REST call got 404 / 422: the repo, commit or file doesn't exist.
    NotFound(String),
    /// Anything else: `gh` failed, or its output was not what we expected.
    Other(String),
}

impl fmt::Display for GhError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotInstalled => {
                write!(
                    f,
                    "`gh` was not found. Install it from https://cli.github.com"
                )
            }
            Self::NotLoggedIn => write!(
                f,
                "`gh` is not logged in. Run `gh auth login` (in the container: set GH_TOKEN=$(gh auth token))"
            ),
            Self::MissingPackagesScope => write!(
                f,
                "The `gh` login can't read GitHub Packages. Run `gh auth refresh -s read:packages`"
            ),
            Self::GraphQl(msgs) => write!(f, "GitHub GraphQL error: {}", msgs.join("; ")),
            Self::NotFound(msg) => write!(f, "not found on GitHub: {msg}"),
            Self::Other(msg) => write!(f, "gh failed: {msg}"),
        }
    }
}

impl std::error::Error for GhError {}

static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(|| {
    let secs = std::env::var("POP_CACHE_TTL")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(60);
    Mutex::new(Cache::new(Duration::from_secs(secs)))
});

tokio::task_local! {
    /// The oldest fetch time of the GitHub data used while handling one request.
    static SYNCED: Cell<Option<SystemTime>>;
}

tokio::task_local! {
    /// The GitHub token of whoever made the request being handled.
    static TOKEN: Option<String>;
}

/// Runs `f` with `gh` and `git` using this token; with None, they use the `gh` login.
pub async fn with_token<F: Future>(token: Option<String>, f: F) -> F::Output {
    TOKEN.scope(token, f).await
}

/// The token of the request being handled, to pass on to a task that outlives it.
pub fn current_token() -> Option<String> {
    TOKEN.try_with(Clone::clone).ok().flatten()
}

/// Hands the request's token to `gh`, also when `git` calls it. Other programs don't get it,
/// and none gets the server's own secrets: `bun` runs packages that others wrote.
pub(crate) fn add_token(command: &mut Command, program: &str) {
    for secret in [
        "POP_GITHUB_CLIENT_SECRET",
        "POP_PUBLIC_TOKEN",
        "POP_STORE_TOKEN",
        "MODRINTH_TOKEN",
        "PORTFOLIO_API_KEY",
    ] {
        command.env_remove(secret);
    }
    if !matches!(program, "gh" | "git") {
        command.env_remove("GH_TOKEN").env_remove("GITHUB_TOKEN");
    } else if let Some(token) = current_token() {
        command.env("GH_TOKEN", token);
    }
}

/// Runs `f` and also returns when the oldest GitHub data it used was fetched
/// (None if it used none). The server puts this in a response header.
pub async fn track_sync<F: Future>(f: F) -> (F::Output, Option<SystemTime>) {
    SYNCED
        .scope(Cell::new(None), async {
            let out = f.await;
            (out, SYNCED.with(Cell::get))
        })
        .await
}

fn note_sync(fetched: SystemTime) {
    // Outside track_sync (tests, the example) there's nothing to record.
    let _ = SYNCED.try_with(|c| c.set(Some(c.get().map_or(fetched, |old| old.min(fetched)))));
}

/// Whose data it is (the token it was read with) and what was asked. Different tokens see
/// different things, so one never gets what was read with another.
type Key = (Option<String>, String);

/// GraphQL `data` keyed by token and query + variables, each entry valid for `ttl`.
struct Cache {
    ttl: Duration,
    /// key → (stored at, fetched at wall-clock time, data)
    entries: HashMap<Key, (Instant, SystemTime, Value)>,
}

impl Cache {
    fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            entries: HashMap::new(),
        }
    }

    fn get(&self, key: &Key, now: Instant) -> Option<(Value, SystemTime)> {
        let (stored, fetched, data) = self.entries.get(key)?;
        (now.duration_since(*stored) < self.ttl).then(|| (data.clone(), *fetched))
    }

    fn put(&mut self, key: Key, data: Value, now: Instant) {
        // Drop expired entries so the map only holds what's still usable.
        let ttl = self.ttl;
        self.entries
            .retain(|_, (stored, _, _)| now.duration_since(*stored) < ttl);
        self.entries.insert(key, (now, SystemTime::now(), data));
    }

    fn clear(&mut self, token: &Option<String>) {
        self.entries.retain(|(whose, _), _| whose != token);
    }
}

/// Like [`graphql_fresh`], but answers from an in-memory cache for `POP_CACHE_TTL`
/// seconds (default 60). Only successful responses are cached.
pub async fn graphql<T: DeserializeOwned>(query: &str, vars: Value) -> Result<T, GhError> {
    let key = format!("{query}\n{vars}");
    let data = cached(key, graphql_fresh(query, vars)).await?;
    serde_json::from_value(data).map_err(|e| GhError::Other(format!("unexpected data: {e}")))
}

/// The cached value for `key`, or else the result of `fetch`, which is then cached.
pub(crate) async fn cached(
    key: String,
    fetch: impl Future<Output = Result<Value, GhError>>,
) -> Result<Value, GhError> {
    let key = (current_token(), key);
    // Its own statement, so the lock is released before `fetch` runs.
    let hit = CACHE.lock().unwrap().get(&key, Instant::now());
    if let Some((data, fetched)) = hit {
        note_sync(fetched);
        return Ok(data);
    }
    let data = fetch.await?;
    CACHE.lock().unwrap().put(key, data.clone(), Instant::now());
    note_sync(SystemTime::now());
    Ok(data)
}

/// Reads the same `fields` of every repo (`owner/name`) in one cached GraphQL query, in
/// the order given. `params` and `vars` declare and fill any variables `fields` uses.
pub(crate) async fn per_repo<T: DeserializeOwned>(
    repos: &[String],
    params: &str,
    fields: &str,
    vars: Map<String, Value>,
) -> Result<Vec<T>, GhError> {
    if repos.is_empty() {
        return Ok(Vec::new());
    }
    let (query, vars) = per_repo_query(repos, params, fields, vars)?;
    let mut data: Map<String, Value> = graphql(&query, Value::Object(vars)).await?;
    (0..repos.len())
        .map(|i| {
            let value = data.remove(&format!("r{i}")).unwrap_or_default();
            serde_json::from_value(value)
                .map_err(|e| GhError::Other(format!("unexpected data: {e}")))
        })
        .collect()
}

/// `query($o0: String!, $n0: String!, ...) { r0: repository(owner: $o0, name: $n0) {...} ... }`
/// with the names passed as variables, never spliced into the query text.
fn per_repo_query(
    repos: &[String],
    params: &str,
    fields: &str,
    mut vars: Map<String, Value>,
) -> Result<(String, Map<String, Value>), GhError> {
    let mut all_params = Vec::new();
    let mut aliases = Vec::new();
    for (i, repo) in repos.iter().enumerate() {
        let (owner, name) = repo
            .split_once('/')
            .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
        all_params.push(format!("$o{i}: String!, $n{i}: String!"));
        aliases.push(format!(
            "r{i}: repository(owner: $o{i}, name: $n{i}) {{ {fields} }}"
        ));
        vars.insert(format!("o{i}"), owner.into());
        vars.insert(format!("n{i}"), name.into());
    }
    if !params.is_empty() {
        all_params.push(params.to_string());
    }
    let query = format!(
        "query({}) {{ {} }}",
        all_params.join(", "),
        aliases.join(" ")
    );
    Ok((query, vars))
}

/// Drops every response cached for the current token, so its next calls go to GitHub (the
/// Refresh button).
pub fn clear_cache() {
    CACHE.lock().unwrap().clear(&current_token());
}

/// Runs `gh api graphql` with `query` and `vars`, returning the `data` field as `T`.
pub async fn graphql_fresh<T: DeserializeOwned>(query: &str, vars: Value) -> Result<T, GhError> {
    // The whole request goes in on stdin, so variables keep their JSON types
    // and nothing needs shell quoting.
    let body = json!({ "query": query, "variables": vars }).to_string();
    let out = run(&["api", "graphql", "--input", "-"], body.as_bytes()).await?;
    parse_response(
        out.status.success(),
        &out.stdout,
        &String::from_utf8_lossy(&out.stderr),
    )
}

/// Runs `gh api <path>` (REST, GET) and parses the JSON body as `T`, through the same
/// cache as [`graphql`].
pub async fn rest<T: DeserializeOwned>(path: &str) -> Result<T, GhError> {
    let body = cached(format!("rest {path}"), async {
        let out = run(&["api", path], b"").await?;
        parse_rest(
            out.status.success(),
            &out.stdout,
            &String::from_utf8_lossy(&out.stderr),
        )
    })
    .await?;
    serde_json::from_value(body).map_err(|e| GhError::Other(format!("unexpected data: {e}")))
}

/// Like [`rest`], for a response that is text in the `accept` media type.
pub async fn rest_text(path: &str, accept: &str) -> Result<String, GhError> {
    let body = cached(format!("rest {accept} {path}"), async {
        let out = run(&["api", path, "-H", &format!("Accept: {accept}")], b"").await?;
        if !out.status.success() {
            return Err(rest_error(&String::from_utf8_lossy(&out.stderr)));
        }
        Ok(Value::from(String::from_utf8_lossy(&out.stdout)))
    })
    .await?;
    serde_json::from_value(body).map_err(|e| GhError::Other(format!("unexpected data: {e}")))
}

/// Runs a REST call that changes something on GitHub, with an optional JSON `body`, then
/// drops the cache because what it holds may be out of date. Returns the response body.
pub(crate) async fn send(
    method: &str,
    path: &str,
    body: Option<Value>,
) -> Result<Vec<u8>, GhError> {
    let mut args = vec!["api", "--method", method, path];
    if body.is_some() {
        args.extend(["--input", "-"]);
    }
    let stdin = body.map(|b| b.to_string()).unwrap_or_default();
    let out = run(&args, stdin.as_bytes()).await?;
    clear_cache();
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(rest_error(&String::from_utf8_lossy(&out.stderr)))
    }
}

/// [`send`], for calls whose response doesn't matter.
pub(crate) async fn write(method: &str, path: &str, body: Option<Value>) -> Result<(), GhError> {
    send(method, path, body).await.map(drop)
}

/// Turns a REST call's output into `T` or a `GhError`.
fn parse_rest<T: DeserializeOwned>(
    success: bool,
    stdout: &[u8],
    stderr: &str,
) -> Result<T, GhError> {
    if !success {
        return Err(rest_error(stderr));
    }
    // "204 No Content", e.g. the contributors of an empty repo.
    let stdout = if stdout.is_empty() { b"null" } else { stdout };
    serde_json::from_slice(stdout).map_err(|e| GhError::Other(format!("unexpected response: {e}")))
}

/// The error for a failed REST call, from what `gh` printed.
pub(crate) fn rest_error(stderr: &str) -> GhError {
    let lower = stderr.to_lowercase();
    if lower.contains("gh auth login") || lower.contains("bad credentials") {
        return GhError::NotLoggedIn;
    }
    if lower.contains("read:packages scope") {
        return GhError::MissingPackagesScope;
    }
    // GitHub answers 404 for unknown repos and files, 422 for unknown commit SHAs.
    let msg = stderr.trim().trim_start_matches("gh: ").to_string();
    // `gh api` prints "(HTTP 404)"; other gh commands print "HTTP 404: Not Found".
    let not_found = ["(HTTP 404)", "(HTTP 422)", "HTTP 404:", "HTTP 422:"];
    if not_found.iter().any(|m| stderr.contains(m)) {
        return GhError::NotFound(msg);
    }
    GhError::Other(msg)
}

/// The bytes of `path` on the default branch of `repo` (`owner/name`). Works for private
/// repos because it goes through the user's `gh` login. Not cached here: the server sets
/// HTTP cache headers instead.
pub async fn raw_file(repo: &str, path: &str) -> Result<Vec<u8>, GhError> {
    let out = run(
        &[
            "api",
            &format!("repos/{repo}/contents/{}", encode_path(path)),
            "-H",
            "Accept: application/vnd.github.raw",
        ],
        b"",
    )
    .await?;
    if !out.status.success() {
        return Err(rest_error(&String::from_utf8_lossy(&out.stderr)));
    }
    Ok(out.stdout)
}

/// `name` if it is exactly `owner/name`. Strict, because it ends up in API paths and in
/// `gh --repo`, which also takes `host/owner/name`.
pub fn parse_repo(name: &str) -> Result<&str, String> {
    let part = |s: &str| {
        !s.is_empty()
            && !s.starts_with(['-', '.'])
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
    };
    match name.split_once('/') {
        // A repo may start with a dot (`.github`), but not be `.` or `..`.
        Some((owner, repo)) if part(owner) && part(repo.strip_prefix('.').unwrap_or(repo)) => {
            Ok(name)
        }
        _ => Err(format!("`{name}` is not owner/name")),
    }
}

/// Percent-encodes everything but `/` and unreserved characters, so a file name with a
/// space, `?` or `#` stays part of the path.
pub(crate) fn encode_path(path: &str) -> String {
    let mut out = String::new();
    for b in path.bytes() {
        match b {
            b'/' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ if b.is_ascii_alphanumeric() => out.push(b as char),
            _ => out += &format!("%{b:02X}"),
        }
    }
    out
}

/// Spawns `gh` with `args`, writes `stdin` to it and waits for it to finish.
pub(crate) async fn run(args: &[&str], stdin: &[u8]) -> Result<std::process::Output, GhError> {
    run_program("gh", args, stdin)
        .await
        .map_err(|e| match e.kind() {
            ErrorKind::NotFound => GhError::NotInstalled,
            _ => GhError::Other(e.to_string()),
        })
}

/// [`run`] for any program. A missing program is `ErrorKind::NotFound`.
pub(crate) async fn run_program(
    program: &str,
    args: &[&str],
    stdin: &[u8],
) -> std::io::Result<std::process::Output> {
    let mut command = Command::new(program);
    add_token(&mut command, program);
    let mut child = command
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut pipe = child.stdin.take().expect("stdin is piped");
    pipe.write_all(stdin).await?;
    drop(pipe);
    child.wait_with_output().await
}

/// Turns `gh`'s output into `T` or a `GhError`. Split out so it can be tested without `gh`.
fn parse_response<T: DeserializeOwned>(
    success: bool,
    stdout: &[u8],
    stderr: &str,
) -> Result<T, GhError> {
    let lower = stderr.to_lowercase();
    if !success && (lower.contains("gh auth login") || lower.contains("bad credentials")) {
        return Err(GhError::NotLoggedIn);
    }

    #[derive(Deserialize)]
    struct Response {
        data: Option<Value>,
        #[serde(default)]
        errors: Vec<Message>,
    }
    #[derive(Deserialize)]
    struct Message {
        message: String,
    }

    let resp: Response = match serde_json::from_slice(stdout) {
        Ok(r) => r,
        Err(_) if !success => return Err(GhError::Other(stderr.trim().to_string())),
        Err(e) => return Err(GhError::Other(format!("unexpected response: {e}"))),
    };
    if !resp.errors.is_empty() {
        return Err(GhError::GraphQl(
            resp.errors.into_iter().map(|m| m.message).collect(),
        ));
    }
    let Some(data) = resp.data else {
        let msg = if success {
            "response has no data"
        } else {
            stderr.trim()
        };
        return Err(GhError::Other(msg.to_string()));
    };
    serde_json::from_value(data).map_err(|e| GhError::Other(format!("unexpected data: {e}")))
}

const REPOS: &str = r#"
query($cursor: String, $initBranch: String!) {
  viewer {
    repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, orderBy: {field: NAME, direction: ASC}) {
      nodes {
        nameWithOwner
        description
        updatedAt
        isPrivate
        metadata: object(expression: "HEAD:.project-metadata.mdx") { ... on Blob { text } }
        openIssues: issues(states: OPEN) { totalCount }
        closedIssues: issues(states: CLOSED) { totalCount }
        latestRelease { tagName publishedAt url releaseAssets(first: 100) { nodes { downloadCount } } }
        defaultBranchRef { target { ... on Commit { statusCheckRollup { state } } } }
        initPrs: pullRequests(headRefName: $initBranch, states: OPEN, first: 5) { nodes { url isCrossRepository } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}"#;

/// A repo the user owns, as the catalog shows it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    /// `owner/name`.
    pub name_with_owner: String,
    pub description: Option<String>,
    /// ISO 8601, as GitHub returns it.
    pub updated_at: String,
    pub is_private: bool,
    /// Has a `.project-metadata.mdx` on the default branch that passes [`meta::parse`].
    pub initialized: bool,
    /// The open pull request that initializes it, from [`init::open_pr`].
    pub init_pr: Option<String>,
    /// `images.cover` from the metadata, e.g. `/proj-images/cover.webp`.
    pub cover: Option<String>,
    /// `status` from the metadata (active, archived, in-progress).
    pub status: Option<meta::Status>,
    pub open_issues: u32,
    pub closed_issues: u32,
    /// Checks on the default branch's last commit: SUCCESS, FAILURE, PENDING, ERROR,
    /// EXPECTED, or None when the repo has no CI.
    pub ci: Option<String>,
    /// The release GitHub marks as latest: never a draft or prerelease.
    pub latest_release: Option<LatestRelease>,
    /// Types of the packages linked to the repo, e.g. `container`. None when packages
    /// can't be read (usually the `read:packages` scope is missing).
    pub package_types: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestRelease {
    pub tag_name: String,
    pub published_at: Option<String>,
    pub url: String,
    /// Downloads of all its files together.
    pub download_count: u64,
}

/// Every repo the logged-in user owns, following all pages, with its metadata checked.
pub async fn repos() -> Result<Vec<Repo>, GhError> {
    #[derive(Deserialize)]
    struct Data {
        viewer: Viewer,
    }
    #[derive(Deserialize)]
    struct Viewer {
        repositories: Page,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Page {
        nodes: Vec<Node>,
        page_info: PageInfo,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Node {
        name_with_owner: String,
        description: Option<String>,
        updated_at: String,
        is_private: bool,
        metadata: Option<Blob>,
        open_issues: Count,
        closed_issues: Count,
        latest_release: Option<RawRelease>,
        default_branch_ref: Option<BranchRef>,
        init_prs: Nodes<InitPr>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct InitPr {
        url: String,
        /// Comes from a fork, so anyone could have opened it.
        is_cross_repository: bool,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct RawRelease {
        tag_name: String,
        published_at: Option<String>,
        url: String,
        release_assets: Nodes<Downloads>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Downloads {
        download_count: u64,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Count {
        total_count: u32,
    }
    #[derive(Deserialize)]
    struct BranchRef {
        target: Option<Target>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Target {
        status_check_rollup: Option<Rollup>,
    }
    #[derive(Deserialize)]
    struct Rollup {
        state: String,
    }
    #[derive(Deserialize)]
    struct Blob {
        /// Null for binary files.
        text: Option<String>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PageInfo {
        has_next_page: bool,
        end_cursor: Option<String>,
    }

    let mut repos = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let data: Data = graphql(
            REPOS,
            json!({ "cursor": cursor, "initBranch": init::BRANCH }),
        )
        .await?;
        let page = data.viewer.repositories;
        repos.extend(page.nodes.into_iter().map(|n| {
            let meta = meta::parse(n.metadata.and_then(|b| b.text).as_deref()).ok();
            Repo {
                name_with_owner: n.name_with_owner,
                description: n.description,
                updated_at: n.updated_at,
                is_private: n.is_private,
                initialized: meta.is_some(),
                init_pr: n
                    .init_prs
                    .nodes
                    .into_iter()
                    .find(|p| !p.is_cross_repository)
                    .map(|p| p.url),
                status: meta.as_ref().map(|m| m.status),
                cover: meta.and_then(|m| m.images.cover),
                open_issues: n.open_issues.total_count,
                closed_issues: n.closed_issues.total_count,
                ci: n
                    .default_branch_ref
                    .and_then(|b| b.target)
                    .and_then(|t| t.status_check_rollup)
                    .map(|r| r.state),
                latest_release: n.latest_release.map(|r| LatestRelease {
                    tag_name: r.tag_name,
                    published_at: r.published_at,
                    url: r.url,
                    download_count: r
                        .release_assets
                        .nodes
                        .iter()
                        .map(|a| a.download_count)
                        .sum(),
                }),
                package_types: None,
            }
        }));
        if !page.page_info.has_next_page {
            break;
        }
        cursor = page.page_info.end_cursor;
    }

    // Every repo here has the same owner: the login.
    let owner = repos
        .first()
        .and_then(|r| r.name_with_owner.split_once('/'));
    if let Some((owner, _)) = owner
        && let Ok(packages) = releases::packages(owner).await
    {
        for repo in &mut repos {
            let mut types: Vec<String> = packages
                .iter()
                .filter(|p| p.is_from(&repo.name_with_owner))
                .map(|p| p.package_type.clone())
                .collect();
            types.dedup(); // packages come grouped by type
            repo.package_types = Some(types);
        }
    }
    Ok(repos)
}

/// The logged-in GitHub user, for the sidebar.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Viewer {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: String,
}

pub async fn viewer() -> Result<Viewer, GhError> {
    #[derive(Deserialize)]
    struct Data {
        viewer: Viewer,
    }
    let data: Data = graphql("query { viewer { login name avatarUrl } }", json!({})).await?;
    Ok(data.viewer)
}

/// What the dashboard needs from the login: the scope, what for, and the broader scopes
/// that include it.
const SCOPES: [(&str, &str, &[&str]); 5] = [
    ("repo", "read and change your repos", &[]),
    (
        "read:org",
        "read your organizations",
        &["write:org", "admin:org"],
    ),
    ("project", "read and move issues on Project boards", &[]),
    ("read:packages", "see packages", &["write:packages"]),
    ("workflow", "initialize repos, when gh uses HTTPS", &[]),
];

/// The scopes to ask for when signing in.
pub fn scopes() -> Vec<&'static str> {
    SCOPES.iter().map(|(scope, _, _)| *scope).collect()
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MissingScope {
    pub scope: &'static str,
    pub why: &'static str,
}

/// The [`SCOPES`] the login lacks. None when its token doesn't say what it may do, as with
/// fine-grained tokens.
pub async fn missing_scopes() -> Result<Option<Vec<MissingScope>>, GhError> {
    Ok(granted_scopes()
        .await?
        .map(|granted| missing_from(&granted)))
}

/// The scopes of the token in use. None when it doesn't list them.
pub async fn granted_scopes() -> Result<Option<Vec<String>>, GhError> {
    let headers = cached("scopes".into(), async {
        // `gh auth status` can list scopes too, but as JSON only in newer versions.
        let out = run(&["api", "--include", "user"], b"").await?;
        if !out.status.success() {
            return Err(rest_error(&String::from_utf8_lossy(&out.stderr)));
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let headers: Vec<&str> = text.lines().take_while(|l| !l.is_empty()).collect();
        Ok(Value::from(headers.join("\n")))
    })
    .await?;
    Ok(scopes_in(headers.as_str().unwrap_or_default()))
}

fn scopes_in(headers: &str) -> Option<Vec<String>> {
    headers
        .lines()
        .filter_map(|l| l.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("x-oauth-scopes"))
        .map(|(_, scopes)| {
            let scopes = scopes.split(',').map(str::trim);
            scopes.filter(|s| !s.is_empty()).map(String::from).collect()
        })
}

fn missing_from(granted: &[String]) -> Vec<MissingScope> {
    let has = |scope: &str| granted.iter().any(|g| g == scope);
    SCOPES
        .iter()
        .filter(|(scope, _, broader)| !has(scope) && !broader.iter().any(|b| has(b)))
        .map(|&(scope, why, _)| MissingScope { scope, why })
        .collect()
}

/// The public repos `owner` has, as `owner/name`, following all pages.
pub async fn public_repos(owner: &str) -> Result<Vec<String>, GhError> {
    #[derive(Deserialize)]
    struct Data {
        user: User,
    }
    #[derive(Deserialize)]
    struct User {
        repositories: Page,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Page {
        nodes: Vec<Node>,
        page_info: PageInfo,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Node {
        name_with_owner: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PageInfo {
        has_next_page: bool,
        end_cursor: Option<String>,
    }

    let mut repos = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let vars = json!({ "owner": owner, "cursor": cursor });
        let page = graphql::<Data>(PUBLIC_REPOS, vars).await?.user.repositories;
        repos.extend(page.nodes.into_iter().map(|n| n.name_with_owner));
        if !page.page_info.has_next_page {
            return Ok(repos);
        }
        cursor = page.page_info.end_cursor;
    }
}

const PUBLIC_REPOS: &str = r#"
query($owner: String!, $cursor: String) {
  user(login: $owner) {
    repositories(first: 100, after: $cursor, privacy: PUBLIC, ownerAffiliations: OWNER) {
      nodes { nameWithOwner }
      pageInfo { hasNextPage endCursor }
    }
  }
}"#;

const REPO_METADATA: &str = r#"
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    metadata: object(expression: "HEAD:.project-metadata.mdx") { ... on Blob { text } }
  }
}"#;

/// Fetches and parses one repo's `.project-metadata.mdx`. The outer error is GitHub
/// failing (or the repo not existing); the inner one is the file missing or invalid.
pub async fn metadata(repo: &str) -> Result<Result<meta::Metadata, meta::MetaError>, GhError> {
    #[derive(Deserialize)]
    struct Data {
        repository: Repository,
    }
    #[derive(Deserialize)]
    struct Repository {
        metadata: Option<Blob>,
    }
    #[derive(Deserialize)]
    struct Blob {
        text: Option<String>,
    }

    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    // Fresh on purpose: Select must see a metadata file that was just pushed.
    let data: Data = graphql_fresh(REPO_METADATA, json!({ "owner": owner, "name": name })).await?;
    let text = data.repository.metadata.and_then(|b| b.text);
    Ok(meta::parse(text.as_deref()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_names() {
        for ok in ["me/app", "me-1/my_app.js", "me/.github"] {
            assert!(parse_repo(ok).is_ok(), "{ok}");
        }
        for bad in [
            "app",
            "me/",
            "/app",
            "evil.com/me/app",
            "me/..",
            "me/.",
            "--help/x",
            "me/a b",
            "me/a?x=1",
        ] {
            assert!(parse_repo(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn encodes_file_names() {
        assert_eq!(
            encode_path(".github/my pic?#é.png"),
            ".github/my%20pic%3F%23%C3%A9.png"
        );
    }

    #[test]
    fn cache_expires_after_ttl() {
        let mut cache = Cache::new(Duration::from_secs(60));
        let key = |k: &str| (None, k.to_string());
        let t0 = Instant::now();
        cache.put(key("q"), json!(1), t0);
        assert_eq!(
            cache
                .get(&key("q"), t0 + Duration::from_secs(59))
                .map(|(v, _)| v),
            Some(json!(1))
        );
        assert!(cache.get(&key("q"), t0 + Duration::from_secs(60)).is_none());
        assert!(cache.get(&key("other"), t0).is_none());

        // A later put drops the expired entry.
        cache.put(key("r"), json!(2), t0 + Duration::from_secs(61));
        assert_eq!(cache.entries.len(), 1);
    }

    #[test]
    fn cache_is_per_token() {
        let mut cache = Cache::new(Duration::from_secs(60));
        let now = Instant::now();
        let [owner, visitor] = ["o", "v"].map(|t| (Some(t.to_string()), "q".to_string()));
        cache.put(owner.clone(), json!("private"), now);
        assert!(cache.get(&visitor, now).is_none());
        assert!(cache.get(&(None, "q".into()), now).is_none());

        cache.put(visitor.clone(), json!("public"), now);
        cache.clear(&visitor.0);
        assert!(cache.get(&visitor, now).is_none());
        assert!(cache.get(&owner, now).is_some());
    }

    #[test]
    fn per_repo_query_uses_variables() {
        let repos = ["me/a".into(), "me/b".into()];
        let (q, vars) = per_repo_query(&repos, "$x: Int!", "url", Map::new()).unwrap();
        assert!(q.starts_with(
            "query($o0: String!, $n0: String!, $o1: String!, $n1: String!, $x: Int!)"
        ));
        assert!(q.contains("r1: repository(owner: $o1, name: $n1) { url }"));
        assert_eq!(vars["o1"], "me");
        assert_eq!(vars["n1"], "b");
        assert!(per_repo_query(&["bad".into()], "", "url", Map::new()).is_err());
    }

    #[test]
    fn rest_errors() {
        let e = parse_rest::<Value>(false, b"", "gh: No commit found for SHA: nope (HTTP 422)");
        assert!(matches!(e, Err(GhError::NotFound(m)) if m.starts_with("No commit")));
        let e = rest_error("HTTP 404: Not Found (https://api.github.com/repos/me/x/labels)");
        assert!(matches!(e, GhError::NotFound(_)));
        let e =
            rest_error("gh: You need at least read:packages scope to list packages. (HTTP 403)");
        assert!(e.to_string().contains("gh auth refresh -s read:packages"));
        let v: Value = parse_rest(true, br#"{"sha":"abc"}"#, "").unwrap();
        assert_eq!(v["sha"], "abc");
    }

    #[test]
    fn missing_scopes_from_headers() {
        let missing = |headers| {
            scopes_in(headers).map(|granted| {
                let missing = missing_from(&granted);
                missing.into_iter().map(|s| s.scope).collect::<Vec<_>>()
            })
        };
        // `admin:org` includes `read:org`.
        let headers = "HTTP/2.0 200 OK\nX-Accepted-Oauth-Scopes: \nX-Oauth-Scopes: admin:org, gist, project, repo";
        assert_eq!(missing(headers), Some(vec!["read:packages", "workflow"]));
        assert_eq!(missing("X-Oauth-Scopes: ").map(|m| m.len()), Some(5));
        assert_eq!(missing("HTTP/2.0 200 OK\nServer: github.com"), None);
    }

    #[tokio::test]
    async fn only_gh_and_git_get_the_token() {
        let has_token = |program| {
            let mut command = Command::new(program);
            add_token(&mut command, program);
            command
                .as_std()
                .get_envs()
                .any(|(name, value)| name == "GH_TOKEN" && value.is_some())
        };
        // Removed means set to None, which also hides what the server itself was started with.
        let hidden = |program, secret: &str| {
            let mut command = Command::new(program);
            add_token(&mut command, program);
            command
                .as_std()
                .get_envs()
                .any(|(name, value)| name == secret && value.is_none())
        };
        assert!(hidden("bun", "GH_TOKEN") && !hidden("gh", "GH_TOKEN"));
        for program in ["gh", "git", "bun", "curl"] {
            assert!(hidden(program, "POP_GITHUB_CLIENT_SECRET"));
            assert!(hidden(program, "PORTFOLIO_API_KEY"));
        }
        with_token(Some("t".into()), async {
            assert!(has_token("gh") && has_token("git"));
            assert!(!has_token("bun") && !has_token("curl"));
        })
        .await;
        assert!(!has_token("gh"));
    }

    #[tokio::test]
    async fn track_sync_keeps_the_oldest_time() {
        let early = SystemTime::UNIX_EPOCH + Duration::from_secs(100);
        let late = SystemTime::UNIX_EPOCH + Duration::from_secs(200);
        let ((), synced) = track_sync(async {
            note_sync(late);
            note_sync(early);
        })
        .await;
        assert_eq!(synced, Some(early));
        assert_eq!(track_sync(async {}).await.1, None);
    }

    #[test]
    fn parses_data() {
        let v: Value = parse_response(true, br#"{"data":{"a":1}}"#, "").unwrap();
        assert_eq!(v, json!({ "a": 1 }));
    }

    #[test]
    fn graphql_errors_win_even_with_exit_code() {
        let out = br#"{"data":null,"errors":[{"message":"boom"}]}"#;
        match parse_response::<Value>(false, out, "gh: boom") {
            Err(GhError::GraphQl(m)) => assert_eq!(m, ["boom"]),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn detects_missing_login() {
        let err = "To get started with GitHub CLI, please run:  gh auth login";
        assert!(matches!(
            parse_response::<Value>(false, b"", err),
            Err(GhError::NotLoggedIn)
        ));
        let out = br#"{"message":"Bad credentials","status":"401"}"#;
        assert!(matches!(
            parse_response::<Value>(false, out, "gh: Bad credentials (HTTP 401)"),
            Err(GhError::NotLoggedIn)
        ));
    }
}
