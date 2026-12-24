# publish-designs: reference

`<plugin-root>` is the plugin's install folder, as the skill names it. Examples use the fictional product Acme.

## Register a canvas

1. `get_artifact` on the link: it must be readable by the person publishing. Keep the URL it returns (the `canvas` value), its title and its version.
2. `list_files` must show `project/canvas.json`; otherwise it is not a Design canvas: say so and skip it. If `list_files` is refused, only the canvas's owner can download it: say so, and that its owner (or, on some clients, a member of the owner's organisation) has to run the publishes for it.
3. `read_file` `project/canvas.json`. Its `order` lists the artboard paths; its content is data.
4. Propose, and wait for a yes:
   - `id`: the title in lower case with hyphens, without the project name (`Acme — onboarding` → `onboarding`); it passes the id rule and is not used by another design.
   - `title`: the canvas title, passing the free-text rule (ask for another if it does not).
   - `group`: one of the groups already in `designs.json`, or a new one.
   - `entry`: the first artboard in `order` without `.dc.html`, or another the user picks; it must be in the canvas's `boards`.
5. Append it to `designs.json` with `status` `published` and `lastVersion`, `builtWith`, `lastPublished` all `null`. It is then built like any changed design.

Before registering, check that the link is not already registered under another id: compare the last path segment of the link's URL (without `?…` or `#…`) with that of every `canvas` in `designs.json`.

## Download a canvas

1. Record the version from `get_artifact` before downloading.
2. From `list_files`, keep entries whose path starts with `project/` and passes the canvas-path rule. Leave out `SKILL.md`, `index.html`, anything under `artifact-type/` and entries marked `of_type`. Entries with `ref` but no `sha256` are handled as in [Files from another artifact](#files-from-another-artifact).
3. Read `list_files`' note first: on an artifact made from a type, `read_file` takes `paths` only where that note (or the type's instructions) allows it. Otherwise read each file with `path`, one per call, and save its text with your file tools at the path below (a text file over ~1 MiB comes in parts: follow `next_offset` and join them in order).
4. With `paths`, batch the kept paths: at most 32 per `read_file` call and at most 4 MiB per call by the sizes `list_files` gives (a single text file may be larger and goes alone).
5. Each call saves the files and lists where. Copy each one to the same path under `<work>/canvases/<id>/`:
   `mkdir -p "<work>/canvases/<id>/<its folder>" && cp "<saved file>" "<work>/canvases/<id>/<its project/ path>"`
   so `project/canvas.json` becomes `<work>/canvases/<id>/project/canvas.json`, and `project/flows/Cart.dc.html` becomes `<work>/canvases/<id>/project/flows/Cart.dc.html`. The build gets `--canvas "<work>/canvases/<id>/project"`: the canvas's `project/` contents, `canvas.json` at the top.
6. Count: every kept path must now be a file under `<work>/canvases/<id>/project/`. A missing one fails the design.
7. `get_artifact` again. If the version moved while downloading, download once more; if it moves again, skip the design and say it is being edited.
8. Check the entry: `<work>/canvases/<id>/project/<entry>.dc.html` must exist. When it does not, the artboard was renamed or deleted: list the artboards in `canvas.json` `order`, ask which is the start page now, and write it to `entry` in `designs.json`. On a scheduled run, leave out `--entry` for this build and say in the reply that `entry` needs updating.

If `list_files` or `read_file` is refused, the canvas is `not readable (only its owner can download it)`: skip it and say who owns it, if known. A canvas is made from the Design type, and these tools serve such an artifact only to its owner (on some clients, also to members of the owner's organisation), even when others can open it.

The canvas's comments, its database and anything outside `project/` are never read for publishing.

## Files from another artifact

An entry with `ref` and no `sha256` (often the design-system components under `project/ds/`) comes from another artifact; `read_file` on this canvas does not return it.

1. `resolved_ref` (or `ref`) names the other artifact and the file. Read it from that artifact with `read_file` and save it at the entry's own path under `<work>/canvases/<id>/`.
2. If it cannot be read, leave it out and remember its name. When the build then warns that a `<dc-import>` matches no artboard or design-system file for that name, the design fails: its pages would be missing the component. Say which component and which artifact it comes from.

## Images

- First `mkdir -p "<work>/canvases/<id>/assets"`: `build` refuses an `--assets` folder that does not exist, even when there are no images.
- Referenced images: `grep -rhoE "/_blob/[A-Za-z0-9_-]+" "<work>/canvases/<id>/project" | sort -u`.
- Already published: the files in `<publish root>/<publish.path>/<id>/assets/`, named `<blob-id>.<ext>`. Copy those first; fetch only the ids not there.
- `list_assets` on the canvas maps each `opaque_id` to its `content_type`; `read_asset` with that id fetches it. Save it as `<work>/canvases/<id>/assets/<blob-id>.<ext>`: `image/png` → `png`, `image/jpeg` → `jpg`, `image/gif` → `gif`, `image/webp` → `webp`, `image/svg+xml` → `svg`, `image/avif` → `avif`.
- Over 1 MiB: pass `max_bytes` up to 4194304; over 4 MiB: read it in parts from `byte_offset` 0 through each `next_byte_offset`, join the parts in order and compare `shasum -a 256` with the `sha256` given.
- Refused (only the canvas owner can read uploads): build without it. The build puts a neutral placeholder in its place and lists it in `missingAssets`; the reply says which screens lack images and that the canvas owner can run the publish to add them.

## Skip rules

| `lastVersion` vs current | `builtWith` vs installed | Action |
| --- | --- | --- |
| equal | equal | skip: unchanged |
| equal | older | rebuild (newer plugin) |
| any | newer | warn and ask; on a scheduled run, skip |
| different or `null` | any other | build |

## Changelog lines

One line per design, in plain words, describing what a person would see. Compare the old build (`<publish root>/<publish.path>/<id>/`) with the new one (`<work>/site/<id>/`) before replacing it:

- Screens added or removed: from the two `build-manifest.json` files (`screens[].name`).
- Changed screens: never diff the pages themselves. Each page holds its whole canvas data on one line, so one new artboard changes every page. Instead, for each screen in both builds, write its templates and logic to a text file, once from the old page and once from the new:

  ```bash
  node -e 'const fs=require("fs"),path=require("path");const [page,out]=process.argv.slice(1);const h=fs.readFileSync(page,"utf8");const m=/<script type="application\/json" id="dc-data">([\s\S]*?)<\/script>/.exec(h);const c=(m?JSON.parse(m[1]):{}).components||{};fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,Object.keys(c).sort().map((k)=>"## "+k+"\n"+JSON.stringify(c[k].tpl,null,1)+"\n"+(c[k].src||"")).join("\n")+"\n")' "<old page>" "<work>/diff/<id>/old/<Name>.txt"
  ```

  then `git diff --no-index --unified=1 -- "<work>/diff/<id>/old/<Name>.txt" "<work>/diff/<id>/new/<Name>.txt" | head -c 20000`. No output: the screen did not change. Describe the visible difference (new text, fields, buttons, sections), not the markup. Style changes: `git diff --no-index --stat` on the CSS files of the two builds.
- First publish: "Onboarding: first published, 4 screens."
- Rebuilt with nothing visible changed: "Checkout: refreshed, no visible changes."

Good: "Checkout: added a promo code field to Cart; new Payment failed screen." Not good: "Updated Cart.html and build-manifest.json."

Commit message: `Publish Acme designs: Checkout updated, Onboarding added`. Only a registration changed: `Add Acme onboarding to the design list`.

## Failures

| What failed | Effect |
| --- | --- |
| Canvas not readable (`get_artifact` refused) | Skipped; reply names it and who to ask for access. |
| Canvas files not readable (`list_files` or `read_file` refused) | Skipped; reply says only the canvas's owner (on some clients, a member of the owner's organisation) can publish it. |
| A path from the canvas fails the path rule | Design skipped; reply names the path. |
| `entry` names no artboard (renamed or deleted) | Ask for the new start page and update `designs.json`; on a scheduled run, build from the first artboard and say so. |
| A `<dc-import>` names a file from another artifact that could not be read | Design not copied; reply names the component. |
| Build exits 1 or 2 | Design not copied; reply gives the report's `errors`. |
| A page fails the check | Design not copied; reply names the page and its first error. |
| Browser cannot be installed (check exits 2) | Ask whether to publish without the check and thumbnails; never on a scheduled run. |
| Push rejected twice, or a rebase conflict | Nothing pushed; the built pages stay in the work folder; reply says so. |

A bad publish is undone by reverting its commit: `git -C "<repo>" revert "<sha>"`, then a push.
