# __PROJECT__ guidelines

__PROJECT__’s colours, type, spacing and components, taken from its code by the design-system plugin.

**This folder is generated. Do not edit it by hand.** A change starts in the product’s code and reaches this folder on the next sync (“update the guidelines”). Until the first sync it holds only this file: ask Claude “create the __PROJECT__ guidelines from its code”.

## What it holds

| Path | What it holds |
| --- | --- |
| `tokens/primitives.tokens.json` | Raw values: the palette, the type, spacing, radius and shadow scales, font families |
| `tokens/semantic.tokens.json` | The product’s choices, as aliases to primitives, each saying where it is used |
| `tokens/themes/` | One file per theme (light and dark, brands, density), only if the product has themes |
| `tokens/product.resolver.json` | How the token files combine, and the themes if any |
| `colors.md`, `typography.md`, `spacing-and-layout.md` | Every token with its value, its description and its alias chain |
| `deviations.md` | Inline styles and one-off values in the code that bypass the scales, with file and line. They are reported, never turned into tokens |
| `components/` | One note per component: front matter that tools read (name, status, source, tokens, variants, states, props) and sections people read (purpose, when to use it, anatomy, accessibility, the screens that use it) |

## The format

The token files follow [Design Tokens 2025.10](https://www.designtokens.org/TR/2025.10/), the first stable version of the W3C Design Tokens Community Group’s specification, with its Format, Color and Resolver modules. Any tool that reads the standard opens them without conversion. Where each value came from (repo, file and line) is kept in each token’s `$extensions`, under the `design-system-plugin` key.

## Using them

- **Here:** browse the folder on GitHub, or open it as an Obsidian vault.
- **In Claude Design:** the project’s design system is built from this folder, so new canvases start from the same tokens and components.
- **By asking Claude:** “what are the button guidelines?” or “which colour is for errors?”.
