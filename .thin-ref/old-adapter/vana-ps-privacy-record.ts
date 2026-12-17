// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Personal Server's own published record of its authorization-privacy tests (Core 9, AS item 55), read as rows.
//
// The product publishes that record as prose in packages/server/src/routes/pdpp-auth-privacy.md: an entry-point table, a
// protected-state variant table, the timing method and the observation limits. It is not served at a URL, so the kit reads
// the file from the product tree at the measured commit, and every row says so. The mapping runs from the table's own row
// labels to the suite's entry points and variant keys. A label the mapping does not know, or a table that no longer has a
// row it maps, stops the read with the label named: a changed record is never read as the old one.

import { readFileSync } from "node:fs";
import type { PrivacyFixture } from "./vana-ps-privacy.ts";

export const PRIVACY_RECORD_FILE = new URL("../../packages/server/src/routes/pdpp-auth-privacy.md", import.meta.url);

type Archive = NonNullable<PrivacyFixture["archive"]>;
type PublishedRow = Archive["published"][number];
type PrivateSelectionVariant = PublishedRow["variants"][number];

/** The record's entry-point row for each suite entry point, by the row's own label (backticks removed). */
const ENTRY_LABELS = {
  direct: "POST /pdpp/v1/authorize with the owner token",
  pushed: "Pushed authorization requests, noninteractive requests, front-channel GET /authorize",
} as const;

/** Every entry-point row label the record may carry. A row outside this list is a change to the record. */
const KNOWN_ENTRY_LABELS: readonly string[] = [
  "POST /pdpp/v1/authorize without owner token",
  "POST /pdpp/v1/authorize with a client token",
  ENTRY_LABELS.direct,
  "GET /authorize/:id/review",
  "POST /authorize/:id/approve",
  "POST /authorize/:id/deny",
  "POST /pdpp/v1/token, /introspect, /token/revoke",
  "POST /pdpp/v1/owner/token",
  ENTRY_LABELS.pushed,
  "GET /mcp/oauth/authorize",
];

/** The record's variant rows by their own description, and the suite key each one is. */
const VARIANT_KEYS: readonly (readonly [description: string, key: PrivateSelectionVariant | null])[] = [
  ["none: matched owner refusal", null],
  ["private declaration acceptance", "declaration-acceptance"],
  ["temporal capability", "temporal-capability"],
  ["view availability", "view-availability"],
  ["instance eligibility", null],
];

const PRIVATE_VARIANTS: readonly PrivateSelectionVariant[] = ["declaration-acceptance", "temporal-capability", "view-availability"];

const SOURCE_NOTE =
  "Read from packages/server/src/routes/pdpp-auth-privacy.md in the product tree at the measured commit (the record is not served at a URL).";

const cells = (line: string): string[] =>
  line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());

const plain = (cell: string): string => cell.replaceAll("`", "").replace(/\s+/gu, " ").trim();

/** The lines of the first table that follows the heading, without its header and separator rows. */
function tableAfter(lines: readonly string[], heading: RegExp): string[][] {
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) {
    throw new Error(`The privacy record has no section matching ${heading}.`);
  }
  const rows: string[][] = [];
  let inTable = false;
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("|")) {
      inTable = true;
      rows.push(cells(line));
    } else if (inTable) {
      break;
    }
  }
  return rows.slice(2);
}

/** The text of one `## ` section, without its heading, lines joined by single spaces. */
function sectionText(lines: readonly string[], heading: string): string {
  const start = lines.findIndex((line) => line === `## ${heading}`);
  if (start < 0) {
    throw new Error(`The privacy record has no "## ${heading}" section.`);
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const body = lines.slice(start + 1, end < 0 ? undefined : end).filter((line) => line.trim() && !line.startsWith("|"));
  return body.join(" ").replace(/\s+/gu, " ").trim();
}

/**
 * The published rows for the suite's entry points. `direct` is the record's owner-token authorize row: it lists the
 * variants the record names and is `exercised` only when the record says it exercised that row and names every variant
 * the suite compares. `pushed` has no row of its own in the record (it says pushed requests are not offered by the
 * server; Account's pushed-request route belongs to the consent broker, which the record says it did not observe), so its
 * row names no variant and is `unverified`.
 */
export function readPrivacyRecord(markdown: string): readonly PublishedRow[] {
  const lines = markdown.split("\n");
  const entries = tableAfter(lines, /^## Entry points/u).map((row) => ({
    label: plain(row[0] ?? ""),
    exercised: plain(row[2] ?? "").toLowerCase(),
  }));
  const unknown = entries.find(({ label }) => !KNOWN_ENTRY_LABELS.includes(label));
  if (unknown) {
    throw new Error(`The privacy record has an entry-point row this kit does not map: "${unknown.label}".`);
  }
  for (const wanted of Object.values(ENTRY_LABELS)) {
    if (!entries.some(({ label }) => label === wanted)) {
      throw new Error(`The privacy record no longer has the entry-point row "${wanted}".`);
    }
  }
  const variantRows = tableAfter(lines, /^## Protected-state variants/u).map((row) => plain(row[1] ?? "").toLowerCase());
  const named = new Set<PrivateSelectionVariant>();
  for (const description of variantRows) {
    const known = VARIANT_KEYS.find(([wanted]) => description.startsWith(wanted));
    if (!known) {
      throw new Error(`The privacy record has a protected-state variant this kit does not map: "${description}".`);
    }
    if (known[1]) {
      named.add(known[1]);
    }
  }
  for (const [wanted] of VARIANT_KEYS) {
    if (!variantRows.some((description) => description.startsWith(wanted))) {
      throw new Error(`The privacy record no longer has the protected-state variant "${wanted}".`);
    }
  }
  const timing = sectionText(lines, "Timing method");
  const limits = sectionText(lines, "Observation limits");
  const directRow = entries.find(({ label }) => label === ENTRY_LABELS.direct);
  const variants = PRIVATE_VARIANTS.filter((key) => named.has(key));
  const exercised = directRow?.exercised.startsWith("yes") === true && variants.length === PRIVATE_VARIANTS.length;
  return [
    {
      entryPoint: "direct",
      timingMethod: `${SOURCE_NOTE} ${timing}`,
      observationLimits: `${SOURCE_NOTE} ${limits}`,
      variants,
      status: exercised ? "exercised" : "unverified",
    },
    {
      entryPoint: "pushed",
      timingMethod: `${SOURCE_NOTE} ${timing}`,
      observationLimits: `${SOURCE_NOTE} The record has no row for Account's pushed-request route and says the consent broker is not observed. ${limits}`,
      variants: [],
      status: "unverified",
    },
  ];
}

export function readPublishedPrivacyRecord(): readonly PublishedRow[] {
  return readPrivacyRecord(readFileSync(PRIVACY_RECORD_FILE, "utf8"));
}
