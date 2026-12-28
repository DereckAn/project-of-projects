//! `projects.toml`: the selected repos, the only state this app stores.

use std::fmt;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::Mutex;
use toml::value::Datetime;

use crate::gh::{self, GhError};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Project {
    /// `owner/name`.
    pub repo: String,
    /// TOML date, e.g. `added = 2026-12-13`.
    pub added: Datetime,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pinned: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct File {
    #[serde(default)]
    project: Vec<Project>,
}

#[derive(Debug)]
pub enum StoreError {
    Io(std::io::Error),
    /// The file exists but isn't valid TOML in the expected shape.
    Parse(String),
    /// The repo to keep it in is public.
    Public,
    Gh(GhError),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(e) => write!(f, "projects.toml: {e}"),
            Self::Parse(e) => write!(f, "projects.toml is invalid: {e}"),
            Self::Public => write!(
                f,
                "the repo in POP_STORE_REPO is public. Make it private: the list can name private repos"
            ),
            Self::Gh(e) => write!(f, "can't use the repo in POP_STORE_REPO: {e}"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<std::io::Error> for StoreError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}

impl From<GhError> for StoreError {
    fn from(e: GhError) -> Self {
        Self::Gh(e)
    }
}

/// Where `projects.toml` is kept.
#[derive(Debug, Clone, PartialEq)]
pub enum Store {
    File(PathBuf),
    /// A private GitHub repo (`owner/name`), for servers that lose their files.
    Repo(String),
}

impl fmt::Display for Store {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::File(path) => write!(f, "{}", path.display()),
            Self::Repo(repo) => write!(f, "github.com/{repo}"),
        }
    }
}

/// One change at a time, so two can't start from the same list.
static EDIT: Mutex<()> = Mutex::const_new(());

impl Store {
    /// The repo in `POP_STORE_REPO`, or else the file `$POP_DATA_DIR/projects.toml`, by
    /// default in the current directory.
    pub fn from_env() -> Result<Self, String> {
        if let Some(repo) = std::env::var("POP_STORE_REPO")
            .ok()
            .filter(|r| !r.is_empty())
        {
            let repo = gh::parse_repo(&repo).map_err(|e| format!("POP_STORE_REPO: {e}"))?;
            return Ok(Self::Repo(repo.to_string()));
        }
        let dir = std::env::var_os("POP_DATA_DIR").unwrap_or_else(|| ".".into());
        let path = std::path::absolute(PathBuf::from(dir).join("projects.toml"))
            .map_err(|e| format!("POP_DATA_DIR: {e}"))?;
        Ok(Self::File(path))
    }

    /// The selected projects. A missing file means none are selected yet. From GitHub it can
    /// be as old as the cache allows.
    pub async fn load(&self) -> Result<Vec<Project>, StoreError> {
        match self {
            Self::File(path) => load_file(path),
            Self::Repo(repo) => {
                let (owner, name) = repo.split_once('/').unwrap_or_default();
                parse_stored(gh::graphql(STORED, json!({ "owner": owner, "name": name })).await?)
                    .map(|(projects, _)| projects)
            }
        }
    }

    /// Adds `repo` with today's date. Returns false if it was already selected.
    pub async fn select(&self, repo: &str) -> Result<bool, StoreError> {
        self.edit(&format!("select {repo}"), |projects| {
            if projects.iter().any(|p| p.repo == repo) {
                return false;
            }
            projects.push(Project {
                repo: repo.to_string(),
                added: today(),
                pinned: false,
            });
            true
        })
        .await
    }

    /// Pins or unpins a selected `repo`. Returns false if it isn't selected.
    pub async fn set_pinned(&self, repo: &str, pinned: bool) -> Result<bool, StoreError> {
        let verb = if pinned { "pin" } else { "unpin" };
        self.edit(&format!("{verb} {repo}"), |projects| {
            let found = projects.iter_mut().find(|p| p.repo == repo);
            found.map(|p| p.pinned = pinned).is_some()
        })
        .await
    }

    /// Removes `repo`. Returns false if it wasn't selected.
    pub async fn unselect(&self, repo: &str) -> Result<bool, StoreError> {
        self.edit(&format!("unselect {repo}"), |projects| {
            let before = projects.len();
            projects.retain(|p| p.repo != repo);
            projects.len() != before
        })
        .await
    }

    /// Reads the newest list, lets `change` edit it and saves it if that returns true.
    /// Returns what `change` returned. On GitHub, `message` is the commit's.
    async fn edit(
        &self,
        message: &str,
        change: impl FnOnce(&mut Vec<Project>) -> bool,
    ) -> Result<bool, StoreError> {
        let _guard = EDIT.lock().await;
        match self {
            Self::File(path) => {
                let mut projects = load_file(path)?;
                let changed = change(&mut projects);
                if changed {
                    std::fs::write(path, to_toml(projects)?)?;
                }
                Ok(changed)
            }
            Self::Repo(repo) => {
                let (owner, name) = repo.split_once('/').unwrap_or_default();
                let vars = json!({ "owner": owner, "name": name });
                let (mut projects, sha) = parse_stored(gh::graphql_fresh(STORED, vars).await?)?;
                let changed = change(&mut projects);
                if changed {
                    let mut body = json!({
                        "message": message,
                        "content": base64(to_toml(projects)?.as_bytes()),
                    });
                    // GitHub refuses the write if the file is no longer this version.
                    if let Some(sha) = sha {
                        body["sha"] = sha.into();
                    }
                    let path = format!("repos/{repo}/contents/projects.toml");
                    gh::write("PUT", &path, Some(body)).await?;
                }
                Ok(changed)
            }
        }
    }
}

/// The text comes with its version (`oid`), which a write has to name.
const STORED: &str = r#"
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    isPrivate
    file: object(expression: "HEAD:projects.toml") { ... on Blob { text oid } }
  }
}"#;

#[derive(Deserialize)]
struct Stored {
    repository: Repository,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    is_private: bool,
    file: Option<Blob>,
}

#[derive(Deserialize)]
struct Blob {
    text: Option<String>,
    oid: String,
}

/// The projects in the answer to [`STORED`], and the file's version if it exists.
fn parse_stored(data: Stored) -> Result<(Vec<Project>, Option<String>), StoreError> {
    // The list names private repos.
    if !data.repository.is_private {
        return Err(StoreError::Public);
    }
    let Some(file) = data.repository.file else {
        return Ok((Vec::new(), None));
    };
    let text = file
        .text
        .ok_or_else(|| StoreError::Parse("it isn't text".into()))?;
    Ok((from_toml(&text)?, Some(file.oid)))
}

fn load_file(path: &Path) -> Result<Vec<Project>, StoreError> {
    match std::fs::read_to_string(path) {
        Ok(text) => from_toml(&text),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.into()),
    }
}

fn from_toml(text: &str) -> Result<Vec<Project>, StoreError> {
    let file: File = toml::from_str(text).map_err(|e| StoreError::Parse(e.to_string()))?;
    Ok(file.project)
}

fn to_toml(project: Vec<Project>) -> Result<String, StoreError> {
    toml::to_string(&File { project }).map_err(|e| StoreError::Parse(e.to_string()))
}

/// GitHub takes a file's content only like this.
fn base64(bytes: &[u8]) -> String {
    const CHARS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let at = |i: usize| u32::from(chunk.get(i).copied().unwrap_or(0));
        let bits = at(0) << 16 | at(1) << 8 | at(2);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(CHARS[(bits >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Today's date in the local timezone (in the container, set `TZ` to get yours).
fn today() -> Datetime {
    chrono::Local::now()
        .format("%Y-%m-%d")
        .to_string()
        .parse()
        .expect("valid TOML date")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> Store {
        let path =
            std::env::temp_dir().join(format!("pop-store-{}-{name}.toml", std::process::id()));
        let _ = std::fs::remove_file(&path);
        Store::File(path)
    }

    #[tokio::test]
    async fn select_and_unselect() {
        let store = temp_file("roundtrip");
        assert!(store.load().await.unwrap().is_empty());

        assert!(store.select("me/a").await.unwrap());
        assert!(store.select("me/b").await.unwrap());
        assert!(!store.select("me/a").await.unwrap());
        let repos: Vec<_> = store
            .load()
            .await
            .unwrap()
            .into_iter()
            .map(|p| p.repo)
            .collect();
        assert_eq!(repos, ["me/a", "me/b"]);

        assert!(store.unselect("me/a").await.unwrap());
        assert!(!store.unselect("me/a").await.unwrap());
        assert_eq!(store.load().await.unwrap().len(), 1);
        std::fs::remove_file(store.to_string()).unwrap();
    }

    #[tokio::test]
    async fn pin_and_unpin() {
        let store = temp_file("pin");
        store.select("me/a").await.unwrap();
        assert!(store.set_pinned("me/a", true).await.unwrap());
        assert!(store.load().await.unwrap()[0].pinned);
        assert!(store.set_pinned("me/a", false).await.unwrap());
        assert!(!store.load().await.unwrap()[0].pinned);
        assert!(!store.set_pinned("me/missing", true).await.unwrap());
        std::fs::remove_file(store.to_string()).unwrap();
    }

    #[tokio::test]
    async fn reads_the_documented_format() {
        let store = temp_file("doc");
        std::fs::write(
            store.to_string(),
            "[[project]]\nrepo = \"DereckAn/open-garage\"\nadded = 2026-12-13\npinned = true\n",
        )
        .unwrap();
        let p = &store.load().await.unwrap()[0];
        assert_eq!(p.repo, "DereckAn/open-garage");
        assert_eq!(p.added.to_string(), "2026-12-13");
        assert!(p.pinned);

        // Written back as a bare TOML date, and `pinned` omitted when false.
        store.select("me/x").await.unwrap();
        let text = std::fs::read_to_string(store.to_string()).unwrap();
        assert!(text.contains("added = 2026-12-13"), "{text}");
        assert_eq!(text.matches("pinned").count(), 1, "{text}");
        std::fs::remove_file(store.to_string()).unwrap();
    }

    #[test]
    fn reads_from_a_private_repo_only() {
        let stored = |private: bool, file| {
            let data = json!({ "repository": { "isPrivate": private, "file": file } });
            parse_stored(serde_json::from_value(data).unwrap())
        };
        let file =
            json!({ "text": "[[project]]\nrepo = \"me/a\"\nadded = 2026-12-13\n", "oid": "abc" });
        let (projects, sha) = stored(true, file.clone()).unwrap();
        assert_eq!(projects[0].repo, "me/a");
        assert_eq!(sha.as_deref(), Some("abc"));
        // No file yet: nothing selected, and the first write creates it.
        assert_eq!(stored(true, json!(null)).unwrap(), (Vec::new(), None));
        assert!(matches!(stored(false, file), Err(StoreError::Public)));
    }

    #[test]
    fn encodes_base64() {
        for (text, encoded) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("é?>", "w6k/Pg=="),
        ] {
            assert_eq!(base64(text.as_bytes()), encoded);
        }
    }
}
