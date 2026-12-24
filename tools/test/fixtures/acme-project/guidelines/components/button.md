---
name: Button
status: stable
source: acme/acme-web/src/components/button
framework: react
tokens: ["{color.action.primary}", "{radius.md}", "{space.3}"]
variants: [primary, secondary, ghost]
states: [default, hover, focus, disabled, loading]
props:
  - { name: variant, type: "primary | secondary | ghost", default: primary }
  - { name: disabled, type: boolean, default: false }
---

# Button

## Purpose

Starts the main action of a view, such as paying or saving.

## When to use, and when not to

Use one primary button per view. Use a link for navigation.

## Anatomy

Label, optional leading icon, container.

## Accessibility

The label says what happens. Focus is always visible.

## Used in

<!-- used-in -->
