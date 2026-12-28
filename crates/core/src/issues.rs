//! Issues: search across the selected repos, and everything about one issue.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};

use crate::activity::{Issue, Label, Person, raw};
use crate::board::{self, Status};
use crate::gh::{self, GhError};

const SEARCH: &str = r#"
query($query: String!, $cursor: String) {
  search(type: ISSUE, query: $query, first: 100, after: $cursor) {
    nodes {
      ... on Issue {
        repository { nameWithOwner }
        number
        title
        url
        createdAt
        updatedAt
        author { login avatarUrl }
        assignees(first: 5) { nodes { login avatarUrl } }
        labels(first: 10) { nodes { name color } }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}"#;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    name_with_owner: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageInfo {
    pub has_next_page: bool,
    pub end_cursor: Option<String>,
}

/// Which open issues to return; "me" is the logged-in `gh` user.
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Filter {
    #[default]
    All,
    /// Assigned to me.
    Assigned,
    /// Created by me.
    Created,
    /// Mentions me.
    Mentions,
}

#[derive(Debug, Clone, Serialize)]
pub struct RepoIssue {
    /// `owner/name`.
    pub repo: String,
    #[serde(flatten)]
    pub issue: Issue,
}

/// Open issues of `repos` (ideas included), last updated first. GitHub's search returns
/// at most 1000 results.
pub async fn search(repos: &[String], filter: Filter) -> Result<Vec<RepoIssue>, GhError> {
    #[derive(Deserialize)]
    struct Data {
        search: Page,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Page {
        nodes: Vec<Hit>,
        page_info: PageInfo,
    }
    #[derive(Deserialize)]
    struct Hit {
        repository: Repository,
        #[serde(flatten)]
        issue: raw::Issue,
    }

    let mut out = Vec::new();
    // Without a `repo:` the search would cover all of GitHub.
    if repos.is_empty() {
        return Ok(out);
    }
    let query = search_query(repos, filter);
    let mut cursor: Option<String> = None;
    loop {
        let data: Data = gh::graphql(SEARCH, json!({ "query": query, "cursor": cursor })).await?;
        out.extend(data.search.nodes.into_iter().map(|h| RepoIssue {
            repo: h.repository.name_with_owner,
            issue: h.issue.into(),
        }));
        if !data.search.page_info.has_next_page {
            return Ok(out);
        }
        cursor = data.search.page_info.end_cursor;
    }
}

/// Repeated `repo:` qualifiers mean "any of these", without the limit on `OR`s.
fn search_query(repos: &[String], filter: Filter) -> String {
    let mut q = "is:issue is:open sort:updated-desc".to_string();
    q += match filter {
        Filter::All => "",
        Filter::Assigned => " assignee:@me",
        Filter::Created => " author:@me",
        Filter::Mentions => " mentions:@me",
    };
    for repo in repos {
        q += &format!(" repo:{repo}");
    }
    q
}

/// Event types that show on the issue page. Left out: project board moves, sub-issue
/// links (listed on their own), subscriptions and other noise.
const DETAIL: &str = r#"
query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    ...boards
    issue(number: $number) {
      number
      title
      url
      createdAt
      updatedAt
      author { login avatarUrl }
      assignees(first: 20) { nodes { login avatarUrl } }
      labels(first: 100) { nodes { name color } }
      state
      stateReason
      closedAt
      bodyHTML
      milestone { number title url dueOn }
      parent { ...link }
      ...onBoards
      subIssues(first: 100) {
        nodes { ...link ...onBoards assignees(first: 5) { nodes { login avatarUrl } } }
      }
      timelineItems(first: 100, after: $cursor, itemTypes: [
        ISSUE_COMMENT, CLOSED_EVENT, REOPENED_EVENT, LABELED_EVENT, UNLABELED_EVENT,
        ASSIGNED_EVENT, UNASSIGNED_EVENT, MILESTONED_EVENT, DEMILESTONED_EVENT,
        RENAMED_TITLE_EVENT, CROSS_REFERENCED_EVENT
      ]) {
        nodes { ...event }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}
"#;

/// The `event` and `link` fragments, for issues and pull requests.
pub(crate) const FRAGMENTS: &str = r#"
fragment event on Node {
  kind: __typename
  ... on IssueComment { createdAt actor: author { ...who } bodyHTML url }
  ... on ClosedEvent { createdAt actor { ...who } stateReason }
  ... on ReopenedEvent { createdAt actor { ...who } }
  ... on LabeledEvent { createdAt actor { ...who } label { name color } }
  ... on UnlabeledEvent { createdAt actor { ...who } label { name color } }
  ... on AssignedEvent { createdAt actor { ...who } assignee { ...who } }
  ... on UnassignedEvent { createdAt actor { ...who } assignee { ...who } }
  ... on MilestonedEvent { createdAt actor { ...who } milestoneTitle }
  ... on DemilestonedEvent { createdAt actor { ...who } milestoneTitle }
  ... on RenamedTitleEvent { createdAt actor { ...who } previousTitle currentTitle }
  ... on CrossReferencedEvent {
    createdAt
    actor { ...who }
    source {
      kind: __typename
      ... on Issue { number title url repository { nameWithOwner } }
      ... on PullRequest { number title url repository { nameWithOwner } }
    }
  }
  ... on PullRequestReview {
    createdAt
    actor: author { ...who }
    state
    bodyHTML
    url
    comments(first: 50) { nodes { path line bodyHTML url } }
  }
  ... on ReviewRequestedEvent {
    createdAt
    actor { ...who }
    reviewer: requestedReviewer { ... on Actor { login } ... on Team { login: name } }
  }
  ... on MergedEvent { createdAt actor { ...who } }
  ... on ReadyForReviewEvent { createdAt actor { ...who } }
  ... on ConvertToDraftEvent { createdAt actor { ...who } }
  ... on HeadRefForcePushedEvent { createdAt actor { ...who } }
}
fragment who on Actor { login avatarUrl }
fragment link on Issue { number title url state repository { nameWithOwner } }"#;

/// One issue with its comments, events and sub-issues.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueDetail {
    #[serde(flatten)]
    pub issue: Issue,
    pub status: Status,
    /// OPEN or CLOSED.
    pub state: String,
    /// COMPLETED, NOT_PLANNED, DUPLICATE, REOPENED, or None.
    pub state_reason: Option<String>,
    pub closed_at: Option<String>,
    /// The Markdown body as HTML, rendered and sanitized by GitHub.
    pub body_html: String,
    pub milestone: Option<Milestone>,
    pub parent: Option<IssueLink>,
    pub sub_issues: Vec<SubIssue>,
    /// Comments and events, oldest first.
    pub timeline: Vec<TimelineItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Milestone {
    pub number: u32,
    pub title: String,
    pub url: String,
    pub due_on: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IssueLink {
    /// `owner/name`; it can be another repo.
    #[serde(rename(deserialize = "repository"), deserialize_with = "repo_name")]
    pub repo: String,
    pub number: u32,
    pub title: String,
    pub url: String,
    /// OPEN or CLOSED.
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SubIssue {
    #[serde(flatten)]
    pub link: IssueLink,
    pub status: Status,
    pub assignees: Vec<Person>,
}

/// The issue or pull request that mentioned this issue.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Reference {
    /// Issue or PullRequest.
    pub kind: String,
    #[serde(rename(deserialize = "repository"), deserialize_with = "repo_name")]
    pub repo: String,
    pub number: u32,
    pub title: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineItem {
    /// None when the account was deleted.
    pub actor: Option<Person>,
    pub created_at: String,
    #[serde(flatten)]
    pub event: Event,
}

/// Read from GraphQL by type name, sent to the UI with a short `kind`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all_fields = "camelCase")]
pub enum Event {
    #[serde(rename(deserialize = "IssueComment", serialize = "comment"))]
    Comment {
        #[serde(rename(deserialize = "bodyHTML"))]
        body_html: String,
        url: String,
    },
    #[serde(rename(deserialize = "ClosedEvent", serialize = "closed"))]
    Closed { state_reason: Option<String> },
    #[serde(rename(deserialize = "ReopenedEvent", serialize = "reopened"))]
    Reopened,
    #[serde(rename(deserialize = "LabeledEvent", serialize = "labeled"))]
    Labeled { label: Label },
    #[serde(rename(deserialize = "UnlabeledEvent", serialize = "unlabeled"))]
    Unlabeled { label: Label },
    #[serde(rename(deserialize = "AssignedEvent", serialize = "assigned"))]
    Assigned { assignee: Option<Person> },
    #[serde(rename(deserialize = "UnassignedEvent", serialize = "unassigned"))]
    Unassigned { assignee: Option<Person> },
    #[serde(rename(deserialize = "MilestonedEvent", serialize = "milestoned"))]
    Milestoned { milestone_title: String },
    #[serde(rename(deserialize = "DemilestonedEvent", serialize = "demilestoned"))]
    Demilestoned { milestone_title: String },
    #[serde(rename(deserialize = "RenamedTitleEvent", serialize = "renamed"))]
    Renamed {
        previous_title: String,
        current_title: String,
    },
    #[serde(rename(deserialize = "CrossReferencedEvent", serialize = "referenced"))]
    Referenced { source: Reference },
    // Only on pull requests.
    #[serde(rename(deserialize = "PullRequestReview", serialize = "reviewed"))]
    Reviewed {
        /// APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, or PENDING (my own, not sent).
        state: String,
        #[serde(rename(deserialize = "bodyHTML"))]
        body_html: String,
        url: String,
        #[serde(deserialize_with = "nodes")]
        comments: Vec<ReviewComment>,
    },
    #[serde(rename(deserialize = "ReviewRequestedEvent", serialize = "review-requested"))]
    ReviewRequested { reviewer: Option<Login> },
    #[serde(rename(deserialize = "MergedEvent", serialize = "merged"))]
    Merged,
    #[serde(rename(deserialize = "ReadyForReviewEvent", serialize = "ready"))]
    Ready,
    #[serde(rename(deserialize = "ConvertToDraftEvent", serialize = "drafted"))]
    Drafted,
    #[serde(rename(deserialize = "HeadRefForcePushedEvent", serialize = "force-pushed"))]
    ForcePushed,
}

/// A person or a team.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Login {
    pub login: String,
}

/// A review's comment on a file.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewComment {
    pub path: String,
    /// None when the comment is outdated or about the whole file.
    pub line: Option<u32>,
    #[serde(rename(deserialize = "bodyHTML"))]
    pub body_html: String,
    pub url: String,
}

/// `{ nodes: [...] }` → the list.
fn nodes<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Vec<T>, D::Error> {
    Ok(raw::Nodes::deserialize(d)?.nodes)
}

/// `{ nameWithOwner }` → `owner/name`.
fn repo_name<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(Repository::deserialize(d)?.name_with_owner)
}

#[derive(Deserialize)]
struct RawDetail {
    #[serde(flatten)]
    issue: raw::Issue,
    state: String,
    #[serde(rename = "stateReason")]
    state_reason: Option<String>,
    #[serde(rename = "closedAt")]
    closed_at: Option<String>,
    #[serde(rename = "bodyHTML")]
    body_html: String,
    milestone: Option<Milestone>,
    parent: Option<IssueLink>,
    #[serde(rename = "subIssues")]
    sub_issues: raw::Nodes<RawSubIssue>,
    #[serde(rename = "projectItems")]
    items: raw::Nodes<board::Item>,
    #[serde(rename = "timelineItems")]
    timeline: Timeline,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Timeline {
    pub nodes: Vec<TimelineItem>,
    pub page_info: PageInfo,
}

#[derive(Deserialize)]
struct RawSubIssue {
    #[serde(flatten)]
    link: IssueLink,
    #[serde(rename = "projectItems")]
    items: raw::Nodes<board::Item>,
    assignees: raw::Nodes<Person>,
}

impl RawDetail {
    /// `board` is the id of the repo's board, also for sub-issues that are in another repo.
    fn into_detail(self, board: Option<&str>) -> IssueDetail {
        let r = self;
        let status = |state: &str, items: &[board::Item]| match state {
            "CLOSED" => Status::Done,
            _ => board::open_status(board, items),
        };
        IssueDetail {
            status: status(&r.state, &r.items.nodes),
            issue: r.issue.into(),
            state: r.state,
            state_reason: r.state_reason,
            closed_at: r.closed_at,
            body_html: r.body_html,
            milestone: r.milestone,
            parent: r.parent,
            sub_issues: (r.sub_issues.nodes.into_iter())
                .map(|s| SubIssue {
                    status: status(&s.link.state, &s.items.nodes),
                    link: s.link,
                    assignees: s.assignees.nodes,
                })
                .collect(),
            timeline: r.timeline.nodes,
        }
    }
}

/// Issue `number` of `repo` (`owner/name`), following every page of its timeline.
pub async fn detail(repo: &str, number: u32) -> Result<IssueDetail, GhError> {
    #[derive(Deserialize)]
    struct Data {
        repository: Repo,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Repo {
        projects_v2: raw::Nodes<board::Project>,
        issue: RawDetail,
    }

    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    let query = format!(
        "{DETAIL}{FRAGMENTS}
        fragment boards on Repository {{ {} }}
        fragment onBoards on Issue {{
          projectItems(first: 5, includeArchived: false) {{ nodes {{ {} }} }}
        }}",
        board::BOARDS,
        board::ITEMS
    );
    let page = async |cursor: Option<String>| {
        let vars = json!({ "owner": owner, "name": name, "number": number, "cursor": cursor });
        let data: Data = gh::graphql(&query, vars).await?;
        Ok::<_, GhError>(data.repository)
    };
    let repository = page(None).await?;
    let mut raw = repository.issue;
    while raw.timeline.page_info.has_next_page {
        let next = page(raw.timeline.page_info.end_cursor.take()).await?.issue;
        raw.timeline.nodes.extend(next.timeline.nodes);
        raw.timeline.page_info = next.timeline.page_info;
    }
    Ok(raw.into_detail(board::board_id(&repository.projects_v2.nodes)))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewIssue {
    pub number: u32,
    #[serde(rename(deserialize = "html_url"))]
    pub url: String,
}

/// Opens an issue in `repo`; `body` is Markdown.
pub async fn create(
    repo: &str,
    title: &str,
    body: &str,
    labels: &[String],
) -> Result<NewIssue, GhError> {
    let issue = json!({ "title": title, "body": body, "labels": labels });
    let out = gh::send("POST", &format!("repos/{repo}/issues"), Some(issue)).await?;
    serde_json::from_slice(&out).map_err(|e| GhError::Other(format!("unexpected response: {e}")))
}

/// The labels of `repo`, by name (the first 100).
pub async fn labels(repo: &str) -> Result<Vec<Label>, GhError> {
    #[derive(Deserialize)]
    struct Repo {
        labels: raw::Nodes<Label>,
    }
    let fields =
        "labels(first: 100, orderBy: {field: NAME, direction: ASC}) { nodes { name color } }";
    let repos = [repo.to_string()];
    let data: Vec<Repo> = gh::per_repo(&repos, "", fields, Default::default()).await?;
    Ok(data.into_iter().flat_map(|r| r.labels.nodes).collect())
}

/// Comments on an issue; `body` is Markdown.
pub async fn comment(repo: &str, number: u32, body: &str) -> Result<(), GhError> {
    let path = format!("repos/{repo}/issues/{number}/comments");
    gh::write("POST", &path, Some(json!({ "body": body }))).await
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Open,
    /// Closed as completed.
    Closed,
}

/// What an issue of a repo can be given.
#[derive(Debug, Clone, Serialize)]
pub struct Options {
    /// By name.
    pub labels: Vec<Label>,
    /// Who can be assigned.
    pub people: Vec<Person>,
    /// The open ones, by due date.
    pub milestones: Vec<Milestone>,
}

// ponytail: the first 100 of each; needs a search if a repo has more.
pub async fn options(repo: &str) -> Result<Options, GhError> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Repo {
        labels: raw::Nodes<Label>,
        assignable_users: raw::Nodes<Person>,
        milestones: raw::Nodes<Milestone>,
    }
    let fields = "
        labels(first: 100, orderBy: {field: NAME, direction: ASC}) { nodes { name color } }
        assignableUsers(first: 100) { nodes { login avatarUrl } }
        milestones(states: OPEN, first: 100, orderBy: {field: DUE_DATE, direction: ASC}) {
          nodes { number title url dueOn }
        }";
    let repos = [repo.to_string()];
    let data: Vec<Repo> = gh::per_repo(&repos, "", fields, Default::default()).await?;
    let repo = data.into_iter().next();
    let repo = repo.ok_or_else(|| GhError::Other("no data".into()))?;
    Ok(Options {
        labels: repo.labels.nodes,
        people: repo.assignable_users.nodes,
        milestones: repo.milestones.nodes,
    })
}

/// One change to an issue. Labels and assignees go one at a time instead of as a whole
/// list, so a page that's out of date can't undo what changed elsewhere.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Change {
    State(State),
    AddLabel(String),
    RemoveLabel(String),
    AddAssignee(String),
    RemoveAssignee(String),
    /// By number; None takes it off its milestone.
    Milestone(Option<u32>),
}

impl Change {
    /// The method, the path after the issue's own, and the body.
    fn request(&self) -> (&'static str, String, Option<Value>) {
        match self {
            Change::State(state) => ("PATCH", String::new(), Some(json!({ "state": state }))),
            Change::Milestone(m) => ("PATCH", String::new(), Some(json!({ "milestone": m }))),
            Change::AddLabel(l) => ("POST", "/labels".into(), Some(json!({ "labels": [l] }))),
            Change::RemoveLabel(l) => {
                // A label can have a slash in its name.
                let name = gh::encode_path(l).replace('/', "%2F");
                ("DELETE", format!("/labels/{name}"), None)
            }
            Change::AddAssignee(a) => {
                let body = json!({ "assignees": [a] });
                ("POST", "/assignees".into(), Some(body))
            }
            Change::RemoveAssignee(a) => {
                let body = json!({ "assignees": [a] });
                ("DELETE", "/assignees".into(), Some(body))
            }
        }
    }
}

pub async fn change(repo: &str, number: u32, change: &Change) -> Result<(), GhError> {
    let (method, path, body) = change.request();
    gh::write(method, &format!("repos/{repo}/issues/{number}{path}"), body).await
}

/// Creates an issue under issue `number`, on the same milestone and project boards.
pub async fn add_sub_issue(repo: &str, number: u32, title: &str) -> Result<(), GhError> {
    #[derive(Deserialize)]
    struct Data {
        repository: Repo,
    }
    #[derive(Deserialize)]
    struct Repo {
        id: String,
        issue: Parent,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Parent {
        id: String,
        milestone: Option<Id>,
        project_items: raw::Nodes<Item>,
    }
    #[derive(Deserialize)]
    struct Item {
        project: Id,
    }
    #[derive(Deserialize)]
    struct Id {
        id: String,
    }

    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    let data: Data = gh::graphql_fresh(
        "query($owner: String!, $name: String!, $number: Int!) {
          repository(owner: $owner, name: $name) {
            id
            issue(number: $number) {
              id
              milestone { id }
              projectItems(first: 20, includeArchived: false) { nodes { project { id } } }
            }
          }
        }",
        json!({ "owner": owner, "name": name, "number": number }),
    )
    .await?;
    let parent = data.repository.issue;
    let boards = parent.project_items.nodes.into_iter().map(|i| i.project.id);
    let input = json!({
        "repositoryId": data.repository.id,
        "parentIssueId": parent.id,
        "title": title,
        "milestoneId": parent.milestone.map(|m| m.id),
        "projectV2Ids": boards.collect::<Vec<_>>(),
    });
    let result = gh::graphql_fresh::<Value>(
        "mutation($input: CreateIssueInput!) { createIssue(input: $input) { issue { id } } }",
        json!({ "input": input }),
    )
    .await;
    gh::clear_cache();
    result.map(drop)
}

/// Closes or reopens an issue.
pub async fn set_state(repo: &str, number: u32, state: State) -> Result<(), GhError> {
    change(repo, number, &Change::State(state)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detail_keeps_comments_events_and_sub_issues() {
        let link = |n: u32| {
            json!({ "number": n, "title": "t", "url": "u", "state": "OPEN",
                    "repository": { "nameWithOwner": "me/app" } })
        };
        let me = json!({ "login": "me", "avatarUrl": "a" });
        let started = json!({ "nodes": [
            { "id": "i", "project": { "id": "b" }, "fieldValueByName": { "name": "In Progress" } }
        ] });
        let mut sub = link(8);
        sub["projectItems"] = started;
        sub["assignees"] = json!({ "nodes": [me] });
        let mut source = link(9);
        source["kind"] = "PullRequest".into();
        let raw: RawDetail = serde_json::from_value(json!({
            "number": 7, "title": "bug", "url": "u", "createdAt": "c", "updatedAt": "u",
            "author": null, "assignees": { "nodes": [] }, "labels": { "nodes": [] },
            "state": "CLOSED", "stateReason": "COMPLETED", "closedAt": "x",
            "bodyHTML": "<p>hi</p>", "milestone": null,
            "parent": link(1), "subIssues": { "nodes": [sub] },
            "projectItems": { "nodes": [] },
            "timelineItems": {
                "nodes": [
                    { "kind": "IssueComment", "createdAt": "1", "actor": me, "bodyHTML": "<b>", "url": "c" },
                    { "kind": "AssignedEvent", "createdAt": "2", "actor": null, "assignee": me },
                    { "kind": "CrossReferencedEvent", "createdAt": "3", "actor": me, "source": source },
                    { "kind": "ReopenedEvent", "createdAt": "4", "actor": me }
                ],
                "pageInfo": { "hasNextPage": false, "endCursor": null }
            }
        }))
        .unwrap();
        let v = serde_json::to_value(raw.into_detail(Some("b"))).unwrap();
        assert_eq!(v["number"], 7);
        assert_eq!(v["bodyHtml"], "<p>hi</p>");
        assert_eq!(v["parent"]["number"], 1);
        assert_eq!(v["status"], "done");
        assert_eq!(v["subIssues"][0]["repo"], "me/app");
        assert_eq!(v["subIssues"][0]["status"], "in-progress");
        assert_eq!(
            v["timeline"],
            json!([
                { "kind": "comment", "createdAt": "1", "actor": me, "bodyHtml": "<b>", "url": "c" },
                { "kind": "assigned", "createdAt": "2", "actor": null, "assignee": me },
                { "kind": "referenced", "createdAt": "3", "actor": me, "source": {
                    "kind": "PullRequest", "repo": "me/app", "number": 9, "title": "t", "url": "u" } },
                { "kind": "reopened", "createdAt": "4", "actor": me }
            ])
        );
    }

    #[test]
    fn changes_become_requests() {
        let request = |change: Value| {
            let change: Change = serde_json::from_value(change).unwrap();
            let (method, path, body) = change.request();
            (format!("{method} {path}"), body.unwrap_or_default())
        };
        let cases = [
            (
                json!({ "state": "closed" }),
                "PATCH ",
                json!({ "state": "closed" }),
            ),
            (
                json!({ "milestone": null }),
                "PATCH ",
                json!({ "milestone": null }),
            ),
            (
                json!({ "add-label": "bug" }),
                "POST /labels",
                json!({ "labels": ["bug"] }),
            ),
            (
                json!({ "remove-label": "a/b c?" }),
                "DELETE /labels/a%2Fb%20c%3F",
                Value::Null,
            ),
            (
                json!({ "remove-assignee": "me" }),
                "DELETE /assignees",
                json!({ "assignees": ["me"] }),
            ),
        ];
        for (change, line, body) in cases {
            assert_eq!(request(change), (line.to_string(), body));
        }
        // One change at a time.
        let two = json!({ "add-label": "bug", "milestone": 1 });
        assert!(serde_json::from_value::<Change>(two).is_err());
    }

    #[test]
    fn new_issue_links_to_the_web_page() {
        let api = json!({ "number": 5, "url": "https://api.github.com/x", "html_url": "https://github.com/x" });
        let issue: NewIssue = serde_json::from_value(api).unwrap();
        assert_eq!(
            serde_json::to_value(issue).unwrap(),
            json!({ "number": 5, "url": "https://github.com/x" })
        );
    }

    #[test]
    fn query_covers_the_repos_and_filter() {
        let repos = ["me/app".to_string(), "me/site".to_string()];
        assert_eq!(
            search_query(&repos, Filter::All),
            "is:issue is:open sort:updated-desc repo:me/app repo:me/site"
        );
        assert_eq!(
            search_query(&repos[..1], Filter::Assigned),
            "is:issue is:open sort:updated-desc assignee:@me repo:me/app"
        );
        assert!(search_query(&repos, Filter::Created).contains(" author:@me "));
        assert!(search_query(&repos, Filter::Mentions).contains(" mentions:@me "));
    }
}
