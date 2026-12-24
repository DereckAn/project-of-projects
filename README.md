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

The same image runs the MCP server over stdio:

```bash
docker run -i --rm -e GH_TOKEN -v "$PWD":/data ghcr.io/dereckan/project-of-projects mcp
```

## Develop

```bash
(cd web && bun install && bun run build)
cargo run -p server          # http://localhost:4321
```

For live UI reloads, run `bun run dev` in `web/` next to the server; it forwards `/api` to port 4321.
