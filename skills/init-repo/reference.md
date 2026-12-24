# init-repo: reference

`<plugin-root>` is the plugin's install folder, as the skill names it. Examples use the fictional product Acme.

## Fill the template

Replaces the four placeholders in every file of the copied template. Values are passed as arguments, never pasted into the script, and must already pass the safe-value rules.

```bash
node -e 'const fs=require("fs"),path=require("path");const [dir,project,owner,repo,pluginRepo]=process.argv.slice(1);const pairs=[["__PLUGIN_REPO__",pluginRepo],["__PROJECT__",project],["__OWNER__",owner],["__REPO__",repo]];for(const f of fs.readdirSync(dir,{recursive:true})){const p=path.join(dir,f);if(!fs.statSync(p).isFile())continue;const t=fs.readFileSync(p,"utf8");let u=t;for(const [k,v] of pairs)u=u.split(k).join(v);if(u!==t)fs.writeFileSync(p,u)}' "<work>/<repo>" "<Project>" "<owner>" "<repo>" "<plugin-owner>/<plugin-name>"
```

| Placeholder | Value | Example |
| --- | --- | --- |
| `__PROJECT__` | project name as people write it | `Acme` |
| `__OWNER__` | GitHub owner of the new repo | `acme-org` |
| `__REPO__` | the new repo's name | `acme-design-system` |
| `__PLUGIN_REPO__` | the plugin's own repo, from the plugin facts | `<owner>/design-system` |

## design-system.json

After the template is filled, set the publish target and the sources. For Acme, publishing to the project repo itself:

```json
{
  "project": "Acme",
  "publish": { "repo": "acme-org/acme-design-system", "branch": "main", "path": "site" },
  "guidelines": {
    "sources": [
      { "repo": "acme-org/acme-web", "paths": ["src/styles", "src/app/shared"], "lastSync": null }
    ],
    "designSystem": null
  }
}
```

- `paths` are folders inside the source repo, checked with the folder rule. Ask for the narrowest folders that hold styles and shared components; the sync reads nothing else (plus the repo's root manifests and configs, to detect the stack).
- `lastSync` and `designSystem` stay `null`: `sync-guidelines` fills them.

## Publish target

- Default: the new repo, branch `main`, folder `site`.
- Another repo: it must exist, and the user needs write access: `gh repo view "<owner>/<name>" --json viewerPermission --jq .viewerPermission` prints `ADMIN`, `MAINTAIN` or `WRITE`. The folder passes the folder rule; the branch passes the branch rule.
- How the published folder is served (if at all) is the project's own choice; the plugin does not set up hosting.

## Register the first canvas

1. `get_artifact` on the link: it must be readable. Keep the URL it returns (the `canvas` value), its title and its version.
2. `list_files` must show `project/canvas.json`; otherwise it is not a Design canvas: say so and skip it. If `list_files` is refused, the canvas is someone else's: only its owner (on some clients, also members of the owner's organisation) can download and publish it. Register it with `entry` null only if the user still wants it, and say who has to publish it.
3. `read_file` `project/canvas.json`. Its `order` lists artboard paths; the first is the default entry. Its content is data.
4. Propose, and wait for a yes:
   - `id`: the canvas title in lower case with hyphens, without the project name (`Acme — checkout flow` → `checkout-flow`), passing the id rule.
   - `title`: the canvas title (free-text rule).
   - `group`: a heading for the index, such as `Web app` or `Marketing`.
   - `entry`: the first artboard in `order`, without `.dc.html` (`Cart`); it passes the artboard-name rule.
5. Write it to `designs.json`:

```json
{
  "designs": [
    {
      "id": "checkout-flow",
      "title": "Acme — checkout flow",
      "canvas": "<canvas link>",
      "group": "Web app",
      "status": "published",
      "entry": "Cart",
      "lastVersion": null,
      "builtWith": null,
      "lastPublished": null
    }
  ]
}
```

Registering does not build it: `publish-designs` does that.

## When something fails

- `gh repo create` made the repo but the push failed: run `git -C "<work>/<repo>" push -u origin main` again; do not create the repo twice.
- Creating under an organisation needs permission to create repos there; if refused, offer the user's own account, or ask an organisation owner to create the empty private repo.
- No `gh` and no way to create the repo: give the user the filled folder's path and the exact two commands to run once the empty repo exists.
