---
title: "Web Spec Publishing Notes"
description: "Internal notes for keeping canonical root specs and public web spec pages in sync."
---

# Web Spec Publishing Notes

Root `spec-*.md` files are canonical for every spec that has both a root copy
and a web docs copy. Web copies keep their Fumadocs frontmatter, then surface
the root spec's `Status:` and `Date:` in a leading callout:

```md
---
title: "Protocol"
description: "..."
---

<Callout type="info" title="Spec status">
  Status: **Draft**

  Date: 2026-04-06
</Callout>

## 1. Introduction
```

Use `type="warn"` when the status is superseded or otherwise cautionary. Do not
edit the web copy's body independently from the root spec; run `pnpm spec:check`
before committing spec-doc changes.

The only web-only spec pages currently allowed are:

- `spec-ext-lexical-search.md`
- `spec-ext-aggregation.md`
- `spec-semantic-retrieval-extension.md`

These are optional extension profiles, not canonical-root specs. They are authored
here rather than at the repo root because Core does not depend on them and a server
that omits them is still Core-conformant; the root `spec-*.md` set is reserved for
the specs Core conformance is defined against.

Explain any additional web-only spec in the pull request. Update this list and the
allowlist in `scripts/spec-check.ts` together; `pnpm spec:check` enforces which
site-only extensions are permitted.
