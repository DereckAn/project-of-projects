//! MCP server over stdio: lets Claude read the selected projects and add ideas.
//! Stdout carries the protocol, so nothing else may print there.

use std::fmt::Display;

use pop_core::{activity, gh, ideas, overview, store};
use rmcp::handler::server::wrapper::Parameters;
use rmcp::{ServiceExt, schemars, tool, tool_router, transport};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

struct Pop;

#[derive(Deserialize, schemars::JsonSchema)]
struct RepoArgs {
    /// The project's GitHub repo as `owner/name`.
    repo: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ListIdeasArgs {
    /// Only this project, as `owner/name`. Leave out for every selected project.
    repo: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct AddIdeaArgs {
    /// The project's GitHub repo as `owner/name`.
    repo: String,
    /// One line that says what the idea is.
    title: String,
    /// Details in Markdown.
    #[serde(default)]
    body: String,
}

/// What a tool answers: JSON text, or a message for Claude about what went wrong.
type Answer = Result<String, String>;

#[tool_router(server_handler)]
impl Pop {
    /// The projects the user selected in their project-of-projects dashboard, pinned first.
    /// For each: open issues (ideas included), open ideas, open pull requests, commits in
    /// the last 7 days, and the default branch's CI state. Start here to learn which repos
    /// there are or how they're all doing.
    #[tool(annotations(title = "List projects", read_only_hint = true))]
    async fn list_projects(&self) -> Answer {
        let mut projects = selected()?;
        projects.sort_by_key(|p| !p.pinned);
        let repos: Vec<String> = projects.iter().map(|p| p.repo.clone()).collect();
        let numbers = overview::overview(&repos).await.map_err(text)?.projects;
        answer(&numbers)
    }

    /// One project in detail: description, metadata, the last 20 commits, open issues,
    /// ideas and pull requests (with review and CI state), and the latest releases.
    #[tool(annotations(title = "Project activity", read_only_hint = true))]
    async fn project_activity(&self, Parameters(args): Parameters<RepoArgs>) -> Answer {
        answer(&activity::activity(repo(&args.repo)?).await.map_err(text)?)
    }

    /// Open ideas, newest first. An idea is a GitHub issue labeled `idea`.
    #[tool(annotations(title = "List ideas", read_only_hint = true))]
    async fn list_ideas(&self, Parameters(args): Parameters<ListIdeasArgs>) -> Answer {
        let repos = match args.repo {
            Some(r) => vec![repo(&r)?.to_string()],
            None => selected()?.into_iter().map(|p| p.repo).collect(),
        };
        answer(&ideas::list(&repos).await.map_err(text)?)
    }

    /// Saves an idea for a project by opening a GitHub issue labeled `idea`; returns its
    /// number and URL. In a public repo everyone can read it.
    #[tool(annotations(
        title = "Add an idea",
        read_only_hint = false,
        destructive_hint = false,
        idempotent_hint = false
    ))]
    async fn add_idea(&self, Parameters(args): Parameters<AddIdeaArgs>) -> Answer {
        let title = args.title.trim();
        if title.is_empty() {
            return Err("title is required".into());
        }
        let created = ideas::create(repo(&args.repo)?, title, args.body.trim());
        answer(&created.await.map_err(text)?)
    }

    /// Whether a repo has valid project metadata (`.project-metadata.mdx`), which it needs
    /// before it can be selected in the dashboard. If not, says why and how to fix it.
    #[tool(annotations(title = "Check a repo is initialized", read_only_hint = true))]
    async fn check_initialized(&self, Parameters(args): Parameters<RepoArgs>) -> Answer {
        let repo = repo(&args.repo)?;
        answer(&match gh::metadata(repo).await.map_err(text)? {
            Ok(_) => json!({ "initialized": true }),
            Err(e) => json!({ "initialized": false, "reason": e.to_string() }),
        })
    }
}

fn text(e: impl Display) -> String {
    e.to_string()
}

/// The selected projects; an error that names the file when there are none, since the
/// usual cause is a `POP_DATA_DIR` that points somewhere else.
fn selected() -> Result<Vec<store::Project>, String> {
    let path = store::path();
    let projects = store::load(&path).map_err(text)?;
    if projects.is_empty() {
        return Err(format!(
            "no projects are selected in {}. Select some on the dashboard's Projects page, \
             or point POP_DATA_DIR at the folder with projects.toml",
            path.display()
        ));
    }
    Ok(projects)
}

/// `name` if it is exactly `owner/name`. Strict, because it ends up in API paths and in
/// `gh --repo`, which also takes `host/owner/name`.
fn repo(name: &str) -> Result<&str, String> {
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

fn answer(value: &impl Serialize) -> Answer {
    let mut value = serde_json::to_value(value).map_err(text)?;
    slim(&mut value);
    Ok(value.to_string())
}

/// Drops what only a page needs (avatars, colors) and empty fields, to save context.
fn slim(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.retain(|key, v| {
                !v.is_null() && !matches!(key.as_str(), "authorAvatar" | "avatarUrl" | "color")
            });
            map.values_mut().for_each(slim);
        }
        Value::Array(items) => items.iter_mut().for_each(slim),
        _ => {}
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    Pop.serve(transport::stdio()).await?.waiting().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repo_names() {
        for ok in ["me/app", "me-1/my_app.js", "me/.github"] {
            assert!(repo(ok).is_ok(), "{ok}");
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
            assert!(repo(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn slims_nested_values() {
        let mut v = json!({
            "title": "t", "authorAvatar": "a", "ci": null,
            "labels": [{ "name": "bug", "color": "f00" }]
        });
        slim(&mut v);
        assert_eq!(v, json!({ "title": "t", "labels": [{ "name": "bug" }] }));
    }
}
