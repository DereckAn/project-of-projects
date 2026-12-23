//! What a project is and where it stands: README, milestones and repo properties.

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::gh::{self, GhError};

const QUERY: &str = r#"
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    createdAt
    pushedAt
    stargazerCount
    openIssues: issues(states: OPEN) { totalCount }
    closedIssues: issues(states: CLOSED) { totalCount }
    licenseInfo { name }
    repositoryTopics(first: 20) { nodes { topic { name } } }
    languages(first: 10, orderBy: {field: SIZE, direction: DESC}) {
      totalSize
      edges { size node { name color } }
    }
    milestones(first: 100, orderBy: {field: NUMBER, direction: ASC}) {
      nodes {
        title
        description
        url
        state
        dueOn
        openIssues: issues(states: OPEN) { totalCount }
        closedIssues: issues(states: CLOSED) { totalCount }
      }
    }
  }
}"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectOverview {
    /// The README as HTML, rendered and sanitized by GitHub; None if there isn't one.
    /// Its relative links and images are relative to the README's folder in the repo,
    /// which is in the outer element's `data-path`.
    pub readme_html: Option<String>,
    /// Open and closed, in the order they were created.
    pub milestones: Vec<Milestone>,
    /// Most commits first (the top 30).
    pub contributors: Vec<Contributor>,
    pub topics: Vec<String>,
    /// Largest first (the top 10).
    pub languages: Vec<Language>,
    pub stars: u32,
    /// e.g. `MIT License`.
    pub license: Option<String>,
    pub created_at: String,
    /// None if nothing was ever pushed.
    pub pushed_at: Option<String>,
    pub open_issues: u32,
    pub closed_issues: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Milestone {
    pub title: String,
    pub description: Option<String>,
    pub url: String,
    /// OPEN or CLOSED.
    pub state: String,
    pub due_on: Option<String>,
    pub open_issues: u32,
    pub closed_issues: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct Contributor {
    pub login: String,
    pub avatar_url: String,
    /// Commits on the default branch.
    pub contributions: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Language {
    pub name: String,
    /// `#rrggbb`; None for languages GitHub has no color for.
    pub color: Option<String>,
    /// Share of the repo's code, 0 to 100.
    pub percent: f64,
}

/// The overview of `repo` (`owner/name`).
pub async fn overview(repo: &str) -> Result<ProjectOverview, GhError> {
    #[derive(Deserialize)]
    struct Data {
        repository: Repository,
    }
    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    let contributors = format!("repos/{repo}/contributors?per_page=30");
    let (data, contributors, readme) = tokio::try_join!(
        gh::graphql::<Data>(QUERY, json!({ "owner": owner, "name": name })),
        // Empty body, so None, for an empty repo.
        gh::rest::<Option<Vec<Contributor>>>(&contributors),
        readme(repo),
    )?;
    Ok(build(
        data.repository,
        contributors.unwrap_or_default(),
        readme,
    ))
}

async fn readme(repo: &str) -> Result<Option<String>, GhError> {
    match gh::rest_text(
        &format!("repos/{repo}/readme"),
        "application/vnd.github.html",
    )
    .await
    {
        Ok(html) => Ok(Some(html)),
        Err(GhError::NotFound(_)) => Ok(None),
        Err(e) => Err(e),
    }
}

fn build(
    r: Repository,
    contributors: Vec<Contributor>,
    readme_html: Option<String>,
) -> ProjectOverview {
    let total = r.languages.total_size as f64;
    ProjectOverview {
        readme_html,
        milestones: r
            .milestones
            .nodes
            .into_iter()
            .map(|m| Milestone {
                title: m.title,
                description: m.description,
                url: m.url,
                state: m.state,
                due_on: m.due_on,
                open_issues: m.open_issues.total_count,
                closed_issues: m.closed_issues.total_count,
            })
            .collect(),
        contributors,
        topics: r
            .repository_topics
            .nodes
            .into_iter()
            .map(|t| t.topic.name)
            .collect(),
        languages: r
            .languages
            .edges
            .into_iter()
            .map(|e| Language {
                name: e.node.name,
                color: e.node.color,
                // One decimal.
                percent: (e.size as f64 / total * 1000.0).round() / 10.0,
            })
            .collect(),
        stars: r.stargazer_count,
        license: r.license_info.map(|l| l.name),
        created_at: r.created_at,
        pushed_at: r.pushed_at,
        open_issues: r.open_issues.total_count,
        closed_issues: r.closed_issues.total_count,
    }
}

// The query's response shape.

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    created_at: String,
    pushed_at: Option<String>,
    stargazer_count: u32,
    open_issues: Count,
    closed_issues: Count,
    license_info: Option<Named>,
    repository_topics: Nodes<Topic>,
    languages: Languages,
    milestones: Nodes<RawMilestone>,
}

#[derive(Deserialize)]
struct Nodes<T> {
    nodes: Vec<T>,
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
struct Topic {
    topic: Named,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Languages {
    total_size: u64,
    edges: Vec<LanguageEdge>,
}

#[derive(Deserialize)]
struct LanguageEdge {
    size: u64,
    node: RawLanguage,
}

#[derive(Deserialize)]
struct RawLanguage {
    name: String,
    color: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMilestone {
    title: String,
    description: Option<String>,
    url: String,
    state: String,
    due_on: Option<String>,
    open_issues: Count,
    closed_issues: Count,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Count {
    total_count: u32,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flattens_properties_and_milestones() {
        let raw: Repository = serde_json::from_value(json!({
            "createdAt": "c", "pushedAt": null, "stargazerCount": 3,
            "openIssues": { "totalCount": 2 }, "closedIssues": { "totalCount": 5 },
            "licenseInfo": { "name": "MIT License" },
            "repositoryTopics": { "nodes": [{ "topic": { "name": "rust" } }] },
            "languages": { "totalSize": 300, "edges": [
                { "size": 200, "node": { "name": "Rust", "color": "#dea584" } },
                { "size": 100, "node": { "name": "Odd", "color": null } }
            ] },
            "milestones": { "nodes": [{
                "title": "M1", "description": null, "url": "u", "state": "OPEN", "dueOn": "d",
                "openIssues": { "totalCount": 1 }, "closedIssues": { "totalCount": 4 }
            }] }
        }))
        .unwrap();
        let contributor = json!([{ "login": "me", "avatar_url": "a", "contributions": 9 }]);
        let o = build(raw, serde_json::from_value(contributor).unwrap(), None);
        let v = serde_json::to_value(o).unwrap();
        assert_eq!(v["languages"][0]["percent"], 66.7);
        assert_eq!(v["languages"][1]["percent"], 33.3);
        assert_eq!(v["topics"], json!(["rust"]));
        assert_eq!(v["closedIssues"], 5);
        assert_eq!(v["license"], "MIT License");
        assert_eq!(v["contributors"][0]["avatarUrl"], "a");
        assert_eq!(v["milestones"][0]["openIssues"], 1);
        assert_eq!(v["milestones"][0]["closedIssues"], 4);
        assert!(v["readmeHtml"].is_null());
    }
}
