# project-of-projects

A local dashboard to curate and follow my GitHub projects. Design: [ARCHITECTURE.md](ARCHITECTURE.md).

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

## Publish mods to Modrinth

1. Add the mod's slug to the front matter of its `.project-metadata.mdx`: `modrinth: my-mod`.
2. Create a token with the **Create versions** scope in [Modrinth's settings](https://modrinth.com/settings/pats).
3. Start the dashboard with it in `MODRINTH_TOKEN`.

The New release form then offers to send the `.jar` to Modrinth too.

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
