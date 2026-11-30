#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SITE_DOCS = join(REPO_ROOT, "apps/site/content/docs");

// The site's spec-*.md pages are GENERATED from the root spec-*.md (single
// source) and are gitignored, so they may be absent on a fresh checkout. Run
// the sync first so the comparison below runs against freshly-built output —
// which also asserts the generator itself stays a faithful, drift-free
// transform of the root specs.
function syncSpecs(): void {
  execFileSync("node", [join(REPO_ROOT, "apps/site/scripts/sync-spec-docs.mjs")], {
    stdio: "inherit",
  });
}

// Optional extension profiles authored as site docs with no root counterpart.
// Keep this allowlist aligned with apps/site/content/docs/README.md.
const SITE_ONLY_EXTENSIONS = new Set([
  "spec-ext-aggregation.md",
  "spec-ext-lexical-search.md",
  "spec-semantic-retrieval-extension.md",
]);

const REFERENCE_ONLY_ROOT_SPECS = new Set(["spec-reference-implementation-examples.md"]);

const SPEC_FILENAME_PATTERN = /^spec-.*\.md$/;
const SITE_SPEC_FILENAME_PATTERN = /^spec-.*\.mdx?$/;

function specFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => SPEC_FILENAME_PATTERN.test(name))
    .sort();
}

// The site copy of a canonical spec is generated as .mdx (see
// sync-spec-docs.mjs — .md would have its <Callout> silently dropped by
// CommonMark), so the counterpart of root file `${base}.md` is
// `${base}.mdx`, not the same filename. Site-only extensions
// (SITE_ONLY_EXTENSIONS) have no root counterpart and are matched by exact
// filename instead, unaffected by this.
function siteFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => SITE_SPEC_FILENAME_PATTERN.test(name))
    .sort();
}

function siteCounterpartName(rootFile: string): string {
  return `${rootFile.slice(0, -".md".length)}.mdx`;
}

const CRLF_PATTERN = /\r\n/g;

function stripFrontmatter(text: string): string {
  const normalized = text.replace(CRLF_PATTERN, "\n");
  if (!normalized.startsWith("---\n")) {
    return normalized;
  }
  const end = normalized.indexOf("\n---", 4);
  if (end === -1) {
    return normalized;
  }
  return normalized.slice(end + "\n---".length);
}

const HEADING_PATTERN = /^#\s+/;
const STATUS_LINE_PATTERN = /^Status:\s*/;
const DATE_LINE_PATTERN = /^Date:\s*/;
const HORIZONTAL_RULE_PATTERN = /^---\s*$/;

function stripTitleAndRootStatus(text: string): string {
  const lines = text.replace(CRLF_PATTERN, "\n").split("\n");
  if (HEADING_PATTERN.test(lines[0] ?? "")) {
    lines.shift();
  }
  stripLeadingBlank(lines);
  if (STATUS_LINE_PATTERN.test(lines[0] ?? "")) {
    lines.shift();
  }
  if (DATE_LINE_PATTERN.test(lines[0] ?? "")) {
    lines.shift();
  }
  stripLeadingBlank(lines);
  if (HORIZONTAL_RULE_PATTERN.test(lines[0] ?? "")) {
    lines.shift();
  }
  stripLeadingBlank(lines);
  return lines.join("\n");
}

const CALLOUT_OPEN_PATTERN = /^<Callout\b/;
const CALLOUT_CLOSE_PATTERN = /^<\/Callout>\s*$/;

function stripLeadingSiteCallout(text: string): string {
  const withoutFrontmatter = stripFrontmatter(text);
  const lines = withoutFrontmatter.split("\n");
  stripLeadingBlank(lines);
  if (!CALLOUT_OPEN_PATTERN.test(lines[0] ?? "")) {
    return lines.join("\n");
  }
  while (lines.length > 0) {
    const line = lines.shift();
    if (CALLOUT_CLOSE_PATTERN.test(line ?? "")) {
      break;
    }
  }
  stripLeadingBlank(lines);
  if (HEADING_PATTERN.test(lines[0] ?? "")) {
    lines.shift();
  }
  stripLeadingBlank(lines);
  if (HORIZONTAL_RULE_PATTERN.test(lines[0] ?? "")) {
    lines.shift();
  }
  stripLeadingBlank(lines);
  return lines.join("\n");
}

function stripLeadingBlank(lines: string[]): void {
  while (lines.length > 0 && (lines[0] ?? "").trim() === "") {
    lines.shift();
  }
}

// Matches the root's `{#id}` and the site .mdx copy's `[#id]` (sync-spec-docs.mjs
// substitutes braces for brackets so the generated .mdx compiles — see that
// script's toMdxSafe). Both forms are stripped so the drift check compares
// prose, not the heading-id spelling each side is forced to use.
const ANCHOR_ID_PATTERN = /[ \t]+[[{]#[A-Za-z0-9_-]+[\]}]/g;

// sync-spec-docs.mjs's toMdxSafe backtick-quotes the one bare `<` in
// spec-core.md that would otherwise read to the MDX/JSX tokenizer as the
// start of a tag. Normalizing both sides to the un-quoted form keeps this an
// expected, allowlisted difference rather than reported drift.
const BARE_LT_ESCAPE_PATTERN = /\(exclusive, `<`\), evaluated/g;

// sync-spec-docs.mjs's toMdxSafe also turns a root HTML comment such as
// `<!-- OWNER DECISION OD-4 -->` into an MDX comment `{/* OWNER DECISION OD-4 */}`,
// because MDX rejects `<!--`. Map the site form back to the root form.
const MDX_COMMENT_PATTERN = /\{\/\* (.*?) \*\/\}/g;

function normalizeBody(text: string): string {
  return text
    .replace(CRLF_PATTERN, "\n")
    .replace(ANCHOR_ID_PATTERN, "")
    .replace(BARE_LT_ESCAPE_PATTERN, "(exclusive, <), evaluated")
    .replace(MDX_COMMENT_PATTERN, "<!-- $1 -->")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim();
}

interface Metadata {
  date: string | null;
  status: string | null;
}

const STATUS_VALUE_PATTERN = /^Status:\s*(.+)$/m;
const DATE_VALUE_PATTERN = /^Date:\s*(.+)$/m;

function rootMetadata(text: string): Metadata {
  const status = text.match(STATUS_VALUE_PATTERN)?.[1]?.trim() ?? null;
  const date = text.match(DATE_VALUE_PATTERN)?.[1]?.trim() ?? null;
  return { status, date };
}

interface LineDiff {
  line: number;
  root: string;
  site: string;
}

function firstDiff(expected: string, actual: string): LineDiff | null {
  const a = expected.split("\n");
  const b = actual.split("\n");
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    if ((a[i] ?? "") !== (b[i] ?? "")) {
      return {
        line: i + 1,
        root: a[i] ?? "<missing>",
        site: b[i] ?? "<missing>",
      };
    }
  }
  return null;
}

function checkPair(file: string): string[] {
  const siteFile = siteCounterpartName(file);
  const rootText = readFileSync(join(REPO_ROOT, file), "utf8");
  const siteText = readFileSync(join(SITE_DOCS, siteFile), "utf8");
  const expectedMeta = rootMetadata(rootText);
  const errors: string[] = [];

  if (!(expectedMeta.status && expectedMeta.date)) {
    errors.push(`${file}: root spec must declare Status and Date`);
  }

  // The site copy no longer echoes Status/Date in a leading Callout: that
  // metadata now lives in the /specification rail card (VERSION / STATUS /
  // DATE / EDITORS / SOURCE, sourced from spec-core.md — see
  // spec-front-matter.ts), not repeated per-page. A header sidecar MAY still
  // carry a Callout for a genuinely interpretive note (a cross-reference, a
  // superseded warning); if it does, calloutMetadata would find no
  // Status:/Date: lines inside it (those are prose now, not a label:value
  // pair), so there is nothing to compare against root metadata here anymore.

  const expected = normalizeBody(stripTitleAndRootStatus(rootText));
  const actual = normalizeBody(stripLeadingSiteCallout(siteText));
  if (expected !== actual) {
    const diff = firstDiff(expected, actual);
    errors.push(
      [
        `${file} vs ${siteFile}: body drift after normalization`,
        diff ? `  first mismatch at normalized line ${diff.line}` : null,
        diff ? `  root: ${diff.root}` : null,
        diff ? `  site: ${diff.site}` : null,
      ]
        .filter(Boolean)
        .join("\n")
    );
  }
  return errors;
}

function main(): void {
  syncSpecs();
  const rootSpecs = specFiles(REPO_ROOT);
  const siteSpecs = siteFiles(SITE_DOCS);
  const siteSet = new Set(siteSpecs);
  // The root-derived counterpart names (spec-core.md -> spec-core.mdx) that
  // ARE expected on the site side, so the site-only-spec pass below doesn't
  // flag them as unlisted extensions.
  const rootCounterpartSet = new Set(
    rootSpecs.filter((file) => !REFERENCE_ONLY_ROOT_SPECS.has(file)).map(siteCounterpartName)
  );
  const errors: string[] = [];

  for (const file of rootSpecs) {
    if (REFERENCE_ONLY_ROOT_SPECS.has(file)) {
      continue;
    }
    const siteFile = siteCounterpartName(file);
    if (!siteSet.has(siteFile)) {
      errors.push(`${file}: missing public-site counterpart at apps/site/content/docs/${siteFile}`);
      continue;
    }
    errors.push(...checkPair(file));
  }

  for (const file of siteSpecs) {
    if (rootCounterpartSet.has(file)) {
      continue;
    }
    if (!SITE_ONLY_EXTENSIONS.has(file)) {
      errors.push(`${file}: site-only spec is not allowlisted`);
    }
  }

  // An allowlist entry with no file behind it is stale: it silently exempts a
  // name that nothing checks, which is how the governance list came to carry
  // `spec-lexical-retrieval-extension` long after the file was named
  // `spec-ext-lexical-search`.
  for (const file of SITE_ONLY_EXTENSIONS) {
    if (!siteSet.has(file)) {
      errors.push(`${file}: allowlisted as a site-only extension but no such file exists at apps/site/content/docs/${file}`);
    }
  }

  if (errors.length > 0) {
    console.error(`spec:check failed (${errors.length} issue${errors.length === 1 ? "" : "s"})`);
    console.error(errors.map((error) => `\n- ${error}`).join(""));
    process.exit(1);
  }

  console.log(
    `spec:check passed (${rootSpecs.length - REFERENCE_ONLY_ROOT_SPECS.size} canonical pairs, ` +
      `${SITE_ONLY_EXTENSIONS.size} site-only extensions, ${REFERENCE_ONLY_ROOT_SPECS.size} reference-only root spec)`
  );
}

main();
