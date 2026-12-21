//! Local dashboard server: JSON API under /api, the built web/ app everywhere else.

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use pop_core::gh::{self, GhError};
use tower_http::services::{ServeDir, ServeFile};

#[tokio::main]
async fn main() {
    let port: u16 = match std::env::var("POP_PORT") {
        Ok(p) => p.parse().expect("POP_PORT must be a port number"),
        Err(_) => 4321,
    };

    // Run from the repo root (as `cargo run -p server` does). Unknown paths get
    // index.html so the React app can handle its own routes.
    let web = ServeDir::new("web/dist").fallback(ServeFile::new("web/dist/index.html"));
    if !std::path::Path::new("web/dist/index.html").exists() {
        eprintln!("warning: web/dist not found; run `npm run build` in web/");
    }

    let app = Router::new()
        .route("/api/repos", get(repos))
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

async fn repos() -> Result<Json<Vec<String>>, ApiError> {
    Ok(Json(gh::repo_names().await?))
}

struct ApiError(GhError);

impl From<GhError> for ApiError {
    fn from(e: GhError) -> Self {
        Self(e)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (StatusCode::BAD_GATEWAY, self.0.to_string()).into_response()
    }
}
