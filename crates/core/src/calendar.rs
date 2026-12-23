//! What's due and what shipped in a period, across the selected repos.

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::activity::raw::Nodes;
use crate::gh::{self, GhError};

// ponytail: the last 50 releases and milestones of each repo; follow pages if older
// months need more.
const FIELDS: &str = r#"
nameWithOwner
milestones(first: 50, orderBy: {field: DUE_DATE, direction: DESC}) { nodes { title url dueOn } }
releases(first: 50, orderBy: {field: CREATED_AT, direction: DESC}) {
  nodes { tagName name url publishedAt isDraft }
}"#;

const MERGED: &str = r#"
query($query: String!, $cursor: String) {
  search(type: ISSUE, query: $query, first: 100, after: $cursor) {
    nodes {
      ... on PullRequest { number title url mergedAt repository { nameWithOwner } }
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
    /// Of a merged pull request.
    pub number: Option<u32>,
    pub title: String,
    pub url: String,
    /// When it happened. For `Due`, a day: only the date part counts, in any time zone.
    pub at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// A milestone's due date.
    Due,
    Release,
    /// A merged pull request.
    Merged,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pull {
    number: u32,
    title: String,
    url: String,
    merged_at: String,
    repository: PullRepo,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PullRepo {
    name_with_owner: String,
}

/// Due milestones, releases and merged pull requests of `repos` in `range`: by kind, then
/// oldest first.
pub async fn calendar(repos: &[String], range: Range) -> Result<Vec<Entry>, GhError> {
    let (repos, pulls) = tokio::try_join!(
        gh::per_repo::<Repo>(repos, "", FIELDS, Default::default()),
        merged(repos, range),
    )?;
    Ok(build(repos, pulls, range))
}

fn build(repos: Vec<Repo>, pulls: Vec<Pull>, range: Range) -> Vec<Entry> {
    let mut entries = Vec::new();
    for r in repos {
        for m in r.milestones.nodes {
            let Some(at) = m.due_on.filter(|d| range.contains(d)) else {
                continue;
            };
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
    let pulls = pulls.into_iter().filter(|p| range.contains(&p.merged_at));
    entries.extend(pulls.map(|p| Entry {
        kind: Kind::Merged,
        repo: p.repository.name_with_owner,
        number: Some(p.number),
        title: p.title,
        url: p.url,
        at: p.merged_at,
    }));
    entries.sort_by(|a, b| (a.kind as u8, &a.at).cmp(&(b.kind as u8, &b.at)));
    entries
}

/// Pull requests merged in `range`. GitHub's search returns at most 1000.
async fn merged(repos: &[String], range: Range) -> Result<Vec<Pull>, GhError> {
    #[derive(Deserialize)]
    struct Data {
        search: Page,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Page {
        nodes: Vec<Pull>,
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
    let mut query = format!(
        "is:pr is:merged merged:{}..{}",
        day(range.from),
        day(range.to)
    );
    for repo in repos {
        query += &format!(" repo:{repo}");
    }
    let mut cursor: Option<String> = None;
    loop {
        let data: Data = gh::graphql(MERGED, json!({ "query": query, "cursor": cursor })).await?;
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
                { "title": "M1", "url": "m1", "dueOn": "2026-12-31T00:00:00Z" },
                { "title": "M2", "url": "m2", "dueOn": "2027-01-01T00:00:00Z" },
                { "title": "M3", "url": "m3", "dueOn": null }
            ] },
            "releases": { "nodes": [
                { "tagName": "v2", "name": "", "url": "r2", "publishedAt": "2026-12-09T00:00:00Z", "isDraft": false },
                { "tagName": "v1", "name": "One", "url": "r1", "publishedAt": "2026-12-01T00:00:00Z", "isDraft": false },
                { "tagName": "v3", "name": null, "url": "r3", "publishedAt": null, "isDraft": true }
            ] }
        }]))
        .unwrap();
        let pulls = serde_json::from_value(json!([
            { "number": 1, "title": "Fix", "url": "p1", "mergedAt": "2026-12-05T00:00:00Z",
              "repository": { "nameWithOwner": "me/app" } },
            { "number": 2, "title": "Late", "url": "p2", "mergedAt": "2027-01-01T00:00:00Z",
              "repository": { "nameWithOwner": "me/app" } }
        ]))
        .unwrap();
        let range = Range::parse("2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z").unwrap();
        let got: Vec<_> = build(repos, pulls, range)
            .into_iter()
            .map(|e| (e.kind, e.title, e.number))
            .collect();
        assert_eq!(
            got,
            [
                (Kind::Due, "M1".to_string(), None),
                (Kind::Release, "One".to_string(), None),
                (Kind::Release, "v2".to_string(), None),
                (Kind::Merged, "Fix".to_string(), Some(1)),
            ]
        );
    }
}
