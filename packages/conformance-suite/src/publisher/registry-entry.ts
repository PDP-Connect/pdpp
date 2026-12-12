// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A registry entry pins the defining profile of one processing permission and the cessation bound the suite's
// processing tests read from it (Core 6.8 and held-data case C7). This check reads one entry document offline.

import { INPUT, reason } from "../report/verdict.ts";
import type { DocumentInspection, Finding } from "./finding.ts";
import { inspection, parseDocument, text } from "./finding.ts";

export const REGISTRY_ENTRY_RULES = ["C7-6"] as const;
/** Core 6.8 and case C7 cap cessation at 1 hour. */
export const CESSATION_CAP_MS = 3_600_000;

/** Evaluate one registry entry document. */
export function inspectRegistryEntry(bytes: Uint8Array): DocumentInspection {
  const entry = parseDocument(bytes);
  const bound = entry.cessationMs;
  const identified = [entry.permission, entry.id, entry.version, entry.profileDocumentSha256].every(text);
  let finding: Finding;
  if (bound === undefined && entry.applicability === "not-applicable") {
    const need = reason.input(
      INPUT.publisherIndependentInventoryMissing,
      "The supplied entry establishes neither feature absence nor a cessation bound."
    );
    finding = { rule: "C7-6", status: "incomplete", reason: need.text, need };
  } else if (bound !== undefined && (typeof bound !== "number" || !Number.isFinite(bound) || bound < 0)) {
    finding = { rule: "C7-6", status: "fail", reason: "malformed-cessation-bound" };
  } else if (!identified || typeof bound !== "number") {
    finding = { rule: "C7-6", status: "incomplete", reason: "entry-names-no-defining-profile-or-cessation-bound" };
  } else if (bound > CESSATION_CAP_MS) {
    finding = { rule: "C7-6", status: "fail", reason: `cessation-bound-exceeds-one-hour: ${bound}` };
  } else {
    finding = { rule: "C7-6", status: "pass", reason: "cessation-bound-is-within-one-hour" };
  }
  return inspection("registry-maintainer", "registry-entry-cessation", bytes, [finding]);
}
