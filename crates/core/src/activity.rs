//! Everything the project page shows, from one GraphQL query per repo.

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::gh::{self, GhError};
use crate::meta::{self, Metadata};

const QUERY: &str = r#"
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    description
    url
    isPrivate
    defaultBranchRef {
      name
      target {
        ... on Commit {
          history(first: 20) {
            nodes {
              oid
              messageHeadline
              committedDate
              additions
              deletions
              url
              author { name avatarUrl user { login avatarUrl } }
            }
          }
        }
      }
    }
    issues(states: OPEN, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
      totalCount
      nodes {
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
    ideas: issues(labels: ["idea"], states: OPEN, first: 50, orderBy: {field: CREATED_AT, direction: DESC}) {
      totalCount
      nodes {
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
    pullRequests(states: OPEN, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
      totalCount
      nodes {
        number
        title
        url
        createdAt
        updatedAt
        isDraft
        reviewDecision
        author { login avatarUrl }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
    releases(first: 10, orderBy: {field: CREATED_AT, direction: DESC}) {
      totalCount
      nodes { tagName name url publishedAt isPrerelease isDraft }
    }
    metadata: object(expression: "HEAD:.project-metadata.mdx") { ... on Blob { text } }
    images: object(expression: "HEAD:proj-images") { ... on Tree { entries { name type } } }
    progress: object(expression: "HEAD:proj-images/progress") { ... on Tree { entries { name type } } }
  }
}"#;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub name_with_owner: String,
    pub description: Option<String>,
    pub url: String,
    pub is_private: bool,
    /// None for an empty repo.
    pub default_branch: Option<String>,
    /// Parsed `.project-metadata.mdx`; None when missing or invalid (see `metadata_error`).
    pub metadata: Option<Metadata>,
    pub metadata_error: Option<String>,
    /// Last 20 commits on the default branch, newest first.
    pub commits: Vec<Commit>,
    /// All open issues, ideas included.
    pub open_issue_count: u32,
    pub issues: Vec<Issue>,
    /// Open issues labeled `idea`, newest first.
    pub open_idea_count: u32,
    pub ideas: Vec<Issue>,
    pub open_pull_request_count: u32,
    pub pull_requests: Vec<PullRequest>,
    pub release_count: u32,
    pub releases: Vec<Release>,
    /// Image files directly in `proj-images/`, as repo paths (e.g. `proj-images/shot1.webp`).
    pub images: Vec<String>,
    /// `proj-images/progress/YYYY-MM-DD-<slug>.<ext>`, oldest first.
    pub progress: Vec<ProgressImage>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProgressImage {
    /// `YYYY-MM-DD` from the file name.
    pub date: String,
    /// The slug with dashes as spaces, e.g. `login page`.
    pub title: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub oid: String,
    pub headline: String,
    pub committed_date: String,
    pub additions: u32,
    pub deletions: u32,
    pub url: String,
    /// GitHub login when the commit email maps to an account, else the git author name.
    pub author: Option<String>,
    pub author_avatar: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub number: u32,
    pub title: String,
    pub url: String,
    pub created_at: String,
    pub updated_at: String,
    pub author: Option<String>,
    pub author_avatar: Option<String>,
    pub assignees: Vec<Person>,
    pub labels: Vec<Label>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Label {
    pub name: String,
    /// Hex without `#`.
    pub color: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u32,
    pub title: String,
    pub url: String,
    pub created_at: String,
    pub updated_at: String,
    pub is_draft: bool,
    /// APPROVED, CHANGES_REQUESTED, REVIEW_REQUIRED, or None when no review is required.
    pub review_decision: Option<String>,
    /// Checks on the head commit: SUCCESS, FAILURE, PENDING, ERROR, EXPECTED, or None.
    pub checks: Option<String>,
    pub author: Option<String>,
    pub author_avatar: Option<String>,
}

/// A GitHub user shown with their avatar.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub login: String,
    pub avatar_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub tag_name: String,
    pub name: Option<String>,
    pub url: String,
    /// None for drafts.
    pub published_at: Option<String>,
    pub is_prerelease: bool,
    pub is_draft: bool,
}

/// Fetches a repo's activity. `repo` is `owner/name`.
pub async fn activity(repo: &str) -> Result<Activity, GhError> {
    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    let data: raw::Data = gh::graphql(QUERY, json!({ "owner": owner, "name": name })).await?;
    Ok(data.repository.into())
}

/// One commit's changes, from `GET /repos/{owner}/{repo}/commits/{sha}`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitDiff {
    pub sha: String,
    /// Full commit message.
    pub message: String,
    pub author: Option<String>,
    pub author_avatar: Option<String>,
    pub date: Option<String>,
    pub url: String,
    pub additions: u32,
    pub deletions: u32,
    pub files: Vec<FileDiff>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct FileDiff {
    pub filename: String,
    /// Set when the file was renamed.
    pub previous_filename: Option<String>,
    /// added, removed, modified, renamed, copied, changed or unchanged.
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
    /// Unified diff hunks; GitHub leaves it out for binary or very large files.
    pub patch: Option<String>,
}

/// Fetches one commit's diff. GitHub lists at most 300 files per commit here.
pub async fn commit_diff(repo: &str, sha: &str) -> Result<CommitDiff, GhError> {
    #[derive(Deserialize)]
    struct Raw {
        sha: String,
        html_url: String,
        commit: RawCommit,
        author: Option<RawUser>,
        stats: RawStats,
        #[serde(default)]
        files: Vec<FileDiff>,
    }
    #[derive(Deserialize)]
    struct RawCommit {
        message: String,
        author: Option<RawGitAuthor>,
    }
    #[derive(Deserialize)]
    struct RawGitAuthor {
        name: Option<String>,
        date: Option<String>,
    }
    #[derive(Deserialize)]
    struct RawUser {
        login: String,
        avatar_url: String,
    }
    #[derive(Deserialize)]
    struct RawStats {
        additions: u32,
        deletions: u32,
    }

    if repo.split('/').count() != 2 || sha.is_empty() || !sha.chars().all(|c| c.is_ascii_hexdigit())
    {
        return Err(GhError::NotFound(format!("{repo}@{sha}")));
    }
    let raw: Raw = gh::rest(&format!("repos/{repo}/commits/{sha}")).await?;
    let (git_name, date) = match raw.commit.author {
        Some(a) => (a.name, a.date),
        None => (None, None),
    };
    Ok(CommitDiff {
        sha: raw.sha,
        message: raw.commit.message,
        author_avatar: raw.author.as_ref().map(|u| u.avatar_url.clone()),
        author: raw.author.map(|u| u.login).or(git_name),
        date,
        url: raw.html_url,
        additions: raw.stats.additions,
        deletions: raw.stats.deletions,
        files: raw.files,
    })
}

/// The query's response shape, converted into the flatter public types above.
pub(crate) mod raw {
    use serde::Deserialize;

    use super::{Label, Release};

    #[derive(Deserialize)]
    pub struct Data {
        pub repository: Repository,
    }

    #[derive(Deserialize)]
    pub struct Nodes<T> {
        pub nodes: Vec<T>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Counted<T> {
        pub total_count: u32,
        pub nodes: Vec<T>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Repository {
        pub name_with_owner: String,
        pub description: Option<String>,
        pub url: String,
        pub is_private: bool,
        pub default_branch_ref: Option<BranchRef>,
        pub issues: Counted<Issue>,
        pub ideas: Counted<Issue>,
        pub pull_requests: Counted<PullRequest>,
        pub releases: Counted<Release>,
        pub metadata: Option<Blob>,
        pub images: Option<Tree>,
        pub progress: Option<Tree>,
    }

    #[derive(Deserialize)]
    pub struct Tree {
        /// Absent when the path is a file, not a folder.
        #[serde(default)]
        pub entries: Vec<Entry>,
    }

    #[derive(Deserialize)]
    pub struct Entry {
        pub name: String,
        /// blob, tree or commit.
        #[serde(rename = "type")]
        pub kind: String,
    }

    #[derive(Deserialize)]
    pub struct Blob {
        pub text: Option<String>,
    }

    #[derive(Deserialize)]
    pub struct BranchRef {
        pub name: String,
        pub target: Target,
    }

    #[derive(Deserialize)]
    pub struct Target {
        /// Absent if the branch points at something other than a commit.
        pub history: Option<Nodes<Commit>>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Commit {
        pub oid: String,
        pub message_headline: String,
        pub committed_date: String,
        pub additions: u32,
        pub deletions: u32,
        pub url: String,
        pub author: Option<GitActor>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct GitActor {
        pub name: Option<String>,
        /// Gravatar-style image for commits not linked to an account.
        pub avatar_url: Option<String>,
        pub user: Option<Login>,
    }

    /// `{ login avatarUrl }`.
    pub type Login = super::Person;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Issue {
        pub number: u32,
        pub title: String,
        pub url: String,
        pub created_at: String,
        pub updated_at: String,
        pub author: Option<Login>,
        pub assignees: Nodes<Login>,
        pub labels: Nodes<Label>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct PullRequest {
        pub number: u32,
        pub title: String,
        pub url: String,
        pub created_at: String,
        pub updated_at: String,
        pub is_draft: bool,
        pub review_decision: Option<String>,
        pub author: Option<Login>,
        pub commits: Nodes<PrCommit>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct PrCommit {
        pub commit: CheckedCommit,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct CheckedCommit {
        pub status_check_rollup: Option<Rollup>,
    }

    #[derive(Deserialize)]
    pub struct Rollup {
        pub state: String,
    }
}

/// The MIME type for an image file name, or None if it isn't an image the dashboard shows.
pub fn image_mime(name: &str) -> Option<&'static str> {
    let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

pub(crate) fn image_files(tree: Option<raw::Tree>) -> impl Iterator<Item = String> {
    tree.map(|t| t.entries)
        .unwrap_or_default()
        .into_iter()
        .filter(|e| e.kind == "blob" && image_mime(&e.name).is_some())
        .map(|e| e.name)
}

/// Keeps `YYYY-MM-DD-<slug>.<ext>` names and sorts them by date (then name).
fn progress_images(names: impl Iterator<Item = String>) -> Vec<ProgressImage> {
    let mut out: Vec<ProgressImage> = names
        .filter_map(|name| {
            let date = name.get(..10)?;
            let is_date = date.bytes().enumerate().all(|(i, b)| match i {
                4 | 7 => b == b'-',
                _ => b.is_ascii_digit(),
            });
            let slug = name.get(10..)?.strip_prefix('-')?.rsplit_once('.')?.0;
            (is_date && !slug.is_empty()).then(|| ProgressImage {
                date: date.to_string(),
                title: slug.replace('-', " "),
                path: format!("proj-images/progress/{name}"),
            })
        })
        .collect();
    out.sort_by(|a, b| (&a.date, &a.path).cmp(&(&b.date, &b.path)));
    out
}

impl From<raw::Issue> for Issue {
    fn from(i: raw::Issue) -> Self {
        Issue {
            number: i.number,
            title: i.title,
            url: i.url,
            created_at: i.created_at,
            updated_at: i.updated_at,
            author_avatar: i.author.as_ref().map(|a| a.avatar_url.clone()),
            author: i.author.map(|a| a.login),
            assignees: i.assignees.nodes,
            labels: i.labels.nodes,
        }
    }
}

impl From<raw::Repository> for Activity {
    fn from(r: raw::Repository) -> Self {
        let (metadata, metadata_error) =
            match meta::parse(r.metadata.and_then(|b| b.text).as_deref()) {
                Ok(m) => (Some(m), None),
                Err(e) => (None, Some(e.to_string())),
            };
        let (default_branch, history) = match r.default_branch_ref {
            Some(b) => (Some(b.name), b.target.history.map(|h| h.nodes)),
            None => (None, None),
        };
        Activity {
            name_with_owner: r.name_with_owner,
            description: r.description,
            url: r.url,
            is_private: r.is_private,
            default_branch,
            metadata,
            metadata_error,
            commits: history
                .unwrap_or_default()
                .into_iter()
                .map(|c| Commit {
                    oid: c.oid,
                    headline: c.message_headline,
                    committed_date: c.committed_date,
                    additions: c.additions,
                    deletions: c.deletions,
                    url: c.url,
                    author_avatar: c.author.as_ref().and_then(|a| {
                        a.user
                            .as_ref()
                            .map(|u| u.avatar_url.clone())
                            .or(a.avatar_url.clone())
                    }),
                    author: c.author.and_then(|a| a.user.map(|u| u.login).or(a.name)),
                })
                .collect(),
            open_issue_count: r.issues.total_count,
            issues: r.issues.nodes.into_iter().map(Issue::from).collect(),
            open_idea_count: r.ideas.total_count,
            ideas: r.ideas.nodes.into_iter().map(Issue::from).collect(),
            open_pull_request_count: r.pull_requests.total_count,
            pull_requests: r
                .pull_requests
                .nodes
                .into_iter()
                .map(|p| PullRequest {
                    number: p.number,
                    title: p.title,
                    url: p.url,
                    created_at: p.created_at,
                    updated_at: p.updated_at,
                    is_draft: p.is_draft,
                    review_decision: p.review_decision,
                    checks: p
                        .commits
                        .nodes
                        .into_iter()
                        .next()
                        .and_then(|c| c.commit.status_check_rollup)
                        .map(|r| r.state),
                    author_avatar: p.author.as_ref().map(|a| a.avatar_url.clone()),
                    author: p.author.map(|a| a.login),
                })
                .collect(),
            release_count: r.releases.total_count,
            releases: r.releases.nodes,
            images: image_files(r.images)
                .map(|name| format!("proj-images/{name}"))
                .collect(),
            progress: progress_images(image_files(r.progress)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flattens_the_response() {
        let raw: raw::Repository = serde_json::from_value(json!({
            "nameWithOwner": "me/app", "description": null, "url": "https://github.com/me/app",
            "isPrivate": true,
            "defaultBranchRef": { "name": "main", "target": { "history": { "nodes": [
                { "oid": "abc", "messageHeadline": "fix", "committedDate": "2026-12-18T09:47:23Z",
                  "additions": 3, "deletions": 1, "url": "u",
                  "author": { "name": "Git Name", "avatarUrl": "https://g/x", "user": null } }
            ] } } },
            "issues": { "totalCount": 7, "nodes": [
                { "number": 1, "title": "bug", "url": "u", "createdAt": "c", "updatedAt": "u",
                  "author": { "login": "me", "avatarUrl": "https://a/me" },
                  "assignees": { "nodes": [{ "login": "you", "avatarUrl": "https://a/you" }] },
                  "labels": { "nodes": [{ "name": "idea", "color": "fff" }] } }
            ] },
            "ideas": { "totalCount": 0, "nodes": [] },
            "pullRequests": { "totalCount": 1, "nodes": [
                { "number": 2, "title": "pr", "url": "u", "createdAt": "c", "updatedAt": "u",
                  "isDraft": false, "reviewDecision": null, "author": null,
                  "commits": { "nodes": [{ "commit": { "statusCheckRollup": { "state": "SUCCESS" } } }] } }
            ] },
            "releases": { "totalCount": 0, "nodes": [] },
            "metadata": null,
            "images": { "entries": [
                { "name": "cover.webp", "type": "blob" },
                { "name": "README.md", "type": "blob" },
                { "name": "progress", "type": "tree" }
            ] },
            "progress": null
        }))
        .unwrap();
        let a = Activity::from(raw);
        assert_eq!(a.default_branch.as_deref(), Some("main"));
        assert_eq!(a.commits[0].author.as_deref(), Some("Git Name"));
        assert_eq!(a.commits[0].author_avatar.as_deref(), Some("https://g/x"));
        assert_eq!(a.issues[0].author_avatar.as_deref(), Some("https://a/me"));
        assert_eq!(a.issues[0].assignees[0].login, "you");
        assert_eq!(a.open_issue_count, 7);
        assert_eq!(a.issues[0].labels[0].name, "idea");
        assert_eq!(a.pull_requests[0].checks.as_deref(), Some("SUCCESS"));
        assert!(a.metadata.is_none());
        assert!(a.metadata_error.unwrap().contains("da-proj --init"));
        assert_eq!(a.images, ["proj-images/cover.webp"]);
        assert!(a.progress.is_empty());
    }

    #[test]
    fn progress_sorted_by_date() {
        let names = [
            "2026-12-01-login-page.webp",
            "2026-03-15-first-sketch.png",
            "notes.webp",
            "2026-3-1-bad-date.webp",
            "2026-06-30-.webp",
        ];
        let p = progress_images(names.iter().map(|n| n.to_string()));
        let got: Vec<_> = p
            .iter()
            .map(|i| (i.date.as_str(), i.title.as_str()))
            .collect();
        assert_eq!(
            got,
            [("2026-03-15", "first sketch"), ("2026-12-01", "login page")]
        );
        assert_eq!(p[1].path, "proj-images/progress/2026-12-01-login-page.webp");
    }
}
