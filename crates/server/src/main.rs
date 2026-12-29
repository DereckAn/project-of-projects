//! Local dashboard server: JSON API under /api, the built web/ app everywhere else.

mod auth;

use std::path::PathBuf;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::multipart::{Field, Multipart, MultipartError};
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::middleware::{from_fn, from_fn_with_state};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use pop_core::activity::{self, Activity, CommitDiff, FileDiff, Label};
use pop_core::board::{self, Board};
use pop_core::calendar::{self, Entry};
use pop_core::events::{self, Event};
use pop_core::gh::{self, GhError};
use pop_core::ideas::{self, Idea};
use pop_core::images;
use pop_core::init;
use pop_core::issues::{self, IssueDetail, NewIssue};
use pop_core::meta::{MetaError, Metadata};
use pop_core::modrinth;
use pop_core::notifications::{self, Notification};
use pop_core::overview::{self, Overview};
use pop_core::portfolio;
use pop_core::project::{self, ProjectOverview};
use pop_core::pulls::{self, OpenPull, PullDetail};
use pop_core::releases::{self, NewRelease, Published};
use pop_core::store::{self, Store, StoreError};
use pop_core::tempdir::TempDir;
use pop_core::timeline;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;
use tower_http::services::ServeDir;
use tower_http::set_header::SetResponseHeaderLayer;

struct AppState {
    store: Store,
    /// None when running locally, with no sign-in.
    auth: Option<auth::Auth>,
}

type Shared = Arc<AppState>;

/// What the pages may load, and that no other site may show them in a frame. Only scripts
/// from here run, so one hidden in a README or an issue does nothing. Those do bring images
/// and videos from anywhere, and inline styles.
const PAGE_POLICY: &str = "default-src 'self'; img-src 'self' https: data: blob:; media-src https:; font-src 'self' data:; \
    style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; \
    frame-ancestors 'none'";

#[tokio::main]
async fn main() {
    let port: u16 = match std::env::var("POP_PORT") {
        Ok(p) => p.parse().expect("POP_PORT must be a port number"),
        Err(_) => 4321,
    };
    let store = Store::from_env().expect("can't tell where projects.toml is");
    let auth = auth::Auth::from_env(&store).expect("sign-in is set up wrong");
    let state = Arc::new(AppState { store, auth });

    // Run from the repo root (as `cargo run -p server` does).
    if !std::path::Path::new("web/dist/index.html").exists() {
        eprintln!("warning: web/dist not found; run `npm run build` in web/");
    }

    let app = api(state)
        .merge(web("web/dist"))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static(PAGE_POLICY),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ));

    // Localhost by default; the container sets POP_HOST=0.0.0.0 and compose
    // publishes the port on the host's localhost only.
    let host = std::env::var("POP_HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let listener = tokio::net::TcpListener::bind((host.as_str(), port))
        .await
        .unwrap_or_else(|e| panic!("can't listen on port {port}: {e}"));
    println!("project-of-projects on http://localhost:{port}");
    axum::serve(listener, app).await.unwrap();
}

/// The built web app. Unknown paths get index.html so the React app can handle its own routes,
/// except in /assets: a script that is gone has to be a 404, not a page.
fn web(dist: &'static str) -> Router {
    let files = ServeDir::new(dist)
        .append_index_html_on_directories(false)
        .fallback(get(move || index(dist)));
    Router::new()
        .nest_service("/assets", ServeDir::new(format!("{dist}/assets")))
        .fallback_service(files)
}

/// Always sent whole, without a date or `ETag`. In the image both are the same for every
/// version, so browsers would be told that an old page, whose scripts are gone, is current.
async fn index(dist: &str) -> Response {
    match tokio::fs::read(format!("{dist}/index.html")).await {
        Ok(html) => (
            [
                (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                (header::CACHE_CONTROL, "no-cache"),
            ],
            html,
        )
            .into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "the web app isn't built").into_response(),
    }
}

/// Every API route. A route goes in `owner`, unless visitors may read it too.
fn api(state: Shared) -> Router {
    use axum::routing::{patch, post, put};
    // Only `get` here, and only what may be seen without signing in. Lists have to come from
    // `selected`, and a repo in the path has to be named `{owner}/{repo}` to be checked.
    let visitor = Router::new()
        .route("/api/overview", get(get_overview))
        .route("/api/repos", get(repos))
        .route("/api/projects", get(list_projects))
        .route("/api/projects/{owner}/{repo}", get(project_activity))
        .route(
            "/api/projects/{owner}/{repo}/commits/{sha}",
            get(commit_diff),
        )
        .route("/api/img/{owner}/{repo}/{*path}", get(image))
        .route("/api/ideas", get(list_ideas))
        .route("/api/pulls", get(open_pulls))
        .route(
            "/api/projects/{owner}/{repo}/overview",
            get(project_overview),
        )
        .route("/api/projects/{owner}/{repo}/events", get(project_events))
        .route(
            "/api/projects/{owner}/{repo}/releases",
            get(project_releases),
        )
        .route(
            "/api/projects/{owner}/{repo}/issues/{number}",
            get(issue_detail),
        )
        .route(
            "/api/projects/{owner}/{repo}/pulls/{number}",
            get(pull_detail),
        )
        .route(
            "/api/projects/{owner}/{repo}/pulls/{number}/files",
            get(pull_files),
        )
        .route("/api/board", get(get_board))
        .route("/api/calendar", get(get_calendar))
        .route("/api/timeline", get(get_timeline))
        .layer(from_fn_with_state(state.clone(), auth::visitors_too));
    let owner = Router::new()
        .route("/api/me", get(me))
        .route("/api/connection", get(connection))
        .route("/api/refresh", post(refresh))
        .route("/api/projects", post(select_project))
        .route(
            "/api/projects/{owner}/{repo}",
            patch(update_project).delete(unselect_project),
        )
        .route(
            "/api/projects/{owner}/{repo}/init",
            post(init_repo).layer(DefaultBodyLimit::max(MAX_IMAGES)),
        )
        .route(
            "/api/projects/{owner}/{repo}/images",
            post(edit_images).layer(DefaultBodyLimit::max(MAX_IMAGES)),
        )
        .route(
            "/api/projects/{owner}/{repo}/portfolio",
            post(connect_portfolio),
        )
        .route("/api/projects/{owner}/{repo}/ideas", post(create_idea))
        .route(
            "/api/projects/{owner}/{repo}/releases",
            // Release files can be large, so no body limit; they're streamed to disk.
            post(create_release).layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/api/projects/{owner}/{repo}/modrinth",
            get(modrinth_target),
        )
        .route(
            "/api/projects/{owner}/{repo}/issue-options",
            get(issue_options),
        )
        .route("/api/projects/{owner}/{repo}/labels", get(repo_labels))
        .route("/api/projects/{owner}/{repo}/issues", post(create_issue))
        .route(
            "/api/projects/{owner}/{repo}/issues/{number}",
            patch(update_issue),
        )
        .route(
            "/api/projects/{owner}/{repo}/issues/{number}/comments",
            post(comment_on_issue),
        )
        .route(
            "/api/projects/{owner}/{repo}/pulls/{number}/merge",
            put(merge_pull),
        )
        .route(
            "/api/projects/{owner}/{repo}/issues/{number}/sub-issues",
            post(add_sub_issue),
        )
        .route(
            "/api/projects/{owner}/{repo}/issues/{number}/status",
            put(set_issue_status),
        )
        .route("/api/notifications", get(list_notifications))
        .route("/api/notifications/read", post(read_all_notifications))
        .route("/api/notifications/{id}/read", post(read_notification))
        .layer(from_fn_with_state(state.clone(), auth::owner_only));
    let open = Router::new()
        .route("/api/session", get(auth::session))
        .route("/api/auth/sign-in", get(auth::sign_in))
        .route("/api/auth/callback", get(auth::callback))
        .route("/api/auth/sign-out", post(auth::sign_out));
    open.merge(visitor)
        .merge(owner)
        .layer(from_fn(synced_header))
        .layer(from_fn(same_origin_writes))
        .with_state(state)
}

/// Adds `x-synced-at` (Unix seconds) when the handler used GitHub data: the time the
/// oldest piece of it was fetched, so the UI can say "Synced 2 min ago".
async fn synced_header(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let (mut res, synced) = gh::track_sync(next.run(req)).await;
    if let Some(secs) = synced
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
    {
        res.headers_mut().insert(
            "x-synced-at",
            secs.to_string().parse().expect("digits are a valid header"),
        );
    }
    res
}

/// Refuses writes that another website's page sends to this server: a form there can POST
/// (with files) without asking, and would publish with the user's login. Browsers always
/// send `sec-fetch-site`; curl and other tools don't, and are let through.
async fn same_origin_writes(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let foreign = req
        .headers()
        .get("sec-fetch-site")
        .is_some_and(|site| site != "same-origin" && site != "none");
    if foreign && !req.method().is_safe() {
        return ApiError(
            StatusCode::FORBIDDEN,
            "writes from other sites are not allowed".into(),
        )
        .into_response();
    }
    next.run(req).await
}

/// Drops the GitHub cache; the UI then refetches everything on screen.
async fn refresh() -> StatusCode {
    gh::clear_cache();
    StatusCode::NO_CONTENT
}

async fn me() -> Result<Json<gh::Viewer>, ApiError> {
    Ok(Json(gh::viewer().await?))
}

/// How the server reaches GitHub and Modrinth, and the folders it uses. It only says
/// whether a token is set, never any part of one.
async fn connection(State(s): State<Shared>) -> Result<Json<Value>, ApiError> {
    let (missing, error) = match gh::missing_scopes().await {
        Ok(missing) => (missing, None),
        Err(e) => (None, Some(e.to_string())),
    };
    let is_set = |name| std::env::var_os(name).is_some_and(|v| !v.is_empty());
    Ok(Json(json!({
        "missingScopes": missing,
        "error": error,
        "signIn": s.auth.is_some(),
        "tokenFromEnv": is_set("GH_TOKEN") || is_set("GITHUB_TOKEN"),
        "modrinthToken": modrinth::has_token(),
        "portfolioKeys": portfolio::has_keys(),
        "store": s.store.to_string(),
        "cloneDir": init::clone_dir().ok(),
    })))
}

async fn repos(State(s): State<Shared>) -> Result<Json<Vec<gh::Repo>>, ApiError> {
    let mut repos = gh::repos().await?;
    if s.auth.as_ref().is_some_and(|a| a.visiting().is_some()) {
        let visible = selected(&s).await?;
        repos.retain(|r| visible.iter().any(|p| p.repo == r.name_with_owner));
    }
    Ok(Json(repos))
}

/// The selected projects that whoever asks may see: all of them for the owner, the public
/// ones for a visitor.
async fn selected(s: &AppState) -> Result<Vec<store::Project>, StoreError> {
    let visiting = s
        .auth
        .as_ref()
        .and_then(|a| Some((a.owner(), a.visiting()?)));
    let Some((owner, visitors)) = visiting else {
        return s.store.load().await;
    };
    let load = gh::with_token(visitors.store_token.clone(), s.store.load());
    let (mut projects, public) = tokio::join!(load, gh::public_repos(owner));
    let public = public?;
    if let Ok(projects) = &mut projects {
        projects.retain(|p| public.iter().any(|r| r.eq_ignore_ascii_case(&p.repo)));
    }
    projects
}

/// The selected projects, pinned first; otherwise in the order they were selected.
async fn ordered_projects(s: &AppState) -> Result<Vec<store::Project>, StoreError> {
    let mut projects = selected(s).await?;
    projects.sort_by_key(|p| !p.pinned);
    Ok(projects)
}

/// Numbers, failing CI and recent activity across the selected projects.
async fn get_overview(State(s): State<Shared>) -> Result<Json<Overview>, ApiError> {
    let repos: Vec<String> = ordered_projects(&s)
        .await?
        .into_iter()
        .map(|p| p.repo)
        .collect();
    Ok(Json(overview::overview(&repos).await?))
}

async fn list_projects(State(s): State<Shared>) -> Result<Json<Value>, ApiError> {
    let projects = ordered_projects(&s).await?;
    // `added` is a TOML date; send it as "YYYY-MM-DD".
    let list: Vec<Value> = projects
        .iter()
        .map(|p| json!({ "repo": p.repo, "added": p.added.to_string(), "pinned": p.pinned }))
        .collect();
    Ok(Json(Value::Array(list)))
}

#[derive(Deserialize)]
struct SelectBody {
    repo: String,
}

async fn select_project(
    State(s): State<Shared>,
    Json(body): Json<SelectBody>,
) -> Result<StatusCode, ApiError> {
    let repo = body.repo.trim();
    if repo.split('/').count() != 2 || repo.split('/').any(str::is_empty) {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            format!("`{repo}` is not owner/name"),
        ));
    }
    if let Err(e) = gh::metadata(repo).await? {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            format!(
                "{e}\n\ngh repo clone {repo} && cd {} && bunx da-proj --init",
                repo_name(repo)
            ),
        ));
    }
    let added = s.store.select(repo).await?;
    Ok(if added {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    })
}

/// The most that the images of one init or change may weigh together.
const MAX_IMAGES: usize = 50_000_000;

/// Opens the pull request that initializes a repo. The form has the metadata as JSON in
/// `answers`, and optional `cover` and `gallery` image files.
async fn init_repo(
    Path((owner, repo)): Path<(String, String)>,
    mut form: Multipart,
) -> Result<Response, ApiError> {
    let repo = format!("{owner}/{repo}");
    let bad = |msg: String| ApiError(StatusCode::BAD_REQUEST, msg);
    gh::parse_repo(&repo).map_err(bad)?;

    let dir = TempDir::new(&std::env::temp_dir())?;
    let mut answers: Option<Metadata> = None;
    let mut images = Vec::new();
    let mut cover = None;
    let mut gallery = Vec::new();
    while let Some(mut field) = form.next_field().await? {
        let part = field.name().unwrap_or_default().to_string();
        if part == "answers" {
            let parsed = serde_json::from_str(&field.text().await?);
            answers = Some(parsed.map_err(|e| bad(format!("answers: {e}")))?);
        } else if part == "cover" || part == "gallery" {
            let mut name = image_name(&field)?;
            if part == "cover" {
                let ext = name.rsplit('.').next().unwrap_or_default();
                name = format!("cover.{}", ext.to_ascii_lowercase());
            }
            images.push(save_upload(&mut field, &dir, &name).await?);
            let path = format!("/proj-images/{name}");
            if part == "cover" {
                cover = Some(path);
            } else {
                gallery.push(path);
            }
        }
    }
    let mut answers = answers.ok_or_else(|| bad("answers is required".into()))?;
    if cover.is_some() {
        answers.images.cover = cover;
    }
    if !gallery.is_empty() {
        answers.images.gallery = Some(gallery);
    }
    if answers.title.trim().is_empty() || answers.category.trim().is_empty() {
        return Err(bad("title and category are required".into()));
    }
    match gh::metadata(&repo).await? {
        Ok(_) => return Err(bad(format!("{repo} is already initialized"))),
        Err(MetaError::Missing) => {}
        // da-proj would refuse too; this says what to fix.
        Err(e) => return Err(bad(format!("{e}. Fix that file in the repo instead"))),
    }

    // It takes a while, so the answer is one line of JSON per step and then the result.
    let (send, lines) = mpsc::unbounded_channel::<Value>();
    // Its own task, so a phone that loses the connection doesn't stop it halfway. The catalog
    // finds the pull request later. Nobody listening anymore isn't a problem either.
    tokio::spawn(gh::with_token(gh::current_token(), async move {
        let _dir = dir;
        let steps = init::STEPS.len();
        let on_step = |i: usize| {
            let _ = send.send(json!({ "step": i + 1, "of": steps, "text": init::STEPS[i] }));
        };
        let result = init::open_pr(&repo, &answers, &images, on_step).await;
        let _ = send.send(match result {
            Ok(url) => json!({ "url": url }),
            Err(e) => json!({ "error": e }),
        });
    }));
    let stream = futures_util::stream::unfold(lines, |mut lines| async {
        let line = lines.recv().await?;
        Some((
            Ok::<_, std::convert::Infallible>(format!("{line}\n")),
            lines,
        ))
    });
    let kind = [(header::CONTENT_TYPE, "application/x-ndjson")];
    Ok((kind, Body::from_stream(stream)).into_response())
}

/// Opens a pull request that changes the images of an initialized repo: a new `cover`, more
/// `gallery` files, and the paths to `remove`.
async fn edit_images(
    Path((owner, repo)): Path<(String, String)>,
    mut form: Multipart,
) -> Result<Json<images::Opened>, ApiError> {
    let repo = format!("{owner}/{repo}");
    let bad = |msg: String| ApiError(StatusCode::BAD_REQUEST, msg);
    gh::parse_repo(&repo).map_err(bad)?;
    let mut change = images::Change::default();
    while let Some(field) = form.next_field().await? {
        let part = field.name().unwrap_or_default().to_string();
        if part == "remove" {
            change.remove.push(field.text().await?);
        } else if part == "cover" || part == "gallery" {
            let name = image_name(&field)?;
            let bytes = field.bytes().await?.to_vec();
            let upload = images::Upload { name, bytes };
            if part == "cover" {
                change.cover = Some(upload);
            } else if change.gallery.iter().any(|g| g.name == upload.name) {
                return Err(bad(format!("two files would be named `{}`", upload.name)));
            } else {
                change.gallery.push(upload);
            }
        }
    }
    if change.cover.is_none() && change.gallery.is_empty() && change.remove.is_empty() {
        return Err(bad("nothing to change".into()));
    }
    Ok(Json(images::open_pr(&repo, &change).await?.map_err(bad)?))
}

/// Saves the portfolio's keys in a repo that is already initialized.
async fn connect_portfolio(
    Path((owner, repo)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    let repo = format!("{owner}/{repo}");
    let bad = |msg: String| ApiError(StatusCode::BAD_REQUEST, msg);
    gh::parse_repo(&repo).map_err(bad)?;
    let meta = gh::metadata(&repo).await?.map_err(|e| bad(e.to_string()))?;
    if meta.portfolio == Some(false) {
        return Err(bad(format!(
            "{repo} has `portfolio: false` in its .project-metadata.mdx. Remove it first"
        )));
    }
    if !portfolio::has_keys() {
        return Err(bad(
            "the server has no PORTFOLIO_API_URL and PORTFOLIO_API_KEY".into(),
        ));
    }
    let connected = portfolio::connect(&repo)
        .await
        .map_err(|e| ApiError(StatusCode::BAD_GATEWAY, e))?;
    if connected {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(bad(format!(
            "{repo} is private; the portfolio only shows public repos"
        )))
    }
}

#[derive(Deserialize)]
struct UpdateBody {
    pinned: bool,
}

/// Pins or unpins a selected project; 404 if it isn't selected.
async fn update_project(
    State(s): State<Shared>,
    Path((owner, repo)): Path<(String, String)>,
    Json(body): Json<UpdateBody>,
) -> Result<StatusCode, ApiError> {
    if s.store
        .set_pinned(&format!("{owner}/{repo}"), body.pinned)
        .await?
    {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError(
            StatusCode::NOT_FOUND,
            format!("{owner}/{repo} is not selected"),
        ))
    }
}

async fn unselect_project(
    State(s): State<Shared>,
    Path((owner, repo)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    if s.store.unselect(&format!("{owner}/{repo}")).await? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError(
            StatusCode::NOT_FOUND,
            format!("{owner}/{repo} is not selected"),
        ))
    }
}

async fn project_activity(
    Path((owner, repo)): Path<(String, String)>,
) -> Result<Json<Activity>, ApiError> {
    Ok(Json(activity::activity(&format!("{owner}/{repo}")).await?))
}

/// README, milestones and repo properties.
async fn project_overview(
    Path((owner, repo)): Path<(String, String)>,
) -> Result<Json<ProjectOverview>, ApiError> {
    Ok(Json(project::overview(&format!("{owner}/{repo}")).await?))
}

/// Latest pushes, issues, pull requests, releases and comments, newest first.
async fn project_events(
    Path((owner, repo)): Path<(String, String)>,
) -> Result<Json<Vec<Event>>, ApiError> {
    Ok(Json(events::events(&format!("{owner}/{repo}")).await?))
}

/// Releases with their files, and the repo's GitHub Packages.
async fn project_releases(
    Path((owner, repo)): Path<(String, String)>,
) -> Result<Json<Published>, ApiError> {
    Ok(Json(releases::published(&format!("{owner}/{repo}")).await?))
}

/// A safe version of the uploaded file's name.
fn upload_name(field: &Field<'_>) -> Result<String, ApiError> {
    let given = field.file_name().unwrap_or_default();
    releases::asset_name(given).ok_or_else(|| {
        let msg = format!("`{given}` is not a usable file name");
        ApiError(StatusCode::BAD_REQUEST, msg)
    })
}

/// [`upload_name`], for an image.
fn image_name(field: &Field<'_>) -> Result<String, ApiError> {
    let name = upload_name(field)?;
    if activity::image_mime(&name).is_none() {
        let msg = format!("`{name}` is not an image the dashboard can show");
        return Err(ApiError(StatusCode::BAD_REQUEST, msg));
    }
    Ok(name)
}

/// Streams an uploaded file to `dir/name`; refuses a name that is already taken there.
async fn save_upload(
    field: &mut Field<'_>,
    dir: &TempDir,
    name: &str,
) -> Result<PathBuf, ApiError> {
    let path = dir.path().join(name);
    if path.exists() {
        let msg = format!("two files would be named `{name}`");
        return Err(ApiError(StatusCode::BAD_REQUEST, msg));
    }
    let mut file = tokio::fs::File::create_new(&path).await?;
    while let Some(chunk) = field.chunk().await? {
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    Ok(path)
}

/// What the repo's metadata calls its Modrinth project, if it has one.
async fn modrinth_project(repo: &str) -> Result<Option<String>, ApiError> {
    let meta = gh::metadata(repo).await?;
    Ok(meta.ok().and_then(|m| m.modrinth))
}

/// The repo's Modrinth project, or null when its metadata doesn't name one.
async fn modrinth_target(
    Path((owner, repo)): Path<(String, String)>,
) -> Result<Json<Option<modrinth::Target>>, ApiError> {
    let Some(project) = modrinth_project(&format!("{owner}/{repo}")).await? else {
        return Ok(Json(None));
    };
    let target = modrinth::target(&project)
        .await
        .map_err(|e| ApiError(StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(Some(target)))
}

/// Publishes a release from a multipart form: `tag`, `title`, `notes`, `draft` and
/// `prerelease` (`true`), and any number of `files`. With `modrinth` (JSON
/// [`modrinth::Options`]) one of the files also goes to Modrinth; `modrinthOnly` (`true`)
/// skips GitHub, to try again after only Modrinth failed. 201 with the URLs.
async fn create_release(
    Path((owner, repo)): Path<(String, String)>,
    mut form: Multipart,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let bad = |msg: String| ApiError(StatusCode::BAD_REQUEST, msg);
    let dir = TempDir::new(&std::env::temp_dir())?;
    let mut new = NewRelease::default();
    let mut files = Vec::new();
    let mut to_modrinth: Option<modrinth::Options> = None;
    let mut modrinth_only = false;
    while let Some(mut field) = form.next_field().await? {
        match field.name().unwrap_or_default() {
            "tag" => new.tag = field.text().await?.trim().to_string(),
            "title" => new.title = field.text().await?.trim().to_string(),
            "notes" => new.notes = field.text().await?,
            "draft" => new.draft = field.text().await? == "true",
            "prerelease" => new.prerelease = field.text().await? == "true",
            "modrinthOnly" => modrinth_only = field.text().await? == "true",
            "modrinth" => {
                let options = serde_json::from_str(&field.text().await?)
                    .map_err(|e| bad(format!("modrinth: {e}")))?;
                to_modrinth = Some(options);
            }
            "files" => {
                let name = upload_name(&field)?;
                files.push(save_upload(&mut field, &dir, &name).await?);
            }
            _ => {}
        }
    }
    if new.tag.is_empty() {
        return Err(bad("tag is required".into()));
    }
    if modrinth_only && to_modrinth.is_none() {
        return Err(bad("modrinthOnly needs modrinth".into()));
    }
    let repo = format!("{owner}/{repo}");
    // Checked before publishing anything, so a typo doesn't leave half a release.
    let to_modrinth = match to_modrinth {
        None => None,
        Some(options) => {
            let project = modrinth_project(&repo).await?.ok_or_else(|| {
                bad("the project's .project-metadata.mdx has no `modrinth` field".into())
            })?;
            let file = releases::asset_name(&options.file)
                .map(|name| dir.path().join(name))
                .filter(|path| files.contains(path))
                .ok_or_else(|| bad(format!("`{}` was not uploaded", options.file)))?;
            let target = modrinth::check(&project, &options).await.map_err(bad)?;
            Some((target, options, file))
        }
    };
    // Its own task, so closing the page doesn't stop the uploads halfway.
    let publish = async move {
        let _dir = dir;
        let url = if modrinth_only {
            None
        } else {
            Some(releases::create(&repo, &new, &files).await?)
        };
        let modrinth = match &to_modrinth {
            None => None,
            Some((target, options, file)) => {
                Some(modrinth::publish(target, options, &new, file).await)
            }
        };
        // GitHub's release exists by now, so a refusal from Modrinth isn't a failed request.
        let (modrinth_url, modrinth_error) = match modrinth {
            None => (None, None),
            Some(Ok(url)) => (Some(url), None),
            Some(Err(e)) => (None, Some(e)),
        };
        Ok::<_, GhError>(json!({
            "url": url, "modrinthUrl": modrinth_url, "modrinthError": modrinth_error
        }))
    };
    let published = tokio::spawn(gh::with_token(gh::current_token(), publish))
        .await
        .map_err(|e| ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))??;
    Ok((StatusCode::CREATED, Json(published)))
}

async fn commit_diff(
    Path((owner, repo, sha)): Path<(String, String, String)>,
) -> Result<Json<CommitDiff>, ApiError> {
    Ok(Json(
        activity::commit_diff(&format!("{owner}/{repo}"), &sha).await?,
    ))
}

/// Image bytes from a repo, so the browser can show covers and README images of private repos.
async fn image(Path((owner, repo, path)): Path<(String, String, String)>) -> Response {
    let Some(content_type) = image_type(&path) else {
        return ApiError(
            StatusCode::BAD_REQUEST,
            "only image files are served".into(),
        )
        .into_response();
    };
    match gh::raw_file(&format!("{owner}/{repo}"), &path).await {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, content_type),
                (header::CACHE_CONTROL, "private, max-age=300"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                // An SVG opened directly must not run scripts on this origin.
                (
                    header::CONTENT_SECURITY_POLICY,
                    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(e) => ApiError::from(e).into_response(),
    }
}

/// The Content-Type for an allowed image path, or None if the path isn't one.
fn image_type(path: &str) -> Option<&'static str> {
    if path.split('/').any(|s| matches!(s, "" | "." | "..")) {
        return None;
    }
    activity::image_mime(path)
}

/// Open ideas across the selected projects.
async fn list_ideas(State(s): State<Shared>) -> Result<Json<Vec<Idea>>, ApiError> {
    let repos: Vec<String> = selected(&s).await?.into_iter().map(|p| p.repo).collect();
    Ok(Json(ideas::list(&repos).await?))
}

#[derive(Deserialize)]
struct IdeaBody {
    title: String,
    #[serde(default)]
    body: String,
}

/// Opens an `idea` issue; 201 with its number and URL.
async fn create_idea(
    Path((owner, repo)): Path<(String, String)>,
    Json(idea): Json<IdeaBody>,
) -> Result<(StatusCode, Json<NewIssue>), ApiError> {
    let title = idea.title.trim();
    if title.is_empty() {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "title is required".into(),
        ));
    }
    let issue = ideas::create(&format!("{owner}/{repo}"), title, idea.body.trim()).await?;
    Ok((StatusCode::CREATED, Json(issue)))
}

#[derive(Deserialize)]
struct NewIssueBody {
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    labels: Vec<String>,
}

/// Opens an issue; 201 with its number and URL.
async fn create_issue(
    Path((owner, repo)): Path<(String, String)>,
    Json(issue): Json<NewIssueBody>,
) -> Result<(StatusCode, Json<NewIssue>), ApiError> {
    let title = issue.title.trim();
    if title.is_empty() {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "title is required".into(),
        ));
    }
    let repo = format!("{owner}/{repo}");
    let created = issues::create(&repo, title, issue.body.trim(), &issue.labels).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

/// The labels, people and milestones an issue of the repo can be given.
async fn issue_options(
    Path((owner, repo)): Path<(String, String)>,
) -> Result<Json<issues::Options>, ApiError> {
    Ok(Json(issues::options(&format!("{owner}/{repo}")).await?))
}

async fn repo_labels(
    Path((owner, repo)): Path<(String, String)>,
) -> Result<Json<Vec<Label>>, ApiError> {
    Ok(Json(issues::labels(&format!("{owner}/{repo}")).await?))
}

async fn issue_detail(
    Path((owner, repo, number)): Path<(String, String, u32)>,
) -> Result<Json<IssueDetail>, ApiError> {
    Ok(Json(
        issues::detail(&format!("{owner}/{repo}"), number).await?,
    ))
}

async fn pull_detail(
    Path((owner, repo, number)): Path<(String, String, u32)>,
) -> Result<Json<PullDetail>, ApiError> {
    Ok(Json(
        pulls::detail(&format!("{owner}/{repo}"), number).await?,
    ))
}

async fn pull_files(
    Path((owner, repo, number)): Path<(String, String, u32)>,
) -> Result<Json<Vec<FileDiff>>, ApiError> {
    Ok(Json(
        pulls::files(&format!("{owner}/{repo}"), number).await?,
    ))
}

/// Open pull requests across the selected projects.
async fn open_pulls(State(s): State<Shared>) -> Result<Json<Vec<OpenPull>>, ApiError> {
    let repos: Vec<String> = selected(&s).await?.into_iter().map(|p| p.repo).collect();
    Ok(Json(pulls::open(&repos).await?))
}

async fn merge_pull(
    Path((owner, repo, number)): Path<(String, String, u32)>,
    Json(how): Json<pulls::Merge>,
) -> Result<StatusCode, ApiError> {
    pulls::merge(&format!("{owner}/{repo}"), number, &how).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Makes one change to an issue: its state, a label, an assignee or the milestone.
async fn update_issue(
    Path((owner, repo, number)): Path<(String, String, u32)>,
    Json(change): Json<issues::Change>,
) -> Result<StatusCode, ApiError> {
    issues::change(&format!("{owner}/{repo}"), number, &change).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Issues of the selected projects by status.
async fn get_board(State(s): State<Shared>) -> Result<Json<Board>, ApiError> {
    let repos: Vec<String> = selected(&s).await?.into_iter().map(|p| p.repo).collect();
    Ok(Json(board::board(&repos).await?))
}

/// RFC 3339 times; the browser sends them so days follow the user's time zone.
#[derive(Deserialize)]
struct CalendarQuery {
    from: String,
    to: String,
}

/// What's due and what was released, merged or closed in the selected projects.
async fn get_calendar(
    State(s): State<Shared>,
    Query(q): Query<CalendarQuery>,
) -> Result<Json<Vec<Entry>>, ApiError> {
    let range = calendar::Range::parse(&q.from, &q.to).ok_or_else(|| {
        ApiError(
            StatusCode::BAD_REQUEST,
            "from and to must be RFC 3339 times, from before to".into(),
        )
    })?;
    let repos: Vec<String> = selected(&s).await?.into_iter().map(|p| p.repo).collect();
    Ok(Json(calendar::calendar(&repos, range).await?))
}

/// Milestones and releases per selected project, pinned projects first.
async fn get_timeline(State(s): State<Shared>) -> Result<Json<Vec<timeline::Project>>, ApiError> {
    let repos: Vec<String> = ordered_projects(&s)
        .await?
        .into_iter()
        .map(|p| p.repo)
        .collect();
    Ok(Json(timeline::timeline(&repos).await?))
}

#[derive(Deserialize)]
struct StatusBody {
    status: board::Status,
}

/// Moves an issue to another column of its project's board.
async fn set_issue_status(
    Path((owner, repo, number)): Path<(String, String, u32)>,
    Json(body): Json<StatusBody>,
) -> Result<StatusCode, ApiError> {
    board::set_status(&format!("{owner}/{repo}"), number, body.status).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct SubIssueBody {
    title: String,
}

async fn add_sub_issue(
    Path((owner, repo, number)): Path<(String, String, u32)>,
    Json(sub): Json<SubIssueBody>,
) -> Result<StatusCode, ApiError> {
    let title = sub.title.trim();
    if title.is_empty() {
        return Err(ApiError(
            StatusCode::BAD_REQUEST,
            "title is required".into(),
        ));
    }
    issues::add_sub_issue(&format!("{owner}/{repo}"), number, title).await?;
    Ok(StatusCode::CREATED)
}

#[derive(Deserialize)]
struct CommentBody {
    body: String,
}

async fn comment_on_issue(
    Path((owner, repo, number)): Path<(String, String, u32)>,
    Json(comment): Json<CommentBody>,
) -> Result<StatusCode, ApiError> {
    let body = comment.body.trim();
    if body.is_empty() {
        return Err(ApiError(StatusCode::BAD_REQUEST, "body is required".into()));
    }
    issues::comment(&format!("{owner}/{repo}"), number, body).await?;
    Ok(StatusCode::CREATED)
}

/// `?all` also returns notifications that are already read.
#[derive(Deserialize)]
struct NotificationsQuery {
    all: Option<String>,
}

/// Notifications of the selected projects, newest first; unread only by default.
async fn list_notifications(
    State(s): State<Shared>,
    Query(q): Query<NotificationsQuery>,
) -> Result<Json<Vec<Notification>>, ApiError> {
    let repos: Vec<String> = selected(&s).await?.into_iter().map(|p| p.repo).collect();
    Ok(Json(notifications::list(&repos, q.all.is_some()).await?))
}

async fn read_notification(Path(id): Path<u64>) -> Result<StatusCode, ApiError> {
    notifications::mark_read(id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Marks everything in the selected projects as read; other repos are left alone.
async fn read_all_notifications(State(s): State<Shared>) -> Result<StatusCode, ApiError> {
    let repos: Vec<String> = selected(&s).await?.into_iter().map(|p| p.repo).collect();
    notifications::mark_all_read(&repos).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn repo_name(repo: &str) -> &str {
    repo.rsplit('/').next().unwrap_or(repo)
}

struct ApiError(StatusCode, String);

impl From<GhError> for ApiError {
    fn from(e: GhError) -> Self {
        let not_found = match &e {
            GhError::NotFound(_) => true,
            GhError::GraphQl(msgs) => msgs.iter().any(|m| m.starts_with("Could not resolve to ")),
            _ => false,
        };
        let status = if not_found {
            StatusCode::NOT_FOUND
        } else {
            StatusCode::BAD_GATEWAY
        };
        Self(status, e.to_string())
    }
}

impl From<MultipartError> for ApiError {
    fn from(e: MultipartError) -> Self {
        Self(e.status(), e.body_text())
    }
}

/// Saving an upload failed, e.g. the disk is full.
impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("can't save the upload: {e}"),
        )
    }
}

impl From<StoreError> for ApiError {
    fn from(e: StoreError) -> Self {
        let status = match e {
            // As when GitHub fails anywhere else.
            StoreError::Gh(_) => StatusCode::BAD_GATEWAY,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        };
        Self(status, e.to_string())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, self.1).into_response()
    }
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::{Request, StatusCode, header};
    use pop_core::tempdir::TempDir;
    use tower::ServiceExt;

    use super::image_type;

    #[tokio::test]
    async fn browsers_never_keep_an_old_page() {
        let dir = TempDir::new(&std::env::temp_dir()).unwrap();
        std::fs::create_dir(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("assets/new.js"), "1").unwrap();
        std::fs::write(dir.path().join("index.html"), "page").unwrap();
        let app = super::web(dir.path().to_str().unwrap().to_string().leak());
        for (path, status) in [
            ("/", StatusCode::OK),
            ("/dashboard", StatusCode::OK),
            ("/assets/new.js", StatusCode::OK),
            ("/assets/old.js", StatusCode::NOT_FOUND),
        ] {
            let request = Request::get(path)
                .header(header::IF_MODIFIED_SINCE, "Sat, 20 Oct 2018 01:46:40 GMT")
                .body(Body::empty())
                .unwrap();
            let res = app.clone().oneshot(request).await.unwrap();
            assert_eq!(res.status(), status, "{path}");
            if !path.starts_with("/assets") {
                assert!(!res.headers().contains_key(header::ETAG), "{path}");
                assert!(!res.headers().contains_key(header::LAST_MODIFIED), "{path}");
            }
        }
    }

    #[test]
    fn only_images() {
        assert_eq!(image_type("proj-images/cover.webp"), Some("image/webp"));
        assert_eq!(
            image_type("proj-images/progress/2026-12-01-a.PNG"),
            Some("image/png")
        );
        assert_eq!(image_type(".github/app.png"), Some("image/png"));
        assert_eq!(image_type("src/main.rs"), None);
        assert_eq!(image_type("../other/a.png"), None);
        assert_eq!(image_type("proj-images/../.env"), None);
        assert_eq!(image_type("proj-images//cover.png"), None);
        assert_eq!(image_type("proj-images/notes.txt"), None);
        assert_eq!(image_type("proj-images/cover"), None);
    }
}
