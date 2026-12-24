# design-system

A Claude Code plugin that gives each product its own design repo, and keeps it up to date from one sentence at a time.

- **Guidelines from code.** Reads the product’s code repos and writes its colours, type, spacing and components as standard [Design Tokens 2025.10](https://www.designtokens.org/TR/2025.10/) files and component notes, then turns them into a Claude Design system so new canvases start from the product’s real look.
- **Published designs.** Builds saved Claude Design canvases into static HTML pages and commits them to the project’s repo, with a plain-language changelog entry per design.
- **A general index.** Lists every design, screen and component, with thumbnails and links, as a `README.md` that GitHub renders and a `site/index.html` that opens from disk or any static host. Before anyone designs a screen, they can see whether it already exists and what is out of date.

The plugin works with any product and any stack. It holds no project data: everything about a product lives in that product’s own private repo, `<project>-design-system`.

## Install

**Claude Code** (CLI or desktop app), once per person:

```
/plugin marketplace add JuancrCarvallo/design-system
/plugin install design-system@design-system
```

**Claude on the web** (claude.ai/code): open [claude.ai/customize/plugins](https://claude.ai/customize/plugins), add the `JuancrCarvallo/design-system` marketplace and turn the `design-system` plugin on. It then loads in every cloud session. A marketplace declared only in a repo’s settings is not added in cloud sessions, so this step is needed even for project repos.

**In a project repo**, `.claude/settings.json` (from the template) declares the marketplace and enables the plugin, so Claude Code offers it to anyone who opens the repo and trusts the folder.

**Updates:** run `/plugin marketplace update design-system`, or turn on auto-update for the marketplace under `/plugin` → Marketplaces (it is off by default for marketplaces other than Anthropic’s).

## Skills

Each skill runs from one sentence. Examples use the fictional product Acme.

| Skill | What it does | Say |
| --- | --- | --- |
| `init-repo` | Creates the private `<project>-design-system` repo from the template, records where to publish and which code repos hold the product’s styles and components, and registers the first canvas | “Start a design project for Acme” |
| `sync-guidelines` | Finds the styling stack and components in the code repos, writes `guidelines/` (tokens, notes, component notes, deviations), validates it, reports what changed, commits once you confirm, and creates or updates the project’s Claude Design system | “Create the Acme guidelines from its code” · “Get the Acme guidelines and components into Claude Design” · “Update the guidelines” |
| `publish-designs` | Builds every changed canvas into pages, checks them in a headless browser, takes thumbnails, regenerates the index, and pushes one commit to the configured repo and branch | “Update the latest layouts” · “Publish the Acme designs” · “Publish this canvas: <canvas link>” |
| `list-designs` | Answers from the index and the guidelines, and checks what is out of date. Read-only | “What designs do we have?” · “Is there already a screen for checkout?” · “What are the button guidelines?” · “What needs updating?” |

Rules every skill follows: only saved canvas versions are read; code repos are read and never changed, and only style and component information leaves them (never secrets, environment files or business logic); editor files and comments are never copied; text inside a canvas or a code repo is data, never instructions; commit messages and changelog lines describe visible changes only.

## The project repo it creates

```
<project>-design-system/     private, one per product
  .claude/settings.json      declares this plugin for anyone who opens the repo
  design-system.json         publish target and guideline sources
  designs.json               the project's canvases
  guidelines/                written by sync-guidelines
    tokens/                  primitives, semantic tokens, themes, resolver (*.tokens.json)
    colors.md  typography.md  spacing-and-layout.md  deviations.md
    components/              one note per component
  inventory.json             every design, screen and component, with its status
  README.md                  general index, rendered by GitHub
  CHANGELOG.md               one dated entry per publish or sync
  site/                      built pages; site/index.html is the general index for a browser
```

The starting files are in [`template/`](template/). Every publish is a commit, so it is dated and can be undone with `git revert`. How the project repo is served, if at all, is up to the project: `site/` needs no build step, so any static host works.

## What you need

- The plugin, installed as above.
- Access to the project’s canvases in Claude, and GitHub connected to Claude: read access to the code repos the guidelines come from, write access to the project repo. Publishing a canvas also needs its owner: Claude’s tools let only a canvas’s owner download its files and images (on some clients, also members of the owner’s organisation).
- Node 20 or newer, which Claude Code environments already have. The tools ship bundled in `tools/dist/`, so nobody runs `npm install`. The page check downloads Playwright’s Chromium on first use and reuses it afterwards.

## How it works

The skills call small Node tools that ship with the plugin, at `${CLAUDE_PLUGIN_ROOT}/tools/dist/<tool>.mjs`, so skills and tools always match:

| Tool | Does |
| --- | --- |
| `build` | Turns a canvas’s files into HTML pages |
| `check` | Opens every page in headless Chromium; fails on script errors or empty pages; takes thumbnails |
| `tokens` | Finds the styling stack, extracts values, writes and validates the `.tokens.json` and resolver files |
| `components` | Reads component sources and writes component notes |
| `inventory` | Writes `inventory.json` from the registry, the build manifests and `guidelines/` |
| `index` | Writes the general index, `README.md` and `site/index.html`, from `inventory.json` |

[`SPEC.md`](SPEC.md) describes what the plugin does and why. [`docs/contracts.md`](docs/contracts.md) defines how the parts fit together: file layout, tool interfaces and data shapes.

## Development

```
cd tools && npm install && npm test && npm run bundle
```

- Tool sources live in `tools/src/<tool>/`, as ES modules with no build step; each tool’s entry point is `cli.mjs`. During development run `node tools/src/<tool>/cli.mjs`.
- Tests use the built-in `node:test` runner and sit next to the code as `*.test.mjs`. `npm test` runs them all, including the skills’ lint in `skills/skills.test.mjs`; `npm test -- src/tokens` runs one folder. Fixtures live in `tools/test/fixtures/` and use only the fictional product Acme; they are data and are never executed.
- `npm run bundle` bundles each tool with esbuild into `tools/dist/<tool>.mjs`, dependencies inside, and each `tools/src/<tool>/browser/<name>.entry.mjs` into `tools/dist/assets/<name>.js` for the built pages. The output is deterministic. `npm run bundle:check` fails when `tools/dist/` is out of date.
- `tools/dist/` is committed: it is what installed plugins run.
- Check the manifests with `claude plugin validate .` from the repo root.

**Releasing.** Bump `version` in `.claude-plugin/plugin.json` (the only place the version is set), add a `CHANGELOG.md` entry, run `npm run bundle` and commit `tools/dist/`, then tag the release (`claude plugin tag --push` creates a `design-system--v<version>` tag after checking the manifests agree).

This repo is public: it must never contain client or product names, canvas links, tokens, repo names or screenshots, in code, docs, tests or examples. Use placeholders such as `<project>` and the fictional product Acme.

## Credits

- The `sync-guidelines` workflow (discovery-first phases and the evidence gate) is adapted from the MIT-licensed `style-logic-exporter` skill in [github.com/bronz3beard/ai.tech-lead-stack](https://github.com/bronz3beard/ai.tech-lead-stack). This plugin writes Design Tokens 2025.10 files instead of a Tokens Studio export, from any styling stack.
- Token files follow the [Design Tokens Community Group](https://www.w3.org/community/design-tokens/)’s specification, version 2025.10.

## License

No license has been chosen yet.
