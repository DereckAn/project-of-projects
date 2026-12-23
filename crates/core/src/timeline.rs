//! Milestones and releases of the selected repos, for a shared time axis.

use serde::{Deserialize, Serialize};

use crate::activity::raw::Nodes;
use crate::gh::{self, GhError};

// ponytail: the last 50 of each per repo; follow pages if a repo needs more history.
const FIELDS: &str = r#"
nameWithOwner
milestones(first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
  nodes {
    number
    title
    url
    state
    createdAt
    dueOn
    closedAt
    openIssues: issues(states: OPEN) { totalCount }
    closedIssues: issues(states: CLOSED) { totalCount }
  }
}
releases(first: 50, orderBy: {field: CREATED_AT, direction: DESC}) {
  nodes { tagName url publishedAt isDraft }
}"#;

#[derive(Debug, Clone, Serialize)]
pub struct Project {
    /// `owner/name`.
    pub repo: String,
    /// By due date, the ones without it last; then by number.
    pub milestones: Vec<Milestone>,
    /// Published ones, newest first.
    pub releases: Vec<Release>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Milestone {
    pub title: String,
    pub url: String,
    /// OPEN or CLOSED.
    pub state: String,
    pub created_at: String,
    /// A day: only the date part counts, in any time zone.
    pub due_on: Option<String>,
    pub closed_at: Option<String>,
    pub open_issues: u32,
    pub closed_issues: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub tag: String,
    pub url: String,
    pub published_at: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawProject {
    name_with_owner: String,
    milestones: Nodes<RawMilestone>,
    releases: Nodes<RawRelease>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMilestone {
    number: u32,
    title: String,
    url: String,
    state: String,
    created_at: String,
    due_on: Option<String>,
    closed_at: Option<String>,
    open_issues: Count,
    closed_issues: Count,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Count {
    total_count: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRelease {
    tag_name: String,
    url: String,
    published_at: Option<String>,
    is_draft: bool,
}

/// Every one of `repos`, in the order given, also those with nothing to show.
pub async fn timeline(repos: &[String]) -> Result<Vec<Project>, GhError> {
    let raw: Vec<RawProject> = gh::per_repo(repos, "", FIELDS, Default::default()).await?;
    Ok(raw.into_iter().map(build).collect())
}

fn build(r: RawProject) -> Project {
    let mut milestones = r.milestones.nodes;
    milestones.sort_by(|a, b| {
        (a.due_on.is_none(), &a.due_on, a.number).cmp(&(b.due_on.is_none(), &b.due_on, b.number))
    });
    Project {
        repo: r.name_with_owner,
        milestones: milestones
            .into_iter()
            .map(|m| Milestone {
                title: m.title,
                url: m.url,
                state: m.state,
                created_at: m.created_at,
                due_on: m.due_on,
                closed_at: m.closed_at,
                open_issues: m.open_issues.total_count,
                closed_issues: m.closed_issues.total_count,
            })
            .collect(),
        releases: r
            .releases
            .nodes
            .into_iter()
            .filter(|r| !r.is_draft)
            .filter_map(|r| {
                Some(Release {
                    tag: r.tag_name,
                    url: r.url,
                    published_at: r.published_at?,
                })
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn sorts_milestones_and_drops_drafts() {
        let milestone = |title: &str, number: u32, due: Option<&str>| {
            json!({ "number": number, "title": title, "url": "u", "state": "OPEN", "createdAt": "c",
                    "dueOn": due, "closedAt": null,
                    "openIssues": { "totalCount": 1 }, "closedIssues": { "totalCount": 2 } })
        };
        let raw = serde_json::from_value(json!({
            "nameWithOwner": "me/app",
            "milestones": { "nodes": [
                milestone("undated, newer", 4, None),
                milestone("undated", 3, None),
                milestone("due later", 1, Some("2026-09")),
                milestone("due first", 2, Some("2026-05"))
            ] },
            "releases": { "nodes": [
                { "tagName": "v2", "url": "u", "publishedAt": null, "isDraft": true },
                { "tagName": "v1", "url": "u", "publishedAt": "p", "isDraft": false }
            ] }
        }))
        .unwrap();
        let v = serde_json::to_value(build(raw)).unwrap();
        let titles: Vec<_> = v["milestones"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| &m["title"])
            .collect();
        assert_eq!(
            titles,
            ["due first", "due later", "undated", "undated, newer"]
        );
        assert_eq!(v["milestones"][0]["closedIssues"], 2);
        assert_eq!(
            v["releases"],
            json!([{ "tag": "v1", "url": "u", "publishedAt": "p" }])
        );
    }
}
