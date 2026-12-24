# __PROJECT__ designs

The designs, guidelines and components of __PROJECT__, kept up to date by the design-system plugin for Claude.

**No designs have been published yet.** After the first publish, this page becomes the general index: every design and its screens, with a thumbnail, a link to the artboard in Claude Design and a link to the built page.

## Get started

1. **Install the plugin once.** Open this repo in Claude Code and trust the folder: Claude Code offers the `design-system` plugin from the `__PLUGIN_REPO__` marketplace. On Claude on the web, add that marketplace and turn the plugin on at claude.ai/customize/plugins.
2. **Ask Claude, in one sentence:**
   - “Create the __PROJECT__ guidelines from its code”: reads the code repos listed in `design-system.json` and writes `guidelines/`.
   - “Publish the __PROJECT__ designs”, or paste a canvas link and say “publish this canvas”: builds the saved canvases into `site/` and rewrites this page.
   - “What designs do we have?” or “Is there already a screen for checkout?”: lists what exists before you draw something new.

## What is in this repo

| Path | What it holds |
| --- | --- |
| `design-system.json` | Where designs are published, and which code repos the guidelines come from |
| `designs.json` | This project’s canvases |
| `guidelines/` | Design tokens and component notes, generated from the product’s code |
| `site/` | Built pages, one folder per design; `site/index.html` is the general index for a browser |
| `inventory.json` | Every design, screen and component, rewritten on each publish and sync |
| `CHANGELOG.md` | One dated entry per publish or sync |

The plugin writes these files: to change them, change the product’s code or the canvas, then sync or publish again. Every publish is one commit, so any of them can be undone with `git revert`.
