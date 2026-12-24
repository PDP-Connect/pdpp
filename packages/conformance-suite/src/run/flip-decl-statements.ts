// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Signed declaration items in a version 3 run (package decl). A signed item says "this deployment does not offer
// <feature>" and lists the tests that then do not apply. The suite decides which of them it accepts:
//
//   - the item names the subject it was signed for, as a digest over the party, the pins `subject.pins` of the kit
//     names (the product and every listed component) and the kit's declaration file; none of the three may be left out
//   - what ran is what was pinned: the launcher's `prepare` reported the commits it built, and they equal the pins
//     (`built-pins.ts`); with no report, or another commit, no item is accepted
//   - the signer is trusted for that party, the signature verifies over the item's own fields, the dates hold
//   - every listed test is one the SUITE ties to the feature: each Core record the test cites has a trigger item the
//     feature's row below names. A test that cites an unconditional record, another item or no record is refused, never
//     closed. A feature is never read from a test id.
//   - a test the run observed (a pass or a fail) is never closed by an item
//
// Signing stays in the kit's `sign-statements`; this file only verifies. The item payload is the kit's own
// (`declarationPayload`, the same fields in the same order), so an item signed before keeps its signature once its
// `subjectSha256` is the version 3 digest (`subjectDigest3`).

import { createHash, createPublicKey, verify } from "node:crypto";
import { type Built, builtProblem } from "./built-pins.ts";
import { legacyLinkedRecords } from "../report/plan.ts";
import { capabilityItemOf } from "../report/result.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { registeredFamilyCaseList } from "../tests/family-registry.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * Feature (the `feature` of a signed item) to the suite triggers that make a record apply only where the feature is
 * offered. An entry is a capability item the suite names, or `core-<line>: <condition>` for a condition Core states in
 * prose (the suite gives every prose condition on a Core line one item, so the condition text must match too). Add an
 * entry only after reading the record's Core line in the pinned suite: a wrong entry lets an item close a test that
 * still applies. An empty list means no test can be tied to the feature. A feature with no row is refused.
 */
export const FEATURE_TIES: Readonly<Record<string, readonly string[]>> = {
  "advance-erasure": [
    "core-1578: The AS MAY let the owner elect deletion before a grant ends",
    "core-1746: If an advance instruction exists",
    "core-2672: the owner elected deletion in advance",
  ],
  "blob-range": ["core-2370: if range requests are supported"],
  "declaration-retrieval": [
    "declaration-retrieval",
    "core-942: When retrieving a declaration",
    "core-942: a declaration that requires automatic retrieval of a remote schema",
    "core-942: when any check fails",
    "core-944: immediately before each connection attempt, including each redirect hop",
  ],
  "evidence-profiles": [
    "record-evidence",
    "core-443: A binding MAY be composed",
    "core-457: decide per record whether to deliver an item",
    "core-466: an item that it cannot check",
  ],
  "extension-profiles": [],
  freshness: ["freshness", "freshness-metadata", "core-2040: when the resource server attaches `freshness` to a client-token response"],
  "history-compaction": ["core-1829: It MAY compact resolved history to minimal terminal records"],
  "identifier-election": ["core-1433: only when the owner explicitly chooses to disclose it to that client"],
  "introspection-cache": [
    "core-1819: A resource server MAY authorize a read using an introspection result cached under Section 8",
    "core-2686: the RS retains a positive introspection result computed before revocation, still within its original cache lifetime and applicable read deadline",
  ],
  "lifecycle-replica": [
    "core-1820: A replica or restored store may be unable to show that it includes those events",
    "core-2685: In a variant, a stale replica holds an advance election for grant G.",
  ],
  "live-passthrough": ["core-231: when the personal server does not hold a copy and reads from the platform to fulfill a downstream request"],
  "multiple-http-contracts": ["multiple-http-contracts"],
  "owner-proposed-terms": [],
  packages: [
    "multi-grant-credentials",
    "core-1421: For a credential that a companion binding defines to cover several grants",
    "core-2777: Ending one grant among several that share a credential",
  ],
  "processing-permissions": [
    "processing-permission",
    "it-supports-a-processing-permission",
    "core-2552: For a detail that carries a processing permission",
  ],
  "provider-actions": [
    "action-receipt",
    "core-1975: Provider-defined permissions continue to govern actions such as posting, sending, editing, and deleting",
    "core-1979: When an operation needs both permissions",
    "core-1981: An action response containing existing PDPP-governed records or facts derived from them",
    "core-1983: return a minimal action receipt",
    "core-1985: If the action response would disclose unauthorized data",
    "core-1985: predictable disclosure failure before performing the side effect",
    "core-1985: An unexpected post-action failure",
  ],
  "provider-native-sources": ["core-936: For a `provider_native` source"],
  "rate-limit": ["core-2431: Too many requests"],
  "representative-approval": [
    "representative-approval",
    "core-1216: For representative approval",
    "core-1390: when representatives approved on the subject's behalf",
    "core-1443: An authorization server that issues a grant with `grantors`",
    "core-1446: before showing a prospective grantor any subject-specific information or accepting their approval",
    "core-1446: when verification fails",
  ],
  "self-contained-jwt": ["core-2018: Self-contained JWTs (e.g., signed JWTs) are allowed as an optimization"],
  "separated-topology": [
    "core-1991: For separated AS/RS deployments",
    "core-2006: The separated RS MUST enforce only from that response",
    "core-2014: A separated RS",
    "core-2534: For a separated AS and RS",
    "core-2581: In a separated deployment",
    "core-2603: In a separated deployment",
    "core-2730: For separated AS/RS deployments",
    "core-2686: a positive introspection response computed before revocation reaches the RS more than 60 seconds after the RS sent the request",
  ],
  "signed-blob-redirect": ["signed-url-blob-delivery"],
  "standing-recipient-terms": [],
  "sync-checkpoint-retention": [],
};

const UNCONDITIONAL = "unconditional";
const LEGACY_ROLES = ["client", "authorization-server", "resource-server"] as const;

/** What a test cites: the record's id, its trigger item (UNCONDITIONAL when it has none) and its condition. */
export interface CitedRecord {
  readonly condition?: string;
  readonly id: string;
  readonly item: string;
}
export type TestRecords = ReadonlyMap<string, readonly CitedRecord[]>;

const cited = (record: RequirementRecord): CitedRecord =>
  record.trigger.kind === "unconditional"
    ? { id: record.id, item: UNCONDITIONAL }
    : { id: record.id, item: capabilityItemOf(record), condition: record.trigger.condition };

/** The records each test id cites, from the running suite: `legacy:<case id>` and `family:<case id>`. */
export function loadTestRecords(): TestRecords {
  const tests = new Map<string, readonly CitedRecord[]>();
  for (const [caseId, records] of legacyLinkedRecords(LEGACY_ROLES)) tests.set(`legacy:${caseId}`, records.map(cited));
  for (const { caseId, requirements } of registeredFamilyCaseList()) tests.set(`family:${caseId}`, requirements.map(cited));
  return tests;
}

/** An entry as { item, condition }; a prose item (`core-<line>`) carries its condition. */
function parseEntry(entry: string): { condition?: string; item: string } {
  const split = entry.indexOf(": ");
  const [item = "", condition] = split < 0 ? [entry, undefined] : [entry.slice(0, split), entry.slice(split + 2)];
  if (item.startsWith("core-") !== (condition !== undefined)) throw new Error(`Tie entry "${entry}" must be "core-<line>: <condition>" or a bare capability item.`);
  return { item, ...(condition !== undefined && { condition }) };
}

export interface TieRefusal {
  readonly reason: string;
  readonly test: string;
}

/** The tests a signed item lists that the suite does not tie to its feature, each with the reason. */
export function tieRefusals(input: { readonly feature: string; readonly testIds: readonly string[] }, testRecords: TestRecords, ties: Readonly<Record<string, readonly string[]>> = FEATURE_TIES): readonly TieRefusal[] {
  const entries = Object.hasOwn(ties, input.feature) ? (ties[input.feature] ?? []).map(parseEntry) : [];
  if (entries.length === 0) {
    return input.testIds.map((test) => ({ test, reason: `the suite names no trigger for feature ${input.feature}, so no test is tied to it` }));
  }
  const tied = (record: CitedRecord) => entries.some(({ item, condition }) => item === record.item && (condition === undefined || condition === record.condition));
  return input.testIds.flatMap((test) => {
    const records = testRecords.get(test);
    if (records === undefined) return [{ test, reason: `the suite links no Core record to this test, so it is not conditioned on ${input.feature}` }];
    const untied = records.filter((record) => !tied(record));
    if (untied.length === 0) return [];
    const named = untied.map(({ id, item, condition }) => `${id} (${item === UNCONDITIONAL ? "unconditional" : `${item}: ${condition}`})`).join("; ");
    return [{ test, reason: `not conditioned on ${input.feature}: it cites ${named}, which the suite does not tie to it` }];
  });
}

/**
 * The tests a feature's signed item may list: every test whose cited records the suite all ties to the feature. The kit's
 * slot writer lists these for the signer instead of a hand-kept column, so a test the suite re-links stays correct.
 */
export function testsTiedTo(feature: string, testRecords: TestRecords, ties: Readonly<Record<string, readonly string[]>> = FEATURE_TIES): readonly string[] {
  const all = [...testRecords.keys()].sort();
  const refused = new Set(tieRefusals({ feature, testIds: all }, testRecords, ties).map(({ test }) => test));
  return Object.hasOwn(ties, feature) ? all.filter((test) => !refused.has(test)) : [];
}

// ---------------------------------------------------------------- the signed item and its subject

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, member) =>
    member && typeof member === "object" && !Array.isArray(member)
      ? Object.fromEntries(Object.entries(member as Json).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : member
  );
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** What a version 3 item is signed for: the party of record and the commits `subject.pins` names. */
export interface Subject3 {
  /** Digest of the kit's declaration file, so an item signed for another declaration does not carry over. Required. */
  readonly declarationSha256: string;
  readonly party: { readonly id: string };
  /** The product and every component the kit lists (an empty object when it lists none). */
  readonly pins: { readonly components: Readonly<Record<string, string>>; readonly product: string };
}

/** The `subjectSha256` a version 3 item carries. Commits only; the order of component names does not matter. */
export const subjectDigest3 = ({ declarationSha256, party, pins }: Subject3): string =>
  sha256(canonical({ party, product: pins.product, components: pins.components, declaration: declarationSha256 }));

const ITEM_FIELDS = ["kind", "feature", "answer", "evidence", "core", "testIds", "signer", "issuedAt", "expiresAt", "subjectSha256"] as const;

/** The exact bytes signed for one item (the kit's `declarationPayload`: the same fields, test ids sorted). */
export const declarationPayload = (item: Json): string =>
  canonical(Object.fromEntries(ITEM_FIELDS.map((key) => [key, key === "testIds" ? [...list(item.testIds)].map(String).sort() : item[key]])));

export interface TrustRoot {
  readonly principals?: Readonly<Record<string, string>>;
  readonly signers?: Readonly<Record<string, string>>;
}

export interface StatementCheck {
  /** Test id to the feature of the item that closes it. */
  readonly closed: Readonly<Record<string, string>>;
  readonly refused: readonly { readonly feature: string; readonly reason: string }[];
}

export interface StatementCheckInput {
  /** What the launcher's `prepare` reported building; undefined when it reported nothing. */
  readonly built: Built | undefined;
  readonly items: readonly unknown[];
  readonly now: Date;
  /** Test ids the run recorded a pass or a fail for. An item never replaces those. */
  readonly observedCaseIds?: ReadonlySet<string>;
  readonly subject: Subject3;
  readonly testRecords: TestRecords;
  readonly trustRoot: TrustRoot;
}

/** Check each signed item. The first failing check refuses the item; a refused item closes nothing. */
export function checkStatementItems(input: StatementCheckInput): StatementCheck {
  const { now, subject, testRecords, trustRoot } = input;
  const observed = input.observedCaseIds ?? new Set<string>();
  const closed: Record<string, string> = {};
  const refused: { feature: string; reason: string }[] = [];
  // A subject without its declaration digest, or a build that is not the pinned one, accepts no item at all.
  const unbound =
    typeof subject.declarationSha256 !== "string" || subject.declarationSha256 === ""
      ? "the subject has no declaration digest: an item would carry over a changed declaration"
      : builtProblem(input.built, subject.pins);
  const expected = unbound ? "" : subjectDigest3(subject);
  for (const value of input.items) {
    const item = obj(value);
    const feature = String(item.feature ?? "");
    const refuse = (reason: string) => refused.push({ feature, reason });
    const testIds = [...new Set(list(item.testIds).map(String))].sort();
    const whole = ITEM_FIELDS.every((key) => item[key] !== undefined) && testIds.length > 0 && item.kind === "declaration" && typeof item.signature === "string";
    if (!whole) {
      refuse("malformed item");
      continue;
    }
    if (unbound) {
      refuse(`not accepted: ${unbound}`);
      continue;
    }
    if (item.subjectSha256 !== expected) {
      refuse("void: signed for another product commit, component commit, party or declaration");
      continue;
    }
    const issued = Date.parse(String(item.issuedAt));
    const expires = Date.parse(String(item.expiresAt));
    if (!(issued <= expires)) {
      refuse("malformed dates");
      continue;
    }
    if (expires <= now.getTime()) {
      refuse("expired");
      continue;
    }
    const signer = String(item.signer);
    const pem = Object.hasOwn(trustRoot.signers ?? {}, signer) ? trustRoot.signers?.[signer] : undefined;
    const principal = Object.hasOwn(trustRoot.principals ?? {}, signer) ? trustRoot.principals?.[signer] : undefined;
    if (pem === undefined || principal !== subject.party.id || signer === subject.party.id) {
      refuse("signer is not trusted for the party of record");
      continue;
    }
    let valid = false;
    try {
      valid = verify(null, Buffer.from(declarationPayload(item)), createPublicKey(pem), Buffer.from(String(item.signature), "base64"));
    } catch {
      valid = false;
    }
    if (!valid) {
      refuse("bad signature (text, evidence, Core line or test list changed after signing)");
      continue;
    }
    const refusals = new Map<string, string>();
    for (const test of testIds) if (observed.has(test)) refusals.set(test, "the run recorded a pass or fail for it; an item never replaces that");
    for (const { test, reason } of tieRefusals({ feature, testIds }, testRecords)) if (!refusals.has(test)) refusals.set(test, reason);
    if (refusals.size > 0) {
      refuse(`${refusals.size} of its ${testIds.length} test(s) cannot be closed by it: ${[...refusals].map(([test, reason]) => `${test} (${reason})`).join("; ")}`);
      continue;
    }
    for (const test of testIds) closed[test] ??= feature;
  }
  return { closed, refused };
}

/** One line per item for the report's statement list: what it closed, or why it closed nothing. */
export function statementList(check: StatementCheck): readonly string[] {
  const byFeature = new Map<string, number>();
  for (const feature of Object.values(check.closed)) byFeature.set(feature, (byFeature.get(feature) ?? 0) + 1);
  return [
    ...[...byFeature].map(([feature, count]) => `${feature}: closes ${count} test(s)`),
    ...check.refused.map(({ feature, reason }) => `${feature || "(no feature)"}: refused, ${reason}`),
  ];
}
