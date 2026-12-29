# project-of-projects: Architecture

A local dashboard to curate and follow my GitHub projects. It lists every repo I own, lets me pick the ones that belong here, and shows each picked project's activity, issues, PRs, images and progress. Ideas become GitHub issues.

Status lives on the GitHub Project board, not in this document.

## Goals

1. List all my repos (via `gh`) as cards.
2. Select the repos that belong in the dashboard. **A repo can be selected only if it has been initialized with [projects-cli](https://github.com/DereckAn/projects-cli)** (`da-proj --init`), meaning it has a valid `.project-metadata.mdx`.
3. For each selected project: last commits, changes (+/-), dates, open issues, open PRs, images and a progress timeline.
4. Write down ideas as GitHub issues, from the dashboard or from Claude (`/gh-issue-flow`).
5. Let Claude read and act on the same data (MCP server + skill).
6. See each project's releases and GitHub Packages, and publish a release (app binaries, Minecraft mod `.jar` files) from the dashboard.

7. Open it from anywhere: visitors see public projects read-only, and only the owner signs in.

Non-goals for now: multi-user, a database.

## System overview

```
            ┌──────────────── browser ────────────────┐
            │  web/ (React + Vite)                     │
            │  Dashboard · Inbox · Projects ·          │
            │  Issues · Board · Calendar · Timeline ·  │
            │  Ideas · Settings                        │
            └───────────────┬─────────────────────────┘
                            │ HTTP JSON (localhost)
┌───────────────────────────▼───────────────────────────┐
│ crates/server (Axum)  ─┐                               │
│ crates/mcp   (rmcp)   ─┼──► crates/core                │
│                        │     ├─ gh.rs   shells out to `gh api` (GraphQL and REST)
│                        │     ├─ meta.rs parses .project-metadata.mdx (front matter)
│                        │     ├─ store.rs reads/writes projects.toml, on disk or in a private GitHub repo
│                        │     ├─ activity.rs one query per project: commits, issues, PRs, releases
│                        │     ├─ overview.rs one query for all selected projects: numbers, failing CI, recent activity
│                        │     ├─ ideas.rs    `idea` issues: create, list across projects
│                        │     ├─ project.rs one project: README, milestones, contributors, languages and other properties
│                        │     ├─ events.rs   one project: latest pushes, issues, PRs, releases and comments
│                        │     ├─ issues.rs  one issue in full; create, edit, comment, add a sub-issue
│                        │     ├─ pulls.rs   one pull request in full: checks, reviews, comments, linked issues, files
│                        │     ├─ board.rs   issues by GitHub Project status, change a status
│                        │     ├─ calendar.rs milestones and issues due, releases, merged PRs and closed issues in a period
│                        │     ├─ timeline.rs milestones, releases and issues per selected project
│                        │     ├─ releases.rs one project: releases with their files, GitHub Packages; create a release
│                        │     ├─ modrinth.rs publishes a mod version to Modrinth, through `curl`
│                        │     ├─ oauth.rs  the GitHub side of signing in, through `curl`
│                        │     └─ notifications.rs GitHub notifications of the selected projects: list, mark read
└────────────────────────┴───────────────────────────────┘
                            │
                      GitHub (through the user's `gh` login)
```

| Component | Job |
|---|---|
| `crates/core` | All GitHub access and parsing. The only place that talks to `gh`. Shared by the server and the MCP server. |
| `crates/server` | Local Axum server: JSON API + serves the built `web/` files. Proxies images from private repos. |
| `crates/mcp` | MCP server over stdio so Claude can list projects, read activity and add ideas. |
| `web/` | Dashboard UI. |
| `skills/project-of-projects/` | Claude skill: how to use the MCP tools together with `/gh-issue-flow`. |
| `projects.toml` | The list of selected repos (hand-editable), in a local folder or in a private GitHub repo. |

### How "initialized" is checked

One GraphQL query per repo reads `object(expression: "HEAD:.project-metadata.mdx")`. If it is null, the repo shows a **Not initialized** badge and the Select button is disabled. The front matter is checked against the fields in `.project-schema.json` (title, category, type, status, technologies, images).

### Key flows

**Dashboard (`/dashboard`).** `/` opens the start page chosen in Settings, by default the Dashboard; the page's own links use `/dashboard`. `GET /api/overview` → a strip of numbers, commits per week for the last 26 weeks, a "needs attention" list (failing default-branch CI, then projects with open PRs) and recent activity. `GET /api/board` adds what's in progress, for the progress graph. `GET /api/calendar` fills two cards about this week, from the first day set in Settings: a small timeline with one bar per project over the days with something due, released, merged, closed or in progress, and a week calendar that lists the chosen day. The Calendar page shares their parts in `web/src/lib/entries.ts`. `GET /api/pulls` lists every open pull request, with its checks and what stops it from being merged. Its Merge button asks to confirm, then merges the way the repo is set to, and only the commit that was on screen. Below it, a card per project shows its cover image (`images.cover` of its metadata), up to 5 open issues, those in progress first, and up to 3 of its pull requests with the same Merge button. A projects table (progress, CI, last commit, open issues) can be searched, and three lists show the first items of the Issues, Inbox and Ideas pages, from the same data as those. One project filter applies to everything on the page. The charts are Baby UI's Line Chart with Chart Brush and Ring Chart, reduced to what the page uses, in `web/src/components/charts/`. New cards use `DashboardCard`.

**Inbox (`/inbox`).** `GET /api/notifications?all` → All / Unread / Mentions tabs grouped by day, with a detail pane. The sidebar's unread badge uses the same query. Marking as read updates GitHub first, then the page.

**Project overview.** The project page opens on its Overview tab: `GET /api/projects/{owner}/{repo}/overview` → issue progress, milestones, README and a properties panel. The browser points the README's relative images at `/api/img` and its relative links at GitHub.

**Project activity.** The Activity tab: `GET /api/projects/{owner}/{repo}/events` → who did what, grouped by day. It comes from GitHub's events API (last 100 events; GitHub can deliver them late). Branch, star, fork, label and assignee events are left out.

**Issues (`/issues`).** `GET /api/board` → the same issues as the Board, grouped by status: In progress, Todo, and the last closed ones under Done. The tabs (All, Assigned to me, Created by me), the search box and the project and label filters run in the browser on that list.

**Board (`/board`).** `GET /api/board` → Todo, In Progress and Done columns across the selected projects. The status is the Status field of the repo's first open GitHub Project board that has those three values. An open issue counts as Todo unless its board says In Progress; Done is the last 10 closed per project. Each column scrolls on its own, and its + button creates an issue with that status. Dragging a card (or its status menu) calls `PUT .../issues/{number}/status`, which closes or reopens the issue to match, adds it to the board if it isn't there and sets the field. Repos without a board can't have In Progress issues.

**Calendar (`/calendar`).** `GET /api/calendar?from=&to=` → a month or a week of milestone due dates, releases, merged PRs and closed issues, with a detail list for the chosen day. Open issues show on their milestone's due date. Issues and PRs open their page here, releases the project's Releases tab, milestones GitHub. The browser sends the period and sorts entries into days in the user's time zone. Due dates are the exception: GitHub sends midnight UTC and means that calendar day, so only the date part is read (`web/src/lib/calendar.ts`).

**Timeline (`/timeline`).** `GET /api/timeline` → one bar per selected project with its share of closed issues, on an axis that scrolls sideways, by week, month or quarter. Weeks start on the day set in Settings; the quarter view numbers each with the ISO week most of its days are in. A project expands into its issues. GitHub issues have no start or due date, so a bar runs from the day the issue was opened to the day it closed; an open one ends at its milestone's due date, or today (dashed) without one. Milestones and releases are markers on the project's bar: a milestone sits on the day it closed, else its due date, else today. Statuses are read as on the Board.

**Settings (`/settings`).** Compact rows, reduced motion, start page, first day of the week and date format, kept in the browser's `localStorage` by `web/src/lib/settings.ts`. A change applies at once, also in other open tabs: `App` reads the settings, so the whole page is drawn again. Compact rows and reduced motion are attributes on `<html>`, which the `compact:` Tailwind variant and one rule in `index.css` read. The system's own reduced-motion preference always counts. Dates go through the `format…` helpers in `web/src/lib/calendar.ts`. `GET /api/connection` fills the read-only Connection card: permissions the login lacks with the command that adds them, whether there is a Modrinth token and the portfolio's keys (never their values), and the folders in use.

**Issue (`/projects/{owner}/{repo}/issues/{n}`).** One issue: body, sub-issues with their status and progress, activity, a properties panel, a comment box, and close / reopen. Statuses are read as on the Board, with the issue's own board also for sub-issues in other repos. Status, assignees, labels and milestone can be changed in the panel: a change shows at once and goes back if GitHub refuses it. Labels and assignees are sent one at a time, not as a whole list, so an outdated page can't undo what changed elsewhere. A new sub-issue goes on its parent's milestone and boards. Bodies are HTML that GitHub already sanitized. Previous / next follow the list the issue was opened from, kept in the tab's `sessionStorage`.

**Pull request (`/projects/{owner}/{repo}/pulls/{n}`).** One pull request, read-only: description, checks, activity with reviews, and a properties panel with the reviewers and the issues it closes. Its Files changed tab loads the diffs when opened, first 100 files. Links to GitHub issues, pull requests and commits go through `linkTo` in `web/src/lib/issue.ts`, which opens the page here when there is one.

**Catalog (`/projects`).** `gh api graphql` → `viewer.repositories` (name, description, updatedAt, isPrivate, metadata blob, cover image path) → cards. One paginated query, so ~1 call for 100 repos.

**Select.** Click Select → server re-checks the metadata → appends to `projects.toml`. Not initialized → refused with the command to run.

**Initialize a new repo.** The card's Initialize button opens a form with projects-cli's questions → `POST /api/projects/{o}/{r}/init`. The server makes a shallow clone in `POP_CLONE_DIR`, runs `da-proj --init --yes --from <json>` there with `bun x`, adds the images dropped in the form to `proj-images/` (the cover as `cover.<ext>`), pushes the branch `da-proj-init` and opens a PR with `gh pr create`; the clone is deleted afterwards. A PR, not a direct push, so nothing lands on `main` unreviewed. The catalog query looks for an open PR from that branch (forks are ignored) and links to it until it merges, so there is no state to keep. The branch is force-pushed, because a failed attempt can leave it behind; with a PR already open nothing is pushed. The answer streams one line of JSON per step, which the form shows as progress. The work goes on when the page is closed or a phone loses its connection; the catalog query finds the pull request later. Online it runs the same way, with the owner's token for `gh` and `git` but not for projects-cli, and images up to about 4 MB together (Vercel's limit). projects-cli comes from npm, pinned to one version (`CLI` in `init.rs`).

**Edit images.** The Images tab of an initialized project has a form to set the cover, add images and remove some → `POST /api/projects/{o}/{r}/images`. It opens a PR from the branch `project-images` with the files and the changed `images` block of `.project-metadata.mdx`; the rest of that file stays as it was. No clone: GitHub's `createCommitOnBranch` makes the commit. While that PR is open, the tab shows it with its Merge button instead of the form. A new cover gets a name that isn't in use (`cover-2.webp`), because browsers and the portfolio keep the old image for a while. The browser first turns big PNG and JPG files into WebP of at most 1920 pixels, here and in Initialize, so they load fast and fit the online limit.

**Connect to the portfolio.** The owner's portfolio only reads GitHub again when a repo tells it to, through the `sync-portfolio.yml` workflow that projects-cli adds. That workflow needs the portfolio's address and key as repo secrets. With `PORTFOLIO_API_URL` and `PORTFOLIO_API_KEY` set, Initialize saves them (`gh secret set`, the value on stdin) before opening the pull request, so the merge is already the first update. The plug button in the catalog does the same for a repo that is already initialized. Private repos are skipped, as the portfolio never shows them. Unticking "Show in the portfolio" writes `portfolio: false` in the metadata, which the portfolio obeys; leaving out the secrets wouldn't be enough, because an update from any repo makes it read all of them. The workflow fails when the portfolio answers anything but 200.

**Releases and packages.** `GET /api/projects/{o}/{r}/releases` → releases through REST, because GraphQL refuses about 1000 files in one query. Packages can only be listed per owner and per type, so `releases.rs` lists the owner's container, npm, Maven, NuGet and RubyGems packages (cached) and keeps those linked to the repo. Without the `read:packages` scope the releases still load, and the response says how to add it. The project page's Releases tab lists the versions with download links, and each package with its install command (Maven links to GitHub instead). Catalog cards and rows show the latest version, its downloads and the package types.

**Publish a release.** The New release form on the Releases tab → `POST /api/projects/{o}/{r}/releases` (multipart). The server streams the files into a private temp folder, runs `gh release create`, and deletes the folder. `gh` keeps the release a draft until every file is uploaded. File names are reduced to letters, digits and `.-_+` first, as GitHub would do, because `gh` gives `#`, `*` and `[]` a meaning.

**Publish to Modrinth.** Offered in the New release form when the repo's `.project-metadata.mdx` has `modrinth: <slug, id or URL>`; game versions and loaders start from the mod's newest version there. The project, loaders, game versions and file type are checked before anything is published. GitHub goes first, then Modrinth: if only Modrinth fails, the response says so and the form can retry it alone. A GitHub draft becomes a Modrinth draft, a pre-release a beta, and tag `v1.2.0` version `1.2.0`. The token goes to `curl` through stdin, so it isn't in the process list.

**Sign in (online only).** With `POP_OWNER`, `POP_GITHUB_CLIENT_ID` and `POP_GITHUB_CLIENT_SECRET` set, every API route except the ones for the session answers 401 until the owner signs in, and the web app shows the sign-in page. `GET /api/auth/sign-in` sends the browser to GitHub with a random `state`, kept in a cookie; `GET /api/auth/callback` checks it, trades the code for a token and asks GitHub whose it is. Any login but `POP_OWNER` is refused and its token revoked. The session is an HTTP-only cookie with the token and its expiry, encrypted with a key made from the app's secret, so the server stores nothing and a new secret ends every session. It lasts 7 days, or as long as the token if that's less (8 hours for apps with expiring tokens). Each request runs `gh` and `git` with that token in `GH_TOKEN`; other programs, such as projects-cli, don't get it. Signing out, in Settings, also revokes the token. Without the three variables (locally) there is no sign-in and `gh` uses its own login; with only some of them the server doesn't start. New routes go in the `owner` router in `crates/server/src/main.rs`, which is the guarded one.

**Visitors (online only).** With `POP_PUBLIC_TOKEN` also set, people can look around without signing in. Each of these holds without the others:

- Only the `get` routes in the `visitor` router answer them; every other route and every write is a 401. A test tries every method on every route in the source.
- A repo in the path has to be selected and public, or the answer is 404. Lists are cut to those projects by `selected`.
- Their requests run with `POP_PUBLIC_TOKEN`, which can't see private repos. The server refuses to use one with any scope but `read:project`. That scope is needed for the issues' status; it also lets the token read the owner's private Project boards, of which only the status of issues in visible repos is used.
- The cache is kept per token, and answers go out as `no-store`, so what the owner read never reaches a visitor.
- Each visitor has 200 requests, and gets one back every 3 seconds. All of them together have 1000, and get one back every 2 seconds, because GitHub counts them against the owner's own 5000 an hour. Each server counts on its own, and Vercel starts about ten for a burst of requests, so there a rule in its firewall counts for all of them (see Deployment and operations). They're told apart by the `x-real-ip` header, which the host has to set itself, as Vercel does.
- Server errors say nothing about the cause; it goes to the server's log.

The web app hides the Inbox, Settings and everything that changes something (`useOwner` in `web/src/api.ts`), but only for looks. Packages aren't shown to visitors either, as reading them takes a scope that shows private ones too.

**Moving between pages.** The web app opens its own links without loading again (`App.tsx`), through the browser's Navigation API; in a browser without it they are normal page loads. What was fetched stays in memory until the tab closes, so a page seen before shows at once and is fetched again in the background. After any change (`change` in `api.ts`) the next page starts over, so nothing shows how it was before. Signing in or out loads the app again, and nothing is kept on disk, so the owner's data never reaches whoever uses the browser next. An error in a page shows a message with a Reload button (`CrashScreen`).

**After a deploy.** `index.html` is always sent whole, without an `ETag` or date: in the image those are the same for every version, so browsers would keep an old page whose scripts are gone. A missing file in `/assets/` is a 404.

**What pages and programs get.** Every answer has a Content-Security-Policy: only scripts from the server itself run, so one hidden in a README or an issue does nothing, and no other site can show the dashboard in a frame. Images from repos have a stricter one, because an SVG can hold scripts. The programs the server starts don't get its own secrets, and only `gh` and `git` get the GitHub token (`add_token` in `gh.rs`).

**Writes from other sites.** The server refuses any write whose `Sec-Fetch-Site` header says another website sent it. JSON calls already fail there (CORS), but any page can submit a file form to localhost.

**Project view.** One GraphQL query per project: default-branch history (oid, headline, committedDate, additions, deletions, author), open issues, open PRs (with review state and checks), releases, and the metadata blob. Commit diffs load on demand (`gh api repos/{o}/{r}/commits/{sha}`).

**Images and progress.** Images come from each repo's `proj-images/` (already created by projects-cli):
- `proj-images/cover.webp`: card image. The metadata's `images.cover` says which file it is.
- `proj-images/progress/YYYY-MM-DD-<slug>.webp`: progress timeline, sorted by the date in the file name. (New convention, added to projects-cli in M4.)

Private repos can't use raw GitHub URLs from the browser, so the server fetches `GET /api/img/{owner}/{repo}/{path}` (image files only, anywhere in the repo, so README images work too) through `gh api ... -H "Accept: application/vnd.github.raw"`.

**Ideas.** An idea is a GitHub issue with the `idea` label in the project's repo. The New idea button on the Ideas page and the form on a project's Ideas tab both create one. The New issue dialog (project page and ⌘K) creates any other issue, with the labels you pick. From Claude, `/gh-issue-flow` does the same and also adds it to the Project board. The dashboard lists `idea` issues separately from the other issues.

## Stack

| Area | Choice | Why |
|---|---|---|
| Backend | Rust, Axum, Tokio | Preferred language; Axum is the most-used Rust web framework. |
| GitHub access | `gh` CLI via `tokio::process` | Uses the existing `gh` login, so there's no token to manage. GraphQL keeps it to one call per view. |
| Metadata parsing | `serde` + `serde_yaml` on the front matter | The MDX body isn't needed. |
| Cache | In-memory map with a TTL (~60 s) | Enough for a single-user local tool. The web app keeps its own copy per tab. |
| MCP | `rmcp` (official Rust MCP SDK) | Same language and same `core` crate as the server. |
| Frontend | React + Vite + TypeScript + Tailwind + TanStack Query, built with bun; components from shadcn/ui on the ui-sdk base (Nova preset), Phosphor icons, Instrument Sans and JetBrains Mono, inset sidebar layout, dark mode only. `web/src/index.css` holds the whole theme: colors, type scale and corners | More mature than the Rust options (Leptos, Dioxus) for cards, galleries, diff views and charts. shadcn components live in `web/src/components/ui/` and are edited like our own code. See Open questions. |
| projects-cli | Stays TypeScript (Bun, published to npm) | It works and is published. A Rust rewrite is an open question. |

## Code layout (planned)

```
Cargo.toml              # workspace
crates/core/src/{lib,gh,meta,store,activity,overview,ideas,issues,pulls,notifications,project,events,board,calendar,timeline,releases,modrinth,portfolio,oauth}.rs   # package `pop-core` ("core" would shadow Rust's built-in crate)
crates/server/src/{main,auth}.rs
crates/mcp/src/main.rs
web/                    # Vite app (bun); `bun run build` → web/dist, served by the server
skills/project-of-projects/SKILL.md
projects.toml
Containerfile           # multi-stage: build web + Rust, small runtime image with gh and bun
Containerfile.vercel    # link to Containerfile; Vercel only looks for this name
vercel.json             # Vercel deploys main only
compose.yaml            # works with `docker compose` and `podman compose`
```

## Data model

`projects.toml`, the only stored state. Everything else is read live from GitHub. It's a file in `POP_DATA_DIR`, or, for a server that loses its files, in the private repo `POP_STORE_REPO`: each change there is a commit, reads go through the cache like the rest of GitHub's data, and GitHub refuses a change that started from an old version of the file.

```toml
[[project]]
repo = "DereckAn/open-garage"
added = 2026-12-13
pinned = true           # optional, shows first
```

## HTTP API (planned)

| Route | Returns |
|---|---|
| `GET /api/repos` | All my repos + `initialized` flag, `initPr` (the open pull request that initializes it), cover path, metadata `status`, open/closed issue counts, default-branch CI state, latest release (tag, date, downloads) and package types (null when packages can't be read) |
| `GET /api/overview` | Open and closed issues, ideas, open PRs and commits in the last 7 days, in total and per selected project; each project's cover image, CI state, last commit (merges skipped) and commits in the last 26 weeks; projects with failing default-branch CI; the 15 latest commits, issues and PRs of each project |
| `GET /api/session` | Whether this server has a sign-in, whether the browser is signed in, and whether visitors can look around |
| `GET /api/auth/sign-in`, `GET /api/auth/callback` | Go to GitHub and come back signed in, or to `/sign-in?error=` |
| `POST /api/auth/sign-out` | Ends the session and revokes its token |
| `GET /api/connection` | Scopes the `gh` login lacks, read from GitHub's `X-OAuth-Scopes` header (null when the token doesn't list them, or with an `error`), whether the token comes from the environment, whether a Modrinth token and the portfolio's keys are set, where the selection is kept, and the clone folder |
| `POST /api/refresh` | Clears the GitHub cache (the Refresh button); responses built from GitHub data carry `x-synced-at` (Unix seconds of the oldest data used) |
| `GET /api/projects` | Selected projects with summary stats |
| `POST /api/projects` `{repo}` | Select (400 if not initialized) |
| `POST /api/projects/{owner}/{repo}/init` (multipart: `answers` with the metadata as JSON, `cover`, `gallery` files; 50 MB together) | Opens the pull request that initializes the repo (400 if already initialized). Streams JSON lines: `{step, of, text}` as each step starts, then `{url}` or `{error}` |
| `POST /api/projects/{owner}/{repo}/images` (multipart: `cover`, `gallery` files, `remove` paths; 50 MB together) | Opens the pull request that changes the images of an initialized repo → `{number}`. 400 if one is already open |
| `POST /api/projects/{owner}/{repo}/portfolio` | Saves the portfolio's keys as secrets of an initialized repo (400 if it's private, left out, not initialized, or the server has no keys) |
| `DELETE /api/projects/{owner}/{repo}` | Unselect |
| `PATCH /api/projects/{owner}/{repo}` `{pinned}` | Pin or unpin a selected project (pinned ones list first) |
| `GET /api/projects/{owner}/{repo}` | Commits, issues, PRs, releases, metadata, images |
| `GET /api/projects/{owner}/{repo}/overview` | README as HTML (rendered by GitHub), milestones with due dates and open / closed issue counts, contributors, topics, languages, stars, license, created and pushed dates, open and closed issue counts |
| `GET /api/projects/{owner}/{repo}/events` | Latest pushes, issues and PRs opened / closed / merged, reviews, comments and releases, with who did each, newest first |
| `GET /api/projects/{owner}/{repo}/commits/{sha}` | Commit diff |
| `GET /api/projects/{owner}/{repo}/issues/{number}` | One issue: body as HTML (rendered by GitHub), status, labels, assignees, milestone, parent, sub-issues with their status and assignees, and its comments and events, oldest first |
| `GET /api/projects/{owner}/{repo}/pulls/{number}` | One pull request: body as HTML (rendered by GitHub), state, branches, labels, assignees, milestone, reviewers, checks of its last commit (first 100), the issues it closes, and its comments, reviews and events, oldest first |
| `GET /api/projects/{owner}/{repo}/pulls/{number}/files` | The first 100 files it changes, with their diffs |
| `GET /api/projects/{owner}/{repo}/labels` | The repo's labels (first 100, by name) |
| `POST /api/projects/{owner}/{repo}/issues` `{title, body, labels}` | Creates an issue; returns its number and URL |
| `GET /api/projects/{owner}/{repo}/issue-options` | What an issue can be given: labels, people who can be assigned and open milestones (first 100 of each) |
| `PATCH /api/projects/{owner}/{repo}/issues/{number}` | Makes one change: `{state}` (`open` or `closed`), `{add-label}`, `{remove-label}`, `{add-assignee}`, `{remove-assignee}` or `{milestone}` (its number, or null) |
| `POST /api/projects/{owner}/{repo}/issues/{number}/sub-issues` `{title}` | Creates a sub-issue, on the same milestone and boards |
| `POST /api/projects/{owner}/{repo}/issues/{number}/comments` `{body}` | Comments on an issue (Markdown) |
| `POST /api/projects/{owner}/{repo}/ideas` `{title, body}` | Creates an `idea` issue (and the `idea` label if missing) |
| `GET /api/board` | Open issues (up to 100 per project) and the last 10 closed ones of the selected projects, each with its status, its milestone's due date, the first line of its description, sub-issue progress and comment count |
| `PUT /api/projects/{owner}/{repo}/issues/{number}/status` `{status}` | Sets `todo`, `in-progress` or `done` on the project's board, and closes or reopens the issue to match |
| `GET /api/calendar?from=&to=` | Milestones due with their open issues, releases, merged PRs and closed issues of the selected projects between two RFC 3339 times (last 50 milestones and releases per project, up to 100 open issues per milestone) |
| `GET /api/timeline` | Per selected project: milestones (dates, state, open / closed issue counts) and releases, the last 50 of each; issues with status, dates, due date and assignees, the last updated 100 open and 100 closed; and how many issues there are in all |
| `GET /api/pulls` | Open pull requests across the selected projects (the last 50 updated per project), with their last commit, checks, GitHub's merge state and the repo's merge method |
| `PUT /api/projects/{owner}/{repo}/pulls/{number}/merge` | Merges it. Body: `{"sha", "method"}`; GitHub refuses if `sha` is no longer its last commit |
| `GET /api/ideas` | Open `idea` issues across the selected projects, newest first |
| `GET /api/notifications` | Unread GitHub notifications of the selected projects, newest first; `?all` includes read ones |
| `POST /api/notifications/{id}/read` | Marks one notification as read on GitHub |
| `POST /api/notifications/read` | Marks all notifications of the selected projects as read (other repos are left alone) |
| `GET /api/img/{owner}/{repo}/{*path}` | Image bytes (proxied) |
| `GET /api/projects/{owner}/{repo}/releases` | The newest 100 releases with their files (size, downloads, link), and the packages linked to the repo (`packages: null` + `packagesError` when they can't be read) |
| `POST /api/projects/{owner}/{repo}/releases` (multipart: `tag`, `title`, `notes`, `draft`, `prerelease`, `files`, `modrinth`, `modrinthOnly`) | Creates a release with `gh release create`, and a Modrinth version when `modrinth` (`{file, gameVersions, loaders}`) is sent; returns `url`, `modrinthUrl` and `modrinthError`. `modrinthOnly` skips GitHub |
| `GET /api/projects/{owner}/{repo}/modrinth` | The repo's Modrinth project with its newest version's game versions and loaders, and whether a token is set; null when the metadata names none |

## MCP tools

Served over stdio by `crates/mcp`, from the same `projects.toml` and `gh` login as the dashboard. Answers are JSON without the fields only a page needs (avatars, colors). `repo` must be exactly `owner/name`.

| Tool | Returns |
|---|---|
| `list_projects` | The selected projects, pinned first, each with open issues, ideas and PRs, commits in the last 7 days and CI state |
| `project_activity(repo)` | The same data as `GET /api/projects/{owner}/{repo}` |
| `list_ideas(repo?)` | Open ideas of one project, or of all the selected ones |
| `add_idea(repo, title, body?)` | Creates an `idea` issue; returns its number and URL. The only tool that writes |
| `check_initialized(repo)` | Whether the repo has valid metadata, and if not, why |

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `POP_PORT` | `4321` | Local server port |
| `POP_HOST` | `127.0.0.1` | Address the server listens on (`0.0.0.0` in the container; compose still publishes it on the host's localhost only) |
| `POP_CACHE_TTL` | `60` | Seconds to cache GitHub responses |
| `POP_CLONE_DIR` | `~/.cache/project-of-projects/clones` | Where repos are cloned for a moment to run projects-cli |
| `POP_DATA_DIR` | current directory | Folder holding `projects.toml` (the repo checkout, mounted at `/data` in the container) |
| `POP_STORE_REPO` | unset | Private GitHub repo (`owner/name`) that holds `projects.toml` instead of `POP_DATA_DIR`. It can be empty; a public one is refused. Reading it needs a token that can see it, changing the selection one that can write to it |
| `POP_OWNER` | unset | The only GitHub login that can sign in. Set it with the next two to turn the sign-in on |
| `POP_GITHUB_CLIENT_ID`, `POP_GITHUB_CLIENT_SECRET` | unset | A GitHub OAuth app (GitHub → Settings → Developer settings → OAuth apps) whose callback URL is `https://<address>/api/auth/callback` |
| `POP_PUBLIC_TOKEN` | unset | Lets visitors in, to read public projects. A classic GitHub token of the owner with only the `read:project` scope; the server refuses any other |
| `POP_STORE_TOKEN` | unset | Reads `POP_STORE_REPO` for visitors, who can't. A fine-grained token with read-only access to the contents of that repo alone. Needed when both of those are set |
| `MODRINTH_TOKEN` | unset | Modrinth token with the `VERSION_CREATE` scope; only for publishing mod versions there |
| `PORTFOLIO_API_URL`, `PORTFOLIO_API_KEY` | unset | The portfolio's address, without a path and exactly the one it doesn't redirect, and its key. Saved as secrets in the repos connected to it |
| `GH_TOKEN` | unset | Used by `gh` inside the container; set from the host with `gh auth token` |

Requires `gh auth status` with the `repo`, `read:org` and `project` scopes, plus `read:packages` to see packages (`gh auth refresh -s read:packages`) and, when `gh` uses HTTPS (always in the container), `workflow` to initialize repos (`gh auth refresh -s workflow`). Initializing also needs `bun`.

## Deployment and operations

On every PC (macOS, Linux and Windows), in a container or natively, and once online.

**Container (default on every PC).** Needs Docker or Podman, `git` and a logged-in `gh` on the host. The image is prebuilt for amd64 and arm64 and published to `ghcr.io/dereckan/project-of-projects`, so no Rust or Node toolchain is needed on the host.

```bash
git clone git@github.com:DereckAn/project-of-projects.git && cd project-of-projects
GH_TOKEN=$(gh auth token) docker compose up        # or: podman compose up
```

```powershell
$env:GH_TOKEN = gh auth token; docker compose up   # Windows PowerShell
```

Then open `http://localhost:4321`. The host's `gh` login can't be mounted (macOS and Windows keep it in the system keychain), so the token goes in as `GH_TOKEN` and never touches a file. The repo checkout is mounted at `/data`, so `projects.toml` is a file next to the code. With `POP_STORE_REPO` set, every PC and the online dashboard share one list instead. The clone cache (M4) is a named volume at `/cache/clones`. The image is built from `Containerfile` (Debian slim with `gh`, `git` and `bun`) and published by `.github/workflows/image.yml` on every push to `main`.

**Native (for development).** `cargo run -p server` with `gh` logged in.

**Online.** The same image runs as a container on Vercel's free plan, at the address in the README. The Vercel project is connected to this repo:

- Every push to `main` builds a new version. Vercel's Deployment Checks hold it until the `rust` and `web` jobs of `ci.yml` pass, and only then does it get the address. Other branches aren't deployed (`vercel.json`), so the secrets are only ever used by code from `main`. GitHub holds no Vercel token.
- A firewall rule on the project allows each IP address 500 requests to `/api/` every 10 minutes, the owner included. It is the only rate limit rule the free plan has, and it is not in the code: `vercel firewall rules list` shows it.
- To go back to an earlier version: `vercel rollback`, or Instant Rollback on the project's page.
- Its variables, for Production only: `POP_OWNER`, `POP_GITHUB_CLIENT_ID`, `POP_GITHUB_CLIENT_SECRET`, `POP_PUBLIC_TOKEN`, `POP_STORE_REPO`, `POP_STORE_TOKEN`, `PORTFOLIO_API_URL`, `PORTFOLIO_API_KEY`, and `PORT=4321`, which tells Vercel where the server listens. Never `GH_TOKEN`: requests bring their own token. Without a sign-in the server doesn't start there.
- A changed variable needs a new deployment. A new client secret signs everyone out.

What it can and can't do there:

- `gh`, `git` and `bun` run, including a clone and projects-cli. Files can be written anywhere, but are lost when the container stops; `/tmp` holds 512 MB.
- The server uses about 6 MB of memory, and the container with its tools about 110 MB, of 2 GB. After being idle the first answer takes about 0.7 s, then 0.2 s.
- Vercel refuses uploads over 4.5 MB, so larger release files and images only work locally. Answers have the same limit unless they are streamed.
- A first build takes about 3 minutes.
- The free plan has 4 hours of CPU, 360 GB-hours of memory and a million requests a month. Past them Vercel can pause every project of the account, so visitors have a rate limit.

The MCP server runs the same image (`docker run … mcp`) or natively as the `mcp` binary; the README has the `claude mcp add` commands. Claude Code starts it from any folder, so `POP_DATA_DIR` must be an absolute path.

## Roadmap

Board: [project-of-projects](https://github.com/users/DereckAn/projects/12). Milestones are GitHub milestones; each epic's sub-issues are its scope.

| Milestone | Epic |
|---|---|
| M0 · Foundations | [#1 Running skeleton](https://github.com/DereckAn/project-of-projects/issues/1) |
| M1 · Catalog & selection | [#2 Pick which repos belong in the dashboard](https://github.com/DereckAn/project-of-projects/issues/2) |
| M2 · Project view | [#3 See a project's activity and images](https://github.com/DereckAn/project-of-projects/issues/3) |
| M3 · Ideas | [#4 Capture ideas as GitHub issues](https://github.com/DereckAn/project-of-projects/issues/4) |
| M4 · projects-cli upgrade | [#5 Initialize repos from the dashboard](https://github.com/DereckAn/project-of-projects/issues/5) |
| M5 · Claude integration | [#6 Claude can read projects and add ideas](https://github.com/DereckAn/project-of-projects/issues/6) |
| M6 · Releases and packages | [#29 See and publish releases and packages](https://github.com/DereckAn/project-of-projects/issues/29) |
| M7 · Workspace views | [#53 Quick wins in the dashboard UI](https://github.com/DereckAn/project-of-projects/issues/53), [#54 Dashboard home](https://github.com/DereckAn/project-of-projects/issues/54), [#55 Inbox from GitHub notifications](https://github.com/DereckAn/project-of-projects/issues/55), [#56 Issues across projects](https://github.com/DereckAn/project-of-projects/issues/56), [#57 Project overview](https://github.com/DereckAn/project-of-projects/issues/57) |
| M8 · Planning views | [#58 Planning views from milestones and releases](https://github.com/DereckAn/project-of-projects/issues/58) |
| M9 · Design refresh | [#119 Design refresh](https://github.com/DereckAn/project-of-projects/issues/119) |
| M10 · Online | [#135 Put the dashboard online](https://github.com/DereckAn/project-of-projects/issues/135) |

Suggested order: M0 → M1 → M2 → M3 → M7 → M6 → M5 → M4 → M8 → M9 → M10. M7 builds on the sidebar UI; M4 touches another repo, and the manual init command covers it until then; M8 needs due dates on the milestones to have something to plan with.

## Open questions

| Question | Default if nobody decides |
|---|---|
| Frontend in Rust (Leptos) instead of React? | React. Revisit if the UI stays simple. |
| Rewrite projects-cli in Rust? | No. Only add the non-interactive mode. |
| Browser + local server, or a desktop app (Tauri)? | Browser + server. Tauri can wrap the same `web/` and `core` later. |
| Repos from orgs as well as my own account? | Own account only. Add `--owner` filters when needed. |

## Decisions log

| Date | Decision | Why | Issue |
|---|---|---|---|
| 2026-12-29 | Editing images opens a PR made with `createCommitOnBranch`, not a clone or a direct push | Same rule as Initialize: nothing lands on `main` unreviewed; the PR can be merged from the same tab, and no large repo has to be cloned | #182 |
| 2026-12-28 | Merging from the Dashboard sends the commit that was on screen and uses the repo's default merge method | A push in between must not be merged unseen, and a choice of method would be one more question on every merge | #176 |
| 2026-12-28 | The web app opens its pages with the browser's Navigation API, not a router library, and keeps what it fetched in memory | Every page change loaded the app and its data again. The API covers links, the back button and scrolling in a few lines; a router would replace links and paths everywhere | #169 |
| 2026-12-28 | A project is left out of the portfolio with `portfolio: false` in its metadata, not by leaving out the secrets | An update from any repo makes the portfolio read all of them, so a repo without secrets shows up anyway | #142 |
| 2026-12-28 | Online, requests are also limited by a rule in Vercel's firewall | The server's own limit counts per instance, and 260 quick requests went through ten of them without reaching it | #141 |
| 2026-12-28 | Vercel builds `main` itself through its GitHub connection, and waits for CI with Deployment Checks, instead of a deploy job in GitHub Actions | A job would need a Vercel token in GitHub, and that token can change every project of the account | #141 |
| 2026-12-27 | Visitors are read with their own token, limited to public data, instead of filtering what the owner's can see. The selection has a third token | If a filter is ever missed, there is nothing private to leak. The selection names private repos, so the visitors' token must not reach it | #139 |
| 2026-12-27 | The session is an encrypted cookie that holds the owner's GitHub token, with `axum-extra` for the encryption; no session store and no refresh tokens | Online servers come and go, and nothing kept there can leak. When a token expires, signing in again is one click | #138 |
| 2026-12-27 | Online, the selection is a `projects.toml` in a private GitHub repo (`POP_STORE_REPO`); locally it stays a file | Same format and still no database, git history keeps every change, and the names of private projects stay private | #137 |
| 2026-12-27 | The online dashboard runs on Vercel's free plan, as a container. Settles the host left open for #136; Google Cloud Run is the fallback if Vercel's container beta doesn't last | The existing image works there without changes to the server, starts in under a second, and the domain and the owner's other sites are already on Vercel. Cloud Run takes uploads up to 32 MB, but needs a second cloud account | #136 |
| 2026-12-27 | Settings live in the browser's `localStorage`, not on the server | They're about how one browser shows things, there is no database, and visitors of the online dashboard (#135) can have their own | #134 |
| 2026-12-27 | Weeks start on Monday and dates read "Dec 27, 2026" unless Settings says otherwise; dates are always in English, not in the browser's language. The Calendar started on Sunday before | The reference and the other week views start on Monday, and the rest of the page is in English | #134 |
| 2026-12-27 | Every page follows the [reference dashboard](https://nextjs-project-management-dashboard-kivo.shadcnadmin.com/) closely, down to sizes, spacing and colors, measured from its dark theme. Still our own code on shadcn/ui, none from the template | The owner wants that look, and small differences add up | #119 |
| 2026-12-27 | Charts come from Baby UI (Apache-2.0), cut down by hand to the two in use instead of installed whole | The owner picked their look. The full install was 37 files, 5,800 lines and seven packages; the version here is about 950 lines and `d3-shape`. Updates from Baby UI have to be copied by hand | #127 |
| 2026-12-27 | Phosphor icons instead of lucide | The reference uses them, and every icon has a filled version for the active page | #121 |
| 2026-12-27 | The dashboard stays always dark, with no light theme or theme switch in Settings | Confirmed by the owner; one theme to maintain | #121 |
| 2026-12-27 | The dashboard will go online: visitors read-only and public projects only, the owner signs in with GitHub. Supersedes "Run locally only" of 2026-12-14; the host is open until #136 | The owner wants to open it from anywhere and show it to others | #135 |
| 2026-12-25 | Initialize clones, pushes and opens a PR per request; the open PR on GitHub is the only record of it | Nothing to sync or clean up, and the link disappears by itself when the PR merges or closes | #25 |
| 2026-12-24 | A mod's Modrinth project is a `modrinth` field in `.project-metadata.mdx`, not in `projects.toml` | It belongs to the mod and travels with its repo; projects-cli's schema allows extra fields | #33 |
| 2026-12-24 | Modrinth is called through `curl`, not an HTTP crate | Same pattern as `gh`; one multipart upload and four reads don't justify a TLS stack in the build | #33 |
| 2026-12-23 | Issue status comes from the Status field of the repo's GitHub Project board: Todo, In Progress, Done. An open issue that isn't on the board counts as Todo, a closed one as Done | All 10 open boards already use these three values and match the issues' open / closed state, and `/gh-issue-flow` keeps them up to date. Labels would be a second copy to keep in sync, and nothing uses status labels today. Reading 10 boards takes one query (20 of 5,000 points per hour); changing a status takes one mutation | #76 |
| 2026-12-23 | Planning dates come from milestones (`dueOn`) and releases (`publishedAt`), not from Project date fields | Milestones already group the work, and a due date shows on GitHub without a board. Only one board has date fields, and none of its items fill them in | #76 |
| 2026-12-22 | Web app uses bun (install, build, dev) instead of npm; lockfile is `web/bun.lock` | One JS toolchain with projects-cli; faster installs. The image builds `web/` in `oven/bun` | — |
| 2026-12-22 | Layout: inset sidebar (Workspace links, selected projects, GitHub user) around every page, with stat cards and grouped lists | Reference: a project-management dashboard layout the owner picked; built from shadcn parts, no template code | — |
| 2026-12-22 | UI uses shadcn/ui on the ui-sdk base, always dark (`class="dark"` on `<html>`) | Consistent, accessible components without a design system of our own; one theme to maintain. ui-sdk is still beta (`0.1.0-beta`) | — |
| 2026-12-21 | `chrono` (clock only) for the `added` date in `projects.toml` | Local date; hand-rolled UTC math gave tomorrow's date in the evening | #13 |
| 2026-12-14 | Binaries and mod `.jar` files are published as GitHub Releases, not GitHub Packages; the dashboard reads Packages but doesn't publish to them | Releases give public, no-login downloads; Packages are for package managers and are built by each repo's CI | #29 |
| 2026-12-14 | Ship as a container image (Docker or Podman), prebuilt on GHCR for amd64 and arm64 | Same one-command start on Windows, Linux and both Macs without installing Rust or Node; token passed with `GH_TOKEN` because the host keychain can't be mounted | — |
| 2026-12-14 | Run locally only; AWS Amplify hosting considered and deferred | Hosting would need a GitHub token, auth, external storage for the selection and a Lambda for the Rust API; not worth it yet | — |
| 2026-12-13 | GitHub access through the `gh` CLI, not a token + octocrab | Reuses the existing login; no secrets in this repo | — |
| 2026-12-13 | Selection stored in `projects.toml`, no database | Single user, tiny list; git history is the audit trail | — |
| 2026-12-13 | Ideas are GitHub issues labeled `idea` | One place for ideas and work; works with `/gh-issue-flow` | — |
| 2026-12-13 | "Initialized" = valid `.project-metadata.mdx` on the default branch | It's the file projects-cli writes; checkable in the same GraphQL query | — |

## How this document is maintained

Follows `/gh-issue-flow` section 6: doc edits ship in the same PR as the code, the Decisions log is append-only and newest first, and the Roadmap holds links only.
