---
name: TextField
status: stable
source: acme/acme-web/src/components/text-field
framework: react
tokens: ["{color.text.default}", "{radius.md}", "{space.2}"]
variants: [default]
states: [default, focus, error, disabled]
props:
  - { name: label, type: string, default: null }
  - { name: error, type: string, default: null }
---

# TextField

## Purpose

Lets people type a short value.

## When to use, and when not to

Use for one line of text. Use a text area for longer text.

## Anatomy

Label, input, help or error text.

## Accessibility

The label is tied to the input; errors are announced.

## Used in

<!-- used-in -->
- Stale line from an earlier run: [Old screen](../../site/old/Old.html)
