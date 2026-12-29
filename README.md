# project-of-projects

A dashboard to curate and follow my GitHub projects. It runs on your computer, and mine is online at https://projects.dereckan.com: anyone can look at the public projects, and only I can sign in. Design: [ARCHITECTURE.md](ARCHITECTURE.md).

## Run it

Needs `git`, a logged-in [`gh`](https://cli.github.com) and Docker or Podman. No Rust or Node needed.

```bash
git clone git@github.com:DereckAn/project-of-projects.git && cd project-of-projects
```

macOS / Linux:

```bash
GH_TOKEN=$(gh auth token) docker compose up     # or: podman compose up
```

Windows (PowerShell):

```powershell
$env:GH_TOKEN = gh auth token; docker compose up    # or: podman compose up
```

Then open http://localhost:4321. Stop it with `docker compose down`.

Compose pulls `ghcr.io/dereckan/project-of-projects:latest`; add `--build` to build from your checkout instead.

## Run it online

On Vercel, whose free plan is enough. `main` is deployed after CI passes.

1. Create a private GitHub repo for the list of selected projects. It can be empty.
2. Create a [GitHub OAuth app](https://github.com/settings/applications/new) with `https://<address>/api/auth/callback` as its callback URL.
3. Create two tokens: a [classic one](https://github.com/settings/tokens/new) with only the `read:project` scope, and a [fine-grained one](https://github.com/settings/personal-access-tokens/new) that can only read the contents of the repo from step 1.
4. Import this repo in Vercel and set these variables, for Production only:

   | Variable | Value |
   |---|---|
   | `POP_OWNER` | Your GitHub login |
   | `POP_GITHUB_CLIENT_ID`, `POP_GITHUB_CLIENT_SECRET` | From the OAuth app |
   | `POP_STORE_REPO` | The private repo, as `owner/name` |
   | `POP_PUBLIC_TOKEN` | The classic token |
   | `POP_STORE_TOKEN` | The fine-grained token |
   | `PORT` | `4321` |

5. In the project's settings, add the address under Domains, and the `rust` and `web` checks under Build and Deployment → Deployment Checks.
6. Limit how fast people can ask, since GitHub counts it against your own 5000 requests an hour. Check what the last command shows before you confirm it:

   ```bash
   vercel link
   vercel firewall rules add "API limit per visitor" --condition '{"type":"path","op":"pre","value":"/api/"}' --action rate_limit --rate-limit-requests 500 --rate-limit-window 600 --rate-limit-keys ip
   vercel firewall publish
   ```

Without `POP_PUBLIC_TOKEN` there are no visitors, only the sign-in. Vercel takes uploads up to 4.5 MB; publish larger release files from your computer. More in [ARCHITECTURE.md](ARCHITECTURE.md#deployment-and-operations).

The online dashboard has its own list of projects. To use the same one on your computer, start it there with `POP_STORE_REPO` set to the private repo too, with either way of running it.

## Publish mods to Modrinth

1. Add the mod's slug to the front matter of its `.project-metadata.mdx`: `modrinth: my-mod`.
2. Create a token with the **Create versions** scope in [Modrinth's settings](https://modrinth.com/settings/pats).
3. Start the dashboard with it in `MODRINTH_TOKEN`.

The New release form then offers to send the `.jar` to Modrinth too.

## Show projects in the portfolio

Start the dashboard with `PORTFOLIO_API_URL` (`https://dereckan.com`) and `PORTFOLIO_API_KEY` (the same key the portfolio has). Then:

- **Initialize** saves them as secrets in the new repo. Once its pull request is merged, the project shows up in the portfolio by itself. Untick **Show in the portfolio** to leave it out.
- The plug button next to an initialized repo saves them there too.

Private repos are never connected. To take out a project later, add `portfolio: false` to the front matter of its `.project-metadata.mdx`.

## MCP server for Claude Code

Lets Claude list your selected projects, read their activity and add ideas. Run one of these in this folder.

With Rust installed (uses your `gh` login):

```bash
cargo build --release -p mcp
claude mcp add --transport stdio --scope user project-of-projects -e POP_DATA_DIR="$PWD" -- "$PWD/target/release/mcp"
```

With the container (Claude Code must be started with `GH_TOKEN` set, e.g. `GH_TOKEN=$(gh auth token) claude`):

```bash
claude mcp add --transport stdio --scope user project-of-projects -- docker run -i --rm -e GH_TOKEN -v "$PWD":/data ghcr.io/dereckan/project-of-projects mcp
```

Then install the skill, which tells Claude when to use the tools and how they fit with `/gh-issue-flow`:

```bash
mkdir -p ~/.claude/skills && ln -s "$PWD/skills/project-of-projects" ~/.claude/skills/
```

Ask Claude "how are my projects doing?" to try it. `claude mcp list` shows whether it connects; `claude mcp remove --scope user project-of-projects` undoes it.

## Develop

```bash
(cd web && bun install && bun run build)
cargo run -p server          # http://localhost:4321
```

For live UI reloads, run `bun run dev` in `web/` next to the server; it forwards `/api` to port 4321.
