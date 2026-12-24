# Changelog

Releases of the `design-system` plugin, newest first. Each release bumps `version` in `.claude-plugin/plugin.json` and is tagged in git.

## Unreleased / 0.1.0

First version of the plugin.

### Added

- The plugin and its own marketplace (`design-system@design-system`), installable in Claude Code and from claude.ai/customize/plugins for Claude on the web.
- Four skills: `init-repo` (“start a design project for X”), `sync-guidelines` (“create the X guidelines from its code”), `publish-designs` (“update the latest layouts”) and `list-designs` (“what designs do we have?”).
- Guidelines in the Design Tokens 2025.10 format (primitive and semantic tokens, themes through a resolver file), colour, type and spacing notes, a deviations report and one note per component, generated from the product’s code.
- Tools bundled in `tools/dist/`: `build` (canvas to HTML pages), `check` (page check and thumbnails in headless Chromium), `tokens`, `components`, `inventory` and `index` (the general index as `README.md` and `site/index.html`).
- A template for project repos (`<project>-design-system`) that declares the plugin for anyone who opens them.
