//! Publishes a mod's file to Modrinth, through `curl`. Errors are plain text for the user.

use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::gh;
use crate::releases::NewRelease;

const API: &str = "https://api.modrinth.com/v2";
/// Modrinth asks for one that identifies the app, and may block generic ones.
const USER_AGENT: &str = concat!("pop-dashboard/", env!("CARGO_PKG_VERSION"));

/// The Modrinth project of a repo, with what its newest version supports, to start from.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    #[serde(skip)]
    id: String,
    pub title: String,
    pub url: String,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
    /// Whether `MODRINTH_TOKEN` is set.
    pub has_token: bool,
}

/// What the form asks for on top of the release itself.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    /// Name of the uploaded file to send.
    pub file: String,
    pub game_versions: Vec<String>,
    pub loaders: Vec<String>,
}

/// `project` is a slug, an id or the project's URL, as written in the metadata.
pub async fn target(project: &str) -> Result<Target, String> {
    #[derive(Deserialize)]
    struct Project {
        id: String,
        slug: Option<String>,
        title: String,
        project_type: String,
    }
    #[derive(Deserialize)]
    struct Version {
        game_versions: Vec<String>,
        loaders: Vec<String>,
    }

    let slug = gh::encode_path(slug(project));
    let project_path = format!("project/{slug}");
    let versions_path = format!("project/{slug}/version?include_changelog=false");
    let (project, versions) = tokio::try_join!(
        get::<Project>(&project_path),
        get::<Vec<Version>>(&versions_path)
    )
    .map_err(|e| format!("Modrinth project `{project}`: {e}"))?;
    let newest = versions.into_iter().next();
    let (game_versions, loaders) =
        newest.map_or_else(Default::default, |v| (v.game_versions, v.loaders));
    Ok(Target {
        url: format!(
            "https://modrinth.com/{}/{}",
            project.project_type,
            project.slug.as_ref().unwrap_or(&project.id)
        ),
        id: project.id,
        title: project.title,
        game_versions,
        loaders,
        has_token: token().is_ok(),
    })
}

/// Finds everything that can be known to fail, so it's caught before the GitHub release
/// is made. Modrinth can still refuse the token or the file later.
pub async fn check(project: &str, options: &Options) -> Result<Target, String> {
    #[derive(Deserialize)]
    struct GameVersion {
        version: String,
    }
    #[derive(Deserialize)]
    struct Loader {
        name: String,
    }

    token()?;
    let allowed = [".jar", ".zip", ".mrpack", ".litemod"];
    if !allowed.iter().any(|ext| options.file.ends_with(ext)) {
        return Err(format!("Modrinth only takes {} files", allowed.join(", ")));
    }
    let (target, versions, loaders) = tokio::try_join!(
        target(project),
        get::<Vec<GameVersion>>("tag/game_version"),
        get::<Vec<Loader>>("tag/loader")
    )?;
    let versions: Vec<String> = versions.into_iter().map(|v| v.version).collect();
    let loaders: Vec<String> = loaders.into_iter().map(|l| l.name).collect();
    known("game version", &options.game_versions, &versions)?;
    known("loader", &options.loaders, &loaders)?;
    Ok(target)
}

/// Creates the version from the release's details and `file`; returns its URL. A GitHub
/// draft becomes a Modrinth draft, a pre-release a beta.
pub async fn publish(
    target: &Target,
    options: &Options,
    release: &NewRelease,
    file: &Path,
) -> Result<String, String> {
    #[derive(Deserialize)]
    struct Created {
        id: String,
    }

    // In a file next to the upload, because the notes can be too long for an argument.
    // Uploads never start with a dot, so it can't replace one.
    let data: PathBuf = file.with_file_name(".modrinth.json");
    tokio::fs::write(&data, version_data(target, options, release).to_string())
        .await
        .map_err(|e| format!("can't save the version's details: {e}"))?;
    let data = format!("data=<{}", data.display());
    let file = format!("file=@{}", file.display());
    let url = format!("{API}/version");
    let created: Created = curl(&["--form", &data, "--form", &file, &url], Some(&token()?)).await?;
    Ok(format!("{}/version/{}", target.url, created.id))
}

fn version_data(target: &Target, options: &Options, release: &NewRelease) -> Value {
    let tag = release.tag.as_str();
    // `v1.2.0` is a tag; the version is `1.2.0`.
    let number = tag
        .strip_prefix('v')
        .filter(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
        .unwrap_or(tag);
    let title = if release.title.is_empty() {
        tag
    } else {
        &release.title
    };
    json!({
        "project_id": target.id,
        "name": title,
        "version_number": number,
        "changelog": release.notes,
        "dependencies": [],
        "game_versions": options.game_versions,
        "loaders": options.loaders,
        "version_type": if release.prerelease { "beta" } else { "release" },
        "status": if release.draft { "draft" } else { "listed" },
        "featured": false,
        "file_parts": ["file"],
        "primary_file": "file",
    })
}

/// The last part of a slug, id or `https://modrinth.com/mod/<slug>`.
fn slug(project: &str) -> &str {
    let project = project.trim().trim_end_matches('/');
    project.rsplit('/').next().unwrap_or(project)
}

fn known(what: &str, asked: &[String], all: &[String]) -> Result<(), String> {
    if asked.is_empty() {
        return Err(format!("Modrinth needs at least one {what}"));
    }
    match asked.iter().find(|a| !all.contains(a)) {
        Some(unknown) => Err(format!("Modrinth has no {what} `{unknown}`")),
        None => Ok(()),
    }
}

/// Whether `MODRINTH_TOKEN` is set to something that can be a token.
pub fn has_token() -> bool {
    token().is_ok()
}

fn token() -> Result<String, String> {
    let token = std::env::var("MODRINTH_TOKEN").unwrap_or_default();
    let token = token.trim();
    if token.is_empty() {
        return Err("MODRINTH_TOKEN is not set. Set it and restart the server".into());
    }
    // It goes into a quoted line of curl's config.
    if !token
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c))
    {
        return Err("MODRINTH_TOKEN has characters a token can't have".into());
    }
    Ok(token.to_string())
}

async fn get<T: DeserializeOwned>(path: &str) -> Result<T, String> {
    curl(&[&format!("{API}/{path}")], None).await
}

async fn curl<T: DeserializeOwned>(args: &[&str], token: Option<&str>) -> Result<T, String> {
    // --disable: ignore the user's ~/.curlrc. The token goes through stdin, so it doesn't
    // show up in the process list.
    let mut all = vec!["--disable", "--silent", "--show-error", "--config", "-"];
    all.extend(["--user-agent", USER_AGENT, "--connect-timeout", "10"]);
    all.extend(["--write-out", "\n%{http_code}"]);
    all.extend(args);
    let config = token.map_or_else(String::new, |t| {
        format!("header = \"Authorization: {t}\"\n")
    });
    let out = gh::run_program("curl", &all, config.as_bytes())
        .await
        .map_err(|e| format!("can't run curl: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("can't reach Modrinth: {}", err.trim()));
    }
    parse(&String::from_utf8_lossy(&out.stdout))
}

/// `out` is the body, then the HTTP status on its own line.
fn parse<T: DeserializeOwned>(out: &str) -> Result<T, String> {
    let (body, status) = out.rsplit_once('\n').unwrap_or(("", out));
    if !status.starts_with('2') {
        let description = serde_json::from_str::<Value>(body)
            .ok()
            .and_then(|v| v["description"].as_str().map(String::from));
        return Err(match (description, status) {
            (Some(d), _) => d,
            (None, "404") => "not found".into(),
            (None, _) => format!("Modrinth answered HTTP {status}"),
        });
    }
    serde_json::from_str(body).map_err(|e| format!("unexpected answer from Modrinth: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_from_release() {
        let target = Target {
            id: "AAA".into(),
            title: "Mod".into(),
            url: String::new(),
            game_versions: vec![],
            loaders: vec![],
            has_token: true,
        };
        let options = Options {
            file: "a.jar".into(),
            game_versions: vec!["1.21".into()],
            loaders: vec!["fabric".into()],
        };
        let mut release = NewRelease {
            tag: "v1.2.0".into(),
            ..Default::default()
        };
        let v = version_data(&target, &options, &release);
        assert_eq!(v["version_number"], "1.2.0");
        assert_eq!(v["name"], "v1.2.0");
        assert_eq!(
            (&v["version_type"], &v["status"]),
            (&json!("release"), &json!("listed"))
        );

        release.tag = "vanilla-1".into();
        release.title = "Big one".into();
        release.draft = true;
        release.prerelease = true;
        let v = version_data(&target, &options, &release);
        assert_eq!(v["version_number"], "vanilla-1");
        assert_eq!(v["name"], "Big one");
        assert_eq!(
            (&v["version_type"], &v["status"]),
            (&json!("beta"), &json!("draft"))
        );
    }

    #[test]
    fn reads_slugs_and_answers() {
        assert_eq!(slug("sodium"), "sodium");
        assert_eq!(slug(" https://modrinth.com/mod/sodium/ "), "sodium");

        assert_eq!(parse::<Value>("{\"id\":\"x\"}\n200").unwrap()["id"], "x");
        let refused = "{\"error\":\"unauthorized\",\"description\":\"Bad token\"}\n401";
        assert_eq!(parse::<Value>(refused).unwrap_err(), "Bad token");
        assert_eq!(parse::<Value>("\n404").unwrap_err(), "not found");

        let all = ["fabric".to_string()];
        assert!(known("loader", &all, &all).is_ok());
        assert!(known("loader", &[], &all).is_err());
        assert!(
            known("loader", &["Fabrik".into()], &all)
                .unwrap_err()
                .contains("Fabrik")
        );
    }
}
