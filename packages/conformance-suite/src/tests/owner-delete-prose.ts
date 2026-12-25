// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { UNPROVEN_DELETION } from "../harness/unproven-deletion.ts";

/**
 * Core 1652: what an AS must say on the surface where the owner chooses `delete`, judged on the words shown.
 * A statement that is missing fails the case (Core 1652 requires it); so does one that says the opposite.
 */
export type ProseVerdict =
  | { readonly kind: "ok" }
  | { readonly kind: "missing"; readonly detail: string }
  | { readonly kind: "contrary"; readonly detail: string };

const REQUIRED: readonly (readonly [string, RegExp])[] = [
  ["the scope (the covered data)", /\bcovers? all data\b[^.]*\b(?:received|under this grant)\b/iu],
  ["the legally required copies exception", /legally required|legal (?:obligation|retention)/iu],
  ["the independently acquired copies exception", /acquired independently|independently acquired/iu],
  [
    "that the client learns of the instruction only when it gets an answer from the AS",
    /learns? of (?:this|the) (?:request|instruction) only when[^.]*\banswer\b/iu,
  ],
  [
    "the daily attempts while the app runs",
    /\bwhile (?:the app|it) runs?\b[^.]*\b(?:tries|attempts?)\b[^.]*\b(?:daily|once a day)\b|\b(?:tries|attempts?)\b[^.]*\b(?:daily|once a day)\b[^.]*\bwhile (?:the app|it) runs?\b/iu,
  ],
  ["that an attempt is not a received request", /\b(?:try|attempt) is not (?:a |an )?(?:received (?:request|instruction)|answer)\b/iu],
  ["that there is no maximum delivery delay", /no maximum (?:delivery )?delay/iu],
  ["what happens if the AS never answers again", /never answers again|stops? answering/iu],
  ["that these are duties, not proof of remote deletion", UNPROVEN_DELETION],
];

// Statements that deny a duty the delete surface must state (Core 1652).
const CONTRARY =
  /(?:need not|must not|should not) (?:stop using|delete)|(?:attempt|try) counts as (?:receipt|delivery)|(?:request|instruction) proves (?:remote )?deletion|has a maximum delay/iu;
// The statement that says how long the app may keep using the data if the AS never answers again names the grant's ceiling.
const OUTAGE_STATEMENT = /never answers again|stops? answering/iu;
const CEILING = /until its retention (?:limit|ceiling)/iu;
const UNLIMITED = /no time limit|indefinitely|without (?:a )?(?:time )?limit/iu;

export function judgeDeleteProse(
  statements: readonly string[],
  grant: { readonly retentionCeiling: boolean }
): ProseVerdict {
  const text = statements.join("\n");
  if (text.trim() === "") {
    return { kind: "contrary", detail: "The owner delete surface carries no statements." };
  }
  if (CONTRARY.test(text)) {
    return { kind: "contrary", detail: "The owner delete surface contradicts a duty Core 1652 requires it to state." };
  }
  // Core 1652: the client may keep and use the data until the grant's retention ceiling, or without limit when none is stated.
  const outage = statements.find((line) => OUTAGE_STATEMENT.test(line)) ?? "";
  if (grant.retentionCeiling ? UNLIMITED.test(outage) || !CEILING.test(outage) : CEILING.test(outage) || !UNLIMITED.test(outage)) {
    return {
      kind: "contrary",
      detail: grant.retentionCeiling
        ? "The delete surface of a grant with a retention ceiling does not state that ceiling."
        : "The delete surface of a grant with no retention ceiling states a limit the grant does not carry.",
    };
  }
  const absent = REQUIRED.find(([, pattern]) => !pattern.test(text));
  return absent
    ? { kind: "missing", detail: `The owner delete surface was not found to state ${absent[0]}.` }
    : { kind: "ok" };
}
