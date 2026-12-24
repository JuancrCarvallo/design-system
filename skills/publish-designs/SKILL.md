---
name: publish-designs
description: >-
  Builds a product's saved Claude Design canvases into static HTML pages, checks every
  page in a headless browser, takes a thumbnail of each screen, regenerates the design
  inventory and the general index (README.md and the site index page), writes a
  plain-language changelog and pushes one commit straight to the project's configured
  repo and branch. Skips canvases that have not changed since their last publish and
  registers a new canvas link after confirming it. Use when someone wants designs,
  layouts or a canvas published, exported or updated in the design repo, and for
  scheduled publishing. Example requests: "update the latest layouts", "publish the
  Acme designs", "publish this canvas", "publish the checkout design".
---

# Publish designs

The plugin root is `${CLAUDE_PLUGIN_ROOT}`. First read `${CLAUDE_PLUGIN_ROOT}/skills/conventions.md` and follow it throughout; details are in [reference.md](reference.md).

## 1. What to publish

1. Find the project repo (conventions). Pages go to `publish.repo` at `publish.branch`, under `publish.path`; if `publish.repo` is another repo, follow "Publish target in another repo" in the conventions. `<publish root>` below is that checkout.
2. Make the work folder and read the plugin facts; `<version>` below is the installed plugin version.
3. Read `designs.json`. Take every design with `status` `published`, or only those the user named (by id or title). Drafts are never built.
4. A canvas link not in `designs.json` is registered first, after the user confirms its `id`, `title`, `group` and `entry` ([reference.md](reference.md#register-a-canvas)).

## 2. Decide what changed

For each design, `get_artifact` on its `canvas` gives the current saved version.

- Refused or not found: `canvas not readable`; skip it.
- The version equals `lastVersion` and `builtWith` equals `<version>`: unchanged; skip it.
- `builtWith` is newer than `<version>`: warn that a newer plugin built it, suggest `/plugin marketplace update design-system`, and rebuild only if the user says so.
- Otherwise: build it.

If nothing is to be built and nothing was registered, reply that everything is up to date and stop. No commit.

## 3. Download

For each design to build ([reference.md](reference.md#download-a-canvas)):

1. `list_files` on the canvas. Canvases are made from the Design type, so `list_files` and `read_file` serve one only to its owner (on some clients, also to members of the owner's organisation). Refused: `canvas not readable (only its owner can download it)`; skip the design and name it in the reply. Keep the paths under `project/` that pass the canvas-path rule. Drop the editor's files (`SKILL.md`, `artifact-type/…`, `index.html`) and entries marked `of_type`. An entry with `ref` and no `sha256` comes from another artifact ([reference.md](reference.md#files-from-another-artifact)).
2. `read_file` with `paths`, in batches of at most 32 files and 4 MiB, unless `list_files`' note says to read this type's files with `path`, one per call. `paths` saves the files and names where; copy each to `<work>/canvases/<id>/<its project/ path>`, so `<work>/canvases/<id>/project/` mirrors the canvas's `project/` folder.
3. Images: `mkdir -p "<work>/canvases/<id>/assets"` (the build needs the folder even when it stays empty). Copy the images already published from `<publish root>/<publish.path>/<id>/assets/` into it, then fetch only the new `/_blob/` ones with `list_assets` and `read_asset`. Those serve only the canvas's owner: when refused, build without them and name them in the reply.
4. Entry: when `entry` is set, `<entry>.dc.html` must be one of the downloaded artboards. If the artboard was renamed or deleted, ask which artboard is the start page now and update `entry` in `designs.json`; on a scheduled run, build without `--entry` (the first artboard) and say so in the reply.

## 4. Build and check

For each design:

`node "${CLAUDE_PLUGIN_ROOT}/tools/dist/build.mjs" --canvas "<work>/canvases/<id>/project" --out "<work>/site/<id>" --id "<id>" --entry "<entry>" --title "<title>" --assets "<work>/canvases/<id>/assets" --index-href "../index.html" --plugin-version "<version>" --report "<work>/canvases/<id>/build-report.json"`

Leave out `--entry` when the design's `entry` is null: the build then starts from the first artboard. A build that exits non-zero fails its design; delete its `<work>/site/<id>` folder. A build warning that a `<dc-import>` matches no artboard or design-system file fails the design when the component is one of the files from another artifact that could not be read (its pages would be missing it); otherwise give the warning in the reply. Then once, for every design built:

`node "${CLAUDE_PLUGIN_ROOT}/tools/dist/check.mjs" --site "<work>/site" --thumbs --report "<work>/check-report.json"`

A failed build, or a failing page in the check report (`pages[].file` starting with `<id>/`), fails that design: nothing of it is copied, and the reply names the page and its error. The other designs go on. If `check` exits 2 because the browser cannot be installed, ask whether to publish without the page check and thumbnails, and say so in the reply.

## 5. Write

For each design that passed:

1. Write its changelog line now, while the old pages are still there to compare ([reference.md](reference.md#changelog-lines)).
2. Replace its folder:
   `rm -rf "<publish root>/<publish.path>/<id>" && mkdir -p "<publish root>/<publish.path>" && cp -R "<work>/site/<id>" "<publish root>/<publish.path>/<id>"`
3. In `designs.json`: `lastVersion` = the version built, `builtWith` = `<version>`, `lastPublished` = today (`YYYY-MM-DD`).

Then regenerate the inventory and the index (in the view folder when publishing to another repo):

`node "${CLAUDE_PLUGIN_ROOT}/tools/dist/inventory.mjs" --repo "<repo>" --report "<work>/inventory-report.json"`
`node "${CLAUDE_PLUGIN_ROOT}/tools/dist/index.mjs" --repo "<repo>" --report "<work>/index-report.json"`

and add a `Designs published` entry with the lines to `CHANGELOG.md`.

## 6. Commit and push

Stage `designs.json`, `inventory.json`, `README.md`, `CHANGELOG.md`, `guidelines/components` and `<publish.path>`. One commit, such as `Publish Acme designs: Checkout updated, Onboarding added`, pushed straight to `publish.branch` (conventions). Nothing staged: no commit.

## 7. Reply

The commit link and the changelog lines, then: designs skipped as unchanged; designs that failed, with page and error; images left out because only the canvas owner can read them; unreadable canvases, and who can publish them (their owner); entries that changed.

**Scheduled runs**, with no one to answer: never register an unknown link, never change `entry`, never rebuild over a newer plugin's build, never publish without the page check. List those cases in the reply instead.
