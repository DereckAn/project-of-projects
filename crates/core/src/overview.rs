//! The dashboard home: numbers per selected project, failing CI and recent activity.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::activity::Person;
use crate::gh::{self, GhError};
use crate::{ideas, meta};

/// How many activity entries to return, and to ask each repo for.
const RECENT: usize = 15;

/// How many weeks of commits to count.
const WEEKS: usize = 26;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub totals: Numbers,
    /// In the order the repos were passed.
    pub projects: Vec<ProjectNumbers>,
    /// `owner/name` of the projects whose default branch has failing checks.
    pub failing_ci: Vec<String>,
    /// First day of each week in `commits_by_week`, as `YYYY-MM-DD`; the last one ends today.
    pub weeks: Vec<String>,
    /// The latest entries of each project, together, newest first.
    pub activity: Vec<Event>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Numbers {
    /// All open issues, ideas included.
    pub open_issues: u32,
    pub closed_issues: u32,
    pub open_ideas: u32,
    pub open_pull_requests: u32,
    /// Commits on the default branch in the last 7 days, today included.
    pub commits_this_week: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectNumbers {
    /// `owner/name`.
    pub repo: String,
    /// As in [`gh::Repo::cover`].
    pub cover: Option<String>,
    /// Checks on the default branch's last commit, as in [`gh::Repo::ci`].
    pub ci: Option<String>,
    #[serde(flatten)]
    pub numbers: Numbers,
    /// Commits on the default branch in each of [`Overview::weeks`].
    pub commits_by_week: Vec<u32>,
    /// The default branch's last one that isn't a merge, as those only name a branch.
    /// None for an empty repo.
    pub last_commit: Option<Event>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum EventKind {
    Commit,
    IssueOpened,
    IssueClosed,
    PrOpened,
    PrMerged,
    PrClosed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    /// `owner/name`.
    pub repo: String,
    pub kind: EventKind,
    /// Commit headline, or issue / PR title.
    pub title: String,
    /// Issue or PR number; None for commits.
    pub number: Option<u32>,
    /// Commit SHA; None for issues and PRs.
    pub oid: Option<String>,
    pub url: String,
    /// ISO 8601, when it happened.
    pub at: String,
    /// Who wrote the commit, issue or PR (not who closed or merged it).
    pub author: Option<String>,
    pub author_avatar: Option<String>,
}

/// The overview of `repos` (`owner/name`), from one GraphQL query.
pub async fn overview(repos: &[String]) -> Result<Overview, GhError> {
    let starts = week_starts(chrono::Local::now());
    let weeks: String = (0..WEEKS)
        .map(|i| format!("w{i}: history(since: $s{i}, until: $u{i}) {{ totalCount }} "))
        .collect();
    let fields = format!(
        "metadata: object(expression: \"HEAD:.project-metadata.mdx\") {{ ... on Blob {{ text }} }} \
         issues(states: OPEN) {{ totalCount }} \
         closed: issues(states: CLOSED) {{ totalCount }} \
         ideas: issues(labels: [\"{}\"], states: OPEN) {{ totalCount }} \
         pullRequests(states: OPEN) {{ totalCount }} \
         defaultBranchRef {{ target {{ ... on Commit {{ \
           statusCheckRollup {{ state }} \
           {weeks} \
           history(first: {RECENT}) {{ nodes {{ \
             oid messageHeadline committedDate url parents {{ totalCount }} \
             author {{ name avatarUrl user {{ login avatarUrl }} }} }} }} }} }} }} \
         recentIssues: issues(first: {RECENT}, orderBy: {{field: UPDATED_AT, direction: DESC}}) \
           {{ nodes {{ number title url createdAt closedAt author {{ login avatarUrl }} }} }} \
         recentPrs: pullRequests(first: {RECENT}, orderBy: {{field: UPDATED_AT, direction: DESC}}) \
           {{ nodes {{ number title url createdAt closedAt mergedAt author {{ login avatarUrl }} }} }}",
        ideas::LABEL
    );
    let mut params = Vec::new();
    let mut vars = Map::new();
    for (i, start) in starts.iter().enumerate() {
        params.push(format!("$s{i}: GitTimestamp!, $u{i}: GitTimestamp!"));
        // Whole days, so the query (the cache key) stays the same all day.
        let since = start.format("%Y-%m-%dT00:00:00%:z").to_string();
        let end = *start + chrono::TimeDelta::days(6);
        vars.insert(format!("s{i}"), since.into());
        let until = end.format("%Y-%m-%dT23:59:59%:z").to_string();
        vars.insert(format!("u{i}"), until.into());
    }
    let raw: Vec<Repository> = gh::per_repo(repos, &params.join(", "), &fields, vars).await?;
    let weeks = starts.iter().map(|d| d.format("%Y-%m-%d").to_string());
    Ok(build(repos, raw, weeks.collect()))
}

/// The first day of the last [`WEEKS`] weeks, oldest first. The last week ends today.
fn week_starts<Tz: chrono::TimeZone>(now: chrono::DateTime<Tz>) -> Vec<chrono::DateTime<Tz>> {
    (0..WEEKS as i64)
        .rev()
        .map(|weeks_ago| now.clone() - chrono::TimeDelta::days(7 * weeks_ago + 6))
        .collect()
}

fn build(repos: &[String], raw: Vec<Repository>, weeks: Vec<String>) -> Overview {
    let mut out = Overview {
        totals: Numbers::default(),
        projects: Vec::new(),
        failing_ci: Vec::new(),
        weeks,
        activity: Vec::new(),
    };
    for (repo, r) in repos.iter().zip(raw) {
        // An empty repo has no default branch.
        let target = r.default_branch_ref.map(|b| b.target).unwrap_or_default();
        let commits_by_week = target.commits_by_week();
        let numbers = Numbers {
            open_issues: r.issues.total_count,
            closed_issues: r.closed.total_count,
            open_ideas: r.ideas.total_count,
            open_pull_requests: r.pull_requests.total_count,
            commits_this_week: commits_by_week.last().copied().unwrap_or(0),
        };
        out.totals.open_issues += numbers.open_issues;
        out.totals.closed_issues += numbers.closed_issues;
        out.totals.open_ideas += numbers.open_ideas;
        out.totals.open_pull_requests += numbers.open_pull_requests;
        out.totals.commits_this_week += numbers.commits_this_week;

        let ci = target.status_check_rollup.map(|r| r.state);
        if matches!(ci.as_deref(), Some("FAILURE" | "ERROR")) {
            out.failing_ci.push(repo.clone());
        }
        let commits = target.history.map(|h| h.nodes).unwrap_or_default();
        let commits: Vec<(bool, Event)> = commits
            .into_iter()
            .map(|c| (c.parents.total_count > 1, c.into_event(repo)))
            .collect();
        out.projects.push(ProjectNumbers {
            repo: repo.clone(),
            cover: meta::parse(r.metadata.and_then(|b| b.text).as_deref())
                .ok()
                .and_then(|m| m.images.cover),
            ci,
            numbers,
            commits_by_week,
            last_commit: (commits.iter().find(|(merge, _)| !merge))
                .or(commits.first())
                .map(|(_, c)| c.clone()),
        });

        let mut activity: Vec<Event> = Vec::new();
        // A merge commit repeats its PR's "merged" entry.
        let own = commits.into_iter().filter(|(merge, _)| !merge);
        activity.extend(own.map(|(_, c)| c));
        let items = r.recent_issues.nodes.into_iter().map(|i| (i, false));
        let prs = r.recent_prs.nodes.into_iter().map(|p| (p, true));
        activity.extend(items.chain(prs).map(|(i, is_pr)| i.into_event(repo, is_pr)));
        newest_first(&mut activity);
        activity.truncate(RECENT);
        out.activity.append(&mut activity);
    }
    newest_first(&mut out.activity);
    out
}

fn newest_first(events: &mut [Event]) {
    // GitHub's timestamps are all UTC in one format, so they sort as text.
    events.sort_by(|a, b| b.at.cmp(&a.at));
}

// The query's response shape.

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    metadata: Option<Blob>,
    issues: Count,
    closed: Count,
    ideas: Count,
    pull_requests: Count,
    default_branch_ref: Option<BranchRef>,
    recent_issues: Nodes<Item>,
    recent_prs: Nodes<Item>,
}

#[derive(Deserialize)]
struct Blob {
    /// Null for binary files.
    text: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Count {
    total_count: u32,
}

#[derive(Deserialize)]
struct Nodes<T> {
    nodes: Vec<T>,
}

#[derive(Deserialize)]
struct BranchRef {
    target: Target,
}

/// All absent if the branch points at something other than a commit.
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Target {
    status_check_rollup: Option<Rollup>,
    history: Option<Nodes<Commit>>,
    /// `w0`, `w1`…, the commits of each week.
    #[serde(flatten)]
    weeks: Map<String, Value>,
}

impl Target {
    fn commits_by_week(&self) -> Vec<u32> {
        let count = |i| self.weeks.get(&format!("w{i}"))?["totalCount"].as_u64();
        (0..WEEKS).map(|i| count(i).unwrap_or(0) as u32).collect()
    }
}

#[derive(Deserialize)]
struct Rollup {
    state: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Commit {
    oid: String,
    message_headline: String,
    committed_date: String,
    url: String,
    parents: Count,
    author: Option<GitActor>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GitActor {
    name: Option<String>,
    avatar_url: Option<String>,
    user: Option<Person>,
}

/// An issue or a PR.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    number: u32,
    title: String,
    url: String,
    created_at: String,
    closed_at: Option<String>,
    /// PRs only.
    merged_at: Option<String>,
    author: Option<Person>,
}

impl Commit {
    fn into_event(self, repo: &str) -> Event {
        // The GitHub account when the commit email maps to one, else the git author.
        let (author, author_avatar) = match self.author {
            Some(GitActor { user: Some(u), .. }) => (Some(u.login), Some(u.avatar_url)),
            Some(a) => (a.name, a.avatar_url),
            None => (None, None),
        };
        Event {
            repo: repo.to_string(),
            kind: EventKind::Commit,
            title: self.message_headline,
            number: None,
            oid: Some(self.oid),
            url: self.url,
            at: self.committed_date,
            author,
            author_avatar,
        }
    }
}

impl Item {
    /// The latest thing that happened to it: merged, closed or opened.
    fn into_event(self, repo: &str, is_pr: bool) -> Event {
        let (kind, at) = match (self.merged_at, self.closed_at) {
            (Some(at), _) => (EventKind::PrMerged, at),
            (None, Some(at)) if is_pr => (EventKind::PrClosed, at),
            (None, Some(at)) => (EventKind::IssueClosed, at),
            (None, None) if is_pr => (EventKind::PrOpened, self.created_at),
            (None, None) => (EventKind::IssueOpened, self.created_at),
        };
        Event {
            repo: repo.to_string(),
            kind,
            title: self.title,
            number: Some(self.number),
            oid: None,
            url: self.url,
            at,
            author_avatar: self.author.as_ref().map(|a| a.avatar_url.clone()),
            author: self.author.map(|a| a.login),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn totals_failing_ci_and_activity_order() {
        let app = json!({
            "issues": { "totalCount": 5 }, "closed": { "totalCount": 3 }, "ideas": { "totalCount": 2 },
            "pullRequests": { "totalCount": 1 },
            "defaultBranchRef": { "target": {
                "statusCheckRollup": { "state": "FAILURE" },
                "w0": { "totalCount": 9 }, "w25": { "totalCount": 4 },
                "history": { "nodes": [
                    { "oid": "m", "messageHeadline": "Merge pull request #2", "url": "u",
                      "committedDate": "2026-12-20T10:00:00Z", "parents": { "totalCount": 2 }, "author": null },
                    { "oid": "c", "messageHeadline": "fix", "url": "u",
                      "committedDate": "2026-12-19T10:00:00Z", "parents": { "totalCount": 1 },
                      "author": { "name": "Git Name", "avatarUrl": "https://g/x", "user": null } }
                ] }
            } },
            "recentIssues": { "nodes": [
                { "number": 1, "title": "bug", "url": "u", "author": null,
                  "createdAt": "2026-12-01T10:00:00Z", "closedAt": "2026-12-21T10:00:00Z" }
            ] },
            "recentPrs": { "nodes": [
                { "number": 2, "title": "pr", "url": "u", "author": { "login": "me", "avatarUrl": "a" },
                  "createdAt": "2026-12-18T10:00:00Z", "closedAt": "2026-12-20T10:00:00Z",
                  "mergedAt": "2026-12-20T10:00:00Z" },
                { "number": 3, "title": "open", "url": "u", "author": null,
                  "createdAt": "2026-12-17T10:00:00Z", "closedAt": null, "mergedAt": null }
            ] }
        });
        let empty = json!({
            "issues": { "totalCount": 1 }, "closed": { "totalCount": 0 }, "ideas": { "totalCount": 0 },
            "pullRequests": { "totalCount": 0 }, "defaultBranchRef": null,
            "recentIssues": { "nodes": [] }, "recentPrs": { "nodes": [] }
        });
        let raw = serde_json::from_value(json!([app, empty])).unwrap();
        let o = build(&["me/app".into(), "me/empty".into()], raw, Vec::new());

        let totals = Numbers {
            open_issues: 6,
            closed_issues: 3,
            open_ideas: 2,
            open_pull_requests: 1,
            commits_this_week: 4,
        };
        assert_eq!(o.totals, totals);
        assert_eq!(o.failing_ci, ["me/app"]);
        let weeks = &o.projects[0].commits_by_week;
        assert_eq!((weeks.len(), weeks[0], weeks[25]), (WEEKS, 9, 4));
        assert_eq!(o.projects[1].commits_by_week, [0; WEEKS]);
        assert_eq!(o.projects[1].repo, "me/empty");
        assert_eq!(o.projects[1].ci, None);
        let last = o.projects[0].last_commit.as_ref().unwrap();
        assert_eq!(last.title, "fix");
        assert!(o.projects[1].last_commit.is_none());
        let kinds: Vec<_> = o.activity.iter().map(|e| e.kind).collect();
        assert_eq!(
            kinds,
            [
                EventKind::IssueClosed,
                EventKind::PrMerged,
                EventKind::Commit,
                EventKind::PrOpened
            ]
        );
        assert_eq!(o.activity[2].author.as_deref(), Some("Git Name"));
    }

    #[test]
    fn weeks_end_today_without_gaps() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-12-27T15:00:00-07:00").unwrap();
        let days: Vec<_> = week_starts(now)
            .iter()
            .map(|d| d.format("%m-%d").to_string())
            .collect();
        assert_eq!(days.len(), WEEKS);
        assert_eq!(days[WEEKS - 3..], ["12-07", "12-14", "12-21"]);
    }
}
