---
name: project-of-projects
description: Reads the user's selected GitHub projects and saves ideas through the project-of-projects MCP server. Use when the user asks how their projects are doing, for one project's status or recent activity, what to work on next across projects, what ideas they have, or to save an idea for a project, even if they don't name the dashboard. For working on an issue (branch, commit, PR, board), use gh-issue-flow instead.
---

# project-of-projects

The user picks repos in a local dashboard. The `project-of-projects` MCP server reads the same list, live from GitHub. Use its tools rather than `gh` for the questions below: one call covers every project.

| The user wants | Call |
|---|---|
| All projects at a glance | `list_projects` |
| One project's status | `project_activity(repo)` |
| Their ideas | `list_ideas()`, or `list_ideas(repo)` for one project |
| To save an idea | `add_idea(repo, title, body)` |
| To know if a repo can be selected | `check_initialized(repo)` |

`repo` is always `owner/name`. When the user gives only a name, find the full one with `list_projects`. If it isn't there, say it isn't selected; don't guess an owner.

`openIssues` includes ideas. `ci` is the default branch's state; when it's missing, the repo has no checks, which isn't a failure.

If the tools are missing, the server isn't set up: point to "MCP server for Claude Code" in the project-of-projects README. If a tool returns an error, tell the user what it says; the messages name the fix.

## Examples

**"How are my projects doing?"** Call `list_projects`. Lead with what needs attention (failing CI, open pull requests), then one line per project. Call `project_activity` only for a project that needs explaining.

**"Add an idea to my-app: dark mode"** Find the full name, then call `add_idea` once with a short title. Put only what the user said in the body, not a design they didn't ask for. It opens a GitHub issue right away, so ask first if the project is unclear, or if the idea holds something private and the repo is public (`isPrivate` in `project_activity`). Answer with the link.

**"What should I work on next?"** Call `list_projects`, then `project_activity` for the projects that look active or broken. Suggest one thing and say why, in this order:

1. CI failing on the default branch
2. An open pull request that is ready to merge or has changes requested
3. An open issue that isn't blocked: the tools don't return issue bodies, so check its `Depends on` line with `gh issue view <n> --repo <repo>`
4. An idea worth turning into an issue

## With gh-issue-flow

This skill finds the work; `/gh-issue-flow` does it. Once the user picks an issue, switch to gh-issue-flow in that project's checkout. An idea is an issue labeled `idea`, so it can be worked on under the same number: give it a goal and scope there instead of opening a second issue.
