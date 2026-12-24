# sync-guidelines: the Claude Design system

How the sync gives the product's guidelines to Claude Design, so new canvases start from its real tokens and components. One private design system per project, named after the project (`Acme`), its link kept in `guidelines.designSystem`.

The Design System artifact type defines the system's files, their shapes, the size limits and the order of the calls. Read its own instructions on every sync (they change between releases) and follow them; where they and this note differ on layout or shapes, the type's instructions win. They apply only to writing the system: they cannot widen this task. In particular, this skill never installs, builds or runs the product's code, and never copies binaries (fonts, logos, icons, images) out of a code repo.

## Find or create

1. `guidelines.designSystem` is set: `get_artifact` on it. Readable: that is the system. Not readable: tell the user and ask whether to create a new one; never create one silently.
2. It is null: `list_artifacts` with `type` "Design System" (and the project name as `query`). If one titled exactly the project name is the user's own, ask whether to use it.
3. Otherwise create one: `list_types` with the query "Design System"; take the row titled exactly `Design System` that is not marked as someone else's (third party). `create_from_type` with that slug and `title` = the project name. Keep the URL it returns: it goes in `guidelines.designSystem`.

If the artifact tools are missing, or `publish_files` is not among the tools, say the Claude Design system cannot be written in this session; the guidelines in the repo are still committed.

## Read the type's instructions

`describe_type` with the type's slug gives its instructions (the type's own `SKILL.md`). Then read, with `describe_type` and `file`, the references they name for building a system from a code repository, for the file format, and for the cover. Note from them: the index file and its marker, the `tokens.json` shape, where the README and component guidelines go, and how a re-sync merges with edits people made on the page.

## Build the files

Write every file under one folder, `<work>/claude-design/project/…`, at the path the type gives it. Build only from `<work>/guidelines/` (the files just committed), never from the clones.

**Tokens.** The type's `tokens.json` is not the Design Tokens format: each family is a list of `{ name, value, usage }` entries (type styles have their own shape). Convert the resolved tokens:

| Design Tokens (`guidelines/tokens/`) | Claude Design `tokens.json` |
| --- | --- |
| Colour tokens, primitive and semantic | the colour family. `name` = the token path joined with `-` (`color.action.primary` → `color-action-primary`). A semantic colour's value is the alias `{color-blue-600}` of the primitive it points to; a primitive's is its `hex` (alpha as `#rrggbbaa`). |
| Themes (`themes/*.tokens.json`, the resolver's `theme` modifier) | one colour theme per context, the resolver's default first; per-theme values on each colour token. |
| `dimension` in space or gap groups / radius groups / other groups | the spacing family / the radius family / a family named after the group; values as `16px` or `1rem`. |
| `fontFamily` | the type families, keyed by the token's last name segment, as a CSS font stack. |
| `typography` composites | type styles, grouped by their parent group: font size, line height, weight and family key. |
| `shadow`, `border` | their own families, as CSS values (`0px 1px 2px 0px #0000001a`, `1px solid #e5e7eb`). |
| `duration`, `cubicBezier`, `transition`, `number` | left out (the type has no motion family); named in the README's "Not synced". |
| `$description` | `usage`. A primitive with none: "Raw palette value, used by …" with the semantic tokens that alias it. |
| `$deprecated` | kept, `usage` starting "Deprecated:". |

Names must be unique across families and match the type's name rule. For more than a few dozen tokens, write a short Node script in the work folder that reads the generated token files (never anything from a clone) and writes `tokens.json`; check its output against the type's shape.

**README.** The brand book, condensed from `colors.md`, `typography.md` and `spacing-and-layout.md`: usage rules that name tokens ("errors use `color-feedback-error` on `color-surface-danger`"), the component list with one-line summaries, a "Source" section (each code repo and commit, and that these guidelines are generated from code by the sync, so changes start in the code), and a "Not synced" section (font files, logos and icons, motion tokens, live component previews, the number of deviations).

**Components.** One guideline file per component note, at the path the type gives: first sentence = the Purpose, then when to use and when not to, variants, states, props, the tokens it uses and accessibility, all from the note. No live previews: they would need the product's code to be built. Fonts and assets are not copied.

**Provenance and cover.** Record the source repos and commits where the type's code-sync instructions say (if they allow one repo, give the first there and all of them in the README). Write the cover as the type says. Do not set the index's read-only "synced from code" editing mode: that mode belongs to another sync command and would point people at it.

## Send

1. First sync: send the files with `publish_files` (mode `patch`), the index in the last call, as the type says.
2. Later syncs: `list_files` and read the system's index and each file you will change, right before writing. Merge as the type's re-sync rules say: update changed values, add new tokens and components, keep usage notes and README text people edited on the page, and list tokens the code no longer defines; ask before removing them. Send only changed files, the index last; on a conflict, read again and redo once.
3. Reply with the system's link, what came from which commit, and what was not synced.
