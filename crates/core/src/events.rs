//! What happened in one repo lately and who did it, from GitHub's events API.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::gh::{self, GhError};

/// Events only carry a pull request's number, so the titles come from here.
const TITLES: &str = r#"
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { number title }
    }
  }
}"#;

/// Reads as "`actor` `action` `subject` #`number` `title`".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub actor: String,
    pub avatar_url: String,
    /// opened, closed, reopened, merged, commented on, approved, pushed to, published, ...
    pub action: String,
    pub subject: Subject,
    /// Of the issue or pull request.
    pub number: Option<u64>,
    /// The issue's or pull request's title, the release's name or the branch. None for a
    /// pull request that isn't among the 100 last updated ones.
    pub title: Option<String>,
    /// The page on github.com.
    pub url: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Subject {
    Push,
    Issue,
    Pull,
    Release,
}

#[derive(Deserialize)]
struct RawEvent {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    actor: Actor,
    /// Its shape depends on `kind`.
    payload: Value,
    created_at: String,
}

#[derive(Deserialize)]
struct Actor {
    login: String,
    avatar_url: String,
}

/// The latest events of `repo` (`owner/name`), newest first.
// ponytail: the last 100 events only (GitHub keeps 300); add pages if that's too few.
pub async fn events(repo: &str) -> Result<Vec<Event>, GhError> {
    #[derive(Deserialize)]
    struct Data {
        repository: Repository,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Repository {
        pull_requests: Pulls,
    }
    #[derive(Deserialize)]
    struct Pulls {
        nodes: Vec<Pull>,
    }
    #[derive(Deserialize)]
    struct Pull {
        number: u64,
        title: String,
    }
    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    let path = format!("repos/{repo}/events?per_page=100");
    let (raw, data) = tokio::try_join!(
        gh::rest::<Vec<RawEvent>>(&path),
        gh::graphql::<Data>(TITLES, json!({ "owner": owner, "name": name })),
    )?;
    let titles = data.repository.pull_requests.nodes;
    let titles = titles.into_iter().map(|p| (p.number, p.title)).collect();
    let mut events: Vec<Event> = raw
        .into_iter()
        .filter_map(|e| build(repo, e, &titles))
        .collect();
    // GitHub's order is only roughly by time.
    events.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(events)
}

/// None for events the timeline leaves out: branches, stars, forks, labels, assignees.
fn build(repo: &str, e: RawEvent, titles: &HashMap<u64, String>) -> Option<Event> {
    let text = |path: &str| e.payload.pointer(path)?.as_str();
    let action = text("/action").unwrap_or_default();
    let state_change = matches!(action, "opened" | "closed" | "reopened" | "merged");
    let web = format!("https://github.com/{repo}");

    let (subject, action, url) = match e.kind.as_str() {
        "PushEvent" => {
            let url = format!("{web}/compare/{}...{}", text("/before")?, text("/head")?);
            (Subject::Push, "pushed to", url)
        }
        "IssuesEvent" if state_change => {
            (Subject::Issue, action, text("/issue/html_url")?.to_string())
        }
        "IssueCommentEvent" if action == "created" => {
            // Comments on a pull request are issue comments too.
            let subject = match e.payload.pointer("/issue/pull_request") {
                Some(_) => Subject::Pull,
                None => Subject::Issue,
            };
            let url = text("/comment/html_url")?.to_string();
            (subject, "commented on", url)
        }
        "PullRequestEvent" if state_change => {
            let number = e.payload.pointer("/pull_request/number")?;
            (Subject::Pull, action, format!("{web}/pull/{number}"))
        }
        "PullRequestReviewEvent" if action == "created" => {
            let action = match text("/review/state")? {
                "approved" => "approved",
                "changes_requested" => "requested changes on",
                _ => "reviewed",
            };
            let url = text("/review/html_url")?.to_string();
            (Subject::Pull, action, url)
        }
        "PullRequestReviewCommentEvent" if action == "created" => {
            let url = text("/comment/html_url")?.to_string();
            (Subject::Pull, "commented on", url)
        }
        "ReleaseEvent" if action == "published" => (
            Subject::Release,
            action,
            text("/release/html_url")?.to_string(),
        ),
        _ => return None,
    };

    let number = ["/issue/number", "/pull_request/number"]
        .iter()
        .find_map(|p| e.payload.pointer(p)?.as_u64());
    let title = match subject {
        Subject::Push => text("/ref").map(|r| r.trim_start_matches("refs/heads/")),
        Subject::Release => text("/release/name")
            .filter(|n| !n.is_empty())
            .or_else(|| text("/release/tag_name")),
        Subject::Issue | Subject::Pull => {
            text("/issue/title").or_else(|| titles.get(&number?).map(String::as_str))
        }
    }
    .map(str::to_string);

    Some(Event {
        action: action.to_string(),
        subject,
        number,
        title,
        url,
        id: e.id,
        actor: e.actor.login,
        avatar_url: e.actor.avatar_url,
        created_at: e.created_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_events_and_skips_noise() {
        let issue = json!({ "number": 7, "title": "Bug", "html_url": "i7" });
        let on_pull = json!({ "number": 8, "title": "Fix", "pull_request": {} });
        let cases = [
            (
                "PushEvent",
                json!({ "ref": "refs/heads/feat/x", "before": "a", "head": "b" }),
                "pushed to Push - feat/x https://github.com/me/app/compare/a...b",
            ),
            (
                "IssuesEvent",
                json!({ "action": "closed", "issue": issue }),
                "closed Issue 7 Bug i7",
            ),
            (
                "IssuesEvent",
                json!({ "action": "labeled", "issue": issue }),
                "",
            ),
            (
                "IssueCommentEvent",
                json!({ "action": "created", "issue": issue, "comment": { "html_url": "c" } }),
                "commented on Issue 7 Bug c",
            ),
            (
                "IssueCommentEvent",
                json!({ "action": "created", "issue": on_pull, "comment": { "html_url": "c" } }),
                "commented on Pull 8 Fix c",
            ),
            (
                "PullRequestEvent",
                json!({ "action": "merged", "pull_request": { "number": 8 } }),
                "merged Pull 8 Fix from titles https://github.com/me/app/pull/8",
            ),
            (
                "PullRequestReviewEvent",
                json!({ "action": "created", "pull_request": { "number": 9 },
                        "review": { "state": "changes_requested", "html_url": "r" } }),
                "requested changes on Pull 9 - r",
            ),
            (
                "ReleaseEvent",
                json!({ "action": "published",
                        "release": { "name": "", "tag_name": "v1", "html_url": "r" } }),
                "published Release - v1 r",
            ),
            ("WatchEvent", json!({ "action": "started" }), ""),
        ];
        let titles = HashMap::from([(8, "Fix from titles".to_string())]);
        for (kind, payload, want) in cases {
            let raw = serde_json::from_value(json!({
                "id": "1", "type": kind, "payload": payload, "created_at": "t",
                "actor": { "login": "me", "avatar_url": "a" }
            }))
            .unwrap();
            let got = build("me/app", raw, &titles).map_or(String::new(), |e| {
                let number = e.number.map_or("-".into(), |n| n.to_string());
                let title = e.title.unwrap_or("-".into());
                format!("{} {:?} {number} {title} {}", e.action, e.subject, e.url)
            });
            assert_eq!(got, want, "{kind}");
        }
    }
}
