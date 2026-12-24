---
name: sync-guidelines
description: >-
  Reads a product's code repos (read-only) and writes its design guidelines into its
  design project repo: W3C Design Tokens 2025.10 files, colour, type and spacing notes,
  a deviations list and one note per component. Shows an evidence report (token counts
  by type, components, deviations, changes since the last sync) and commits only after
  the designer confirms, then creates or updates the product's Claude Design system so
  new canvases start from its real look. Use when someone wants guidelines, tokens or
  components taken from code, brought into Claude Design, or refreshed after the code
  changed. Example requests: "create the Acme guidelines from its code", "get the Acme
  guidelines and components into Claude Design", "update the guidelines",
  "sync the Acme design tokens".
---

# Sync guidelines from code

The plugin root is `${CLAUDE_PLUGIN_ROOT}`. First read `${CLAUDE_PLUGIN_ROOT}/skills/conventions.md` and follow it throughout. Details: [reference.md](reference.md). The Claude Design step: [claude-design.md](claude-design.md).

Guidelines are generated, never hand-edited: a change starts in the product's code and reaches `guidelines/` on the next sync. Code repos are only read. Only style and component information leaves them: never secrets, environment files, images, binaries, docs or business logic.

## 1. Project and sources

1. Find the project repo (conventions). This skill writes to its default branch: `gh repo view "<owner>/<name>" --json defaultBranchRef --jq .defaultBranchRef.name`, or `main`.
2. Read `guidelines.sources` in `design-system.json`. If there are none, ask for the code repos and folders, check them as `init-repo` does, and add them with `"lastSync": null`.
3. Make the work folder.

## 2. Clone each source, read-only

For source number `<n>` (1, 2, …): a shallow clone that holds only its configured folders plus the files at the repo's root (manifests and configs, which show the stack). The patterns are not cone mode, which would also check out every file beside each parent of a folder.

`gh repo clone "<owner>/<name>" "<work>/src/<n>" -- --depth 1 --filter=blob:none --sparse`
`git -C "<work>/src/<n>" sparse-checkout set --no-cone -- '/*' '!/*/' "/<path>/" "/<path>/"`
`git -C "<work>/src/<n>" rev-parse HEAD`

Without `gh`, use `git clone --depth 1 --filter=blob:none --sparse "https://github.com/<owner>/<name>.git" "<work>/src/<n>"`. Note each source's commit. Never run anything from a clone, never write in it.

If any source cannot be cloned, stop the sync before anything is written: say which repo and what access it needs. The tools read every source together, so running them without one would mark all of its tokens and components as removed. A source that is gone for good is taken out of `guidelines.sources` first, with the user's yes.

If every source's commit equals its `lastSync` and `<repo>/guidelines/tokens/` exists, the code has not changed: say the guidelines are up to date and stop, with no commit (when `guidelines.designSystem` is null, still do steps 5.1, 5.3 and 6, and commit only `design-system.json`). Read the code again only when the user asks (after changing the folders or updating the plugin), and say first that tokens and components already marked deprecated are then removed.

## 3. Extract and validate

Start from the current guidelines, so the tools can report what changed: `mkdir -p "<work>/guidelines" && cp -R "<repo>/guidelines/." "<work>/guidelines/"` (skip the copy if the repo has none yet). Then run, with one `--source` and one `--label` per source, in the same order:

`node "${CLAUDE_PLUGIN_ROOT}/tools/dist/tokens.mjs" extract --source "<work>/src/1" --label "<owner>/<name>" --out "<work>/guidelines" --project "<Project>" --report "<work>/tokens-report.json"`

`node "${CLAUDE_PLUGIN_ROOT}/tools/dist/tokens.mjs" validate --dir "<work>/guidelines/tokens" --report "<work>/validate-report.json"`

`node "${CLAUDE_PLUGIN_ROOT}/tools/dist/components.mjs" extract --source "<work>/src/1" --label "<owner>/<name>" --tokens "<work>/guidelines/tokens" --out "<work>/guidelines/components" --report "<work>/components-report.json"`

If `validate` exits 1, show its errors and stop: nothing is committed. If no styles were found, say which stack was seen and which folders were read, and ask whether the folders are right.

## 4. Evidence gate

Show the evidence report ([reference.md](reference.md#evidence-report)): sources and commits, stack, token counts by type, themes, components, deviations, changes since the last sync, validation. Then ask whether to commit these guidelines and update the Claude Design system. **Wait for a yes.** A no, or no answer, ends the run with nothing written anywhere.

When nothing changed, say the guidelines are up to date; a yes then only records the new commits in `lastSync` (and creates the Claude Design system if there is none).

## 5. Write, commit, push

1. If `guidelines.designSystem` is null, find or create the Claude Design system now ([claude-design.md](claude-design.md#find-or-create)), so its link lands in this commit.
2. Replace the repo's guidelines with the checked copy: `rm -rf "<repo>/guidelines" && cp -R "<work>/guidelines" "<repo>/guidelines"`.
3. In `design-system.json`: each synced source's `lastSync` = the commit read; `guidelines.designSystem` = the system's link.
4. Regenerate the inventory and the index (if `publish.repo` is another repo, use the view folder from the conventions):
   `node "${CLAUDE_PLUGIN_ROOT}/tools/dist/inventory.mjs" --repo "<repo>" --report "<work>/inventory-report.json"`
   `node "${CLAUDE_PLUGIN_ROOT}/tools/dist/index.mjs" --repo "<repo>" --report "<work>/index-report.json"`
5. Add a `Guidelines synced` entry to `CHANGELOG.md`, in plain words ([reference.md](reference.md#changelog-and-commit)).
6. Stage `guidelines`, `design-system.json`, `inventory.json`, `README.md`, `CHANGELOG.md` and, when publishing to this repo, `<publish.path>/index.html`. Commit `Update <Project> guidelines: <short summary>` and push to the branch (conventions). When `publish.repo` is another repo, first commit its regenerated `<publish.path>/index.html` there, with the same message, if it changed.

## 6. Claude Design system

Fill or update the system from `guidelines/` as [claude-design.md](claude-design.md) says. If this step fails, the commit stands: say what failed; the next sync retries it.

## 7. Reply

The commit link; each source and the commit read; token counts and components; what changed; the deviations worth fixing in code; the Claude Design system link and what it does not carry (font files, logos and icons, motion tokens, live component previews).
