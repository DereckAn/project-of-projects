//! Signing in with a GitHub OAuth app. Like Modrinth, through `curl`, with every secret on
//! its stdin so none shows up in the process list.

use serde::Deserialize;
use serde_json::json;

use crate::gh::{self, GhError};

/// The id and secret of a GitHub OAuth app.
#[derive(Clone)]
pub struct App {
    id: String,
    secret: String,
}

/// What signing in gives: access to GitHub as that user.
#[derive(Debug, PartialEq, Deserialize)]
pub struct Access {
    #[serde(rename = "access_token")]
    pub token: String,
    /// Seconds. Apps can be set to give tokens that don't expire.
    pub expires_in: Option<u64>,
}

/// Only what GitHub's ids, codes and tokens are made of, so they can go into curl's config
/// and into URLs as they are.
fn is_plain(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c))
}

impl App {
    pub fn new(id: String, secret: String) -> Result<Self, String> {
        if is_plain(&id) && is_plain(&secret) {
            Ok(Self { id, secret })
        } else {
            Err("the OAuth app's id or secret is empty or has characters they can't have".into())
        }
    }

    /// GitHub's page that asks the user to let this app in. `redirect` is where it returns.
    pub fn authorize_url(&self, state: &str, redirect: &str) -> String {
        format!(
            "https://github.com/login/oauth/authorize?client_id={}&state={state}&redirect_uri={}&scope={}&allow_signup=false",
            self.id,
            gh::encode_path(redirect),
            gh::scopes().join("%20")
        )
    }

    /// Trades the `code` that GitHub sent back for a token.
    pub async fn exchange(&self, code: &str, redirect: &str) -> Result<Access, String> {
        if !is_plain(code) {
            return Err("GitHub's code is not valid".into());
        }
        let config = format!(
            "data = \"client_id={}&client_secret={}&code={code}&redirect_uri={}\"\n",
            self.id,
            self.secret,
            gh::encode_path(redirect)
        );
        let url = "https://github.com/login/oauth/access_token";
        parse(&curl(&["--header", "Accept: application/json", url], &config).await?)
    }

    /// Makes a token useless, e.g. on sign-out.
    pub async fn revoke(&self, token: &str) -> Result<(), String> {
        if !is_plain(token) {
            return Err("not a token".into());
        }
        let body = json!({ "access_token": token })
            .to_string()
            .replace('"', "\\\"");
        let config = format!(
            "user = \"{}:{}\"\ndata = \"{body}\"\n",
            self.id, self.secret
        );
        let url = format!("https://api.github.com/applications/{}/token", self.id);
        curl(&["--fail", "--request", "DELETE", &url], &config)
            .await
            .map(drop)
    }
}

/// The login a token belongs to. Never from the cache, which holds the owner's.
pub async fn login_of(token: &str) -> Result<String, GhError> {
    #[derive(Deserialize)]
    struct Data {
        viewer: Viewer,
    }
    #[derive(Deserialize)]
    struct Viewer {
        login: String,
    }
    let query = gh::graphql_fresh("query { viewer { login } }", json!({}));
    let data: Data = gh::with_token(Some(token.to_string()), query).await?;
    Ok(data.viewer.login)
}

/// GitHub answers 200 also when it refuses, with an `error` instead of a token.
fn parse(body: &str) -> Result<Access, String> {
    match serde_json::from_str::<Access>(body) {
        Ok(access) if is_plain(&access.token) => Ok(access),
        _ => {
            #[derive(Deserialize)]
            struct Refusal {
                error_description: String,
            }
            Err(serde_json::from_str::<Refusal>(body)
                .map_or("unexpected answer from GitHub".into(), |r| {
                    r.error_description
                }))
        }
    }
}

async fn curl(args: &[&str], config: &str) -> Result<String, String> {
    // --disable: ignore the user's ~/.curlrc.
    let mut all = vec!["--disable", "--silent", "--show-error", "--config", "-"];
    all.extend(["--connect-timeout", "10", "--max-time", "20"]);
    all.extend(["--user-agent", "project-of-projects"]);
    all.extend(args);
    let out = gh::run_program("curl", &all, config.as_bytes())
        .await
        .map_err(|e| format!("can't run curl: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("can't reach GitHub: {}", err.trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_answer_to_a_code() {
        let ok =
            r#"{"access_token":"gho_a1","scope":"repo","token_type":"bearer","expires_in":28800}"#;
        let access = parse(ok).unwrap();
        assert_eq!(
            (access.token.as_str(), access.expires_in),
            ("gho_a1", Some(28800))
        );
        let lasting = r#"{"access_token":"gho_a1","scope":"repo","token_type":"bearer"}"#;
        assert_eq!(parse(lasting).unwrap().expires_in, None);
        let refused =
            r#"{"error":"bad_verification_code","error_description":"The code is incorrect."}"#;
        assert_eq!(parse(refused), Err("The code is incorrect.".into()));
        assert!(parse(r#"{"access_token":"a\"\nurl = b"}"#).is_err());
        assert!(parse("<html>").is_err());
    }

    #[test]
    fn authorize_url_is_encoded() {
        let app = App::new("Iv1.a".into(), "s".into()).unwrap();
        let url = app.authorize_url("st", "http://localhost:4321/cb");
        assert!(url.contains("client_id=Iv1.a&state=st&redirect_uri=http%3A//localhost%3A4321/cb&scope=repo%20read:org"));
        assert!(App::new("a".into(), "b\"\nurl".into()).is_err());
    }
}
