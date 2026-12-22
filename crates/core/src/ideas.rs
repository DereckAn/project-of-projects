//! Ideas are open GitHub issues labeled `idea` in a project's repo.

use serde::{Deserialize, Serialize};
use serde_json::Map;

use crate::gh::{self, GhError};

pub const LABEL: &str = "idea";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Idea {
    /// `owner/name`.
    pub repo: String,
    pub number: u32,
    pub title: String,
    pub body: String,
    pub url: String,
    pub created_at: String,
    pub author: Option<String>,
    pub author_avatar: Option<String>,
}

/// Opens an `idea` issue in `repo` (creating the label first if the repo lacks it).
/// Returns the new issue's number and URL.
pub async fn create(repo: &str, title: &str, body: &str) -> Result<(u32, String), GhError> {
    ensure_label(repo).await?;
    let out = gh::run(
        &[
            "issue", "create", "--repo", repo, "--title", title, "--body", body, "--label", LABEL,
        ],
        b"",
    )
    .await?;
    if !out.status.success() {
        return Err(gh::rest_error(&String::from_utf8_lossy(&out.stderr)));
    }
    // gh prints the new issue's URL, e.g. https://github.com/me/app/issues/12
    let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let number = url
        .rsplit('/')
        .next()
        .and_then(|n| n.parse().ok())
        .ok_or_else(|| GhError::Other(format!("unexpected gh output: {url}")))?;
    // The cached idea and activity lists are now stale.
    gh::clear_cache();
    Ok((number, url))
}

/// Creates the `idea` label; a label that already exists is left as it is.
async fn ensure_label(repo: &str) -> Result<(), GhError> {
    let out = gh::run(
        &[
            "label",
            "create",
            LABEL,
            "--repo",
            repo,
            "--color",
            "fbca04",
            "--description",
            "Idea captured from project-of-projects",
        ],
        b"",
    )
    .await?;
    let stderr = String::from_utf8_lossy(&out.stderr);
    if out.status.success() || stderr.contains("already exists") {
        Ok(())
    } else {
        Err(gh::rest_error(&stderr))
    }
}

/// Open ideas across `repos`, newest first, from one GraphQL query (one alias per repo).
pub async fn list(repos: &[String]) -> Result<Vec<Idea>, GhError> {
    #[derive(Deserialize)]
    struct Repo {
        #[serde(rename = "nameWithOwner")]
        name_with_owner: String,
        issues: Issues,
    }
    #[derive(Deserialize)]
    struct Issues {
        nodes: Vec<Node>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Node {
        number: u32,
        title: String,
        body: String,
        url: String,
        created_at: String,
        author: Option<Login>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Login {
        login: String,
        avatar_url: String,
    }

    let fields = format!(
        "nameWithOwner issues(labels: [\"{LABEL}\"], states: OPEN, first: 50, \
         orderBy: {{field: CREATED_AT, direction: DESC}}) \
         {{ nodes {{ number title body url createdAt author {{ login avatarUrl }} }} }}"
    );
    let data: Vec<Repo> = gh::per_repo(repos, "", &fields, Map::new()).await?;

    let mut ideas = Vec::new();
    for repo in data {
        ideas.extend(repo.issues.nodes.into_iter().map(|n| Idea {
            repo: repo.name_with_owner.clone(),
            number: n.number,
            title: n.title,
            body: n.body,
            url: n.url,
            created_at: n.created_at,
            author_avatar: n.author.as_ref().map(|a| a.avatar_url.clone()),
            author: n.author.map(|a| a.login),
        }));
    }
    ideas.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(ideas)
}
