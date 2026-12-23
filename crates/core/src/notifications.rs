//! GitHub notifications for the selected repos: list them and mark them read.

use serde::{Deserialize, Serialize};

use crate::gh::{self, GhError};

/// GitHub's maximum page size for notifications.
const PER_PAGE: usize = 50;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    /// Thread id, for [`mark_read`].
    pub id: String,
    /// `owner/name`.
    pub repo: String,
    pub title: String,
    /// Issue, PullRequest, Release, CheckSuite, Discussion, ...
    pub kind: String,
    /// Why it was sent: mention, review_requested, assign, author, ci_activity, ...
    pub reason: String,
    pub unread: bool,
    pub updated_at: String,
    /// The page on github.com.
    pub url: String,
}

#[derive(Deserialize)]
struct Thread {
    id: String,
    repository: Repository,
    subject: Subject,
    reason: String,
    unread: bool,
    updated_at: String,
}

#[derive(Deserialize)]
struct Repository {
    full_name: String,
}

#[derive(Deserialize)]
struct Subject {
    title: String,
    /// REST API URL; null for CI runs and discussions.
    url: Option<String>,
    #[serde(rename = "type")]
    kind: String,
}

/// Notifications of `repos`, newest first: only unread ones, or read ones too with `all`.
pub async fn list(repos: &[String], all: bool) -> Result<Vec<Notification>, GhError> {
    let mut out = Vec::new();
    if repos.is_empty() {
        return Ok(out);
    }
    for page in 1.. {
        let threads: Vec<Thread> = gh::rest(&format!(
            "notifications?all={all}&per_page={PER_PAGE}&page={page}"
        ))
        .await?;
        let last = threads.len() < PER_PAGE;
        out.extend(selected(threads, repos));
        if last {
            break;
        }
    }
    Ok(out)
}

fn selected(threads: Vec<Thread>, repos: &[String]) -> impl Iterator<Item = Notification> {
    threads
        .into_iter()
        .filter(|t| {
            repos
                .iter()
                .any(|r| r.eq_ignore_ascii_case(&t.repository.full_name))
        })
        .map(|t| Notification {
            url: web_url(&t.repository.full_name, &t.subject),
            id: t.id,
            repo: t.repository.full_name,
            title: t.subject.title,
            kind: t.subject.kind,
            reason: t.reason,
            unread: t.unread,
            updated_at: t.updated_at,
        })
}

/// The github.com page for a subject. GitHub only sends API URLs, and those don't
/// identify a release's page or a CI run, so these link to the repo's list instead.
fn web_url(repo: &str, subject: &Subject) -> String {
    let id = subject.url.as_deref().and_then(|u| u.rsplit('/').next());
    let path = match (subject.kind.as_str(), id) {
        ("Issue", Some(n)) => format!("/issues/{n}"),
        ("PullRequest", Some(n)) => format!("/pull/{n}"),
        ("Commit", Some(sha)) => format!("/commit/{sha}"),
        ("Release", _) => "/releases".into(),
        ("CheckSuite", _) => "/actions".into(),
        ("Discussion", _) => "/discussions".into(),
        _ => String::new(),
    };
    format!("https://github.com/{repo}{path}")
}

/// Marks one notification thread as read on GitHub.
pub async fn mark_read(id: u64) -> Result<(), GhError> {
    let res = write("PATCH", &format!("notifications/threads/{id}")).await;
    gh::clear_cache();
    res
}

/// Marks every notification of `repos` as read. Goes repo by repo because GitHub's
/// global endpoint would also clear repos that aren't in the dashboard.
pub async fn mark_all_read(repos: &[String]) -> Result<(), GhError> {
    let mut res = Ok(());
    for repo in repos {
        res = write("PUT", &format!("repos/{repo}/notifications")).await;
        if res.is_err() {
            break;
        }
    }
    // Even after a failure, some repos may already be marked.
    gh::clear_cache();
    res
}

async fn write(method: &str, path: &str) -> Result<(), GhError> {
    let out = gh::run(&["api", "--method", method, path], b"").await?;
    if out.status.success() {
        Ok(())
    } else {
        Err(gh::rest_error(&String::from_utf8_lossy(&out.stderr)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_selected_repos_and_links_to_github() {
        let thread = |id: &str, repo: &str, kind: &str, url: Option<&str>| {
            serde_json::json!({
                "id": id, "reason": "mention", "unread": true,
                "updated_at": "2026-12-22T14:13:49Z",
                "repository": { "full_name": repo },
                "subject": { "title": "t", "type": kind, "url": url }
            })
        };
        let api = "https://api.github.com/repos/me/app";
        let threads: Vec<Thread> = serde_json::from_value(serde_json::json!([
            thread(
                "1",
                "me/app",
                "PullRequest",
                Some(&format!("{api}/pulls/58"))
            ),
            thread(
                "2",
                "other/repo",
                "Issue",
                Some("https://api.github.com/x/1")
            ),
            thread("3", "Me/App", "Issue", Some(&format!("{api}/issues/7"))),
            thread("4", "me/app", "CheckSuite", None),
            thread(
                "5",
                "me/app",
                "Release",
                Some(&format!("{api}/releases/491508517"))
            ),
            thread("6", "me/app", "SomethingNew", None),
        ]))
        .unwrap();

        let got: Vec<(String, String)> = selected(threads, &["me/app".into()])
            .map(|n| (n.id, n.url))
            .collect();
        let want = [
            ("1", "https://github.com/me/app/pull/58"),
            ("3", "https://github.com/Me/App/issues/7"),
            ("4", "https://github.com/me/app/actions"),
            ("5", "https://github.com/me/app/releases"),
            ("6", "https://github.com/me/app"),
        ];
        assert_eq!(got, want.map(|(id, url)| (id.to_string(), url.to_string())));
    }
}
