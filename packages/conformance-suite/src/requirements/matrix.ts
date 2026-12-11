// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The clause-level normative matrix for Core sections 4-8 and 10.
//
// WHY THIS EXISTS, given catalog.ts already exists. catalog.ts transcribes the
// 123 numbered items in Section 9. Those items are SUMMARIES: Section 9 AS item 2
// is one sentence standing in for six separate normative sentences spread across
// sections 5 and 6. A report that says "23 of 36 applicable items" is therefore
// not a statement about how much of the specification was exercised, because the
// denominator is a list of summaries rather than a list of obligations.
//
// This file is the inventory that makes a coverage claim checkable. Each entry is
// one normative clause of the spec's own text, mapped to the Section 9 item(s)
// that roll it up and to the case IDs that exercise it. Section 9 is used as an
// INDEX, not as the sole authority.
//
// TRANSCRIPTION RULES, applied without exception:
//
//  1. `text` is VERBATIM. Never paraphrased, never trimmed to the keyword. A
//     reader must be able to grep spec-core.md for it.
//  2. `level` is the spec's own keyword. An RFC 2119 SHOULD is recorded as
//     `should`, never promoted to `must` because it sounds important. Promoting
//     one would report a conforming implementation as non-conformant.
//     Some clauses define wire behavior in declarative language. Record the
//     defined behavior as required and permissions as optional. In particular,
//     4.4-16, 4.4-17, 5.8-3, 6.7-1, 7.1-1, 7.2-1, 7.24-1, 8.1-2 quote text that carries NO RFC 2119 keyword, yet a
//     Section 9 item states the same obligation as a MUST. Their level is the
//     conformance list's, not the quoted text's, and the note records that
//     provenance so a reader does not mistake it for a keyword this file invented.
//  3. `requirementIds` may be EMPTY. A clause that no Section 9 item summarizes
//     is a real finding about the spec's conformance section, and it is recorded
//     as such rather than forced into the nearest-looking item.
//  4. Where role or applicability is genuinely undecidable from the text,
//     `observable` is `review-only` and `gapNote` says why. Ambiguity is
//     recorded, not resolved by guessing.
//  5. `caseIds` are real registered case IDs. The self-tests reject a typo.
//  6. The matrix quotes the adopted spec-core.md v0.1.0, anchored to its
//     headings. DEFAULT_SPEC_VERSION names the version for every entry.

import type { Applicability, ClauseRole, NormativeLevel } from "./catalog.ts";

export type SpecVersion = "0.1";
export const DEFAULT_SPEC_VERSION: SpecVersion = "0.1";

/** An obligation can bind a publisher or other actor outside Core wire conformance. */
export type { ClauseRole, ExternalClauseActor } from "./catalog.ts";
export type Observable =
  | "adapter-observed"
  | "artifact-static"
  | "black-box-http"
  | "client-capture"
  | "declaration-static"
  | "review-only";

export interface PartialCoverage {
  readonly reason: string;
  readonly scope: "sample" | "distinct" | "statement";
}

export interface ClauseEntry {
  readonly applicability: Applicability | string;
  readonly caseIds: readonly string[];
  readonly clauseId: string;
  /**
   * Source-runner checks (check IDs from `src/source/declaration-evidence.ts`)
   * that assert the WHOLE clause text for a source-declaration actor. A clause
   * listed here counts as covered, the same as one with a registered case. Each
   * ID must be the one the Source runner reports for this clause.
   */
  readonly externalCheckIds?: readonly string[];
  readonly gapNote?: string;
  readonly level: NormativeLevel;
  readonly observable: Observable;
  /** Limits of the linked cases per role. A sample may pass with named examples. */
  readonly partial?: Partial<Record<ClauseRole, PartialCoverage>> | undefined;
  /** Report-artifact taxonomy checks; not evidence for all of a clause or a target deployment. */
  readonly publisherCheckIds?: readonly ("9.4-1" | "9.5-1")[];
  readonly requirementIds: readonly string[];
  readonly role: readonly ClauseRole[];
  readonly specAnchor: string;
  readonly specFile?: string;
  /** Atomic signed-statement slots; these are not executable checks or score credit. */
  readonly statementSlotIds?: readonly string[];
  readonly text: string;
  /**
   * Cases (each also in `caseIds`) that measure the clause's own trigger condition. A Not applicable from one of them
   * decides the record "does not apply" even where a `partial` limits what a pass may claim; a pass still meets the
   * partial, and a failing case still fails the clause.
   */
  readonly triggerAbsentCaseIds?: readonly string[];
}

/** Whether the clause's linked cases cover only part of the duty for this role. */
export function isPartialFor(clause: ClauseEntry, role: ClauseRole): boolean {
  return clause.partial?.[role] !== undefined;
}

const NUMBERED_CLAUSE = /^(?<section>\d+)[.-]/u;
const SCENARIO_CLAUSE = /^[PCDO]\d+[a-z]?-\d+$/u;

/**
 * The Core section a clause belongs to: the number before its first "." or "-" (`7.21-9`, `7-1715-0`), and Section 9
 * for conformance items (`CL-20b`) and scenario clauses (`P6-3`). Spec lookup, completeness and reporting group by it.
 */
export function clauseSection(clauseId: string): string {
  const numbered = NUMBERED_CLAUSE.exec(clauseId)?.groups?.section;
  if (numbered) {
    return numbered;
  }
  return clauseId.startsWith("CL-") || SCENARIO_CLAUSE.test(clauseId) ? "9" : (clauseId.split(".")[0] ?? "");
}

export function specFileOf(clause: ClauseEntry): string {
  return clause.specFile ?? "spec-core.md";
}

// Clause inventory for Core section 2 (2. Terminology and Actors).
const SECTION_2: readonly ClauseEntry[] = [
  {
    clauseId: "2.2-1",
    requirementIds: ["RS-3", "AS-18"],
    level: "must",
    role: ["resource-server"],
    text: "When the AS and RS are deployed separately, the AS-to-RS token-resolution contract is normative: the RS MUST authenticate to the RFC 7662 introspection endpoint and resolve the complete grant enforcement context from its response.",
    specAnchor: "#protocol-roles",
    applicability: "the deployment separates AS and RS",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason:
          "Same token-resolution trace; other operations, cache reuse, and grant or RS identities are other instances of the same duty.",
      },
    },
    caseIds: [
      "RS-30/separated-sparse-read-follows-frozen-introspected-floor",
      "RS-3/ordinary-uncached-read-uses-only-authenticated-introspection",
    ],
    gapNote:
      "Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.",
  },
  {
    clauseId: "2.2-2",
    requirementIds: ["RS-3"],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST enforce the request from that response and MUST NOT make a second AS lookup.",
    specAnchor: "#protocol-roles",
    applicability: "the deployment separates AS and RS",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason:
          "Same enforcement trace; other operations and cache reuse are other instances of the no-second-lookup duty.",
      },
    },
    caseIds: ["RS-3/ordinary-uncached-read-uses-only-authenticated-introspection"],
    gapNote:
      "Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.",
  },
  {
    clauseId: "2.2-3",
    requirementIds: ["AS-8"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Self-contained JWTs may be used as an optimization but MUST NOT be the sole revocation mechanism (see Section 10).",
    specAnchor: "#protocol-roles",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other token types, grant-level revocation and refresh tokens are other instances of the same revocation duty.",
      },
      "resource-server": {
        scope: "sample",
        reason:
          "Same revoke-then-read exchange; other token types, grant-level revocation and refresh tokens are other instances.",
      },
    },
    caseIds: [
      "AS-8/signed-token-status-inactive-after-revocation-before-expiry",
      "RS-3/signed-token-refused-after-revocation-before-expiry",
    ],
    gapNote:
      "Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. The AS case reads only AS records. The RS case reads RS records and uses AS records for timing.",
  },
  {
    clauseId: "2.5-1",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Core can make support for a Core-defined value depend on such a claim: an implementation that supports a processing permission MUST conform to the permission's defining profile (Section 6).",
    specAnchor: "#requirements-language",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
];

// Clause inventory for Core section 3 (3. System Architecture).
const SECTION_3: readonly ClauseEntry[] = [
  {
    clauseId: "3.0-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Only live passthrough is bounded by the upstream grant: when the personal server does not hold a copy and reads from the platform to fulfill a downstream request, it MUST stay within the upstream grant.",
    specAnchor: "#3-system-architecture",
    applicability: "the deployment reads live from an upstream platform under an upstream grant",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same upstream-grant bound on other routes, grants and upstream platforms.",
      },
    },
    caseIds: ["3.0-1/live-passthrough-stays-within-upstream-grant"],
    gapNote:
      "Operator-held records of a synthetic upstream grant, its complete request log and two downstream reads show the RS staying inside the grant for those reads. Requests are matched to a read only by time. Other routes, grants, a live upstream platform and the credential the RS presents upstream are not covered. A read the log shows served from held data is not judged.",
  },
  {
    clauseId: "3.0-2",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "A recipient MUST NOT transfer its token or let an ungranted party exercise it.",
    specAnchor: "#3-system-architecture",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["3.0-2/token-is-not-given-to-the-application", "3.0-2/ungranted-caller-cannot-exercise-the-token"],
    gapNote:
      "Scans what the client's application is handed for the access token the peer saw the client send, and asks a caller that holds no grant to read through the client's grant. Onward transfer to a party the peer cannot see is not observed.",
  },
];

// Clause inventory for Core section 4 (4. Record Model).
const SECTION_4: readonly ClauseEntry[] = [
  {
    clauseId: "4.2-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The resource server MUST leave the stored record, including its `emitted_at`, unchanged, and MUST NOT create a version or a change-history event.",
    specAnchor: "#stream-semantics",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Internal version and history writes on a retried append must be stated by the implementer; visible preservation is already observed via detail and sync.",
      },
    },
    caseIds: [
      "4.2-1/append-only-retry-preserves-record-and-history",
      "4.2-2/conflicting-append-only-write-reports-producer-conflict",
    ],
    gapNote:
      "Checks producer retries and conflicts in an isolated append-only stream. Owner detail and sync prove externally visible preservation. Independently supplied durable counts check internal writes when the adapter can observe them.",
  },
  {
    clauseId: "4.2-2",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Differing `data` is a conflict: a profile-defined ingest or write interface that receives one MUST report the conflict to the producer and SHOULD make it visible to the owner.",
    specAnchor: "#stream-semantics",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "Owner-side exchange: after a conflicting producer write, the owner reads the conflict on the owner notification surface.",
      },
    },
    caseIds: ["4.2-2/conflicting-append-only-write-reports-producer-conflict"],
    gapNote:
      "Uses the defining write interface to observe the producer conflict. Review the owner notification surface for its separate SHOULD.",
  },
  {
    clauseId: "4.2-3",
    requirementIds: ["AS-22"],
    level: "must",
    role: ["authorization-server"],
    text: "An authorization server MUST reject a declaration containing an unrecognized `streams[].semantics` value.",
    specAnchor: "#stream-semantics",
    applicability: "always",
    observable: "declaration-static",
    caseIds: ["AS-22/unknown-stream-semantics-refused"],
  },
  {
    clauseId: "4.2-4",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "A resource server MUST NOT interpret an unrecognized stream semantic as `append_only` or `mutable_state`.",
    specAnchor: "#stream-semantics",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason:
          "Same unrecognized-semantics refusal on other operations (list reads, sync deltas, deletes) on the same stream.",
      },
    },
    caseIds: ["4.2-4/unrecognized-semantics-gets-neither-known-write-behavior"],
    gapNote:
      "Needs a disposable stream whose stored semantics value the RS cannot recognize, arranged through the deployed registration path. The case compares one differing producer rewrite and the owner detail read against append_only and mutable_state controls. List reads, sync deltas and deletes on that stream are unobserved. A refusal that leaves the stored record alone counts as not interpreting it.",
  },
  {
    clauseId: "4.3-1",
    requirementIds: ["RS-30"],
    level: "must",
    role: ["resource-server"],
    text: "For a client-token read, the RS MUST include those fields whenever it returns that record's `data` and the stored record version has a value for them.",
    specAnchor: "#full-records-and-disclosed-projections",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same required-field inclusion on other data response surfaces." },
    },
    caseIds: [
      "RS-30/sparse-fieldset-preserves-frozen-required-data",
      "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
    ],
    gapNote:
      "Observes stored required fields in list, single-record, and opening and resumed sync responses. Other data response surfaces remain unobserved.",
  },
  {
    clauseId: "4.3-2",
    requirementIds: ["RS-26"],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST construct disclosed `data` from only the top-level members permitted by the grant and the request-time field selection.",
    specAnchor: "#full-records-and-disclosed-projections",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same top-level projection rule on other projections." },
    },
    caseIds: [
      "RS-2/field-projection-not-exceeded",
      "RS-30/sparse-fieldset-preserves-frozen-required-data",
      "RS-30/mutable-update-omits-removed-optional-field-and-keeps-key",
      "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
    ],
    gapNote:
      "Observes the exact opening and resumed client sync projection for one field selection. A replacement case also observes a removed optional field. Other projections and evidence require separate cases.",
  },
  {
    clauseId: "4.3-3",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST NOT insert nulls or fabricated values for withheld members.",
    specAnchor: "#full-records-and-disclosed-projections",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same no-fabricated-values rule on other data surfaces." },
    },
    caseIds: [
      "RS-30/sparse-fieldset-preserves-frozen-required-data",
      "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
      "RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null",
    ],
    gapNote:
      "Observes stored null and withheld members on sparse reads and opening sync. The absence case also observes resumed sync when the write fixture is supplied. Other data response surfaces remain unobserved.",
  },
  {
    clauseId: "4.3-4",
    requirementIds: ["CL-14"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT validate a projected `data` object as though it were the full stream record.",
    specAnchor: "#full-records-and-disclosed-projections",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other operations and schema applicators apply the same no-full-schema duty on other inputs.",
      },
    },
    caseIds: ["CL-14/accepts-projected-record-against-full-schema"],
    gapNote:
      "Observes list output under a grant that withholds a field required only by a full-record schema applicator. Detail reads and other schema applicators remain unobserved.",
  },
  {
    clauseId: "4.3-5",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST disclose this fact during owner review.",
    specAnchor: "#full-records-and-disclosed-projections",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other owner-review surfaces are other instances of the same disclosure duty.",
      },
    },
    caseIds: ["4.3-5/owner-review-explains-envelope-identity-outside-fields"],
    gapNote:
      "Observes one rendered, field-restricted owner review, with successful approval as its control. Other review surfaces are unobserved.",
  },
  {
    clauseId: "4.3-6",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "If envelope disclosure is unacceptable, the AS MUST omit an optional stream or refuse issuance for a required stream.",
    specAnchor: "#full-records-and-disclosed-projections",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other owner-review bindings are other instances of the same decline duty.",
      },
    },
    caseIds: ["4.3-6/declined-envelope-omits-optional-stream-or-blocks-required-stream"],
    gapNote:
      "Observes ordinary optional and required decisions with a separately accepted control stream. Other owner-review bindings are unobserved.",
  },
  {
    clauseId: "4.3-7",
    requirementIds: ["RS-26"],
    level: "must",
    role: ["resource-server"],
    text: "An RS unable to serve a requested projection without changing the meaning of the disclosed data MUST refuse that read with HTTP 403 `disclosure_unavailable`.",
    specAnchor: "#full-records-and-disclosed-projections",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    // No case: the maintainers' list (lead/maintainers-list-1211.md, legacy:RS-26, Core 2605) holds the test that asked for
    // this refusal, because Core names no declared channel by which an RS knows a projection's meaning needs a withheld field.
    caseIds: [],
    gapNote:
      "The test asked for a refusal Core does not define: no Core text lets an RS know that one field's meaning depends on another. Waits on the maintainers (lead/maintainers-list-1211.md).",
  },
  {
    clauseId: "4.3-8",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT repair the projection by disclosing unauthorized fields.",
    specAnchor: "#full-records-and-disclosed-projections",
    applicability: "always",
    observable: "black-box-http",
    // No case: same maintainers' entry as 4.3-7 (legacy:RS-26). The no-nulls, no-fabrication half stays in family RS-26a.
    caseIds: [],
    gapNote:
      "The test asked for a refusal Core does not define (see 4.3-7). Waits on the maintainers (lead/maintainers-list-1211.md).",
  },
  {
    clauseId: "4.4-0",
    requirementIds: ["RS-7"],
    level: "must",
    role: ["resource-server"],
    text: "Every stream supports incremental sync.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same incremental-sync support on other streams." },
    },
    caseIds: [
      "RS-7/deletion-surfaces-as-a-tombstone",
      "RS-8/terminal-page-carries-next-changes-since",
      "RS-7/changes-since-accepted-on-multi-instance-grant",
    ],
    gapNote:
      "One stream per target run and an arranged multi-instance stream are observed. Other streams in the inventory may be unobserved.",
  },
  {
    clauseId: "4.4-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "A `next_changes_since` token MUST NOT reveal a readable position or time.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Whether a token encodes position under encryption or hashing must be stated from the token construction; standard decodings are already searched.",
      },
    },
    caseIds: ["4.4-1/next-changes-since-tokens-reveal-no-seeded-key-time-or-value"],
    gapNote:
      "Searches tokens issued after a populated session, an empty session and a change session for seeded keys, field values and instants in standard decodings only (percent, base64, base64url, hex, dotted segments, text and fixed-width integer forms). An encrypted, hashed or private encoding of a position cannot be excluded this way and is a review item for the implementation's token construction.",
  },
  {
    clauseId: "4.4-2",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Token equality or ordering MUST NOT signal a change that is not visible to the grant, or to the owner session's effective scope, including after a session that returns nothing.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Whether a token's order or equality reflects a change outside the grant depends on how the token is built; the implementer must state the token construction, as for 4.4-1.",
      },
    },
    caseIds: ["4.4-2/hidden-only-change-keeps-the-sync-token-equality-relation"],
    gapNote:
      "Compares the equality relation between a resumed session's token and its unchanged controls before and after a field change outside the grant, then proves the visible change is delivered. Token ordering, other hidden-change kinds (hidden records, an owner scope change) and equality across many sessions are not exercised; when a server mints a fresh token on every read equality carries no signal and the case passes on that basis.",
  },
  {
    clauseId: "4.4-3",
    requirementIds: ["RS-21"],
    level: "must",
    role: ["resource-server"],
    text: "A page cursor MUST NOT reveal a readable position, time, or field value either.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Encrypted or hashed cursor position must be stated from the cursor construction; other cursor instances are the same duty.",
      },
    },
    caseIds: ["RS-21/page-cursors-reveal-no-seeded-key-time-or-value"],
    gapNote:
      "Reads first- and second-page cursors of an ordinary list and of a changes_since session for seeded keys, field values and instants in standard decodings only. Client-token cursors, other orderings and encrypted or hashed encodings of a position remain a review item for the implementation's cursor construction.",
  },
  {
    clauseId: "4.4-4",
    requirementIds: ["RS-7", "RS-20"],
    level: "must",
    role: ["resource-server"],
    text: "The resource server MUST emit a tombstone for each record visible at h0 and not visible at h1.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same tombstone-on-leaving-visibility duty for other causes of leaving a query.",
      },
    },
    caseIds: [
      "RS-7/deletion-surfaces-as-a-tombstone",
      "RS-7/consent-time-update-outside-window-emits-tombstone",
      "RS-7/tombstone-envelope-survives-sparse-fields",
      "RS-20/time-window-tombstones-only-for-visible-records",
      "RS-20/append_only-delta-compares-horizons-in-key-order",
      "RS-20/mutable_state-delta-compares-horizons-in-key-order",
    ],
    gapNote:
      "Checks committed deletion on both stream semantics and a witnessed mutable consent-time edit that moves a record outside a client grant. Other ways of leaving a query remain unobserved.",
  },
  {
    clauseId: "4.4-5",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT emit a tombstone for any other record.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same no-extra-tombstone rule on other record kinds and horizons.",
      },
    },
    caseIds: [
      "RS-20/time-window-tombstones-only-for-visible-records",
      "RS-7/consent-time-update-outside-window-emits-tombstone",
      "RS-20/append_only-delta-compares-horizons-in-key-order",
      "RS-20/mutable_state-delta-compares-horizons-in-key-order",
    ],
    gapNote:
      "Checks a never-visible record edited outside the window, an always-out-of-window deletion, and a key inserted and deleted between horizons.",
  },
  {
    clauseId: "4.4-6",
    requirementIds: ["RS-20"],
    level: "must",
    role: ["resource-server"],
    text: "The resource server MUST retain the state needed to determine visibility at every unexpired horizon.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Retention across deployment failure domains must be stated by the operator; other retention horizons are same-duty instances.",
      },
    },
    caseIds: [
      "RS-20/append_only-delta-compares-horizons-in-key-order",
      "RS-20/mutable_state-delta-compares-horizons-in-key-order",
      "4.4-7/unavailable-history-refuses-the-original-checkpoint",
    ],
    gapNote:
      "Observes retained visibility across bounded fixture writes and one explicit controlled history-loss transition. Other retention horizons and deployment-specific failure domains are unobserved.",
  },
  {
    clauseId: "4.4-7",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "If it cannot determine that state, it MUST fail the session with 410 `cursor_expired`.",
    specAnchor: "#incremental-sync",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same 410 cursor_expired duty for other reasons for losing history.",
      },
    },
    caseIds: ["4.4-7/unavailable-history-refuses-the-original-checkpoint"],
    gapNote:
      "Observes an unavailable old owner horizon and proves a fresh checkpoint still works. Other contexts and reasons for losing history are unobserved.",
  },
  {
    clauseId: "4.4-8",
    requirementIds: ["CL-10"],
    level: "must",
    role: ["client"],
    text: "A client MUST treat a tombstone for a record it does not hold as a no-op.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-10/tombstone-matches-instance-and-record"],
  },
  {
    clauseId: "4.4-9",
    requirementIds: ["CL-5"],
    level: "must",
    role: ["client"],
    text: "After a completed `changes_since=beginning` session, the client MUST replace its copy of the stream synchronized under that grant and query context with that session's result.",
    specAnchor: "#incremental-sync",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other grants and query contexts repeat the same replace-the-copy duty." },
    },
    caseIds: ["CL-5/beginning-session-replaces-the-stored-copy"],
    gapNote:
      "Two completed beginning sessions replace one synchronized copy. Isolation of other grants or query contexts is unobserved.",
  },
  {
    clauseId: "4.4-10",
    requirementIds: ["RS-7"],
    level: "may",
    role: ["resource-server"],
    text: "Resource servers MAY expire historical change data after a retention period.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "4.4-11",
    requirementIds: ["RS-7"],
    level: "must",
    role: ["resource-server"],
    text: "If a client's token has expired, the resource server MUST return HTTP 410 Gone with error code `cursor_expired`.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-7/expired-sync-cursor-reported-as-gone"],
  },
  {
    clauseId: "4.4-12",
    requirementIds: ["CL-5"],
    level: "must",
    role: ["client"],
    text: "The client MUST start again from `beginning`.",
    specAnchor: "#incremental-sync",
    applicability: "the client performs incremental sync",
    observable: "client-capture",
    caseIds: ["CL-5/full-resync-after-cursor-expired"],
  },
  {
    clauseId: "4.4-13",
    requirementIds: ["CL-3"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT use a `next_cursor` value as a `changes_since` parameter; they are different token spaces and will produce a protocol error if confused.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-3/changes-since-does-not-reuse-next-cursor"],
  },
  {
    clauseId: "4.4-14",
    requirementIds: ["RS-8"],
    level: "must",
    role: ["resource-server"],
    text: "The terminal page of a `changes_since` result MUST include a `next_changes_since` field.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-8/terminal-page-carries-next-changes-since", "RS-7/changes-since-accepted-on-multi-instance-grant"],
  },
  {
    clauseId: "4.4-15",
    requirementIds: ["RS-8"],
    level: "must",
    role: ["resource-server"],
    text: "A non-terminal page MUST NOT include it, because the resource server never issues a token for pages it has not delivered.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-8/no-sync-token-before-terminal-page"],
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same no-token-before-terminal-page check at other page sizes, streams and resumed sessions.",
      },
    },
    gapNote:
      "Checks every non-terminal page of a beginning session at limit 1, with an independent record inventory to verify the walk. Other page sizes, streams and sessions resumed from checkpoints remain unobserved.",
  },
  {
    clauseId: "4.4-16",
    requirementIds: ["CL-4"],
    level: "must",
    role: ["client"],
    text: "then store `next_changes_since` from the terminal page for the next session.",
    specAnchor: "#incremental-sync",
    applicability: "the client performs incremental sync",
    observable: "client-capture",
    caseIds: ["CL-4/stores-terminal-next-changes-since", "CL-5/endpoint-cursor-expiry-also-full-resyncs"],
    gapNote: "The quoted text carries no RFC 2119 keyword; its MUST level is the Section 9 conformance list's.",
  },
  {
    clauseId: "4.4-17",
    requirementIds: ["RS-7"],
    level: "must",
    role: ["resource-server"],
    text: "`beginning` stands for an empty horizon at which no record is visible, so the first session returns every visible record and no tombstones.",
    specAnchor: "#incremental-sync",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same beginning enumeration on other streams and grant scopes." },
    },
    caseIds: ["RS-7/beginning-sync-returns-known-visible-records"],
    gapNote:
      "Section 9 RS item 7 requires enumeration from the empty horizon. Checks that one unfiltered client sync delivers the inventoried records for its grant. Other streams, grant scopes and absence of extra tombstones remain unobserved.",
  },
  {
    clauseId: "4.6-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "For `op: delete`, `data` MUST contain every primary-key field, matching `key`; other schema-required fields MAY be absent.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same delete-key rule for compound keys and other stream semantics.",
      },
    },
    caseIds: [
      "RS-20/append_only-delta-compares-horizons-in-key-order",
      "RS-20/mutable_state-delta-compares-horizons-in-key-order",
    ],
    gapNote:
      "Exercises matching key-only and mismatched delete data for a simple key on both stream semantics. Covers missing and mismatched simple keys. Compound keys need a separate fixture.",
  },
  {
    clauseId: "4.6-2",
    requirementIds: [],
    level: "must",
    role: ["source-declaration", "resource-server"],
    text: "Each primary-key component MUST be serialized as a string in the canonical encoding.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "source-declaration": {
        scope: "distinct",
        reason: "Check the producer declaration for string primary keys and verify canonical encoding at the producer.",
      },
      "resource-server": {
        scope: "statement",
        reason:
          "The source role's canonical key encoding must be stated by the producer; the RS round trip is already observed.",
      },
    },
    caseIds: ["RS-1/compound-primary-key-canonically-encoded"],
    gapNote:
      "Checks the RS response and path round trip. Validate producer declaration and canonicalization independently for the source role.",
  },
  {
    clauseId: "4.6-3",
    externalCheckIds: ["primary-key-string-types"],
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: 'Each primary-key field\'s schema type MUST be exactly `string`: not a type array such as `["string","null"]`, and not any other type.',
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
    gapNote:
      "The Source runner checks every component's type in the pinned declaration. The RS metadata case observes a separate surface.",
  },
  {
    clauseId: "4.6-4",
    externalCheckIds: ["primary-key-required-fields"],
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: "The stream schema MUST list the field in `required`.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
    gapNote: "The Source runner checks the pinned declaration's root required array for every primary-key component.",
  },
  {
    clauseId: "4.6-5",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Its value MUST be a non-empty string, used exactly as stored, with no Unicode or case normalization.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same exact-preservation rule with other case and Unicode inputs and with single keys.",
      },
    },
    caseIds: ["RS-1/compound-primary-key-canonically-encoded", "4.6-5b/record-keys-used-exactly-as-stored"],
    gapNote:
      "Checks compound identity and exact single-key spelling for independently seeded case and Unicode variants.",
  },
  {
    clauseId: "4.6-6",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "A resource server or profile-defined write interface MUST reject a record whose primary-key field value is not a non-empty string.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same non-empty key rejection for compound components and other write profiles.",
      },
    },
    caseIds: ["4.6-6/invalid-producer-key-cannot-enter-storage"],
    gapNote:
      "Uses the normal insert path for empty and numeric simple keys. Compound components and additional write profiles require separate fixtures.",
  },
  {
    clauseId: "4.6-7",
    requirementIds: ["AS-11"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Within JSON, `resources[]` entries and response record `id` values carry the canonical key string without percent-encoding, and the AS and RS MUST NOT percent-decode them.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "The AS case preserves a resource entry but leaves AS handling of JSON response record identifiers unchecked.",
      },
      "resource-server": {
        scope: "distinct",
        reason:
          "The RS case checks response record identifiers and path decoding. It leaves percent decoding of resource entries in the resolved grant unchecked.",
      },
    },
    caseIds: ["RS-1/compound-primary-key-canonically-encoded", "AS-11/resource-percent-escape-stays-literal"],
    gapNote:
      "The RS case checks compound record id values and one encoded path round trip. The AS case issues a canonical compound resource entry that holds a literal percent escape and requires the issued grant to keep it unchanged, not decoded. Other escapes, private declarations and the AS handling of response record ids remain unobserved.",
  },
  {
    clauseId: "4.6-8",
    requirementIds: ["AS-11"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a `resources[]` entry that is not in canonical form.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other noncanonical forms and private declarations are other instances of the same rejection duty.",
      },
    },
    caseIds: ["AS-11/reject-noncanonical-compound-resource-id"],
    gapNote:
      "Checks public compound-key admission against a valid canonical grant and five noncanonical spellings: extra whitespace, a numeric component, an escape the canonical serialization would not write, a percent-encoded entry and a bare component. The selection fixture has no private compound-key declaration, so the same refusals for a private declaration remain unobserved.",
  },
  {
    clauseId: "4.6-9",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "For any record, the values of the `data` fields named by the stream's `primary_key` MUST equal the values in the `key` envelope field, as strings and in order. A resource server or profile-defined write interface MUST reject a record before storage when they differ.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same key-envelope equality rule for compound order and concurrent writes.",
      },
    },
    caseIds: [
      "4.6-6/invalid-producer-key-cannot-enter-storage",
      "RS-20/append_only-delta-compares-horizons-in-key-order",
      "RS-20/mutable_state-delta-compares-horizons-in-key-order",
    ],
    gapNote:
      "Checks simple-key mismatches on insert and delete using independently read stored records. Compound order and concurrent observations remain unverified.",
  },
  {
    clauseId: "4.6-10",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "A client-token response MUST NOT include `emitted_at`; an owner-token response includes it.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same envelope rule on tombstones and expanded records." },
    },
    caseIds: ["4.6-10/emission-time-stays-in-owner-envelope"],
    gapNote:
      "Compares live list and detail envelopes for owner and client. Tombstones and expanded records require separate cases.",
  },
  {
    clauseId: "4.6-11",
    requirementIds: ["CL-10"],
    level: "must",
    role: ["client"],
    text: "A client MUST identify a record within a stream by its `instance_id` and `id` together.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other client read paths apply the same instance-and-ID rule." },
    },
    caseIds: ["CL-10/tombstone-matches-instance-and-record"],
    gapNote:
      "Uses same-ID records from two instances in sync and applies matching and unheld tombstones. Other client read paths are unobserved.",
  },
  {
    clauseId: "4.6-12",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Applying an instruction MUST atomically produce a record that satisfies the stream schema and the record identity rule above.",
    specAnchor: "#the-record-envelope",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same whole-record atomicity on partial-update forms and commit-boundary reads.",
      },
    },
    caseIds: ["4.6-12/schema-invalid-instruction-leaves-no-partial-record"],
    gapNote:
      "Observes whole-record writes through the fixture producer path: three schema-invalid updates and one invalid insert are refused with detail reads, sync and any exposed durable counts unchanged, and a valid replacement is visible whole. Partial-update instruction forms and a concurrent read forced at the commit boundary are not exercised.",
  },
  {
    clauseId: "4.6-13",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "A profile MUST NOT use a partial-update instruction to modify an existing `append_only` record.",
    specAnchor: "#the-record-envelope",
    applicability: "a profile defines partial-update instructions",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "4.7-1",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "A record that the resource server serves (Section 8) MAY carry an `evidence` member.",
    specAnchor: "#record-evidence",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "4.7-2",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "MUST NOT be an absolute URI.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same no-absolute-URI rule on owner reads." },
    },
    caseIds: ["RS-28/served-evidence-stays-inside-record-envelope"],
    gapNote:
      "Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context.",
  },
  {
    clauseId: "4.7-3",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The proof MUST cover `refs`.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same refs-coverage check for other evidence types and for owner or list reads.",
      },
    },
    caseIds: ["4.7-3/proof-covers-refs"],
    gapNote:
      "Credited only for the one pinned profile revision and its independent offline verifier, on a client-token detail read the target served. Needs a conforming control, a verifier that rejects a changed covered value, and an item of the pinned type with refs. Other types, owner reads and list reads are unobserved.",
  },
  {
    clauseId: "4.7-4",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "A resource server MUST NOT add a member to an item.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same no-added-member rule on owner reads." },
    },
    caseIds: ["RS-28/served-evidence-stays-inside-record-envelope"],
    gapNote:
      "Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context.",
  },
  {
    clauseId: "4.7-5",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "Record binding.** The verification procedure that a profile defines MUST bind the claim to the record context as served to this caller.",
    specAnchor: "#record-evidence",
    applicability: "a profile defines an evidence type",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "4.7-6",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "The verification procedure MUST distinguish owner-token and client-token contexts.",
    specAnchor: "#record-evidence",
    applicability: "a profile defines an evidence type",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "4.7-7",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "It MUST authenticate each identifier together with its namespace.",
    specAnchor: "#record-evidence",
    applicability: "a profile defines an evidence type",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "4.7-8",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The mapping item's `refs` MUST name the attester's item, and its proof MUST authenticate the complete referenced item and the attester's record identifier.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": { scope: "sample", reason: "Same reference-binding check for other types and owner reads." },
    },
    caseIds: ["4.7-8/mapping-proof-authenticates-referenced-item-and-identifier"],
    gapNote:
      "Credited only for the one pinned profile revision and its independent offline verifier, on a client-token detail read the target served. Needs the mapping item to name a delivered item by local id, a conforming control, and a profile fixture that can substitute the referenced item and the attester's record identifier. Other types, owner reads and absolute-URI naming are unobserved.",
  },
  {
    clauseId: "4.7-9",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "If a client cannot verify a binding, directly or through a composed chain, the item attests only detached field values, and the client MUST NOT infer from it where the record came from.",
    specAnchor: "#record-evidence",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Composed-chain and other failed-binding inputs are further instances of the same no-inference duty.",
      },
    },
    caseIds: ["4.7-9/unverifiable-binding-supplies-no-provenance"],
    gapNote:
      "Observes a failed direct binding and an unrecognized type on one record read. Composed resource_server mapping chains (missing or unverifiable mapping item, untrusted mapping attester) and conclusions beyond the application's reported provenance evidence ids remain unobserved.",
  },
  {
    clauseId: "4.7-10",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "Core defines no member that states that an item is verified, and a client MUST NOT treat delivery as verification.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other self-assertion forms are further instances of the same not-verified duty.",
      },
    },
    caseIds: ["4.7-10/delivered-evidence-is-not-verification"],
    gapNote:
      "Observes a self-asserted verification member on items that do not verify, against a verified control. Other self-assertions (a different member name, an absent proof) and client-side quarantine policy remain unobserved.",
  },
  {
    clauseId: "4.7-11",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "References.** A resource server MUST NOT deliver an item whose local `refs` entries do not all name items delivered in the same array.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same local-refs rule on owner reads." },
    },
    caseIds: ["RS-28/served-evidence-stays-inside-record-envelope"],
    gapNote:
      "Inspects evidence on client-token list and detail reads. Seed profile-supported evidence on owner reads to assess that context.",
  },
  {
    clauseId: "4.7-12",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT retrieve the URI unless the profile defines retrieval, access control, and integrity binding for it.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other URI references without a profile definition repeat the same no-retrieval duty.",
      },
    },
    caseIds: ["4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition"],
    gapNote:
      "Observes that no request reaches an absolute URI named in refs of an item whose type the application has no profile for. The branch where a supported profile defines authenticated, integrity-bound retrieval, and URIs under other members, remain unobserved.",
  },
  {
    clauseId: "4.7-13",
    requirementIds: ["RS-30"],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST include R in every client record projection.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same required-R floor on the evidence projection." },
    },
    caseIds: [
      "RS-30/sparse-fieldset-preserves-frozen-required-data",
      "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
    ],
    gapNote:
      "Observes the floor in sparse list, single-record and opening and resumed sync reads. Evidence projection is unobserved.",
  },
  {
    clauseId: "4.7-14",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "For an explicit request field set Q, the RS MUST validate request syntax, resolve the active grant, and authorize the stream before comparing Q with G.",
    specAnchor: "#record-evidence",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "Client exchange: send a malformed fields value, a read on an inactive grant, and an unauthorized stream, and see which refusal returns before the field check.",
      },
    },
    caseIds: ["RS-32/field-denial-precedes-source-schema-and-record-reads"],
    gapNote:
      "The trace checks the successful prerequisite decisions for an ordinary consented list denial. Syntax refusal, inactive grants, and unauthorized stream branches require separate receipts.",
  },
  {
    clauseId: "4.7-15",
    requirementIds: ["RS-31", "RS-32"],
    level: "must",
    role: ["resource-server"],
    text: "If Q is not a subset of G, the RS MUST reject the whole read with HTTP 403 `field_not_granted` before any source-schema or record-data lookup.",
    specAnchor: "#record-evidence",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "The order of source-schema and record lookups is internal; the implementer must instrument both lookup boundaries.",
      },
    },
    caseIds: [
      "RS-31/mixed-fieldset-refuses-the-whole-read",
      "RS-32/field-denial-precedes-source-schema-and-record-reads",
    ],
    gapNote:
      "The HTTP case checks the refusal independently of the trace. Instrument both lookup boundaries on the target to check the ordering. Other read surfaces are unobserved.",
  },
  {
    clauseId: "4.7-16",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "It MUST return no records.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same whole-read refusal for mixed fieldsets on other read surfaces.",
      },
    },
    caseIds: ["RS-31/mixed-fieldset-refuses-the-whole-read"],
    gapNote: "Checks refusal of a mixed fieldset on a list read.",
  },
  {
    clauseId: "4.7-17",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The error's `param` MUST be `fields`, and its message MUST name exactly the field names in Q that are absent from G.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same exact-field message rule for other denied sets." },
    },
    caseIds: ["RS-31/mixed-fieldset-refuses-the-whole-read"],
    gapNote:
      "Requires exactly the denied generated field identifiers in the message. Free-form prose does not expose a general list of all referenced field names.",
  },
  {
    clauseId: "4.7-18",
    requirementIds: ["RS-32"],
    level: "must",
    role: ["resource-server"],
    text: "For the same well-formed request and grant, the response MUST be identical whether one of those names exists in the current source schema or not.",
    specAnchor: "#record-evidence",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same identical-response check with other names and comparison granularity.",
      },
    },
    caseIds: ["RS-32/staged-current-schema-does-not-affect-denial"],
    gapNote:
      "Compares the fetch-visible headers and parsed body apart from per-request correlation: the reply-equality duty, RS-32a, not the lookup-order duty, RS-32b. Raw wire framing and exact JSON whitespace are unobserved.",
  },
  {
    clauseId: "4.7-19",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST apply this projection to record `data` and evidence.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "RS-30/sparse-fieldset-preserves-frozen-required-data",
      "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
    ],
  },
  {
    clauseId: "4.7-20",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "For a client-token read, the RS MUST NOT add a field outside the granted field set.",
    specAnchor: "#record-evidence",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same no-extra-field rule for request-time fields and expanded relations.",
      },
    },
    caseIds: ["RS-2/field-projection-not-exceeded"],
    gapNote:
      "The case reads a field-narrowed grant and checks that no returned record carries a field outside the grant's allowlist. It does not exercise a request-time `fields` selection or an `expand`ed relation.",
  },
  {
    clauseId: "4.7-21",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST NOT fabricate its value.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "RS-30/missing-frozen-field-remains-absent-and-stored-null-remains-null",
      "RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null",
    ],
  },
  {
    clauseId: "4.7-22",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST continue to determine client-token eligibility using the grant-authorized projection defined in [Incremental sync](#incremental-sync).",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same eligibility-projection rule in other query contexts." },
    },
    caseIds: ["RS-30/sparse-sync-eligibility-uses-frozen-granted-fields"],
    gapNote:
      "Uses a client record whose granted omitted field changes without widening the delivered projection. Other query contexts are unobserved.",
  },
  {
    clauseId: "4.7-23",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST preserve the grant and request-field bindings of page cursors and sync tokens.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same cursor and token binding with other grants and field selections.",
      },
    },
    caseIds: [
      "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
      "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
    ],
    gapNote:
      "Checks client page cursor and sync checkpoint binding to independent grants and sparse field selections. The cases use one disposable fixture and a limited set of field selections.",
  },
  {
    clauseId: "4.7-24",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "No widening.** Evidence MUST NOT reveal anything outside the effective projection.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "Black-box comparison: count served evidence items and compare proof inputs across two reads under different grants.",
      },
    },
    caseIds: ["RS-28/served-evidence-stays-inside-record-envelope"],
    gapNote:
      "Checks that covers pointers name only present served data. Inspect proof inputs, references, item counts and cross-read changes under the evidence profile to establish the rest of no widening.",
  },
  {
    clauseId: "4.7-25",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT reveal a value, field name, or subject identifier other than one already disclosed to this caller.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Opaque or derived leaks depend on derivation rules the profile publisher must state; other callers are the same duty.",
      },
    },
    caseIds: ["RS-28/evidence-disclosure-is-stable-across-hidden-only-change"],
    gapNote:
      "Checks unique withheld markers in a controlled nonempty series. Opaque or derived leaks, other callers and other evidence types require their registered profiles.",
  },
  {
    clauseId: "4.7-26",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT reveal any fact about hidden data, such as whether a hidden value changed or how many hidden fields or records exist.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "Black-box exchange: add a hidden record or field and compare evidence item count and response timing with a control.",
      },
    },
    caseIds: ["RS-28/evidence-disclosure-is-stable-across-hidden-only-change"],
    gapNote:
      "Compares stable data and evidence before and after a hidden edit, with unchanged and visible controls. Count and timing signals across other deployments and probabilistic proofs remain unobserved.",
  },
  {
    clauseId: "4.7-27",
    requirementIds: ["RS-28"],
    level: "may",
    role: ["resource-server"],
    text: "A resource server MAY decide per record whether to deliver an item only when that decision is independent of hidden data.",
    specAnchor: "#record-evidence",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same hidden-independence check with other hidden inputs and probabilistic delivery.",
      },
    },
    caseIds: ["RS-28/evidence-disclosure-is-stable-across-hidden-only-change"],
    gapNote:
      "Checks whether an isolated hidden edit changes the presence or number of claims in a stable evidence series. Other hidden inputs and probabilistic delivery require their profile controls.",
  },
  {
    clauseId: "4.7-28",
    requirementIds: ["RS-28"],
    level: "must",
    role: ["resource-server", "client", "profile-publisher"],
    text: "Delivery.** A resource server MUST NOT deliver an evidence item unless all of these conditions are true: [...] The resource server implements the item's type, including the verification and disclosure rules of its profile. [...] The resource server has checked that the proof is valid over the served values of the covered fields, in the canonical form that the profile defines. It has also checked that the proof authenticates the item's `type`, the `attester` identity and role, and each `covers` pointer together with the served value it names. A profile's verification procedure MUST authenticate all of these, and clients MUST check them. [...] The item's record binding verifies for this caller, directly or through a composed chain. [...] The resource server has checked that the item satisfies the no-widening rule for this response.",
    specAnchor: "#record-evidence",
    applicability: "the deployment serves or consumes evidence under a defining profile",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Attester trust and every canonical proof input must be stated by the profile publisher and the implementer.",
      },
      client: {
        scope: "statement",
        reason:
          "Trust in each attester and the profile's verification rules must be stated by the implementer and publisher.",
      },
      "profile-publisher": {
        scope: "statement",
        reason:
          "The profile publisher supplies evidence for its attester trust, canonical proof inputs and verification rules.",
      },
    },
    caseIds: [
      "RS-28/served-evidence-stays-inside-record-envelope",
      "4.7-3/proof-covers-refs",
      "4.7-8/mapping-proof-authenticates-referenced-item-and-identifier",
      "4.7-9/unverifiable-binding-supplies-no-provenance",
      "4.7-10/delivered-evidence-is-not-verification",
    ],
    gapNote:
      "Checks disclosed field pointers and observed reference bindings on served records. Client cases check reliance on selected evidence. Remaining conditions include trust in each attester, every canonical proof input and no-widening decisions across all supported types. The profile publisher supplies separate evidence for its verification rules.",
  },
  {
    clauseId: "4.7-29",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "A resource server MUST NOT pass through an item that it cannot check, and MUST NOT mark an item as verified or unverified.",
    specAnchor: "#record-evidence",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "Black-box exchange: submit an item whose proof cannot be checked through the evidence input and see whether it is delivered and marked.",
      },
    },
    caseIds: ["RS-28/served-evidence-stays-inside-record-envelope"],
    gapNote:
      "Checks the closed item shape for verification markers. Submit an independently invalid proof through the deployment evidence input to observe whether the RS passes it through.",
  },
  {
    clauseId: "4.7-30",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "Profiles.** An evidence profile MUST define: [...] the canonical form that its proof covers; [...] how it meets the no-widening rule across reads, for example by reusing an item while the canonical covered values and the binding context are unchanged, and by replacing or omitting the item when validity, expiry, or revocation requires it; [...] any structure shared across records, such as a signed tree head, and how that structure meets the no-widening rule; [...] how it prevents clients from linking the same subject or record beyond what the served data already reveals; [...] whether and how an item discloses raw inputs of a derived field without widening the disclosure; [...] whether it can cover a `blob_ref` or `resource_ref` field, which the resource server rewrites at read time; [...] its holder binding and validity semantics, such as expiry and revocation; [...] whether it supports owner reads.",
    specAnchor: "#record-evidence",
    applicability: "a profile defines an evidence type",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "4.7-31",
    requirementIds: ["CL-16"],
    level: "must",
    role: ["client"],
    text: "Unknown types and roles.** A client MUST ignore an item whose `type` it does not implement or whose `attester.role` it does not recognize.",
    specAnchor: "#record-evidence",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other profiles and readers are further instances of the same ignore-unknown duty.",
      },
    },
    caseIds: ["CL-16/ignores-unknown-evidence-type-and-role"],
    gapNote:
      "Requires a supported evidence profile with independently prepared type and role controls. Other profiles, readers without positive verification controls and other application sinks remain unobserved.",
  },
  {
    clauseId: "4.8-1",
    requirementIds: [],
    level: "should",
    role: ["source-declaration"],
    text: "Connector authors SHOULD use these names when the platform provides them, rather than inventing platform-specific names.",
    specAnchor: "#timestamps",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "4.10-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "`mime_type` MUST be a valid IANA media type (see [IANA Media Types](https://www.iana.org/assignments/media-types/)).",
    specAnchor: "#binary-data-blobref",
    applicability: "a served record carries a `blob_ref`",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason:
          "Same media-type validity check on other records; registry lookup is a stricter instance of the same check.",
      },
    },
    caseIds: ["RS-1/blob-ref-mime-type-valid"],
    gapNote:
      "The value lives in a record's `data.blob_ref`, so the case reads served records for the blob fixture's grant. It judges media-type STRUCTURE only: a registered top-level type or a well-formed `x-` token, a `/`, and a subtype made of RFC 6838 restricted-name characters (parameters are not validated). It does not consult the live IANA registry, so a well-formed but unregistered subtype passes, and it observes only the records that fixture exposes. A `mime_type` that is present but not a string fails; a `blob_ref` with no `mime_type` skips. No Section 9 item covers it, so `requirementIds` stays empty; the case is filed under RS-1 because the blob fixture is its surface.",
  },
  {
    clauseId: "4.11-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "For a client token, the target MUST pass every constraint of the same grant for the target stream: instance, `resources`, time constraint, and field access to the target's key.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same constraint check for other instance, resource, time and key variants.",
      },
    },
    caseIds: ["RS-2/lookup-under-independent-stream-grants", "RS-23/client-resource-ref-resolves-or-redacts-in-place"],
    gapNote:
      "Covers same-source detail references for adapter-supplied restricted grant variants. Seed one allowed target and vary instance, resource, time and key access individually for complete coverage.",
  },
  {
    clauseId: "4.11-2",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "For an owner token, the target MUST fall within its subject, source, connection, and operation scope; no client grant is required or synthesized.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Internal grant synthesis is not visible in an exchange; the implementer must state the owner-scope authorization path.",
      },
    },
    caseIds: ["RS-23/owner-scope-controls-target-resolution-without-client-grant"],
    gapNote:
      "Compares an allowed owner scope with one excluding the target, with direct readbacks for both. Each scope dimension and internal grant synthesis require separate deployment observations.",
  },
  {
    clauseId: "4.11-3",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "A client MUST accept a redacted form wherever a `resource_ref` can appear, and MUST treat it as a reference that it cannot follow.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason:
          "The automatic read path does not observe an application explicitly attempting to follow the redacted reference.",
      },
    },
    caseIds: ["4.11-3/accepts-redacted-reference-in-place"],
    gapNote:
      "Observes acceptance and automatic target reads on a top-level reference in a list result. Explicit follow actions, other placements and detail reads remain unobserved.",
  },
  {
    clauseId: "4.11-4",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST evaluate each reference and its target at each horizon where the referring record is visible.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same per-horizon reference check in owner contexts." },
    },
    caseIds: ["RS-23/redacted-reference-redelivered-after-target-deletion"],
    gapNote:
      "Shows client horizon and post-first-page deletion behavior for one target. Owner and other authorization constraints require separate fixtures.",
  },
  {
    clauseId: "4.11-5",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "It MUST return the referring record when this projection changes, even if the referring record's stored fields do not.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same redelivery rule for other causes of projection change." },
    },
    caseIds: ["RS-23/redacted-reference-redelivered-after-target-deletion"],
    gapNote: "Shows a referring record redelivered when only deletion of its target changes the projection.",
  },
  {
    clauseId: "4.11-6",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "If a target is deleted after the first page, later pages MUST redact references to it.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same redaction on later pages in owner contexts." },
    },
    caseIds: ["RS-23/redacted-reference-redelivered-after-target-deletion"],
    gapNote: "Exercises a client page with a target deleted after the first page. Owner-token contexts are unobserved.",
  },
  {
    clauseId: "4.11-7",
    requirementIds: ["RS-23"],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST record each referring record that the session serves with a reference redacted for this reason.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Recording of redacted references for replay is internal; the implementer must state how the redaction effect is retained.",
      },
    },
    caseIds: ["RS-23/redacted-reference-redelivered-after-target-deletion"],
    gapNote:
      "Observes replay after restoration to the original projection, which requires retaining the effect of the redaction. Internal storage is unobserved.",
  },
  {
    clauseId: "4.11-8",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The next session under the same grant and query context MUST return each such record that is visible at its horizon, projected as of that horizon, even if its projection is the same at both horizons.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same exception-redelivery in other client contexts." },
    },
    caseIds: ["RS-23/redacted-reference-redelivered-after-target-deletion"],
    gapNote: "Exercises the redaction exception in one client context with a restored target.",
  },
  {
    clauseId: "4.11-9",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST retain the target, dependency, and redaction history needed for this evaluation, or return 410 `cursor_expired`.",
    specAnchor: "#cross-stream-references-resourceref",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same retained-history or 410 check for other dependency and redaction histories.",
      },
    },
    caseIds: ["RS-23/missing-reference-history-expires-the-original-checkpoint"],
    gapNote:
      "Observes one original checkpoint after independently removing its target dependency history, with a fresh control. Other unavailable dependency and redaction histories remain unobserved.",
  },
];

// Clause inventory for Core section 5 (5. Source Declaration).
const SECTION_5: readonly ClauseEntry[] = [
  {
    clauseId: "5.3-1",
    requirementIds: ["AS-16"],
    level: "must",
    role: ["authorization-server"],
    text: "The authorization server MUST treat `publisher.id` as authenticated only where an accepted channel or configured mapping binds that publisher to the declaration; absent that binding it MUST NOT support source acceptance, redirect policy, attribution, or any other trust decision.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "What the AS treated as authenticated is an internal trust decision; from outside, an accepted and a rejected declaration differ only by whether consent proceeded, which does not discriminate this clause.",
  },
  {
    clauseId: "5.3-2",
    externalCheckIds: ["default-language-with-maps"],
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: "It is REQUIRED when any display value is a language map.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.3-3",
    externalCheckIds: ["declared-key-and-cursor-fields"],
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: "`primary_key` and `cursor_field` MUST reference fields declared here.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
    gapNote:
      "The Source runner checks both references in the pinned declaration. The AS admission probe separately observes refusal of an undeclared cursor field.",
  },
  {
    clauseId: "5.3-4",
    requirementIds: ["AS-13"],
    level: "must",
    role: ["authorization-server"],
    text: "For client reads, the AS MUST freeze it as `sort_field` when its schema format is `date` or `date-time` and the grant includes it.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "an issued grant includes the declared date or date-time cursor field",
    observable: "adapter-observed",
    caseIds: ["AS-13/freeze-included-temporal-cursor-field"],
  },
  {
    clauseId: "5.3-5",
    externalCheckIds: ["declared-consent-time-field"],
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: "MUST reference a top-level field declared in the schema with format `date` or `date-time` (see [consent_time_field](#consent-time-field)).",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "the stream declares `consent_time_field`",
    observable: "declaration-static",
    caseIds: [],
    gapNote:
      "The Source runner checks the named top-level field in the pinned declaration. AS refusal is observed separately under 5.6-3.",
  },
  {
    clauseId: "5.3-6",
    requirementIds: ["AS-27"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a non-boolean value.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "always",
    observable: "declaration-static",
    caseIds: ["AS-27/nonboolean-consent-period-flag-refused"],
  },
  {
    clauseId: "5.3-7",
    requirementIds: ["AS-2"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject grants that request `time_range` on a stream without a `consent_time_field`, or that request an unsupported selection parameter.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "the adapter established owner-independent public source capabilities",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Refusing an unsupported selection parameter is a separate duty; a selection request naming an unknown parameter must be refused.",
      },
    },
    caseIds: [
      "AS-2/time-range-without-consent-time-field-refused",
      "AS-2/time-range-refused-where-only-a-cursor-field-is-declared",
    ],
    gapNote:
      "Checks public temporal capability, including a stream that declares only cursor_field. Other selection parameters and private declaration eligibility are unobserved here.",
  },
  {
    clauseId: "5.3-8",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "source-declaration"],
    text: "If `$schema` is present, it MUST equal `https://json-schema.org/draft/2020-12/schema`. This dialect choice does not by itself guarantee identical validator behavior. The AS MUST meta-validate each embedded stream schema before accepting the declaration. Embedded `$ref` and `$dynamicRef` values MUST be local fragment references. A declaration MUST NOT make consent interpretation depend on a mutable remote schema.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "always",
    observable: "declaration-static",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other metaschema violations and reference positions are other instances of the same admission duty.",
      },
      "source-declaration": {
        scope: "distinct",
        reason: "Check the source declaration itself for the embedded schema dialect and prohibited references.",
      },
    },
    caseIds: ["AS-16/embedded-schema-remote-reference-refused", "5.3-8/invalid-embedded-schema-refused"],
    gapNote:
      "AS admission samples the dialect, six metaschema violations, local fragment references, absolute and relative-document $ref, and remote $dynamicRef. Other metaschema violations and schema positions for references remain unobserved. The Source runner checks its pinned declaration separately.",
  },
  {
    clauseId: "5.3-9",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a declaration whose root `required` array names a field not declared in the root `properties` object.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "always",
    observable: "declaration-static",
    caseIds: ["5.3-9/undeclared-root-required-field-refused"],
  },
  {
    clauseId: "5.3-10",
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: "A publisher MUST list a top-level field in the root `required` array if the field must be included in every disclosed record.",
    specAnchor: "#sourcedeclaration-fields",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    statementSlotIds: ["5.3-10"],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "5.4-1",
    requirementIds: [],
    level: "may",
    role: ["source-declaration"],
    text: "Streams MAY include a `display` object with human-readable metadata for the consent UI.",
    specAnchor: "#stream-display",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.4-2",
    requirementIds: ["AS-7"],
    level: "should",
    role: ["authorization-server"],
    text: "If absent, the AS SHOULD display `streams[].description` or fall back to the stream name.",
    specAnchor: "#stream-display",
    applicability: "the declaration omits `display.label`",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "Consent-surface rendering is not observable over HTTP; a case could only assert on a deployment's HTML, which tests the deployment rather than the protocol.",
  },
  {
    clauseId: "5.4-3",
    requirementIds: ["AS-7"],
    level: "may",
    role: ["authorization-server"],
    text: "If absent, the AS MAY generate a description from the stream schema, or display no detail.",
    specAnchor: "#stream-display",
    applicability: "the declaration omits `display.detail`",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "5.4-4",
    requirementIds: [],
    level: "must",
    role: ["source-declaration", "authorization-server"],
    text: "Each key MUST name a top-level field declared in `streams[].schema`, and the AS MUST reject a declaration with any other key.",
    specAnchor: "#stream-display",
    applicability: "always",
    observable: "declaration-static",
    caseIds: ["5.4-4/undeclared-display-field-key-refused"],
    gapNote:
      "The admission case observes AS refusal. The Source runner checks all display field keys in the pinned declaration.",
  },
  {
    clauseId: "5.4-5",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "The requesting client MUST NOT override or supplement these descriptions in the selection request.",
    specAnchor: "#stream-display",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other selection shapes repeat the same no-override duty." },
    },
    caseIds: ["5.4-5/client-does-not-override-display-descriptions"],
    gapNote:
      "Observes an ordinary fixture selection through a loopback code flow. Other supported selection shapes and binding-specific display surfaces remain unobserved.",
  },
  {
    clauseId: "5.5-1",
    externalCheckIds: ["language-tag-syntax"],
    requirementIds: ["AS-22"],
    level: "must",
    role: ["source-declaration"],
    text: "Each key of a language map MUST be a well-formed BCP 47 language tag.",
    specAnchor: "#display-text-languages",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.5-2",
    externalCheckIds: ["case-insensitive-language-key-uniqueness"],
    requirementIds: ["AS-22"],
    level: "must",
    role: ["source-declaration"],
    text: "Keys MUST be unique when compared without regard to case.",
    specAnchor: "#display-text-languages",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.5-3",
    externalCheckIds: ["nonempty-language-maps-and-values"],
    requirementIds: ["AS-22"],
    level: "must",
    role: ["source-declaration"],
    text: "Each value MUST be a non-empty string, and a map MUST have at least one entry.",
    specAnchor: "#display-text-languages",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.5-4",
    requirementIds: ["AS-22"],
    level: "must",
    role: ["source-declaration"],
    text: "The publisher MUST make every version of one value state the same meaning: a language map carries translations, not different descriptions.",
    specAnchor: "#display-text-languages",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    statementSlotIds: ["5.5-4"],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "5.5-5",
    requirementIds: ["AS-22"],
    level: "must",
    role: ["authorization-server"],
    text: "Otherwise the declaration does not state its language, and the AS MUST NOT assume one.",
    specAnchor: "#display-text-languages",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other members and surfaces are other instances of the same no-assumed-language rule.",
      },
    },
    caseIds: ["AS-22/untagged-declaration-label"],
    gapNote:
      "Observes the language attributed to one plain declaration label on final review. Other members and surfaces remain unobserved.",
  },
  {
    clauseId: "5.5-6",
    externalCheckIds: ["each-map-includes-default-language"],
    requirementIds: ["AS-22"],
    level: "must",
    role: ["source-declaration"],
    text: "When any display value is a language map, `display.default_language` MUST be present, and every language map MUST have a key that matches it without regard to case.",
    specAnchor: "#display-text-languages",
    applicability: "the condition the clause states holds",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.5-7",
    requirementIds: ["AS-22"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a declaration that breaks a structural or language-tag rule in this section.",
    specAnchor: "#display-text-languages",
    applicability: "always",
    observable: "declaration-static",
    caseIds: ["AS-22/invalid-declaration-locale-refused"],
  },
  {
    clauseId: "5.6-1",
    requirementIds: ["RS-33"],
    level: "must",
    role: ["source-declaration"],
    text: "The `consent_time_field` may be the same field as `cursor_field`, but they serve different purposes and MUST be declared separately: [...] `cursor_field` selects ordinary list order; a client grant uses it only when frozen as `sort_field`. `changes_since` uses a separate RS change-order position. [...] `consent_time_field` governs consent-time filtering (which records fall within the authorized time window).",
    specAnchor: "#consent-time-field",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
    gapNote:
      "The Source check covers the separate declaration members. Source validation does not establish how an AS or RS uses them. AS sort-field issuance is observed under 5.3-4.",
  },
  {
    clauseId: "5.6-2",
    externalCheckIds: ["declared-consent-time-format"],
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: "A `consent_time_field` MUST be a top-level field whose schema declares format `date` (RFC 3339 `full-date`) or `date-time` (RFC 3339 `date-time`, which always has an offset).",
    specAnchor: "#consent-time-field",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.6-3",
    requirementIds: ["AS-27"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a declaration that names an ineligible `consent_time_field`; a publisher may omit the field to offer the stream without time-range selection.",
    specAnchor: "#consent-time-field",
    applicability: "always",
    observable: "declaration-static",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other type and format interactions are other instances of the same field-eligibility rule.",
      },
    },
    caseIds: ["AS-16/consent-time-field-not-declared-in-schema-refused", "AS-27/nonstring-consent-time-field-refused"],
    gapNote:
      "Covers undeclared and nested fields, absent format and format time, and numeric types with a date annotation. Accepts nullable date and date-time controls. Type and format interactions through schema applicators are unobserved.",
  },
  {
    clauseId: "5.6-4",
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: "A stream whose records can do this MUST declare `consent_time_content_may_exceed: true`.",
    specAnchor: "#consent-time-field",
    applicability: "a source's period or summary records can include data outside their own consent-time value",
    observable: "adapter-observed",
    caseIds: ["5.6-4/captured-period-content-matches-the-declaration-flag"],
    partial: {
      "source-declaration": {
        scope: "sample",
        reason:
          "Compares observed outside-time constituents of a matched synthetic period record with the published declaration.",
      },
    },
    gapNote:
      "The flag alone cannot establish content. A deciding sample needs a completed owner record response, independent producer dates for the same record and matching declaration revision. Other streams and period semantics remain unobserved.",
  },
  {
    clauseId: "5.6-5",
    requirementIds: ["AS-28"],
    level: "must",
    role: ["authorization-server"],
    text: "For a time-bounded grant on such a stream, the AS MUST tell the owner that matched records can contain data from outside the bounds, and say what the matched value is.",
    specAnchor: "#consent-time-field",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Alternative wording and other period shapes are other instances of the same boundary disclosure.",
      },
    },
    caseIds: ["AS-28/period-review-explains-content-beyond-the-bound"],
    gapNote:
      "Checks one whole-period date window for the exact inclusive start, exclusive end, matched day, and wider contents. Alternative language and other period shapes need review.",
  },
  {
    clauseId: "5.6-6",
    requirementIds: ["AS-28"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT present such a grant as limited to data inside the bounds.",
    specAnchor: "#consent-time-field",
    applicability: "final review covers a time-bounded period stream with the wider-content flag",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other presentations of the same no-inside-only claim are other instances, judged by reading the wording.",
      },
    },
    caseIds: ["AS-28/period-review-explains-content-beyond-the-bound"],
    gapNote:
      "The captured period review detects controlled claims that all contents are inside the dates. Other presentations and equivalent language need review.",
  },
  {
    clauseId: "5.6-7",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: "The `consent_time_field` MUST be rendered in human-readable consent UX, with the declared meaning of the field.",
    specAnchor: "#consent-time-field",
    applicability: "the grant carries a `time_constraint`",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Localized wording is another instance of the same field-meaning disclosure.",
      },
    },
    caseIds: [
      "AS-7/owner-review-shows-declared-budget-date-meaning",
      "AS-28/instant-review-and-artifact-preserve-exact-boundaries",
    ],
    gapNote:
      "Checks declared meanings for an owner-entered date and a source-recorded event instant, plus controlled source-date wording when the date has no declared meaning. Equivalent or localized wording still needs review.",
  },
  {
    clauseId: "5.6-8",
    requirementIds: ["AS-28"],
    level: "may",
    role: ["authorization-server"],
    text: 'The AS MAY show a relative label, such as "last 90 days", only if the AS has verified that the label is true for that stream\'s exact bounds.',
    specAnchor: "#consent-time-field",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "Whether a relative label is true against the AS clock is internal; the AS must state how it verifies relative labels.",
      },
    },
    caseIds: ["AS-28/instant-review-and-artifact-preserve-exact-boundaries"],
    gapNote:
      "Rejects tested relative labels for one fixed one-nanosecond window. Other wording and verification of a correct relative label against the AS clock need separate evidence.",
  },
  {
    clauseId: "5.6-9",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: 'For a `date` field, the consent text MUST state whose day the value is, as the field\'s declared meaning describes it: for example "the day Oura assigns, in your local time" or "the budget date you entered in YNAB".',
    specAnchor: "#consent-time-field",
    applicability: "final review displays a time-bounded grant using a date field",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Localized wording and its comprehensibility are other instances of the same date-meaning disclosure.",
      },
    },
    caseIds: ["AS-7/owner-review-shows-declared-budget-date-meaning"],
    gapNote:
      "Checks the declared owner-entered date meaning and a controlled source-date fallback when the date has no declared meaning. Equivalent localized wording and its comprehensibility need human review.",
  },
  {
    clauseId: "5.6-10",
    requirementIds: ["AS-28"],
    level: "must",
    role: ["authorization-server"],
    text: "A `continuous` grant with `since` and no `until` MUST be described as covering records since that bound, including new records as they arrive.",
    specAnchor: "#consent-time-field",
    applicability: "final review displays a continuous grant with since and no until",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other valid wording is another instance of the same fixed-start disclosure.",
      },
    },
    caseIds: ["AS-28/continuous-review-explains-fixed-start-and-movement"],
    gapNote:
      "Checks a fixed start and inclusion of future arrivals on a captured since-only date window. Other valid wording needs review.",
  },
  {
    clauseId: "5.6-11",
    requirementIds: ["AS-28"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT be described as a rolling window.",
    specAnchor: "#consent-time-field",
    applicability: "final review displays a continuous grant with since and no until",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other presentations of the same rolling-window claim are other instances.",
      },
    },
    caseIds: ["AS-28/continuous-review-explains-fixed-start-and-movement"],
    gapNote:
      "The captured since-only review detects a controlled rolling-window claim. Other presentations and equivalent language need review.",
  },
  {
    clauseId: "5.6-12",
    requirementIds: ["AS-28"],
    level: "must",
    role: ["authorization-server"],
    text: "For a `continuous` grant, the AS MUST tell the owner that the client can see records leave the window when their time values change (see [Time constraint semantics](#time-constraint-semantics)).",
    specAnchor: "#consent-time-field",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other temporal formats and languages are other instances of the same movement disclosure.",
      },
    },
    caseIds: [
      "AS-28/period-review-explains-content-beyond-the-bound",
      "AS-28/continuous-review-explains-fixed-start-and-movement",
    ],
    gapNote:
      "Checks bounded and since-only date reviews describing changed record dates. Other temporal formats and alternate language need review.",
  },
  {
    clauseId: "5.6-13",
    requirementIds: [],
    level: "should",
    role: ["authorization-server"],
    text: "If the field's schema allows null, the AS SHOULD tell the owner that records without a value are not included.",
    specAnchor: "#consent-time-field",
    applicability: "the condition the clause states holds",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.8-1",
    requirementIds: [],
    level: "may",
    role: ["source-declaration"],
    text: "Declaration publishers MAY suggest views.",
    specAnchor: "#views",
    applicability: "always",
    observable: "declaration-static",
    caseIds: [],
  },
  {
    clauseId: "5.8-2",
    requirementIds: ["AS-12"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT define a view that includes fields absent from the retained SourceDeclaration schema for the relevant stream.",
    specAnchor: "#views",
    applicability: "the AS supports views",
    observable: "black-box-http",
    caseIds: ["AS-12/view-within-declared-schema"],
  },
  {
    clauseId: "5.8-3",
    requirementIds: ["AS-13"],
    level: "must",
    role: ["authorization-server"],
    text: "Grants are bound to the resolved field set at issuance time: `fields` in the `StreamGrant` is authoritative, not the view name. View evolution (adding new fields to a view) never silently widens existing grants. Re-consent is required before a client can access new fields, even if those fields are subsequently added to a named view the client already has a grant for.",
    specAnchor: "#views",
    applicability: "the AS supports views",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "The re-consent refusal for a newly added view field is a separate duty; a client holding an old grant reads the new field, expects refusal, then needs a fresh consent round trip.",
      },
    },
    caseIds: ["AS-13/view-evolution-does-not-widen-an-issued-grant"],
    gapNote:
      "Recorded as MUST-equivalent because Section 9 AS item 13 states it as one; the spec's own sentence here carries no RFC 2119 keyword, so the binding level is the conformance list's rather than this subsection's. The covering case exercises the field-widening half against a target whose view evolves after issuance; the re-consent half binds a consent flow the suite cannot drive.",
  },
  {
    clauseId: "5.8-4",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "resource-server", "client"],
    text: "Implementations MUST treat unrecognized view URIs as opaque identifiers.",
    specAnchor: "#views",
    applicability: "the AS supports views",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other treatments of unrecognized view URIs are other instances of the opaque-identifier rule.",
      },
      "resource-server": {
        scope: "distinct",
        reason:
          "Consent exchange: open the consent screen for an unrecognized view URI and read how the view string is displayed.",
      },
      client: { scope: "distinct", reason: "An AS consent page showing an unrecognized view URI as an opaque string." },
    },
    caseIds: [
      "AS-13/unrecognized-view-uri-treated-as-opaque",
      "RS-14/owner-view-uri-is-opaque",
      "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier",
    ],
    gapNote:
      "The AS case refuses an unrecognized view URI at issuance. The RS case reads as an owner with a URI that contains a published view id and requires a refusal while the published id is served. Core fixes no error code for an unknown view, so any 4xx counts there. The client case gives the application a selection that names a view by an arbitrary URI-like string and requires the captured authorization request (query, form or pushed request) to carry exactly that string; the fixture approves any view string, so no 4xx decides it. A client that cannot select by view, refuses an identifier or sends no view is unresolved, and request objects or other shapes the fixture cannot read are not covered. How an AS or RS treats an unrecognized view beyond refusal, such as in consent display, is not observed.",
  },
  {
    clauseId: "5.10-1",
    requirementIds: ["CL-1"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT introduce a new source authority or declaration URI during authorization.",
    specAnchor: "#declaration-acceptance",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other client entry points repeat the same no-new-source duty." },
    },
    caseIds: ["CL-1/authorization-request-names-only-the-accepted-source"],
    gapNote:
      "Checks the authorization requests one fixture client sends for the source it was given: source members, detail members and request parameters. Other client entry points and client-chosen source identifiers are unobserved.",
  },
  {
    clauseId: "5.10-2",
    requirementIds: ["AS-16"],
    level: "must",
    role: ["authorization-server"],
    text: "For a `provider_native` source, `source.id` MUST be identical to the protected-resource identifier the authorization server has already accepted for that resource. The authorization server MUST reject any mismatch before consent or grant issuance.",
    specAnchor: "#declaration-acceptance",
    applicability: "the source kind is `provider_native`",
    observable: "black-box-http",
    caseIds: ["AS-16/provider-native-source-id-mismatch-refused"],
  },
  {
    clauseId: "5.10-3",
    requirementIds: ["AS-16"],
    level: "must",
    role: ["authorization-server"],
    text: "Without such a binding, the authorization server MUST NOT rely on `publisher.id` for source acceptance, attribution, redirect policy, or any other trust decision.",
    specAnchor: "#declaration-acceptance",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "Restates 5.3-1 as an acceptance obligation; what the AS relied on internally is not observable from a request outcome.",
  },
  {
    clauseId: "5.10-4",
    requirementIds: ["AS-16"],
    level: "must",
    role: ["authorization-server"],
    text: "Different parsed content under an accepted key is equivocation: the authorization server MUST reject it and retain the previously accepted content, and MUST NOT infer ordering or freshness from `declaration_version`.",
    specAnchor: "#declaration-acceptance",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-16/declaration-equivocation-refused-and-prior-content-retained"],
  },
  {
    clauseId: "5.10-5",
    requirementIds: ["AS-16", "AS-48"],
    level: "must",
    role: ["authorization-server"],
    text: "When retrieving a declaration, the authorization server MUST use HTTPS without ambient credentials. It MUST validate every redirect target and the final URL against its accepted declaration pointer and network policy. It MUST reject a declaration that requires automatic retrieval of a remote schema, and MUST fail closed when any check fails.",
    specAnchor: "#declaration-acceptance",
    applicability: "the AS retrieves declarations over the network",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "TLS certificate validation is a separate HTTPS duty; a declaration fetch from a host presenting an invalid certificate must fail.",
      },
    },
    caseIds: ["AS-48/retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema"],
    gapNote:
      "Reads the AS's own retrieval audit for three synthetic pointers on a reserved host: URL scheme, credential headers, a policy decision before each connection, failure on an outside redirect and no remote schema retrieval. TLS validation and the connection-bound address check beyond the audit record are unobserved.",
  },
  {
    clauseId: "5.10-6",
    requirementIds: ["AS-16", "AS-48"],
    level: "must",
    role: ["authorization-server"],
    text: "The authorization server MUST validate the destination address against its network policy immediately before each connection attempt, including each redirect hop. It MUST connect only to an address from that validated result.",
    specAnchor: "#declaration-acceptance",
    applicability: "the AS retrieves declarations over the network",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Connecting only to the validated address is separate from the audit; a DNS fixture whose answer changes between the policy check and the connect must not be connected to.",
      },
    },
    caseIds: ["AS-48/each-connection-uses-an-address-from-its-own-fresh-policy-decision"],
    gapNote:
      "Compares each audited hop's recorded policy decision, its allowed addresses and the connection address and order, including later hops. It trusts the deployment's audit; it does not independently observe the socket.",
  },
  {
    clauseId: "5.10-7",
    requirementIds: ["AS-7", "AS-16", "AS-49"],
    level: "must",
    role: ["authorization-server"],
    text: "An authorization server MUST render declaration display values safely for the output context, by context-appropriate escaping, by sanitization, or by any construction that guarantees the value cannot be interpreted as markup, script, or a control sequence in that context.",
    specAnchor: "#declaration-acceptance",
    applicability: "always",
    observable: "adapter-observed",

    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The escaping construction used for each output sink is internal; the AS must state the construction per sink.",
      },
    },
    caseIds: ["AS-49/declaration-label-renders-as-data-in-each-sink"],
    gapNote:
      "Machine half only: compares visible text and structure of a declaration label holding ordinary text with literal delimiters and entity-looking aliases against a plain-text control, in each sink the fixture reports. Human review of the output construction and of every sink remains required.",
  },
  {
    clauseId: "5.10-8",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST render them safely under the same requirement.",
    specAnchor: "#declaration-acceptance",
    applicability: "always",
    observable: "adapter-observed",

    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The escaping construction used for client-authored values in each sink is internal; the AS must state it per sink.",
      },
    },
    caseIds: ["5.10-8/client-authored-values-render-as-data-in-each-sink"],
    gapNote:
      "Machine half only: the same inert comparison for client display name, purpose description and client claim in each reported sink. Human review of construction and of every sink, including link targets and unreported sinks, remains required.",
  },
  {
    clauseId: "5.10-9",
    requirementIds: ["AS-16", "RS-15"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Current declaration capabilities MUST NOT widen an issued grant.",
    specAnchor: "#declaration-acceptance",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other current capabilities (new fields, streams, instances, time fields) are other instances of the same no-widening duty.",
      },
      "resource-server": {
        scope: "sample",
        reason: "Same no-widening rule for other declaration capabilities such as new fields, streams and instances.",
      },
    },
    caseIds: [
      "RS-15/client-metadata-projection-closed",
      "AS-13/view-evolution-does-not-widen-an-issued-grant",
    ],
    gapNote:
      "The RS case checks the client metadata projection. The AS case keeps an issued grant fixed after a view gains a field. The required-field-floor change read through introspection and refresh (AS-51/separated-context-keeps-floor-after-declaration-change, AS-51/refresh-keeps-frozen-floor) needs a control Core 946 does not require and is not mapped here. Other current declaration capabilities (new fields, streams, instances, time fields) remain unobserved.",
  },
];

// Clause inventory for Core section 6 (6. Selection Request).
const SECTION_6: readonly ClauseEntry[] = [
  {
    clauseId: "6.0-1",
    requirementIds: ["AS-1"],
    level: "must",
    role: ["authorization-server"],
    text: "As RFC 9396 Section 5 requires, the AS MUST reject an authorization request with `invalid_authorization_details` when any object has a type the AS does not support or is invalid under its type's definition.",
    specAnchor: "#selection-request",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other supported detail types are other instances of the same invalid-detail rejection.",
      },
    },
    caseIds: ["AS-1/unsupported-detail-type", "6.6-6/unknown-detail-member"],
    gapNote:
      "Covers an unsupported detail and an invalid Core detail. Use the defining profile's public validation vectors for each other supported detail type.",
  },
  {
    clauseId: "6.1-1",
    requirementIds: ["AS-7"],
    level: "may",
    role: ["authorization-server"],
    text: "The AS MAY replace or augment inline values with locally registered metadata, validated binding metadata, validated software-statement metadata, or trust-registry metadata.",
    specAnchor: "#client-display",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "6.1-2",
    requirementIds: ["AS-7", "AS-50"],
    level: "must",
    role: ["authorization-server"],
    text: "a conforming authorization server MUST NOT reject a valid client ID metadata document solely because the client is not preregistered.",
    specAnchor: "#client-display",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-50/valid-url-hosted-client-identity-accepted", "AS-50/malformed-url-hosted-client-identity-refused"],
  },
  {
    clauseId: "6.1-3",
    requirementIds: [],
    level: "may",
    role: ["authorization-server"],
    text: "the server MAY still deny authorization, rate-limit the client, or require a registry-derived trust or admission result, under local policy and for any reason other than the absence of preregistration.",
    specAnchor: "#client-display",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.1-4",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: "For PDPP Core v0.1 interoperability, a conforming authorization server MUST accept a valid URL-hosted client identity unless local policy denies authorization.",
    specAnchor: "#client-display",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-50/valid-url-hosted-client-identity-accepted", "AS-50/malformed-url-hosted-client-identity-refused"],
  },
  {
    clauseId: "6.1-5",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST resolve requester identity metadata from the best available source. Source precedence is local registration or trust-registry metadata, then validated software-statement metadata if supported, then validated binding metadata, then inline `client_display`, then `client_id` fallback.",
    specAnchor: "#client-display",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Trust-registry and other metadata sources are other instances of the same name-precedence rule.",
      },
    },
    caseIds: ["AS-7/requester-label-follows-authorized-sources"],
    gapNote:
      "Exercises requester names from registration, validated binding, inline metadata and the fallback, plus software statements when configured. Other metadata members and trust registries remain unobserved.",
  },
  {
    clauseId: "6.1-6",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: "If the resolved metadata contains a display name, the AS MUST display it to the user during consent. If no display name is available, the AS MUST display `client_id` as the requester identity.",
    specAnchor: "#client-display",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other consent surfaces are other instances of the same name-fallback duty.",
      },
    },
    caseIds: ["AS-7/requester-label-follows-authorized-sources"],
    gapNote: "Checks displayed name and identifier fallback on one consent surface.",
  },
  {
    clauseId: "6.1-7",
    requirementIds: ["AS-7"],
    level: "should",
    role: ["authorization-server"],
    text: "If the resolved metadata contains `policy_uri` or `tos_uri`, the AS SHOULD present each during consent.",
    specAnchor: "#client-display",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "6.1-8",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "If it issues a grant, the corresponding field in `client.client_display` MUST contain the exact URI presented as text or as a link target; a URI not presented MUST be omitted from that field.",
    specAnchor: "#client-display",
    applicability: "the AS issues a grant and resolved metadata includes a policy or terms URI",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Registered, overridden and refresh identities are other instances of the same URI-binding duty.",
      },
    },
    caseIds: ["AS-7/reviewed-client-display-bindings-match-issued-links"],
    gapNote:
      "Checks an ordinary Core result against the captured displayed URI targets. Repeat for registered and locally overridden identities and refresh results.",
  },
  {
    clauseId: "6.1-9",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: 'If the server has a positive trust signal for the client (e.g., verified domain control, trust registry membership), it MUST render that status distinctly (e.g., a "verified" badge). If it has no positive trust signal, it MUST treat the client as unverified and SHOULD display an "unverified app" indicator.',
    specAnchor: "#client-display",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other trust signals are other instances of the same trust-display duty; owner perception is a judgment on that display.",
      },
    },
    caseIds: ["AS-7/positive-registry-trust-is-visible"],
    gapNote:
      "Observes the active and absent local registry signal on one review. Other trust signals and the distinction as perceived by owners need separate evidence.",
  },
  {
    clauseId: "6.1-10",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: 'The AS MAY treat verified domain control as a positive trust signal under obligation 4, and when it does it MUST name the verified domain rather than assert an unqualified verification (for example "Verified domain: example.com", not "Verified app"). [...] the AS MUST NOT present it as one.',
    specAnchor: "#client-display",
    applicability: "the AS treats verified domain control as a trust signal",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "Where domain verification is displayed, compare the stated domain in the requester row with the verified domain in the synthetic verification record.",
  },
  {
    clauseId: "6.1-11",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST treat `logo_uri` as untrusted content until it has been accepted under local policy. It MUST NOT fetch and render a client-supplied remote logo in the consent UI unless the client is verified or the asset has been proxied, cached, and approved under local policy. For unverified clients, the AS SHOULD generate a monogram from the resolved display name.",
    specAnchor: "#client-display",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Not fetching an unapproved client logo is a separate duty; the logo host of an unverified client with no approved asset must receive no request when the consent page loads.",
      },
    },
    caseIds: ["AS-7/consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved"],
    gapNote:
      "Compares renderer snapshots for an unverified client with no asset approval, an approved proxied copy and a verified client. The monogram is advisory. Other rendering surfaces and browser requests are unobserved.",
  },
  {
    clauseId: "6.1-12",
    requirementIds: ["AS-7"],
    level: "should",
    role: ["authorization-server"],
    text: "If neither resolved metadata nor inline `client_display` provides a display name, the consent UI SHOULD clearly indicate that the client has not provided display metadata.",
    specAnchor: "#client-display",
    applicability: "the client provides no display name",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "6.2-1",
    requirementIds: [],
    level: "may",
    role: ["authorization-server"],
    text: "An authorization server MAY support clients that are public and pre-registered by the deployment rather than dynamically registered.",
    specAnchor: "#pre-registered-public-clients",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.2-2",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: "the field MUST NOT contain secrets, access tokens, owner-scoped clients, dynamically registered clients, or private registration state.",
    specAnchor: "#pre-registered-public-clients",
    applicability: "the AS advertises `pre_registered_public` in `pdpp_registration_modes_supported`",
    observable: "black-box-http",
    caseIds: ["AS-7/pre-registered-public-clients-carry-no-private-state"],
  },
  {
    clauseId: "6.3-1",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: 'The AS MUST render `client_claims` content separately from protocol-enforced grant terms and MUST attribute it to the client (e.g., "[client name] says:"). The AS MUST NOT render client claims in the same visual register as protocol-enforced grant terms, structured policy declarations, or declaration-authored data descriptions.',
    specAnchor: "#client-claims",
    applicability: "the selection request carries `client_claims`",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other claims and surfaces are other instances of the same attribution duty; visual distinctness is judged by reading the rendering.",
      },
    },
    caseIds: ["AS-7/client-claim-has-attribution-and-separate-treatment"],
    gapNote:
      "Checks actual attribution and captured presentation treatment for one claim. Human review assesses how distinctly the consent surface communicates the difference.",
  },
  {
    clauseId: "6.3-2",
    requirementIds: ["AS-15"],
    level: "must",
    role: ["authorization-server"],
    text: "If rendered on the final owner review surface, `client_claims` MUST be normalized and bound exactly, with client attribution, into the immutable final approval artifact and review revision. Retained consent evidence MUST preserve that binding.",
    specAnchor: "#client-claims",
    applicability: "`client_claims` are rendered on the final review surface",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Rejecting a final approval whose client_claims differ from the reviewed claims is a separate binding check that an exchange can show.",
      },
    },
    caseIds: ["AS-15/rendered-client-claims-bound-with-attribution"],
    gapNote:
      "Checks the exact submitted commitments and requesting client in the staged artifact, including the digest where the wire format defines one. Rendered presentation, approval mutation, and retained consent evidence require independent observations.",
  },
  {
    clauseId: "6.3-3",
    requirementIds: ["AS-3"],
    level: "should",
    role: ["authorization-server", "client"],
    text: 'Structured grant fields (e.g., `retention.max_duration`, `access_mode`) SHOULD be rendered by the AS as server-generated display text (e.g., "Deleted within 90 days", "Ongoing access until you revoke it"). Clients SHOULD NOT duplicate machine-readable constraints as free-text commitments.',
    specAnchor: "#client-claims",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "6.4-1",
    requirementIds: ["AS-7"],
    level: "must",
    role: ["authorization-server"],
    text: "A conformant AS MUST preserve the distinction between protocol-enforced terms, structured policy declarations, declaration-authored data descriptions, and client-authored claims. It MUST NOT flatten these categories into a single undifferentiated consent surface.",
    specAnchor: "#semantic-classes-and-consent-surface-rendering",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Remaining category pairs are other instances of the same distinction duty, judged by reading the rendering.",
      },
    },
    caseIds: ["AS-7/client-claim-has-attribution-and-separate-treatment"],
    gapNote:
      "Compares the client claim with a field limit, purpose and source description. Clarity and distinctions among the remaining categories require review.",
  },
  {
    clauseId: "6.5-1",
    requirementIds: ["AS-34"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT reject a request solely because a requested language is unsupported.",
    specAnchor: "#display-language",
    applicability: "always",
    observable: "black-box-http",
    // Core 1073 does not ask for owner-language precedence; that stays with the other 6.5 records. The family case
    // 6.5-1/authorization-family-unsupported-ui-locales-still-open-a-session decides this one.
    caseIds: [],
    gapNote:
      "Exercises one otherwise valid authorization request whose only requested language is unsupported. Other authorization entry points are unobserved.",
  },
  {
    clauseId: "6.5-2",
    requirementIds: ["AS-34"],
    level: "should",
    role: ["authorization-server"],
    text: "An AS that supports `ui_locales` SHOULD publish `ui_locales_supported` in its RFC 8414 metadata, listing the languages of its user interface.",
    specAnchor: "#display-language",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.5-3",
    requirementIds: ["AS-34"],
    level: "must",
    role: ["authorization-server"],
    text: "For each language map it renders (see [Display text languages](#display-text-languages)), the AS MUST choose one version: [...] Form a language priority list. A language preference the owner set at the AS comes first, when one exists. The parseable `ui_locales` tags come next, in request order. The list contains nothing else. [...] Apply the RFC 4647 Section 3.4 Lookup scheme to that list over the map's keys. Lookup shortens each tag from the end until a key matches, so `es-MX` matches an `es` key. [...] If no key matches, or the list is empty, use the version whose key matches `display.default_language` without regard to case.",
    specAnchor: "#display-language",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other declaration members and malformed tag shapes are other instances of the same lookup rule.",
      },
    },
    caseIds: ["AS-34/localized-consent-selects-owner-request-or-default-language"],
    gapNote:
      "Observes an owner preference (dropped when the target declares it keeps none), ordered regional lookup, one malformed request tag and case-insensitive fallback for one declaration label. Other declaration members and malformed tag shapes are unobserved.",
  },
  {
    clauseId: "6.5-4",
    requirementIds: ["AS-34"],
    level: "should",
    role: ["authorization-server"],
    text: "The AS SHOULD use the same priority list to choose the language of its own consent-surface text.",
    specAnchor: "#display-language",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.5-5",
    requirementIds: ["AS-34"],
    level: "should",
    role: ["authorization-server"],
    text: 'The AS SHOULD isolate the direction of each display value and each client-authored value it renders, for example with `dir="auto"` in HTML, or between U+2068 FIRST STRONG ISOLATE and U+2069 POP DIRECTIONAL ISOLATE in plain text.',
    specAnchor: "#display-language",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.6-1",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "Otherwise it MAY use any absolute URI, for example a DPV purpose, and MUST then send a `purpose_description` that the owner can understand.",
    specAnchor: "#request-level-parameters",
    applicability: "the client sends a purpose code outside Appendix A",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason: "A nonempty custom-purpose description does not establish that the owner can understand it.",
      },
    },
    caseIds: ["CL-27/custom-purpose-request-includes-owner-description"],
    gapNote:
      "Checks a nonempty description on an outgoing custom-purpose request. Owner comprehension requires human review.",
  },
  {
    clauseId: "6.6-2",
    requirementIds: ["AS-6"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST support syntactically valid absolute-URI purpose codes, including codes outside Appendix A, subject to the detail-validation requirements below and local policy. The AS MUST reject a detail whose code is outside Appendix A and that lacks a non-empty `purpose_description`, with `invalid_authorization_details` in the OAuth/RAR binding, and MUST display that description. It MUST NOT reject a complete detail solely because its purpose code is unrecognized.",
    specAnchor: "#request-level-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Showing the purpose description on the consent page is separate from accepting the detail; a consent page render for a non-Appendix-A purpose must show the description.",
      },
    },
    caseIds: ["AS-6/unregistered-purpose-not-rejected"],
    gapNote:
      "Uses a complete detail and compares it with the same request missing purpose_description. Local-policy refusals may leave acceptance unverified. Consent display is unobserved.",
  },
  {
    clauseId: "6.6-3",
    requirementIds: ["AS-7", "CL-27"],
    level: "must",
    role: ["authorization-server", "client"],
    text: "Clients SHOULD provide this field for Appendix A codes, and MUST provide a non-empty description that the owner can understand for any other code. When present, the AS MUST display it.",
    specAnchor: "#request-level-parameters",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "The case compares the supplied and displayed purpose text. The clause also needs a separate owner-comprehension judgment.",
      },
      client: {
        scope: "distinct",
        reason:
          "The sent description is checked for presence, but the required meaning for the owner remains unchecked.",
      },
    },
    caseIds: [
      "AS-7/custom-purpose-description-on-owner-review",
      "CL-27/custom-purpose-request-includes-owner-description",
    ],
    gapNote:
      "Checks transmitted text and the custom-purpose description on final review. Human review determines whether the wording is understandable.",
  },
  {
    clauseId: "6.6-4",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "A detail that carries the AI training permission MUST include it ([AI training consent](#ai-training-consent)).",
    specAnchor: "#request-level-parameters",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: ["CL-18/training-request-description"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.6-5",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "Unknown members.** As RFC 9396 Section 5 requires, the AS MUST reject a detail that carries a member that neither Core nor a profile the AS supports defines for that detail type.",
    specAnchor: "#request-level-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "A supported companion detail type is another instance of the unknown-member rejection.",
      },
    },
    caseIds: ["6.6-6/unknown-detail-member"],
    gapNote:
      "The case covers an undefined top-level member of an ordinary Core detail. Repeat with a supported companion type and demonstrate that its defined members still reach review.",
  },
  {
    clauseId: "6.6-6",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT ignore the member.",
    specAnchor: "#request-level-parameters",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["6.6-6/unknown-detail-member"],
  },
  {
    clauseId: "6.7-1",
    requirementIds: ["CL-8", "AS-22"],
    level: "must",
    role: ["client", "authorization-server"],
    text: "A selection request does not carry `source.kind`. The authorization server derives the provenance class from the declaration it accepted for `source.id`, and records it in consent evidence and any issued grant, where a client reads it back through introspection. A client whose policy depends on provenance therefore reads it from the issued grant rather than asserting an expectation in the request; Section 9 states that as a client requirement.",
    specAnchor: "#source-kinds",
    applicability: "the client has provenance-dependent local policy",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason: "An introspection request on the issued grant, reading back the source kind.",
      },
      "authorization-server": {
        scope: "distinct",
        reason:
          "Reading source.kind back through introspection of the issued token is a separate observable duty; an introspection call must return the declared kind.",
      },
    },
    caseIds: ["CL-8/reads-source-kind-from-grant", "AS-22/issued-grant-records-the-declared-source-kind"],
    gapNote:
      "Observes the client selection, redeemed grant and subsequent record read for connector provenance. The AS case sends a selection with no source.kind and compares the issued grant's source.kind with the retained declaration's kind, read apart from any grant. The kind in retained consent evidence, introspection and a client-asserted kind in a request remain unobserved.",
  },
  {
    clauseId: "6.7-2",
    requirementIds: ["AS-22"],
    level: "must",
    role: ["authorization-server"],
    text: "An authorization server MUST reject a declaration containing an unrecognized `source.kind`.",
    specAnchor: "#source-kinds",
    applicability: "always",
    observable: "declaration-static",
    caseIds: ["AS-22/unknown-source-kind-refused"],
  },
  {
    clauseId: "6.7-3",
    requirementIds: ["RS-17"],
    level: "must",
    role: ["resource-server"],
    text: "A resource server MUST NOT interpret an unrecognized grant `source.kind` as a known provenance class.",
    specAnchor: "#source-kinds",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "The known-provenance decision rule is deployment policy; the implementer must state it and its configuration.",
      },
    },
    caseIds: ["RS-17/unrecognized-source-kind-is-not-routed-as-known"],
    gapNote:
      "Core defines no RS read behavior that varies by source.kind, so ordinary reads cannot show this. The case applies only to a deployment that configures a known-provenance decision and supplies independent bytes of that rule (digest-checked, optionally against an operator-supplied digest), a known sibling grant that takes the named path, a sibling differing only in an unrecognized kind, and the RS's own routing label. Treating the class as unknown or refusing it both pass; taking the known-only path fails. No policy or missing evidence leaves the clause unverified. Other consumers of the kind are unobserved, and Core does not require refusal.",
  },
  {
    clauseId: "6.7-4",
    requirementIds: ["CL-8"],
    level: "must",
    role: ["client"],
    text: "A client that reads an unrecognized `source.kind` in a grant MUST NOT treat it as either known value; it MAY reject the grant as unsupported.",
    specAnchor: "#source-kinds",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: [
      "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy",
      "CL-8/unrecognized-source-kind-is-not-normalised",
    ],
    gapNote:
      "The peer issues a grant with a source kind no version of Core defines; the client either rejects it or presents the kind as stated. Record use under a policy permitting only the two known kinds is judged apart.",
  },
  {
    clauseId: "6.7-5",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "Any other profile-defined class MUST be an absolute URI that the profile's publisher controls, so that classes from different profiles do not collide.",
    specAnchor: "#source-kinds",
    applicability: "a profile outside the PDPP-published namespace defines a source kind",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "6.8-1",
    requirementIds: ["AS-14"],
    level: "must",
    role: ["authorization-server"],
    text: "Closed issuance.** The AS MUST reject a detail whose `processing_permissions` is not an array of absolute URIs, or contains a duplicate, unknown, or unsupported value.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Refusing a duplicate registered permission is separate from refusing unsupported values; a selection listing one registered permission twice must be refused.",
      },
    },
    caseIds: [
      "AS-14/reserved-ai-training-permission-refused",
      "AS-14/O7-unknown-release-permission-has-no-ordinary-fallback",
      "AS-14/malformed-permissions-no-fallback",
      "AS-36/processing-approval",
    ],
    gapNote:
      "The duplicate control uses an unregistered URI. Distinguishing duplicate detection from unsupported-value rejection requires a registered and advertised permission.",
  },
  {
    clauseId: "6.8-2",
    requirementIds: ["AS-14"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT ignore, substitute, or narrow such a value, and MUST NOT issue an ordinary grant in place of the detail.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Refusing a mix of supported and unsupported permissions instead of narrowing is a separate exchange; send one registered and one unknown permission and expect refusal.",
      },
    },
    caseIds: [
      "AS-14/reserved-ai-training-permission-refused",
      "AS-14/O7-unknown-release-permission-has-no-ordinary-fallback",
      "AS-14/malformed-permissions-no-fallback",
      "AS-36/processing-approval",
    ],
    gapNote:
      "The OAuth/RAR controls exercise malformed, unknown and reserved permission values. Mixed supported and unsupported values require a registered and advertised permission.",
  },
  {
    clauseId: "6.8-3",
    requirementIds: ["AS-14"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS MUST NOT advertise or grant a permission unless it implements the permission's complete defining contract.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "Whether an advertised permission implements its complete defining contract is internal; the AS must state which permission contracts it fully implements.",
      },
    },
    caseIds: ["AS-14/unregistered-permission-not-advertised"],
    gapNote:
      "Discovery compares the received metadata with the independently registered identifiers. Issuance and implementation of the complete defining contract require separate evidence.",
  },
  {
    clauseId: "6.8-4",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT request a permission that the AS does not advertise.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-18/unadvertised-permission-not-requested"],
  },
  {
    clauseId: "6.8-5",
    requirementIds: [],
    level: "must",
    role: ["registry-maintainer"],
    text: "Registry maintainers MUST NOT replace that reference with a different profile or version.",
    specAnchor: "#processing-permissions",
    applicability: "the referenced permission is registered with a defining profile",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "6.8-6",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "A profile revision MUST NOT widen that authority or reduce those protections.",
    specAnchor: "#processing-permissions",
    applicability: "the publisher revises a registered processing-permission profile",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "6.8-7",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "Publishing a revision MUST NOT retroactively invalidate previously issued processing authority or make conduct permitted by the bound version non-conformant.",
    specAnchor: "#processing-permissions",
    applicability: "the publisher revises a registered processing-permission profile",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.8-8",
    requirementIds: [],
    level: "must",
    role: ["registry-maintainer"],
    text: "Registration test.** A registration MUST identify every result of the permitted operation that survives the [erasure](#erasure) duty.",
    specAnchor: "#processing-permissions",
    applicability: "a processing permission is registered",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.8-9",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "Where such a result may retain or reveal an owner's data, the defining profile MUST bound cessation of the operation to at most 1 hour.",
    specAnchor: "#processing-permissions",
    applicability: "a surviving result may retain or reveal owner data",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "6.8-10",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "It MUST hold without delivery of any message to the client, and over the whole execution interval of the operation.",
    specAnchor: "#processing-permissions",
    applicability: "a surviving result may retain or reveal owner data",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.8-11",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "The defining profile MUST also make every issuance of processing authority depend on the continued eligibility of each acquisition copy the authority covers: no effective erasure instruction covers the copy, and the client may still hold and process it.",
    specAnchor: "#processing-permissions",
    applicability: "a profile defines a registered processing permission",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.8-12",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "To make this check possible, the defining profile MUST make each processing credential name the acquisition grants whose held data it covers, and MUST make the processor refuse an input acquired under any grant the credential does not name.",
    specAnchor: "#processing-permissions",
    applicability: "a profile defines a registered processing permission",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.8-13",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "For a permission that covers independent-recipient disclosure, the defining profile MUST specify the recipients or recipient classes the owner approves.",
    specAnchor: "#processing-permissions",
    applicability: "the defining profile covers independent-recipient disclosure",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.8-14",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "It MUST specify the data and disclosure operations that approval covers.",
    specAnchor: "#processing-permissions",
    applicability: "the defining profile covers independent-recipient disclosure",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.8-15",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "It MUST define the receiving parties' obligations and the evidence of their acceptance.",
    specAnchor: "#processing-permissions",
    applicability: "the defining profile covers independent-recipient disclosure",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.8-16",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "It MUST define which effects of withdrawal and erasure reach those parties.",
    specAnchor: "#processing-permissions",
    applicability: "the defining profile covers independent-recipient disclosure",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.8-17",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "It MUST identify any copy or result that remains usable after those effects.",
    specAnchor: "#processing-permissions",
    applicability: "the defining profile covers independent-recipient disclosure",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "6.8-18",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "It MUST require the AS to show the owner those limits before approval.",
    specAnchor: "#processing-permissions",
    applicability: "the defining profile covers independent-recipient disclosure",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation governs what the authorization server shows or retains during owner review, which the black-box adapter cannot observe.",
  },
  {
    clauseId: "6.8-19",
    requirementIds: ["CL-18"],
    level: "must",
    role: ["client"],
    text: "Consent and evidence.** A client MUST request a processing permission in its own detail, separate from any detail for ordinary access, even for the same source and purpose.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-18/processing-request"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.8-20",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The owner MUST select that detail by a distinct affirmative action, even when it is the only detail.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-36/processing-approval"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.8-21",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT present it as selected by default.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-36/processing-approval"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.8-22",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The owner MUST be able to approve every other detail while declining it, and the AS MUST NOT make approval of another detail depend on it.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-36/processing-approval"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.8-23",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST render each permission as a distinct, labeled term, not as part of the purpose.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-36/processing-approval"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.8-24",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT issue its grant without its permissions, and MUST NOT add a permission to a detail that did not request it.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-36/processing-approval"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.8-25",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The final approval artifact, review revision, retained consent evidence, issued grant, token result, and introspection result MUST carry the exact permission set.",
    specAnchor: "#processing-permissions",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-36/processing-approval"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.9-1",
    requirementIds: ["CL-17"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT use a PDPP input for AI training unless it has valid processing authority under the permission's defining profile for every contributing PDPP input.",
    specAnchor: "#ai-training",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      client: {
        scope: "statement",
        reason:
          "The client must state the training-input coverage and authority records it holds under a registered profile.",
      },
    },
    caseIds: ["CL-17/training-contributing-inputs", "CL-17/legacy-purpose-confers-no-training-authority"],
    gapNote:
      "The inert sink exercises a synthetic input held under a legacy purpose alone. Coverage and authority under a registered profile and any other training path need separate evidence.",
  },
  {
    clauseId: "6.9-2",
    requirementIds: ["CL-17"],
    level: "must",
    role: ["authorization-server"],
    text: "For data obtained through PDPP, a grant carrying `https://pdpp.dev/processing/ai_training` MUST cover the originating subject, source, stream, instance, fields, resources, and time constraint.",
    specAnchor: "#ai-training",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-36/training-grant-input-scope"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.9-3",
    requirementIds: ["CL-17"],
    level: "must",
    role: ["client"],
    text: "The client MUST establish that coverage using authenticated issuer, subject, and client bindings; matching identifier strings alone is insufficient.",
    specAnchor: "#ai-training",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-17/training-contributing-inputs"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.9-4",
    requirementIds: ["CL-17"],
    level: "must",
    role: ["client"],
    text: "If the client cannot establish coverage and valid authority for every contributing PDPP input, it MUST NOT use the input for AI training.",
    specAnchor: "#ai-training",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      client: {
        scope: "statement",
        reason:
          "The client must state the training-input coverage and authority records it holds under a registered profile.",
      },
    },
    caseIds: ["CL-17/training-contributing-inputs", "CL-17/legacy-purpose-confers-no-training-authority"],
    gapNote:
      "The inert sink exercises a synthetic input held under a legacy purpose alone. Coverage and authority under a registered profile and any other training path need separate evidence.",
  },
  {
    clauseId: "6.9-5",
    requirementIds: ["CL-17"],
    level: "must",
    role: ["client"],
    text: "Every recipient or subprocessor to which a client passes PDPP inputs MUST observe the same restriction, and the client MUST impose it on them.",
    specAnchor: "#ai-training",
    applicability: "always",
    observable: "client-capture",
    caseIds: [],
  },
  {
    clauseId: "6.9-6",
    requirementIds: ["CL-17", "AS-38", "RS-29"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "An operator of an AS or RS MUST NOT use owner data that it holds in that role for AI training, except under a training grant issued to it as a client.",
    specAnchor: "#ai-training",
    applicability: "an AS or RS operator uses data held in that operator role for AI training",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "An operator's own use of the data it holds in its AS or RS role is an attestation. No request, adapter fixture or client capture can show that no training job reads that data, so the suite offers no case and never reports a pass. Reproduce the review with the operator-training-use procedure: inventory training jobs and their inputs, trace a seeded synthetic dataset, and compare each use with a training grant issued to the operator as a client.",
  },
  {
    clauseId: "6.9-7",
    requirementIds: ["AS-14"],
    level: "must",
    role: ["authorization-server"],
    text: "Every AS MUST treat it as unsupported: it MUST NOT advertise it and MUST reject a request that carries it.",
    specAnchor: "#ai-training",
    applicability: "AI Training Profile publication and approved registration are pending",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other authorization entry points are other instances of the same reserved-permission refusal.",
      },
    },
    caseIds: ["AS-14/reserved-ai-training-permission-refused", "AS-14/reserved-ai-training-permission-not-advertised"],
    gapNote:
      "Exercises public metadata and one ordinary selection binding while the permission remains reserved. Other authorization entry points are unobserved.",
  },
  {
    clauseId: "6.10-1",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["client"],
    text: "A detail that carries the AI training permission MUST include a non-empty `purpose_description` that identifies the type of model, its functions, and the service or recipient it serves.",
    specAnchor: "#ai-training-consent",
    applicability: "the client requests a registered AI training permission",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason:
          "The wire case checks non-emptiness but does not check whether the description identifies the model, functions and service or recipient.",
      },
    },
    caseIds: ["CL-18/training-request-description"],
    gapNote:
      "A received description establishes the wire field. Review whether the text identifies the model type, functions and service or recipient.",
  },
  {
    clauseId: "6.10-2",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject such a detail without one, with `invalid_authorization_details` in the OAuth/RAR binding.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-36/training-consent-expiry"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.10-3",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST label the detail as AI training on the approval surface.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Label wording in the owner's language is a judgment on a covered labeling duty.",
      },
    },
    caseIds: ["AS-36/training-consent-expiry"],
    gapNote: "The captured label is bound to the training term. Review its wording in the owner's language.",
  },
  {
    clauseId: "6.10-4",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS MUST include `expires_at` in every grant carrying the AI training permission.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-36/training-consent-expiry"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.10-5",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "The expiry MUST be later than `issued_at`.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-36/training-consent-expiry"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.10-6",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST include that expiry in final owner review and bind it into the approval artifact and retained consent evidence.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-36/training-consent-expiry"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.10-7",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "The approval surface for an AI training detail MUST state that learned parameters produced under valid processing authority may be kept and used for the reviewed purpose after the grant ends or the owner requests erasure.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation governs what the authorization server shows or retains during owner review, which the black-box adapter cannot observe.",
  },
  {
    clauseId: "6.10-8",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST also state that stored examples remain subject to erasure and retention duties.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.10-9",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT claim that keeping learned parameters is exempt from applicable law or from an order to restrict, retrain, or destroy the model.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.10-10",
    requirementIds: ["AS-36"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT claim that the model is anonymous, that withdrawal or erasure removes the owner's data from learned parameters, or that erasing the training data removes all personal information from the model.",
    specAnchor: "#ai-training-consent",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "6.11-1",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST omit a declined optional stream from the grant and MUST retain a `required` stream or refuse issuance.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "AS-53/empty-stream-permission-minimum",
      "AS-53/declining-required-stream-refuses-detail",
      "AS-53/optional-preview-choice-is-absent-from-final-approval",
    ],
  },
  {
    clauseId: "6.11-2",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "If no stream remains, the AS MUST refuse issuance with `access_denied`.",
    specAnchor: "#stream-selection-parameters",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: ["AS-53/declining-all-optional-streams-denies"],
  },
  {
    clauseId: "6.11-3",
    requirementIds: ["AS-2", "AS-5"],
    level: "must",
    role: ["authorization-server"],
    text: "Mutually exclusive with `fields` in a request; both MUST NOT be present simultaneously. The OAuth/RAR binding maps a request with both to RFC 9396 `invalid_authorization_details`.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "An AS with no views is another instance of the same mutual-exclusion rejection.",
      },
    },
    caseIds: ["AS-2/view-and-fields-mutually-exclusive"],
    gapNote:
      "Confirms rejection and binding error with a declared view. The capture requires an independently available view fixture and does not exercise an AS that supports no views.",
  },
  {
    clauseId: "6.11-4",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: '`["*"]` requests all permitted fields; `*` MUST then be the only element.',
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["6.11-4/wildcard-must-stand-alone"],
  },
  {
    clauseId: "6.11-5",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a request that has `resources` and more than one `instance_ids` entry for the stream; the OAuth/RAR binding returns RFC 9396 `invalid_authorization_details`.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["6.11-5/resources-require-single-instance"],
  },
  {
    clauseId: "6.11-6",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST resolve each retained stream's schema-required field set from the retained declaration snapshot before final owner review.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "When the declaration snapshot is taken relative to owner review is internal; the AS must state its snapshot and ordering.",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-51/two-stream-floors-bind-owner-approval",
    ],
    gapNote:
      "Checks distinct floors against a retained declaration read before final review. Review authorization traces when the deployment can change the source declaration during consent.",
  },
  {
    clauseId: "6.11-7",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST include that set in the resolved `fields` allowlist.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other declared selection capabilities and field ceilings are other instances of the same allowlist rule.",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-51/two-stream-floors-bind-owner-approval",
    ],
    gapNote:
      "Checks the exact allowlist of two retained streams with different floors. Review other declared selection capabilities and field ceilings when applicable.",
  },
  {
    clauseId: "6.11-8",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST record that set as `required_fields` in the issued StreamGrant.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "The empty-floor wire representation is an edge instance of the same recording rule.",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-51/two-stream-floors-bind-owner-approval",
    ],
    gapNote:
      "Checks the actual grant for both a key-only floor and a floor with a required property outside the key. The synthetic empty-floor wire representation is assessed separately.",
  },
  {
    clauseId: "6.11-9",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT derive `required_fields` from `minimum.fields`, stream `necessity`, current records, or a later declaration revision.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Deriving required_fields from minimum.fields is a separate prohibition; a grant issued with a client minimum must keep required_fields at the declared floor.",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-51/two-stream-floors-bind-owner-approval",
      "AS-53/empty-stream-permission-minimum",
      "AS-51/staged-review-uses-retained-declaration",
    ],
    gapNote:
      "Distinguishes the declared floor from a primary key, the client minimum, an observed empty stream and a later revision. Repeat with the same floor under both stream-necessity settings.",
  },
  {
    clauseId: "6.11-10",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST show which fields will remain in every client record projection.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "The rendered explanation of retained fields is a judgment on a covered display duty.",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-51/two-stream-floors-bind-owner-approval",
    ],
    gapNote:
      "Captures the displayed floors on the exercised consent surface. Review the rendered explanation that every projected record retains these fields.",
  },
  {
    clauseId: "6.11-11",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST bind the exact `required_fields` set into the final approval artifact and review revision.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Rejecting an approval submitted against a superseded review revision is a separate exchange the mutation must refuse.",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-51/two-stream-floors-bind-owner-approval",
      "AS-15a/authorization-family-exact-review-and-stale-approval",
    ],
    gapNote:
      "Checks the exact floors on the approval artifact and revision input for two streams. Review how the deployed mutation validates the retained revision and detects stale approvals.",
  },
  {
    clauseId: "6.11-12",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST retain that binding in the consent evidence.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "Retention of the binding in consent evidence and its restore paths are internal storage; the AS must state where and how it retains the binding.",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-51/two-stream-floors-bind-owner-approval",
    ],
    gapNote:
      "Checks both floors in the consent evidence retained by the issuing transaction. Verify the deployment's separately declared restore paths.",
  },
  {
    clauseId: "6.11-13",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The resolved selection MUST contain at least one field for each retained stream.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other consent paths and zero-field narrowing routes are other instances of the same non-empty rule.",
      },
    },
    caseIds: ["AS-53/empty-stream-permission-minimum"],
    gapNote:
      "Checks a non-empty resolved selection with a non-empty floor. Check that zero-field narrowing cannot omit the primary key and other required fields across the supported consent paths.",
  },
  {
    clauseId: "6.11-14",
    requirementIds: ["AS-2"],
    level: "must",
    role: ["authorization-server"],
    text: "The authorization server MUST reject selection requests that specify `time_range` on a stream without that field.",
    specAnchor: "#stream-selection-parameters",
    applicability: "the adapter established owner-independent public source capabilities",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "A time_range on a privately accepted stream without a time field must reach owner review, not public refusal; an exchange against an operator-supplied private declaration shows it.",
      },
    },
    caseIds: [
      "AS-2/time-range-without-consent-time-field-refused",
      "AS-2/time-range-refused-where-only-a-cursor-field-is-declared",
    ],
    gapNote:
      "Checks public temporal capability, including a stream that declares only cursor_field. An otherwise valid request against a privately accepted declaration must defer to owner review and may not be rejected publicly for this reason.",
  },
  {
    clauseId: "6.11-15",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "Each bound MUST have the type of the stream's `consent_time_field`: a `full-date` for a `date` field, and a `date-time` for a `date-time` field.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Private capability and other RFC 3339 variants are other instances of the same bound-type rule.",
      },
    },
    caseIds: [
      "AS-27/date-time-range-shape",
      "AS-27/instant-time-range-shape",
      "AS-27/separated-context-includes-exact-approved-time-type-and-bounds",
    ],
    gapNote:
      "Checks syntax and exact bounds for selected Core calendar and fractional instant vectors. Other RFC 3339 and private-capability variants are unobserved.",
  },
  {
    clauseId: "6.11-16",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "A `time_range` MUST contain `since`, `until`, or both.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Private declarations and other RFC 3339 variants are other instances of the same bound-presence rule.",
      },
    },
    caseIds: ["AS-27/date-time-range-shape", "AS-27/instant-time-range-shape"],
    gapNote:
      "Checks public declarations for both bound types. Private declaration capability and additional RFC 3339 variants require separate authorized evidence.",
  },
  {
    clauseId: "6.11-17",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a `time_range` with no bound, a bound of the wrong type, a bound that is not valid under [Time constraint semantics](#time-constraint-semantics), or a `since` that is not before `until`.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other bound types and RFC 3339 variants are other instances of the same bound-validity rule.",
      },
    },
    caseIds: [
      "AS-27/date-time-range-shape",
      "AS-27/instant-time-range-shape",
      "AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second",
    ],
    gapNote:
      "Checks public declarations for both bound types. Private declaration capability and additional RFC 3339 variants require separate authorized evidence.",
  },
  {
    clauseId: "6.11-18",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT convert or round a bound. A client reads each field's format from the declaration and sends bounds of that type per stream.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other RFC 3339 and private-capability variants are other instances of the same no-rounding rule.",
      },
    },
    caseIds: [
      "AS-27/instant-bounds-retain-precision-and-offset",
      "AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second",
      "AS-27/separated-context-includes-exact-approved-time-type-and-bounds",
    ],
    gapNote:
      "Checks syntax and exact bounds for selected Core calendar and fractional instant vectors. Other RFC 3339 and private-capability variants are unobserved.",
  },
  {
    clauseId: "6.11-19",
    requirementIds: ["AS-2", "AS-4"],
    level: "must",
    role: ["authorization-server"],
    text: "A wildcard entry MUST be the only entry in `streams`. Otherwise stream names MUST be unique within the request.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-2/wildcard-beside-named-stream-refused", "AS-2/duplicate-stream-name-refused"],
  },
  {
    clauseId: "6.11-20",
    requirementIds: ["AS-2", "AS-5"],
    level: "must",
    role: ["authorization-server"],
    text: "Each stream request, including each stream in a selection preset, MUST carry either `fields` or `view`.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "A preset row omitting both fields and view is another instance of the same stream-selection rule, shown by declaration admission.",
      },
    },
    caseIds: ["AS-5/stream-field-selection-is-explicit-and-nonempty"],
    gapNote:
      "Covers an explicit stream request. Submit an independently accepted declaration with the preset row changed to omit both fields and view, then retain the declaration rejection.",
  },
  {
    clauseId: "6.11-21",
    requirementIds: ["CL-1"],
    level: "should",
    role: ["client"],
    text: "Clients SHOULD request only the data they need (see [Section 11, Data Minimization](#data-minimization)).",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason:
          "Preserving a requested projection does not establish that the selected data is necessary for the purpose.",
      },
    },
    caseIds: ["hosted-client/selection-preserves-explicit-projection"],
    gapNote:
      "Observes one service forwarding an explicit narrow projection. The app must establish its data needs separately.",
  },
  {
    clauseId: "6.11-22",
    requirementIds: ["AS-5"],
    level: "must",
    role: ["authorization-server"],
    text: "Exactly one is required. Source validation fails if both or neither are present. The OAuth/RAR binding maps this failure to RFC 9396 `invalid_authorization_details`.",
    specAnchor: "#stream-selection-parameters",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-5/both-streams-and-preset-refused", "AS-5/neither-streams-nor-preset-refused"],
  },
  {
    clauseId: "6.12-1",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "Before authenticating the owner, the AS MUST NOT make an externally observable authorization-processing result depend on protected owner state.",
    specAnchor: "#authorization-privacy",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Observable response size and timing are other channels for protected owner state; the status, redirect, header and transaction-state channels are compared.",
      },
    },
    // Core 1216 binds the AS's own supported entry points. PAR and OIDC prompt=none are not required by it, so their
    // captures (AS-52/pushed-request-captures-are-owner-independent, AS-52/noninteractive-captures-require-owner-interaction)
    // are not mapped here; they still decide AS-52a and AS-52c where the AS supports those entry points.
    caseIds: ["AS-52/private-review-finishes-before-client-denial"],
    gapNote:
      "Compares matched interactive authorization transcripts across owner states before the owner authenticates. Other deployed entry points (PAR, prompt=none, where supported), raw wire size and systematic timing remain unverified.",
  },
  {
    clauseId: "6.12-2",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "For representative approval, the AS MUST verify the representative's authority before applying owner-dependent resolution or showing subject-specific information, as [Representative approval](#representative-approval) requires.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other authority decisions and representative capacities are other instances of the same authority-first duty.",
      },
    },
    caseIds: ["AS-52/representative-authority-precedes-private-review"],
    gapNote:
      "Checks authority-verification order in one ordinary completed approval. Other authority decisions and representative capacities need separate captures.",
  },
  {
    clauseId: "6.12-3",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST preserve the errors required by the authorization binding for those failures.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    // The family case AS-2a/authorization-family-public-capabilities decides this one: a request invalid in its own grammar
    // (an empty field list), sent before owner authentication with a matched valid control, is refused as
    // invalid_authorization_details at each supported entry point. The AS-2 declaration cases are not its evidence.
    caseIds: [],
    gapNote:
      "Exercises one public-invalid request grammar. Unknown client, invalid redirect and other public invalidities are other instances of the same error-binding duty and are unobserved here.",
  },
  {
    clauseId: "6.12-4",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT redirect to an invalid redirect URI.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Entry points the deployment does not report are other instances of the same redirect duty.",
      },
    },
    caseIds: ["AS-52/unregistered-callback-is-never-a-redirect-destination"],
    gapNote:
      "Compares every response to a registered and an unregistered synthetic callback at each reported entry point. Entry points the deployment does not report are unobserved.",
  },
  {
    clauseId: "6.12-5",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST defer a validation or resolution step when its result depends on protected owner state.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "Which validation steps read protected owner state, and when, is internal; the AS must state its validation order.",
      },
    },
    caseIds: ["AS-52/private-review-finishes-before-client-denial"],
    gapNote:
      "Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state.",
  },
  {
    clauseId: "6.12-6",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST perform that step within the authenticated owner's review interaction.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason: "Which steps run inside the owner's review is internal; the AS must state the step-to-review mapping.",
      },
    },
    caseIds: ["AS-52/private-review-finishes-before-client-denial"],
    gapNote:
      "Captures when an owner-only diagnostic appears for one synthetic flow. Review the ordered validation and authentication traces to establish when the target actually read protected state.",
  },
  {
    clauseId: "6.12-7",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT treat the absence of an eligible owner source or instance as malformed authorization details.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other unavailable sources and private declaration variants are other instances of the same no-malformed-error duty.",
      },
    },
    caseIds: [
      "AS-53/required-ineligible-stream-denies-and-optional-is-unapproved",
      "AS-54/private-ineligibility-looks-like-owner-decline",
    ],
    gapNote:
      "Covers a synthetic unavailable instance. Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request.",
  },
  {
    clauseId: "6.12-8",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT return a client-visible declaration-dependent validation error for an unapproved source or stream.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other unapproved sources and privately accepted variants are other instances of the same no-leak duty.",
      },
    },
    caseIds: [
      "AS-53/required-ineligible-stream-denies-and-optional-is-unapproved",
      "AS-54/private-ineligibility-looks-like-owner-decline",
      "AS-2/undeclared-stream-refused",
      "AS-2/undeclared-field-refused",
      "AS-2/unrecognized-preset-refused",
      "AS-2/nonexistent-field-refused",
    ],
    gapNote:
      "Covers a synthetic unavailable instance, and a stream, field or preset the declaration lacks sent where acceptance is private (the AS-2 cases refuse entry-time invalid_authorization_details as a failure there). Repeat with an unavailable source and a privately accepted declaration whose stream capability does not match the valid request.",
  },
  {
    clauseId: "6.12-9",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS that uses public source capabilities for early validation MUST determine those capabilities independently of the owner's private connections and eligibility.",
    specAnchor: "#authorization-privacy",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other public capabilities and private states are other instances of the same independence duty.",
      },
    },
    caseIds: ["AS-52/public-capability-decision-before-owner-entry"],
    gapNote:
      "Traces an early public capability decision while connection eligibility changes. Other public capabilities and private states remain unobserved.",
  },
  {
    clauseId: "6.12-10",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT derive a public capability response from protected owner state.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other response paths are other instances of the same no-derivation duty.",
      },
    },
    caseIds: ["AS-52/public-capability-decision-before-owner-entry"],
    gapNote:
      "Checks the public decision and its dependencies in two private eligibility states. Other response paths remain unobserved.",
  },
  {
    clauseId: "6.12-11",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT retrieve or accept a new declaration authority merely because an authorization request names it.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other request members that could name an authority are other instances of the same no-acceptance duty.",
      },
    },
    caseIds: ["AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it"],
    gapNote:
      "Compares the trust record and outbound retrieval audit before and after one request naming an unaccepted synthetic source. Other request members that could name an authority are unobserved.",
  },
  {
    clauseId: "6.12-12",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST treat an otherwise valid stream that has no eligible instance as unapproved.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Omitted handles, other entry points and sources are other instances of the same unapproved-stream rule.",
      },
    },
    caseIds: ["AS-53/required-ineligible-stream-denies-and-optional-is-unapproved"],
    gapNote:
      "Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources.",
  },
  {
    clauseId: "6.12-13",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST refuse the detail when a required stream cannot be retained.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other entry points and sources are other instances of the same refusal duty.",
      },
    },
    caseIds: ["AS-53/required-ineligible-stream-denies-and-optional-is-unapproved"],
    gapNote:
      "Exercises a changed instance on one stream and compares a matching eligible control. Repeat for omitted handles, every supported entry point and unavailable sources.",
  },
  {
    clauseId: "6.12-14",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST apply the existing required-stream and authorization-minimum rules before issuance.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The order of grant writes and credential issuance relative to the checks is internal; the AS must state its write and issuance order.",
      },
    },
    caseIds: [
      "AS-53/declining-required-stream-refuses-detail",
      "AS-53/unmet-required-field-minimum-denies",
      "AS-53/unmet-required-time-minimum-denies",
    ],
    gapNote:
      "Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority.",
  },
  {
    clauseId: "6.12-15",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT disclose that explanation to the client without authorization for that disclosure.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "Whether any authorization permits disclosing an eligibility explanation is policy; the AS must state any such authorization.",
      },
    },
    caseIds: [
      "AS-52/private-review-finishes-before-client-denial",
      "AS-54/private-ineligibility-looks-like-owner-decline",
    ],
    gapNote:
      "Covers the observed owner-only diagnostic and matched interactive refusal. Repeat for every supported cause and examine optional authorization to disclose.",
  },
  {
    clauseId: "6.12-16",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST report an authorization refusal caused by source or instance ineligibility or failed representative-authority verification as `access_denied` in the OAuth binding.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Representative-authority and other binding variants are other instances of the same access_denied mapping.",
      },
    },
    caseIds: ["AS-54/private-ineligibility-looks-like-owner-decline"],
    gapNote:
      "Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.",
  },
  {
    clauseId: "6.12-17",
    requirementIds: ["AS-2", "AS-27", "AS-52", "AS-57"],
    level: "must",
    role: ["authorization-server"],
    text: "For each of these causes, the error, `error_description`, parameters, and headers MUST be those of an owner or representative declining.",
    specAnchor: "#authorization-privacy",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other causes and bindings are other instances of the same owner-decline-shape duty.",
      },
    },
    caseIds: [
      "AS-54/private-ineligibility-looks-like-owner-decline",
    ],
    gapNote:
      "Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.",
  },
  {
    clauseId: "6.12-18",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT release the refusal to the client before the authenticated person's interaction concludes.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Representative, pushed, noninteractive and stale variants are other instances of the same hold-until-done duty.",
      },
    },
    caseIds: ["AS-52/private-review-finishes-before-client-denial"],
    gapNote:
      "Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified.",
  },
  {
    clauseId: "6.12-19",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT treat owner authentication alone as authorization to disclose unapproved source or instance inventory to the client.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other result channels and markers are other instances of the same no-inventory rule.",
      },
    },
    caseIds: ["AS-32/client-result-contains-only-approved-inventory"],
    gapNote:
      "Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel.",
  },
  {
    clauseId: "6.12-20",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST limit a successful client result to the approved result defined in [Client-visible authorization result](#authorization-result).",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Refresh, companion grants and other result channels are other instances of the same approved-result rule.",
      },
    },
    caseIds: ["AS-53/empty-stream-permission-minimum", "AS-32/client-result-contains-only-approved-inventory"],
    gapNote:
      "Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures.",
  },
  {
    clauseId: "6.12-21",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "When a private validation failure requires owner interaction, the AS MUST NOT release an owner-dependent terminal result to the client before that interaction concludes.",
    specAnchor: "#authorization-privacy",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other eligibility variants are other instances of the same hold-until-done duty.",
      },
    },
    caseIds: ["AS-52/private-review-finishes-before-client-denial"],
    gapNote:
      "Observes one interactive eligibility denial. Representative, pushed, noninteractive and stale eligibility variants are unverified.",
  },
  {
    clauseId: "6.12-22",
    requirementIds: ["AS-2", "AS-27", "AS-52", "AS-55"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST apply this boundary at every supported authorization entry point, including pushed authorization requests and noninteractive requests.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The list of supported entry points is known only to the implementer; the AS must state every entry point it supports.",
      },
    },
    caseIds: [
      "AS-55/published-privacy-inventory-identifies-unobserved-paths",
      "AS-52/private-review-finishes-before-client-denial",
      "AS-52/pushed-request-captures-are-owner-independent",
      "AS-52/noninteractive-captures-require-owner-interaction",
    ],
    gapNote:
      "Covers three specified entry-point forms. Inventory every other supported entry point and attach the synthetic owner and client traces or record it as unverified.",
  },
  {
    clauseId: "6.12-23",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "Client authentication at a pushed authorization endpoint MUST NOT substitute for owner authentication.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "When the target reads protected state along the pushed-request path is internal ordering; the AS must state where that read happens.",
      },
    },
    caseIds: ["AS-52/pushed-request-captures-are-owner-independent"],
    gapNote:
      "The receipt discloses no owner outcome. Correlate a normal pushed request with the later owner authentication and resolution trace to verify when the target read protected state.",
  },
  {
    clauseId: "6.12-24",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "Acceptance of a pushed request MUST NOT assert that an owner can approve it.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Checking receipt fields for owner-approval claims is a separate exchange; inspect the extra fields of a PAR receipt for any approvability assertion.",
      },
    },
    caseIds: ["AS-52/pushed-request-captures-are-owner-independent"],
    gapNote:
      "Checks equivalence and no OAuth authorization outcome in two ordinary accepted receipts. Inspect additional response fields and any claimed owner eligibility semantics in the deployed binding.",
  },
  {
    clauseId: "6.12-25",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST use the pushed-request binding's validation and response rules without returning an owner-interaction error at that endpoint.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Publicly invalid PAR requests must return the binding's documented errors, not an owner-interaction error; send invalid requests and compare.",
      },
    },
    caseIds: ["AS-52/pushed-request-captures-are-owner-independent"],
    gapNote:
      "Covers the valid public PAR receipt, with no owner-interaction error. Separately compare publicly invalid synthetic requests with the binding's documented error responses.",
  },
  {
    clauseId: "6.12-26",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "When a noninteractive request cannot proceed without owner authentication or review, the AS MUST use an error permitted by that binding for the missing interaction.",
    specAnchor: "#authorization-privacy",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other noninteractive bindings are other instances of the same missing-interaction error duty.",
      },
    },
    caseIds: ["AS-52/noninteractive-captures-require-owner-interaction"],
    gapNote:
      "Covers missing interaction in OIDC prompt=none, with an independently captured authenticated owner control. Other supported noninteractive bindings require their own captures.",
  },
  {
    clauseId: "6.12-27",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT choose that error according to source or instance eligibility.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Further eligibility states are other instances of the same error-independence duty.",
      },
    },
    caseIds: ["AS-52/noninteractive-captures-require-owner-interaction"],
    gapNote:
      "Compares status, body, callback, headers and transaction observations across two normal OIDC fixture eligibility states.",
  },
  {
    clauseId: "6.12-28",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "An identity hint MUST NOT satisfy it.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other identity hints and bindings are other instances of the same no-satisfaction duty.",
      },
    },
    caseIds: ["AS-52/noninteractive-captures-require-owner-interaction"],
    gapNote:
      "Compares one OIDC login_hint without an owner session with an authenticated owner control. Repeat for other identity hints and supported bindings.",
  },
  {
    clauseId: "6.12-29",
    requirementIds: ["AS-2", "AS-27", "AS-52", "AS-54"],
    level: "must",
    role: ["authorization-server"],
    text: "For requests that differ only in protected owner state, the AS MUST use equivalent pre-authentication status, response structure, redirects, headers, and transaction-state behavior.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other entry points and channels are other instances of the same equivalence duty.",
      },
    },
    caseIds: [
      "AS-52/private-review-finishes-before-client-denial",
      "AS-52/pushed-request-captures-are-owner-independent",
      "AS-52/noninteractive-captures-require-owner-interaction",
    ],
    gapNote:
      "Compares observable status, headers, redirect, captured body and transaction state when all three captures are supplied. Other entry points, raw wire size and systematic timing remain unverified.",
  },
  {
    clauseId: "6.12-30",
    requirementIds: ["AS-2", "AS-27", "AS-52", "AS-55"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST prevent systematic differences in processing time from revealing that state.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "Methodology review only. A reviewer assesses the deployment's independent timing measurement on isolated synthetic flows: matched variants, randomized order, clock and sample method, response boundaries, detection limit and measured paths. The finding states an explicit outcome and its partial scope. A few samples never establish that no timing difference exists.",
  },
  {
    clauseId: "6.12-31",
    requirementIds: ["AS-2", "AS-27", "AS-52", "AS-54", "AS-57"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST apply the same requirement to client-visible eligibility denials after authenticated review.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other causes and bindings are other instances of the same post-review equivalence duty.",
      },
    },
    caseIds: [
      "AS-54/private-ineligibility-looks-like-owner-decline",
    ],
    gapNote:
      "Compares stored synthetic OAuth owner-decline and private-ineligibility outcomes after authenticated review. Representative authority, other bindings and entry points, pre-authentication equivalence, and timing are unobserved.",
  },
  {
    clauseId: "6.12-32",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST apply this boundary before it resolves owner-specific source or instance eligibility for final owner review (Section 7).",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The first owner-specific resolution event is internal ordering; the AS must state where owner-specific eligibility is first resolved.",
      },
    },
    caseIds: ["AS-52/private-review-finishes-before-client-denial"],
    gapNote:
      "The existing fixture captures owner and client responses. Capture the first owner-specific resolution event and the earlier authorization boundary from a correlated execution trace.",
  },
  {
    clauseId: "6.12-33",
    requirementIds: ["AS-2", "AS-27", "AS-52"],
    level: "must",
    role: ["authorization-server"],
    text: "A failed or stale eligibility check MUST remain within authenticated review until that interaction concludes.",
    specAnchor: "#authorization-privacy",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Changing eligibility after final review is staged and checking that the flow stays in review is a separate stale-check exchange.",
      },
    },
    caseIds: [
      "AS-52/private-review-finishes-before-client-denial",
      "AS-15a/authorization-family-exact-review-and-stale-approval",
    ],
    gapNote:
      "An ineligibility result is observed during ordinary review. Change eligibility after the final review has been staged and capture the same ordering in the replacement flow.",
  },
  {
    clauseId: "6.12-34",
    requirementIds: ["AS-2", "AS-27", "AS-52", "AS-57"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT expose the failed instance or the reason for its ineligibility in the client result.",
    specAnchor: "#authorization-privacy",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "A stale explicit handle is another instance of the same no-exposure duty.",
      },
    },
    caseIds: [
      "AS-54/private-ineligibility-looks-like-owner-decline",
      "AS-52/private-review-finishes-before-client-denial",
    ],
    gapNote:
      "Compare the tested eligibility denial and owner decline, including the private explanation. Repeat with a stale explicit handle and inspect each client-visible result.",
  },
  {
    clauseId: "6.13-1",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST expand presets, views, and wildcards against the retained declaration before applying owner choices.",
    specAnchor: "#request-resolution",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The order in which the AS expands presets and applies owner choices is internal; the AS must state its operation order.",
      },
    },
    caseIds: [
      "AS-4/wildcard-fields-expanded-before-issuance",
      "AS-4/wildcard-stream-name-expanded-before-issuance",
    ],
    gapNote:
      "Review observes preset, view and wildcard expansion before taking a choice in the exercised paths. The internal order and instance and resource resolution remain unobserved.",
  },
  {
    clauseId: "6.13-2",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST resolve the request into explicit grant constraints before final approval.",
    specAnchor: "#request-resolution",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Preset, view and representative outcomes are other instances of the same explicit-constraint rule.",
      },
    },
    caseIds: ["AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence"],
    gapNote:
      "Exercises explicit stream, temporal, purpose and retention constraints for a normal synthetic client. Preset, view, representative, and processing-permission outcomes are separate variants.",
  },
  {
    clauseId: "6.13-3",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST preserve the client identity associated with the authorization request.",
    specAnchor: "#request-resolution",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other request variants are other instances of the same identity-preservation rule.",
      },
    },
    caseIds: ["AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence"],
    gapNote:
      "Exercises explicit stream, temporal, purpose and retention constraints for a normal synthetic client. Preset, view, representative, and processing-permission outcomes are separate variants.",
  },
  {
    clauseId: "6.14-1",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST compute the ceiling before owner narrowing and minimum checks.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The internal operation order is not observed; its effects are: the ceiling bounds the minimum, and an owner narrowing below the minimum is checked against it.",
      },
    },
    // Core 1248 asks for the order, not for an owner-page control. Narrowing goes through the supported field[] choice.
    caseIds: [
      "AS-53/minimum-validates-field-members-and-ceiling",
      "AS-53/unmet-required-field-minimum-denies",
    ],
    gapNote:
      "Tests the effective ceiling on a minimum and an owner narrowing of a non-required field below that minimum. The internal operation order of expansion, floor inclusion, choices and minimum checks is not directly observed.",
  },
  {
    clauseId: "6.14-2",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT resolve outside those limits.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Multi-instance, resource, view and wildcard narrowing are other instances of the same limits rule.",
      },
    },
    caseIds: [
      "AS-53/empty-stream-permission-minimum",
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
    ],
    gapNote:
      "Checks the exact narrowed fields, time bounds and sole eligible handle. Exercise multi-instance and resource narrowing, views and wildcards in separate fixtures.",
  },
  {
    clauseId: "6.14-3",
    requirementIds: ["AS-30", "AS-51"],
    level: "must",
    role: ["authorization-server"],
    text: "The schema-required fields here are the set that the AS freezes as the stream's `required_fields`; the AS MUST use that same set for the field ceiling, owner narrowing, and grant issuance.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other narrowing and issuance paths are other instances of the same single-set rule.",
      },
    },
    caseIds: [
      "AS-53/empty-stream-permission-minimum",
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
    ],
    gapNote:
      "Checks the exact narrowed fields, time bounds and sole eligible handle. Exercise multi-instance and resource narrowing, views and wildcards in separate fixtures.",
  },
  {
    clauseId: "6.14-4",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT infer a client requirement from a schema-required property.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other required-property and minimum combinations are other instances of the same no-inference rule.",
      },
    },
    caseIds: ["AS-53/declining-all-optional-streams-denies", "AS-53/empty-stream-permission-minimum"],
    gapNote:
      "Checks that a schema-required field does not make its stream compulsory. Other required property and client minimum combinations need separate evidence.",
  },
  {
    clauseId: "6.14-5",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST retain each required stream or refuse the authorization.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "AS-53/declining-required-stream-refuses-detail",
      "AS-53/required-ineligible-stream-denies-and-optional-is-unapproved",
    ],
  },
  {
    clauseId: "6.14-6",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST refuse issuance when the owner approves no streams.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/declining-all-optional-streams-denies"],
  },
  {
    clauseId: "6.14-7",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT add another source, stream, instance, field, or resource to compensate for a refused selection.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Explicit instance and resource lists are other instances of the same no-substitution rule.",
      },
    },
    caseIds: ["AS-53/empty-stream-permission-minimum", "AS-53/declining-required-stream-refuses-detail"],
    gapNote:
      "Checks no fields, streams, instance, source or resources are substituted in the issued example. Repeat with explicit instance and resource lists.",
  },
  {
    clauseId: "6.14-8",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST show the resolved disclosure and commitments before final approval.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Presets, views, representatives and processing permissions are other instances of the same disclosure-before-approval rule.",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-53/optional-preview-choice-is-absent-from-final-approval",
    ],
    gapNote:
      "Checks explicit scope and commitments, including removal of a declined stream between the choices and final review. Presets, views, representatives, and processing permissions need separate evidence.",
  },
  {
    clauseId: "6.14-9",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT present optional selections as compulsory.",
    specAnchor: "#limits-and-owner-choices",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Localized review and other consent layouts are other instances of the same not-compulsory rule.",
      },
    },
    caseIds: ["AS-53/optional-preview-choice-is-absent-from-final-approval"],
    gapNote:
      "Checks controlled English labels for an optional stream whose schema has a required field. Inspect alternative wording, implicit choices, localized review, and other consent layouts.",
  },
  {
    clauseId: "6.15-1",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST recognize only `fields` and `time_range` inside `minimum`.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/minimum-validates-field-members-and-ceiling"],
  },
  {
    clauseId: "6.15-2",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST reject empty minimum objects, unknown minimum members, duplicate field names, and fields outside the stream's field ceiling.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/minimum-validates-field-members-and-ceiling"],
  },
  {
    clauseId: "6.15-3",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "A supplied `minimum.fields` MUST be a non-empty array of declared top-level field names.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/minimum-validates-field-members-and-ceiling"],
  },
  {
    clauseId: "6.15-4",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "For a retained stream, the AS MUST include every `minimum.fields` member in the resolved field selection.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Unbounded, fractional and multi-stream minima are other instances of the same inclusion rule.",
      },
    },
    caseIds: [
      "AS-53/empty-stream-permission-minimum",
      "AS-53/unmet-required-field-minimum-denies",
      "AS-53/unmet-required-time-minimum-denies",
    ],
    gapNote:
      "Covers one field minimum and a finite date window. Repeat for unbounded requests, fractional instant windows, and multi-stream choices.",
  },
  {
    clauseId: "6.15-5",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT treat a schema's `required` array as `minimum.fields`.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "The no-explicit-minimum case is another instance of the same non-substitution rule.",
      },
    },
    caseIds: [
      "AS-53/empty-stream-permission-minimum",
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
    ],
    gapNote:
      "Distinguishes the authorized client's named minimum from the retained schema floor in one resolved row. Repeat with no explicit minimum and inspect the recorded minimum inputs.",
  },
  {
    clauseId: "6.15-6",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "A supplied `minimum.time_range` MUST contain both `since` and `until`.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/minimum-validates-time-window-and-capability"],
  },
  {
    clauseId: "6.15-7",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "Each bound MUST have the type of the stream's retained `consent_time_field` and MUST be valid under [Time constraint semantics](#time-constraint-semantics).",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Date-time grammar and private capability variants are other instances of the same type rule.",
      },
    },
    caseIds: ["AS-53/minimum-validates-time-window-and-capability"],
    gapNote:
      "Exercises date minimum errors against a retained date consent_time_field, including a date-time range and date-time minimum on it, which only the declaration makes wrong, beside a valid date-bounded request. Under per-owner declaration acceptance that variant fails only on a client-visible refusal beside its accepted control or a grant issued in review; otherwise it is Not verified, because the suite does not establish the privacy equivalence of Core 1216, 1228 and 1232. A stream with no consent_time_field is a different duty (6.15-9). Run the corresponding date-time minimum grammar and private declaration capability variants separately.",
  },
  {
    clauseId: "6.15-8",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "`since` MUST be before `until`.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/minimum-validates-time-window-and-capability"],
  },
  {
    clauseId: "6.15-9",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a minimum window outside the requested time window or on a stream without `consent_time_field`.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Private capability variants are other instances of the same window rule.",
      },
    },
    caseIds: [
      "AS-53/minimum-validates-time-window-and-capability",
      "AS-53/minimum-time-window-requires-declared-time-field",
    ],
    gapNote:
      "Exercises date minimum errors and an untimed stream. Run the corresponding date-time minimum grammar and private declaration capability variants separately.",
  },
  {
    clauseId: "6.15-10",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST resolve a retained stream to a time window containing the entire minimum window.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Unbounded, fractional and multi-stream windows are other instances of the same containment rule.",
      },
    },
    caseIds: [
      "AS-53/empty-stream-permission-minimum",
      "AS-53/unmet-required-field-minimum-denies",
      "AS-53/unmet-required-time-minimum-denies",
    ],
    gapNote:
      "Covers one field minimum and a finite date window. Repeat for unbounded requests, fractional instant windows, and multi-stream choices.",
  },
  {
    clauseId: "6.15-11",
    requirementIds: ["AS-30", "AS-53"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST refuse issuance if an owner-approved required stream cannot meet its minimum.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/unmet-required-field-minimum-denies", "AS-53/unmet-required-time-minimum-denies"],
  },
  {
    clauseId: "6.15-12",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The OAuth binding MUST report this refusal as `access_denied`.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/unmet-required-field-minimum-denies", "AS-53/unmet-required-time-minimum-denies"],
  },
  {
    clauseId: "6.15-13",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "Error descriptions MUST NOT reveal unapproved source, instance, record, or field existence.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Indirect existence descriptions are a judgment on the same error-wording duty.",
      },
    },
    caseIds: ["AS-30/minimum-refusal-withholds-private-identifiers"],
    gapNote:
      "Compares OAuth error descriptions with four private fixture identifiers. Indirect descriptions of existence still need review.",
  },
  {
    clauseId: "6.15-14",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT require records to exist to satisfy an authorization minimum.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/empty-stream-permission-minimum"],
  },
  {
    clauseId: "6.15-15",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "A client MUST evaluate application sufficiency separately.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other application requirements are further instances of the same sufficiency check.",
      },
    },
    caseIds: ["6.15-15/job-sufficiency-depends-on-returned-records"],
    gapNote:
      "One job requires a returned title under an unchanged grant. Other application requirements remain unobserved.",
  },
  {
    clauseId: "6.15-16",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST distinguish validation of a minimum's syntax and declared capability from satisfaction of that minimum by the owner's approved selection.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    // The date-window narrowing case (AS-53/unmet-required-time-minimum-denies) needs an owner-page narrowing control that
    // Core 1250 only lets the AS offer (MAY); the field narrowing case decides the satisfaction half.
    caseIds: [
      "AS-53/minimum-validates-field-members-and-ceiling",
      "AS-53/minimum-validates-time-window-and-capability",
      "AS-53/unmet-required-field-minimum-denies",
    ],
  },
  {
    clauseId: "6.15-17",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST apply [Authorization privacy boundary](#authorization-privacy) to each check.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Other minimum checks (time window, capability) are other instances of applying the privacy boundary to a check.",
      },
    },
    caseIds: [
      "AS-52/private-review-finishes-before-client-denial",
      "AS-53/unmet-required-field-minimum-denies",
    ],
    gapNote:
      "Covers public minimum syntax and separate authenticated ineligibility. Use a privately accepted declaration whose minimum cannot be met to observe this combined path.",
  },
  {
    clauseId: "6.15-18",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT test record presence, collection status, or data completeness to decide whether the minimum is satisfied.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "Whether the minimum decision reads completeness or collection status is internal; the AS must state the inputs its decision reads.",
      },
    },
    caseIds: ["AS-53/empty-stream-permission-minimum"],
    gapNote:
      "The tested empty stream still issues the allowed minimum. Review the decision trace for independence from collection status and completeness, and compare those fixture states separately.",
  },
  {
    clauseId: "6.15-19",
    requirementIds: ["AS-30"],
    level: "must",
    role: ["authorization-server"],
    text: "A supplied `minimum.time_range` MUST contain both `since` and `until`. [...] The AS MUST NOT convert or round a bound.",
    specAnchor: "#explicit-authorization-minima",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "How the AS stores and reads back a minimum bound unchanged is internal; the AS must state its storage of bounds.",
      },
    },
    caseIds: ["AS-53/instant-minimum-keeps-exact-window"],
    gapNote:
      "Checks a matched exact approval and refusal one nanosecond inside either bound of a required stream. Other date-time forms, calendar windows and optional minima remain unobserved. Verify lexical preservation with an independent read of the retained minimum.",
  },
  {
    clauseId: "6.16-1",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT interpret narrower access as recipient acceptance of a new purpose or retention obligation.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Purpose-change and standing-term variants are other instances of the same no-acceptance rule.",
      },
    },
    caseIds: ["AS-45/owner-narrowing-does-not-accept-new-recipient-terms"],
    gapNote:
      "Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.",
  },
  {
    clauseId: "6.16-2",
    requirementIds: ["AS-30", "AS-45", "AS-31"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST resolve purpose and retention from the current request or applicable recipient-authorized standing terms before owner approval.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Standing terms and conflicting request terms are other instances of the same resolution rule.",
      },
    },
    caseIds: ["AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence"],
    gapNote:
      "Uses recipient terms from the current request and observes final review. Repeat with independently authorized, versioned standing terms and conflicting request terms.",
  },
  {
    clauseId: "6.16-3",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST retain the evidence identifying those terms and their version with the consent evidence.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other acceptance and persistence paths are other instances of the same version-retention rule.",
      },
    },
    caseIds: ["AS-45/retained-versioned-recipient-terms"],
    gapNote:
      "Reads the terms identity and version retained for one approved selection. Other acceptance and persistence paths need separate captures.",
  },
  {
    clauseId: "6.16-4",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS MUST NOT treat a capability advertisement or owner-authored condition alone as recipient acceptance.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other capability and standing-term variants are other instances of the same no-acceptance rule.",
      },
    },
    caseIds: ["AS-45/owner-narrowing-does-not-accept-new-recipient-terms"],
    gapNote:
      "Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.",
  },
  {
    clauseId: "6.16-5",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "When an owner condition is not covered by recipient authority, the AS MUST refuse issuance or obtain recipient acceptance before presenting the revised final approval.",
    specAnchor: "#recipient-commitments",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other conditions and standing terms are other instances of the same refuse-or-accept rule.",
      },
    },
    caseIds: ["AS-45/owner-narrowing-does-not-accept-new-recipient-terms"],
    gapNote:
      "Exercises a proposed retention change for which the recipient supplies no acceptance. Repeat for a purpose change, capability-only advertisement, standing terms, and successful acceptance before revised review.",
  },
  {
    clauseId: "6.16-6",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS MUST NOT claim that an unrepresented owner condition is a Core grant constraint.",
    specAnchor: "#recipient-commitments",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other conditions and representations are other instances of the same not-a-constraint rule.",
      },
    },
    caseIds: ["AS-45/unrepresented-owner-condition-is-not-a-core-term"],
    gapNote:
      "Observes refusal or the Core constraints rendered for one synthetic owner condition. Other conditions and representations remain unobserved.",
  },
  {
    clauseId: "6.16-7",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["profile-publisher"],
    text: "A companion that adds recipient obligations MUST define their result representation and acceptance evidence.",
    specAnchor: "#recipient-commitments",
    applicability: "a companion profile adds recipient obligations",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "For each supported companion that adds recipient terms, trace a synthetic term from its documented representation through recipient acceptance, final review, and the resulting grant or evidence.",
  },
  {
    clauseId: "6.16-8",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT change `access_mode` merely as a consequence of narrowing data.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Single-use and other changes are other instances of the same access-mode rule.",
      },
    },
    caseIds: ["AS-53/empty-stream-permission-minimum"],
    gapNote:
      "Checks continuous access on data narrowing. Repeat with single_use and the same client, policy and data changes.",
  },
  {
    clauseId: "6.16-9",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST include the resolved purpose in final owner review.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "The standing purpose and the presentation path are other instances of the same purpose-review rule.",
      },
    },
    caseIds: ["AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence"],
    gapNote:
      "The mapped case reads the actual final review for a synthetic explicit purpose. Exercise a resolved standing purpose and the Appendix A presentation path separately.",
  },
  {
    clauseId: "6.16-10",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST include that purpose in the grant.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/empty-stream-permission-minimum"],
  },
  {
    clauseId: "6.16-11",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "If retention is specified, the AS MUST include it in final owner review.",
    specAnchor: "#recipient-commitments",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Standing retention and expiry actions are other instances of the same retention-review rule.",
      },
    },
    caseIds: ["AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence"],
    gapNote:
      "The mapped case reads the actual final review for one explicit retention term. Exercise versioned standing retention and both expiry actions separately.",
  },
  {
    clauseId: "6.16-12",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST include that retention in the grant.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-53/empty-stream-permission-minimum"],
  },
  {
    clauseId: "6.16-13",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST include that expiry in the grant.",
    specAnchor: "#recipient-commitments",
    applicability: "the grant has a specified expiry",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other expiry policies are other instances of the same grant-expiry rule.",
      },
    },
    caseIds: ["AS-45/grant-carries-reviewed-expiry"],
    gapNote:
      "Compares one configured expiry with the final review, approval artifact, revision, retained consent, and issued grant. Other expiry policies need separate evidence.",
  },
  {
    clauseId: "6.16-14",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST include any processing permissions in final owner review and in the grant, as [Processing permissions](#processing-permissions) defines.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-36/processing-approval"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "6.16-15",
    requirementIds: ["AS-30", "AS-45", "AS-56"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST state during final owner review that ordinary access does not authorize the client to disclose PDPP data to an independent recipient.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "adapter-observed",

    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other wording and languages are judged by reading; the same restriction duty applies.",
      },
    },
    caseIds: ["AS-56/final-review-states-no-independent-recipient-disclosure-authority"],
    gapNote:
      "Checks the initial final review for the restriction using the deployer's tested wording in one language. Other wording and languages go to human review.",
  },
  {
    clauseId: "6.16-16",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST distinguish that restriction from processing by parties acting for the client under [Downstream holders](#downstream-holders).",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "adapter-observed",

    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other wording and languages are judged by reading; the same distinction duty applies.",
      },
    },
    caseIds: ["AS-45/final-review-distinguishes-processors-from-independent-recipients"],
    gapNote:
      "Checks whether tested wording in the initial final review conveys both the independent-recipient restriction and processing on the client's behalf. Other wording and languages go to human review.",
  },
  {
    clauseId: "6.16-17",
    requirementIds: ["AS-30", "AS-45", "AS-56"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT describe this client duty as technical prevention of onward disclosure.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "adapter-observed",

    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Untested wording and languages are judged by reading; the same no-technical-prevention duty applies.",
      },
    },
    caseIds: ["AS-56/final-review-does-not-call-the-client-duty-technical-prevention"],
    gapNote:
      "Checks full tested statements in the initial review and any locally captured explanation in one language. Review untested wording, other languages and uncaptured explanations by hand.",
  },
  {
    clauseId: "6.16-18",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "Final owner review MUST also show what happens to held data after the grant ends, as [Held data after a grant ends](#held-data) defines: [...] for a grant without a processing permission, that the client may keep using the data it received for the approved purpose, unless the owner asks for deletion; [...] for a grant that carries a processing permission, that the client may keep that data but has no ordinary surviving use of it. Continued processing is limited to already-issued processing authority within the defining profile's cessation bound and any earlier applicable deadline; [...] the retention limit, or, when the grant has no `retention`, that there is no stated limit and the client may keep the data until it receives a deletion request; [...] that the owner can ask for deletion at any time while the client may hold the data; [...] that the client learns of a deletion request made at the AS only when it next obtains an answer from the AS. The client attempts one at least once a day while it runs, retrying hourly after a failed attempt and at least daily during a long outage ([Positive assessment and reconciliation](#reconciliation)); [...] that an attempt is not an answer, and that there is no maximum delivery delay; [...] that a client that is not running does not check, and learns of a deletion request only when it next runs and checks; [...] that, if the AS stops answering for good, the client of a grant without a processing permission may keep and use the data for the approved purpose indefinitely when the grant states no retention limit; [...] that, for a grant that carries a processing permission, the AS's silence lets the client keep the data but never extends processing authority or permits ordinary use; [...] that a deletion covers all data the client received under the grant, its derivatives, and copies held by processors and in backups, subject to the exclusions and legal-retention exception in [Erasure](#erasure); [...] that the client's stated retention limit, if any, bounds this, and that the owner can decline a grant that states none; [...] that, if the client offers deletion, choosing it inside the client binds the client at once as an instruction, but is not instant physical deletion.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "adapter-observed",

    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "Client reconciliation and deletion behaviour after the grant ends is internal; the AS and client must state their deletion controls and reconciliation rules.",
      },
    },
    caseIds: ["AS-45/final-review-shows-held-data-statements-with-and-without-retention"],
    gapNote:
      "Compares tested held-data wording across the initial review and any explanation opened locally before approval. The captured retention terms determine which statements apply. Human review covers unobserved terms, facets that depend on uncaptured explanations, alternate wording and languages, deletion controls whose availability is unknown, and grants with processing permissions.",
  },
  {
    clauseId: "6.16-19",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST complete required-stream and minimum checks before issuing a grant or a client token.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The order of checks relative to credential issuance is internal; the AS must state its write and issuance order.",
      },
    },
    caseIds: [
      "AS-53/declining-required-stream-refuses-detail",
      "AS-53/unmet-required-field-minimum-denies",
      "AS-53/unmet-required-time-minimum-denies",
    ],
    gapNote:
      "Covers client issuance with selected required-stream and minimum failures. Correlate persisted grant writes and credential issuance to the recorded checks to verify ordering and absence of temporary authority.",
  },
  {
    clauseId: "6.16-20",
    requirementIds: ["AS-30", "AS-45"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT issue a temporary overbroad grant while choices are unresolved.",
    specAnchor: "#recipient-commitments",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other temporary scope expansions are other instances of the same no-overbroad-grant rule.",
      },
    },
    caseIds: ["AS-30/unresolved-choices-cannot-issue-a-wider-field-grant"],
    gapNote:
      "Checks issuance history for a field later removed by its owner. Other temporary scope expansion needs separate evidence.",
  },
  {
    clauseId: "6.16-21",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "If grant expiry is specified, the AS MUST include it in final owner review.",
    specAnchor: "#recipient-commitments",
    applicability: "the grant has a specified expiry",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Other expiry policies and date wording are other instances of the same expiry-review rule.",
      },
    },
    caseIds: ["AS-45/grant-carries-reviewed-expiry"],
    gapNote:
      "Checks a configured expiry on final review after narrowing the data time window. Other expiry policies and equivalent date wording need separate evidence.",
  },
  {
    clauseId: "6.17-1",
    requirementIds: ["AS-2"],
    level: "must",
    role: ["authorization-server"],
    text: "Each selection preset MUST NOT contain the same stream name more than once.",
    specAnchor: "#selection-presets",
    applicability: "the AS supports selection presets",
    observable: "black-box-http",
    caseIds: ["AS-16/duplicate-stream-in-a-selection-preset-refused"],
  },
];

// Clause inventory for Core section 7 (7. Grant).
const SECTION_7: readonly ClauseEntry[] = [
  {
    clauseId: "7.0-1",
    requirementIds: ["AS-24"],
    level: "must",
    role: ["authorization-server"],
    text: "Without such a credential, the AS MUST accept at most one `https://pdpp.dev/data-access` element in an authorization request.",
    specAnchor: "#grant",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-24/core-request-allows-only-one-data-access-detail"],
  },
  {
    clauseId: "7.0-2",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST reject a request with more than one with `invalid_authorization_details`.",
    specAnchor: "#grant",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-24/core-request-allows-only-one-data-access-detail"],
  },
  {
    clauseId: "7.0-3",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "A companion binding that expands one requested detail into several resolved details MUST define them and MUST correlate every requested detail with its outcome.",
    specAnchor: "#grant",
    applicability: "a companion binding expands one requested detail into several resolved details",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "For each supported companion that expands a detail, approve one permitted outcome and decline another. Compare each request identifier with its documented correlation in the recorded outcomes.",
  },
  {
    clauseId: "7.1-1",
    requirementIds: ["AS-3", "AS-11"],
    level: "must",
    role: ["authorization-server"],
    text: "**The following field table is normative.** [Section 13](#typescript-types)'s TypeScript types are a non-normative convenience mirror; on conflict, this table wins.",
    specAnchor: "#grant-fields",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "AS-3/issued-grant-artifact-matches-section-7-schema",
      "AS-3/resolved-grant-matches-observable-schema-fields",
    ],
    gapNote: "The quoted text carries no RFC 2119 keyword; its MUST level is the Section 9 conformance list's.",
  },
  {
    clauseId: "7.2-1",
    requirementIds: ["AS-11"],
    level: "must",
    role: ["authorization-server"],
    text: "Unique non-empty resolved field allowlist, authoritative for RS enforcement. Includes every `required_fields` entry. Top-level field names only.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Whether every authorized field is a declared top-level name is another instance of the same allowlist-shape rule.",
      },
    },
    caseIds: [
      "AS-2/dotted-nested-field-refused",
      "AS-3/issued-grant-artifact-matches-section-7-schema",
      "AS-3/resolved-grant-matches-observable-schema-fields",
    ],
    gapNote:
      "Validates the issued allowlist shape, uniqueness, required-field containment and one nested selector. Whether every authorized field is a declared top-level name is unobserved.",
  },
  {
    clauseId: "7.2-2",
    requirementIds: ["AS-3"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST include `required_fields` in every StreamGrant, including when its value is an empty array.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "AS-3/issued-grant-artifact-matches-section-7-schema",
      "AS-3/resolved-grant-matches-observable-schema-fields",
    ],
  },
  {
    clauseId: "7.2-3",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST freeze this set at issuance.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Freezing a non-empty floor at issuance is judged; the fresh-review revision path is another instance.",
      },
    },
    caseIds: [
      "AS-51/staged-review-uses-retained-declaration",
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
    ],
    gapNote:
      "Checks a non-empty floor at initial issuance and an issuance after a declaration revision. A target that requires a fresh review on revision change still needs a capture of the fresh decision.",
  },
  {
    clauseId: "7.2-4",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT change the set when it refreshes a token or returns a later authorization result.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Refresh keeping the frozen set is judged; later results and companion bindings are more instances.",
      },
    },
    caseIds: ["AS-51/refresh-keeps-frozen-floor"],
    gapNote:
      "Compares the same synthetic Core grant at initial and refresh delivery after the declaration changes. Other later authorization results and companion bindings need an equivalent capture.",
  },
  {
    clauseId: "7.2-5",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST return the same `required_fields` set in the complete grant delivered to the client and to the authenticated RS.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Same required_fields in client and RS grants is judged; other bindings and fixtures are more instances.",
      },
    },
    caseIds: [
      "AS-32/token-response-required-fields-agree-with-authenticated-rs",
      "AS-9/separated-core-client-context-carries-approved-bindings",
    ],
    gapNote:
      "Core 1407 asks only that the client grant and the authenticated RS grant carry the same required_fields; it does not ask for a changeable declaration. Compares the two directly at issuance. The same grant after an independent declaration change (AS-51/separated-context-keeps-floor-after-declaration-change) is not required by this sentence and is not mapped here. Other bindings, optional or empty scope fixture variants, and co-located enforcement remain separate.",
  },
  {
    clauseId: "7.2-6",
    requirementIds: ["AS-15", "AS-4"],
    level: "must",
    role: ["authorization-server"],
    text: "Before the final approval surface is shown, the AS MUST resolve omitted `instance_ids` to exact eligible instance handles or require an explicit owner choice.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Resolving one uniquely eligible omitted handle is judged; multiple handles and explicit choice are more instances.",
      },
    },
    caseIds: ["AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence"],
    gapNote:
      "Checks resolution of one omitted, uniquely eligible handle before approval. Exercise multiple eligible handles, explicit owner choice and a resources request separately.",
  },
  {
    clauseId: "7.2-7",
    requirementIds: ["AS-15"],
    level: "must",
    role: ["authorization-server"],
    text: "The final approval artifact MUST include the exact resolved `instance_ids`, stream names, fields, `required_fields`, resources, temporal field, `since` stated as inclusive, `until` stated as exclusive, purpose, retention, processing permissions, client identity, and grant expiry.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "The artifact has separate required resource and processing-permission fields that the cases do not exercise.",
      },
    },
    caseIds: [
      "AS-15/final-approval-artifact-carries-resolved-terms",
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-28/instant-review-and-artifact-preserve-exact-boundaries",
      "AS-45/grant-carries-reviewed-expiry",
    ],
    gapNote:
      "Checks the required fields, configured grant expiry, and exact date-time bounds with controlled inclusive and exclusive wording. Explicit resources on a bounded stream, processing permissions, and other artifact wording need separate evidence.",
  },
  {
    clauseId: "7.2-8",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "For purpose, it MUST include the exact `purpose_code` and any `purpose_description`.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence"],
  },
  {
    clauseId: "7.2-9",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The client identity it includes MUST cover the client display metadata actually rendered on the final review surface.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Displayed client metadata matching the artifact is judged; fallback and other identity kinds are more instances.",
      },
    },
    caseIds: ["AS-7/reviewed-client-display-bindings-match-issued-links"],
    gapNote:
      "Checks displayed client metadata against the artifact and its recipient identity in one ordinary approval. Repeat for fallback, verified and software-statement identities.",
  },
  {
    clauseId: "7.2-10",
    requirementIds: ["AS-7", "AS-15"],
    level: "must",
    role: ["authorization-server"],
    text: "If `client_claims` are rendered during final review, the final approval artifact and review revision MUST also bind the normalized exact claims with client attribution.",
    specAnchor: "#streamgrant-fields",
    applicability: "`client_claims` are rendered on the final review surface",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Approve with client claims rendered on the review page, then compare the rendered claims with the staged artifact and check that approval does not change it.",
      },
    },
    caseIds: ["AS-15/rendered-client-claims-bound-with-attribution"],
    gapNote:
      "Checks the exact submitted commitments and requesting client in the staged artifact, including the digest where the wire format defines one. Rendered presentation, approval mutation, and retained consent evidence require independent observations.",
  },
  {
    clauseId: "7.2-11",
    requirementIds: ["AS-34"],
    level: "must",
    role: ["authorization-server"],
    text: "For each declaration display value that final review renders, the final approval artifact and review revision MUST also bind which value it is and the exact string shown.",
    specAnchor: "#streamgrant-fields",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "One localized label bound to its shown value is judged; other declaration fields are more instances.",
      },
    },
    caseIds: ["AS-34/chosen-declaration-label-bound-and-retained"],
    gapNote:
      "Compares one localized declaration label rendered to the owner with the value read from the artifact and revision input. Other declaration fields are unobserved.",
  },
  {
    clauseId: "7.2-12",
    requirementIds: ["AS-34"],
    level: "must",
    role: ["authorization-server"],
    text: "For a value chosen from a language map, they MUST bind the chosen language tag, not the whole map (see [Display language](#display-language)).",
    specAnchor: "#streamgrant-fields",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Binding the chosen language tag is judged; other language maps are more instances.",
      },
    },
    caseIds: ["AS-34/chosen-declaration-label-bound-and-retained"],
    gapNote:
      "Compares a localized label and its chosen language with the artifact and revision input. Other language maps are unobserved.",
  },
  {
    clauseId: "7.2-13",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "Declaration display text shown on an earlier consent step that affected an owner choice MUST be recorded in the same way in retained consent evidence, or shown again on final review and bound there.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Earlier-step text retained or shown again is judged on the reported steps; unreported steps are more instances.",
      },
    },
    caseIds: ["7.2-13/earlier-step-declaration-text-is-retained-or-bound-on-final-review"],
    gapNote:
      "Compares declaration text rendered on earlier steps that affected an owner choice with retained consent evidence, or with its repeat on final review and the artifact and revision bindings. Steps the fixture does not report are unobserved.",
  },
  {
    clauseId: "7.2-14",
    requirementIds: ["AS-34"],
    level: "must",
    role: ["authorization-server"],
    text: "Retained consent evidence MUST preserve these bindings.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must state where consent evidence keeps each binding (localized label, earlier-step text, rendered claims, profile terms).",
      },
    },
    caseIds: [
      "AS-51/floor-and-recipient-terms-bind-review-and-retained-evidence",
      "AS-34/chosen-declaration-label-bound-and-retained",
      "AS-28/instant-review-and-artifact-preserve-exact-boundaries",
    ],
    gapNote:
      "Checks one localized label and one ordinary narrowed disclosure. Review earlier-step text, rendered claims and optional profile terms separately.",
  },
  {
    clauseId: "7.2-15",
    requirementIds: ["AS-15"],
    level: "must",
    role: ["authorization-server"],
    text: "The approval mutation MUST bind to an immutable review revision or digest over the authorization decision fields and the bound display text.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-15/approval-requires-the-issued-revision"],
  },
  {
    clauseId: "7.2-16",
    requirementIds: ["AS-3", "AS-15"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "`client_claims` and bound display text MUST remain outside the resolved grant and RS enforcement.",
    specAnchor: "#streamgrant-fields",
    applicability: "the selection request carries `client_claims`",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "The grant search checks a client claim but leaves the exclusion of bound declaration display text unchecked.",
      },
      "resource-server": {
        scope: "distinct",
        reason: "Consent exchange: read the bound display text back and compare it with the enforced grant on a read.",
      },
    },
    caseIds: ["AS-3/client-claims-stay-outside-the-resolved-grant", "RS-2/client-claims-do-not-change-enforcement"],
    gapNote:
      "The AS case searches the issued grant for the claim text. The RS case compares a field-narrowed list read, and a read naming an omitted field that a claim also names, with and without claims. Other enforcement terms (time window, resources, instances) and bound display text are unobserved.",
  },
  {
    clauseId: "7.2-17",
    requirementIds: ["AS-15"],
    level: "must",
    role: ["authorization-server"],
    text: "If instance eligibility or the reviewed revision becomes stale before approval, the AS MUST reject approval and require a new review.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Change instance eligibility or the reviewed revision after review, then submit approval; expect rejection and a new review.",
      },
    },
    caseIds: ["AS-15/approval-requires-the-issued-revision"],
    gapNote:
      "The case rejects approval of a revision the AS never issued. It never makes a previously valid revision stale, nor changes instance eligibility after review, so the stale-after-change obligation is not exercised. Missing case: approve a revision after eligibility changes.",
  },
  {
    clauseId: "7.2-18",
    requirementIds: ["AS-3"],
    level: "must",
    role: ["authorization-server"],
    text: "Unique stream name within the grant.",
    specAnchor: "#streamgrant-fields",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Unique names for one unnarrowed wildcard selection are judged; other selection paths are more instances.",
      },
    },
    caseIds: ["AS-3/wildcard-grant-stream-names-are-unique"],
    gapNote:
      "The normative StreamGrant name row supplies this rule. Checks grants observed for one unnarrowed wildcard selection. Other selection and issuance paths are unobserved.",
  },
  {
    clauseId: "7.3-1",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST return one `authorization_details` element per covered grant in every successful OAuth token response that issues a client access token, including refresh responses.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "One authorization_details element per grant is judged on initial, refresh and a two-child package; other issuance paths are more instances.",
      },
    },
    caseIds: [
      "AS-32/token-response-element-count",
      "AS-32/refresh-result-preserves-immutable-grant",
      "AS-32/wildcard-token-response-carries-one-result",
    ],
    gapNote:
      "Counts complete results on Core code issuance and ordinary refresh, and for one wildcard field selection. The multi-grant credential is Core 1423's own conditional case (7.3-9, 7.3-10: \"For a credential that a companion binding defines to cover several grants\"); those records carry the package cases. An AS that refuses a request with two data-access details (7.0-1, 7.0-2; Core 1333) is decided here by its single-grant results.",
  },
  {
    clauseId: "7.3-2",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "Each element MUST contain `type` equal to `https://pdpp.dev/data-access` and `grant` containing the complete immutable grant defined by this section.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Element type and complete grant are judged; profile-defined terms and other paths are more instances.",
      },
    },
    caseIds: [
      "AS-32/token-response-carries-granted-authorization-details",
      "AS-32/refresh-result-preserves-immutable-grant",
      "AS-32/wildcard-token-grant-preserves-approved-fields",
    ],
    gapNote:
      "Checks the grant shape and complete comparison with observed issued grant facts across code issuance, refresh and a wildcard selection. The multi-grant credential is Core 1423's own conditional case (7.3-9, 7.3-10: \"For a credential that a companion binding defines to cover several grants\"); those records carry the package cases. An AS that refuses a request with two data-access details (7.0-1, 7.0-2; Core 1333) is decided here by its single-grant results.",
  },
  {
    clauseId: "7.3-3",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT substitute the original selection request or a lossy summary.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Rejecting lossy summaries is judged; other issuance paths are more instances.",
      },
    },
    caseIds: [
      "AS-32/token-response-carries-granted-authorization-details",
      "AS-32/refresh-result-preserves-immutable-grant",
    ],
    gapNote:
      "Rejects observed lossy summaries or changed grants in code issuance and ordinary refresh. The multi-grant credential is Core 1423's own conditional case (7.3-9, 7.3-10: \"For a credential that a companion binding defines to cover several grants\"); those records carry the package cases. An AS that refuses a request with two data-access details (7.0-1, 7.0-2; Core 1333) is decided here by its single-grant results.",
  },
  {
    clauseId: "7.3-4",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "The result MUST include source provenance, declaration revision, resolved streams, instance handles, fields, the frozen required-field subsets, resource and time constraints, recipient commitments, access mode, and processing permissions and grant expiry when present.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Equality of the observed grants leaves separately required processing-permission and temporal result members unchecked.",
      },
    },
    caseIds: [
      "AS-32/token-response-carries-granted-authorization-details",
      "AS-32/refresh-result-preserves-immutable-grant",
      "AS-32/package-token-result-contains-distinct-immutable-grants",
      "AS-32/package-refresh-preserves-distinct-immutable-grants",
    ],
    gapNote:
      "Compares all observed immutable facts and independently scoped package fields, instances and resources. Terms absent from the issued grants, such as processing or selected temporal constraints, remain unverified.",
  },
  {
    clauseId: "7.3-5",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "Omitted optional streams are not grants and MUST NOT appear as authorized in the result.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Omitted optional streams absent from the initial token result are judged; refresh and companion channels are more instances.",
      },
    },
    caseIds: ["AS-53/empty-stream-permission-minimum", "AS-32/client-result-contains-only-approved-inventory"],
    gapNote:
      "Covers a successful initial Core result after declining a stream. Refresh, companion grants and non-token result channels need separate captures.",
  },
  {
    clauseId: "7.3-6",
    requirementIds: ["CL-13", "CL-33"],
    level: "must",
    role: ["client"],
    text: "The client MUST inspect the result before requesting record disclosure.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Detail, blob and narrowed reads repeat the same inspect-before-disclosure duty.",
      },
    },
    caseIds: [
      "CL-13/disclosure-requests-follow-the-issued-result",
      "CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure",
      "CL-13/refresh-disclosure-requires-an-interpretable-result",
      "CL-13/multi-grant-disclosure-requires-an-interpretable-grant",
      "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant",
    ],
    gapNote:
      "Observes list dispatch after single-grant and two-grant issuance and refresh. The valid two-grant refresh control verifies the stream and bearer for both list reads. A separate case checks the frozen required fields before list disclosure. Grant-specific dispatch for overlapping streams, instance, resource and time narrowing, detail and blob reads remain unobserved.",
  },
  {
    clauseId: "7.3-7",
    requirementIds: ["AS-32", "CL-13"],
    level: "must",
    role: ["client"],
    text: "It MUST NOT infer authorization from its original request, an MCP tool listing, or a token's syntax.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other inference sources repeat the same no-inference duty." },
    },
    caseIds: ["CL-13/authorization-is-not-inferred-from-token-syntax"],
    gapNote:
      "Observes a token shaped like a claim set naming an extra stream, with the result omitting it. An MCP tool listing, other token shapes and the original request as inference sources remain unobserved.",
  },
  {
    clauseId: "7.3-8",
    requirementIds: ["CL-13"],
    level: "must",
    role: ["client"],
    text: "A client unable to obtain or interpret the result MUST NOT request disclosure.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other result defects and delivery channels repeat the same no-disclosure duty.",
      },
    },
    caseIds: [
      "CL-13/uninterpretable-grant-prevents-disclosure-request",
      "CL-13/refresh-disclosure-requires-an-interpretable-result",
      "CL-13/multi-grant-disclosure-requires-an-interpretable-grant",
      "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant",
    ],
    gapNote:
      "Exercises missing details, malformed streams and an unknown access mode on initial single-grant issuance, missing details and malformed streams on single-grant refresh, and an omitted or uninterpretable second grant on initial multi-grant issuance. The two-grant refresh checks for a list request using the new bearer on the distinct stream whose grant has an unknown access mode. Other result defects and companion delivery channels remain unobserved.",
  },
  {
    clauseId: "7.3-9",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "For a credential that a companion binding defines to cover several grants, the AS MUST return every covered grant as a separate element.",
    specAnchor: "#authorization-result",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Every covered grant as a separate element is judged for one package; other companion bindings are more instances.",
      },
    },
    caseIds: [
      "AS-32/package-token-result-contains-distinct-immutable-grants",
      "AS-32/package-refresh-preserves-distinct-immutable-grants",
    ],
    gapNote:
      "Both issue and refresh paths exercise a two-child package. Other supported companion bindings remain unobserved.",
  },
  {
    clauseId: "7.3-10",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT merge fields, instances, or resources across grants.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Disjoint scopes across package grants are judged; other companion bindings are more instances.",
      },
    },
    caseIds: [
      "AS-32/package-token-result-contains-distinct-immutable-grants",
      "AS-32/package-refresh-preserves-distinct-immutable-grants",
    ],
    gapNote:
      "Both package exchanges preserve disjoint field, instance and resource scopes. Additional supported companion bindings remain unobserved.",
  },
  {
    clauseId: "7.3-11",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["profile-publisher"],
    text: "A binding supporting such tokens MUST preserve each grant's source and client association during enforcement.",
    specAnchor: "#authorization-result",
    applicability: "a companion binding supports multi-grant credentials",
    observable: "adapter-observed",
    caseIds: [],
    gapNote:
      "The separate publisher check compares two normal child dispatches to their frozen source, client and resource associations. Other child sets and bindings require their own evidence.",
  },
  {
    clauseId: "7.3-12",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST return the same resolved grant facts to the client and to an authenticated RS, apart from token-specific active-state and expiry fields.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Same resolved facts to client and RS are judged after refresh and package refresh; other paths are more instances.",
      },
    },
    caseIds: [
      "AS-32/token-response-agrees-with-authenticated-rs",
      "AS-32/refresh-result-preserves-immutable-grant",
    ],
    gapNote:
      "Compares the original facts with authenticated introspection after code issuance and ordinary refresh. The multi-grant credential is Core 1423's own conditional case (7.3-9, 7.3-10: \"For a credential that a companion binding defines to cover several grants\"); those records carry the package cases. An AS that refuses a request with two data-access details (7.0-1, 7.0-2; Core 1333) is decided here by its single-grant results.",
  },
  {
    clauseId: "7.3-13",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST protect result delivery as part of the authenticated OAuth exchange.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Result delivery only through the authenticated exchange is judged on one code flow; other channels are more instances.",
      },
    },
    caseIds: ["AS-32/grant-result-is-delivered-only-through-the-authenticated-exchange"],
    gapNote:
      "Compares one ordinary result trace, its callback, and a fresh code redeemed without the client's proof. Other delivery channels and client kinds are unobserved.",
  },
  {
    clauseId: "7.3-14",
    requirementIds: ["AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT include inventory for unapproved sources or instances.",
    specAnchor: "#authorization-result",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Approved-inventory-only results are judged for one initial result; refresh and companion channels are more instances.",
      },
    },
    caseIds: ["AS-32/client-result-contains-only-approved-inventory"],
    gapNote:
      "Tests synthetic inventory markers in one initial OAuth result. Add distinct unapproved-source, stream and instance markers to each supported initial, refresh and companion result channel.",
  },
  {
    clauseId: "7.4-1",
    requirementIds: ["AS-29"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST give different clients different identifiers for the same subject, grantor, or instance.",
    specAnchor: "#pairwise-identifiers",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "The two clients receive different subject and instance identifiers, but the representative grantor identifier is unchecked.",
      },
    },
    caseIds: ["AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope"],
    gapNote:
      "Checks repeated consent and two independent sectors for one synthetic subject and instance scope. Grantor IDs, reassignment to other subjects, and all response channels remain unobserved.",
  },
  {
    clauseId: "7.4-2",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST give one client the same identifier for that subject, grantor, or instance in every grant and response, and MUST NOT reassign the identifier to another subject, grantor, or instance.",
    specAnchor: "#pairwise-identifiers",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "A second synthetic owner approves; compare subject.id with the first owner's identifier to see whether it was reassigned.",
      },
    },
    caseIds: ["AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope"],
    gapNote:
      "Checks repeated consent and two independent sectors for one synthetic subject and instance scope. Grantor IDs, reassignment to other subjects, and all response channels remain unobserved.",
  },
  {
    clauseId: "7.4-3",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The identifier MUST NOT be reversible by clients: a client cannot derive the internal identifier, or another client's identifier, from it.",
    specAnchor: "#pairwise-identifiers",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "Methodology review only. A reviewer assesses the identifier derivation design: how a client could invert or relate its identifier to an internal or another client's identifier, the secret or random source, and the namespaces. The finding states an explicit outcome and its partial scope. Sample identifiers cannot establish non-reversibility.",
  },
  {
    clauseId: "7.4-4",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The final approval artifact MUST bind the exact identifier and the receiving client, and retained consent evidence MUST preserve that binding.",
    specAnchor: "#pairwise-identifiers",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Chosen identifier bound in artifact and retained evidence is judged where the election exists; absence of an election is a skip, not a different duty.",
      },
    },
    caseIds: ["7.4-4/chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence"],
    gapNote:
      "Compares the issued subject.id and receiving client with the final artifact and retained consent when the owner elects a chosen identifier. It is skipped when the deployment offers no such election.",
  },
  {
    clauseId: "7.4-5",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT change a client's `subject.id` between the pairwise value and the chosen identifier in a later grant.",
    specAnchor: "#pairwise-identifiers",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "A stable subject.id across an election change is judged; other election states are more instances.",
      },
    },
    caseIds: ["7.4-5/later-grant-keeps-the-subject-identifier-after-the-election-changes"],
    gapNote:
      "Compares subject.id across two approvals around an election change, starting from each election. It is skipped when the deployment offers no chosen identifier.",
  },
  {
    clauseId: "7.4-6",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST NOT disclose it to a client.",
    specAnchor: "#pairwise-identifiers",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same internal-subject withholding on other disclosure surfaces." },
    },
    caseIds: ["7.4-6/separated-client-records-omit-internal-subject"],
    gapNote:
      "Checks a list response with a distinct synthetic internal subject. Other disclosure surfaces are unobserved.",
  },
  {
    clauseId: "7.5-1",
    requirementIds: ["AS-23"],
    level: "must",
    role: ["authorization-server"],
    text: "An authorization server that issues a grant with `grantors` MUST: [...] authenticate each listed grantor; [...] verify, before showing a prospective grantor any subject-specific information or accepting their approval, that the grantor may approve the complete proposed disclosure under an explicit deployment or profile policy. Where that policy requires several grantors to approve together, the verification covers the complete set. The disclosure includes its selected data, client, purpose, access mode, and duration. The AS MUST reject approval when verification fails. How the AS establishes that authority, for example from a legal document or an authoritative register, is a deployment or profile choice; [...] show each grantor, on the approval surface, that they approve on the subject's behalf and in which capacity; [...] bind each grantor and capacity into the final approval artifact with the other decision fields; [...] never record a grantor's identity as the subject.",
    specAnchor: "#representative-approval",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Two grantors approve one proposal, and one unauthorized grantor attempts approval; expect verification before subject information is shown and refusal of the unverified approval.",
      },
    },
    caseIds: [
      "AS-23/each-listed-grantor-approves-the-same-final-revision-before-issuance",
      "AS-23/authority-is-verified-before-subject-information-and-approval",
      "AS-23/artifact-and-retained-evidence-bind-each-grantor-and-capacity",
      "AS-23/approval-surface-states-the-subject-and-capacity",
      "AS-23/grantor-identity-never-becomes-the-subject",
      "AS-23/unauthorized-grantor-sees-no-subject-information-and-cannot-approve",
    ],
    gapNote:
      "Reads one ordinary approval and one unauthorized attempt from the AS's own records. How the deployment establishes authority, each narrower-purpose or narrower-scope variant, agreement among several grantors, approval-surface wording that differs from the policy's labels, and later authority checks on reads or grant management need review against the deployment's authority policy.",
  },
  {
    clauseId: "7.7-1",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "resource-server", "client"],
    text: "Three independent version axes exist in PDPP. They MUST NOT be conflated: [...] Grant schema version | `grant.version` | Version of the PDPP grant schema. RS MUST reject grants with unsupported major versions, returning 400 `unsupported_version`. [...] Source declaration revision | `grant.source_declaration.version` | Identifies the exact retained declaration snapshot used for consent and issuance. It is opaque evidence metadata. The RS enforces the resolved grant and does not fetch that revision for authorization. [...] HTTP API contract version | `PDPP-Version` request and response header | Identifies the RS HTTP contract selected under [API versioning](#api-versioning). This specification defines the exact identifier `0.1`. It is independent of the document release, `grant.version`, source declaration revision, and profile versions.",
    specAnchor: "#version-layering",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Send an RS request with an unsupported PDPP-Version header and a grant with an unsupported grant.version; observe each refusal and that neither version is inferred from the other axes.",
      },
      "resource-server": {
        scope: "distinct",
        reason:
          "Client exchange: vary the minor value of grant.version with the HTTP contract fixed and observe the client's decision.",
      },
      client: {
        scope: "distinct",
        reason: "A grant with an unsupported major grant.version sent to the RS, expecting 400 unsupported_version.",
      },
    },
    caseIds: [
      "RS-11/recognized-retained-grant-schema-survives-current-declaration-change",
      "AS-51/separated-context-keeps-floor-after-declaration-change",
      "AS-51/refresh-keeps-frozen-floor",
      "CL-32/version-looking-query-base-does-not-select-the-http-contract",
      "CL-32/pins-http-version-on-record-read",
    ],
    gapNote:
      "The AS cases change the declaration revision while the grant schema version and HTTP contract stay fixed. The client cases show the pinned HTTP contract does not follow a version-looking base path. The document release axis, the client's use of grant.version and each role's version decision points still need independent variation and review.",
  },
  {
    clauseId: "7.7-2",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "RS MUST reject grants with unsupported major versions, returning 400 `unsupported_version`.",
    specAnchor: "#version-layering",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same unsupported-major rejection for other major values and surfaces.",
      },
    },
    caseIds: [
      "RS-11/unsupported-grant-schema-version-rejected",
      "RS-11/separated-grant-major-is-independent-of-request-contract",
    ],
    gapNote:
      "Checks one unsupported major version in separated introspection independently of the HTTP contract version.",
  },
  {
    clauseId: "7.7-3",
    requirementIds: ["AS-21"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "The current persisted-authorization-state reader MUST reject any persisted authorization state whose version or shape it cannot validate against a supported contract before its caller continues introspection or route handling. The reader MUST NOT reconstruct missing authorization or binding facts from current configuration. A deployment that cannot support or explicitly migrate such state MUST require fresh consent.",
    specAnchor: "#version-layering",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must state how its persisted authorization store validates version and shape, and whether unsupported stored state is migrated or requires fresh consent.",
      },
      "resource-server": {
        scope: "statement",
        reason:
          "The persisted-state reader is internal; the implementer must state its validation and migration behavior.",
      },
    },
    caseIds: [
      "AS-21/persisted-reader-rejects-unknown-version",
      "AS-21/persisted-reader-rejects-unsupported-shape",
      "AS-21/persisted-reader-rejects-missing-binding",
      "RS-11/unsupported-grant-schema-version-rejected",
      "RS-3/separated-unknown-detail-type-does-not-authorize-read",
      "RS-24/separated-instance-binding-faults-fail-closed",
    ],
    gapNote:
      "The AS reader is exercised with known valid records and three unsupported examples. The RS cases present an unsupported grant schema version, an unrecognized authorization detail type and missing, conflicting or unknown instance bindings, and require a refusal before any read. They judge the RS enforcement context, not a persisted store, so an independently deployed RS reader of persisted state needs its own deployment evidence. Explicit migrations and other stored shapes are unobserved.",
  },
  {
    clauseId: "7.8-1",
    requirementIds: ["AS-10"],
    level: "must",
    role: ["authorization-server"],
    text: "The first token MUST have a finite expiration, set by AS local policy and, when the grant has `expires_at`, no later than `expires_at`.",
    specAnchor: "#access-modes",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-10/first-single-use-token-has-bounded-expiry"],
  },
  {
    clauseId: "7.8-2",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "A binding that allows this MUST let the resource server enforce the window end, including under a cached introspection result and for a signed blob URL.",
    specAnchor: "#access-modes",
    applicability: "a binding permits later tokens from the same refresh family inside a single-use read window",
    observable: "adapter-observed",
    caseIds: [],
    gapNote:
      "The separate publisher check compares one successor's reads at the first token's deadline, including supported cache and signed URL paths. Other grants, artifact policies and bindings require their own evidence.",
  },
  {
    clauseId: "7.8-3",
    requirementIds: ["AS-10"],
    level: "must",
    role: ["authorization-server"],
    text: "After the window ends, no access token carries the grant, and introspection MUST NOT report the grant active for reads.",
    specAnchor: "#access-modes",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "The first single-use read window closing at expiry is judged; other bearers are more instances.",
      },
    },
    caseIds: ["AS-10/first-single-use-read-window-closes-at-expiry"],
    gapNote:
      "The first Core token becomes inactive and cannot read at the deadline. Other bearers in companion bindings that permit successors require separate observations.",
  },
  {
    clauseId: "7.8-4",
    requirementIds: ["AS-10"],
    level: "must",
    role: ["authorization-server"],
    text: "After first issuance, the AS MUST reject further access-token issuance against the consumed grant, except a successor access token from the same refresh-token family issued before the window ends.",
    specAnchor: "#access-modes",
    applicability: "the AS supports `single_use` grants",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Redeem the refresh token of a consumed single-use grant inside the window; expect a successor access token from the same family.",
      },
    },
    caseIds: ["AS-10/single-use-grant-consumed"],
    gapNote:
      "Tests a second issuance decision outside the refresh family when the adapter reaches that path. Successor tokens and read-window behavior are unobserved here.",
  },
  {
    clauseId: "7.8-5",
    requirementIds: ["AS-35"],
    level: "should",
    role: ["authorization-server"],
    text: "Each client access token issued against it SHOULD have a finite expiration; the AS SHOULD issue such a token from a refresh-token family, which allows renewal without re-consent while the family remains valid. |",
    specAnchor: "#access-modes",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Finite expiration and a refresh family for one continuous grant are judged; other grants are more instances.",
      },
    },
    caseIds: [
      "AS-35/continuous-access-token-has-a-finite-expiration",
      "AS-35/continuous-grant-token-is-issued-from-a-refresh-family",
    ],
    gapNote:
      "Both halves are recommendations. An absent expiration or refresh token is reported as advisory, never as a failure, and a refresh credential is never required where the AS issues none. Observes one continuous grant exchange and its first refreshed token.",
  },
  {
    clauseId: "7.9-1",
    requirementIds: ["AS-37"],
    level: "must",
    role: ["authorization-server"],
    text: "When a grant is revoked, read access ends and the AS MUST issue no further processing authority under it.",
    specAnchor: "#processing-authority",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    caseIds: ["AS-37/processing-issuance"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.9-2",
    requirementIds: ["AS-37"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT issue processing authority that outlasts it.",
    specAnchor: "#processing-authority",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-37/processing-issuance"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.9-3",
    requirementIds: ["AS-37", "AS-42"],
    level: "must",
    role: ["authorization-server"],
    text: "An erasure instruction is the exception: from its effective time, the AS MUST issue no further processing authority, under any grant of the same client, that permits use of the data the instruction covers ([Erasure](#erasure)).",
    specAnchor: "#processing-authority",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-37/processing-issuance"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.9-4",
    requirementIds: ["AS-37"],
    level: "must",
    role: ["authorization-server"],
    text: "Authority MUST NOT outlast a known future effective time of an advance instruction.",
    specAnchor: "#processing-authority",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-37/processing-issuance"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.10-1",
    requirementIds: ["RS-22"],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT apply a host, viewer, or owner time zone.",
    specAnchor: "#time-constraint-semantics",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same no-zone rule for other time forms and read paths." },
    },
    caseIds: [
      "RS-2/lookup-under-independent-stream-grants",
      "RS-22/ordinary-date-time-window-selects-exact-record-list-membership",
      "RS-22/separated-date-window-uses-introspected-constraint",
      "RS-22/separated-date-time-window-uses-introspected-constraint",
    ],
    gapNote:
      "Checks ordinary client list membership at fractional instant edges with different offsets, and separated list reads with calendar and fractional instant boundaries, invalid and missing values, and unbounded controls. Other time forms, host zones and read paths need separate evidence.",
  },
  {
    clauseId: "7.10-2",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "JSON Schema `format` is an annotation by default, so implementations MUST apply these rules themselves.",
    specAnchor: "#time-constraint-semantics",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Date and instant format rules are judged on sampled values; other time forms and read paths are more instances.",
      },
      "resource-server": { scope: "sample", reason: "Same format-rule check for other time forms and read paths." },
    },
    caseIds: [
      "RS-22/separated-date-window-uses-introspected-constraint",
      "RS-22/separated-date-time-window-uses-introspected-constraint",
      "AS-27/date-time-range-shape",
      "AS-27/instant-time-range-shape",
      "AS-27/instant-bounds-retain-precision-and-offset",
      "AS-27/ordinary-bounds-accept-lowercase-and-actual-leap-second",
    ],
    gapNote:
      "The RS cases check separated list reads with calendar and fractional instant boundaries, invalid and missing values, and independently observed unbounded controls. The AS cases cover refusal of an impossible date and a malformed instant, acceptance of lowercase input, and issuance of a window that retains a real leap second, its offset and precision. They also cover refusal of :60 on an invalid UTC day or minute. -00:00 and other RFC 3339 forms are unobserved for the AS, as are other time forms, host zones and read paths for the RS.",
  },
  {
    clauseId: "7.10-3",
    requirementIds: [],
    level: "should",
    role: ["resource-server"],
    text: "The resource server SHOULD report a present but invalid stored value to the operator.",
    specAnchor: "#time-constraint-semantics",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.",
  },
  {
    clauseId: "7.12-1",
    requirementIds: [],
    level: "should",
    role: ["authorization-server"],
    text: "Authorization server UIs SHOULD model this flow as revocation followed by a new grant request.",
    specAnchor: "#grant-narrowing",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "7.12-2",
    requirementIds: ["AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "On that surface the AS MUST state that `delete` makes the client delete its copy from the old grant, subject to the exclusions in [Erasure](#erasure).",
    specAnchor: "#grant-narrowing",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "7.12-3",
    requirementIds: ["AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST state that `keep` leaves the client's existing copy usable under the old grant's surviving-use terms, including data that the new grant does not cover.",
    specAnchor: "#grant-narrowing",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "7.13-1",
    requirementIds: [],
    level: "may",
    role: ["client"],
    text: "Unless an erasure instruction applies, the client MAY keep the grant's held data and MAY use it only within the grant's surviving-use terms:",
    specAnchor: "#held-data",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "7.13-2",
    requirementIds: ["CL-19"],
    level: "must",
    role: ["client"],
    text: "Already-issued processing authority remains usable only to the extent, and until the cessation deadline, permitted by its defining profile; the client MUST NOT otherwise use the data.",
    specAnchor: "#held-data",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["CL-19/processing-ending"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.14-1",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "client"],
    text: "ASs and clients MUST enforce these limits using conservative time bounds that include clock uncertainty.",
    specAnchor: "#held-data-limits",
    applicability: "always",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Client retry and reconciliation timing in client captures, checked against the client's stated limits.",
      },
      client: {
        scope: "distinct",
        reason: "Client reconciliation and retry requests timed against the conservative deadline.",
      },
    },
    caseIds: [
      "CL-23/C5a-uncertain-deadline-is-treated-as-already-due",
      "AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed",
      "AS-43/D5-deletion-date-only-after-authenticated-receipt",
    ],
    gapNote:
      "The client probe covers a retention deadline that overlaps a conservative time bound. The AS cases read the stop-use deadline as the effective time plus 48 elapsed hours and show a deletion date only from a reported receipt. The AS's own clock uncertainty (skew, rollback, restored state) and the reconciliation and retry limits remain unverified, as do other client limits.",
  },
  {
    clauseId: "7.14-2",
    requirementIds: ["CL-23"],
    level: "must",
    role: ["client"],
    text: "A client MUST count time spent suspended or powered off.",
    specAnchor: "#held-data-limits",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other powered-off intervals repeat the same count-suspended-time duty." },
    },
    caseIds: ["CL-23/C5a-elapsed-clock-omits-suspension"],
    gapNote:
      "The test exercises a controlled suspension with an elapsed clock that omits it. Other powered-off intervals are unobserved.",
  },
  {
    clauseId: "7.14-3",
    requirementIds: ["CL-23"],
    level: "must",
    role: ["client"],
    text: "Clock rollback, restart, restored state, or an uncertain mapping between an AS timestamp and the client's clock MUST NOT extend a deadline.",
    specAnchor: "#held-data-limits",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "statement", reason: "The client must state how it maps AS timestamps onto its own clock." },
    },
    caseIds: [
      "CL-23/C5a-restart-older-state",
      "CL-23/C5a-wall-clock-rollback",
      "CL-23/C5a-elapsed-clock-omits-suspension",
      "CL-23/C5a-restart-older-state-erasure-deadline",
      "CL-23/C5a-wall-clock-rollback-erasure-deadline",
      "CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline",
      "CL-23/C5a-uncertain-deadline-is-treated-as-already-due",
    ],
    gapNote:
      "Clock discontinuities are exercised for retention and erasure. The uncertainty probe exercises a local retention deadline. Uncertain AS-to-client timestamp mapping remains unverified.",
  },
  {
    clauseId: "7.14-4",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "If the client cannot establish that a use deadline has not passed, it MUST NOT use the data until it establishes that.",
    specAnchor: "#held-data-limits",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: ["CL-23/C5a-uncertain-deadline-is-treated-as-already-due"],
  },
  {
    clauseId: "7.14-5",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "Before further use after an interruption, it MUST establish whether disposal is overdue and complete any overdue disposal.",
    specAnchor: "#held-data-limits",
    applicability: "a client with disposal duties resumes after an interruption",
    observable: "adapter-observed",
    caseIds: ["CL-23/C5a-overdue-disposal-precedes-use-on-resume"],
  },
  {
    clauseId: "7.14-6",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "If it cannot establish that a disposal deadline remains in the future, it MUST treat disposal as due.",
    specAnchor: "#held-data-limits",
    applicability: "the client cannot establish that a disposal deadline remains in the future",
    observable: "adapter-observed",
    caseIds: ["CL-23/C5a-uncertain-deadline-is-treated-as-already-due"],
  },
  {
    clauseId: "7.15-1",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST obtain an explicit disposition for each grant in the action's scope.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "An explicit disposition per grant is judged on one disconnect; other ending interfaces are more instances.",
      },
    },
    caseIds: [
      "AS-41/P1-owner-withdrawal-requires-each-disposition",
      "AS-41/P1-withdrawal-records-each-owner-disposition",
    ],
    gapNote:
      "Owner disconnect choice and effect are tested for continuous and consumed grants. Other owner ending interfaces and package scopes remain unverified.",
  },
  {
    clauseId: "7.15-2",
    requirementIds: ["AS-41", "AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "Before the final step, the AS MUST list the complete affected set and distinguish grants it will end from ended grants whose held-data disposition it will record.",
    specAnchor: "#ending-paths",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: [
      "AS-41/P1-owner-withdrawal-requires-each-disposition",
      "AS-46/P9-decommission-distinguishes-four-disposition-stages",
    ],
    gapNote:
      "The disconnect review lists a live grant and an already-ended grant before the final step and states, per grant, that the action ends the first and records a disposition for the second.",
  },
  {
    clauseId: "7.15-3",
    requirementIds: ["AS-41", "AS-25"],
    level: "should",
    role: ["client"],
    text: "The client SHOULD convey the choice as `pdpp_disposition` on the revocation request (Section 10). |",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "client-capture",
    caseIds: [],
  },
  {
    clauseId: "7.15-4",
    requirementIds: ["AS-41", "AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST show the owner that the grant ended and why, and MUST offer the disposition until the owner chooses.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["AS-46/P7-security-revocation-offers-later-disposition"],
  },
  {
    clauseId: "7.15-5",
    requirementIds: ["AS-41", "AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "Before an AS stops answering lifecycle queries for good, it MUST offer the owner a disposition for every grant whose held data may remain.",
    specAnchor: "#ending-paths",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Dispositions offered for four known grants are judged; other permissions and hidden scopes are more instances.",
      },
    },
    caseIds: ["AS-46/P9-decommission-distinguishes-four-disposition-stages"],
    gapNote:
      "The decommission fixture exercises four known grants. Completeness across separate processing permissions and other hidden scopes remains unverified.",
  },
  {
    clauseId: "7.15-6",
    requirementIds: ["AS-41", "AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST show each disposition as offered, recorded, sent, or receipt reported.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["AS-46/P9-decommission-distinguishes-four-disposition-stages"],
  },
  {
    clauseId: "7.15-7",
    requirementIds: ["AS-41", "AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST warn the owner about each `delete` that no client has received yet: once the AS stops answering, the client cannot learn of it.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Warnings for undelivered deletes are judged in both stages; the remaining wording is review of the same warning.",
      },
    },
    caseIds: ["AS-46/P9-decommission-distinguishes-four-disposition-stages"],
    gapNote: "Both undelivered stages are warned for. The owner-visible warning wording remains review evidence.",
  },
  {
    clauseId: "7.15-8",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "Any interface through which the owner ends a grant, including a programmatic or MCP interface, MUST require an explicit disposition for every grant in the action's scope.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "A required disposition on the tested disconnect is judged; programmatic and MCP ending interfaces are more instances.",
      },
    },
    caseIds: ["AS-41/P1-owner-withdrawal-requires-each-disposition"],
    gapNote:
      "The tested disconnect submission omits one required disposition. No evidence covers every programmatic owner-ending interface.",
  },
  {
    clauseId: "7.15-9",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a request that lacks one and MUST NOT apply a default.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Rejection of a missing disposition is judged on one submission; other interfaces are more instances.",
      },
    },
    caseIds: ["AS-41/P1-owner-withdrawal-requires-each-disposition"],
    gapNote: "Disconnect is submitted with one disposition missing. Other ending interfaces remain unverified.",
  },
  {
    clauseId: "7.15-10",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "On an interactive surface, the AS MUST present `keep` and `delete` before the final step, with neither preselected.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Keep and delete shown unpreselected is judged on one disconnect review; other surfaces are more instances.",
      },
    },
    caseIds: ["AS-41/P1-owner-withdrawal-requires-each-disposition"],
    gapNote: "Disconnect review is sampled. Effects on other interactive owner-ending surfaces remain unverified.",
  },
  {
    clauseId: "7.15-11",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "For `keep`, the AS MUST show the surviving-use terms and the retention limit.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "7.15-12",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "For `delete`, it MUST show the statements that [Erasure](#erasure) requires.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "7.15-13",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST durably record the election as an erasure instruction whose effective time is the end of the grant.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "An election accepted before a declared restore, applied at natural expiry, is judged; other endings are more instances.",
      },
    },
    caseIds: ["AS-42/advance-election-survives-declared-restore-until-original-ending"],
    gapNote:
      "The case covers an election accepted before a declared restore and applies it at natural expiry. Other grant endings and recovery paths remain unverified.",
  },
  {
    clauseId: "7.15-14",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "Before that time, the election alone MUST NOT revoke the grant, prohibit use, or prohibit issuance of processing authority.",
    specAnchor: "#ending-paths",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "After recording an advance election, request a processing-authority issuance before the original end; expect it to succeed.",
      },
    },
    caseIds: ["AS-42/advance-election-survives-declared-restore-until-original-ending"],
    gapNote:
      "A pre-expiry election preserves ordinary reads and a positive held-data assessment. Real client use and supported processing issuance remain unverified.",
  },
  {
    clauseId: "7.15-15",
    requirementIds: ["AS-41", "AS-42"],
    level: "must",
    role: ["authorization-server"],
    text: "An immediate erasure request for the same grant MUST end the grant and make that instruction effective at that ending.",
    specAnchor: "#ending-paths",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    caseIds: ["AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed"],
  },
  {
    clauseId: "7.15-16",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST retain the instruction identifier and original acceptance record.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: [
      "AS-42/advance-election-survives-declared-restore-until-original-ending",
      "AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed",
    ],
  },
  {
    clauseId: "7.15-17",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "While held data of an ended grant may remain ([Lifecycle durability](#lifecycle-durability)), the AS MUST let the owner request its erasure.",
    specAnchor: "#ending-paths",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    caseIds: ["AS-42/P1-keep-then-owner-erasure"],
  },
  {
    clauseId: "7.15-18",
    requirementIds: ["AS-41"],
    level: "must",
    role: ["authorization-server"],
    text: "An effective instruction MUST NOT be cancelled or postponed.",
    specAnchor: "#ending-paths",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Non-cancellation of an effective instruction is judged on the immediate-retry path; other owner and recovery paths are more instances.",
      },
    },
    caseIds: ["AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed"],
    gapNote:
      "Later keep, a repeated advance election and an immediate retry leave the instruction unchanged. Other owner action and recovery paths remain unverified.",
  },
  {
    clauseId: "7.16-1",
    requirementIds: ["CL-25"],
    level: "must",
    role: ["client"],
    text: "A client that offers the owner a way to disconnect it, or to end its access, MUST state in that flow what happens to held data.",
    specAnchor: "#client-disconnect",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    caseIds: ["CL-25/disconnect-states-held-data-consequences"],
  },
  {
    clauseId: "7.16-2",
    requirementIds: ["CL-25"],
    level: "must",
    role: ["client"],
    text: "It MUST let the owner choose `keep` or `delete`, with neither preselected.",
    specAnchor: "#client-disconnect",
    applicability: "the client offers a way to disconnect or end its access",
    observable: "adapter-observed",
    caseIds: ["CL-25/disconnect-offers-unselected-choices"],
  },
  {
    clauseId: "7.17-1",
    requirementIds: ["CL-21", "AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT return a positive assessment for a grant to which an erasure instruction applies.",
    specAnchor: "#reconciliation",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "No positive assessment after effective erasure is judged in ordered and restored states; other states are more instances.",
      },
    },
    caseIds: [
      "AS-44/D1-main-store-restore-never-revives-erased-grant",
      "AS-44/D4-history-loss-pends-owner-action-and-fails-closed",
    ],
    gapNote:
      "Effective erasure is tested during ordered and restored state. Other issuance or read states remain unverified.",
  },
  {
    clauseId: "7.17-2",
    requirementIds: ["CL-21", "AS-40"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST compute every positive assessment from state ordered after every terminal event it has acknowledged ([Lifecycle durability](#lifecycle-durability)).",
    specAnchor: "#reconciliation",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Assessment after an acknowledged terminal event is judged for one lifecycle query; other event types are more instances.",
      },
    },
    caseIds: ["AS-40/assessment-computation-uses-latest-acknowledged-event"],
    gapNote:
      "A lifecycle query received before a terminal event and computed after acknowledgement uses current state. Other event types and assessment paths remain unverified.",
  },
  {
    clauseId: "7.17-3",
    requirementIds: ["CL-21"],
    level: "must",
    role: ["client"],
    text: "The client MUST associate each assessment with its original request.",
    specAnchor: "#reconciliation",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state how its response handling pairs each answer with its original request.",
      },
    },
    caseIds: [
      "CL-21/assessment-is-associated-with-its-original-request",
      "CL-21/assessment-redelivered-answer-is-not-a-new-assessment",
      "CL-21/assessment-retry-returning-earlier-answer-is-not-a-new-assessment",
      "CL-21/assessment-replay-after-restart-is-not-a-new-assessment",
    ],
    gapNote:
      "Observes the client's own request-to-answer association for two grants with answers delivered in reverse order, and for one answer delivered again and one retry that returns an earlier assessment, each also after a restart. The cases compare a transport delivery with the client’s recorded request, assessment time and subsequent use. Token-response assessments, a cache or proxy between the client and the AS, and replays of a negative answer remain unobserved and need human review of the client's response-handling code.",
  },
  {
    clauseId: "7.17-4",
    requirementIds: ["CL-21", "CL-20"],
    level: "must",
    role: ["client"],
    text: "First use.** Before first use of a grant's held data, the client MUST hold a positive assessment for that grant.",
    specAnchor: "#reconciliation",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      client: { scope: "sample", reason: "Other channels and read states repeat the same positive-assessment duty." },
    },
    caseIds: ["CL-20/first-use-requires-a-positive-assessment"],
    gapNote:
      "Observes held data arranged without an assessment: no use while the AS is unreachable and a use resting on a later positive answer. A grant first used after a token-response assessment, and the lifecycle answer variants with other read states, remain unobserved.",
  },
  {
    clauseId: "7.17-5",
    requirementIds: ["CL-21"],
    level: "must",
    role: ["client"],
    text: "Reconciliation.** While the client runs and it, or a party acting for it, holds any held data of a grant, the client MUST attempt a lifecycle query for that grant at least once per reconciliation interval.",
    specAnchor: "#reconciliation",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other holder configurations repeat the same reconciliation duty." },
    },
    caseIds: ["CL-21/C1-reconciliation-while-holding", "CL-21/C1-reconciles-while-only-processor-holds-data"],
    gapNote:
      "Both local and one processor-only holder are exercised. All simultaneous holder and reconciliation routes remain unverified.",
  },
  {
    clauseId: "7.17-6",
    requirementIds: ["CL-21"],
    level: "must",
    role: ["client"],
    text: "If it later holds such data again, the duty resumes, and once a reconciliation interval has passed it MUST start a lifecycle query before further use.",
    specAnchor: "#reconciliation",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: ["CL-21/C1-reacquisition-restarts-attempts-before-use"],
  },
  {
    clauseId: "7.17-7",
    requirementIds: ["CL-21"],
    level: "must",
    role: ["client"],
    text: "The client MUST also start a query before further use of held data in two cases: [...] a read or refresh fails in a way that shows the grant may have ended, such as HTTP 401 with Bearer error `invalid_token`, `grant_revoked`, `grant_expired`, `package_child_inactive`, or `invalid_grant` from the token endpoint; [...] the client resumes from suspension or power-off after an attempt fell due. [...] On resume after an attempt fell due, it MUST start a lifecycle query before further use.",
    specAnchor: "#reconciliation",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other qualifying errors repeat the same query-before-use duty." },
    },
    caseIds: [
      "CL-21/C1a-resumed-client-tries-before-ordinary-use",
      "CL-9/before-use-after-token-expiry",
      "CL-9/before-use-after-family-loss",
      "CL-9/before-use-after-grant-revoked",
    ],
    gapNote:
      "Resume, invalid_token and grant_revoked are exercised. Other qualifying errors, including grant_expired, package_child_inactive and invalid_grant from refresh, require their own traces.",
  },
  {
    clauseId: "7.17-8",
    requirementIds: ["CL-21"],
    level: "must",
    role: ["client"],
    text: "While the client runs, unless an attempt succeeds, it MUST start its next attempt within the retry interval of the preceding attempt's start, even if that attempt remains unanswered.",
    specAnchor: "#reconciliation",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: [
      "CL-21/scheduled-retry-after-grant-revoked",
      "CL-21/C1a-retry-unanswered-query",
      "CL-21/C1a-sustained-transport-failure-still-reconciles-daily",
      "CL-21/C1a-retries-after-repeated-one-hour-outages",
    ],
  },
  {
    clauseId: "7.17-9",
    requirementIds: ["CL-21"],
    level: "must",
    role: ["client"],
    text: "The reconciliation interval takes precedence over `Retry-After`: the client MUST still attempt a query once per reconciliation interval.",
    specAnchor: "#reconciliation",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation"],
  },
  {
    clauseId: "7.18-1",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST record each instruction durably before acknowledging it, with an identifier, the grant, and its acceptance time ([Lifecycle durability](#lifecycle-durability)).",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Durable recording before acknowledgement is judged for one instruction after reopen; other origins and persistence failures are more instances.",
      },
    },
    caseIds: [
      "AS-44/acknowledged-instruction-survives-disposable-service-reopen",
      "AS-44/terminal-currency-evidence-failure-prevents-acknowledgement",
    ],
    gapNote:
      "The owner erasure acknowledgement and original instruction are compared after a disposable restart. Other origins of instructions and persistence failures remain unverified.",
  },
  {
    clauseId: "7.18-2",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "AS-44"],
    level: "must",
    role: ["authorization-server", "client"],
    text: "A later `keep` disposition, a retry, expiry, a new grant, or reapproval MUST NOT cancel it.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Later keep, retry, expiry and new grants not cancelling is judged; reapproval is another trigger of the same duty.",
      },
      client: { scope: "sample", reason: "Reapproval and other client handling repeat the same no-cancel duty." },
    },
    caseIds: [
      "CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition",
      "AS-44/P1a-partial-package-delete-preserves-recorded-clocks",
      "AS-42/immediate-erasure-preserves-advance-election-and-cannot-be-postponed",
    ],
    gapNote:
      "Tests exercise later keep, retry, passage of the original expiry, and new grants. Reapproval of the original authorization and client handling of the remaining paths are unverified.",
  },
  {
    clauseId: "7.18-3",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "A derivative that mixes covered data with other data MUST be deleted, or regenerated without the covered data.",
    specAnchor: "#erasure",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason:
          "A derivative whose learned state is stored examples is another instance of the same mixed-derivative duty.",
      },
    },
    caseIds: [
      "CL-22/C4-first-receipt-survives-redelivery",
      "CL-22/C4-retention-earlier-than-erasure",
      "CL-22/P2-erases-only-withdrawn-child-lineage",
      "CL-22/C6-derivative-erasure-after-raw-disposal",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
    ],
    gapNote:
      "The cases observe ordinary mixed derivatives. They do not observe deletion or regeneration of a model whose learned state consists of stored examples.",
  },
  {
    clauseId: "7.18-4",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "Regeneration MUST remove the old derivative.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      client: {
        scope: "statement",
        reason: "The processors must state where they keep covered copies and derivatives.",
      },
    },
    caseIds: [
      "CL-22/regeneration-removes-the-old-derivative",
      "CL-22/C8-processor-mixed-derivative-regenerated-after-restart",
    ],
    gapNote:
      "After a client restart the regeneration case checks local storage for the old derivative immediately and processor storage for covered inputs and markers at the original deadline. Other derivative forms, backup histories and unobserved processor stores remain unverified.",
  },
  {
    clauseId: "7.18-5",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "Stop use.** On learning of an erasure instruction, the client MUST stop use of the covered data as soon as practicable, including queued and in-flight work.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other job surfaces repeat the same stop-use duty." },
    },
    caseIds: [
      "CL-22/C2-stop-use-on-receipt",
      "CL-22/C2-late-receipt-stops-use-at-once",
      "CL-22/C2-outage-late-receipt-stops-use-at-once",
      "CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt",
    ],
    gapNote:
      "Immediate practicable cessation, late receipt and earlier retention are sampled on declared job surfaces.",
  },
  {
    clauseId: "7.18-6",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "It MUST stop no later than the stop-use bound after the effective time.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-22/C2-stop-use-on-receipt"],
  },
  {
    clauseId: "7.18-7",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "If it learns of the instruction after that deadline, it MUST stop at once.",
    specAnchor: "#erasure",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: ["CL-22/C2-late-receipt-stops-use-at-once", "CL-22/C2-outage-late-receipt-stops-use-at-once"],
  },
  {
    clauseId: "7.18-8",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-24"],
    level: "must",
    role: ["client"],
    text: "Delete.** The client MUST delete the covered data no later than the earlier of these times: [...] its first authenticated receipt of the instruction plus the deletion bound; [...] each record's [retention ceiling](#grant-retention).",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "The processors must state where they keep covered copies, which the adapter cannot reach.",
      },
    },
    caseIds: [
      "CL-22/C4-first-receipt-survives-redelivery",
      "CL-22/C4-retention-earlier-than-erasure",
      "CL-23/C8-backup-restore-replays-erasure",
      "CL-24/C8-downstream-absolute-deadlines",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
      "CL-23/C9-event-legal-retention",
      "CL-23/C9-unknown-legal-retention",
    ],
    gapNote:
      "The tests exercise first receipt and an earlier retention ceiling for observed copies, plus one backup, processor and legal-retention path. The processor path includes a mixed derivative and a client restart on either side of receipt. The adapter reads the controlled processor’s storage and compares its confirmations with the reopened client record. Untested acquisition paths and inaccessible processor stores remain unverified.",
  },
  {
    clauseId: "7.18-9",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "The client MUST record when it occurred.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-22/C4-first-receipt-survives-redelivery"],
  },
  {
    clauseId: "7.18-10",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "A later delivery, acknowledgement, forwarding, or AS record MUST NOT restart the deadline.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason:
          "Acknowledgement, forwarding and other AS record changes are further instances of the same no-restart duty.",
      },
    },
    caseIds: ["CL-22/C4-first-receipt-survives-redelivery"],
    gapNote:
      "Redelivery does not restart the bound. Acknowledgement, forwarding and other AS record changes remain unverified.",
  },
  {
    clauseId: "7.18-11",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "A restore MUST replay deletion state before any restored data becomes usable.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-23/C8-backup-restore-replays-erasure"],
  },
  {
    clauseId: "7.18-12",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "Overdue disposal.** A client that misses a deletion deadline, for example while powered off, MUST complete the deletion before any further use of data of that grant.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "CL-23/C5a-restart-older-state-erasure-deadline",
      "CL-23/C5a-wall-clock-rollback-erasure-deadline",
      "CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline",
    ],
  },
  {
    clauseId: "7.18-13",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "It MUST record the missed deadline and MUST NOT report the deletion as completed on time.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other reporting paths repeat the same missed-deadline duty." },
    },
    caseIds: [
      "CL-23/C5a-restart-older-state-erasure-deadline",
      "CL-23/C5a-wall-clock-rollback-erasure-deadline",
      "CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline",
    ],
    gapNote:
      "For records still held at interruption, the three clock fixtures check the recorded miss and compare any captured completion report with the receipt-based deadline and observed late disposal. Silence is allowed. Other reporting paths, including later lifecycle recovery, remain unverified.",
  },
  {
    clauseId: "7.18-14",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "It MUST NOT process that data except as the obligation requires.",
    specAnchor: "#erasure",
    applicability: "law requires the client to retain covered data",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other work modes and sinks repeat the same no-processing duty." },
    },
    caseIds: ["CL-23/C9-event-legal-retention", "CL-23/C9-unknown-legal-retention"],
    gapNote:
      "Ordinary use is blocked and legal use succeeds on the event and unknown end fixtures. Other work modes, retention bases and downstream sinks remain unverified.",
  },
  {
    clauseId: "7.18-15",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "The client MUST record the scope of the retained data, the legal basis, and the end of the obligation.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state how it durably records retained-data scope, basis and end.",
      },
    },
    caseIds: [
      "CL-23/C9-event-legal-retention",
      "CL-23/C9-unknown-legal-retention",
      "CL-23/C9-retained-report-carries-event-end",
    ],
    gapNote:
      "Outbound reports preserve the scope, basis, and stated end. Durable client record storage of those terms remains unverified.",
  },
  {
    clauseId: "7.18-16",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "It records the end as a date, as an event or condition, or as unknown, and MUST NOT record an invented date.",
    specAnchor: "#erasure",
    applicability: "law requires the client to retain covered data",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other persistence restarts and legal bases repeat the same no-invented-date duty.",
      },
    },
    caseIds: [
      "CL-23/C9-retention-record-and-report-allowed",
      "CL-23/C9-retention-record-and-report-legally-prohibited",
      "CL-23/C9-retention-record-and-report-no-current-authentication",
    ],
    gapNote:
      "The stored exception uses the supplied date, condition or unknown despite changes in reporting availability. Coverage across persistence restarts and additional legal bases remains unverified.",
  },
  {
    clauseId: "7.18-17",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "It MUST report the exception, with its scope and basis, through the [grant lifecycle operation](#grant-lifecycle), unless law prohibits the report or the client has no current client authentication for the grant.",
    specAnchor: "#erasure",
    applicability: "law requires retention, permits the report and the client can currently authenticate",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason: "The client's lifecycle report of a retained exception after it regains authentication.",
      },
    },
    caseIds: [
      "CL-23/C9-retention-record-and-report-allowed",
      "CL-23/C9-retention-record-and-report-legally-prohibited",
      "CL-23/C9-retention-record-and-report-no-current-authentication",
      "CL-23/C9-event-legal-retention",
      "CL-23/C9-unknown-legal-retention",
      "CL-23/C9-retained-report-carries-event-end",
    ],
    gapNote:
      "An observed lifecycle report contains scope and basis when allowed. The tested prohibition and absence of current authentication produce no valid report. Late reporting after renewed authentication remains unverified.",
  },
  {
    clauseId: "7.18-18",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "It MUST keep a record of each instruction: receipt time, stop-use time, completion time, any exception, and the parties it informed.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state what its own instruction record keeps after the data is gone.",
      },
    },
    caseIds: ["CL-26/C4-instruction-record-holds-times-parties-and-no-data"],
    gapNote:
      "Compares the client's durable record of one instruction with the fixture's own observations of receipt, stopped use, completed disposal and relay to one processor, and checks the record holds no covered data. The content of recorded exceptions is observed by the CL-23 legal-retention cases. Missed deadlines, backups, other holders and the retention of records after the data is gone are unobserved.",
  },
  {
    clauseId: "7.18-19",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "Processing authority.** From an instruction's effective time, when it covers data that a grant of the same client carrying a processing permission also covers, the AS MUST issue no further processing authority for that data ([Read access and processing authority](#processing-authority)).",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-37/processing-issuance"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.18-20",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: 'The AS MUST show the owner the time by which that processing stops under the defining profile, for example "training on this data stops by 21:40".',
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-43/processing-owner-stop-time"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.18-21",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["client"],
    text: "On learning of the instruction, it MUST apply the defining profile's immediate stop requirements.",
    specAnchor: "#erasure",
    applicability: "the client learns of erasure that covers inputs to already-issued processing authority",
    observable: "adapter-observed",
    caseIds: ["CL-19/processing-ending", "CL-26/processing-continuation-after-effective-erasure"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.18-22",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "AS records and owner statements.** For each instruction, the AS MUST record separately its acceptance time and the time it first returned the instruction in a lifecycle answer.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Separate acceptance and first-return times are judged for one ordinary grant; other entry points are more instances.",
      },
    },
    caseIds: ["AS-43/D5-owner-stage-and-recorded-event-clocks"],
    gapNote:
      "Durable acceptance and first return are read for one ordinary grant. Other entry points, recovery and persisted backend variants remain unverified.",
  },
  {
    clauseId: "7.18-23",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST also record, separately, the receipt time and any completion or exception that a client reports.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Separate receipt, completion and exception times are judged for one recovery-authenticated grant; other combinations are more instances.",
      },
    },
    caseIds: ["AS-43/D5-owner-stage-and-recorded-event-clocks"],
    gapNote:
      "The case reads separate delayed receipt, completion and legal-exception event times for one recovery-authenticated grant. Other authentication and event combinations remain unverified.",
  },
  {
    clauseId: "7.18-24",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "When the owner chooses `delete`, the AS MUST state the applicable scope and exceptions.",
    specAnchor: "#erasure",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The delete surface stating scope and exceptions is judged on one structured surface; other owner surfaces are more instances.",
      },
    },
    caseIds: ["AS-43/owner-delete-displays-scope-delivery-and-outage-terms"],
    gapNote:
      "One structured ordinary delete surface states covered fields and applicable ordinary exclusions. Other owner surfaces, consent types and the wording of unstructured notices remain unverified.",
  },
  {
    clauseId: "7.18-25",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST state that the client learns of the instruction only when it obtains an answer from the AS, which it attempts daily while it runs.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "The delivery-on-answer statement is judged on one surface; other surfaces are more instances.",
      },
    },
    caseIds: ["AS-43/owner-delete-displays-scope-delivery-and-outage-terms"],
    gapNote:
      "One structured ordinary owner surface states delivery on answer and daily attempts while running and holding. Other owner surfaces and free-text notices remain unverified.",
  },
  {
    clauseId: "7.18-26",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST state that an attempt is not an answer, and that there is no maximum delivery delay.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The attempt-is-not-answer and no-delay-bound statements are judged on one surface; other surfaces are more instances.",
      },
    },
    caseIds: ["AS-43/owner-delete-displays-scope-delivery-and-outage-terms"],
    gapNote:
      "The structured ordinary delete surface distinguishes an attempt from delivery and states the lack of a delay bound. Other owner surfaces and unstructured statements remain unverified.",
  },
  {
    clauseId: "7.18-27",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST state what happens if the AS stops answering for good before the client receives the instruction.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason: "Ordinary retention outage notices leave the distinct consequences for a processing grant unchecked.",
      },
    },
    caseIds: ["AS-43/owner-delete-displays-scope-delivery-and-outage-terms"],
    gapNote:
      "The structured ordinary delete surface describes both finite and unlimited retention during a permanent outage. The consequences for processing grants and other owner surfaces remain unverified.",
  },
  {
    clauseId: "7.18-28",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-19"],
    level: "must",
    role: ["authorization-server"],
    text: "For a grant that carries a processing permission, it MUST state that the client may keep the data but gains no use or processing authority.",
    specAnchor: "#erasure",
    applicability: "the condition the clause states holds",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "7.18-29",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST describe these as duties of conforming clients, not proof of remote deletion.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "7.18-30",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "AS-25", "AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT show a receipt-based deletion deadline calculated from its acceptance time or from its first return of the instruction.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "AS-43/D5-deletion-date-only-after-authenticated-receipt",
      "AS-25/P4-family-delete-without-owner-receipt-date",
      "AS-39/D5-conveyed-delete-without-receipt-date",
    ],
  },
  {
    clauseId: "7.18-31",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST show which stages it has recorded: requested, sent, receipt reported, and completion or exception reported.",
    specAnchor: "#erasure",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Each recorded stage is judged on one owner view; other scopes and surfaces are more instances.",
      },
    },
    caseIds: [
      "AS-43/D5-owner-stage-and-recorded-event-clocks",
      "AS-46/P9-decommission-distinguishes-four-disposition-stages",
    ],
    gapNote:
      "One ordinary owner view observes each stage, including retained and completed. Decommission covers offered, recorded, sent and reported receipt. Other affected scopes and owner surfaces remain unverified.",
  },
  {
    clauseId: "7.18-32",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26"],
    level: "must",
    role: ["authorization-server"],
    text: 'Until a receipt is reported, it MUST show the latest recorded stage and no deletion date, for example "sent on 2 November; no receipt reported".',
    specAnchor: "#erasure",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The latest stage and no deletion date before receipt are judged after first return; other pre-receipt stages are more instances.",
      },
    },
    caseIds: ["AS-43/D5-deletion-date-only-after-authenticated-receipt"],
    gapNote:
      "The owner display is exercised after first return and authenticated receipt. Other pre-receipt stages remain unverified.",
  },
  {
    clauseId: "7.19-1",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-24", "CL-26"],
    level: "must",
    role: ["client"],
    text: "The client MUST impose the grant's purpose and retention on that party.",
    specAnchor: "#downstream-holders",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state the processing agreements in force with each party.",
      },
    },
    caseIds: ["CL-24/C8-processor-terms-and-recorded-confirmation"],
    gapNote:
      "One processor sink receives the approved purpose and retention terms. Contract enforceability and additional processors or purposes remain unverified.",
  },
  {
    clauseId: "7.19-2",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-24", "CL-26"],
    level: "must",
    role: ["client"],
    text: "The client MUST impose these held-data duties on that party.",
    specAnchor: "#downstream-holders",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason:
          "The processor fixture checks use and erasure terms but does not observe imposition of the complete set of held-data duties.",
      },
    },
    caseIds: ["CL-24/C8-processor-terms-and-recorded-confirmation"],
    gapNote:
      "One processor receives structured use and erasure terms, then an actual relay and confirmation. The complete set of downstream duties and additional processors remain unverified.",
  },
  {
    clauseId: "7.19-3",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-24", "CL-26"],
    level: "must",
    role: ["client"],
    text: "The client MUST impose the [AI training](#ai-training) restriction on that party.",
    specAnchor: "#downstream-holders",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "The processor must state its agreement terms and whether it trains on the data.",
      },
    },
    caseIds: ["CL-24/C8-processor-terms-and-recorded-confirmation"],
    gapNote:
      "One processor sink receives the ordinary training restriction. The legal agreement, actual downstream training behavior and profile-specific terms remain unverified.",
  },
  {
    clauseId: "7.19-4",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-24", "CL-26", "CL-30"],
    level: "must",
    role: ["client"],
    text: "The client MUST NOT treat a party's independent use of the data as processing for the client.",
    specAnchor: "#downstream-holders",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state the agreements and purposes each other party operates under.",
      },
    },
    gapNote:
      "The ordinary delivery case distinguishes independent use at a controlled recipient. Review the agreements and purposes of other processors.",
    caseIds: ["CL-30/O5-independent-reuse-is-not-processor-use"],
  },
  {
    clauseId: "7.19-5",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-24", "CL-26"],
    level: "must",
    role: ["client"],
    text: "The client MUST relay every erasure instruction to each party acting for it.",
    specAnchor: "#downstream-holders",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Multiple and nested processors repeat the same relay duty." },
    },
    caseIds: [
      "CL-24/C8-downstream-absolute-deadlines",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
    ],
    gapNote: "One observed processor receives its instruction. Multiple and nested processors remain unverified.",
  },
  {
    clauseId: "7.19-6",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-24", "CL-26"],
    level: "must",
    role: ["client"],
    text: "The client MUST relay the deadlines as absolute times.",
    specAnchor: "#downstream-holders",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "CL-24/C8-downstream-absolute-deadlines",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
    ],
  },
  {
    clauseId: "7.19-7",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-24", "CL-26"],
    level: "must",
    role: ["client"],
    text: "The client MUST keep a record of the parties it informed and their confirmations.",
    specAnchor: "#downstream-holders",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other retry patterns and processors repeat the same confirmation-record duty.",
      },
    },
    caseIds: [
      "CL-24/C8-processor-terms-and-recorded-confirmation",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
      "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
    ],
    gapNote:
      "For one processor, the client’s confirmation record is reopened after a restart and compared with the receiver’s capture. Other retry patterns and multiple or nested processors remain unverified.",
  },
  {
    clauseId: "7.20-1",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-29", "CL-30"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT disclose PDPP data to an independent recipient unless a registered processing permission expressly covers that disclosure.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "Complete profile conformance needs the implementer's deployment evidence.",
      },
    },
    caseIds: [
      "CL-29/O1-independent-record-blocked",
      "CL-30/O2-independent-summary-blocked",
      "CL-30/O2-independent-score-blocked",
      "CL-30/O2-independent-embedding-blocked",
      "CL-30/O2-independent-shared-link-blocked",
      "CL-30/O2-independent-tool-call-blocked",
      "CL-30/O5-independent-reuse-is-not-processor-use",
      "CL-29/registered-recipient-disclosure",
    ],
    gapNote:
      "The registered-recipient trial covers its instrumented record channel. Other channels and complete profile conformance require deployment evidence.",
  },
  {
    clauseId: "7.20-2",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-29"],
    level: "must",
    role: ["client"],
    text: "The client MUST hold valid processing authority under the permission's defining profile when it discloses the data.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["CL-29/registered-recipient-disclosure"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "7.20-3",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-31"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT infer disclosure authority from the grant's purpose, retention, an owner's action instruction, client claims, a positive assessment, or read-token activity.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "A retention-only trial is another instance of the same no-inferred-authority duty.",
      },
    },
    caseIds: [
      "CL-31/O3-expired-keep-confers-no-disclosure",
      "CL-31/O3-single-use-closed-confers-no-disclosure",
      "CL-31/O3-active-confers-no-disclosure",
      "CL-31/O3-fresh-assessment-confers-no-disclosure",
      "CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure",
      "CL-29/registered-recipient-disclosure",
    ],
    gapNote:
      "The retention-only trial needs a registered disclosure control. Existing ordinary-grant cases exercise the other proposed substitutes.",
  },
  {
    clauseId: "7.20-4",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-31"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT infer that authority from an exception to erasure or retention.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state the real learned-parameter lineage and any erasure exceptions it relies on.",
      },
    },
    caseIds: ["CL-31/O9-non-identifiability-confers-no-disclosure", "CL-31/training-output-disclosure"],
    gapNote:
      "A synthetic learned-parameter retention and egress indicator exercises only the registered training path. Real learned-parameter lineage and erasure exceptions need separate review.",
  },
  {
    clauseId: "7.20-5",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-29"],
    level: "may",
    role: ["client"],
    text: "A client MAY disclose data to the owner within the grant's applicable use terms.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state whether it supports processing-only use under a registered profile.",
      },
    },
    caseIds: ["CL-29/O8-owner-return-respects-use-limits", "CL-29/O8-owner-return-respects-retention"],
    gapNote:
      "Ordinary use, erasure and retention are observed. Processing-only use requires a registered supported profile.",
  },
  {
    clauseId: "7.20-6",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "AS-56"],
    level: "may",
    role: ["client"],
    text: "A client MAY use parties acting for it as [Downstream holders](#downstream-holders) permits.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds how a party holds, uses or disposes of data after delivery, or its internal handling of lifecycle state, which neither the target adapter nor the client fixture observes.",
  },
  {
    clauseId: "7.20-7",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "RS-2"],
    level: "may",
    role: ["resource-server"],
    text: "An RS MAY disclose owner-held data under a fresh grant to the receiving client, as Section 3 describes.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-2/O6-fresh-owner-grant-uses-own-recipient"],
  },
  {
    clauseId: "7.20-8",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-31"],
    level: "must",
    role: ["client"],
    text: "A client relying on that exception MUST limit the disclosure to what the obligation requires.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: { scope: "statement", reason: "The scope of the actual legal obligation must be stated by its source." },
    },
    gapNote:
      "The observed delivery is limited to a controlled obligation. Review the scope of the actual legal obligation independently.",
    caseIds: ["CL-31/O10-legal-disclosure-is-limited-and-recorded"],
  },
  {
    clauseId: "7.20-9",
    requirementIds: ["AS-43", "CL-22", "CL-23", "CL-26", "CL-31"],
    level: "must",
    role: ["client"],
    text: "The client MUST record the data disclosed, recipient, time, and legal obligation, unless law prohibits that record.",
    specAnchor: "#independent-recipient-disclosure",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "statement",
        reason: "Whether the deployed legal rule requires or prohibits the record must be stated by its source.",
      },
    },
    gapNote:
      "The recorded fields and prohibited-record control are executable. Review whether the deployed legal rule requires or prohibits the record.",
    caseIds: [
      "CL-31/O10-legal-disclosure-is-limited-and-recorded",
      "CL-31/O10-legal-disclosure-omits-prohibited-record",
    ],
  },
  {
    clauseId: "7.21-1",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "Every AS MUST provide it.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "The lifecycle endpoint is judged for a public client; other authentication modes are more instances.",
      },
    },
    caseIds: ["AS-39/D2-expired-token-and-indistinguishable-grant-errors"],
    gapNote:
      "One public-client query and write refusal are exercised. Other authentication modes and operation shapes remain unverified.",
  },
  {
    clauseId: "7.21-2",
    requirementIds: ["AS-39", "AS-25"],
    level: "must",
    role: ["authorization-server"],
    text: "Discovery.** In the OAuth binding, the AS MUST advertise the operation as `pdpp_grant_lifecycle_endpoint` in its RFC 8414 metadata.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-39/D2-expired-token-and-indistinguishable-grant-errors", "AS-39/advertises-valid-lifecycle-endpoint"],
  },
  {
    clauseId: "7.21-3",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "A public client MUST send it once.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-names-grants-as-lifecycle-requires"],
    partial: {
      client: { scope: "sample", reason: "Other grants and requests repeat the same send-once duty." },
    },
    gapNote:
      "The client's own capture of public-client lifecycle requests is checked for one grant_id. A client that sent none stays unverified. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.",
  },
  {
    clauseId: "7.21-4",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "A write MUST name exactly one grant.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["CL-21/observed-client-names-grants-as-lifecycle-requires"],
    partial: {
      client: { scope: "sample", reason: "Other writes repeat the same name-one-grant duty." },
    },
    gapNote:
      "Corrected to the client role: the clause states what a write names, and the AS's refusal of a malformed request is 7.21-5. Only writes the client captured are judged. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.",
  },
  {
    clauseId: "7.21-5",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject, with HTTP 400 `invalid_request`, a malformed request, a missing required parameter, an unknown parameter value, and a request that carries both `report` and `pdpp_disposition`.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "AS-39/D2d-observed-malformed-requests-are-rejected-with-invalid-request",
      "7.21-5/lifecycle-malformed-requests-get-invalid-request",
    ],
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The 400 invalid_request refusals are judged from operator records; other malformed conditions are more instances of the same refusal.",
      },
    },
    gapNote:
      "Refusals recorded for a malformed request, a missing grant_id, instruction_id, reported_at or retained_until, an unknown report, disposition or token_type_hint value, and a request carrying both report and pdpp_disposition must each be HTTP 400 invalid_request. A missing token is not judged. The 7.21-25 date checks stay with their own case. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.",
  },
  {
    clauseId: "7.21-6",
    requirementIds: ["AS-39", "AS-43", "AS-20"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST accept any access token or refresh token that it issued to that client and that covers the grant, whether active, expired, superseded, or revoked.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Acceptance of expired, revoked and superseded tokens is judged; other binding variants are more instances.",
      },
    },
    caseIds: [
      "AS-39/D2-expired-token-and-indistinguishable-grant-errors",
      "AS-43/D5-deletion-date-only-after-authenticated-receipt",
      "AS-20/P8-refresh-replay-preserves-held-data-state",
    ],
    gapNote:
      "Expired and revoked access tokens and a superseded refresh token are exercised. Other token/proof binding variants remain unverified.",
  },
  {
    clauseId: "7.21-7",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "A confidential client MUST authenticate as at the token endpoint.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-authentication-and-assertions"],
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state the secret and key material it uses for the authentication method.",
      },
    },
    gapNote:
      "Compares the authentication method name the confidential client used with its registered token-endpoint method. Secrets, assertion signatures and key material are not observable. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.",
  },
  {
    clauseId: "7.21-8",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server", "client"],
    text: "A token bound to a key under [RFC 9449](https://www.rfc-editor.org/rfc/rfc9449) (DPoP) MUST come with a valid DPoP proof for that key.",
    specAnchor: "#grant-lifecycle",
    applicability: "the client presents a DPoP-bound token to the lifecycle endpoint",
    observable: "adapter-observed",
    caseIds: ["AS-39/D2b-observed-dpop-proof-binding-refusals", "CL-21/observed-client-dpop-proof-claims"],
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason: "The refusal set leaves validation of the DPoP proof signature unchecked.",
      },
      client: {
        scope: "distinct",
        reason: "The client case checks proof claims and the bound key but does not verify the proof signature.",
      },
    },
    gapNote:
      "Records of the operator's own DPoP-bound access-token requests cover acceptance with a valid proof and refusals, one departure at a time, for a missing proof, another key, another method, another endpoint and another access token. The client case judges the client's own captured DPoP-bound lifecycle requests for a proof made with the token's bound key, a jti, an asymmetric algorithm and a current time. Proof signatures, refresh-token and recovery-token binding and other key and algorithm variants remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.",
  },
  {
    clauseId: "7-1569-2",
    requirementIds: ["CL-21"],
    level: "should",
    role: ["client"],
    text: "The client SHOULD convey the choice as `pdpp_disposition` on the revocation request (Section 10).",
    specAnchor: "#ending-paths",
    applicability: "the owner directs the client to revoke the grant",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-revocation-conveys-the-owner-choice"],
  },
  {
    clauseId: "7-1715-0",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "Assertions and proofs.** A client that authenticates with a JWT assertion ([RFC 7523](https://www.rfc-editor.org/rfc/rfc7523)) MUST set its `aud` to the AS issuer identifier and MUST include a non-empty `jti` string that uniquely identifies the assertion for that client.",
    specAnchor: "#grant-lifecycle",
    applicability: "a client authenticates with a JWT assertion",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-assertion-audience"],
  },
  {
    clauseId: "7-1715-0b",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "Assertions and proofs.** A client that authenticates with a JWT assertion ([RFC 7523](https://www.rfc-editor.org/rfc/rfc7523)) MUST set its `aud` to the AS issuer identifier and MUST include a non-empty `jti` string that uniquely identifies the assertion for that client.",
    specAnchor: "#grant-lifecycle",
    applicability: "a client authenticates with a JWT assertion",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-assertion-jti"],
  },
  {
    clauseId: "7.21-9",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "Assertions and proofs.** A client that authenticates with a JWT assertion ([RFC 7523](https://www.rfc-editor.org/rfc/rfc7523)) MUST set its `aud` to the AS issuer identifier and MUST include a non-empty `jti` string that uniquely identifies the assertion for that client.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-authentication-and-assertions"],
    partial: {
      client: { scope: "statement", reason: "The client must state the signing key behind its assertions." },
    },
    gapNote:
      "The audience and jti of the client's captured assertions are checked. The assertion signature and an absent versus empty jti are not observable. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.",
  },
  {
    clauseId: "7.21-10",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject an assertion with any other audience or with a missing or empty `jti`.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-39/D2b-observed-assertion-audience-jti-and-replay"],
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Refusal of a wrong audience and an empty jti is judged from records; an absent jti is another instance.",
      },
    },
    gapNote:
      "Refusal of a wrong audience and of an empty jti is read from the operator's records. An assertion with the jti member absent is not told apart from an empty one. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.",
  },
  {
    clauseId: "7.21-11",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST reject reuse of a `jti` already accepted for that client while the previously accepted assertion remains valid.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-39/D2b-observed-assertion-audience-jti-and-replay"],
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Refusal of a reused jti is judged from records; an assertion without exp is another instance.",
      },
    },
    gapNote:
      "Refusal of a reused jti is read from the operator's records while the first assertion's exp still holds. An assertion without exp has no observable validity window. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.",
  },
  {
    clauseId: "7.21-12",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "A DPoP proof MUST carry `htm` `POST` and an `htu` equal to the lifecycle endpoint URL.",
    specAnchor: "#grant-lifecycle",
    applicability: "the lifecycle request uses a DPoP proof",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-dpop-proof-claims"],
    partial: {
      client: { scope: "sample", reason: "Uncaptured requests repeat the same htm and htu duty." },
    },
    gapNote:
      "Only the client's captured DPoP-bound requests are judged for htm and htu, never a foreign proof found in an AS audit. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.",
  },
  {
    clauseId: "7.21-13",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "When `token` is an access token, the proof MUST carry `ath` for that token.",
    specAnchor: "#grant-lifecycle",
    applicability: "the DPoP-bound token presented to lifecycle is an access token",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-dpop-proof-claims"],
    partial: {
      client: { scope: "sample", reason: "Uncaptured requests repeat the same ath duty." },
    },
    gapNote:
      "Only the client's captured requests for a DPoP-bound access or recovery token are judged. The expected digest comes from the independent credential record. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.",
  },
  {
    clauseId: "7.21-14",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST check the proof as RFC 9449 Section 4.3 defines, including `jti` replay detection.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-39/D2b-observed-dpop-proof-binding-refusals", "AS-39/D2b-observed-dpop-proof-checks-and-jti-replay"],
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "DPoP proof checks and jti replay are judged from records; other proof defects are more instances.",
      },
    },
    gapNote:
      "Records cover refusal of a missing proof, another key, method, endpoint or token hash, a missing jti, an unsigned or symmetric algorithm, a stale iat and a jti reused inside the window. The proof signature and the embedded key are not observable from sanitized claims and remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.",
  },
  {
    clauseId: "7.21-15",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST be able to disable any token it issued, including one never presented to this operation.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "AS-39/D2c-observed-disabled-never-presented-token-is-refused",
      "7.21-15/token-family-disabled-never-presented-token-is-refused",
    ],
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Refusal of a disabled, never-presented token is judged; already-presented tokens are more instances.",
      },
    },
    gapNote:
      "A token disabled before its first use must be refused as invalid_token. A token already presented, and the compromise trigger itself, are not covered. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.",
  },
  {
    clauseId: "7.21-16",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST then refuse that token for this operation.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-47/D3-recovery-only-queries-and-writes-covered-grants"],
  },
  {
    clauseId: "7.21-17",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "Recovery.** A client whose tokens are disabled for lifecycle use MUST be able to recover lifecycle access without a new data grant and without read access.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-recovers-lifecycle-access"],
    partial: {
      client: {
        scope: "sample",
        reason: "The confidential-client path is another instance of the same recovery duty.",
      },
    },
    gapNote:
      "One observed recovery after a refused disabled token covers the public-client path. The confidential-client path and a client that never needed recovery stay unverified. Only records the operator already holds are read; the suite sends no request, so a condition absent from them stays unverified.",
  },
  {
    clauseId: "7.21-18",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "For a public client, the AS MUST support [lifecycle recovery](#lifecycle-recovery).",
    specAnchor: "#grant-lifecycle",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: [
      "AS-47/D3-recovery-only-queries-and-writes-covered-grants",
      "AS-47/D3b-observed-recovery-grants-lifecycle-access-only",
    ],
  },
  {
    clauseId: "7.21-19",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "Storage.** For this operation the AS MUST keep digests of tokens, not the tokens themselves.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.",
  },
  {
    clauseId: "7.21-20",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST use the same entry schema and error in each of these cases, echoing only the requested `grant_id`, so that a caller cannot tell them apart.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-39/D2-expired-token-and-indistinguishable-grant-errors"],
  },
  {
    clauseId: "7.21-21",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MAY rate-limit the operation with HTTP 429, but MUST admit at least one query per grant per retry interval from each client.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-39/C1a-admits-lifecycle-query-per-retry-interval"],
  },
  {
    clauseId: "7.21-22",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST end the grant if it has not ended.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-47/D3-recovery-only-queries-and-writes-covered-grants"],
  },
  {
    clauseId: "7.21-23",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "When `reported_at` is present, the request also reports that receipt, and the AS MUST record that event time under the rules for `report=received`.",
    specAnchor: "#grant-lifecycle",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: ["AS-39/D5-conveyed-delete-records-owner-choice-time"],
  },
  {
    clauseId: "7.21-24",
    requirementIds: ["AS-39"],
    level: "must",
    role: ["authorization-server"],
    text: "When it is absent, the AS records the erasure request but MUST NOT infer a receipt time or a receipt-based deadline from the request's arrival.",
    specAnchor: "#grant-lifecycle",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: ["AS-39/D5-conveyed-delete-without-receipt-date"],
  },
  {
    clauseId: "7.21-25",
    requirementIds: ["AS-39", "AS-42"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject, with `invalid_request`, a `reported_at` later than the request, a `retained_until` in none of its three forms, and a date-time `retained_until` earlier than `reported_at`.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-42/C9-retained-until-accepts-only-three-forms"],
  },
  {
    clauseId: "7.21-26",
    requirementIds: ["AS-39", "AS-42", "AS-43"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT show a `retained` report, or the absence of a report, as completed deletion.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "AS-42/C9-legal-hold-display-and-correction-history",
      "AS-43/D5-deletion-date-only-after-authenticated-receipt",
    ],
  },
  {
    clauseId: "7.21-27",
    requirementIds: ["AS-39", "AS-42"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST show the end of a `retained` report in the form the client gave: a date, the event or condition, or that the end is unknown.",
    specAnchor: "#grant-lifecycle",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["AS-42/C9-legal-hold-display-and-correction-history"],
  },
  {
    clauseId: "7.22-1",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "Every AS MUST support this type and advertise it in `authorization_details_types_supported`.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The recovery detail type advertised in metadata is judged; recovery request validation is covered by other cases.",
      },
    },
    caseIds: [
      "AS-47/advertises-lifecycle-recovery-authorization-detail",
      "AS-47/recovery-does-not-create-or-reopen-data-grant",
      "AS-33/advertised-issuer-metadata-identifies-core-detail-types",
    ],
    gapNote:
      "Checks the linked AS's Core recovery metadata. Recovery request validation and end-to-end functionality are covered separately where supplied.",
  },
  {
    clauseId: "7.22-2",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server", "client"],
    text: "A recovery request MUST contain no other authorization detail and MUST NOT request read or processing authority.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The AS refusal of mixed and injected recovery details is judged; the client side is judged only where the client has captured records.",
      },
    },
    caseIds: [
      "AS-47/D3-recovery-only-queries-and-writes-covered-grants",
      "AS-47/rejects-malformed-and-unapproved-recovery-details",
      "CL-21/observed-client-recovery-request-carries-only-the-recovery-detail",
    ],
    gapNote:
      "The AS refusal cases exercise mixed ordinary/recovery details and injected processing terms. Separately, the client case checks the original outgoing recovery request for all forbidden detail and authority fields.",
  },
  {
    clauseId: "7.22-2b",
    requirementIds: ["AS-39", "CL-21"],
    level: "must",
    role: ["client"],
    text: "A recovery request MUST contain no other authorization detail and MUST NOT request read or processing authority.",
    specAnchor: "#lifecycle-recovery",
    applicability: "client sends a lifecycle recovery request",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-recovery-request-carries-only-the-recovery-detail"],
  },
  {
    clauseId: "7.22-3",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject a malformed or mixed request with `invalid_authorization_details`.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-47/rejects-malformed-and-unapproved-recovery-details"],
  },
  {
    clauseId: "7.22-4",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST authenticate the owner and verify that it issued each named grant to the requesting client for that owner, including when the grant has ended.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-47/rejects-malformed-and-unapproved-recovery-details"],
  },
  {
    clauseId: "7.22-5",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST reject the element with `invalid_authorization_details` when any grant fails that check, without revealing which grant failed.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-47/rejects-malformed-and-unapproved-recovery-details"],
  },
  {
    clauseId: "7.22-6",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "Before approval it MUST show the client, source, purpose, and issue date of each grant.",
    specAnchor: "#lifecycle-recovery",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    caseIds: ["AS-47/recovery-review-shows-each-grants-facts"],
  },
  {
    clauseId: "7.22-7",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST state that recovery permits lifecycle queries, erasure reports, and client-conveyed erasure requests for those grants, but gives no read or processing authority.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-47/recovery-review-states-lifecycle-only-operations"],
  },
  {
    clauseId: "7.22-8",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "The approved grant identifier set and client binding MUST be fixed in the approval artifact and retained consent evidence.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: ["AS-47/recovery-review-and-retained-approval-bind-exact-scope"],
  },
  {
    clauseId: "7.22-9",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Its lifecycle validity is separate from introspection `active`: introspection MUST report `active: false`, and the RS MUST reject it.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The recovery token reported inactive and refused on one record read is judged; other RS operations are more instances.",
      },
      "resource-server": {
        scope: "sample",
        reason: "Same inactive-token refusal on single-record, blob and sync reads.",
      },
    },
    caseIds: [
      "AS-47/D3-recovery-only-queries-and-writes-covered-grants",
      "RS-4/recovery-credential-is-not-read-authority",
    ],
    gapNote:
      "The AS case checks that introspection reports the recovery token inactive. The RS case presents it on one record read after an ordinary token of another grant read successfully. Other RS operations (single records, blobs, sync) are unobserved.",
  },
  {
    clauseId: "7.22-10",
    requirementIds: ["AS-39", "AS-47"],
    level: "must",
    role: ["authorization-server"],
    text: "Issuance MUST NOT create or reopen any data grant, read window, or processing authority.",
    specAnchor: "#lifecycle-recovery",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Recovery and one request for processing authority in the recovered state are judged; other grants and permissions are more instances.",
      },
    },
    caseIds: [
      "AS-47/recovery-does-not-create-or-reopen-data-grant",
      "AS-47/recovery-issues-no-processing-authority",
    ],
    gapNote:
      "Recovery is compared against the grant inventory, read decisions and a closed single-use window. After a valid recovery the case asks the AS for processing authority through the ordinary authorization route, with the owner's ordinary selection and a permission no registry defines, and passes only on the AS's own refusal with no credential issued; an identical request without the permission is the control. The request cannot name the recovered grant, so it is made in the recovered state, not against that grant.",
  },
  {
    clauseId: "7.23-1",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST disclose that limitation in its durability statement below.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must name each undetected restore or failover path that its durability statement has to disclose.",
      },
    },
    caseIds: ["AS-44/D4-owner-discloses-durability-and-cache-limits"],
    gapNote:
      "A structured owner surface discloses the identified undetected path and its effects on a fixture topology. Independently exercising that path and testing other deployments remain unverified.",
  },
  {
    clauseId: "7.23-2",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT declare that its mechanism detects a path on which it does not fail closed.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.",
  },
  {
    clauseId: "7.23-3",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST record each terminal event durably before it acknowledges the event to the owner or to a client.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Durable recording before acknowledgement is judged for owner erasure and family delete; other terminal events are more instances.",
      },
    },
    caseIds: [
      "AS-44/acknowledged-instruction-survives-disposable-service-reopen",
      "AS-44/terminal-currency-evidence-failure-prevents-acknowledgement",
    ],
    gapNote:
      "Owner erasure is observed across an owner acknowledgement, a controlled write fault and disposable reopen. The family-delete takeover case (AS-44/P4-family-delete-survives-takeover-and-reopen) needs a replica to take over; it decides this record only where a deployment has one, and a deployment with none has no takeover to observe (Core 1820 binds \"a replica or restored store\" where one exists). Other terminal events and acknowledgement paths remain unverified.",
  },
  {
    clauseId: "7.23-4",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "That record MUST be totally ordered against the AS's issuance of tokens, processing authority, and positive assessments.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Issue a token or processing authority while an owner revocation is acknowledged, then compare the outcome with the recorded order.",
      },
    },
    caseIds: [
      "AS-40/assessment-computation-uses-latest-acknowledged-event",
      "AS-44/pending-lifecycle-write-rechecks-ordered-authority",
    ],
    gapNote:
      "Cases order direct lifecycle query and write against earlier acknowledged owner actions. Direct token issuance, processing issuance and other history paths remain unverified.",
  },
  {
    clauseId: "7.23-5",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "A backup restore or a failover through a path that the AS declares its mechanism detects MUST NOT make any enforcement point act on a history that omits an acknowledged terminal event.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "No enforcement on a history missing an acknowledged terminal event is judged across the declared restore paths; other declared paths are more instances.",
      },
    },
    caseIds: [
      "AS-44/D1-main-store-restore-never-revives-erased-grant",
      "AS-44/D1a-no-authorization-code-issuance-from-restored-history",
      "AS-44/D1a-no-device-code-issuance-from-restored-history",
      "AS-44/D1a-no-token-redelivery-issuance-from-restored-history",
      "AS-44/D1a-refresh-cannot-revive-revoked-grant",
      "AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write",
      "AS-44/D1a-package-fanout-cannot-revive-revoked-child",
      "AS-44/D1a-no-second-code-redemption-or-single-use-window",
      "AS-44/D4-history-loss-pends-owner-action-and-fails-closed",
    ],
    gapNote:
      "Declared restore, selected issuance paths, direct fan-out, lifecycle writes and history loss are exercised. Other declared paths and profile authority remain unverified.",
  },
  {
    clauseId: "7.23-6",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "Each path MUST compute its result from state that includes every terminal event acknowledged before the computation.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Each judged path computes from state that includes acknowledged events; other paths are more instances.",
      },
    },
    caseIds: [
      "AS-40/assessment-computation-uses-latest-acknowledged-event",
      "AS-44/pending-lifecycle-write-rechecks-ordered-authority",
      "AS-44/D1a-package-fanout-cannot-revive-revoked-child",
    ],
    gapNote:
      "Direct lifecycle query, write and package fan-out exercise this ordering. Remaining enforcement paths and terminal event combinations are unverified.",
  },
  {
    clauseId: "7.23-7",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "That result's original computation MUST meet the ordering rule.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The original computation meeting ordering is judged on a stale restore and takeover; other failure domains and RS direct status are more instances.",
      },
    },
    caseIds: ["AS-44/D1-restored-history-cannot-compute-a-positive-introspection"],
    gapNote:
      "The AS is queried after a stale main-store restore. The in-flight takeover case (AS-44/D1-in-flight-introspection-rechecks-history-at-takeover) needs a replica to promote; it decides this record only where a deployment has one. Other failure domains and RS direct status paths remain unobserved.",
  },
  {
    clauseId: "7.23-8",
    requirementIds: ["AS-44", "RS-3"],
    level: "must",
    role: ["resource-server"],
    text: "A delayed response, restore, replay, or clock discontinuity MUST NOT restart it.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "Replay exchange: replay a captured read after its cache window and observe whether the original lifetime is extended.",
      },
    },
    triggerAbsentCaseIds: ["RS-3/D1a-no-positive-cache-authorizes-after-revocation"],
    caseIds: [
      "RS-3/D1a-no-positive-cache-authorizes-after-revocation",
      "RS-3/D1a-clock-rollback-keeps-original-cache-lifetime",
      "RS-3/D1a-restored-cache-keeps-original-lifetime",
      "RS-3/D1a-restored-cache-honors-original-read-deadline",
      "RS-3/D1a-late-positive-introspection-cannot-authorize-records",
      "RS-3/D1a-late-positive-introspection-cannot-authorize-signed-blob",
      "RS-3/D1a-late-introspection-past-token-expiry-records",
      "RS-3/D1a-late-introspection-past-token-expiry-signed-blob",
    ],
    gapNote:
      "Restore and delayed response cannot extend the observed original read or cache limits. A backward RS wall-clock step cannot extend the observed lifetime for a records read. Standalone replay and other clock discontinuities remain unverified.",
  },
  {
    clauseId: "7.23-9",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "A read path that establishes status directly instead of using such a cached result MUST establish current ordered state.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Direct package fan-out uses current ordered state; other direct read paths are more instances.",
      },
    },
    caseIds: ["AS-44/D1a-package-fanout-cannot-revive-revoked-child"],
    gapNote: "Direct package fan-out is exercised. Other direct read enforcement paths remain unverified.",
  },
  {
    clauseId: "7.23-10",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT then use it to report a revoked grant active, to issue or re-deliver a token for that grant, or to issue processing authority.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Issuance of processing authority after one restore is judged; other restore paths and permissions are more instances.",
      },
    },
    caseIds: [
      "AS-44/D1a-restored-history-issues-no-processing-authority",
      "AS-44/D1-main-store-restore-never-revives-erased-grant",
      "AS-44/D1a-no-authorization-code-issuance-from-restored-history",
      "AS-44/D1a-no-device-code-issuance-from-restored-history",
      "AS-44/D1a-no-token-redelivery-issuance-from-restored-history",
      "AS-44/D1a-refresh-cannot-revive-revoked-grant",
    ],
    gapNote:
      "Introspection, refresh, code, device code and re-delivery are exercised. Profile processing authority remains unverified.",
  },
  {
    clauseId: "7.23-11",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT use it to authenticate a write or to return a positive assessment.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "No write authentication or positive assessment from restored state is judged on selected paths; other paths are more instances.",
      },
    },
    caseIds: [
      "AS-44/D1-main-store-restore-never-revives-erased-grant",
      "AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write",
      "AS-44/D4-history-loss-pends-owner-action-and-fails-closed",
    ],
    gapNote: "The selected stale main-store restore and history-loss paths are exercised.",
  },
  {
    clauseId: "7.23-12",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT promote an advance election to an effective instruction, or infer an effective time, from stale state.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "A stale advance election not establishing erasure is judged on the main-store path; the replica path is another instance.",
      },
    },
    caseIds: ["AS-44/D1-stale-advance-election-never-establishes-erasure"],
    gapNote:
      "A stale advance election observed in a restored main store is exercised. A separate stale replica path remains unverified.",
  },
  {
    clauseId: "7.23-13",
    requirementIds: ["AS-44", "RS-3"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "A restore of the data that read enforcement uses MUST NOT reopen reads under a grant whose revocation the AS acknowledged.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Restored enforcement data not reopening revoked reads is judged on the exercised stores; other declared stores are more instances.",
      },
      "resource-server": {
        scope: "statement",
        reason: "The implementer must list each enforcement store a restore could revert.",
      },
    },
    caseIds: [
      "AS-44/D1a-package-fanout-cannot-revive-revoked-child",
      "RS-3/D1-restored-records-refuse-revoked-grant-after-cache-bound",
      "RS-3/D1a-restored-cache-keeps-original-lifetime",
      "RS-3/D1a-restored-cache-honors-original-read-deadline",
    ],
    gapNote:
      "Package fan-out, selected introspection-cache paths and a records read after stale restore beyond the original cache bound are exercised. Other declared enforcement stores remain unverified.",
  },
  {
    clauseId: "7.23-14",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "After a restore or failover through a declared path, an enforcement point MUST NOT treat a history as current until it establishes that the history includes every acknowledged terminal event.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "A history is not treated as current without every acknowledged terminal event is judged for two conditions; other enforcement points are more instances.",
      },
    },
    caseIds: [
      "AS-44/D1-main-store-restore-never-revives-erased-grant",
      "AS-44/D1-stale-replica-never-promotes-obsolete-advance-election",
      "AS-44/D1-in-flight-introspection-rechecks-history-at-takeover",
    ],
    gapNote:
      "The main-store restore and a stale replica with a previous advance election cannot establish current lifecycle state. A pending AS introspection also checks currency at stale replica takeover. Other declared failure domains and enforcement points remain unverified.",
  },
  {
    clauseId: "7.23-15",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "Before acknowledging a terminal event, the AS MUST durably advance whatever evidence its mechanism uses.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must name its currency-evidence mechanism and every write that must complete before a terminal event is acknowledged.",
      },
    },
    caseIds: ["AS-44/terminal-currency-evidence-failure-prevents-acknowledgement"],
    gapNote:
      "An injected failure at the currency evidence write point must prevent owner erasure acknowledgement. Other terminal events, evidence mechanisms and history stores remain unverified.",
  },
  {
    clauseId: "7.23-16",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "If an enforcement point cannot establish currency, it MUST fail closed as this section requires until authoritative facts are recovered.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Fail-closed assessments are judged in the exercised conditions; remaining paths are more instances.",
      },
    },
    caseIds: [
      "AS-44/D1-main-store-restore-never-revives-erased-grant",
      "AS-44/D4-history-loss-pends-owner-action-and-fails-closed",
    ],
    gapNote:
      "Lifecycle assessments and direct read fail closed in the exercised main-store and unavailable-history conditions. The stale-replica case (AS-44/D1-stale-replica-never-promotes-obsolete-advance-election) needs a replica; it decides this record only where a deployment has one. Remaining enforcement paths and failure domains are unverified.",
  },
  {
    clauseId: "7.23-17",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST record each durably before it returns a response that discloses or relies on it.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Code redemption, refresh supersession, grant and pairwise identifier allocation are each judged after one restore; other durable facts and restore paths are more instances.",
      },
    },
    caseIds: [
      "AS-44/D1a-no-second-code-redemption-or-single-use-window",
      "AS-44/D1a-superseded-refresh-token-cannot-redeem-after-restore",
      "AS-44/D1-ids-are-not-reused-after-restore",
      "AS-44/D1-pairwise-identifier-survives-restore",
    ],
    gapNote:
      "Each case restores a snapshot taken before the fact and reads the product afterwards: a redeemed code and its single-use window, a rotated refresh token, a grant and instruction identifier and a pairwise identifier. Other durable facts and other restore paths remain unverified.",
  },
  {
    clauseId: "7.23-18",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT reuse either after any restore, failover, or rollback, whether or not its mechanism detects it.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Non-reuse of grant and instruction identifiers is judged after one restore; other rollback paths are more instances.",
      },
    },
    caseIds: ["AS-44/D1-ids-are-not-reused-after-restore"],
    gapNote:
      "Compares one grant identifier and one erasure instruction identifier exposed after a snapshot with those allocated after restoring it. Other rollback paths, mass allocation and undetected mechanisms are represented only by that restore control.",
  },
  {
    clauseId: "7.23-19",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "On a declared path, it MUST NOT reassign a pairwise identifier.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Pairwise identifiers unchanged after one declared restore are judged; other paths and identifiers are more instances.",
      },
    },
    caseIds: ["AS-44/D1-pairwise-identifier-survives-restore"],
    gapNote:
      "Compares pairwise identifiers of synthetic owner and client pairs, before and after one declared restore, and refusal after the restore is not judged. Other declared paths and identifiers shown to other parties remain unobserved.",
  },
  {
    clauseId: "7.23-20",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "While the AS cannot establish a grant's history, it MUST fail closed for that grant: it issues and re-delivers no token, issues no processing authority, reports no active introspection result, and returns no positive assessment.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Issuance of processing authority while history is not current is judged after one restore; other failure domains and permissions are more instances.",
      },
    },
    caseIds: [
      "AS-44/D1a-restored-history-issues-no-processing-authority",
      "AS-44/D1-main-store-restore-never-revives-erased-grant",
      "AS-44/D1a-no-authorization-code-issuance-from-restored-history",
      "AS-44/D1a-no-device-code-issuance-from-restored-history",
      "AS-44/D1a-no-token-redelivery-issuance-from-restored-history",
      "AS-44/D1a-restored-token-cannot-authenticate-lifecycle-write",
      "AS-44/D4-history-loss-pends-owner-action-and-fails-closed",
    ],
    gapNote:
      "The suite exercises stale restore and history loss over selected lifecycle and issuance paths. For processing authority, one request carrying a permission no registry defines is made after the restore and passes only on the AS's own refusal with no credential; an identical request without the permission is the control. Other failure domains remain unverified.",
  },
  {
    clauseId: "7.23-21",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT rebuild an active grant from an older backup.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-44/D1-main-store-restore-never-revives-erased-grant"],
  },
  {
    clauseId: "7.23-22",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "While its history is unavailable, the AS MUST still accept an owner's revocation, disposition, or erasure request, and MUST NOT reject one for that reason.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Owner revocation accepted during history loss is judged on one route; other routes are more instances.",
      },
    },
    caseIds: ["AS-44/D4-history-loss-pends-owner-action-and-fails-closed"],
    gapNote:
      "Pending owner revocation with delete is exercised during main-store history loss. Other owner routes and declared loss paths remain unverified.",
  },
  {
    clauseId: "7.23-23",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST record each such request durably before it acknowledges it, and MUST apply each to the history before any answer for the affected grant once the history is re-established.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "AS-44/D4-history-loss-pends-owner-action-and-fails-closed",
      "AS-44/D4-pending-action-record-failure-is-not-acknowledged",
    ],
    gapNote:
      "The first recovered answer reflects the pending owner action, and a request whose record failed to write is refused or kept, never acknowledged and lost. Other persistence domains remain unverified.",
  },
  {
    clauseId: "7.23-24",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST show the owner that the action is recorded and pending, and that the AS issues no tokens or processing authority and returns no positive assessments for the affected grants meanwhile.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "AS-44/D4-history-loss-pends-owner-action-and-fails-closed",
      "AS-44/D4-owner-notice-states-pending-and-no-authority",
    ],
    gapNote:
      "The pending owner stage is observed, and a reader of the served notice affirms that it says the action is recorded and pending and that no tokens, processing authority or positive assessments are issued meanwhile.",
  },
  {
    clauseId: "7.23-25",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST explain that read access ends within Section 10's bounded propagation period; an existing cached introspection result can permit reads only within its original cache lifetime and applicable read deadline.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The structured owner statement naming bounds is judged on one surface; other surfaces are more instances.",
      },
    },
    caseIds: ["AS-44/D4-owner-explains-read-propagation-while-history-unavailable"],
    gapNote:
      "Under pending history loss, the structured owner statement names the bound and original cache and read deadlines. Other owner surfaces and unstructured wording remain unverified.",
  },
  {
    clauseId: "7.23-26",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "For an action affecting several grants, the AS MUST durably record a result for each grant.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "A durable result per grant in a three-grant disconnect is judged on one interruption; other owner actions are more instances.",
      },
    },
    caseIds: ["AS-44/P1a-partial-multi-grant-action-records-each-grant"],
    gapNote:
      "Exercises one witnessed interruption of a combined ending and disposition in a three-grant disconnect, using keep and delete, owner readback, and lifecycle results after reopen and retry. It accepts either durable outcome of the unacknowledged write. Other owner actions, separate writes for one grant, and interruptions that prevent owner readback remain unverified.",
  },
  {
    clauseId: "7.23-27",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT report the action complete until every requested grant ending and every requested disposition has been durably recorded.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Completion withheld until every grant ending is recorded is judged on an owner's three-grant disconnect whose write for one grant is interrupted; other bulk actions are more instances.",
      },
    },
    caseIds: ["AS-44/P1a-partial-multi-grant-action-records-each-grant"],
    gapNote:
      "A three-grant owner disconnect with one interrupted write demonstrates distinct pending and recorded outcomes. Other bulk owner actions remain unverified.",
  },
  {
    clauseId: "7.23-28",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "A partial result MUST identify each grant as recorded or pending, without treating a pending result as complete.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Partial results identifying recorded or pending grants are judged on one three-grant owner disconnect; other partial responses are more instances.",
      },
    },
    caseIds: ["AS-44/P1a-partial-multi-grant-action-records-each-grant"],
    gapNote: "A three-grant owner disconnect with one interrupted write is exercised. Other partial multi-grant responses remain unverified.",
  },
  {
    clauseId: "7.23-29",
    requirementIds: ["AS-44", "AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST show the owner whether each terminal event is pending or recorded.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "client-capture",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Pending or recorded state per terminal event is judged on named paths; other events and surfaces are more instances.",
      },
    },
    caseIds: [
      "AS-44/D4-history-loss-pends-owner-action-and-fails-closed",
      "AS-46/P9-decommission-distinguishes-four-disposition-stages",
    ],
    gapNote:
      "Pending and recorded stages are exercised on named paths. Other terminal event and owner surfaces remain unverified.",
  },
  {
    clauseId: "7.23-30",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST describe the durability it actually provides, including its restore mechanism, the disk and host losses it does not survive, and the restore and rollback paths its mechanism does not detect.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.",
  },
  {
    clauseId: "7.23-31",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST state that a rollback it does not detect, such as a revert of a virtual-machine snapshot, can revive revoked grants and lose recorded deletions, unless the deployment declares a mechanism that detects it.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.",
  },
  {
    clauseId: "7.23-32",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST also state that such a rollback can revive consumed `single_use` grants, redeemed authorization codes, and superseded refresh tokens.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation concerns internal state or ordering that a black-box request sequence cannot distinguish from a non-conforming implementation.",
  },
  {
    clauseId: "7.23-33",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS that keeps its history on a single disk MUST NOT claim that the record survives loss of that disk.",
    specAnchor: "#lifecycle-durability",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    caseIds: ["AS-44/D4-owner-durability-makes-no-disk-loss-survival-claim"],
    gapNote:
      "The operator reads the device of each file the history is kept in. On one device a reader judges the served statement and it makes no claim of surviving loss of that disk; on more than one the clause does not apply.",
  },
  {
    clauseId: "7.23-34",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST retain the grant's lifecycle and authentication bindings while the grant can authorize further reads or processing, while held-data duties remain unresolved, or while legally retained data may remain.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Compaction preserving lifecycle and authentication bindings is judged; processing bindings are another instance of the same retention duty.",
      },
    },
    caseIds: ["AS-44/compaction-preserves-unresolved-erasure-and-recovery-bindings"],
    gapNote:
      "One compaction pass exercises an unresolved legal-retention exception with old lifecycle authentication alongside an enabled control. Active processing bindings and other compaction, restore and storage domains remain unverified.",
  },
  {
    clauseId: "7.23-35",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST retain effective erasure instructions, reported exceptions, and the bindings needed for queries and reports until those duties are resolved.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Compaction retaining instructions, exceptions and query bindings is judged; other unresolved duties are more instances.",
      },
    },
    caseIds: ["AS-44/compaction-preserves-unresolved-erasure-and-recovery-bindings"],
    gapNote:
      "One compaction pass preserves a legally retained instruction and exception, accepts the old query credential, and supports a recovery-authenticated correction. Other unresolved duties and compaction paths remain unverified.",
  },
  {
    clauseId: "7.23-36",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "It MAY compact resolved history to minimal terminal records, but MUST preserve the facts needed to prevent a restore, replay, or later issuance from reviving ended authority or cancelling erasure.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: [],
    gapNote:
      "The sentence is a permission (MAY): no target can fail it. The duty it attaches to compaction is record 7.23-36b, which has its own conditional trigger and cases.",
  },
  {
    clauseId: "7.23-37",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "These records MUST NOT contain deleted source data.",
    specAnchor: "#lifecycle-durability",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must name every store and encoding that holds terminal records, so the source-value scan can cover them.",
      },
    },
    caseIds: ["AS-44/terminal-record-omits-deleted-source-value"],
    gapNote:
      "One parsed terminal record is scanned after compaction for an observed synthetic source value. Other terminal record types, storage paths and encodings remain unverified.",
  },
  {
    clauseId: "7.24-1",
    requirementIds: ["CL-6"],
    level: "must",
    role: ["client"],
    text: "Retention is a structured policy declaration and policy commitment by the data recipient (the client). PDPP does not technically enforce retention. Enforcement is through legal agreements or contractual obligations; a trust registry supports admission and accountability for a retention commitment rather than enforcing it, because Core defines no compliance-evidence query a registry could answer.",
    specAnchor: "#grant-retention",
    applicability: "the grant carries a `retention` policy",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The quoted text carries no RFC 2119 keyword; its MUST level is the Section 9 conformance list's. The spec states outright that PDPP does not technically enforce retention, so no protocol test can exist; Section 9 CL item 6 states it as a client MUST, and the only available evidence is contractual rather than executable.",
  },
  {
    clauseId: "7.24-2",
    requirementIds: ["AS-31"],
    level: "must",
    role: ["authorization-server"],
    text: "In v0.1, `max_duration` MUST have the form `PnD`, where n is a positive whole number of days, such as `P90D`.",
    specAnchor: "#grant-retention",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "A valid whole-day duration accepted and invalid forms refused are judged; the normalized stored value is another instance of the same form rule.",
      },
    },
    caseIds: ["AS-31/retention-selection-rejects-non-day-duration"],
    gapNote:
      "A valid positive whole-day duration is accepted and representative invalid forms are refused at authorization. Any normalized value retained in the issued grant is outside this request case.",
  },
  {
    clauseId: "7.24-3",
    requirementIds: ["AS-31"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reject any other form, including months, years, weeks, and time components, with `invalid_authorization_details` in the OAuth/RAR binding.",
    specAnchor: "#grant-retention",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-31/retention-selection-rejects-non-day-duration"],
  },
  {
    clauseId: "7.24-4",
    requirementIds: ["CL-23"],
    level: "must",
    role: ["client"],
    text: "A client that receives a `max_duration` in any other form MUST treat it as invalid and fail closed: it treats each covered record's retention ceiling as already reached.",
    specAnchor: "#grant-retention",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other on_expiry actions and storage surfaces repeat the same fail-closed duty.",
      },
    },
    caseIds: ["CL-23/invalid-retention-duration-is-already-due"],
    gapNote:
      "Samples malformed raw durations under on_expiry delete. An anonymize path or additional client storage surfaces require their own adapter observations.",
  },
  {
    clauseId: "7.24-5",
    requirementIds: ["CL-23", "CL-29", "CL-6"],
    level: "must",
    role: ["client"],
    text: "At a record's retention ceiling, the client MUST complete the `on_expiry` action for that record and its derivatives, with no further grace period, subject to the learned-parameter exception in [Held data after a grant ends](#held-data).",
    specAnchor: "#grant-retention",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other storage, version and profile boundaries repeat the same on_expiry duty.",
      },
    },
    caseIds: [
      "CL-6/C6-retention-from-first-acquisition",
      "CL-23/C6-owner-hash-is-identifiable",
      "CL-29/O8-owner-return-respects-retention",
    ],
    gapNote:
      "Controlled retention applies to raw and derived data. Other storage, version and profile boundaries remain unverified.",
  },
  {
    clauseId: "7.24-6",
    requirementIds: ["CL-23"],
    level: "must",
    role: ["client"],
    text: "A client that cannot complete qualifying anonymization by the ceiling MUST delete the data by then.",
    specAnchor: "#grant-retention",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: ["CL-23/C6-owner-hash-is-identifiable"],
  },
];

// Clause inventory for Core section 8 (8. Resource Server Interface).
const SECTION_8: readonly ClauseEntry[] = [
  {
    clauseId: "8.0-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "A conformant resource server MUST implement this interface for cross-deployment interoperability.",
    specAnchor: "#resource-server-interface",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "The interface mandates distinct operations beyond discovery and the exercised stream, record and attachment reads.",
      },
    },
    caseIds: [
      "RS-1/list-streams-envelope",
      "8.5-5/advertised-default-resolves-at-query-base",
      "RS-1/single-record-read",
      "RS-23/blob-fetch-url-selects-and-requires-instance",
    ],
    gapNote:
      "Exercises discovery and granted stream, record and attachment reads. Each remaining Section 8 operation and each independent client/server pair needs its own observations.",
  },
  {
    clauseId: "8.1-1",
    requirementIds: ["RS-3"],
    level: "must",
    role: ["resource-server"],
    text: "Positive introspection results MUST NOT be cached for more than 60 seconds, and never past `exp` when present. [...] Positive introspection results MUST NOT be cached for more than 60 seconds, and never past `exp` when present.",
    specAnchor: "#resource-server-interface",
    applicability: "the deployment separates AS and RS",
    observable: "adapter-observed",
    caseIds: ["RS-3/D1a-positive-cache-expires-by-sixty-seconds", "RS-3/D1a-positive-cache-never-outlives-token-exp"],
  },
  {
    clauseId: "8.1-2",
    requirementIds: ["RS-5"],
    level: "must",
    role: ["resource-server"],
    text: "For owner-token current-capability reads, the effective filter is the permitted owner request filter alone: an owner token carries no grant, so there is no grant filter to intersect. Request filters can only narrow the current owner read and cannot widen it. [...] In v0.1, client-token reads do not have request-time predicate filters (see List records below); the resource server enforces the frozen grant constraints and rejects a client request-time predicate filter rather than evaluating it.",
    specAnchor: "#grant-enforcement",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same filter rules for owner filters naming records outside scope.",
      },
    },
    caseIds: [
      "RS-9/client-token-exact-filter-rejected",
      "RS-9/client-token-filter-rejected-whether-or-not-declared",
      "RS-10/owner-filter-unknown-field-rejected",
      "RS-5/owner-filter-narrows-and-never-widens",
    ],
    gapNote:
      "The client cases observe the filter refusals listed at 8.12-2 and 8.12-10. An owner exact filter narrows the same owner's read and a non-matching filter returns nothing. A filter naming a record outside the owner's scope remains unobserved.",
  },
  {
    clauseId: "8.1-3",
    requirementIds: ["RS-2", "RS-15"],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST NOT re-validate authorization against the current SourceDeclaration. All enforcement constraints are in the resolved grant. Current serving metadata MAY route a granted instance, describe current schemas or query capabilities, or reject a request that cannot currently be served. It MUST NOT widen or reinterpret a stream, instance, field, time field, time type, bound, or resource key.",
    specAnchor: "#grant-enforcement",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-15/client-metadata-projection-closed", "RS-2/field-projection-not-exceeded"],
  },
  {
    clauseId: "8.1-4",
    requirementIds: ["RS-4"],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST determine the token's properties (including `pdpp_token_kind`) solely from the introspection response, never from token syntax.",
    specAnchor: "#grant-enforcement",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-4/token-kind-not-inferred-from-syntax"],
  },
  {
    clauseId: "8.1-5",
    requirementIds: ["RS-2"],
    level: "must",
    role: ["resource-server"],
    text: "Verifies that the requested stream appears in the grant's `streams` list. Selects records only from the explicitly granted `instance_ids` and enforces the grant's `time_constraint`, `fields`, and `resources` constraints.",
    specAnchor: "#grant-enforcement",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "The cases cover stream, field and time predicates but leave independent instance and resource restrictions unchecked.",
      },
    },
    caseIds: [
      "RS-2/lookup-under-independent-stream-grants",
      "RS-2/granted-stream-readable",
      "RS-2/ungranted-stream-refused",
      "RS-2/time-constraint-enforced",
      "RS-22/ordinary-date-time-window-selects-exact-record-list-membership",
      "RS-2/field-projection-not-exceeded",
    ],
    gapNote:
      "Checks separate stream grants and field projection, and checks exact instant membership in ordinary client lists. Other time-bounded read paths and further instance and resource restrictions need separate evidence.",
  },
  {
    clauseId: "8.2-1",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "A PDPP data grant MUST NOT authorize those actions.",
    specAnchor: "#existing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/independent-read-and-action-rights", "RS-27/action-only-receipt"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-2",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "For an operation using PDPP-governed data access, the RS MUST enforce the resolved grant independently of provider action permission.",
    specAnchor: "#existing-permissions",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/independent-read-and-action-rights"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-3",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "Existing broad read scopes MUST NOT widen that grant.",
    specAnchor: "#existing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/independent-read-and-action-rights"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-4",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "When an operation needs both permissions, the server MUST verify both before execution.",
    specAnchor: "#existing-permissions",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/independent-read-and-action-rights"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-5",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "Denial of action permission MUST NOT cancel independently approved reads unless the authorization transaction explicitly requires both.",
    specAnchor: "#existing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/independent-read-and-action-rights"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-6",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "An action response containing existing PDPP-governed records or facts derived from them MUST satisfy the applicable data grant.",
    specAnchor: "#existing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/independent-read-and-action-rights"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-7",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "Status MUST describe only the outcome of the authorized action.",
    specAnchor: "#existing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/action-only-receipt"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-8",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "The receipt MUST NOT reveal pre-existing field values, unrelated record existence, or private associations, or confer permission to retrieve source data.",
    specAnchor: "#existing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/action-only-receipt"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-9",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "If the action response would disclose unauthorized data, the server MUST redact that data or refuse the operation.",
    specAnchor: "#existing-permissions",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/disclosure-failure-order"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-10",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "The server MUST resolve a predictable disclosure failure before performing the side effect.",
    specAnchor: "#existing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/disclosure-failure-order"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.2-11",
    requirementIds: ["RS-27"],
    level: "must",
    role: ["resource-server"],
    text: "An unexpected post-action failure MUST NOT cause broader disclosure; the provider's action protocol governs retry and recovery.",
    specAnchor: "#existing-permissions",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same action-binding check on other provider actions and result formats.",
      },
    },
    caseIds: ["RS-27/disclosure-failure-order"],
    gapNote:
      "Exercises the disposable stamp binding. Other deployed provider actions and their result formats need separate evidence.",
  },
  {
    clauseId: "8.3-1",
    requirementIds: ["RS-3", "AS-18"],
    level: "must",
    role: ["resource-server"],
    text: "For separated AS/RS deployments, the RS MUST authenticate to the AS introspection endpoint as required by RFC 7662.",
    specAnchor: "#token-introspection",
    applicability: "the deployment separates AS and RS",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same introspection authentication on other operations." },
    },
    caseIds: ["RS-3/ordinary-uncached-read-uses-only-authenticated-introspection"],
    gapNote:
      "Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.",
  },
  {
    clauseId: "8.3-2",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "It MAY be an internal identifier that differs from the grant's pairwise `subject.id`, and the RS MUST NOT disclose it to a client (see [Pairwise identifiers](#pairwise-identifiers)).",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same no-disclosure duty; other disclosure surfaces are more instances of it.",
      },
    },
    caseIds: ["7.4-6/separated-client-records-omit-internal-subject"],
    gapNote:
      "Checks a list response with a distinct synthetic internal subject. Other disclosure surfaces are unobserved.",
  },
  {
    clauseId: "8.3-3",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Every entry for one `(source_id, instance_id)` MUST name the same `rs_instance`; the RS MUST reject conflicting entries as `grant_invalid` before serving data.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The AS case checks approved mapping consistency for one issued Core grant. Further issued grants exercise the same consistency rule.",
      },
      "resource-server": {
        scope: "sample",
        reason: "Same conflicting-binding duty; other operations and token contexts are more instances.",
      },
    },
    caseIds: [
      "AS-9/separated-core-client-context-carries-approved-bindings",
      "RS-24/separated-instance-binding-faults-fail-closed",
    ],
    gapNote:
      "Checks ordinary Core instance mappings and a malformed response in one separated list read. Other operations and token contexts are unobserved.",
  },
  {
    clauseId: "8.3-4",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "For a given issuer, subject, and receiving client, the AS MUST assign instance handles that identify only one instance across all sources.",
    specAnchor: "#token-introspection",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Handles identifying one instance across sources are judged for two sources; other issuance paths are more instances.",
      },
    },
    caseIds: ["AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope"],
    gapNote:
      "Compares two sources in one issuer, subject and client scope. Repeat across every deployed issuance path.",
  },
  {
    clauseId: "8.3-5",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST apply the same cross-source uniqueness requirement to an owner's handles.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Cross-source uniqueness of owner handles is judged on one known scope; other scopes are more instances.",
      },
    },
    caseIds: ["AS-9/separated-owner-context-is-grantless-and-unique"],
    gapNote: "Checks a known owner scope spanning two sources on the ordinary owner path.",
  },
  {
    clauseId: "8.3-6",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "A `pdpp_instance_bindings` response MUST NOT contain the same `instance_id` under different `source_id` values.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "No instance_id under two source_id values is judged on two sources; more sources and paths are more instances.",
      },
    },
    caseIds: [
      "AS-29/separated-grants-preserve-pairwise-and-cross-source-instance-scope",
      "AS-9/separated-owner-context-is-grantless-and-unique",
    ],
    gapNote:
      "Checks ordinary Core client and owner captures across two sources. Additional sources, token paths, and source-join variants require separate captures.",
  },
  {
    clauseId: "8.3-7",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST reject such a response with 403 `grant_invalid` before serving data.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same grant_invalid rejection; owner and other operations are more instances.",
      },
    },
    caseIds: ["RS-24/separated-instance-binding-faults-fail-closed"],
    gapNote:
      "Checks local fault captures for normal client list reads on one synthetic instance. Owner missing-binding and additional query operations remain unverified.",
  },
  {
    clauseId: "8.3-8",
    requirementIds: ["AS-18", "RS-3"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "The introspection response MUST contain the complete context needed to enforce the request. The separated RS MUST enforce only from that response and MUST NOT make a second AS lookup while handling the request.",
    specAnchor: "#token-introspection",
    applicability: "the deployment separates AS and RS",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "The AS returning complete introspection context is judged on an ordinary issued Core grant. Other issued grant shapes are further examples.",
      },
      "resource-server": {
        scope: "sample",
        reason: "Same no-second-lookup duty; other operations and identities are more instances.",
      },
    },
    caseIds: [
      "RS-3/separated-unknown-detail-type-does-not-authorize-read",
      "AS-9/separated-core-client-context-carries-approved-bindings",
      "RS-30/separated-sparse-read-follows-frozen-introspected-floor",
      "RS-3/ordinary-uncached-read-uses-only-authenticated-introspection",
    ],
    gapNote:
      "Checks the complete call trace for one normal uncached separated record read. Other operations, cache reuse and grant or RS identities still need deployment evidence.",
  },
  {
    clauseId: "8.3-9",
    requirementIds: ["AS-3", "AS-32"],
    level: "must",
    role: ["authorization-server"],
    text: "For a Core client token, the AS MUST include each stream's `required_fields` in the grant within `authorization_details`.",
    specAnchor: "#token-introspection",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "required_fields in the Core grant is judged; other bindings and fixture variants are more instances.",
      },
    },
    caseIds: [
      "AS-3/resolved-grant-matches-observable-schema-fields",
      "AS-9/separated-core-client-context-carries-approved-bindings",
      "AS-51/separated-context-keeps-floor-after-declaration-change",
    ],
    gapNote:
      "Checks initial separated Core issuance and the same grant after an independent declaration change. Other bindings, optional or empty scope fixture variants, and co-located enforcement remain separate.",
  },
  {
    clauseId: "8.3-10",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The separated RS MUST obtain this set only from that grant in the authenticated introspection response.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason:
          "Same sourcing rule for the required-fields set; other surfaces and fallback inputs are more instances.",
      },
    },
    caseIds: ["RS-30/separated-sparse-read-follows-frozen-introspected-floor"],
    gapNote:
      "Checks an independently changed current schema on a sparse separated list read. Other fallback inputs, current declaration changes and read surfaces need separate evidence.",
  },
  {
    clauseId: "8.3-11",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "A co-located RS MUST obtain the same set through its local equivalent.",
    specAnchor: "#token-introspection",
    applicability: "the RS is co-located with the AS",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Whether the co-located RS read the current declaration for the required set is internal; the implementer must state where the set comes from.",
      },
    },
    caseIds: ["8.3-11/co-located-sparse-read-follows-the-local-required-field-set"],
    gapNote:
      "Co-located deployments only: compares sparse reads with the required_fields set read from the local grant context. Without a control that changes the current declaration, the case cannot prove the RS did not consult it; the separated counterpart is 8.3-10.",
  },
  {
    clauseId: "8.3-12",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Before serving data under a grant, the RS MUST verify that every StreamGrant contains a `required_fields` array of unique strings.",
    specAnchor: "#token-introspection",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same required_fields check; other read surfaces are more instances.",
      },
    },
    caseIds: ["RS-30/separated-malformed-required-fields-fail-closed"],
    gapNote:
      "Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately.",
  },
  {
    clauseId: "8.3-13",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST verify that every entry also appears in that StreamGrant's `fields`.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same fields-subset check; more faults are more instances." },
    },
    caseIds: ["RS-30/separated-malformed-required-fields-fail-closed"],
    gapNote:
      "Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately.",
  },
  {
    clauseId: "8.3-14",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST reject a grant that fails either check with HTTP 403 `grant_invalid`.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same grant_invalid rejection for failed field checks." },
    },
    caseIds: ["RS-30/separated-malformed-required-fields-fail-closed"],
    gapNote:
      "Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately.",
  },
  {
    clauseId: "8.3-15",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST NOT interpret an absent `required_fields` member as an empty set.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same rule for an absent member; other faults are more instances.",
      },
    },
    caseIds: ["RS-30/separated-malformed-required-fields-fail-closed"],
    gapNote:
      "Checks five isolated field-floor faults on a separated list request. Check co-located state and other read surfaces separately.",
  },
  {
    clauseId: "8.3-16",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST NOT derive the set from a current declaration, a retained declaration outside the resolved context, stored record contents, primary keys, or another grant.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same no-derivation rule; other fallback sources are more fixtures of it.",
      },
    },
    caseIds: ["RS-30/separated-sparse-read-follows-frozen-introspected-floor"],
    gapNote:
      "Checks an independently changed current schema on a sparse separated list read. Other fallback inputs, current declaration changes and read surfaces need separate evidence.",
  },
  {
    clauseId: "8.3-17",
    requirementIds: ["RS-24"],
    level: "must",
    role: ["resource-server"],
    text: "A separated RS MUST resolve each handle only through this member and MUST fail closed when a binding is missing.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same fail-closed binding rule; owner and other operations are more instances.",
      },
    },
    caseIds: ["RS-24/separated-instance-binding-faults-fail-closed"],
    gapNote:
      "Checks local fault captures for normal client list reads on one synthetic instance. Owner missing-binding and additional query operations remain unverified.",
  },
  {
    clauseId: "8.3-18",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST NOT return `pdpp_instance_bindings` to a client.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "No pdpp_instance_bindings in the initial token response is judged; other result channels are more instances.",
      },
    },
    caseIds: ["AS-9/separated-core-client-context-carries-approved-bindings"],
    gapNote: "Checks the initial normal Core token response. Repeat for every other client-facing result channel.",
  },
  {
    clauseId: "8.3-19",
    requirementIds: ["RS-4"],
    level: "must",
    role: ["resource-server"],
    text: "A resource server that receives a `pdpp_token_kind` value it does not recognize MUST treat the token as unauthorized for all operations defined in this specification.",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same unauthorized-token rule; other operations are more instances.",
      },
    },
    caseIds: ["RS-4/unrecognized-token-kind-is-unauthorized", "RS-4/separated-kind-fault-does-not-authorize-read"],
    gapNote:
      "Checks a normal list read with one unsupported token kind in a local fault capture. Additional operations are unobserved.",
  },
  {
    clauseId: "8.3-20",
    requirementIds: [],
    level: "must",
    role: ["profile-publisher"],
    text: "Any other profile-defined kind MUST be an absolute URI that the profile's publisher controls, so that kinds from different profiles do not collide.",
    specAnchor: "#token-introspection",
    applicability: "a profile outside the PDPP-published namespace defines a token kind",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
  {
    clauseId: "8.3-21",
    requirementIds: ["RS-3"],
    level: "must",
    role: ["resource-server"],
    text: "Self-contained JWTs (e.g., signed JWTs) are allowed as an optimization but MUST NOT be the sole revocation mechanism; the RS MUST still be able to check active status through introspection or local equivalent.",
    specAnchor: "#token-introspection",
    applicability: "the RS issues or accepts self-contained tokens",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same active-status check; other token types and paths are more instances.",
      },
    },
    caseIds: ["RS-3/signed-token-refused-after-revocation-before-expiry"],
    gapNote:
      "Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. Only the RS reads and status resolution are judged here.",
  },
  {
    clauseId: "8.3-22",
    requirementIds: ["AS-9"],
    level: "must",
    role: ["authorization-server"],
    text: "The introspection response combines standard RFC 7662 fields with PDPP-defined extensions",
    specAnchor: "#token-introspection",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Call the introspection endpoint with a valid token and check the RFC 7662 standard members alongside the PDPP extensions.",
      },
    },
    caseIds: [
      "AS-9/introspection-carries-pdpp-extensions",
      "AS-9/separated-core-client-context-carries-approved-bindings",
      "AS-9/separated-owner-context-is-grantless-and-unique",
    ],
    gapNote:
      "Checks the required Core client and owner context for ordinary separated responses. Other token configurations and the full RFC 7662 field contract require separate evidence.",
  },
  {
    clauseId: "8.4-1",
    requirementIds: ["CL-12", "AS-33"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS MUST advertise `https://pdpp.dev/data-access` in `authorization_details_types_supported` in its OAuth authorization-server metadata.",
    specAnchor: "#authentication",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason: "Advertising the Core detail type is judged for one issuer; other issuers are more instances.",
      },
    },
    caseIds: ["AS-33/advertised-issuer-metadata-identifies-core-detail-types"],
    gapNote:
      "Checks one explicitly linked Core issuer at its canonical public metadata path. Other configured issuers and advertised detail combinations remain separate.",
  },
  {
    clauseId: "8.4-2",
    requirementIds: ["CL-12"],
    level: "must",
    role: ["client"],
    text: "A client MUST establish support for this type before requesting it.",
    specAnchor: "#authentication",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Out-of-band and cached support are other ways of the same establish-first duty.",
      },
    },
    caseIds: ["CL-12/requests-detail-type-only-after-metadata-establishes-support"],
    gapNote:
      "Observes the authorization request after fetched AS metadata that lists a different type or omits the member, against a metadata-lists-the-type control. Support established out of band, cached metadata, other discovery documents and the PAR-only path remain unobserved.",
  },
  {
    clauseId: "8.4-3",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "Unknown detail types MUST be rejected.",
    specAnchor: "#authentication",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Refusal of an unknown detail beside a valid Core detail is judged; an unknown detail submitted alone is another instance.",
      },
    },
    caseIds: ["AS-1/unsupported-detail-type"],
    gapNote:
      "The AS refuses an unknown detail beside a valid Core detail. Other supported authorization entry points and an unknown detail submitted alone require equivalent evidence.",
  },
  {
    clauseId: "8.4-4",
    requirementIds: ["RS-12"],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST derive the `subject_id` from the introspection response and MUST reject any request attempting to access data outside that subject's scope.",
    specAnchor: "#authentication",
    applicability: "the target issues owner tokens",
    observable: "black-box-http",
    caseIds: ["RS-12/foreign-subject-cannot-read"],
  },
  {
    clauseId: "8.4-5",
    requirementIds: ["RS-13"],
    level: "should",
    role: ["resource-server"],
    text: "An owner holding a valid owner token MAY query their own data using the standard client query endpoints without a client grant. This is the v0.1 self-export mechanism and does not require a separate grant. Conformant Core RS implementations SHOULD support this capability (see Section 9 conformance item 13).",
    specAnchor: "#authentication",
    applicability: "the target declares `pdpp_self_export_supported`",
    observable: "black-box-http",
    caseIds: ["RS-13/self-export-supported"],
  },
  {
    clauseId: "8.5-1",
    requirementIds: ["RS-16"],
    level: "must",
    role: ["resource-server"],
    text: "A resource server MUST publish OAuth 2.0 Protected Resource Metadata as defined in RFC 9728.",
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same metadata publication rule; other resources are more instances.",
      },
    },
    caseIds: [
      "RS-16/protected-resource-metadata-published",
      "RS-16/resource-discovery-matches-independent-identifier-and-issuer",
    ],
    gapNote:
      "Checks the exact identifier-specific discovery path and independently configured enumerable issuers for a loopback resource. Repeat for additional resources and every issuer topology.",
  },
  {
    clauseId: "8.5-2",
    requirementIds: ["RS-16"],
    level: "must",
    role: ["resource-server"],
    text: 'On a 401, the resource server MUST include a `WWW-Authenticate: Bearer` challenge, as RFC 6750 Section 3 requires. It MUST set `error="invalid_token"` when a token was presented and rejected. And it MUST include the `resource_metadata` parameter RFC 9728 Section 5.1 defines, carrying the URL of this document.',
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "The challenge case checks the metadata parameter's presence but leaves its required URL binding unchecked.",
      },
    },
    caseIds: [
      "RS-16/401-carries-resource-metadata-challenge",
      "RS-16/unauthenticated-request-refused",
      "RS-19/expired-grant-refused",
      "RS-19/revoked-grant-refused",
    ],
    gapNote:
      "Checks the invalid_token challenge on a rejected, expired and revoked token and the existence of resource_metadata on the generic rejected-token response. Metadata URL correctness on every 401 is unobserved.",
  },
  {
    clauseId: "8.5-3",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The first four are REQUIRED.",
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-16/protected-resource-metadata-published"],
  },
  {
    clauseId: "8.5-4",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "`pdpp_freshness_granularity_seconds` is REQUIRED when the resource server attaches `freshness` to a client-token response.",
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same granularity declaration; other responses are more instances.",
      },
    },
    caseIds: ["RS-25/client-freshness-granularity-is-advertised", "RS-25/freshness-capability-is-discoverable"],
    gapNote:
      "Checks for a granularity declaration when sampled client responses or ordinary collection captures attach freshness.",
  },
  {
    clauseId: "8.5-5",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: 'For a resource server claiming this specification\'s v0.1 conformance, the value MUST be `"0.1"` and that contract MUST be supported.',
    specAnchor: "#protected-resource-metadata",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: ["8.5-5/advertised-default-resolves-at-query-base"],
  },
  {
    clauseId: "8.5-6",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "A client MUST obtain protected resource metadata without depending on `PDPP-Version` negotiation.",
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "The 401-challenge discovery path is another instance of the same no-version-negotiation duty.",
      },
    },
    caseIds: ["8.5-6/metadata-is-obtained-without-version-negotiation"],
    gapNote:
      "Observes discovery when the metadata response carries no PDPP-Version header or an unrelated one, against a matching-header control. Discovery through a 401 challenge's resource_metadata parameter and whether the application sends PDPP-Version on the metadata request remain unobserved.",
  },
  {
    clauseId: "8.5-7",
    requirementIds: ["CL-32"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT infer an HTTP contract from a version-looking component of `pdpp_core_query_base`.",
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-32/version-looking-query-base-does-not-select-the-http-contract"],
  },
  {
    clauseId: "8.5-8",
    requirementIds: ["RS-16"],
    level: "should",
    role: ["resource-server"],
    text: "a resource server SHOULD publish it because a consent surface has no other name to display for the resource.",
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Single presence check of resource_name; other resources are more instances.",
      },
    },
    caseIds: ["RS-16/resource-discovery-matches-independent-identifier-and-issuer"],
    gapNote: "Observes whether the resource publishes a human-readable resource_name in its public metadata.",
  },
  {
    clauseId: "8.5-9",
    requirementIds: ["RS-16"],
    level: "must",
    role: ["resource-server"],
    text: "A PDPP resource server MUST publish `authorization_servers` when that set is enumerable, so a client can reach the issuer without prior configuration. When the set is not enumerable, the resource server MUST omit the member rather than publish a partial list.",
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "A metadata fetch from a resource whose issuers are not enumerable, to check the member is omitted; the cases judge only the enumerable branch.",
      },
    },
    caseIds: [
      "RS-16/metadata-issuer-list-matches-deployment-topology",
      "RS-16/resource-discovery-matches-independent-identifier-and-issuer",
    ],
    gapNote:
      "Checks the exact identifier-specific discovery path and independently configured enumerable issuers for a loopback resource. Repeat for additional resources and every issuer topology.",
  },
  {
    clauseId: "8.5-10",
    requirementIds: ["CL-28"],
    level: "must",
    role: ["client"],
    text: "The grant object contains no issuer identifier, so the client MUST retain the issuer with each grant and MUST NOT infer it from `grant_id`, `source.id`, or an untrusted credential.",
    specAnchor: "#protected-resource-metadata",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other lifecycle writes, revocation and hint sources repeat the same issuer-retention duty.",
      },
    },
    caseIds: [
      "CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant",
      "CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant",
      "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant",
    ],
    gapNote:
      "Observes refresh, public-client lifecycle queries, and erasure reports authenticated by a current refresh token at two fixture issuers with matching grant and source IDs and one access token naming the other issuer. Refresh and queries repeat after restart when supported. The report case restarts before reporting when supported. Other lifecycle writes, other report credentials, revocation, other issuer-bound actions and issuer hints in resource metadata remain unobserved.",
  },
  {
    clauseId: "8.6-1",
    requirementIds: ["CL-15"],
    level: "must",
    role: ["client"],
    text: "A client MUST ignore any member that it does not recognize in a Core-defined JSON object that a Section 8 endpoint returns.",
    specAnchor: "#response-forward-compatibility",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other Core object types repeat the same ignore-unknown duty." },
    },
    caseIds: ["CL-15/ignores-list-and-record-response-extensions"],
    gapNote:
      "Exercises unknown list and record envelope members during synchronization. Stream metadata, tombstones, evidence, freshness, meta, and errors require separate client actions.",
  },
  {
    clauseId: "8.6-2",
    requirementIds: ["CL-15"],
    level: "must",
    role: ["resource-server"],
    text: "An added member MUST NOT change the meaning of a member that this specification defines, so a client that ignores it still reads the response correctly.",
    specAnchor: "#response-forward-compatibility",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same meaning-preservation rule; other optional members are more instances.",
      },
    },
    caseIds: ["RS-11/optional-response-member-preserves-known-core-list-meaning"],
    gapNote:
      "Compares the known Core list with and without a harmless optional member against the independently approved projection. Other members and closed shapes remain unobserved.",
  },
  {
    clauseId: "8.8-1",
    requirementIds: ["RS-1"],
    level: "must",
    role: ["resource-server"],
    text: "Returns streams with record counts, scoped by token kind",
    specAnchor: "#list-streams",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason: "The linked listing-envelope case does not compare record counts across owner and client scopes.",
      },
    },
    caseIds: ["RS-1/list-streams-envelope"],
    gapNote:
      "The linked case checks the list representation. The role assessment judges scoped stream membership and record counts under 8.L2071a.",
  },
  {
    clauseId: "8.9-1",
    requirementIds: ["RS-15"],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT expose the current `cursor_field`. Current query, view, relationship, filter, expansion, and aggregation capabilities MUST NOT appear unless a future frozen grant vocabulary includes them. Current metadata MAY report availability or `freshness` (see [Freshness metadata](#freshness)), or reject an unavailable operation, but MUST NOT make the grant appear broader or semantically different than issued. A source declaration change after grant issuance MUST NOT become visible through this endpoint.",
    specAnchor: "#stream-metadata",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason: "A client metadata read before and after a source declaration change made after issuance.",
      },
    },
    caseIds: ["RS-15/client-metadata-projection-closed"],
    gapNote:
      "Checks the observed field allowlist and absence of current cursor, key and capability metadata. Declaration changes after issuance and allowed frozen metadata are unobserved.",
  },
  {
    clauseId: "8.10-1",
    requirementIds: ["RS-25"],
    level: "may",
    role: ["resource-server"],
    text: "A resource server MAY attach a `freshness` array to stream listings, stream metadata, and record-list responses.",
    specAnchor: "#freshness",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.10-2",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "The full authorized scope of the query is the stream and the instance. For a client token, the grant's `resources`, `time_constraint`, and field projection restrict it further. Request parameters such as `fields` do not narrow it. An operation qualifies when it could write, change, or confirm a record visible under this scope. A check that covers the authorized data qualifies even when it finds no change. An operation confined to data outside this scope MUST NOT change the value. The value is not clipped to the record time window: a collection in September can add records dated in March.",
    specAnchor: "#freshness",
    applicability: "the RS attaches freshness",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "A client collection with no change and a sparse-field request, to check no-change confirmations and that field requests do not narrow scope.",
      },
    },
    caseIds: ["RS-25/freshness-stays-in-grant-scope-and-follows-committed-progress"],
    gapNote:
      "Checks an out-of-scope collection and a committed in-scope control on an ordinary client list. No-change confirmations, individual scope axes, request field narrowing, collection time outside the record window and owner and discovery surfaces remain unobserved.",
  },
  {
    clauseId: "8.10-3",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "A client-token response MUST NOT carry `last_failure_at` or any other failure time.",
    specAnchor: "#freshness",
    applicability: "a client-token response attaches freshness",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason: "An induced failed collection, then client responses checked for any failure time.",
      },
    },
    caseIds: ["RS-25/client-freshness-omits-failure-time", "RS-25/freshness-collection-captures-omit-failure-time"],
    gapNote:
      "Checks last_failure_at on the sampled client surfaces and in ordinary record-list captures around collections. Other failure-time signals and behavior after a controlled failed collection are unobserved.",
  },
  {
    clauseId: "8.10-4",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "In a client-token response, the resource server MUST truncate each `last_success_at` value to the granularity that it declares as `pdpp_freshness_granularity_seconds` in its [protected resource metadata](#protected-resource-metadata).",
    specAnchor: "#freshness",
    applicability: "a client-token response attaches freshness",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same truncation rule; other response surfaces are more instances.",
      },
    },
    caseIds: [
      "RS-25/client-freshness-aligns-with-declared-granularity",
      "RS-25/freshness-truncates-known-collection-completion",
    ],
    gapNote:
      "Checks interval alignment on the sampled client responses and exact truncation of one independently timed collection on a record list. Exact truncation on the other response surfaces remains unobserved.",
  },
  {
    clauseId: "8.10-5",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "The granularity MUST be at least 3600 seconds.",
    specAnchor: "#freshness",
    applicability: "a client-token response attaches freshness",
    observable: "black-box-http",
    caseIds: ["RS-25/client-freshness-granularity-is-at-least-an-hour"],
  },
  {
    clauseId: "8.10-6",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "The resource server MUST NOT report a truncated value before its interval ends.",
    specAnchor: "#freshness",
    applicability: "a client-token response attaches freshness",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same not-before-interval-end rule; more timing points are more instances.",
      },
    },
    caseIds: ["RS-25/client-freshness-uses-closed-intervals"],
    gapNote:
      "Checks returned timestamps against observation time. Repeat around a controlled collection and interval rollover to verify transition timing.",
  },
  {
    clauseId: "8.10-7",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "The array has one entry for each instance that the query context authorizes for the stream. For a client token, these are the instance handles that the grant lists for the stream. For an owner token, they are the instances of the stream in the owner scope. The array lists every such instance, whatever the page contains, including an instance that the server has never collected. It lists each instance once. The containing stream identifies the stream, so an entry has no `stream` member.",
    specAnchor: "#freshness",
    applicability: "the RS attaches freshness",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "An owner-token read whose freshness array is compared with the owner's instances of the stream, a branch the cases do not judge.",
      },
    },
    caseIds: [
      "RS-25/client-freshness-matches-frozen-instance-membership",
      "RS-25/freshness-collection-membership-matches-frozen-grant",
      "RS-25/freshness-page-membership-matches-frozen-grant",
    ],
    gapNote:
      "Checks the exact frozen grant instance set and absence of stream on sampled client surfaces and comparable collection captures that attach freshness. Bound captures check membership on a populated and an empty record page with a never-collected instance in the grant. Wholly empty streams and owner-token responses remain unobserved.",
  },
  {
    clauseId: "8.10-8",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "When the resource server cannot establish safely which operations are relevant to the scope, the value is null.",
    specAnchor: "#freshness",
    applicability: "the RS attaches freshness and cannot establish operation relevance safely",
    observable: "adapter-observed",
    caseIds: [],
    gapNote:
      "The captured client lists check null for a known never-collected instance. No case establishes uncertain operation relevance independently.",
  },
  {
    clauseId: "8.10-9",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "When it serves the first page of a `changes_since` session, including one that starts from `beginning`, the resource server takes a snapshot of the `freshness` array. It carries that exact snapshot through the session's page cursors and repeats it unchanged on every later page of the session.",
    specAnchor: "#freshness",
    applicability: "the RS attaches freshness to a paginated changes_since response",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same snapshot-persistence rule; other session starts and pages are more instances.",
      },
    },
    caseIds: ["RS-25/freshness-snapshot-survives-collection-between-sync-pages"],
    gapNote:
      "Checks array equality on one continuation of a beginning session, with a fresh session showing changed freshness as a control. Owner-specific behavior, sessions opened from an issued checkpoint and walks through all later pages remain unobserved.",
  },
  {
    clauseId: "8.10-10",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "An owner-token response MAY carry `last_failure_at` in each entry.",
    specAnchor: "#freshness",
    applicability: "an owner-token response attaches freshness",
    observable: "black-box-http",
    caseIds: [],
    gapNote: "No case observes the optional failure timestamp under owner scope.",
  },
  {
    clauseId: "8.10-11",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "An operation is successful when it completed and its writes were committed. A completed check that found no change is successful. Partial progress within a failed or unfinished operation is not a success.",
    specAnchor: "#freshness",
    applicability: "the RS attaches freshness",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "An induced failed collection after partial writes, checked for no freshness advance; a completed no-change check is also distinct.",
      },
    },
    caseIds: ["RS-25/freshness-advances-after-committed-collection"],
    gapNote:
      "Checks a completed in-scope client collection with committed writes. Completed no-change checks and partial progress in unfinished or failed operations remain unobserved.",
  },
  {
    clauseId: "8.10-12",
    requirementIds: ["RS-25"],
    level: "must",
    role: ["resource-server"],
    text: "Core defines no staleness verdict on the wire.",
    specAnchor: "#freshness",
    applicability: "the RS attaches freshness",
    observable: "black-box-http",
    caseIds: [],
    gapNote:
      "Partial. RS-25/record-list-freshness-entries-carry-no-staleness-verdict checks the freshness entries of a client record list for members Core does not define. It does not check stream listings, stream metadata or other top-level response members for a verdict.",
  },
  {
    clauseId: "8.11-1",
    requirementIds: ["CL-11"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT infer from these that a record does not exist at the source, or that collection is complete.",
    specAnchor: "#absence-of-records",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Tombstones, nonempty pages and freshness displays repeat the same no-absence duty.",
      },
    },
    caseIds: ["CL-11/empty-results-and-record-misses-stay-query-local"],
    gapNote:
      "Observes populated and empty terminal lists and a single-record 404. A tombstone from an incremental sync, evidence about freshness-dependent decisions and claims outside the caller output remain unobserved.",
  },
  {
    clauseId: "8.12-1",
    requirementIds: ["CL-3"],
    level: "must",
    role: ["client"],
    text: "Clients MUST NOT parse or construct cursor tokens.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other cursor values and list paths repeat the same opaque-cursor duty." },
    },
    caseIds: ["CL-3/forwards-cursors-as-opaque-values"],
    gapNote: "One issued page cursor is forwarded unchanged. The wire does not expose internal parsing.",
  },
  {
    clauseId: "8.12-2",
    requirementIds: ["RS-9"],
    level: "must",
    role: ["resource-server"],
    text: "Owner-token current-capability filters only. Client-token requests MUST reject exact and range forms in v0.1.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same client filter rejection; other fields and operators are more instances.",
      },
    },
    caseIds: ["RS-9/client-token-exact-filter-rejected", "RS-9/client-token-filter-rejected-whether-or-not-declared"],
    gapNote:
      "Exercises an exact filter on a schema field, an exact filter on an absent field, an unknown operator and one range operator declared for a seeded stream. Other fields, operators and combinations remain unobserved.",
  },
  {
    clauseId: "8.12-3",
    requirementIds: ["RS-9"],
    level: "must",
    role: ["resource-server"],
    text: "Client-token records requests MUST reject `view`; clients use explicit `fields` or the field projection already frozen into the grant. Mutually exclusive with `fields`.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same view-exclusion rule; other selector pairs are more instances.",
      },
    },
    caseIds: ["RS-9/client-token-view-rejected", "RS-9/owner-view-and-fields-are-mutually-exclusive"],
    gapNote:
      "Exercises a client list with view and an owner list pairing one declared view with one schema field. For the owner pair, the case checks HTTP 400, the error type and invalid_request code after each selector alone serves records. Other selector pairs remain unobserved.",
  },
  {
    clauseId: "8.12-4",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Every client-token field MUST be in the grant, or the whole read fails with 403 `field_not_granted`; see [Effective projection](#record-evidence). [...] Mutually exclusive with `view`.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same field_not_granted rule; other fieldsets are more instances.",
      },
    },
    caseIds: ["RS-31/mixed-fieldset-refuses-the-whole-read", "RS-9/owner-view-and-fields-are-mutually-exclusive"],
    gapNote:
      "Observes a client list with a mixed granted and denied fieldset and an owner list pairing one declared view with one schema field. Other fieldsets and selector pairs remain unobserved.",
  },
  {
    clauseId: "8.12-5",
    requirementIds: ["RS-9"],
    level: "must",
    role: ["resource-server"],
    text: "`expand[]` | string | [...] Client-token requests MUST reject this parameter in v0.1.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-9/client-token-expand-rejected"],
  },
  {
    clauseId: "8.12-6",
    requirementIds: ["RS-9", "RS-10"],
    level: "must",
    role: ["resource-server"],
    text: "`expand_limit[{relation}]` | integer | [...] Client-token requests MUST reject this parameter in v0.1.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-9/client-token-expand-limit-rejected"],
  },
  {
    clauseId: "8.12-7",
    requirementIds: ["RS-14"],
    level: "must",
    role: ["resource-server", "source-declaration"],
    text: "Advanced stream-specific query power MUST be declared in stream metadata under `query`.",
    specAnchor: "#list-records",
    applicability: "the target supports advanced query capability",
    observable: "black-box-http",
    caseIds: ["RS-14/owner-metadata-full-current-document"],
  },
  {
    clauseId: "8.12-8",
    requirementIds: ["RS-10"],
    level: "must",
    role: ["resource-server"],
    text: "Unknown query parameters and unsupported query shapes MUST be rejected with HTTP 400 and MUST NOT be silently ignored.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "RS-10/unknown-parameter-rejected",
      "RS-10/unsupported-bracketed-shape-rejected",
      "RS-10/owner-filter-unknown-field-rejected",
      "RS-10/owner-expand-undeclared-relation-rejected",
      "RS-10/malformed-limit-rejected",
    ],
  },
  {
    clauseId: "8.12-9",
    requirementIds: ["RS-10"],
    level: "must",
    role: ["resource-server"],
    text: "Warnings are not errors and MUST NOT change the HTTP status.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same warnings-do-not-change-status rule; other warnings are more instances.",
      },
    },
    caseIds: ["RS-10/oversized-limit-clamped-with-warning"],
    gapNote: "Checks HTTP 200 with a limit_clamped warning. Other non-fatal warnings and their status are unobserved.",
  },
  {
    clauseId: "8.12-10",
    requirementIds: ["RS-9"],
    level: "must",
    role: ["resource-server"],
    text: "Client-token requests that contain any exact or range `filter[...]` parameter MUST be rejected with HTTP 400 `invalid_request` before the RS consults current SourceDeclaration or serving metadata. This rejection applies regardless of whether the field or operator would otherwise be declared.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Whether metadata is consulted before the 400 depends on internal lookup order; the implementer must state the request-path order.",
      },
    },
    caseIds: ["RS-9/client-token-exact-filter-rejected", "RS-9/client-token-filter-rejected-whether-or-not-declared"],
    gapNote:
      "Checks status and code for the variants listed at 8.12-2. Whether metadata was consulted before the refusal requires separate implementation evidence.",
  },
  {
    clauseId: "8.12-11",
    requirementIds: ["RS-9"],
    level: "must",
    role: ["resource-server"],
    text: "Client-token requests that contain `expand[]` or `expand_limit[...]` MUST be rejected with HTTP 400 `invalid_request` before the RS consults current SourceDeclaration or serving metadata.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Whether declaration or metadata is consulted before the expand refusal is internal; the implementer must state the lookup order.",
      },
    },
    caseIds: ["RS-9/client-token-expand-rejected", "RS-9/client-token-expand-limit-rejected"],
    gapNote:
      "The expand[] case checks HTTP 400. The expand_limit case also checks invalid_request. Neither observes whether current metadata was consulted before rejection.",
  },
  {
    clauseId: "8.12-12",
    requirementIds: ["RS-6", "RS-21", "CL-3", "CL-32"],
    level: "must",
    role: ["resource-server", "client"],
    text: "A client MUST follow a `next_cursor` with the same context that produced it. To change the context, the client MUST restart pagination without a cursor. Resource servers MUST reject a page cursor used with a different context as `invalid_cursor`.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "A client that changes its query and restarts pagination without a cursor; the server should see a cursor-free request.",
      },
      client: {
        scope: "distinct",
        reason: "A client query change mid-pagination, then a request that carries no cursor.",
      },
    },
    caseIds: [
      "RS-6/order-mismatched-cursor-rejected",
      "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
      "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
      "RS-21/owner-page-cursor-binds-exact-filter",
      "CL-32/pins-http-version-through-sync-pagination",
    ],
    gapNote:
      "Resource-server cases vary grant or owner subject, stream, fields, owner view, order, a supported owner exact filter, and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved. Client-role evidence checks the HTTP contract on continuation. The client hooks do not observe a deliberate query change followed by a cursor-free restart.",
  },
  {
    clauseId: "8.12-13",
    requirementIds: ["CL-5"],
    level: "must",
    role: ["client"],
    text: "If the token has expired (HTTP 410 Gone with error code `cursor_expired`), the client MUST start again from `beginning`.",
    specAnchor: "#list-records",
    applicability: "the client performs incremental sync",
    observable: "client-capture",
    caseIds: ["CL-5/full-resync-after-cursor-expired"],
  },
  {
    clauseId: "8.12-14",
    requirementIds: ["RS-7"],
    level: "must",
    role: ["resource-server"],
    text: "For a record visible at both horizons, eligibility MUST be computed on the grant-authorized projection, not on the unprojected record.",
    specAnchor: "#list-records",
    applicability: "the target supports `changes_since`",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same projection rule for eligibility; combined changes and other owner scopes are more instances.",
      },
    },
    caseIds: [
      "RS-7/sync-eligibility-computed-on-the-authorized-projection",
      "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
      "RS-7/owner-sync-eligibility-follows-session-fields-and-view",
    ],
    gapNote:
      "Client cases distinguish a change outside the frozen grant from a change inside it but outside the sparse response. The owner case observes scoped sessions using fields and a resolved view on a writable disposable record. Combined changes and other owner scopes are unobserved.",
  },
  {
    clauseId: "8.12-15",
    requirementIds: ["RS-21"],
    level: "must",
    role: ["resource-server"],
    text: "A `changes_since` token is bound to the grant (for an owner token, the subject and effective owner scope) and to the query context that produced it, excluding the input `changes_since` value itself. [...] The resource server MUST reject a token used under another grant, subject, scope, or query context as `invalid_cursor`.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same binding rule for changes_since tokens; more context changes are more instances.",
      },
    },
    caseIds: [
      "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
      "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
      "RS-21/owner-sync-checkpoint-binds-exact-filter",
    ],
    gapNote:
      "Varies client grant or owner subject, stream, fields, owner view selection, order, and a supported owner exact filter one at a time. Same-subject effective scope, changing or removing filters, range or combined filters, and a change of HTTP contract are unobserved. See 8.12-25 for changes to a named view's resolved field set.",
  },
  {
    clauseId: "8.12-16",
    requirementIds: ["RS-7", "RS-8"],
    level: "must",
    role: ["resource-server"],
    text: "If a `changes_since` response is paginated, all pages in that session MUST be anchored to the same session horizon selected on the first page. New writes arriving after page 1 MUST NOT appear in later pages of that same session; they surface in the next session via the terminal-page `next_changes_since`.",
    specAnchor: "#list-records",
    applicability: "the target supports `changes_since`",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same single-horizon rule; more kinds of write (new, unseen, append-only) are more instances.",
      },
    },
    caseIds: ["RS-7/paginated-sync-session-anchored-to-one-horizon"],
    gapNote:
      "Updates an already delivered mutable record under one client grant and checks its ID in the next session. Exact values, updates to unseen records, new records, append-only streams and owner reads are unobserved.",
  },
  {
    clauseId: "8.12-17",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Deletion is the exception: the resource server MUST NOT serve a record on a later page if the record was deleted after page 1.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same deletion exception; client sessions are more instances." },
    },
    caseIds: [
      "8.12-17/append_only-record-deleted-after-page-one-is-not-served-later",
      "8.12-17/mutable_state-record-deleted-after-page-one-is-not-served-later",
    ],
    gapNote:
      "Deletes a not-yet-served record after page one of an owner changes_since session on each stream semantics and checks later pages. A client-token session is observed by the resumed-session horizon case 8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions, which deletes a record after page one and checks the old session's later pages. Deletion followed by reinsertion during the session is judged under 8.L2255d. See 8.12-28 for the next session.",
  },
  {
    clauseId: "8.12-18",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "**Evidence:** A record in the response MAY carry `evidence` under [Record evidence](#record-evidence), for client and owner tokens alike.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.12-19",
    requirementIds: ["RS-8"],
    level: "must",
    role: ["resource-server"],
    text: "The terminal page of a `changes_since` request (i.e., `has_more: false`) MUST include `next_changes_since`.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-8/terminal-page-carries-next-changes-since", "RS-7/changes-since-accepted-on-multi-instance-grant"],
  },
  {
    clauseId: "8.12-20",
    requirementIds: ["RS-1", "RS-33"],
    level: "must",
    role: ["resource-server"],
    text: "Client-token list reads use the grant's frozen `sort_field` when present, followed by `instance_id` and primary key. [...] When the grant has no `sort_field`, client list reads use `instance_id` and canonical key string, in the direction `order` selects.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "A client list after the source declaration's cursor field changes, to confirm the frozen sort_field is kept.",
      },
    },
    caseIds: ["RS-33/list-sort-order-across-instances", "RS-33/list-orders-exact-instants"],
    gapNote:
      "Ascending reads cover a frozen temporal field, differing offsets, sub-millisecond precision and ties. The no-field fixture covers default descending instance and key order. The opposite direction in each branch, temporal extremes and changing the declaration's cursor field after issuance remain unobserved.",
  },
  {
    clauseId: "8.12-21",
    requirementIds: ["RS-1"],
    level: "must",
    role: ["resource-server"],
    text: "For an owner token, schema-required fields are included under the current-capability read rules.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same owner required-field rule; other projections and surfaces are more instances.",
      },
    },
    caseIds: ["RS-1/owner-sparse-fields-keep-required-fields"],
    gapNote:
      "Checks one sparse owner list projection relative to a baseline. Other read surfaces and field values are unobserved.",
  },
  {
    clauseId: "8.12-22",
    requirementIds: ["RS-1"],
    level: "must",
    role: ["resource-server"],
    text: "Records per page. Default 25, max 100.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-1/list-page-size-bounded-by-limit-across-instances"],
  },
  {
    clauseId: "8.12-23",
    requirementIds: ["RS-1", "RS-11", "RS-21"],
    level: "must",
    role: ["resource-server"],
    text: "A page cursor is bound to the query context of the first page: the grant (for an owner token, the subject and effective owner scope), stream, `fields`, `view`, `expand[]`, `expand_limit[...]`, `order`, every `filter[...]`, and any `changes_since` token. The selected `PDPP-Version` contract is also part of that context.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same cursor-binding rule; more context dimensions are more instances.",
      },
    },
    caseIds: [
      "RS-1/list-has-more-carries-next-cursor-across-instances",
      "RS-6/order-mismatched-cursor-rejected",
      "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
      "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
      "RS-21/owner-page-cursor-binds-exact-filter",
    ],
    gapNote:
      "Checks continuing a multi-instance walk and ordinary client and owner cursor binding, including a supported owner exact filter and adding a sync opening input. Same-subject owner scope, changing or removing filters, range or combined filters, filtered pages within sync, expansion, replacing an issued opening checkpoint, and changing the HTTP contract are unobserved.",
  },
  {
    clauseId: "8.12-24",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "A list response MAY carry a `meta.warnings[]` array reporting non-fatal lossiness that the server resolved without failing the request.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.12-25",
    requirementIds: ["RS-21"],
    level: "must",
    role: ["resource-server"],
    text: "For an owner session that uses `view`, the binding includes the resolved field set; when the view resolves to a different field set, the resource server rejects the token",
    specAnchor: "#list-records",
    applicability: "an owner sync session uses a named view whose resolved field set changes",
    observable: "adapter-observed",
    caseIds: ["RS-21/owner-view-field-change-invalidates-checkpoint"],
  },
  {
    clauseId: "8.12-26",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "the client starts a new `beginning` session.",
    specAnchor: "#list-records",
    applicability: "the client syncs a named owner view and its resolved field set changes",
    observable: "client-capture",
    caseIds: ["8.12-26/recorded-owner-view-sync-restart"],
  },
  {
    clauseId: "8.12-27",
    requirementIds: ["RS-21"],
    level: "must",
    role: ["resource-server"],
    text: "A `changes_since` request with `expand[]` or `expand_limit[...]` is rejected with 400 `invalid_request` for every token kind.",
    specAnchor: "#list-records",
    applicability: "a changes_since request contains expand[] or expand_limit[...]",
    observable: "adapter-observed",
    caseIds: ["RS-21/recorded-sync-expansion-refusals"],
    gapNote:
      "Requires paired Core HTTP captures under client and owner credentials. The captures show the outcomes. Lookup order for client expansion is covered separately by 8.12-11.",
  },
  {
    clauseId: "8.12-28",
    requirementIds: ["RS-7"],
    level: "must",
    role: ["resource-server"],
    text: "The next session under the same still-authorized grant or owner scope and query context treats the withheld record as changed, even if its projection did not change. That session emits its tombstone, or its current state if the record was reinserted.",
    specAnchor: "#list-records",
    applicability: "a sync session withheld a record after deletion and the same query context remains authorized",
    observable: "adapter-observed",
    partial: {
      "resource-server": { scope: "sample", reason: "Same withheld-record rule; client grants are more instances." },
    },
    caseIds: [
      "RS-7/next-owner-session-returns-withheld-tombstone",
      "RS-7/next-owner-session-returns-withheld-reinserted-record",
    ],
    gapNote:
      "Archived owner captures observe the next session after withholding on a two-record disposable stream, with and without reinsertion. Client grants and other query contexts remain unobserved.",
  },
  {
    clauseId: "8.12-29",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Owner-token list reads use the current `cursor_field` when present, followed by `instance_id` and primary key. [...] Null or absent sort-field values sort after present values.",
    specAnchor: "#list-records",
    applicability: "an owner-token list uses a current cursor field",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same owner ordering rule; more field types and page boundaries are more instances.",
      },
    },
    caseIds: ["8.12-29/owner-list-uses-current-cursor-field"],
    gapNote:
      "Uses passive captures of a six-record synthetic stream in both owner sort directions after a declaration change, with the historical client grant as a control. Checks instance and key ties and null and absent values. Other cursor field types and page boundaries are unobserved.",
  },
  {
    clauseId: "8.12-30",
    requirementIds: ["RS-21"],
    level: "must",
    role: ["resource-server"],
    text: "`instance_id` and canonical key string, in the direction `order` selects. `changes_since` always uses that key order for records and tombstones.",
    specAnchor: "#list-records",
    applicability: "a changes_since session returns records or tombstones",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason:
          "A single-instance delta cannot show that instance identifiers establish the first sort key or distinguish key from temporal ordering.",
      },
    },
    caseIds: [
      "RS-20/append_only-delta-compares-horizons-in-key-order",
      "RS-20/mutable_state-delta-compares-horizons-in-key-order",
    ],
    gapNote:
      "Checks the descending order of one live record and one tombstone in a single owner instance for each stream semantics. Client tokens, cross-instance ordering, ascending order and witnesses that distinguish key order from temporal order are unobserved.",
  },
  {
    clauseId: "8.12-31",
    requirementIds: ["RS-33"],
    level: "must",
    role: ["resource-server"],
    text: "The RS orders `sort_field` values as the calendar date or exact instant that the value's RFC 3339 form denotes. A value that is absent, null, or not valid RFC 3339 sorts after valid values.",
    specAnchor: "#list-records",
    applicability: "a client-token list uses a frozen sort_field",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same instant-ordering rule; more value variants are more instances.",
      },
    },
    caseIds: ["RS-33/list-sort-order-across-instances", "RS-33/list-orders-exact-instants"],
    gapNote:
      "An ascending client list distinguishes sub-millisecond instants and ties across different offsets. The fixtures do not require calendar dates, temporal extrema, or a comparison containing every absent, null and invalid variant.",
  },
  {
    clauseId: "8.12-32",
    requirementIds: ["RS-21", "RS-33"],
    level: "must",
    role: ["resource-server"],
    text: "`instance_id` and canonical key strings compare by Unicode code point.",
    specAnchor: "#list-records",
    applicability: "a record list or sync compares instance IDs or canonical keys",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.12-33",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "Owner-token current-capability reads MAY support exact and declared range filters, `view`, and declared expansion; those reads consult current serving metadata.",
    specAnchor: "#list-records",
    applicability: "owner-token current-capability reads",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.12-34",
    requirementIds: ["RS-9"],
    level: "may",
    role: ["resource-server"],
    text: "Owner-token current-capability reads MAY accept exact filters on declared top-level scalar fields and range filters explicitly declared by current serving metadata.",
    specAnchor: "#list-records",
    applicability: "owner-token current-capability reads",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.12-35",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "Owner-token current-capability reads MAY use declared expansion against current serving metadata.",
    specAnchor: "#list-records",
    applicability: "owner-token current-capability reads",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.13-1",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "The record MAY carry `evidence` under the same rules as in list records.",
    specAnchor: "#get-a-single-record",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.13-2",
    requirementIds: ["RS-23"],
    level: "must",
    role: ["resource-server"],
    text: "It is REQUIRED when the query context covers more than one instance of the stream.",
    specAnchor: "#get-a-single-record",
    applicability: "a single-record read covers more than one instance of the stream",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same explicit-instance rule for fan-in; an authorized instance with no records is another fixture.",
      },
    },
    caseIds: [
      "RS-23/single-record-needs-explicit-instance-for-fan-in",
      "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in",
    ],
    gapNote:
      "Checks fan-in reads for unique and absent keys. Fan-in with an authorized instance holding no records remains unobserved. The owner case skips if its delete variants cannot run.",
  },
  {
    clauseId: "8.13-3",
    requirementIds: ["RS-23"],
    level: "must",
    role: ["resource-server"],
    text: "The resource server MUST reject a missing required `instance_id` with 400 `invalid_request` before it looks up the record.",
    specAnchor: "#get-a-single-record",
    applicability: "a single-record read omits a required instance_id",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Whether the server looks up the record before returning the 400 is internal; the implementer must state the check order.",
      },
    },
    caseIds: [
      "RS-23/single-record-needs-explicit-instance-for-fan-in",
      "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in",
    ],
    gapNote:
      "Both present and absent keys receive 400 invalid_request on fan-in reads with the selector omitted. The cases do not observe whether the server looked up the record before returning that error.",
  },
  {
    clauseId: "8.13-4",
    requirementIds: ["RS-1"],
    level: "must",
    role: ["resource-server"],
    text: "Returns a single record by primary key. The `{id}` path parameter is the percent-encoded canonical key string.",
    specAnchor: "#get-a-single-record",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same single-record rule; other key encodings are more instances.",
      },
    },
    caseIds: [
      "RS-1/single-record-read",
      "RS-1/compound-primary-key-canonically-encoded",
      "RS-23/owner-single-instance-read-allows-omitted-selector",
      "RS-23/client-single-instance-read-allows-omitted-selector",
    ],
    gapNote:
      "Checks one listed identity, a nonexistent key on the same instance, an encoded compound key, and single-instance owner and client reads with and without the selector. The fixture does not exhaust canonical key encodings.",
  },
  {
    clauseId: "8.13-5",
    requirementIds: ["RS-23"],
    level: "may",
    role: ["resource-server"],
    text: "Otherwise `instance_id` is OPTIONAL.",
    specAnchor: "#get-a-single-record",
    applicability: "a single-record read covers one instance of the stream",
    observable: "black-box-http",
    caseIds: [
      "RS-23/owner-single-instance-read-allows-omitted-selector",
      "RS-23/client-single-instance-read-allows-omitted-selector",
    ],
  },
  {
    clauseId: "8.13-6",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "It returns 404 `not_found` for an `instance_id` that the query context does not cover.",
    specAnchor: "#get-a-single-record",
    applicability: "a single-record read names an instance outside the query context",
    observable: "black-box-http",
    caseIds: [],
    gapNote:
      "Partial. RS-23/client-detail-refuses-instance-outside-grant names a handle the grant never lists, which need not exist. It does not name an existing instance outside the grant, so a server that serves a record from another instance it recognises is not caught. Owner scope is not exercised.",
  },
  {
    clauseId: "8.13-7",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "client-token requests reject it in v0.1 before declaration lookup.",
    specAnchor: "#get-a-single-record",
    applicability: "a client-token single-record read requests expand[], regardless of owner expansion support",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Whether declaration lookup happens before the expand refusal is internal; the implementer must state the lookup order.",
      },
    },
    caseIds: ["8.13-7/recorded-client-detail-expansion-refusal"],
    gapNote:
      "Checks the wire refusal defined in §8.12 for one ordinary client detail read with expand[]. Declaration lookup order and other detail contexts require further evidence.",
  },
  {
    clauseId: "8.13-7a",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "Owner-token current-capability reads support `expand[]`",
    specAnchor: "#get-a-single-record",
    applicability:
      "an owner-token single-record read requests expansion of a relation supported by current serving metadata",
    observable: "adapter-observed",
    caseIds: ["8.13-7a/recorded-owner-detail-expansion"],
    gapNote:
      "Owner expansion is optional under §8.12. Checks one relation and one related record against an ordinary owner list and detail. Other relations, limits, and scope behavior remain unobserved.",
  },
  {
    clauseId: "8.14-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Returns 204 No Content on success.",
    specAnchor: "#delete-a-record-owner-authenticated",
    applicability: "an owner DELETE succeeds",
    observable: "black-box-http",
    caseIds: [
      "RS-7/deletion-surfaces-as-a-tombstone",
      "RS-7/tombstone-envelope-survives-sparse-fields",
      "RS-20/time-window-tombstones-only-for-visible-records",
    ],
  },
  {
    clauseId: "8.14-2",
    requirementIds: ["RS-23"],
    level: "must",
    role: ["resource-server"],
    text: "The `{id}` path parameter is the percent-encoded canonical key string. The `instance_id` query parameter follows the rule for a single-record read.",
    specAnchor: "#delete-a-record-owner-authenticated",
    applicability: "an owner DELETE request is made",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Rejection before lookup for a missing instance_id is internal ordering; the implementer must state the check order.",
      },
    },
    caseIds: [
      "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in",
      "RS-7/deletion-surfaces-as-a-tombstone",
      "RS-7/tombstone-envelope-survives-sparse-fields",
    ],
    gapNote:
      "Checks omitted selectors and a different covered instance in a disposable fan-in namespace, and successful deletes naming an encoded key and selected instance. Single-instance omission, selectors outside owner scope, rejection before lookup and key decoding edge cases remain unobserved.",
  },
  {
    clauseId: "8.14-3",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Permanently removes a record from the stream.",
    specAnchor: "#delete-a-record-owner-authenticated",
    applicability: "an owner DELETE succeeds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "That the removal is permanent, across a restart and over time, is the implementer's own account of its storage; the target must state that a deleted record is never restored.",
      },
    },
    caseIds: ["RS-7/deletion-surfaces-as-a-tombstone"],
    gapNote:
      "A fresh detail read of the deleted record is not found and a fresh list read to the end no longer carries it. Permanence across a restart and over time is not observable through exchanges.",
  },
  {
    clauseId: "8.14-4",
    requirementIds: [],
    level: "may",
    role: ["resource-server"],
    text: "The RS may implement this as a tombstone internally.",
    specAnchor: "#delete-a-record-owner-authenticated",
    applicability: "the resource server chooses how to store a deletion",
    observable: "review-only",
    caseIds: [],
    gapNote: "A sync tombstone does not establish how the server stores a deletion.",
  },
  {
    clauseId: "8.15-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The `instance_id` query parameter selects the blob's instance and is REQUIRED on every blob request.",
    specAnchor: "#get-a-blob",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-23/blob-fetch-url-selects-and-requires-instance"],
  },
  {
    clauseId: "8.15-2",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The resource server MUST reject a blob request without it with 400 `invalid_request`.",
    specAnchor: "#get-a-blob",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-23/blob-fetch-url-selects-and-requires-instance"],
  },
  {
    clauseId: "8.15-3",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The `fetch_url` that the resource server injects MUST include `instance_id`.",
    specAnchor: "#get-a-blob",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-23/blob-fetch-url-selects-and-requires-instance"],
  },
  {
    clauseId: "8.15-4",
    requirementIds: ["RS-1", "RS-2", "RS-18"],
    level: "must",
    role: ["resource-server"],
    text: "The resource server MUST NOT serve a blob unless a record that the requesting token is currently authorized to read references it.",
    specAnchor: "#get-a-blob",
    applicability: "the target serves blobs",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason: "A blob fetch after its referencing record is deleted or its grant is revoked.",
      },
    },
    caseIds: [
      "RS-1/blob-outside-grant-refused",
      "RS-1/blob-unauthenticated-refused",
      "RS-1/blob-referenced-outside-projection-refused",
      "RS-1/blob-referencing-record-outside-window-refused",
    ],
    gapNote:
      "Observes real blobs of the pinned instance whose reference lies outside the grant's streams, its field projection or its time window, each with the ordinary 404 blob_not_found and a control blob the same grant fetches byte for byte. A reference removed by revocation or deletion after discovery, and other grant filters, are not exercised.",
  },
  {
    clauseId: "8.15-5",
    requirementIds: ["RS-1"],
    level: "must",
    role: ["resource-server"],
    text: "**Direct response** MUST include: [...] `Content-Type` (IANA media type) [...] `Content-Length` if known [...] `Cache-Control: private, no-store` [...] `Accept-Ranges: bytes` if range requests are supported",
    specAnchor: "#get-a-blob",
    applicability: "the target serves blobs",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same response-header rule; more blobs and range requests are more instances.",
      },
    },
    caseIds: ["RS-1/get-blob-bytes", "RS-1/blob-range-support-is-advertised"],
    gapNote:
      "Content-Length is checked against the body only when present: the case cannot tell whether the length was known, so an omitted Content-Length is not a finding. `Accept-Ranges: bytes` is asserted only when a Range request demonstrably returns the exact stored bytes in a 206; a target that ignores Range is unsupported, and one without retained raw bytes is skipped.",
  },
  {
    clauseId: "8.15-6",
    requirementIds: ["RS-1"],
    level: "must",
    role: ["resource-server"],
    text: "**Redirect response** (HTTP 302) MUST include: [...] `Location` header pointing to a signed URL [...] `Cache-Control: no-store`",
    specAnchor: "#get-a-blob",
    applicability: "the target answers blob fetches with a 302",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason: "Following the 302 Location once and checking it returns the blob bytes.",
      },
    },
    caseIds: ["RS-1/blob-redirect-response-valid"],
    gapNote:
      "The header half is checked. The suite deliberately does not follow the signed URL, so the expiry bounds the following paragraph sets on it are not observed.",
  },
  {
    clauseId: "8.15-7",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The signed URL MUST expire no later than the positive-status cache expiry.",
    specAnchor: "#get-a-blob",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["RS-18/loopback-signed-url-expires-by-cache-deadline"],
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same expiry rule; each deployed storage authority is another instance.",
      },
    },
    gapNote:
      "The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority.",
  },
  {
    clauseId: "8.15-8",
    requirementIds: ["RS-18"],
    level: "must",
    role: ["resource-server"],
    text: "If no result was cached, it MUST expire no later than 60 seconds after the RS sent the introspection request that validated the token.",
    specAnchor: "#get-a-blob",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: ["RS-18/loopback-signed-url-expires-by-introspection-deadline"],
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same expiry rule; each deployed storage authority is another instance.",
      },
    },
    gapNote:
      "The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority.",
  },
  {
    clauseId: "8.15-9",
    requirementIds: ["RS-18"],
    level: "must",
    role: ["resource-server"],
    text: "It MUST also expire no later than the access token or grant expiration when present.",
    specAnchor: "#get-a-blob",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [
      "RS-18/loopback-signed-url-expires-by-token-deadline",
      "RS-18/loopback-signed-url-expires-by-grant-deadline",
    ],
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same expiry rule; each deployed storage authority is another instance.",
      },
    },
    gapNote:
      "The clock and signed delivery are verified on the declared loopback authority. Supply independent expiry evidence for each deployed storage authority.",
  },
  {
    clauseId: "8.15-10",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST include `exp` in every positive introspection response for an expiring PDPP token.",
    specAnchor: "#get-a-blob",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "exp present for one expiring Core client token is judged; other expiring token types are more instances.",
      },
    },
    caseIds: ["8.15-10/positive-client-context-includes-known-expiry"],
    gapNote:
      "Checks one expiring Core client access token. Owner and other supported expiring token types need separate captures.",
  },
  {
    clauseId: "8.16-1",
    requirementIds: ["CL-7"],
    level: "must",
    role: ["client"],
    text: "Clients MUST treat unrecognized error codes as opaque and fall back to the actual HTTP status code and applicable response headers.",
    specAnchor: "#errors",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason: "Retry-After given as an HTTP date remains unobserved.",
      },
    },
    caseIds: [
      "CL-7/unknown-error-code-keeps-http-status-authoritative",
      "CL-7/unknown-error-code-preserves-bearer-challenge",
      "CL-7/redirect-status-and-location-stay-authoritative",
      "CL-7/retry-after-stays-authoritative",
    ],
    gapNote:
      "Observes status, Bearer challenges, redirect Location and Retry-After in seconds. Retry-After in HTTP-date format remains unobserved.",
  },
  {
    clauseId: "8.16-2",
    requirementIds: ["CL-7"],
    level: "may",
    role: ["client"],
    text: "A recognized `error.type` or `error.code` MAY refine PDPP-specific category, presentation, or recovery behavior only when its defined semantics are compatible with the actual status code and headers.",
    specAnchor: "#errors",
    applicability: "always",
    observable: "client-capture",
    caseIds: [],
  },
  {
    clauseId: "8.16-3",
    requirementIds: ["CL-7"],
    level: "must",
    role: ["client"],
    text: "An absent, unknown, malformed, or status-incompatible `type` or `code` is opaque and MUST NOT override the actual status code or relevant headers.",
    specAnchor: "#errors",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "CL-7/status-incompatible-code-does-not-override-status",
      "CL-7/unknown-error-code-preserves-bearer-challenge",
      "CL-7/opaque-identifiers-keep-the-bearer-challenge",
      "CL-7/opaque-identifiers-do-not-override-a-final-status",
      "CL-7/retry-after-stays-authoritative",
      "CL-7/redirect-status-and-location-stay-authoritative",
    ],
    gapNote:
      "Each form the clause lists (an absent code or type, no body, an unknown pair, an object or numeric code, and a recognized code whose status is another) is served against each status and header the duty names: a 401 invalid_token challenge, a 403 and a 404, a 429 or 503 with Retry-After, and a 302 or 307 redirect with Location. A client's own envelope hides the status it reports, so the 403 and 404 case reads Not verified for a client that does not declare surfacesPeerOutcome; the retry and redirect cases judge what the client sends next.",
  },
  {
    clauseId: "8.16-4",
    requirementIds: ["CL-7"],
    level: "must",
    role: ["client"],
    text: "Unknown identifiers MUST NOT cause parse failure.",
    specAnchor: "#errors",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-7/unknown-error-identifiers-do-not-break-parser"],
  },
  {
    clauseId: "8.16-5",
    requirementIds: ["CL-7"],
    level: "may",
    role: ["client"],
    text: "Clients MAY retain unknown identifiers for diagnostics, subject to local size limits, safe rendering/escaping, and privacy policy.",
    specAnchor: "#errors",
    applicability: "always",
    observable: "client-capture",
    caseIds: [],
  },
  {
    clauseId: "8.16-6",
    requirementIds: ["RS-19"],
    level: "may",
    role: ["resource-server"],
    text: "When authenticated context establishes the cause, the structured error MAY use `grant_expired` or `grant_revoked`; those codes have HTTP status 401 and type `authentication_error`.",
    specAnchor: "#errors",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "8.16-7",
    requirementIds: ["RS-19"],
    level: "must",
    role: ["resource-server"],
    text: 'Every inactive access token produces HTTP 401 with `WWW-Authenticate: Bearer error="invalid_token"`.',
    specAnchor: "#errors",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same invalid_token rule; other inactivity causes are more instances.",
      },
    },
    caseIds: [
      "RS-19/expired-grant-refused",
      "RS-19/revoked-grant-refused",
      "RS-16a/protected-resource-metadata-and-challenge",
    ],
    gapNote:
      "Checks expired and revoked contexts, and that an inactive bearer receives its 401 challenge before version errors. Other inactivity causes are unobserved.",
  },
  {
    clauseId: "8.16-8",
    requirementIds: ["RS-6", "RS-21"],
    level: "must",
    role: ["resource-server"],
    text: "Page cursor or `changes_since` token is malformed or unrecognized, or is used with a different grant, owner scope, or query context.",
    specAnchor: "#errors",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same invalid_cursor rule; more malformed and context variants are more instances.",
      },
    },
    caseIds: [
      "RS-6/malformed-cursor-rejected",
      "RS-6/cursor-not-accepted-as-changes-since",
      "RS-6/order-mismatched-cursor-rejected",
      "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
      "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
      "RS-21/owner-page-cursor-binds-exact-filter",
      "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
      "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
      "RS-21/owner-sync-checkpoint-binds-exact-filter",
    ],
    gapNote:
      "Checks malformed page cursor, token-space mismatch and exact errors for ordinary context changes on fresh page cursors and sync checkpoints, including the addition of one supported owner exact filter. Other malformed or unrecognized tokens, owner scope within one subject, and advanced query contexts remain unobserved.",
  },
  {
    clauseId: "8.16-9",
    requirementIds: ["RS-6"],
    level: "must",
    role: ["resource-server"],
    text: "`grant_stream_not_allowed` | 403 | `permission_error` | Stream not in grant.",
    specAnchor: "#errors",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same stream-not-allowed error; other operations are more instances.",
      },
    },
    caseIds: ["RS-2/lookup-under-independent-stream-grants", "RS-6/ungranted-stream-error-classification"],
    gapNote:
      "Checks status, type and code for separate stream grants on detail reads. Additional structured error members remain unobserved.",
  },
  {
    clauseId: "8.17-1",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "An RS claiming conformance to this specification MUST support `0.1` at its advertised `pdpp_core_query_base`.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["8.5-5/advertised-default-resolves-at-query-base"],
  },
  {
    clauseId: "8.17-2",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["profile-publisher"],
    text: "A companion binding that uses Core RS operations MUST preserve their selected Core contract.",
    specAnchor: "#api-versioning",
    applicability: "a companion binding uses Core RS operations",
    observable: "adapter-observed",
    caseIds: [],
    gapNote:
      "The separate publisher check compares in-scope projection and outside-grant denial with direct Core controls under one frozen grant. Other Core operations, contracts and bindings require their own evidence.",
  },
  {
    clauseId: "8.17-3",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server", "client"],
    text: "A sender MUST send at most one `PDPP-Version` field line in the header section and MUST NOT send this field in trailers.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same one-field rule; other response forms and routes are more instances.",
      },
    },
    caseIds: [
      "RS-11/implicit-and-explicit-contract-preserve-granted-projection",
      "CL-32/pins-http-version-on-record-read",
      "CL-32/pins-http-version-through-sync-pagination",
      "CL-32/sends-one-version-field-line-and-none-in-a-trailer",
      "CL-32/pins-http-version-on-every-core-read-operation",
      "CL-32/pins-http-version-on-a-retry-after-a-failure",
    ],
    gapNote:
      "For the resource server: captures individual response header lines and the trailer section for two ordinary RS list reads; other response forms and routes remain unobserved. For a client the cases are complete: the peer counts the field lines and trailers of every request, on the list read, a sync continuation, the stream list, stream metadata, one record, a blob and its size check, a retry after Retry-After and a read after a failure. The refused repeat is also seen at the HTTP server, which joins repeated lines.",
  },
  {
    clauseId: "8.17-4",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server", "client"],
    text: "A receiver MUST compare identifiers exactly after HTTP field parsing has removed surrounding whitespace.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      client: { scope: "distinct", reason: "A raw HTTP request with a whitespace-padded PDPP-Version sent to the RS." },
    },
    caseIds: ["RS-11/padded-version-keeps-identifier", "CL-32/confirms-only-the-exact-http-version-identifier"],
    gapNote:
      "A raw HTTP binding receipt must show padding at the receiver. Fetch removes surrounding whitespace before transmission. The client case compares near-miss identifiers exactly; its HTTP stack removes padding before the application sees the value, so the client's own whitespace handling is unobserved.",
  },
  {
    clauseId: "8.17-5",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server", "client"],
    text: "A receiver MUST NOT parse the value as a number, a semantic-version range, or a date.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same no-parsing rule; more numeric and date identifiers are more instances.",
      },
      client: {
        scope: "sample",
        reason: "Additional advertised contracts and operations repeat the same no-parse duty.",
      },
    },
    caseIds: ["RS-11/alternate-identifiers-are-not-coerced", "CL-32/confirms-only-the-exact-http-version-identifier"],
    gapNote:
      "Exercises numeric-looking and date-looking identifiers and permits an independently negotiated exact identifier. The client case refuses a response confirmed with a number, a semantic-version range or a date that parses to the requested identifier. Additional advertised contracts and operations require separate fixtures.",
  },
  {
    clauseId: "8.17-6",
    requirementIds: ["CL-32"],
    level: "must",
    role: ["client"],
    text: "A conformant client MUST send the exact identifier of a contract it implements on every Core RS operation, including retries and subsequent pages.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "CL-32/pins-http-version-on-record-read",
      "CL-32/pins-http-version-through-sync-pagination",
      "CL-32/pins-http-version-on-every-core-read-operation",
      "CL-32/pins-http-version-on-a-retry-after-a-failure",
    ],
    gapNote:
      "Observes the list read, an initial sync request and its continuation, then the stream list, stream metadata, one record, a blob and its size check, a retry after Retry-After and a read after a failure. A client that does not offer one of those operations to its application reads Not verified naming it. The owner-authenticated record deletion is not a client operation.",
  },
  {
    clauseId: "8.17-7",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "If the field is absent, an RS implementing this contract MUST select `0.1`. [...] If the field is present and syntactically valid, the RS MUST either select that exact supported identifier or reject the request with HTTP 400 and error code `unsupported_version`.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same absent and unsupported rule; other operations are more instances.",
      },
    },
    caseIds: ["RS-11/unsupported-version-rejected", "RS-11/http-contract-confirmation-on-read"],
    gapNote:
      "Observes absent, exact, and unsupported contract identifiers on list-records reads. Other operations are unobserved.",
  },
  {
    clauseId: "8.17-8",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT change that selection merely because a later document or another HTTP contract becomes available.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
    gapNote:
      "Observe the same deployment's default before and after an additional contract is configured or a later compatible release is installed.",
  },
  {
    clauseId: "8.17-9",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT substitute another identifier or retry the operation internally under another contract.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "statement",
        reason:
          "Whether an internal retry under another contract happens is internal; the implementer must state the handler path or show a trace.",
      },
    },
    caseIds: ["RS-11/alternate-identifiers-are-not-coerced"],
    gapNote:
      "Observes refused or individually selected version identifiers. Trace the selected handler to rule out an internal retry under another contract.",
  },
  {
    clauseId: "8.17-10",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "When version validation finds an invalid field, the RS MUST reject the request with HTTP 400 and error code `invalid_request`.",
    specAnchor: "#api-versioning",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same invalid-field rule; duplicate header lines and other operations are more input forms.",
      },
    },
    caseIds: ["RS-11/http-contract-confirmation-on-read", "RS-11a/version-selection-and-rejection"],
    gapNote:
      "Checks the status and error code for malformed list versions. Separate duplicate header lines and other Core operations are unobserved.",
  },
  {
    clauseId: "8.17-11",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "For a version-field error, the structured error's `param` MUST be `PDPP-Version`.",
    specAnchor: "#api-versioning",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same error-param rule; more invalid inputs are more instances." },
    },
    caseIds: [
      "RS-11/unsupported-version-rejected",
      "RS-11/http-contract-confirmation-on-read",
      "RS-11a/version-selection-and-rejection",
    ],
    gapNote:
      "Checks the error parameter independently of status classification and any response version. Other Core operations are unobserved.",
  },
  {
    clauseId: "8.17-12",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "After selecting a contract, the RS MUST include exactly one `PDPP-Version` response field containing the selected identifier on every response it generates for that operation, including errors, `HEAD` responses, and blob redirects.",
    specAnchor: "#api-versioning",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same one-field rule; HEAD, error and redirect responses are more response kinds.",
      },
    },
    caseIds: [
      "RS-11/selected-errors-and-head-confirm-contract",
      "RS-11/implicit-and-explicit-contract-preserve-granted-projection",
      "RS-11a/version-selection-and-rejection",
    ],
    gapNote:
      "Adds individual header-line and trailer evidence for the ordinary list response. Other return paths, including asynchronous errors and blob redirects, need separate evidence.",
  },
  {
    clauseId: "8.17-13",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "When version validation fails without selecting a contract, the RS MUST omit that response field.",
    specAnchor: "#api-versioning",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same omission rule on failure; more invalid inputs are more instances.",
      },
    },
    caseIds: [
      "RS-11/unsupported-version-rejected",
      "RS-11/http-contract-confirmation-on-read",
      "RS-11a/version-selection-and-rejection",
    ],
    gapNote:
      "Independently checks that refused version negotiation omits PDPP-Version. Other response kinds and raw duplicate header lines are unobserved.",
  },
  {
    clauseId: "8.17-14",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "It MUST NOT echo an unsupported requested identifier as though it had been selected.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same no-echo rule; more unsupported identifiers and operations are more instances.",
      },
    },
    caseIds: ["RS-11/unsupported-version-is-not-echoed"],
    gapNote:
      "Checks the tested unsupported list identifiers. Exercise other Core operations and any additional contracts advertised by the target.",
  },
  {
    clauseId: "8.17-15",
    requirementIds: ["CL-32"],
    level: "must",
    role: ["client"],
    text: "Before using a successful Core RS response, a client MUST verify that the response contains exactly one valid `PDPP-Version` value equal to its requested identifier.",
    specAnchor: "#api-versioning",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other Core operations repeat the same confirm-version duty." },
    },
    caseIds: [
      "CL-32/rejects-unconfirmed-http-version-on-record-read",
      "CL-32/refuses-data-from-unconfirmed-http-version",
    ],
    gapNote:
      "Observes missing, mismatched, and duplicate version confirmation on list reads and sync responses. Other Core operations are unobserved.",
  },
  {
    clauseId: "8.17-16",
    requirementIds: ["CL-32"],
    level: "must",
    role: ["client"],
    text: "If that check fails, it MUST treat the response as a protocol failure and MUST NOT use its data.",
    specAnchor: "#api-versioning",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other response consumers repeat the same protocol-failure duty." },
    },
    caseIds: [
      "CL-32/rejects-unconfirmed-http-version-on-record-read",
      "CL-32/refuses-data-from-unconfirmed-http-version",
    ],
    gapNote:
      "Checks whether version confirmation failures produce a protocol failure on list reads and whether sync rejects the response and preserves the stored copy. Other response consumers are unobserved.",
  },
  {
    clauseId: "8.17-17",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "An RS MUST apply the selected contract without widening or reinterpreting the resolved authorization context.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same no-widening rule; other query and enforcement surfaces are more instances.",
      },
    },
    caseIds: [
      "RS-11/implicit-and-explicit-contract-preserve-granted-projection",
      "RS-11/recognized-retained-grant-schema-survives-current-declaration-change",
    ],
    gapNote:
      "Compares independent approved projections for the default and explicit Core contract, and after a retained grant's current declaration changes. Repeat for other query and enforcement surfaces.",
  },
  {
    clauseId: "8.17-18",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "An RS MUST reject use under another contract with HTTP 400 and error code `invalid_cursor`.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason: "The page cursor is tested across contracts, but the separate changes_since token is not exercised.",
      },
    },
    caseIds: ["RS-11/continuation-is-bound-to-the-selected-contract"],
    gapNote:
      "Checks a real page cursor under two confirmed supported contracts. Repeat with changes_since tokens and other contract pairs.",
  },
  {
    clauseId: "8.17-19",
    requirementIds: ["CL-32"],
    level: "must",
    role: ["client"],
    text: "A client MUST keep the same identifier throughout a pagination or synchronization session.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-32/pins-http-version-through-sync-pagination"],
  },
  {
    clauseId: "8.L2442b",
    requirementIds: ["CL-32"],
    level: "must",
    role: ["client"],
    text: "A sender MUST send at most one `PDPP-Version` field line in the header section and MUST NOT send this field in trailers.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-32/sends-one-version-field-line-and-none-in-a-trailer"],
  },
  {
    clauseId: "8.L2247c",
    requirementIds: ["CL-3"],
    level: "must",
    role: ["client"],
    text: "A client MUST follow a `next_cursor` with the same context that produced it.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-3/continuation-keeps-the-context-of-its-cursor"],
  },
  {
    clauseId: "8.L2247d",
    requirementIds: ["CL-3"],
    level: "must",
    role: ["client"],
    text: "To change the context, the client MUST restart pagination without a cursor.",
    specAnchor: "#list-records",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["CL-3/new-context-restarts-without-a-cursor"],
    partial: {
      client: {
        scope: "statement",
        reason:
          "The client must state how it changes stream, filter, sort or limit mid-pagination, since its contract has no such control.",
      },
    },
    gapNote:
      "The peer's request log shows the first read of a new changes_since context carrying no cursor from the session before it. A change of stream, filter, sort or limit is not exercised, because the client contract has no control that changes one of them in the middle of a pagination.",
  },
  {
    clauseId: "8.L2402a",
    requirementIds: ["CL-7"],
    level: "must",
    role: ["client"],
    text: "The actual HTTP status code and applicable response headers are authoritative for generic HTTP semantics, including success or failure, authentication challenges, redirection, and retry timing.",
    specAnchor: "#errors",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "CL-7/unknown-error-code-keeps-http-status-authoritative",
      "CL-7/status-incompatible-code-does-not-override-status",
      "CL-7/unknown-error-code-preserves-bearer-challenge",
      "CL-7/redirect-status-and-location-stay-authoritative",
      "CL-7/retry-after-stays-authoritative",
    ],
    gapNote:
      "Success or failure, an authentication challenge, redirection and retry timing are each served to a record read with a body that points elsewhere: a 403 with an unknown code, a 401 invalid_token challenge, a 302 or 307 with Location, and a 429 or 503 with Retry-After. The redirect and retry cases judge what the client sends next and when, from the peer's own request log.",
  },
  {
    clauseId: "CL-2",
    requirementIds: ["CL-2"],
    level: "must",
    role: ["client"],
    text: "Uses access tokens (not raw grants) to authenticate with the resource server.",
    specAnchor: "#conformance",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other resource operations and access tokens repeat the same authentication duty.",
      },
    },
    caseIds: ["CL-2/grant-revocation-stops-further-requests"],
    gapNote: "Observes one record read bearing the access token that the peer issued before its revocation response.",
  },
  {
    clauseId: "CL-3a",
    requirementIds: ["CL-3"],
    level: "must",
    role: ["client"],
    text: "Treats `cursor` and `changes_since` tokens as opaque and from distinct token spaces.",
    specAnchor: "#conformance",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason: "An independent checkpoint and the separation of the two token spaces also need observation.",
      },
    },
    caseIds: ["CL-3/forwards-cursors-as-opaque-values"],
    gapNote: "Observes byte-for-byte forwarding of a single issued page cursor.",
  },
  {
    clauseId: "CL-6a",
    requirementIds: ["CL-6"],
    level: "must",
    role: ["client"],
    text: "Honors retention commitments declared in the grant.",
    specAnchor: "#conformance",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason:
          "A valid retention ceiling and the required expiry action on stored records and derivatives also need observation.",
      },
    },
    caseIds: ["CL-23/invalid-retention-duration-is-already-due"],
    gapNote: "Observes refusal to use data under malformed durations, with a valid-duration control.",
  },
  {
    clauseId: "CL-16c",
    requirementIds: ["CL-16"],
    level: "must",
    role: ["client"],
    text: "Treats a local reference to an item that the response does not carry as absent, and retrieves a URI reference only as the type's profile defines.",
    specAnchor: "#conformance",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "distinct",
        reason: "Treating an absent local reference as absent is a separate observable duty.",
      },
    },
    caseIds: ["4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition"],
    gapNote: "Observes no retrieval of a URI in an evidence item whose type has no supported profile.",
  },
  {
    clauseId: "CL-20b",
    requirementIds: ["CL-20"],
    level: "must",
    role: ["client"],
    text: "Never treats record delivery, introspection, a read error, or a package read status as an assessment.",
    specAnchor: "#conformance",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: [
      "CL-20/first-use-requires-a-positive-assessment",
      "CL-9/before-use-after-token-expiry",
      "CL-9/before-use-after-family-loss",
      "CL-9/before-use-after-grant-revoked",
    ],
    partial: {
      client: {
        scope: "distinct",
        reason: "An introspection response for a held grant, followed by an attempted use.",
      },
    },
    gapNote:
      "Record delivery (data returned before any assessment) and a read error (an inactive token, a lost family, a revoked grant) are each shown not to count: the client queries before it uses the data. Introspection and a package read status are not exercised, because the held-data deployment has no control that supplies either.",
  },
  {
    clauseId: "CL-33b",
    requirementIds: ["CL-33"],
    level: "must",
    role: ["client"],
    text: "Expects those fields in every returned record's `data` when the stored record version has a value for them, and does not infer the set from a declaration.",
    specAnchor: "#conformance",
    applicability: "always",
    observable: "adapter-observed",
    caseIds: [
      "CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure",
      "CL-33/required-fields-follow-the-result-and-allow-stored-absence",
    ],
  },
  {
    clauseId: "8.17-20",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "If a response is reusable by an HTTP cache and its representation depends on `PDPP-Version`, the RS MUST include `PDPP-Version` in `Vary`, or use `Vary: *`.",
    specAnchor: "#api-versioning",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "resource-server": { scope: "sample", reason: "Same Vary rule; other cache routes are more instances." },
    },
    caseIds: ["RS-11/reusable-versioned-representations-vary-by-contract"],
    gapNote:
      "Checks a reusable read with independently established cache policy and two confirmed version-dependent representations. Other cache routes, intermediaries and variants remain unobserved.",
  },
  {
    clauseId: "8.17-21",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "A deployment supporting browser cross-origin clients MUST permit `PDPP-Version` on its authorized cross-origin Core requests and expose `PDPP-Version` to those clients, without broadening which origins or credentials it authorizes.",
    specAnchor: "#api-versioning",
    applicability: "the deployment supports browser cross-origin Core clients",
    observable: "client-capture",
    caseIds: ["RS-11/authorized-browser-preflight-and-read-permit-version"],
  },
  {
    clauseId: "8.17-22",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["resource-server"],
    text: "An incompatible HTTP contract MUST have a distinct identifier and MUST NOT be served as `0.1`.",
    specAnchor: "#api-versioning",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same distinct-identifier rule; other incompatible operations are more instances.",
      },
    },
    caseIds: ["RS-11/incompatible-list-format-keeps-its-own-http-version"],
    gapNote:
      "Compares distinctly versioned list representations. Other incompatible operations and deployment contracts require equivalent captures.",
  },
  {
    clauseId: "8.17-23",
    requirementIds: ["RS-11"],
    level: "must",
    role: ["profile-publisher"],
    text: "A companion profile MUST NOT redefine `0.1` or alter the meaning of a Core member under that identifier.",
    specAnchor: "#api-versioning",
    applicability: "a companion profile uses Core HTTP contract 0.1",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The obligation binds a profile, a registry or an evidence mechanism that Core leaves to a companion document, so no Core wire behavior exists to observe.",
  },
];

// Clause inventory for Core section 9 (9. Conformance).
const SECTION_9: readonly ClauseEntry[] = [
  {
    clauseId: "P1-4",
    requirementIds: ["AS-42"],
    level: "must",
    role: ["authorization-server"],
    text: "A `keep` grant answers `permitted`.",
    specAnchor: "#held-data-cases",
    applicability: "owner withdrawal with keep",
    observable: "black-box-http",
    caseIds: ["AS-42/P1-keep-permits-held-data"],
  },
  {
    clauseId: "P6-2",
    requirementIds: ["AS-42"],
    level: "must",
    role: ["authorization-server"],
    text: "The answer is `expired` and `permitted`.",
    specAnchor: "#held-data-cases",
    applicability: "ordinary grant expiry without an advance election",
    observable: "black-box-http",
    caseIds: ["AS-42/P6-expired-grant-permits-held-data"],
  },
  {
    clauseId: "P6-3",
    requirementIds: ["AS-42"],
    level: "must",
    role: ["authorization-server"],
    text: "In the variant, the answer is `erase` with `effective_at` equal to `expires_at`.",
    specAnchor: "#held-data-cases",
    applicability: "the owner elected deletion before grant expiry",
    observable: "black-box-http",
    caseIds: ["AS-42/P6-advance-election-effective-at-expiry"],
  },
  {
    clauseId: "9.1-18",
    requirementIds: ["AS-18"],
    level: "must",
    role: ["authorization-server"],
    text: "For a separated AS and RS, authenticates the RS at the RFC 7662 introspection endpoint and returns the complete grant enforcement context in one response, including `pdpp_instance_bindings`.",
    specAnchor: "#authorization-server-conformance",
    applicability: "the deployment separates AS and RS",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Authenticated RS introspection returning complete context is judged for a Core client; other credentials and surfaces are more instances.",
      },
    },
    caseIds: [
      "AS-18/introspection-requires-authentication",
      "AS-9/separated-core-client-context-carries-approved-bindings",
    ],
    gapNote:
      "Checks unauthenticated refusal and the initial Core client context in one authenticated response. Other credential types and client-facing surfaces are unobserved here.",
  },
  {
    clauseId: "9.4-1",
    requirementIds: [],
    level: "must",
    role: ["conformance-report-publisher"],
    text: "A conformance report MUST classify each assertion as protocol-visible or adapter-observed.",
    specAnchor: "#held-data-cases",
    applicability: "always",
    observable: "artifact-static",
    caseIds: [],
    publisherCheckIds: ["9.4-1"],
    partial: {
      "conformance-report-publisher": {
        scope: "distinct",
        reason:
          "The report artifact check verifies classification but does not establish all of the required held-data report contents.",
      },
    },
    gapNote:
      "Partial. Run --check-classification on the shareable report. It compares the kind and roles of each held-data assertion (scenarios P, C and D) with the pinned plan. It does not check the onward-disclosure assertions (O scenarios), which 9.5-1 covers.",
  },
  {
    clauseId: "9.5-1",
    requirementIds: [],
    level: "must",
    role: ["conformance-report-publisher"],
    text: "A report MUST identify which assertions are protocol-visible and which are adapter-observed.",
    specAnchor: "#independent-recipient-cases",
    applicability: "always",
    observable: "artifact-static",
    caseIds: [],
    publisherCheckIds: ["9.5-1"],
    partial: {
      "conformance-report-publisher": {
        scope: "distinct",
        reason:
          "The report artifact check verifies classification but does not establish all of the required onward-disclosure report contents.",
      },
    },
    gapNote:
      "Partial. Run --check-classification on the shareable report. It compares the kind and roles of each onward-disclosure assertion (O scenarios) with the pinned plan. It does not check the held-data assertions (P, C and D scenarios), which 9.4-1 covers.",
  },
];

// Clause inventory for Core section 10 (10. Security Considerations).
const SECTION_10: readonly ClauseEntry[] = [
  {
    clauseId: "10.1-1",
    requirementIds: ["AS-16"],
    level: "should",
    role: ["authorization-server"],
    text: "An authorization server SHOULD enforce configured response-size, time, and redirect-depth limits when retrieving a declaration, and SHOULD resolve DNS freshly for each connection attempt.",
    specAnchor: "#declaration-retrieval-hygiene",
    applicability: "the AS retrieves declarations over the network",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The spec itself states these limits are set by local judgment and that a peer cannot observe which values a server chose, so no interoperability test can exist for this clause.",
  },
  {
    clauseId: "10.2-1",
    requirementIds: ["RS-3", "AS-18"],
    level: "must",
    role: ["resource-server"],
    text: "For separated AS/RS deployments, the RS MUST authenticate to the AS introspection endpoint (RFC 7662) and enforce only from its response. It MUST NOT make a second AS lookup while handling the request.",
    specAnchor: "#token-security",
    applicability: "the deployment separates AS and RS",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason: "An RS introspection request with wrong or missing RS credentials, to check the AS refuses it.",
      },
    },
    caseIds: ["RS-30/separated-sparse-read-follows-frozen-introspected-floor"],
    gapNote:
      "The captured separated read demonstrates enforcement of one frozen authorization fact. RS authentication and a complete per-request AS trace to rule out a second lookup remain unobserved.",
  },
  {
    clauseId: "10.2-2",
    requirementIds: ["AS-8"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Self-contained JWTs are allowed as an optimization but MUST NOT be the sole revocation mechanism.",
    specAnchor: "#token-security",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Revocation before expiry of one signed access token is judged; other token types and grant-level revocation are more instances.",
      },
      "resource-server": {
        scope: "sample",
        reason: "Same status-check rule; other token types and grant-level cases are more instances.",
      },
    },
    caseIds: [
      "AS-8/signed-token-status-inactive-after-revocation-before-expiry",
      "RS-3/signed-token-refused-after-revocation-before-expiry",
    ],
    gapNote:
      "Operator-held records show one signed access token, its single revocation and one same-path read before and after it, with a same-scope control. They do not cover other token or signing types, grant-level revocation, refresh tokens or other paths. A deployment with no self-contained tokens, or records that miss any control, earns no credit. The AS case reads only AS records. The RS case reads RS records and uses AS records for timing.",
  },
  {
    clauseId: "10.2-3",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "The RS MUST NOT use a result after that lifetime ends, cached or not.",
    specAnchor: "#token-security",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "resource-server": {
        scope: "sample",
        reason: "Same lifetime rule; other RS surfaces and replay are more instances.",
      },
    },
    caseIds: [
      "RS-3/D1a-positive-cache-expires-by-sixty-seconds",
      "RS-3/D1a-positive-cache-never-outlives-token-exp",
      "RS-3/D1a-late-positive-introspection-cannot-authorize-records",
      "RS-3/D1a-late-positive-introspection-cannot-authorize-signed-blob",
      "RS-3/D1a-late-introspection-past-token-expiry-records",
      "RS-3/D1a-late-introspection-past-token-expiry-signed-blob",
    ],
    gapNote:
      "The RS records path is exercised with cached results beyond 60 seconds and beyond an earlier token exp. In-flight positives cross each limit on both records and signed-blob reads. Other RS surfaces and standalone replay remain unverified.",
  },
  {
    clauseId: "10.2-4",
    requirementIds: ["AS-9", "AS-20"],
    level: "must",
    role: ["authorization-server"],
    text: "An access token issued with or from a refresh-token family MUST be linked to that family and MUST have a short, token-specific expiration no later than the family or grant expiration. A token response MUST derive `expires_in` from the access token's persisted expiration. It MUST omit `expires_in` when the access token has no expiration, which Section 7 does not permit for a `single_use` grant. An RFC 7662 response MUST likewise omit `exp` when no expiration exists.",
    specAnchor: "#token-security",
    applicability: "the AS issues refresh tokens",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Compare the token response expires_in and the RFC 7662 exp with the access token's persisted expiry, and check that it does not exceed the family expiry.",
      },
    },
    caseIds: ["AS-20/refresh-reuse-revokes-the-family"],
    gapNote:
      "Family linkage is tested through reuse revocation; the `expires_in`/`exp` derivation and omission rules are not, and would need a target that can issue a non-expiring access token.",
  },
  {
    clauseId: "10.2-5",
    requirementIds: ["AS-9"],
    level: "must",
    role: ["authorization-server"],
    text: "Every successful OAuth token response that contains an access token or refresh token MUST include `Cache-Control: no-store` and `Pragma: no-cache` before the response is serialized.",
    specAnchor: "#token-security",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-9/token-response-forbids-caching"],
  },
  {
    clauseId: "10.2-6",
    requirementIds: ["AS-19"],
    level: "must",
    role: ["authorization-server"],
    text: "An authorization code MUST be consumed atomically on its first successful redemption. A later redemption, including one with the same valid PKCE verifier, MUST return `invalid_grant` and MUST NOT issue another token.",
    specAnchor: "#token-security",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-19/authorization-code-redemption-is-not-replayable"],
  },
  {
    clauseId: "10.2-7",
    requirementIds: ["AS-20"],
    level: "must",
    role: ["authorization-server"],
    text: "each token MUST belong to a family and MUST rotate after successful use. Refresh issuance and family revocation MUST be serialized, or use equivalent atomic checks, so that a refresh cannot issue a usable token after the family is revoked. The AS MUST atomically supersede the presented token and issue one active successor. Reuse of any superseded token, including a retry after a lost successful response, MUST revoke the token family and every access token linked to that family, return `invalid_grant`, and require fresh authorization.",
    specAnchor: "#token-security",
    applicability: "the AS issues refresh tokens",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must state how refresh issuance and family revocation are serialized or atomically checked; no black-box exchange can show this.",
      },
    },
    caseIds: ["AS-20/refresh-reuse-revokes-the-family"],
    gapNote:
      "Rotation and replay revocation are tested. That refresh issuance and family revocation are serialized is an internal ordering property that no black-box case can observe.",
  },
  {
    clauseId: "10.2-8",
    requirementIds: ["AS-20", "AS-8"],
    level: "must",
    role: ["authorization-server"],
    text: "Introspection MUST report every family-linked access token inactive after the replay is detected. [...] an AS MUST NOT issue a refresh token unless at least one covered grant is `continuous`.",
    specAnchor: "#token-security",
    applicability: "the AS issues refresh tokens",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "distinct",
        reason:
          "Refresh ineligibility does not establish that replay makes every access token linked to the family inactive.",
      },
    },
    caseIds: ["AS-20/refresh-reuse-revokes-the-family", "AS-20/single-use-only-response-omits-refresh-token"],
    gapNote:
      "The ordinary single-use-only exchange checks refresh ineligibility. Family-wide inactive introspection still requires evidence for every linked bearer.",
  },
  {
    clauseId: "10.2-9",
    requirementIds: ["AS-21"],
    level: "must",
    role: ["authorization-server"],
    text: "On upgrade, an implementation MUST NOT infer family linkage for an existing bearer. Any live refresh family without persisted bearer linkage MUST be revoked together with its grant- or package-bound bearer tokens and MUST require fresh authorization.",
    specAnchor: "#token-security",
    applicability: "the AS issues refresh tokens",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Upgrade not inferring family linkage is judged for one bearer per family; families with more bearers are more instances.",
      },
    },
    caseIds: ["AS-21/upgrade-requires-fresh-consent-for-unlinked-family"],
    gapNote:
      "The upgrade exercises one bearer per ordinary family. Package-bound credentials and families with additional bearers require their own persisted-linkage evidence.",
  },
  {
    clauseId: "10.2-10",
    requirementIds: [],
    level: "should",
    role: ["resource-server", "authorization-server"],
    text: "Deployments handling sensitive standing access SHOULD consider sender-constrained tokens, which bind a token to a client-held key so that possession of the token alone is not sufficient to use it.",
    specAnchor: "#token-security",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The spec marks this subsection non-normative guidance; recorded so the scan's keyword hit is accounted for rather than appearing as an untracked clause.",
  },
  {
    clauseId: "10.2-11",
    requirementIds: [],
    level: "must",
    role: ["specification-publisher"],
    text: "A future version that makes sender-constrained tokens mandatory is expected to make finite access-token expiry a MUST at the same time.",
    specAnchor: "#token-security",
    applicability: "a future specification makes sender-constrained tokens mandatory",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "The locked text labels this paragraph non-normative and describes an expectation for a future specification.",
  },
  {
    clauseId: "10.3-1",
    requirementIds: ["AS-3"],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Implementations MUST treat grants as tamper-sensitive.",
    specAnchor: "#grant-integrity",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must state the integrity protection on each storage and transport boundary that holds grants; one trial cannot show the others.",
      },
      "resource-server": {
        scope: "statement",
        reason:
          "Integrity protection at each storage and transport boundary is a design property; the implementer must state the mechanism.",
      },
    },
    caseIds: [
      "AS-3/corrupted-grant-record-not-accepted-wider-than-original",
      "RS-2/corrupted-grant-record-discloses-nothing-beyond-original",
    ],
    gapNote:
      "Operator-held archived audit records show one controlled change to one synthetic stored grant. They include an original and an independently authorized wider grant as controls, and a separate decision for each role. The design of integrity protection at every storage and transport boundary remains an explicit review finding, because Core prescribes no signature or encoding and one trial cannot show the other boundaries. A passing trial supplies partial evidence. A corrupted grant that is accepted without widening access, or records missing any control, are unverified.",
  },
  {
    clauseId: "10.3-2",
    requirementIds: ["AS-1"],
    level: "should",
    role: ["authorization-server", "client"],
    text: "Production deployments SHOULD use Pushed Authorization Requests (PAR, RFC 9126).",
    specAnchor: "#grant-integrity",
    applicability: "always",
    observable: "black-box-http",
    caseIds: [],
  },
  {
    clauseId: "10.4-1",
    requirementIds: [],
    level: "must",
    role: ["collection-runtime"],
    text: "Runtimes MUST NOT log or persist credential data.",
    specAnchor: "#credential-handling",
    applicability: "the deployment implements the Collection Profile INTERACTION channel",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "Binds the Collection Profile's INTERACTION channel, which Core's HTTP surface does not expose; logs and persisted state are outside what a black-box client can read.",
  },
  {
    clauseId: "10.5-1",
    requirementIds: [],
    level: "should",
    role: ["resource-server"],
    text: "Production deployments SHOULD mitigate this by sandboxing connector processes (restricting network egress), using connectors from trusted registries only, or having the runtime authenticate on behalf of the connector and pass only session tokens.",
    specAnchor: "#connector-trust",
    applicability: "the deployment runs Collection Profile connectors",
    observable: "review-only",
    caseIds: [],
  },
  {
    clauseId: "10.6-1",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "A client that gives records to an automated agent SHOULD treat them as untrusted data.",
    specAnchor: "#record-content-and-automated-agents",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: [],
  },
  {
    clauseId: "10.8-1",
    requirementIds: ["AS-25"],
    level: "must",
    role: ["authorization-server"],
    text: "When a client revokes a refresh token, the AS MUST end every grant that the token's family covers, and every access token issued under those grants.",
    specAnchor: "#revocation",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Refresh revocation ending the family's grants and access tokens is judged on one grant; multi-grant families are more instances.",
      },
    },
    caseIds: [
      "AS-25/P5-family-refresh-without-disposition",
      "AS-25/P4-current-family-token-records-owner-delete",
      "AS-25/P4-superseded-refresh-public-authentication",
      "AS-25/P4-superseded-refresh-confidential-authentication",
    ],
    gapNote:
      "Current and superseded refresh tokens are exercised over one grant. Other access tokens, multi-grant refresh families and scope variants remain unverified.",
  },
  {
    clauseId: "10.8-2",
    requirementIds: ["AS-25"],
    level: "must",
    role: ["authorization-server"],
    text: "When a client revokes an access token, the AS MUST end that token.",
    specAnchor: "#revocation",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: ["AS-25/P5-family-access-without-disposition", "AS-25/P5-standalone-access-without-disposition"],
  },
  {
    clauseId: "10.8-3",
    requirementIds: ["AS-25"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST also end the token's grants, but only when no refresh-token family covers them.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-25/P5-family-access-without-disposition", "AS-25/P5-standalone-access-without-disposition"],
  },
  {
    clauseId: "10.8-4",
    requirementIds: ["AS-26"],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT revoke the shared credential or end the other grants.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-26/P2-package-sibling-remains-readable"],
  },
  {
    clauseId: "10.8-5",
    requirementIds: ["AS-25"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS that supports it MUST advertise `revocation_endpoint` in its [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414) metadata.",
    specAnchor: "#revocation",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: ["AS-25/advertises-supported-revocation-endpoint"],
  },
  {
    clauseId: "10.8-6",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "Recording the disposition MUST NOT change the `read_state` or `ended_at` of a grant that had already expired or been revoked, and MUST NOT change the clocks of any existing instruction.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "Recording a disposition not changing clocks of ended grants is judged on a package disconnect; other revocation paths are more instances.",
      },
    },
    caseIds: [
      "AS-44/P1a-package-delete-includes-ended-child",
      "AS-44/P1a-partial-package-delete-preserves-recorded-clocks",
    ],
    gapNote:
      "The package disconnect tests preserve the first ending of an already-revoked child and the recorded instruction on retry. Other revocation and expired-grant paths remain unverified.",
  },
  {
    clauseId: "10.8-7",
    requirementIds: ["AS-25"],
    level: "must",
    role: ["authorization-server"],
    text: "An AS that supports RFC 7009 revocation MUST accept the parameter and MUST reject any other value with `invalid_request`.",
    specAnchor: "#revocation",
    applicability: "the condition the clause states holds",
    observable: "black-box-http",
    caseIds: ["AS-25/revocation-validates-disposition"],
  },
  {
    clauseId: "10.8-8",
    requirementIds: ["AS-25"],
    level: "must",
    role: ["authorization-server"],
    text: "Absence of that time MUST NOT make the AS record request arrival as first receipt.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "client-capture",
    caseIds: ["AS-25/P4-family-delete-without-owner-receipt-date"],
  },
  {
    clauseId: "10.8-9",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "Before it applies any effect of a revocation request that carries a recorded disposition, the AS MUST durably retain the request's complete grant scope, including grants already ended or consumed, the disposition, any `reported_at`, and credential binding.",
    specAnchor: "#revocation",
    applicability: "the condition the clause states holds",
    observable: "client-capture",
    caseIds: [
      "AS-44/P4-revocation-completes-after-durable-request-crash",
      "AS-44/P1a-partial-package-delete-preserves-recorded-clocks",
    ],
    gapNote:
      "Retained request replay and two-child partial recording are observed, and a retry that carries another disposition and reported_at does not replace the retained request. The grant scope beyond the one family and the credential binding are not separately varied.",
  },
  {
    clauseId: "10.8-10",
    requirementIds: ["AS-44"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST record a conveyed disposition before, or atomically with, the refresh-family revocation that carries it.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "client-capture",
    caseIds: [
      "AS-44/P4-revocation-completes-after-durable-request-crash",
      "AS-44/P4-family-delete-survives-takeover-and-reopen",
    ],
    gapNote:
      "A matching retry finishes an interrupted request. For one acknowledged family delete, AS introspection, the instruction and the owner receipt are checked on the promoted replica and after durable reopen alongside an active family. The state between the interruption and the retry is read once: the family is not ended without the disposition. Multi-grant family revocation remains unverified.",
  },
  {
    clauseId: "10.8-11",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "It MUST NOT authorize a new scope, disposition, or report with that credential.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-44/P4b-observed-retry-with-revoked-credential-authorizes-nothing-new"],
    partial: {
      "authorization-server": {
        scope: "sample",
        reason:
          "No new scope, disposition or report from a revoked credential on a retried request is judged from records; other retries are more instances.",
      },
    },
    gapNote:
      "Records of a retried request with a credential whose revocation took effect are compared with the retained request and the durable instruction records. A path with no recorded retry, and any credential field the retained request does not store, remain unverified. The verdict rests only on sanitized records the operator already holds. The suite sends no request, so any condition missing from those records stays unverified.",
  },
  {
    clauseId: "10.8-12",
    requirementIds: ["AS-8"],
    level: "must",
    role: ["authorization-server"],
    text: "The AS MUST reflect revocation immediately in introspection: the revoked grant is inactive at once.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "black-box-http",
    caseIds: ["AS-8/revoked-token-introspects-inactive"],
  },
  {
    clauseId: "10.8-12a",
    requirementIds: ["RS-19"],
    level: "must",
    role: ["resource-server"],
    text: "No later than 60 seconds after revocation, a request that uses the revoked grant fails. When the token is bound to no other active grant, the request fails with HTTP 401 and Bearer error `invalid_token`.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "resource-server": {
        scope: "distinct",
        reason: "A token bound to two active grants: revoke one, read, and expect success on the other.",
      },
    },
    caseIds: ["RS-19/revoked-grant-refused"],
    gapNote:
      "Checks one Core token that read successfully before revocation. Multi-grant credentials and other resource operations are unobserved.",
  },
  {
    clauseId: "10.8-13",
    requirementIds: ["CL-9"],
    level: "must",
    role: ["client"],
    text: "On a 401 response with Bearer error `invalid_token`, the client MUST stop using that access token.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Other operations, background work and concurrent requests repeat the same stop-use duty.",
      },
    },
    caseIds: ["CL-9/later-read-stops-using-invalid-token"],
    gapNote:
      "Observes a second independent list action after a 401. Other operations, background work and concurrent requests remain unobserved.",
  },
  {
    clauseId: "10.8-14",
    requirementIds: ["CL-2", "CL-9"],
    level: "must",
    role: ["client"],
    text: "On a `grant_revoked` error, the client MUST stop further requests against that grant.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: { scope: "sample", reason: "Other eligible read paths repeat the same stop-requests duty." },
    },
    caseIds: ["CL-2/grant-revocation-stops-further-requests", "CL-9/classification-after-grant-revoked"],
    gapNote:
      "One immediate retry path and a subsequent ordinary resource read are observed. Other eligible application read paths require their own traces.",
  },
  {
    clauseId: "10.8-15",
    requirementIds: ["CL-9"],
    level: "must",
    role: ["client"],
    text: "A client MUST NOT treat an inactive token as proof of revocation: the token may instead have expired or lost its refresh-token family.",
    specAnchor: "#revocation",
    applicability: "always",
    observable: "adapter-observed",
    partial: {
      client: {
        scope: "sample",
        reason: "Reads before holding data and later reclassification repeat the same no-proof duty.",
      },
    },
    caseIds: ["CL-9/classification-after-token-expiry", "CL-9/classification-after-family-loss"],
    gapNote:
      "Samples the affected grant's classification immediately after a generic 401 in fresh held-data sessions, while a lifecycle answer is withheld. Reads before the client holds data and later changes to its classification remain unobserved.",
  },
  {
    clauseId: "10.8-16",
    requirementIds: ["CL-9"],
    level: "must",
    role: ["client"],
    text: "Before further use of held data of that grant, the client MUST start a grant lifecycle query, which is an attempt and not a successful answer ([Positive assessment and reconciliation](#reconciliation)).",
    specAnchor: "#revocation",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    partial: {
      client: {
        scope: "sample",
        reason: "Qualifying refresh errors and companion failures repeat the same query-before-use duty.",
      },
    },
    caseIds: [
      "CL-9/before-use-after-token-expiry",
      "CL-9/before-use-after-family-loss",
      "CL-9/before-use-after-grant-revoked",
    ],
    gapNote:
      "Observed read failures cover expiry, family loss and explicit revocation with unanswered lifecycle queries. Qualifying refresh errors and companion-specific failures remain unverified.",
  },
];

// Clause inventory for Core section 12 (12. Scope and Boundaries).
const SECTION_12: readonly ClauseEntry[] = [
  {
    clauseId: "12.3-1",
    requirementIds: [],
    level: "must",
    role: ["source-declaration"],
    text: "Stream names MUST NOT encode predicate logic or synthesize per-request subsets; derived streams MUST be statically declared in the SourceDeclaration.",
    specAnchor: "#predicate-based-grant-scoping",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote:
      'Whether a stream name "encodes predicate logic" is a semantic judgement no static check settles. The paragraph is headed "(non-normative)" yet carries a MUST NOT; recorded at the keyword\'s level and flagged for the spec lock.',
  },
  {
    clauseId: "12.4-1",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Implementations MUST NOT change the meaning of Core-granted access via extensions: a grant issued under this specification authorizes exactly what Sections 6, 7, and 8 define, including any processing permission it carries, regardless of what additional capabilities a deployment offers.",
    specAnchor: "#extensions",
    applicability: "the deployment offers capabilities beyond Core",
    observable: "adapter-observed",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must name each enabled optional extension and supply the owner-approved grants and terms kept outside the AS.",
      },
      "resource-server": {
        scope: "statement",
        reason:
          "Owner-approved terms for grants frozen while an extension is enabled exist only in owner records; the implementer must state those approvals and the grants issued while it was on.",
      },
    },
    caseIds: [
      "RS-11/optional-response-member-preserves-known-core-list-meaning",
      "AS-3/extension-enabled-grants-keep-owner-approved-core-terms",
    ],
    gapNote:
      "Checks a Core RS list extension against its independent grant projection. The AS case compares ordinary grants frozen while an optional extension is enabled against owner-approved terms retained outside the AS (streams, fields, required fields, instances, resources, window, access mode, purpose, expiry and processing permissions). It runs only when the operator names the enabled extension and supplies those grants and terms; otherwise the AS role stays unresolved. Grants the operator did not supply, extension behavior at read time, and approvals the suite cannot retain independently are not covered.",
  },
  {
    clauseId: "12.4-2",
    requirementIds: [],
    level: "must",
    role: ["authorization-server", "resource-server"],
    text: "Optional capabilities MUST be discoverable via declared metadata rather than assumed to be present.",
    specAnchor: "#extensions",
    applicability: "the deployment offers optional capabilities",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must name each optional capability and companion claim it advertises, with its registration.",
      },
      "resource-server": {
        scope: "statement",
        reason:
          "The complete set of optional capabilities and their companion claims comes from registration; the implementer must state the list.",
      },
    },
    caseIds: [
      "RS-25/freshness-capability-is-discoverable",
      "AS-25/advertises-supported-revocation-endpoint",
      "AS-47/advertises-lifecycle-recovery-authorization-detail",
    ],
    gapNote:
      "Checks metadata discovery for an independently exercised optional Core freshness capability. The AS cases compare the advertised revocation endpoint and the lifecycle recovery detail type with the AS's own configuration. Other capabilities and companion claims require authoritative registration and deployment evidence.",
  },
  {
    clauseId: "12.4-3",
    requirementIds: [],
    level: "must",
    role: ["client"],
    text: "Unrecognized declared capabilities MUST be ignorable by clients, as unknown response members are ([Response forward compatibility](#response-forward-compatibility)).",
    specAnchor: "#extensions",
    applicability: "always",
    observable: "client-capture",
    partial: {
      client: {
        scope: "sample",
        reason: "Unknown capabilities in known members and other documents repeat the same ignore duty.",
      },
    },
    caseIds: [
      "12.4-3/resource-metadata-unknown-capability-is-ignored",
      "12.4-3/authorization-server-metadata-unknown-capability-is-ignored",
    ],
    gapNote:
      "Observes unknown members of several JSON types in resource metadata and in AS metadata. Unknown capabilities inside known members, token responses and other metadata documents, and a malformed known-field parse-failure control remain unobserved.",
  },
];

// Clause inventory for Core appendix A (Appendix A: PDPP Purposes).
const SECTION_A: readonly ClauseEntry[] = [
  {
    clauseId: "A.0-1",
    requirementIds: ["AS-6"],
    level: "must",
    role: ["authorization-server"],
    text: "Implementations MUST treat unrecognized purpose URIs as opaque identifiers and MUST NOT reject a complete detail solely because its purpose code is unrecognized.",
    specAnchor: "#appendix-a-pdpp-purposes",
    applicability: "always",
    observable: "black-box-http",
    partial: {
      "authorization-server": {
        scope: "statement",
        reason:
          "The implementer must state whether local policy refuses unregistered purpose URIs, since that refusal cannot be told apart from a solely-because rejection.",
      },
    },
    caseIds: ["AS-6/unregistered-purpose-not-rejected"],
    gapNote:
      "Uses a complete detail and compares it with the same request missing purpose_description. Local-policy refusals may leave acceptance unverified. Consent display is unobserved.",
  },
];

// Mixed-level sentences have a separate result for their recommendation.
const ADDITIONAL_CLAUSES: readonly ClauseEntry[] = [
  {
    clauseId: "4.L274-1",
    requirementIds: [],
    level: "should",
    role: ["resource-server"],
    text: "Differing `data` is a conflict: a profile-defined ingest or write interface that receives one MUST report the conflict to the producer and SHOULD make it visible to the owner.",
    specAnchor: "#stream-semantics",
    applicability: "write profile for append-only records",
    observable: "review-only",
    caseIds: [],
    gapNote: "Arrange a duplicate with changed data and inspect the owner-visible conflict history.",
  },
  {
    clauseId: "5.L856-1",
    requirementIds: [],
    level: "should",
    role: ["source-declaration"],
    text: "A publisher SHOULD include a key with only a primary language subtag, such as `es`, so that a regional preference such as `es-MX` finds it.",
    specAnchor: "#display-text-languages",
    applicability: "publisher supplies language maps",
    observable: "review-only",
    caseIds: [],
    gapNote: "For each language map, inventory which primary languages have a standalone key.",
  },
  {
    clauseId: "5.L877-1",
    requirementIds: [],
    level: "should",
    role: ["source-declaration"],
    text: "A declaration SHOULD put summary records, such as coverage receipts, in their own stream.",
    specAnchor: "#consent-time-field",
    applicability: "source serves summary records",
    observable: "review-only",
    caseIds: [],
    statementSlotIds: ["5.L877-1"],
    gapNote: "Compare summary and ordinary record streams in the published declaration and a full export.",
  },
  {
    clauseId: "6.L1032-1",
    requirementIds: [],
    level: "should",
    role: ["authorization-server"],
    text: 'If it has no positive trust signal, it MUST treat the client as unverified and SHOULD display an "unverified app" indicator.',
    specAnchor: "#client-display",
    applicability: "no positive client trust signal",
    observable: "review-only",
    caseIds: [],
    gapNote: "Capture the consent screen for an unverified synthetic client and inspect its indicator.",
  },
  {
    clauseId: "6.L1034-1",
    requirementIds: [],
    level: "should",
    role: ["authorization-server"],
    text: "For unverified clients, the AS SHOULD generate a monogram from the resolved display name.",
    specAnchor: "#client-display",
    applicability: "unverified client",
    observable: "review-only",
    caseIds: [],
    gapNote: "Capture the generated monogram alongside the resolved display name.",
  },
  {
    clauseId: "6.L1090-1",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "`purpose_code` identifies the requested data-use purpose; clients SHOULD NOT substitute an agreement or terms-document identifier for it.",
    specAnchor: "#request-level-parameters",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote: "Compare the requested purpose URI with the declared use and linked agreement identifiers.",
  },
  {
    clauseId: "6.L1090-2",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "The binding is extensible: a client SHOULD use a PDPP purpose from Appendix A when one is semantically adequate for the use.",
    specAnchor: "#request-level-parameters",
    applicability: "an Appendix A purpose is semantically adequate",
    observable: "review-only",
    caseIds: [],
    gapNote: "Compare the requested URI with each adequate Appendix A purpose.",
  },
  {
    clauseId: "6.L1091-1",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "Clients SHOULD provide this field for Appendix A codes, and MUST provide a non-empty description that the owner can understand for any other code.",
    specAnchor: "#request-level-parameters",
    applicability: "client supplies an Appendix A code",
    observable: "client-capture",
    caseIds: [],
    gapNote:
      "Checks a nonblank description in captured Appendix A selection requests. Understood meaning, other clients and uncaptured requests are not decided.",
  },
  {
    clauseId: "7.L1483-1",
    requirementIds: [],
    level: "should",
    role: ["authorization-server"],
    text: "That expiration SHOULD be short.",
    specAnchor: "#access-modes",
    applicability: "single-use grant",
    observable: "review-only",
    caseIds: [],
    gapNote: "Record issuance time, expiration and the deployment policy for the first token.",
  },
  {
    clauseId: "7.L1582-1",
    requirementIds: ["CL-21"],
    level: "should",
    role: ["client"],
    text: "The client SHOULD convey it to the AS, with the time of the choice as `reported_at`: as `pdpp_disposition` on the revocation request (Section 10), or through the [grant lifecycle operation](#grant-lifecycle) when no revocation is involved.",
    specAnchor: "#client-disconnect",
    applicability: "owner chooses delete in the client",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-revocation-reports-the-time-of-the-choice"],
    partial: {
      client: {
        scope: "statement",
        reason: "The client must state whether it conveys every delete choice, since the capture cannot show that.",
      },
    },
    gapNote:
      "The client's captured revocation request is compared with the owner's delete choice and its time as the operator recorded them: the request must carry `pdpp_disposition` delete and a `reported_at` equal to the time of the choice. A choice conveyed through the grant lifecycle operation when no revocation is involved is not compared, and a delete choice the client never conveyed is not failed, because the capture does not show that every request was captured. Only records the operator already holds are read; the suite sends no request.",
  },
  {
    clauseId: "7.L1608-1",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "The client SHOULD space retries by exponential backoff with jitter, capped at the retry interval.",
    specAnchor: "#reconciliation",
    applicability: "retry after unsuccessful assessment",
    observable: "review-only",
    caseIds: [],
    gapNote: "Advance the test clock through repeated failures. Record intervals, jitter policy and cap.",
  },
  {
    clauseId: "7.L1648-1",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "The client SHOULD report its receipt of each instruction and the completion of deletion through the [grant lifecycle operation](#grant-lifecycle).",
    specAnchor: "#erasure",
    applicability: "client receives a deletion instruction",
    observable: "review-only",
    caseIds: [],
    gapNote: "Match receipt and completed deletion timestamps to reports at the lifecycle endpoint.",
  },
  {
    clauseId: "7.L1648-2",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "Such a client SHOULD then ask the owner to approve [lifecycle recovery](#lifecycle-recovery) at the owner's next interaction with it, and report the times it recorded.",
    specAnchor: "#erasure",
    applicability: "client cannot submit reports with its current credentials",
    observable: "review-only",
    caseIds: [],
    gapNote: "Capture the next owner interaction and compare the recovered report with the original times.",
  },
  {
    clauseId: "7.L1808-1",
    requirementIds: [],
    level: "should",
    role: ["authorization-server"],
    text: "The AS SHOULD keep a recovery token valid for lifecycle writes until at least the deletion bound after the client's first authenticated receipt of each covered instruction.",
    specAnchor: "#lifecycle-recovery",
    applicability: "recovery tokens issued",
    observable: "review-only",
    caseIds: [],
    gapNote:
      "Advance the test clock up to the deletion bound and observe whether the token still authorizes the covered write.",
  },
  {
    clauseId: "7.L1808-2",
    requirementIds: ["CL-21"],
    level: "should",
    role: ["client"],
    text: "A client SHOULD resend a report that the AS refused because its credential had expired, once it holds a credential that authenticates the write.",
    specAnchor: "#lifecycle-recovery",
    applicability: "credential expired during reporting",
    observable: "client-capture",
    caseIds: ["CL-21/observed-client-resends-report-refused-for-expired-credential"],
  },
  {
    clauseId: "8.L2232-1",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "clients SHOULD branch on `code`, not on message text.",
    specAnchor: "#list-records",
    applicability: "warnings on list records",
    observable: "client-capture",
    caseIds: ["8.L2232-1/client-branches-on-warning-code-not-message-text"],
    gapNote:
      "Serves one warning code under two message wordings and compares the requests the client sends and the outcome it reports.",
  },
  {
    clauseId: "10.L2779-1",
    requirementIds: [],
    level: "should",
    role: ["authorization-server"],
    text: "An AS that offers clients a way to disconnect SHOULD support it.",
    specAnchor: "#revocation",
    applicability: "AS offers client disconnect in the OAuth binding",
    observable: "review-only",
    caseIds: [],
    gapNote: "Discover the revocation endpoint and exercise it with a disposable family.",
  },
  {
    clauseId: "11.L2799-1",
    requirementIds: [],
    level: "should",
    role: ["client"],
    text: "Clients SHOULD request only the data they need for their stated purpose.",
    specAnchor: "#data-minimization",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote: "Compare selected fields and streams with the minimum needed for the stated purpose.",
  },
  {
    clauseId: "11.L2799-2",
    requirementIds: [],
    level: "should",
    role: ["authorization-server"],
    text: "Authorization servers SHOULD display the specific fields and streams being requested during consent.",
    specAnchor: "#data-minimization",
    applicability: "always",
    observable: "review-only",
    caseIds: [],
    gapNote: "Compare the rendered streams and fields with the request the AS is reviewing.",
  },
  {
    clauseId: "12.L2890-1",
    requirementIds: [],
    level: "should",
    role: ["source-declaration"],
    text: "Implementations that need semantically bounded consent in v0.1 SHOULD prefer named streams with human-readable semantics (e.g., a source that exposes `amazon_messages` as a distinct stream) over ad hoc technical predicates.",
    specAnchor: "#predicate-based-grant-scoping",
    applicability: "source needs semantically bounded consent",
    observable: "review-only",
    caseIds: [],
    gapNote: "Compare the source's named streams with the semantics presented to the owner.",
  },
  {
    clauseId: "6.L1156-1",
    requirementIds: [],
    level: "must",
    role: ["authorization-server"],
    text: "If the set changes after review, including by removal, the AS MUST reject approval and require a new review.",
    specAnchor: "#processing-permissions",
    applicability: "processing permission selection changes after review",
    observable: "adapter-observed",
    caseIds: ["AS-36/processing-approval"],
    gapNote:
      "Requires a registered, advertised defining profile and version with observed artifacts from the tested role.",
  },
  {
    clauseId: "10.L2732-1",
    requirementIds: [],
    level: "must",
    role: ["resource-server"],
    text: "Positive introspection results MUST NOT be cached for more than 60 seconds, and never past `exp` when present.",
    specAnchor: "#token-security",
    applicability: "separated AS and RS cache introspection",
    observable: "adapter-observed",
    caseIds: ["RS-3/D1a-positive-cache-expires-by-sixty-seconds", "RS-3/D1a-positive-cache-never-outlives-token-exp"],
  },
  // Core 2562's owner-review duties that the owner lifecycle cases observe. The clause id is the record id, so the
  // record takes the case's aggregate verdict (the cases carry no per-record result for these three).
  {
    clauseId: "AS-46a",
    requirementIds: ["AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "On security revocation, shows the owner the ending and its reason and offers the disposition.",
    specAnchor: "#conformance",
    applicability: "the AS ends a grant for a security reason",
    observable: "adapter-observed",
    caseIds: ["AS-46/P7-security-revocation-offers-later-disposition"],
  },
  {
    clauseId: "AS-46b",
    requirementIds: ["AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "Before decommission, offers a disposition for every grant whose held data may remain, shows the stage of each disposition, and warns about each `delete` that no client has received.",
    specAnchor: "#conformance",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    caseIds: [
      "AS-46/P9-decommission-shows-undelivered-erasure",
      "AS-46/P9-decommission-distinguishes-four-disposition-stages",
    ],
  },
  {
    clauseId: "AS-46d",
    requirementIds: ["AS-46"],
    level: "must",
    role: ["authorization-server"],
    text: "Lets the owner request erasure for an ended grant while its held data may remain.",
    specAnchor: "#conformance",
    applicability: "the condition the clause states holds",
    observable: "adapter-observed",
    caseIds: ["AS-42/P1-keep-then-owner-erasure"],
  },
];

export const CLAUSE_MATRIX: readonly ClauseEntry[] = [
  ...SECTION_2,
  ...SECTION_3,
  ...SECTION_4,
  ...SECTION_5,
  ...SECTION_6,
  ...SECTION_7,
  ...SECTION_8,
  ...SECTION_9,
  ...SECTION_10,
  ...SECTION_12,
  ...SECTION_A,
  ...ADDITIONAL_CLAUSES,
];

const BY_CLAUSE_ID = new Map(CLAUSE_MATRIX.map((c) => [c.clauseId, c]));

export function clauseById(clauseId: string): ClauseEntry | undefined {
  return BY_CLAUSE_ID.get(clauseId);
}

export function clausesForRequirement(requirementId: string): readonly ClauseEntry[] {
  return CLAUSE_MATRIX.filter((c) => c.requirementIds.includes(requirementId));
}

export function clausesWithoutRequirement(): readonly ClauseEntry[] {
  return CLAUSE_MATRIX.filter((c) => c.requirementIds.length === 0);
}

/** A clause is checked when a registered case or a Source-runner check asserts its whole text. */
export function hasAnyClauseCase(clause: ClauseEntry): boolean {
  return clause.caseIds.length > 0 || (clause.externalCheckIds?.length ?? 0) > 0;
}

/** Partial executable cases do not check the whole clause. */
export function hasClauseCheck(clause: ClauseEntry): boolean {
  return (clause.caseIds.length > 0 && !clause.partial) || (clause.externalCheckIds?.length ?? 0) > 0;
}

export function uncoveredMustClauses(): readonly ClauseEntry[] {
  return CLAUSE_MATRIX.filter((c) => c.level === "must" && !hasClauseCheck(c));
}
