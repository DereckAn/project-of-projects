//! Milestones, releases and issues of the selected repos, for a shared time axis.

use serde::{Deserialize, Serialize};

use crate::activity::{Person, raw::Nodes};
use crate::board::{self, Status};
use crate::gh::{self, GhError};

const ISSUE: &str = "
number
title
createdAt
closedAt
milestone { dueOn }
assignees(first: 5) { nodes { login avatarUrl } }";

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
#[serde(rename_all = "camelCase")]
pub struct Project {
    /// `owner/name`.
    pub repo: String,
    /// By due date, the ones without it last; then by number.
    pub milestones: Vec<Milestone>,
    /// Published ones, newest first.
    pub releases: Vec<Release>,
    /// In progress, then todo, oldest first; then done, last closed first. Up to 100 open
    /// and 100 closed ones, the last updated.
    pub issues: Vec<Issue>,
    /// How many there are in all, also those not in `issues`.
    pub open_issues: u32,
    pub closed_issues: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub number: u32,
    pub title: String,
    pub status: Status,
    pub created_at: String,
    pub closed_at: Option<String>,
    /// Its milestone's due date. A day: only the date part counts.
    pub due_on: Option<String>,
    pub assignees: Vec<Person>,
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
    projects_v2: Nodes<board::Project>,
    open: RawIssues,
    closed: RawIssues,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawIssues {
    total_count: u32,
    nodes: Vec<RawIssue>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawIssue {
    number: u32,
    title: String,
    created_at: String,
    closed_at: Option<String>,
    milestone: Option<DueOn>,
    assignees: Nodes<Person>,
    /// Only asked for open issues.
    project_items: Option<Nodes<board::Item>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DueOn {
    due_on: Option<String>,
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
    let fields = format!(
        "{FIELDS} {boards}
        open: issues(states: OPEN, first: 100, orderBy: {{field: UPDATED_AT, direction: DESC}}) {{
          totalCount
          nodes {{ {ISSUE} projectItems(first: 5, includeArchived: false) {{ nodes {{ {items} }} }} }}
        }}
        closed: issues(states: CLOSED, first: 100, orderBy: {{field: UPDATED_AT, direction: DESC}}) {{
          totalCount
          nodes {{ {ISSUE} }}
        }}",
        boards = board::BOARDS,
        items = board::ITEMS,
    );
    let raw: Vec<RawProject> = gh::per_repo(repos, "", &fields, Default::default()).await?;
    Ok(raw.into_iter().map(build).collect())
}

fn build(r: RawProject) -> Project {
    let mut milestones = r.milestones.nodes;
    milestones.sort_by(|a, b| {
        (a.due_on.is_none(), &a.due_on, a.number).cmp(&(b.due_on.is_none(), &b.due_on, b.number))
    });
    let board = board::board_id(&r.projects_v2.nodes);
    let mut issues: Vec<Issue> = r
        .open
        .nodes
        .into_iter()
        .map(|i| {
            let items = i.project_items.as_ref().map_or(&[][..], |p| &p.nodes);
            let status = board::open_status(board, items);
            issue(i, status)
        })
        .collect();
    issues.sort_by(|a, b| {
        (a.status != Status::InProgress, &a.created_at)
            .cmp(&(b.status != Status::InProgress, &b.created_at))
    });
    let mut done: Vec<Issue> = r
        .closed
        .nodes
        .into_iter()
        .map(|i| issue(i, Status::Done))
        .collect();
    done.sort_by(|a, b| b.closed_at.cmp(&a.closed_at));
    issues.append(&mut done);
    Project {
        repo: r.name_with_owner,
        issues,
        open_issues: r.open.total_count,
        closed_issues: r.closed.total_count,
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

fn issue(i: RawIssue, status: Status) -> Issue {
    Issue {
        number: i.number,
        title: i.title,
        status,
        created_at: i.created_at,
        closed_at: i.closed_at,
        due_on: i.milestone.and_then(|m| m.due_on),
        assignees: i.assignees.nodes,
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
            ] },
            "projectsV2": { "nodes": [] },
            "open": { "totalCount": 0, "nodes": [] },
            "closed": { "totalCount": 0, "nodes": [] }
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

    #[test]
    fn orders_issues_by_status_and_date() {
        let issue = |number: u32, created: &str, closed: Option<&str>, due: Option<&str>| {
            json!({ "number": number, "title": "t", "createdAt": created, "closedAt": closed,
                    "milestone": due.map(|d| json!({ "dueOn": d })), "assignees": { "nodes": [] } })
        };
        let mut started = issue(3, "2026-03", None, None);
        started["projectItems"] = json!({ "nodes": [
            { "id": "i", "project": { "id": "b" }, "fieldValueByName": { "name": "In Progress" } }
        ] });
        let options = ["Todo", "In Progress", "Done"].map(|o| json!({ "id": o, "name": o }));
        let raw = serde_json::from_value(json!({
            "nameWithOwner": "me/app",
            "milestones": { "nodes": [] },
            "releases": { "nodes": [] },
            "projectsV2": { "nodes": [
                { "id": "b", "closed": false, "field": { "id": "f", "options": options } }
            ] },
            "open": { "totalCount": 120, "nodes": [
                issue(2, "2026-02", None, None),
                issue(1, "2026-01", None, Some("2026-09")),
                started
            ] },
            "closed": { "totalCount": 2, "nodes": [
                issue(4, "2026-01", Some("2026-02"), None),
                issue(5, "2026-01", Some("2026-04"), None)
            ] }
        }))
        .unwrap();
        let v = serde_json::to_value(build(raw)).unwrap();
        let got: Vec<_> = v["issues"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| json!([i["number"], i["status"], i["dueOn"]]))
            .collect();
        assert_eq!(
            got,
            [
                json!([3, "in-progress", null]),
                json!([1, "todo", "2026-09"]),
                json!([2, "todo", null]),
                json!([5, "done", null]),
                json!([4, "done", null]),
            ]
        );
        assert_eq!(v["openIssues"], 120);
    }
}
