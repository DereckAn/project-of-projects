//! Initializes a repo with projects-cli: clones it, runs the CLI and opens a pull request.

use std::ffi::OsStr;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::Deserialize;
use tokio::process::Command;

use crate::gh;
use crate::meta::Metadata;
use crate::portfolio;
use crate::tempdir::TempDir;

/// The pull request's branch. The catalog finds the open pull request by this name.
pub const BRANCH: &str = "da-proj-init";

/// A fixed commit, so a change there can't alter what gets pushed to a repo unnoticed.
// ponytail: from GitHub until da-proj 1.2.0 is on npm, then `da-proj@1.2.0`.
const CLI: &str = "github:DereckAn/projects-cli#10740d140eaadd888da2b6462e268eb10f7c9528";

const PR_BODY: &str = "\
Adds the project metadata with [da-proj](https://github.com/DereckAn/projects-cli). \
After merging, the repo can be selected in project-of-projects.

- Write the description in `.project-metadata.mdx`; it still has placeholders.
- Put the images in `proj-images/`.
";
const CONNECTED: &str = "\
- Once merged, the project shows up in the portfolio by itself. `sync-portfolio.yml` tells it \
about every change.
";
const LEFT_OUT: &str = "\
- `portfolio: false` in `.project-metadata.mdx` leaves the project out of the portfolio.
";
const NOT_CONNECTED: &str = "\
- In a public repo, `sync-portfolio.yml` needs the secrets `PORTFOLIO_API_URL` and `PORTFOLIO_API_KEY`. \
Set them with `bunx da-proj --secrets`, or delete the workflow if you don't use it.
";

/// What happens on the way to the pull request, in order. The first one can be skipped.
pub const STEPS: [&str; 5] = [
    "Connecting the portfolio",
    "Cloning the repo",
    "Adding the metadata",
    "Pushing the branch",
    "Opening the pull request",
];

/// Opens a pull request that adds the metadata files to `repo` (`owner/name`) and returns
/// its URL. `images` are files to add to `proj-images/`. If a pull request is already open,
/// returns that one. Errors are messages for the user. `on_step` gets the place in [`STEPS`]
/// of each one as it starts.
pub async fn open_pr(
    repo: &str,
    answers: &Metadata,
    images: &[PathBuf],
    on_step: impl Fn(usize),
) -> Result<String, String> {
    let repo = gh::parse_repo(repo)?;
    let left_out = answers.portfolio == Some(false);
    let connected = if left_out || !portfolio::has_keys() {
        false
    } else {
        // Before the pull request, so the secrets are there however soon it's merged.
        on_step(0);
        portfolio::connect(repo).await?
    };
    let here = Path::new(".");
    let open = "[.[] | select(.isCrossRepository | not) | .url][0] // empty";
    #[rustfmt::skip]
    let existing = run("gh", [
        "pr", "list", "--repo", repo, "--head", BRANCH, "--json", "url,isCrossRepository", "--jq", open,
    ], here).await?;
    if !existing.is_empty() {
        return Ok(existing);
    }

    let parent = clone_dir()?;
    let io = |e: std::io::Error| format!("can't write to {}: {e}", parent.display());
    std::fs::create_dir_all(&parent).map_err(io)?;
    let temp = TempDir::new(&parent).map_err(io)?;
    let answers_file = temp.path().join("answers.json");
    let json = serde_json::to_vec(answers).map_err(|e| e.to_string())?;
    std::fs::write(&answers_file, json).map_err(io)?;
    let dir = temp.path().join("repo");

    on_step(1);
    #[rustfmt::skip]
    run("gh", [
        OsStr::new("repo"), "clone".as_ref(), repo.as_ref(), dir.as_ref(),
        "--".as_ref(), "--depth=1".as_ref(),
    ], here).await?;
    // In an empty repo the branch would become the default one, with nothing to merge into.
    if run("git", ["rev-parse", "--verify", "HEAD"], &dir)
        .await
        .is_err()
    {
        return Err(format!("{repo} is empty. Push a first commit to it"));
    }

    on_step(2);
    // `bun x` is bunx; the container has only `bun`.
    let cli = ["x", CLI, "--init", "--yes", "--from"].map(OsStr::new);
    run("bun", cli.into_iter().chain([answers_file.as_ref()]), &dir).await?;

    let image_dir = dir.join("proj-images");
    for image in images {
        let name = image.file_name().unwrap_or_default();
        std::fs::copy(image, image_dir.join(name)).map_err(io)?;
    }

    // The container has no git identity, and this keeps the user's email out of the commit.
    #[derive(Deserialize)]
    struct User {
        id: u64,
        login: String,
    }
    let user: User = gh::rest("user").await.map_err(|e| e.to_string())?;
    let name = format!("user.name={}", user.login);
    let email = format!(
        "user.email={}+{}@users.noreply.github.com",
        user.id, user.login
    );
    run("git", ["add", "--all"], &dir).await?;
    // Signing could stop to ask for a passphrase nobody can type here.
    #[rustfmt::skip]
    run("git", [
        "-c", &name, "-c", &email, "-c", "commit.gpgsign=false",
        "commit", "--quiet", "-m", "chore: add project metadata",
    ], &dir).await?;
    on_step(3);
    // Forced, because a failed attempt or a closed pull request can leave the branch behind.
    #[rustfmt::skip]
    run("git", [
        "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
        "push", "--quiet", "--force", "origin", &format!("HEAD:refs/heads/{BRANCH}"),
    ], &dir).await?;
    on_step(4);
    let body = match (connected, left_out) {
        (true, _) => CONNECTED,
        (_, true) => LEFT_OUT,
        _ => NOT_CONNECTED,
    };
    let body = format!("{PR_BODY}{body}");
    #[rustfmt::skip]
    let url = run("gh", [
        "pr", "create", "--repo", repo, "--head", BRANCH,
        "--title", "chore: add project metadata", "--body", &body,
    ], &dir).await?;
    gh::clear_cache();
    Ok(url)
}

/// `$POP_CLONE_DIR`, by default `~/.cache/project-of-projects/clones`.
pub fn clone_dir() -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("POP_CLONE_DIR") {
        // Absolute, because the CLI runs from inside the clone.
        return std::path::absolute(dir).map_err(|e| format!("bad POP_CLONE_DIR: {e}"));
    }
    let home = std::env::home_dir().ok_or("no home folder; set POP_CLONE_DIR")?;
    Ok(home.join(".cache/project-of-projects/clones"))
}

/// Runs `program` in `dir` and returns its trimmed stdout. It can't ask questions, and it
/// stops if the request is dropped.
async fn run(
    program: &str,
    args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    dir: &Path,
) -> Result<String, String> {
    let mut command = Command::new(program);
    gh::add_token(&mut command, program);
    let out = command
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GH_PROMPT_DISABLED", "1")
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|e| match (e.kind(), program) {
            (ErrorKind::NotFound, "bun") => {
                "`bun` was not found. Install it from https://bun.sh".into()
            }
            (ErrorKind::NotFound, _) => format!("`{program}` was not found"),
            _ => format!("{program}: {e}"),
        })?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).trim().to_string());
    }
    Err(explain(program, &String::from_utf8_lossy(&out.stderr)))
}

/// What to tell the user when `program` failed after printing `stderr`.
fn explain(program: &str, stderr: &str) -> String {
    // GitHub's refusal to a token that may not touch .github/workflows.
    if stderr.contains("`workflow` scope") || stderr.contains("`workflows` permission") {
        return "The `gh` login can't add workflow files. Run `gh auth refresh -s workflow` \
                (in the container, then restart it with the new GH_TOKEN) and try again"
            .into();
    }
    let program = if program == "bun" { "da-proj" } else { program };
    // The CLI prints its errors in red.
    let text = stderr.replace("\x1b[31m", "").replace("\x1b[0m", "");
    format!("{program} failed: {}", text.trim())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn explains_failures() {
        let refused = "! [remote rejected] HEAD -> da-proj-init (refusing to allow an OAuth App to \
            create or update workflow `.github/workflows/sync-portfolio.yml` without `workflow` scope)";
        assert!(explain("git", refused).contains("gh auth refresh -s workflow"));
        assert_eq!(
            explain("bun", "\x1b[31m✗\x1b[0m missing field: title\n"),
            "da-proj failed: ✗ missing field: title"
        );
    }
}
