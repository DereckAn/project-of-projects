//! `projects.toml`: the selected repos, the only state this app stores.

use std::fmt;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use toml::value::Datetime;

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
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(e) => write!(f, "projects.toml: {e}"),
            Self::Parse(e) => write!(f, "projects.toml is invalid: {e}"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<std::io::Error> for StoreError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}

/// `$POP_DATA_DIR/projects.toml`, by default in the current directory.
pub fn path() -> PathBuf {
    let dir = std::env::var_os("POP_DATA_DIR").unwrap_or_else(|| ".".into());
    PathBuf::from(dir).join("projects.toml")
}

/// The selected projects. A missing file means none are selected yet.
pub fn load(path: &Path) -> Result<Vec<Project>, StoreError> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let file: File = toml::from_str(&text).map_err(|e| StoreError::Parse(e.to_string()))?;
    Ok(file.project)
}

fn save(path: &Path, projects: &[Project]) -> Result<(), StoreError> {
    let file = File {
        project: projects.to_vec(),
    };
    let text = toml::to_string(&file).map_err(|e| StoreError::Parse(e.to_string()))?;
    std::fs::write(path, text)?;
    Ok(())
}

/// Adds `repo` with today's date. Returns false if it was already selected.
pub fn select(path: &Path, repo: &str) -> Result<bool, StoreError> {
    let mut projects = load(path)?;
    if projects.iter().any(|p| p.repo == repo) {
        return Ok(false);
    }
    projects.push(Project {
        repo: repo.to_string(),
        added: today(),
        pinned: false,
    });
    save(path, &projects)?;
    Ok(true)
}

/// Pins or unpins a selected `repo`. Returns false if it isn't selected.
pub fn set_pinned(path: &Path, repo: &str, pinned: bool) -> Result<bool, StoreError> {
    let mut projects = load(path)?;
    let Some(p) = projects.iter_mut().find(|p| p.repo == repo) else {
        return Ok(false);
    };
    p.pinned = pinned;
    save(path, &projects)?;
    Ok(true)
}

/// Removes `repo`. Returns false if it wasn't selected.
pub fn unselect(path: &Path, repo: &str) -> Result<bool, StoreError> {
    let mut projects = load(path)?;
    let before = projects.len();
    projects.retain(|p| p.repo != repo);
    if projects.len() == before {
        return Ok(false);
    }
    save(path, &projects)?;
    Ok(true)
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

    fn temp_file(name: &str) -> std::path::PathBuf {
        let path =
            std::env::temp_dir().join(format!("pop-store-{}-{name}.toml", std::process::id()));
        let _ = std::fs::remove_file(&path);
        path
    }

    #[test]
    fn select_and_unselect() {
        let path = temp_file("roundtrip");
        assert!(load(&path).unwrap().is_empty());

        assert!(select(&path, "me/a").unwrap());
        assert!(select(&path, "me/b").unwrap());
        assert!(!select(&path, "me/a").unwrap());
        let repos: Vec<_> = load(&path).unwrap().into_iter().map(|p| p.repo).collect();
        assert_eq!(repos, ["me/a", "me/b"]);

        assert!(unselect(&path, "me/a").unwrap());
        assert!(!unselect(&path, "me/a").unwrap());
        assert_eq!(load(&path).unwrap().len(), 1);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn pin_and_unpin() {
        let path = temp_file("pin");
        select(&path, "me/a").unwrap();
        assert!(set_pinned(&path, "me/a", true).unwrap());
        assert!(load(&path).unwrap()[0].pinned);
        assert!(set_pinned(&path, "me/a", false).unwrap());
        assert!(!load(&path).unwrap()[0].pinned);
        assert!(!set_pinned(&path, "me/missing", true).unwrap());
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn reads_the_documented_format() {
        let path = temp_file("doc");
        std::fs::write(
            &path,
            "[[project]]\nrepo = \"DereckAn/open-garage\"\nadded = 2026-12-13\npinned = true\n",
        )
        .unwrap();
        let p = &load(&path).unwrap()[0];
        assert_eq!(p.repo, "DereckAn/open-garage");
        assert_eq!(p.added.to_string(), "2026-12-13");
        assert!(p.pinned);

        // Written back as a bare TOML date, and `pinned` omitted when false.
        select(&path, "me/x").unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("added = 2026-12-13"), "{text}");
        assert_eq!(text.matches("pinned").count(), 1, "{text}");
        std::fs::remove_file(&path).unwrap();
    }
}
