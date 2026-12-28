//! Issues by status across the selected repos. The status is the Status field of each
//! repo's GitHub Project board (see the Decisions log).

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::activity::raw::{self, Nodes};
use crate::gh::{self, GhError};
use crate::issues::{self, RepoIssue, State};

/// Boards linked to a repo, with their Status field.
pub(crate) const BOARDS: &str = r#"
projectsV2(first: 10) {
  nodes {
    id
    closed
    field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
  }
}"#;

const ISSUE: &str = r#"
number
title
url
createdAt
updatedAt
author { login avatarUrl }
assignees(first: 5) { nodes { login avatarUrl } }
labels(first: 10) { nodes { name color } }
milestone { dueOn }
body
comments { totalCount }
subIssuesSummary { total completed }"#;

pub(crate) const ITEMS: &str = r#"
id
project { id }
fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }"#;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Todo,
    InProgress,
    Done,
}

impl Status {
    /// The option's name on GitHub's boards.
    fn name(self) -> &'static str {
        match self {
            Status::Todo => "Todo",
            Status::InProgress => "In Progress",
            Status::Done => "Done",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    /// Last updated first.
    pub cards: Vec<Card>,
    /// Repos with more open issues than `cards` has.
    pub truncated: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    #[serde(flatten)]
    pub issue: RepoIssue,
    pub status: Status,
    /// Its milestone's due date. A day: only the date part counts.
    pub due_on: Option<String>,
    /// The first line of its description that says something.
    pub summary: Option<String>,
    pub comments: u32,
    pub sub_issues: SubIssues,
    /// Whether the repo has a board; without one, nothing can be In Progress.
    pub has_board: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repo {
    name_with_owner: String,
    projects_v2: Nodes<Project>,
    open: Open,
    closed: Nodes<BoardIssue>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Open {
    total_count: usize,
    nodes: Vec<OpenIssue>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SubIssues {
    pub total: u32,
    pub completed: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BoardIssue {
    #[serde(flatten)]
    issue: raw::Issue,
    milestone: Option<DueOn>,
    body: String,
    comments: Count,
    sub_issues_summary: SubIssues,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Count {
    total_count: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DueOn {
    due_on: Option<String>,
}

#[derive(Deserialize)]
struct OpenIssue {
    #[serde(flatten)]
    issue: BoardIssue,
    #[serde(rename = "projectItems")]
    items: Nodes<Item>,
}

#[derive(Deserialize)]
pub(crate) struct Project {
    id: String,
    closed: bool,
    /// Null without a Status field, `{}` when it isn't a single select.
    field: Option<Field>,
}

#[derive(Deserialize)]
struct Field {
    #[serde(default)]
    id: String,
    #[serde(default)]
    options: Vec<FieldOption>,
}

#[derive(Deserialize)]
struct FieldOption {
    id: String,
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Item {
    id: String,
    project: ProjectId,
    field_value_by_name: Option<FieldValue>,
}

#[derive(Deserialize)]
struct ProjectId {
    id: String,
}

#[derive(Deserialize)]
struct FieldValue {
    name: Option<String>,
}

/// The first open board that has all three statuses.
fn pick(projects: &[Project]) -> Option<(&Project, &Field)> {
    projects.iter().filter(|p| !p.closed).find_map(|p| {
        let field = p.field.as_ref()?;
        [Status::Todo, Status::InProgress, Status::Done]
            .iter()
            .all(|s| option(field, *s).is_some())
            .then_some((p, field))
    })
}

/// The id of the board the statuses come from.
pub(crate) fn board_id(projects: &[Project]) -> Option<&str> {
    pick(projects).map(|(p, _)| p.id.as_str())
}

/// The status of an open issue. Not in progress is Todo, also off the board or reopened
/// from Done.
pub(crate) fn open_status(board: Option<&str>, items: &[Item]) -> Status {
    let in_progress = items.iter().any(|i| {
        let value = i.field_value_by_name.as_ref();
        Some(i.project.id.as_str()) == board
            && value
                .and_then(|v| v.name.as_deref())
                .is_some_and(|n| n.eq_ignore_ascii_case(Status::InProgress.name()))
    });
    if in_progress {
        Status::InProgress
    } else {
        Status::Todo
    }
}

fn option(field: &Field, status: Status) -> Option<&str> {
    let mut options = field.options.iter();
    options
        .find(|o| o.name.eq_ignore_ascii_case(status.name()))
        .map(|o| o.id.as_str())
}

/// Open issues of `repos`, plus the last 10 closed ones of each as Done.
// ponytail: up to 100 open issues per repo; follow pages if a repo outgrows that.
pub async fn board(repos: &[String]) -> Result<Board, GhError> {
    let fields = format!(
        "nameWithOwner {BOARDS}
        open: issues(states: OPEN, first: 100, orderBy: {{field: UPDATED_AT, direction: DESC}}) {{
          totalCount
          nodes {{ {ISSUE} projectItems(first: 5, includeArchived: false) {{ nodes {{ {ITEMS} }} }} }}
        }}
        closed: issues(states: CLOSED, first: 10, orderBy: {{field: UPDATED_AT, direction: DESC}}) {{
          nodes {{ {ISSUE} }}
        }}"
    );
    Ok(build(
        gh::per_repo(repos, "", &fields, Default::default()).await?,
    ))
}

fn build(repos: Vec<Repo>) -> Board {
    let mut cards = Vec::new();
    let mut truncated = Vec::new();
    for r in repos {
        let board = board_id(&r.projects_v2.nodes);
        if r.open.total_count > r.open.nodes.len() {
            truncated.push(r.name_with_owner.clone());
        }
        let mut add = |i: BoardIssue, status| {
            cards.push(Card {
                issue: RepoIssue {
                    repo: r.name_with_owner.clone(),
                    issue: i.issue.into(),
                },
                status,
                due_on: i.milestone.and_then(|m| m.due_on),
                summary: summary(&i.body),
                comments: i.comments.total_count,
                sub_issues: i.sub_issues_summary,
                has_board: board.is_some(),
            })
        };
        for o in r.open.nodes {
            let status = open_status(board, &o.items.nodes);
            add(o.issue, status);
        }
        for issue in r.closed.nodes {
            add(issue, Status::Done);
        }
    }
    cards.sort_by(|a, b| b.issue.issue.updated_at.cmp(&a.issue.issue.updated_at));
    Board { cards, truncated }
}

/// The first line of a Markdown text that isn't a heading, a comment, an image or a rule,
/// without its list or quote marks, bold and code marks. At most 200 characters.
fn summary(body: &str) -> Option<String> {
    let skip = ["#", "<", "![", "---", "```", "|"];
    let marks = ["- [ ] ", "- [x] ", "- ", "* ", "> "];
    let line = body
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !skip.iter().any(|s| l.starts_with(s)))?;
    let line = marks
        .iter()
        .find_map(|m| line.strip_prefix(m))
        .unwrap_or(line);
    Some(
        line.replace("**", "")
            .replace('`', "")
            .chars()
            .take(200)
            .collect(),
    )
}

/// Sets the status of an issue on its repo's board, adding it there first if needed, and
/// closes (Done) or reopens (anything else) the issue to match.
pub async fn set_status(repo: &str, number: u32, status: Status) -> Result<(), GhError> {
    let result = apply_status(repo, number, status).await;
    // Even after an error: some of the steps may have worked.
    gh::clear_cache();
    result
}

async fn apply_status(repo: &str, number: u32, status: Status) -> Result<(), GhError> {
    #[derive(Deserialize)]
    struct Data {
        repository: Repo,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Repo {
        projects_v2: Nodes<Project>,
        issue: Issue,
    }
    #[derive(Deserialize)]
    struct Issue {
        id: String,
        state: String,
        #[serde(rename = "projectItems")]
        items: Nodes<Item>,
    }

    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    let query = format!(
        "query($owner: String!, $name: String!, $number: Int!) {{
          repository(owner: $owner, name: $name) {{
            {BOARDS}
            issue(number: $number) {{
              id
              state
              projectItems(first: 20, includeArchived: false) {{ nodes {{ {ITEMS} }} }}
            }}
          }}
        }}"
    );
    let vars = json!({ "owner": owner, "name": name, "number": number });
    let data: Data = gh::graphql_fresh(&query, vars).await?;
    let issue = data.repository.issue;
    let board = pick(&data.repository.projects_v2.nodes);
    if board.is_none() && status == Status::InProgress {
        return Err(GhError::NotFound(format!(
            "{repo} has no open Project board with Todo, In Progress and Done"
        )));
    }

    // Before the board: a board's own workflow can set the status when an issue closes.
    let state = match status {
        Status::Done => State::Closed,
        _ => State::Open,
    };
    if (issue.state == "CLOSED") != (state == State::Closed) {
        issues::set_state(repo, number, state).await?;
    }

    let Some((project, field)) = board else {
        return Ok(());
    };
    let on_board = issue
        .items
        .nodes
        .into_iter()
        .find(|i| i.project.id == project.id);
    let item = match on_board {
        Some(i) => i.id,
        None => add_item(&project.id, &issue.id).await?,
    };
    gh::graphql_fresh::<Value>(
        "mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
          updateProjectV2ItemFieldValue(input: {
            projectId: $project, itemId: $item, fieldId: $field,
            value: { singleSelectOptionId: $option }
          }) { projectV2Item { id } }
        }",
        json!({ "project": project.id, "item": item, "field": field.id,
                "option": option(field, status) }),
    )
    .await
    .map(drop)
}

/// Puts an issue on a board; returns the new item's id.
async fn add_item(project: &str, issue: &str) -> Result<String, GhError> {
    #[derive(Deserialize)]
    struct Data {
        #[serde(rename = "addProjectV2ItemById")]
        added: Added,
    }
    #[derive(Deserialize)]
    struct Added {
        item: ProjectId,
    }
    let data: Data = gh::graphql_fresh(
        "mutation($project: ID!, $issue: ID!) {
          addProjectV2ItemById(input: { projectId: $project, contentId: $issue }) { item { id } }
        }",
        json!({ "project": project, "issue": issue }),
    )
    .await?;
    Ok(data.added.item.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_issues_into_statuses() {
        let issue = |n: u32| {
            json!({ "number": n, "title": "t", "url": "u", "createdAt": "c",
                    "updatedAt": n.to_string(), "author": null,
                    "assignees": { "nodes": [] }, "labels": { "nodes": [] },
                    "milestone": { "dueOn": "2026-12-31" }, "body": "## Goal\nShip it",
                    "comments": { "totalCount": 3 },
                    "subIssuesSummary": { "total": 4, "completed": 1 } })
        };
        let open = |n: u32, items: Value| {
            let mut i = issue(n);
            i["projectItems"] = json!({ "nodes": items });
            i
        };
        let item = |project: &str, status: &str| {
            json!({ "id": "i", "project": { "id": project },
                    "fieldValueByName": { "name": status } })
        };
        let project = |id: &str, closed: bool, options: &[&str]| {
            let options: Vec<Value> = options
                .iter()
                .map(|o| json!({ "id": o, "name": o }))
                .collect();
            json!({ "id": id, "closed": closed, "field": { "id": "f", "options": options } })
        };
        let all = ["Todo", "In progress", "Done"];
        let repos: Vec<Repo> = serde_json::from_value(json!([
            {
                "nameWithOwner": "me/app",
                "projectsV2": { "nodes": [
                    { "id": "none", "closed": false, "field": null },
                    { "id": "text", "closed": false, "field": {} },
                    project("old", true, &all),
                    project("other", false, &["New", "Done"]),
                    project("p", false, &all),
                ] },
                "open": { "totalCount": 120, "nodes": [
                    open(1, json!([])),
                    open(2, json!([item("p", "In Progress")])),
                    open(3, json!([item("p", "Done")])),
                    open(4, json!([item("old", "In Progress")])),
                    open(5, json!([{ "id": "i", "project": { "id": "p" }, "fieldValueByName": null }])),
                ] },
                "closed": { "nodes": [issue(6)] }
            },
            {
                "nameWithOwner": "me/bare",
                "projectsV2": { "nodes": [] },
                "open": { "totalCount": 1, "nodes": [open(7, json!([]))] },
                "closed": { "nodes": [] }
            }
        ]))
        .unwrap();

        let board = serde_json::to_value(build(repos)).unwrap();
        let got: Vec<Value> = board["cards"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| json!([c["number"], c["repo"], c["status"], c["hasBoard"]]))
            .collect();
        assert_eq!(
            got,
            [
                json!([7, "me/bare", "todo", false]),
                json!([6, "me/app", "done", true]),
                json!([5, "me/app", "todo", true]),
                json!([4, "me/app", "todo", true]),
                json!([3, "me/app", "todo", true]),
                json!([2, "me/app", "in-progress", true]),
                json!([1, "me/app", "todo", true]),
            ]
        );
        let card = &board["cards"][0];
        assert_eq!(card["dueOn"], "2026-12-31");
        assert_eq!(card["summary"], "Ship it");
        assert_eq!(card["comments"], 3);
        assert_eq!(card["subIssues"], json!({ "total": 4, "completed": 1 }));
        assert_eq!(board["truncated"], json!(["me/app"]));
    }

    #[test]
    fn summary_is_the_first_line_that_says_something() {
        let of = |body| summary(body).unwrap_or_default();
        assert_eq!(
            of("## Goal\r\n\r\nSee **every** `repo`.\nMore"),
            "See every repo."
        );
        assert_eq!(
            of("<!-- template -->\n![shot](a.png)\n- [ ] First task"),
            "First task"
        );
        assert_eq!(of(&"é".repeat(300)).chars().count(), 200);
        assert_eq!(summary("# Only a title\n\n---"), None);
    }
}
