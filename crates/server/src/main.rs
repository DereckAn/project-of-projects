//! Local dashboard server: JSON API under /api, the built web/ app everywhere else.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use pop_core::activity::{self, Activity, CommitDiff};
use pop_core::gh::{self, GhError};
use pop_core::store::{self, StoreError};
use serde::Deserialize;
use serde_json::{Value, json};
use tower_http::services::{ServeDir, ServeFile};

struct AppState {
    /// `$POP_DATA_DIR/projects.toml`.
    store: PathBuf,
    /// Serializes read-modify-write of projects.toml.
    store_lock: Mutex<()>,
}

type Shared = Arc<AppState>;

#[tokio::main]
async fn main() {
    let port: u16 = match std::env::var("POP_PORT") {
        Ok(p) => p.parse().expect("POP_PORT must be a port number"),
        Err(_) => 4321,
    };
    let data_dir = std::env::var("POP_DATA_DIR").unwrap_or_else(|_| ".".into());
    let state = Arc::new(AppState {
        store: PathBuf::from(data_dir).join("projects.toml"),
        store_lock: Mutex::new(()),
    });

    // Run from the repo root (as `cargo run -p server` does). Unknown paths get
    // index.html so the React app can handle its own routes.
    let web = ServeDir::new("web/dist").fallback(ServeFile::new("web/dist/index.html"));
    if !std::path::Path::new("web/dist/index.html").exists() {
        eprintln!("warning: web/dist not found; run `npm run build` in web/");
    }

    let app = Router::new()
        .route("/api/repos", get(repos))
        .route("/api/projects", get(list_projects).post(select_project))
        .route(
            "/api/projects/{owner}/{repo}",
            get(project_activity).delete(unselect_project),
        )
        .route(
            "/api/projects/{owner}/{repo}/commits/{sha}",
            get(commit_diff),
        )
        .with_state(state)
        .fallback_service(web);

    // Localhost by default; the container sets POP_HOST=0.0.0.0 and compose
    // publishes the port on the host's localhost only.
    let host = std::env::var("POP_HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let listener = tokio::net::TcpListener::bind((host.as_str(), port))
        .await
        .unwrap_or_else(|e| panic!("can't listen on port {port}: {e}"));
    println!("project-of-projects on http://localhost:{port}");
    axum::serve(listener, app).await.unwrap();
}

/// `?refresh` on a GET skips the GitHub cache (the page's Refresh button).
#[derive(Deserialize)]
struct Refresh {
    refresh: Option<String>,
}

impl Refresh {
    fn apply(&self) {
        if self.refresh.is_some() {
            gh::clear_cache();
        }
    }
}

async fn repos(Query(r): Query<Refresh>) -> Result<Json<Vec<gh::Repo>>, ApiError> {
    r.apply();
    Ok(Json(gh::repos().await?))
}

async fn list_projects(State(s): State<Shared>) -> Result<Json<Value>, ApiError> {
    let projects = store::load(&s.store)?;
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
    let _guard = s.store_lock.lock().unwrap();
    let added = store::select(&s.store, repo)?;
    Ok(if added {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    })
}

async fn unselect_project(
    State(s): State<Shared>,
    Path((owner, repo)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    let _guard = s.store_lock.lock().unwrap();
    if store::unselect(&s.store, &format!("{owner}/{repo}"))? {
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
    Query(r): Query<Refresh>,
) -> Result<Json<Activity>, ApiError> {
    r.apply();
    Ok(Json(activity::activity(&format!("{owner}/{repo}")).await?))
}

async fn commit_diff(
    Path((owner, repo, sha)): Path<(String, String, String)>,
) -> Result<Json<CommitDiff>, ApiError> {
    Ok(Json(
        activity::commit_diff(&format!("{owner}/{repo}"), &sha).await?,
    ))
}

fn repo_name(repo: &str) -> &str {
    repo.rsplit('/').next().unwrap_or(repo)
}

struct ApiError(StatusCode, String);

impl From<GhError> for ApiError {
    fn from(e: GhError) -> Self {
        let not_found = match &e {
            GhError::NotFound(_) => true,
            GhError::GraphQl(msgs) => msgs
                .iter()
                .any(|m| m.starts_with("Could not resolve to a Repository")),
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

impl From<StoreError> for ApiError {
    fn from(e: StoreError) -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, self.1).into_response()
    }
}
