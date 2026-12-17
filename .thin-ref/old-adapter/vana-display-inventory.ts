// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS item 34 binds EACH declaration display value the final review shows. Which values a page shows is a person's reading of
// the page, not a difference the kit can compute: the kit must not list them from the declaration or from the product's own
// list of chosen values, or the binding would be judged against itself. This module holds no reading of its own. It looks up a
// complete inventory of the declaration-authored text on one captured final review, made by a reader who was given the page
// and the declaration it came from and never the product's answers, and keyed by the exact page text (masked the way
// vana-page-readings.ts masks it). A page whose text differs by one character finds no inventory, and the rule stays Not run.
// The inventory file is written by the reader's side (reviews/declaration-display-inventories.json), never by the kit.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { AuthorizationReview } from "@pdpp/conformance-suite";
import { equivalentSubjects, readingSubject } from "./vana-page-readings.ts";

type Binding = NonNullable<Awaited<ReturnType<NonNullable<AuthorizationReview["declarationDisplayBinding"]>>>>;
export type FinalPageInventory = NonNullable<Binding["finalPage"]>;
type Shown = FinalPageInventory["values"][number];

export const DISPLAY_INVENTORIES_FILE = new URL("../reviews/declaration-display-inventories.json", import.meta.url);

export interface DisplayInventoryReading {
  /** sha256 of "declaration-display-inventory\n" and the page subject (vana-page-readings.ts readingSubject). */
  readonly textSha256: string;
  /** The reader states that no declaration-authored text on this page is missing from `values`. */
  readonly complete: boolean;
  readonly values: readonly Shown[];
  readonly reader: string;
  readonly readAt: string;
  readonly reasoning: string;
}

const KINDS: ReadonlySet<string> = new Set(["source-name", "stream-label", "stream-description", "field-label", "preset-label", "view-label", "meaning", "other"]);

export function inventoryDigest(subject: string): string {
  return createHash("sha256").update(`declaration-display-inventory\n${subject}`, "utf8").digest("hex");
}

function wellFormed(value: unknown): value is Shown {
  const row = value as Partial<Shown> | null;
  return (
    typeof row === "object" && row !== null &&
    typeof row.member === "string" && row.member !== "" &&
    typeof row.text === "string" &&
    (row.language === null || (typeof row.language === "string" && row.language !== "")) &&
    typeof row.kind === "string" && KINDS.has(row.kind) &&
    (row.stream === undefined || typeof row.stream === "string") &&
    (row.field === undefined || typeof row.field === "string")
  );
}

/** The recorded inventories, or none when the record is absent or not in the expected shape. */
export function readDisplayInventories(file: URL = DISPLAY_INVENTORIES_FILE): readonly DisplayInventoryReading[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  const entries = (parsed as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry): entry is DisplayInventoryReading => {
    const row = entry as Partial<DisplayInventoryReading> | null;
    return (
      typeof row === "object" && row !== null &&
      typeof row.textSha256 === "string" && typeof row.complete === "boolean" &&
      Array.isArray(row.values) && row.values.every(wellFormed) &&
      typeof row.reader === "string" && row.reader !== ""
    );
  });
}

/**
 * The reader's complete inventory of the declaration-authored text on exactly this captured final review, shaped for the
 * suite; null when none is recorded for this text, when the record is not marked complete, or when two recorded inventories
 * for this text disagree. `revision` is the review revision the page's deciding request bound; `html` is hashed as captured.
 */
export function finalPageInventoryOf(
  html: string | undefined,
  requesterLabel: string | null | undefined,
  revision: string | undefined,
  readings: readonly DisplayInventoryReading[] = readDisplayInventories()
): FinalPageInventory | null {
  if (html === undefined || revision === undefined) return null;
  const subject = readingSubject("declaration-text-beyond-name", html, requesterLabel);
  if (subject === undefined) return null;
  const digests = new Set(equivalentSubjects(subject).map(inventoryDigest));
  const found = readings.filter((row) => digests.has(row.textSha256));
  const [first] = found;
  if (first === undefined || !first.complete || found.some((row) => !row.complete || JSON.stringify(row.values) !== JSON.stringify(first.values))) return null;
  return {
    provenance: "independent-final-owner-page",
    complete: true,
    revision,
    htmlSha256: createHash("sha256").update(html, "utf8").digest("hex"),
    values: first.values,
  };
}
