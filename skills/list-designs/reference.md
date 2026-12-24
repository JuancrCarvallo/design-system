# list-designs: reference

`<plugin-root>` is the plugin's install folder, as the skill names it. Examples use the fictional product Acme. Everything here is read-only.

## Statuses

`inventory.json` stores no live status: this skill works them out when asked.

| Element | Status | How it is found | Fix |
| --- | --- | --- | --- |
| Design | `changed since last publish` | canvas version (`get_artifact`) differs from `lastVersion`, or `lastVersion` is null | `publish-designs` ("publish the checkout design"), run by the canvas's owner |
| Design | `built with an older plugin` | `builtWith` older than the installed plugin version | `publish-designs` |
| Design | `draft` | `status` is `draft` | set `status` to `published` in `designs.json` when it is ready, then `publish-designs` |
| Design | `canvas not readable` | `get_artifact` refused or not found | ask the canvas owner for access, or fix the link in `designs.json` |
| Screen | `changed since last publish` | its design has changed | `publish-designs` |
| Component | `code changed since last sync` | its source repo's latest commit differs from `lastSync` | `sync-guidelines` ("update the guidelines") |
| Component | `never synced` | its source's `lastSync` is null | `sync-guidelines` |
| Unregistered canvas | `not registered` | a Design canvas titled with the project name whose URL matches no `canvas` in `designs.json` (compare the URLs' last path segments, never the `slug` field) | `publish-designs` with its link ("publish this canvas <link>"), or tell its owner it duplicates a registered one |

A canvas version only says the saved canvas changed, not which artboards: report the design's screens as changed together.

Only a canvas's owner (on some clients, also members of the owner's organisation) can download its files, so only they can publish it. When a canvas is not the person's own, say so with its fix.

Versions compare as numbers, part by part (`1.10.0` is newer than `1.9.2`).

## Matching

For "is there already a screen for X?":

1. Normalise X and every candidate: lower case, hyphens and underscores as spaces, singular and plural both (`checkout`, `checkouts`).
2. Candidates, in order: screen `name`, `title` and `page`; design `title` and `group`; component `name`; the Purpose section of each component note.
3. Accept obvious synonyms (sign in / log in / login, cart / basket, settings / preferences, sign up / register), and say when a match came from a synonym.
4. Rank exact names first, then partial matches, then note matches. Show at most ten, with the design each belongs to.

Answer shape (Acme example):

```markdown
Yes: 2 screens match "checkout".

- **Cart** in Acme — checkout flow (Web app): [artboard](<canvas link>#artboard-Cart) · `site/checkout/Cart.html`
- **Payment** in Acme — checkout flow (Web app): [artboard](<canvas link>#artboard-Payment) · `site/checkout/Payment.html`

Update these in Claude Design rather than drawing a new checkout screen.
```

## Guideline questions

Answer only from the project repo's `guidelines/`; never from memory or another project.

**A component** ("what are the button guidelines?"):

1. The note is `guidelines/components/<kebab-name>.md` (`Button` → `button.md`); otherwise search the notes' front matter `name` with `grep -ril`.
2. Give: status, source, framework, variants, states, props (name, type, default), and each token in `tokens` with its resolved value ("`{color.action.primary}` → `{color.blue.600}` → #2563eb"). Then the body's Purpose, When to use and when not to, Anatomy and Accessibility, briefly, and Used in (screens with artboard links, from the note or the inventory's `usedIn`).
3. Link the note, and the Claude Design system (`guidelines.designSystem`) when set.

**A token by role** ("which colour is for errors?"):

1. Search `guidelines/tokens/semantic.tokens.json` (and `themes/`) by token name and `$description` for the role's words: errors → error, danger, negative, destructive, critical, invalid; success → success, positive, valid; warnings → warning, caution; links → link, action.
2. Resolve each alias through the files the resolver combines (`product.resolver.json`): the token, its chain, its final value (the colour's `hex`), per theme when there are themes.
3. Give the description (where it is used), any pairing it names (text on a background), and link `guidelines/colors.md`.

Example:

```markdown
Errors use `color.feedback.error` → `color.red.600` → #dc2626 (dark theme: `color.red.400` → #f87171).
Used for: error text, invalid field borders and error icons. Backgrounds use `color.surface.danger`.
Source: guidelines/colors.md
```

**Type and spacing** ("what's the body text size?", "what spacing do cards use?"): the same, from `typography.md`, `spacing-and-layout.md` and the token files.

If the answer depends on a value listed in `guidelines/deviations.md`, say the code bypasses the scale there, with file and line.

## When data is missing

- No `inventory.json` and the tool fails: answer from `designs.json` and `guidelines/` directly, and say screens are not listed.
- A design without a build: listed with no screens and the status `changed since last publish` (never published).
- No artifact tools in this session: skip the canvas checks and say that canvas statuses are unknown.
