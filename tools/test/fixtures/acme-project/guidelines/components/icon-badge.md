---
name: IconBadge
status: beta
source: acme/acme-web/src/components/icon-badge
framework: react
tokens: ["{color.feedback.error}", "{radius.md}"]
variants: [dot, count]
states: [default]
props:
  - { name: count, type: number, default: 0 }
---

# IconBadge

## Purpose

Marks an icon with a count or a dot.

## When to use, and when not to

Use for unread counts. Do not use for status.

## Anatomy

Icon, badge.

## Accessibility

The count is part of the icon's accessible name.

## Used in

<!-- used-in -->
