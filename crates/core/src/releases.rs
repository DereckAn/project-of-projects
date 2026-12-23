//! What a repo has published: releases with their files, and GitHub Packages.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::gh::{self, GhError};

/// The registries GitHub lists packages from; the API only takes one type per call.
const PACKAGE_TYPES: [&str; 5] = ["container", "npm", "maven", "nuget", "rubygems"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Published {
    /// Newest first.
    pub releases: Vec<Release>,
    /// None when they couldn't be read; `packages_error` says why.
    pub packages: Option<Vec<Package>>,
    pub packages_error: Option<String>,
}

// These are read from GitHub's REST API (snake_case) and sent to the UI in camelCase.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct Release {
    pub tag_name: String,
    pub name: Option<String>,
    #[serde(rename(deserialize = "html_url"))]
    pub url: String,
    /// None for drafts.
    pub published_at: Option<String>,
    #[serde(rename(deserialize = "prerelease"))]
    pub is_prerelease: bool,
    #[serde(rename(deserialize = "draft"))]
    pub is_draft: bool,
    pub assets: Vec<Asset>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct Asset {
    pub name: String,
    /// Bytes.
    pub size: u64,
    pub download_count: u64,
    #[serde(rename(deserialize = "browser_download_url"))]
    pub download_url: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct Package {
    pub name: String,
    /// One of [`PACKAGE_TYPES`].
    pub package_type: String,
    pub visibility: String,
    pub version_count: u32,
    /// ISO 8601, as GitHub returns it.
    pub updated_at: String,
    #[serde(rename(deserialize = "html_url"))]
    pub url: String,
    /// None when the package isn't linked to a repo.
    #[serde(skip_serializing)]
    repository: Option<Repository>,
}

#[derive(Debug, Deserialize)]
struct Repository {
    full_name: String,
}

impl Package {
    /// Whether the package is linked to `repo` (`owner/name`).
    pub fn is_from(&self, repo: &str) -> bool {
        self.repository
            .as_ref()
            .is_some_and(|r| r.full_name.eq_ignore_ascii_case(repo))
    }
}

/// Fetches a repo's releases and packages. `repo` is `owner/name`. Failing to read the
/// packages (often a missing scope) doesn't hide the releases.
/// ponytail: the newest 100 releases; add paging when a project has more.
pub async fn published(repo: &str) -> Result<Published, GhError> {
    let (owner, _) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    // REST, not GraphQL: that one fails with "Resource limits exceeded" at about 1000 files.
    let path = format!("repos/{repo}/releases?per_page=100");
    let (releases, packages) = tokio::join!(gh::rest(&path), packages(owner));
    let releases = releases?;
    let (packages, packages_error) = match packages {
        Ok(all) => (
            Some(all.into_iter().filter(|p| p.is_from(repo)).collect()),
            None,
        ),
        Err(e) => (None, Some(e.to_string())),
    };
    Ok(Published {
        releases,
        packages,
        packages_error,
    })
}

/// Every package of `owner` that the login can see, of all types.
/// ponytail: the first 100 of each type; add paging when an owner has more.
pub async fn packages(owner: &str) -> Result<Vec<Package>, GhError> {
    let list = |kind: &str| {
        let path = format!("users/{owner}/packages?package_type={kind}&per_page=100");
        async move { gh::rest::<Vec<Value>>(&path).await }
    };
    // A missing scope is cached too (as null): errors normally aren't, and every catalog
    // load would repeat five calls that can't succeed.
    let all = gh::cached(format!("packages {owner}"), async {
        let [a, b, c, d, e] = PACKAGE_TYPES.map(list);
        match tokio::try_join!(a, b, c, d, e) {
            Ok((a, b, c, d, e)) => Ok(Value::Array([a, b, c, d, e].concat())),
            Err(GhError::MissingPackagesScope) => Ok(Value::Null),
            Err(e) => Err(e),
        }
    })
    .await?;
    if all.is_null() {
        return Err(GhError::MissingPackagesScope);
    }
    serde_json::from_value(all).map_err(|e| GhError::Other(format!("unexpected data: {e}")))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn reads_files_and_matches_packages() {
        let r: Release = serde_json::from_value(json!({
            "tag_name": "v1", "name": null, "html_url": "u", "published_at": null,
            "prerelease": false, "draft": true,
            "assets": [{
                "name": "a.jar", "size": 5, "download_count": 2, "browser_download_url": "d"
            }]
        }))
        .unwrap();
        let out = serde_json::to_value(&r).unwrap();
        assert_eq!(out["tagName"], "v1");
        assert_eq!(out["isDraft"], true);
        assert_eq!(out["assets"][0]["downloadUrl"], "d");

        // The shape of GitHub's REST docs, trimmed.
        let package = |repository: Value| -> Package {
            serde_json::from_value(json!({
                "id": 1, "name": "app", "package_type": "container", "visibility": "public",
                "version_count": 3, "updated_at": "2026-12-01T00:00:00Z",
                "html_url": "h", "repository": repository
            }))
            .unwrap()
        };
        let p = package(json!({ "id": 2, "full_name": "Me/App" }));
        assert!(p.is_from("me/app"));
        assert!(!p.is_from("me/app2"));
        let out = serde_json::to_value(&p).unwrap();
        assert_eq!(out["packageType"], "container");
        assert!(out.get("repository").is_none());
        assert!(!package(Value::Null).is_from("me/app"));
    }
}
