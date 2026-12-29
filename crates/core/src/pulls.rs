//! Everything about one pull request.

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::activity::{FileDiff, Issue, Person, raw};
use crate::gh::{self, GhError};
use crate::issues::{Event, FRAGMENTS, IssueLink, Login, Milestone, Timeline, TimelineItem};

const DETAIL: &str = r#"
query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number
      title
      url
      createdAt
      updatedAt
      author { login avatarUrl }
      assignees(first: 20) { nodes { login avatarUrl } }
      labels(first: 100) { nodes { name color } }
      state
      isDraft
      bodyHTML
      milestone { number title url dueOn }
      baseRefName
      headRefName
      changedFiles
      additions
      deletions
      mergeable
      latestReviews(first: 20) { nodes { state author { login avatarUrl } } }
      reviewRequests(first: 20) {
        nodes { reviewer: requestedReviewer { ... on Actor { login } ... on Team { login: name } } }
      }
      closingIssuesReferences(first: 20) { nodes { ...link } }
      commits(last: 1) {
        totalCount
        nodes { commit { statusCheckRollup { contexts(first: 100) {
          totalCount
          nodes {
            ... on CheckRun {
              name status conclusion url: detailsUrl
              checkSuite { workflowRun { workflow { name } } }
            }
            ... on StatusContext { name: context state url: targetUrl }
          }
        } } } }
      }
      timelineItems(first: 100, after: $cursor, itemTypes: [
        ISSUE_COMMENT, CLOSED_EVENT, REOPENED_EVENT, LABELED_EVENT, UNLABELED_EVENT,
        ASSIGNED_EVENT, UNASSIGNED_EVENT, MILESTONED_EVENT, DEMILESTONED_EVENT,
        RENAMED_TITLE_EVENT, CROSS_REFERENCED_EVENT, PULL_REQUEST_REVIEW,
        REVIEW_REQUESTED_EVENT, MERGED_EVENT, READY_FOR_REVIEW_EVENT,
        CONVERT_TO_DRAFT_EVENT, HEAD_REF_FORCE_PUSHED_EVENT
      ]) {
        nodes { ...event }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullDetail {
    /// The fields a pull request shares with an issue.
    #[serde(flatten)]
    pub issue: Issue,
    /// OPEN, CLOSED or MERGED.
    pub state: String,
    pub is_draft: bool,
    /// The Markdown body as HTML, rendered and sanitized by GitHub.
    pub body_html: String,
    pub milestone: Option<Milestone>,
    pub base: String,
    pub head: String,
    pub commits: u32,
    pub changed_files: u32,
    pub additions: u32,
    pub deletions: u32,
    /// Can't be merged until its conflicts are resolved.
    pub conflicts: bool,
    pub reviewers: Vec<Reviewer>,
    /// Issues that merging it closes.
    pub closes: Vec<IssueLink>,
    /// On the last commit, the first 100.
    pub checks: Vec<Check>,
    pub check_count: u32,
    /// Comments, reviews and events, oldest first.
    pub timeline: Vec<TimelineItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reviewer {
    pub login: String,
    pub avatar_url: Option<String>,
    /// The last review's state, or REQUESTED.
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Check {
    pub name: String,
    /// The GitHub Actions workflow it's part of.
    pub workflow: Option<String>,
    pub result: CheckResult,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckResult {
    Passed,
    Failed,
    Pending,
    /// Didn't run, or doesn't say pass or fail.
    Skipped,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPull {
    #[serde(flatten)]
    issue: raw::Issue,
    state: String,
    is_draft: bool,
    #[serde(rename = "bodyHTML")]
    body_html: String,
    milestone: Option<Milestone>,
    base_ref_name: String,
    head_ref_name: String,
    changed_files: u32,
    additions: u32,
    deletions: u32,
    mergeable: String,
    /// Null without push access to the repo.
    latest_reviews: Option<raw::Nodes<RawReview>>,
    review_requests: Option<raw::Nodes<RawRequest>>,
    closing_issues_references: raw::Nodes<IssueLink>,
    commits: raw::Counted<RawCommit>,
    #[serde(rename = "timelineItems")]
    timeline: Timeline,
}

#[derive(Deserialize)]
struct RawReview {
    state: String,
    author: Option<Person>,
}

#[derive(Deserialize)]
struct RawRequest {
    reviewer: Option<Login>,
}

#[derive(Deserialize)]
struct RawCommit {
    commit: Commit,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Commit {
    status_check_rollup: Option<Rollup>,
}

#[derive(Deserialize)]
struct Rollup {
    contexts: raw::Counted<RawCheck>,
}

/// A check run (`status`, `conclusion`) or an older commit status (`state`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCheck {
    name: String,
    conclusion: Option<String>,
    state: Option<String>,
    url: Option<String>,
    check_suite: Option<CheckSuite>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CheckSuite {
    workflow_run: Option<WorkflowRun>,
}

#[derive(Deserialize)]
struct WorkflowRun {
    workflow: Workflow,
}

#[derive(Deserialize)]
struct Workflow {
    name: String,
}

impl From<RawCheck> for Check {
    fn from(c: RawCheck) -> Self {
        // A check run has no conclusion until it's done.
        let result = match c.conclusion.or(c.state).as_deref() {
            Some("SUCCESS") => CheckResult::Passed,
            Some("NEUTRAL" | "SKIPPED" | "STALE") => CheckResult::Skipped,
            None | Some("PENDING" | "EXPECTED") => CheckResult::Pending,
            Some(_) => CheckResult::Failed,
        };
        Check {
            name: c.name,
            workflow: c
                .check_suite
                .and_then(|s| s.workflow_run)
                .map(|r| r.workflow.name),
            result,
            url: c.url,
        }
    }
}

impl From<RawPull> for PullDetail {
    fn from(mut r: RawPull) -> Self {
        // GitHub also reports a merge as a close, right after it.
        if r.state == "MERGED"
            && let Some(at) =
                (r.timeline.nodes.iter()).rposition(|t| matches!(t.event, Event::Closed { .. }))
        {
            r.timeline.nodes.remove(at);
        }
        let requested: Vec<String> = r
            .review_requests
            .into_iter()
            .flat_map(|n| n.nodes)
            .filter_map(|n| Some(n.reviewer?.login))
            .collect();
        // Asked again after a review: only the request counts.
        let mut reviewers: Vec<Reviewer> = r
            .latest_reviews
            .into_iter()
            .flat_map(|n| n.nodes)
            .filter_map(|n| {
                let author = n.author?;
                (!requested.contains(&author.login)).then_some(Reviewer {
                    login: author.login,
                    avatar_url: Some(author.avatar_url),
                    state: n.state,
                })
            })
            .collect();
        reviewers.extend(requested.into_iter().map(|login| Reviewer {
            login,
            avatar_url: None,
            state: "REQUESTED".into(),
        }));
        let checks = r
            .commits
            .nodes
            .into_iter()
            .find_map(|c| c.commit.status_check_rollup)
            .map(|r| r.contexts);
        PullDetail {
            issue: r.issue.into(),
            state: r.state,
            is_draft: r.is_draft,
            body_html: r.body_html,
            milestone: r.milestone,
            base: r.base_ref_name,
            head: r.head_ref_name,
            commits: r.commits.total_count,
            changed_files: r.changed_files,
            additions: r.additions,
            deletions: r.deletions,
            conflicts: r.mergeable == "CONFLICTING",
            reviewers,
            closes: r.closing_issues_references.nodes,
            check_count: checks.as_ref().map_or(0, |c| c.total_count),
            checks: checks
                .into_iter()
                .flat_map(|c| c.nodes)
                .map(Check::from)
                .collect(),
            timeline: r.timeline.nodes,
        }
    }
}

/// Pull request `number` of `repo` (`owner/name`), following every page of its timeline.
pub async fn detail(repo: &str, number: u32) -> Result<PullDetail, GhError> {
    #[derive(Deserialize)]
    struct Data {
        repository: Repo,
    }
    #[derive(Deserialize)]
    struct Repo {
        #[serde(rename = "pullRequest")]
        pull: RawPull,
    }

    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    let query = format!("{DETAIL}{FRAGMENTS}");
    let page = async |cursor: Option<String>| {
        let vars = json!({ "owner": owner, "name": name, "number": number, "cursor": cursor });
        let data: Data = gh::graphql(&query, vars).await?;
        Ok::<_, GhError>(data.repository.pull)
    };
    let mut raw = page(None).await?;
    while raw.timeline.page_info.has_next_page {
        let next = page(raw.timeline.page_info.end_cursor.take()).await?;
        raw.timeline.nodes.extend(next.timeline.nodes);
        raw.timeline.page_info = next.timeline.page_info;
    }
    Ok(raw.into())
}

/// An open pull request in the list of all of them.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPull {
    pub repo: String,
    pub number: u32,
    pub title: String,
    pub updated_at: String,
    pub author: Option<String>,
    pub is_draft: bool,
    /// None when it comes from a fork, where anyone picks the name.
    pub branch: Option<String>,
    /// Its last commit, to give to [`merge`].
    pub sha: String,
    /// GitHub's `MergeStateStatus`: CLEAN, UNSTABLE, BLOCKED, DIRTY (conflicts), ...
    pub merge_state: String,
    /// SUCCESS, FAILURE, PENDING, ... or None without checks.
    pub checks: Option<String>,
    /// How the repo merges: `merge`, `squash` or `rebase`.
    pub method: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRepo {
    viewer_default_merge_method: String,
    pull_requests: raw::Nodes<RawOpen>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOpen {
    number: u32,
    title: String,
    updated_at: String,
    author: Option<Login>,
    is_draft: bool,
    head_ref_name: String,
    is_cross_repository: bool,
    head_ref_oid: String,
    merge_state_status: String,
    commits: raw::Nodes<raw::PrCommit>,
}

/// The open pull requests of `repos`, the last updated first.
// ponytail: the last 50 per repo; read more pages if one ever has more.
pub async fn open(repos: &[String]) -> Result<Vec<OpenPull>, GhError> {
    let fields = "viewerDefaultMergeMethod \
        pullRequests(states: OPEN, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { \
          number title updatedAt author { login } isDraft headRefName isCrossRepository headRefOid mergeStateStatus \
          commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } }";
    let raw = gh::per_repo(repos, "", fields, serde_json::Map::new()).await?;
    Ok(list(repos, raw))
}

fn list(repos: &[String], raw: Vec<RawRepo>) -> Vec<OpenPull> {
    let mut pulls = Vec::new();
    for (repo, r) in repos.iter().zip(raw) {
        let method = r.viewer_default_merge_method.to_lowercase();
        pulls.extend(r.pull_requests.nodes.into_iter().map(|p| {
            let last = p.commits.nodes.into_iter().next();
            OpenPull {
                repo: repo.clone(),
                number: p.number,
                title: p.title,
                updated_at: p.updated_at,
                author: p.author.map(|a| a.login),
                is_draft: p.is_draft,
                branch: (!p.is_cross_repository).then_some(p.head_ref_name),
                sha: p.head_ref_oid,
                merge_state: p.merge_state_status,
                checks: last
                    .and_then(|c| c.commit.status_check_rollup)
                    .map(|r| r.state),
                method: method.clone(),
            }
        }));
    }
    pulls.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    pulls
}

#[derive(Debug, Deserialize)]
pub struct Merge {
    /// GitHub refuses if this is no longer the last commit.
    pub sha: String,
    pub method: String,
}

pub async fn merge(repo: &str, number: u32, how: &Merge) -> Result<(), GhError> {
    let body = json!({ "sha": how.sha, "merge_method": how.method });
    gh::write(
        "PUT",
        &format!("repos/{repo}/pulls/{number}/merge"),
        Some(body),
    )
    .await
}

/// The files it changes.
// ponytail: the first 100; the page links to GitHub for the rest.
pub async fn files(repo: &str, number: u32) -> Result<Vec<FileDiff>, GhError> {
    gh::rest(&format!("repos/{repo}/pulls/{number}/files?per_page=100")).await
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    #[test]
    fn open_pulls_of_all_repos_newest_first() {
        let pull = |number: u32, updated: &str, checks: Value| {
            json!({ "number": number, "title": "t", "updatedAt": updated, "author": null,
                    "isDraft": false, "headRefName": "fix", "isCrossRepository": number == 1,
                    "headRefOid": "abc", "mergeStateStatus": "CLEAN",
                    "commits": { "nodes": [{ "commit": { "statusCheckRollup": checks } }] } })
        };
        let raw = serde_json::from_value(json!([
            { "viewerDefaultMergeMethod": "MERGE", "pullRequests": { "nodes": [
                pull(1, "2026-12-01T00:00:00Z", json!(null)) ] } },
            { "viewerDefaultMergeMethod": "SQUASH", "pullRequests": { "nodes": [
                pull(2, "2026-12-02T00:00:00Z", json!({ "state": "SUCCESS" })) ] } }
        ]))
        .unwrap();
        let got = list(&["me/a".into(), "me/b".into()], raw);
        assert_eq!((got[0].repo.as_str(), got[0].number), ("me/b", 2));
        assert_eq!(got[0].checks.as_deref(), Some("SUCCESS"));
        assert_eq!(got[0].method, "squash");
        assert_eq!(got[0].branch.as_deref(), Some("fix"));
        assert_eq!(got[1].branch, None);
        assert_eq!((got[1].repo.as_str(), &got[1].checks), ("me/a", &None));
    }

    #[test]
    fn detail_reads_checks_reviewers_and_reviews() {
        let me = json!({ "login": "me", "avatarUrl": "a" });
        let run = |name: &str, conclusion: Option<&str>| {
            json!({ "name": name, "status": "s", "conclusion": conclusion, "url": "u",
                    "checkSuite": { "workflowRun": { "workflow": { "name": "CI" } } } })
        };
        let raw: RawPull = serde_json::from_value(json!({
            "number": 7, "title": "t", "url": "u", "createdAt": "c", "updatedAt": "u",
            "author": me, "assignees": { "nodes": [] }, "labels": { "nodes": [] },
            "state": "MERGED", "isDraft": false, "bodyHTML": "<p>", "milestone": null,
            "baseRefName": "main", "headRefName": "fix", "changedFiles": 1,
            "additions": 2, "deletions": 3, "mergeable": "CONFLICTING",
            "latestReviews": { "nodes": [
                { "state": "APPROVED", "author": me },
                { "state": "CHANGES_REQUESTED", "author": { "login": "ana", "avatarUrl": "b" } }
            ] },
            "reviewRequests": { "nodes": [{ "reviewer": { "login": "ana" } }, { "reviewer": null }] },
            "closingIssuesReferences": { "nodes": [
                { "number": 1, "title": "t", "url": "u", "state": "OPEN",
                  "repository": { "nameWithOwner": "me/app" } }
            ] },
            "commits": { "totalCount": 4, "nodes": [{ "commit": { "statusCheckRollup": { "contexts": {
                "totalCount": 5, "nodes": [
                    run("ok", Some("SUCCESS")),
                    run("slow", None),
                    run("bad", Some("TIMED_OUT")),
                    run("no", Some("SKIPPED")),
                    { "name": "old", "state": "ERROR", "url": null }
                ]
            } } } }] },
            "timelineItems": {
                "nodes": [
                    { "kind": "PullRequestReview", "createdAt": "1", "actor": me, "state": "APPROVED",
                      "bodyHTML": "", "url": "r", "comments": { "nodes": [
                        { "path": "a.rs", "line": null, "bodyHTML": "<b>", "url": "c" }
                      ] } },
                    { "kind": "MergedEvent", "createdAt": "2", "actor": null },
                    { "kind": "ClosedEvent", "createdAt": "2", "actor": null, "stateReason": null }
                ],
                "pageInfo": { "hasNextPage": false, "endCursor": null }
            }
        }))
        .unwrap();
        let v = serde_json::to_value(PullDetail::from(raw)).unwrap();
        let results: Vec<_> = v["checks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| &c["result"])
            .collect();
        assert_eq!(
            results,
            ["passed", "pending", "failed", "skipped", "failed"]
        );
        assert_eq!(v["checks"][0]["workflow"], "CI");
        assert_eq!(v["conflicts"], true);
        assert_eq!(v["closes"][0]["repo"], "me/app");
        assert_eq!(
            v["reviewers"],
            json!([
                { "login": "me", "avatarUrl": "a", "state": "APPROVED" },
                { "login": "ana", "avatarUrl": null, "state": "REQUESTED" }
            ])
        );
        assert_eq!(
            v["timeline"],
            json!([
                { "kind": "reviewed", "createdAt": "1", "actor": me, "state": "APPROVED",
                  "bodyHtml": "", "url": "r",
                  "comments": [{ "path": "a.rs", "line": null, "bodyHtml": "<b>", "url": "c" }] },
                { "kind": "merged", "createdAt": "2", "actor": null }
            ])
        );
    }
}
