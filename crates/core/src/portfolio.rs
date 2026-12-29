//! Lets a repo tell the owner's portfolio about its changes. The workflow that projects-cli
//! adds to it does the telling; it needs the portfolio's address and key as repo secrets.

use serde::Deserialize;

use crate::gh;

/// Whether `PORTFOLIO_API_URL` and `PORTFOLIO_API_KEY` are set.
pub fn has_keys() -> bool {
    keys().is_some()
}

fn keys() -> Option<(String, String)> {
    let var = |name| std::env::var(name).ok();
    clean(var("PORTFOLIO_API_URL"), var("PORTFOLIO_API_KEY"))
}

fn clean(url: Option<String>, key: Option<String>) -> Option<(String, String)> {
    // The workflow adds `/api/revalidate`, and the portfolio redirects an address with `//`.
    let url = url?.trim().trim_end_matches('/').to_string();
    let key = key?.trim().to_string();
    (!url.is_empty() && !key.is_empty()).then_some((url, key))
}

/// Saves the server's keys as secrets of `repo` (`owner/name`). False, with nothing saved,
/// when the server has none or the repo is private: the portfolio only shows public ones.
/// Errors are messages for the user.
pub async fn connect(repo: &str) -> Result<bool, String> {
    #[derive(Deserialize)]
    struct Repo {
        private: bool,
    }
    let repo = gh::parse_repo(repo)?;
    let Some((url, key)) = keys() else {
        return Ok(false);
    };
    let found: Repo = gh::rest(&format!("repos/{repo}"))
        .await
        .map_err(|e| e.to_string())?;
    if found.private {
        return Ok(false);
    }
    for (name, value) in [("PORTFOLIO_API_URL", url), ("PORTFOLIO_API_KEY", key)] {
        // On stdin, because other programs can see the arguments.
        let out = gh::run(&["secret", "set", name, "--repo", repo], value.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            let why = gh::rest_error(&String::from_utf8_lossy(&out.stderr));
            return Err(format!("can't save {name} in {repo}: {why}"));
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn needs_both_keys() {
        let clean = |url: &str, key: &str| clean(Some(url.into()), Some(key.into()));
        let expected = Some(("https://a.dev".to_string(), "k".to_string()));
        assert_eq!(clean(" https://a.dev/\n", "k\n"), expected);
        assert_eq!(clean("https://a.dev", " "), None);
        assert_eq!(clean("", "k"), None);
        assert_eq!(super::clean(None, Some("k".into())), None);
    }
}
