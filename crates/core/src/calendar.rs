//! What's due and what shipped in a period, across the selected repos.

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::activity::raw::Nodes;
use crate::gh::{self, GhError};

// ponytail: the last 50 releases and milestones of each repo, and up to 100 open issues in
// each milestone; follow pages if older months or bigger milestones need more.
const FIELDS: &str = r#"
nameWithOwner
milestones(first: 50, orderBy: {field: DUE_DATE, direction: DESC}) {
  nodes { title url dueOn issues(states: OPEN, first: 100) { nodes { number title url } } }
}
releases(first: 50, orderBy: {field: CREATED_AT, direction: DESC}) {
  nodes { tagName name url publishedAt isDraft }
}"#;

const FINISHED: &str = r#"
query($query: String!, $cursor: String) {
  search(type: ISSUE, query: $query, first: 100, after: $cursor) {
    nodes {
      ... on PullRequest { number title url at: mergedAt repository { nameWithOwner } }
      ... on Issue { number title url at: closedAt repository { nameWithOwner } }
    }
    pageInfo { hasNextPage endCursor }
  }
}"#;

/// From `from` up to but not including `to`.
#[derive(Debug, Clone, Copy)]
pub struct Range {
    from: DateTime<Utc>,
    to: DateTime<Utc>,
}

impl Range {
    /// From two RFC 3339 times; None if one is invalid or they're out of order.
    pub fn parse(from: &str, to: &str) -> Option<Self> {
        let utc = |s| Some(DateTime::parse_from_rfc3339(s).ok()?.to_utc());
        let (from, to) = (utc(from)?, utc(to)?);
        (from < to).then_some(Self { from, to })
    }

    fn contains(&self, time: &str) -> bool {
        DateTime::parse_from_rfc3339(time).is_ok_and(|t| self.from <= t && t < self.to)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    pub kind: Kind,
    /// `owner/name`.
    pub repo: String,
    /// Of an issue or a pull request.
    pub number: Option<u32>,
    pub title: String,
    pub url: String,
    /// When it happened. For what's due, a day: only the date part counts, in any time zone.
    pub at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    /// A milestone's due date.
    Due,
    /// An open issue, on its milestone's due date.
    IssueDue,
    Release,
    /// A merged pull request.
    Merged,
    /// A closed issue.
    Closed,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repo {
    name_with_owner: String,
    milestones: Nodes<Milestone>,
    releases: Nodes<Release>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Milestone {
    title: String,
    url: String,
    due_on: Option<String>,
    issues: Nodes<Issue>,
}

#[derive(Deserialize)]
struct Issue {
    number: u32,
    title: String,
    url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Release {
    tag_name: String,
    name: Option<String>,
    url: String,
    published_at: Option<String>,
    is_draft: bool,
}

/// A merged pull request or a closed issue.
#[derive(Deserialize)]
struct Finished {
    number: u32,
    title: String,
    url: String,
    at: String,
    repository: RepoName,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RepoName {
    name_with_owner: String,
}

/// What's due and what was released, merged or closed in `repos` in `range`: by kind, then
/// oldest first.
pub async fn calendar(repos: &[String], range: Range) -> Result<Vec<Entry>, GhError> {
    let (repos, merged, closed) = tokio::try_join!(
        gh::per_repo::<Repo>(repos, "", FIELDS, Default::default()),
        finished(repos, "is:pr is:merged merged", range),
        finished(repos, "is:issue is:closed closed", range),
    )?;
    Ok(build(repos, merged, closed, range))
}

fn build(
    repos: Vec<Repo>,
    merged: Vec<Finished>,
    closed: Vec<Finished>,
    range: Range,
) -> Vec<Entry> {
    let mut entries = Vec::new();
    for r in repos {
        for m in r.milestones.nodes {
            let Some(at) = m.due_on.filter(|d| range.contains(d)) else {
                continue;
            };
            entries.extend(m.issues.nodes.into_iter().map(|i| Entry {
                kind: Kind::IssueDue,
                repo: r.name_with_owner.clone(),
                number: Some(i.number),
                title: i.title,
                url: i.url,
                at: at.clone(),
            }));
            entries.push(Entry {
                kind: Kind::Due,
                repo: r.name_with_owner.clone(),
                number: None,
                title: m.title,
                url: m.url,
                at,
            });
        }
        for release in r.releases.nodes.into_iter().filter(|r| !r.is_draft) {
            let Some(at) = release.published_at.filter(|d| range.contains(d)) else {
                continue;
            };
            entries.push(Entry {
                kind: Kind::Release,
                repo: r.name_with_owner.clone(),
                number: None,
                title: release
                    .name
                    .filter(|n| !n.is_empty())
                    .unwrap_or(release.tag_name),
                url: release.url,
                at,
            });
        }
    }
    for (kind, list) in [(Kind::Merged, merged), (Kind::Closed, closed)] {
        let list = list.into_iter().filter(|f| range.contains(&f.at));
        entries.extend(list.map(|f| Entry {
            kind,
            repo: f.repository.name_with_owner,
            number: Some(f.number),
            title: f.title,
            url: f.url,
            at: f.at,
        }));
    }
    entries.sort_by(|a, b| (a.kind as u8, &a.at).cmp(&(b.kind as u8, &b.at)));
    entries
}

/// What a search finds in `range`; `what` ends with the name of the date it's about.
/// GitHub's search returns at most 1000.
async fn finished(repos: &[String], what: &str, range: Range) -> Result<Vec<Finished>, GhError> {
    #[derive(Deserialize)]
    struct Data {
        search: Page,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Page {
        nodes: Vec<Finished>,
        page_info: PageInfo,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PageInfo {
        has_next_page: bool,
        end_cursor: Option<String>,
    }

    let mut out = Vec::new();
    // Without a `repo:` the search would cover all of GitHub.
    if repos.is_empty() {
        return Ok(out);
    }
    let day = |t: DateTime<Utc>| t.to_rfc3339_opts(SecondsFormat::Secs, true);
    let mut query = format!("{what}:{}..{}", day(range.from), day(range.to));
    for repo in repos {
        query += &format!(" repo:{repo}");
    }
    let mut cursor: Option<String> = None;
    loop {
        let data: Data = gh::graphql(FINISHED, json!({ "query": query, "cursor": cursor })).await?;
        out.extend(data.search.nodes);
        if !data.search.page_info.has_next_page {
            return Ok(out);
        }
        cursor = data.search.page_info.end_cursor;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_needs_two_times_in_order() {
        let (a, b) = ("2026-12-01T00:00:00-07:00", "2026-12-02T00:00:00Z");
        assert!(Range::parse(a, b).is_some());
        assert!(Range::parse(b, a).is_none());
        assert!(Range::parse("2026-12-01 repo:x/y", b).is_none());
    }

    #[test]
    fn keeps_what_is_in_range() {
        let repos = serde_json::from_value(json!([{
            "nameWithOwner": "me/app",
            "milestones": { "nodes": [
                { "title": "M1", "url": "m1", "dueOn": "2026-12-31T00:00:00Z",
                  "issues": { "nodes": [{ "number": 9, "title": "Todo", "url": "i9" }] } },
                { "title": "M2", "url": "m2", "dueOn": "2027-01-01T00:00:00Z",
                  "issues": { "nodes": [{ "number": 8, "title": "Later", "url": "i8" }] } },
                { "title": "M3", "url": "m3", "dueOn": null, "issues": { "nodes": [] } }
            ] },
            "releases": { "nodes": [
                { "tagName": "v2", "name": "", "url": "r2", "publishedAt": "2026-12-09T00:00:00Z", "isDraft": false },
                { "tagName": "v1", "name": "One", "url": "r1", "publishedAt": "2026-12-01T00:00:00Z", "isDraft": false },
                { "tagName": "v3", "name": null, "url": "r3", "publishedAt": null, "isDraft": true }
            ] }
        }]))
        .unwrap();
        let merged = serde_json::from_value(json!([
            { "number": 1, "title": "Fix", "url": "p1", "at": "2026-12-05T00:00:00Z",
              "repository": { "nameWithOwner": "me/app" } },
            { "number": 2, "title": "Late", "url": "p2", "at": "2027-01-01T00:00:00Z",
              "repository": { "nameWithOwner": "me/app" } }
        ]))
        .unwrap();
        let closed = serde_json::from_value(json!([
            { "number": 3, "title": "Bug", "url": "i3", "at": "2026-12-04T00:00:00Z",
              "repository": { "nameWithOwner": "me/app" } }
        ]))
        .unwrap();
        let range = Range::parse("2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z").unwrap();
        let got: Vec<_> = build(repos, merged, closed, range)
            .into_iter()
            .map(|e| (e.kind, e.title, e.number))
            .collect();
        assert_eq!(
            got,
            [
                (Kind::Due, "M1".to_string(), None),
                (Kind::IssueDue, "Todo".to_string(), Some(9)),
                (Kind::Release, "One".to_string(), None),
                (Kind::Release, "v2".to_string(), None),
                (Kind::Merged, "Fix".to_string(), Some(1)),
                (Kind::Closed, "Bug".to_string(), Some(3)),
            ]
        );
    }
}
