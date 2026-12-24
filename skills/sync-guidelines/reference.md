# sync-guidelines: reference

`<plugin-root>` is the plugin's install folder, as the skill names it. Examples use the fictional product Acme. The workflow is adapted from the MIT-licensed `style-logic-exporter` skill (`bronz3beard/ai.tech-lead-stack`): discovery first, then patterns, then deviations, and an evidence gate before anything is written.

## What the tools do

| Phase | Done by | Notes |
| --- | --- | --- |
| Stack discovery | `tokens extract` | Styling engine (CSS custom properties, SCSS, CSS Modules, Tailwind v3 config or v4 `@theme`, CSS-in-JS theme objects) and framework (Angular, React, Vue), from manifests and configs. Everything is parsed, nothing is run. |
| Sources of truth, then component styles | `tokens extract` | Theme config, global CSS, design-system or UI folders first; a value from the primary config wins over an ad-hoc one. |
| Patterns | `tokens extract` | Palette, type, spacing, radius and shadow scales that the code actually reuses; units normalised. |
| Deviations | `tokens extract` | Inline styles and one-off values that bypass the scales, with file and line, in `deviations.md`. Reported, never turned into tokens. |
| Write | `tokens extract`, `components extract` | `tokens/*.tokens.json`, `product.resolver.json`, `colors.md`, `typography.md`, `spacing-and-layout.md`, `deviations.md`, `components/<name>.md`. |
| Evidence gate | `tokens validate`, this skill | Design Tokens 2025.10 rules, then the report below and the designer's yes. |

The files follow Design Tokens 2025.10 (designtokens.org/tr/2025.10): two layers (primitives and semantic aliases), every token typed, colours as colour objects, dimensions and durations as `{ "value", "unit" }`, provenance under the plugin's `$extensions` key, `$deprecated` for one sync before removal.

## Cloning

- Private repos need Claude's GitHub access, or the user's `gh` sign-in, with read access. On an authentication error, say which repo and stop that source.
- `sparse-checkout set --no-cone` with the patterns `/*` and `!/*/` keeps the files at the repo's root and nothing else from it; each `/<path>/` adds one configured folder. Cone mode would also bring the files beside every parent folder (with `src/app/shared`, also `src/app/app.component.ts` and `src/main.ts`), and the tools would read them. Folder names pass the folder rule, so they hold no pattern characters.
- If a configured folder does not exist in the repo, `git -C "<work>/src/<n>" ls-tree -d --name-only HEAD -- "<path>"` prints nothing: report it and ask for the right folder before running the tools.
- An authentication or network error on any source stops the whole sync. The tools compare with the guidelines already written, so a source left out would look as if its code had been deleted: its tokens would be marked `$deprecated` and its components deprecated, and removed on the next sync.
- Several sources: run each tool once with every `--source` and a matching `--label` in the same order. When two repos define the same token differently, the report's provenance says which won; mention it.
- Never open `.env` files, key files, images, fonts or other binaries from a clone, even to look.

## Evidence report

Show it before anything is written, in this shape (Acme example):

```text
Acme guidelines from acme-org/acme-web @ 1a2b3c4 (src/styles, src/app/shared)

Stack        SCSS, CSS custom properties · Angular
Tokens       48: color 22, dimension 14, fontFamily 2, fontWeight 4, shadow 3, typography 3
Themes       light (default), dark
Components   14: Button, Card, Checkbox, Dialog, …
Deviations   9 inline or one-off values (first 5):
             src/app/shared/card/card.component.scss:41  padding: 18px (no space step)
             …
Changes      tokens: 2 added, 3 changed (color.feedback.error, …), 0 removed
             components: 1 added (Tag), 2 changed (Button: loading state), 0 removed
Validation   passed

Commit these to acme-org/acme-design-system and update the Acme design system in Claude Design?
```

- Token counts come from the `tokens extract` report (`counts`, `themes`, `deviations`, `changes`), components from the `components extract` report (`count`, `components`, `changes`), validation from `tokens validate`.
- List the first few deviations from `<work>/guidelines/deviations.md` with file and line.
- For changed tokens, say the old and new value when it helps ("error red: #dc2626 → #b91c1c").
- A token the code no longer uses is marked `$deprecated` for one sync and removed on the next: say which.
- A component no longer found in the code is handled by `components extract` itself: its note stays one sync with `status: deprecated` and a `<!-- removed-from-code -->` line, and the tool deletes it on the next sync (the report's `deleted`). Never delete notes by hand; say which components are going away.
- If `<work>/guidelines/README.md` is missing after the tools ran, copy it back from `<repo>/guidelines/README.md`.

## Changelog and commit

CHANGELOG entry (format in the conventions), Acme example:

```markdown
## 2027-01-12 · Guidelines synced

- Colours: the error red is darker; 1 colour added (success background).
- Components: Tag added; Button gained a loading state.
- Read from acme-org/acme-web at 1a2b3c4.
```

Commit message: `Update Acme guidelines: darker error red, Tag added`. When only `lastSync` moved: `Record Acme guidelines as up to date with the code`.

## Second sync with no code changes

When every source is still at its `lastSync` commit, the skill does not run the tools: it says the guidelines are up to date, and nothing is committed. This also keeps the grace period for removals: a token or component marked deprecated is removed only by a sync that reads newer code.

When some source moved but nothing it holds changed the guidelines, the tools' output is deterministic, so the reports show no changes and `guidelines/` has no diff, apart from completing earlier deprecations. Only `lastSync` (and the inventory's copy of it) changes; commit that alone, so `list-designs` stops reporting "code changed since last sync".
