// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Statements about the product's own words. Some Core duties ask the Personal Server to "state" or "show apart" something,
// and no field of any reply decides whether its words do that. The suite captures the exact words the product served and
// leaves the duty "statement pending" (a `readings` list on the record, each with its text and sha256). This module turns
// those captured words into slots the signer shows: one slot per text and question. A signer reads the text, and the
// statement they sign names the digest of exactly that text, so words the product changes later close nothing.
//
// Nothing here reads the words for a verdict and nothing here signs. The slots come from the run's joined report, never from
// a stored reading file.

import { createHash } from "node:crypto";

/** Same digest as the suite's `readingSha256`: the kind and the exact captured text, no normalisation. */
export const readingSha256 = (kind, text) => createHash("sha256").update(`${kind}\n${text}`, "utf8").digest("hex");

const assessed = (report) => [...(report?.required ?? []), ...(report?.should ?? []), ...(report?.may ?? [])];

/**
 * The reading slots of one run: `{ slots, refused }`. `slots` have the shape the signer reviews (requirementIds, statement,
 * coreLines, evidence) plus `readings: [digest]`, `kind`, `text` and `asks`. A reading whose text does not hash to its digest
 * is refused with its record and is never offered for a signature.
 */
export function readingSlots(report) {
  const groups = new Map();
  const refused = [];
  for (const item of assessed(report)) {
    if (item.outcome !== "not-run" || !Array.isArray(item.readings)) continue;
    const id = item.requirement?.id;
    if (typeof id !== "string") continue;
    for (const reading of item.readings) {
      if (typeof reading?.text !== "string" || typeof reading.kind !== "string" || readingSha256(reading.kind, reading.text) !== reading.sha256) {
        refused.push({ requirementId: id, kind: reading?.kind, reason: "the captured text does not match its digest" });
        continue;
      }
      const key = `${reading.sha256}\u0000${reading.asks}`;
      const held = groups.get(key) ?? { reading, ids: new Map() };
      held.ids.set(id, { line: item.requirement.coreLine, text: item.requirement.text });
      groups.set(key, held);
    }
  }
  const slots = [...groups.values()]
    .map(({ reading, ids }) => {
      const requirementIds = [...ids.keys()].sort();
      return {
        requirementId: requirementIds.join(","),
        requirementIds,
        readings: [reading.sha256],
        kind: reading.kind,
        asks: reading.asks,
        text: reading.text,
        statement:
          `I read the ${reading.kind} below, as the Personal Server showed it in this run, against this question: ${reading.asks}. ` +
          "The words do what the question asks. This statement is about these exact words (digest " +
          `${reading.sha256.slice(0, 12)}...): if the product shows other words, it closes nothing.`,
        coreLines: requirementIds.map((id) => ({ id, line: ids.get(id).line, text: ids.get(id).text })),
        evidence: `Captured by the run: ${reading.kind}, ${reading.text.length} characters, sha256 ${reading.sha256}.`,
      };
    })
    .sort((a, b) => (a.requirementId + a.readings[0] < b.requirementId + b.readings[0] ? -1 : 1));
  return { slots, refused };
}
