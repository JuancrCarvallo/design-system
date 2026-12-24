---
name: init-repo
description: >-
  Creates a product's private design project repo (<project>-design-system) from
  the design-system plugin's template, records where its designs are published and
  which code repos and folders hold its styles and components, and can register its
  first Claude Design canvas. Use when someone wants to start, set up or create a
  design project, design repo or design index for a product. Example requests:
  "start a design project for Acme", "set up the Acme design system repo",
  "create a design repo for Acme", "init the Acme design project".
---

# Start a design project

Creates `<project>-design-system`, the private repo where one product's guidelines, design index and built pages live. The plugin root is `${CLAUDE_PLUGIN_ROOT}`. First read `${CLAUDE_PLUGIN_ROOT}/skills/conventions.md` and follow it throughout; details and edge cases are in [reference.md](reference.md).

## 1. Confirm the names

Propose these, filled in, in one message, and wait for a yes:

- **Project name** as people write it (`Acme`), from the request. It must pass the free-text rule.
- **Slug**: the name in lower case with hyphens (`acme`); it must pass the slug rule.
- **Owner**: the GitHub account or organisation; default `gh api user --jq .login`.
- **Repo**: `<slug>-design-system`, private.

Then make sure the repo does not exist yet: `gh repo view "<owner>/<repo>"` must fail. If it exists, stop and ask whether it is already this product's design project (then offer `sync-guidelines` or `publish-designs` instead).

## 2. Ask where things go

Ask in one message, with the defaults shown:

- **Publish target**: default this repo, branch `main`, folder `site`. Another repo (`owner/name`, branch, folder) is allowed if the user has write access to it ([reference.md](reference.md#publish-target)).
- **Guideline sources**: each code repo (`owner/name`) holding the product's styles and components, and the folders in it to read (`src/styles`, `src/app/shared`). May be left empty and added at the first sync.
- **First canvas** (optional): a Claude Design canvas link.

Check every value against the safe-value rules. Check read access to each source with `gh repo view "<owner>/<name>"` (or `GIT_TERMINAL_PROMPT=0 git ls-remote "https://github.com/<owner>/<name>.git" HEAD`). Report a source you cannot read and leave it out unless the user says to keep it.

## 3. Build the repo in the work folder

1. Make the work folder and read the plugin facts. If `repo` is null, ask for the plugin's own GitHub repo (`owner/name`).
2. Copy the template, dotfiles included:
   `mkdir -p "<work>/<repo>" && cp -R "${CLAUDE_PLUGIN_ROOT}/template/." "<work>/<repo>/"`
3. Replace `__PROJECT__`, `__OWNER__`, `__REPO__` and `__PLUGIN_REPO__` in every file with the command in [reference.md](reference.md#fill-the-template). Afterwards `grep -rn "__[A-Z_]*__" "<work>/<repo>"` must print nothing.
4. In `design-system.json` set `publish` (`repo`, `branch`, `path`) and `guidelines.sources` (one `{ "repo", "paths", "lastSync": null }` per source), as in [reference.md](reference.md#design-systemjson).
5. If a first canvas was given, register it in `designs.json` ([reference.md](reference.md#register-the-first-canvas)).
6. Write the first inventory and index:
   `node "${CLAUDE_PLUGIN_ROOT}/tools/dist/inventory.mjs" --repo "<work>/<repo>" --report "<work>/inventory-report.json"`
   `node "${CLAUDE_PLUGIN_ROOT}/tools/dist/index.mjs" --repo "<work>/<repo>" --report "<work>/index-report.json"`
   If either fails, keep the template's README, mention it, and go on.

## 4. Create, commit, push

1. `git -C "<work>/<repo>" init -b main`, then `git -C "<work>/<repo>" add -A`, then commit with the message `Start <Project> design project` (written to `<work>/commit-message.txt`, `commit -F`).
2. With `gh` signed in (`gh auth status`):
   `gh repo create "<owner>/<repo>" --private --source "<work>/<repo>" --remote origin --push`
   Without `gh`: ask the user to create an empty private repo `<owner>/<repo>` on GitHub (no README, licence or .gitignore) and to say when it is done; then
   `git -C "<work>/<repo>" remote add origin "https://github.com/<owner>/<repo>.git"` and `git -C "<work>/<repo>" push -u origin main`.
3. Confirm it is private: `gh repo view "<owner>/<repo>" --json visibility --jq .visibility` prints `PRIVATE`. If it does not, tell the user at once.

## 5. Reply

- The link `https://github.com/<owner>/<repo>` and what is configured: publish target, guideline sources, the first canvas if any.
- Who can publish: anyone with write access to the repo, but each canvas only by its owner (on some clients, also by members of the owner's organisation), since only they can download its files.
- How teammates get the plugin: the repo declares it, so Claude Code offers it when they open the folder; on the web they turn it on at claude.ai/customize/plugins.
- Offer the next steps: `sync-guidelines` ("get the Acme guidelines and components into Claude Design") and, with a canvas registered, `publish-designs` ("publish the Acme designs").
- Offer a local copy: `gh repo clone "<owner>/<repo>"`.
