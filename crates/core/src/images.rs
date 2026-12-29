//! Changes the images of an initialized repo, in a pull request.

use base64::Engine;
use base64::prelude::BASE64_STANDARD;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::activity::{image_files, raw};
use crate::gh::{self, GhError};
use crate::meta;

/// The pull request's branch. The project page finds the open pull request by this name.
pub const BRANCH: &str = "project-images";

const TITLE: &str = "chore: update project images";

const DIR: &str = "proj-images";

pub struct Upload {
    /// Only the file name. For the cover, just its extension counts.
    pub name: String,
    pub bytes: Vec<u8>,
}

#[derive(Default)]
pub struct Change {
    pub cover: Option<Upload>,
    /// Added to the gallery. One named like a file already there replaces it.
    pub gallery: Vec<Upload>,
    /// Paths of files to delete, e.g. `proj-images/shot1.webp`.
    pub remove: Vec<String>,
}

#[derive(Debug, PartialEq)]
struct Plan {
    /// The new text of `.project-metadata.mdx`.
    metadata: String,
    /// The new cover's path.
    cover: Option<String>,
    delete: Vec<String>,
}

/// What `change` does to a repo with this metadata and these image `files` (repo paths).
/// Errors are messages for the user.
fn plan(text: Option<&str>, files: &[String], change: &Change) -> Result<Plan, String> {
    let path = |name: &str| format!("{DIR}/{name}");
    let relative = |p: &str| p.trim_start_matches('/').to_string();
    let mut images = meta::parse(text).map_err(|e| e.to_string())?.images;
    let mut gallery = images.gallery.take().unwrap_or_default();
    let mut delete = change.remove.clone();
    if let Some(p) = delete.iter().find(|p| !files.contains(p)) {
        return Err(format!("{p} is not in the repo anymore. Refresh the page"));
    }

    let old = images.cover.as_deref().map(relative);
    let cover = change.cover.as_ref().map(|c| {
        let ext = c.name.rsplit('.').next().unwrap_or_default();
        let ext = ext.to_ascii_lowercase();
        // A name not in use, because browsers and the portfolio keep the old image a while.
        let names = std::iter::once(path(&format!("cover.{ext}")))
            .chain((2..).map(|n| path(&format!("cover-{n}.{ext}"))));
        let taken =
            |p: &String| files.contains(p) || change.gallery.iter().any(|g| path(&g.name) == **p);
        names.into_iter().find(|p| !taken(p)).unwrap()
    });
    if let Some(new) = &cover {
        if let Some(old) = old
            && files.contains(&old)
            && !delete.contains(&old)
            && !gallery.iter().any(|g| relative(g) == old)
        {
            delete.push(old);
        }
        images.cover = Some(format!("/{new}"));
    } else if old.is_some_and(|old| delete.contains(&old)) {
        images.cover = None;
    }

    gallery.retain(|g| !delete.contains(&relative(g)));
    for upload in &change.gallery {
        let new = path(&upload.name);
        delete.retain(|d| *d != new);
        if !gallery.iter().any(|g| relative(g) == new) {
            gallery.push(format!("/{new}"));
        }
    }
    images.gallery = Some(gallery);
    Ok(Plan {
        metadata: meta::set_images(text.unwrap_or_default(), &images)?,
        cover,
        delete,
    })
}

const REPO: &str = r#"
query($owner: String!, $name: String!, $branch: String!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name target { oid } }
    metadata: object(expression: "HEAD:.project-metadata.mdx") { ... on Blob { text } }
    images: object(expression: "HEAD:proj-images") { ... on Tree { entries { name type } } }
    open: pullRequests(headRefName: $branch, states: OPEN, first: 5) { nodes { url isCrossRepository } }
  }
}"#;

#[derive(Debug, Serialize, Deserialize)]
pub struct Opened {
    pub number: u32,
}

/// Opens a pull request with `change` for `repo` (`owner/name`). The inner error is a
/// message for the user about something they can fix.
pub async fn open_pr(repo: &str, change: &Change) -> Result<Result<Opened, String>, GhError> {
    #[derive(Deserialize)]
    struct Data {
        repository: Repository,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Repository {
        default_branch_ref: Option<Branch>,
        metadata: Option<Blob>,
        images: Option<raw::Tree>,
        open: raw::Nodes<Pull>,
    }
    #[derive(Deserialize)]
    struct Branch {
        name: String,
        target: Target,
    }
    #[derive(Deserialize)]
    struct Target {
        oid: String,
    }
    #[derive(Deserialize)]
    struct Blob {
        text: Option<String>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Pull {
        url: String,
        is_cross_repository: bool,
    }

    let (owner, name) = repo
        .split_once('/')
        .ok_or_else(|| GhError::Other(format!("`{repo}` is not owner/name")))?;
    let vars = json!({ "owner": owner, "name": name, "branch": BRANCH });
    let r = gh::graphql_fresh::<Data>(REPO, vars).await?.repository;
    if let Some(p) = r.open.nodes.iter().find(|p| !p.is_cross_repository) {
        let url = &p.url;
        return Ok(Err(format!("Merge or close {url} first")));
    }
    let Some(base) = r.default_branch_ref else {
        return Ok(Err(format!("{repo} is empty")));
    };
    let files: Vec<String> = image_files(r.images)
        .map(|n| format!("{DIR}/{n}"))
        .collect();
    let text = r.metadata.and_then(|b| b.text);
    let plan = match plan(text.as_deref(), &files, change) {
        Ok(plan) => plan,
        Err(e) => return Ok(Err(e)),
    };

    // A closed or merged pull request can leave the branch behind.
    let head = &base.target.oid;
    let create = json!({ "ref": format!("refs/heads/{BRANCH}"), "sha": head });
    if gh::write("POST", &format!("repos/{repo}/git/refs"), Some(create))
        .await
        .is_err()
    {
        let path = format!("repos/{repo}/git/refs/heads/{BRANCH}");
        gh::write("PATCH", &path, Some(json!({ "sha": head, "force": true }))).await?;
    }
    let _: Value = gh::graphql_fresh(
        "mutation($input: CreateCommitOnBranchInput!) { \
           createCommitOnBranch(input: $input) { commit { oid } } }",
        json!({ "input": commit(repo, head, &plan, change) }),
    )
    .await?;
    let body = json!({
        "title": TITLE, "head": BRANCH, "base": base.name,
        "body": "Changes the images in `proj-images/` and in `.project-metadata.mdx`.",
    });
    let created = gh::send("POST", &format!("repos/{repo}/pulls"), Some(body)).await?;
    serde_json::from_slice(&created)
        .map(Ok)
        .map_err(|e| GhError::Other(format!("unexpected response: {e}")))
}

/// GitHub's `CreateCommitOnBranchInput`.
fn commit(repo: &str, head: &str, plan: &Plan, change: &Change) -> Value {
    let file = |path: &str, bytes: &[u8]| json!({ "path": path, "contents": BASE64_STANDARD.encode(bytes) });
    let mut additions = vec![file(".project-metadata.mdx", plan.metadata.as_bytes())];
    if let (Some(path), Some(cover)) = (&plan.cover, &change.cover) {
        additions.push(file(path, &cover.bytes));
    }
    let gallery = change.gallery.iter();
    additions.extend(gallery.map(|g| file(&format!("{DIR}/{}", g.name), &g.bytes)));
    let deletions: Vec<Value> = plan.delete.iter().map(|p| json!({ "path": p })).collect();
    json!({
        "branch": { "repositoryNameWithOwner": repo, "branchName": BRANCH },
        "expectedHeadOid": head,
        "message": { "headline": TITLE },
        "fileChanges": { "additions": additions, "deletions": deletions },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEXT: &str = "---
title: 'app'
category: web
type: small
status: active
technologies: [Rust]
images:
  cover: /proj-images/cover.png
  gallery:
    - /proj-images/a.png
    - /proj-images/b.png
lastUpdated: '2026-01-01' # kept
---
# app
images: also kept
";

    fn upload(name: &str) -> Upload {
        let bytes = b"x".to_vec();
        Upload {
            name: name.into(),
            bytes,
        }
    }

    #[test]
    fn plans_changes() {
        let files = ["cover.png", "a.png", "b.png"].map(|n| format!("proj-images/{n}"));
        let change = Change {
            cover: Some(upload("Photo.PNG")),
            gallery: vec![upload("b.png"), upload("c.webp")],
            remove: vec!["proj-images/a.png".into()],
        };
        let p = plan(Some(TEXT), &files, &change).unwrap();
        assert_eq!(p.cover.as_deref(), Some("proj-images/cover-2.png"));
        assert_eq!(p.delete, ["proj-images/a.png", "proj-images/cover.png"]);
        let block = "\nimages:
  cover: /proj-images/cover-2.png
  gallery:
    - /proj-images/b.png
    - /proj-images/c.webp
lastUpdated: '2026-01-01' # kept
---
# app
images: also kept
";
        assert!(p.metadata.ends_with(block), "{}", p.metadata);
        assert!(p.metadata.starts_with("---\ntitle: 'app'\n"));
        let c = commit("me/app", "abc", &p, &change);
        assert_eq!(c["fileChanges"]["additions"][1]["contents"], "eA==");

        // The metadata names a cover that isn't there, and is then left without one.
        let p = plan(Some(TEXT), &files[1..], &Change::default()).unwrap();
        assert!(p.delete.is_empty());
        let remove = files.to_vec();
        let all = Change {
            remove,
            ..Default::default()
        };
        let p = plan(Some(TEXT), &files, &all).unwrap();
        assert!(p.metadata.contains("\nimages:\n  gallery: []\nlastUpdated"));
        assert!(plan(Some(TEXT), &[], &all).is_err());
        assert!(plan(None, &files, &all).is_err());
    }
}
