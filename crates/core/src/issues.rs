//! Open issues across the selected repos, from GitHub's issue search.

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::activity::{Issue, raw};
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
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Repository {
        name_with_owner: String,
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

#[cfg(test)]
mod tests {
    use super::*;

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
