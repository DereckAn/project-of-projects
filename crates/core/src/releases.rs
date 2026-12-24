//! What a repo has published: releases with their files, and GitHub Packages.

use std::path::PathBuf;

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

/// What the form sends for a new release, next to its files.
#[derive(Debug, Default)]
pub struct NewRelease {
    /// Created from the default branch when the repo doesn't have it yet.
    pub tag: String,
    /// Empty: GitHub shows the tag instead.
    pub title: String,
    /// Markdown.
    pub notes: String,
    pub draft: bool,
    pub prerelease: bool,
}

/// Creates a release with `files` attached and returns its URL. `gh` keeps it a draft
/// until every file is uploaded, so a half-uploaded release is never public.
pub async fn create(repo: &str, new: &NewRelease, files: &[PathBuf]) -> Result<String, GhError> {
    let args = create_args(repo, new, files);
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = gh::run(&args, new.notes.as_bytes()).await?;
    gh::clear_cache();
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
    }
    Err(
        match gh::rest_error(&String::from_utf8_lossy(&out.stderr)) {
            // Here 422 means GitHub refused the values, e.g. an invalid tag.
            GhError::NotFound(msg) if msg.contains("HTTP 422") => GhError::Other(msg),
            e => e,
        },
    )
}

fn create_args(repo: &str, new: &NewRelease, files: &[PathBuf]) -> Vec<String> {
    let mut args: Vec<String> = ["release", "create", "--repo", repo, "--notes-file", "-"]
        .map(String::from)
        .into();
    if !new.title.is_empty() {
        args.extend(["--title".into(), new.title.clone()]);
    }
    if new.draft {
        args.push("--draft".into());
    }
    if new.prerelease {
        args.push("--prerelease".into());
    }
    // After `--`, a tag starting with `-` isn't read as a flag.
    args.extend(["--".into(), new.tag.clone()]);
    args.extend(files.iter().map(|f| f.to_string_lossy().into_owned()));
    args
}

/// A safe name for an uploaded file, or None if nothing usable is left. GitHub replaces
/// special characters with `.` anyway; doing it first keeps the file inside its folder
/// and stops `gh` from reading `#` as a label and `*?[]` as a pattern.
pub fn asset_name(name: &str) -> Option<String> {
    let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let safe: String = name
        .chars()
        .map(|c| match c {
            '-' | '_' | '+' => c,
            _ if c.is_ascii_alphanumeric() => c,
            _ => '.',
        })
        .collect();
    let safe = safe.trim_matches('.');
    (!safe.is_empty()).then(|| safe.to_string())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn asset_names_are_safe() {
        let name = |n| asset_name(n).unwrap_or_default();
        assert_eq!(name("mod-1.0+mc1.21.jar"), "mod-1.0+mc1.21.jar");
        assert_eq!(name("My Mod [1.21]#x*.jar"), "My.Mod..1.21..x..jar");
        assert_eq!(name("../../.ssh/config"), "config");
        assert_eq!(name("C:\\tmp\\a.exe"), "a.exe");
        assert_eq!(asset_name(".."), None);
        assert_eq!(asset_name("a/"), None);
    }

    #[test]
    fn tag_is_never_a_flag() {
        let new = NewRelease {
            tag: "--repo=x/y".into(),
            draft: true,
            ..Default::default()
        };
        let args = create_args("me/app", &new, &["/t/a.jar".into()]);
        assert_eq!(args[2..4], ["--repo", "me/app"]);
        assert_eq!(args[6..], ["--draft", "--", "--repo=x/y", "/t/a.jar"]);
    }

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
