// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the client self-test says about every client record of the catalog: one row each, in exactly one bucket.
//
//   peer-pass      a case that judges the client from what the suite's own peer saw or served passes it on the reference
//                  client, and a seeded fault fails it. This is the only count that says what a product could earn today.
//   oracle-pass    the same, but a case that decides the record reads the client's own account (its stored copy, its
//                  held-data model, the ids it says it read). It checks the suite's oracle against the suite's own
//                  stand-in. A product cannot earn it until the contract can observe that account at the peer.
//   tested-fail    a case decides the record and the client fails it (never on the conforming reference client)
//   statement-only the catalog's method for the record is a signed statement, so its verdict comes from the product's
//                  signed answers and no suite case joins it; the basis says why a case cannot stand in for it
//   out-of-role    the rule does not apply to the reference client or grants no duty to test; the reason says which, and
//                  for a permission names the duty that governs it and a case that a seeded fault fails
//   not-yet-tested the rule binds the reference client and no check shows it able to fail; the row names what is missing
//
// The dispositions below are the only hand-written part. `classifyClientRecords` reads the assessment and refuses to
// let a record sit in no bucket, in two, or in the wrong one (a disposition on a record that has a verdict).

import type { AssessmentReport } from "../report/result.ts";
import { casesOfRecords, type CaseReads } from "./self-test-client-measure.ts";
import { STATEMENT_REASONS } from "./self-test-client-statements.ts";

export type ClientBucket =
  | "peer-pass"
  | "oracle-pass"
  | "tested-fail"
  | "statement-only"
  | "out-of-role"
  | "not-yet-tested";

export interface ClientDisposition {
  readonly bucket: "not-yet-tested" | "out-of-role";
  readonly basis: string;
  /** For a permission: the duty record that governs it. */
  readonly governedBy?: readonly string[];
  /** For a permission: a case that fails when the governing duty is broken. */
  readonly failableBy?: string;
}

/** What the tables rest on, measured now: the records a seeded fault fails, and what each case read. */
export interface ClientEvidence {
  readonly caseBasis: ReadonlyMap<string, CaseReads>;
  readonly faultCovered: ReadonlySet<string>;
  /** Permissions whose named case was run alone under a seeded fault and failed a governing duty. */
  readonly governingFailed: ReadonlySet<string>;
}

export interface ClientRecordRow {
  readonly id: string;
  readonly bucket: ClientBucket;
  readonly verdict: string;
  readonly cases: readonly string[];
  readonly basis: string;
  readonly governedBy: readonly string[];
  readonly failableBy: string;
}

const noAssertionOrProof =
  "The reference client authenticates with a client secret and holds no key-bound token, so a JWT assertion or a proof of possession is never sent. The rule binds a client that does; a second reference client that does is the next package.";

const permission = (basis: string, governedBy: readonly string[], failableBy: string): ClientDisposition => ({
  bucket: "out-of-role",
  basis: `A permission: it grants a freedom and no duty to test. ${basis}`,
  governedBy,
  failableBy,
});

const missing = (basis: string): ClientDisposition => ({ bucket: "not-yet-tested", basis });

/** Records whose catalog method is not a signed statement and which carry no verdict on the reference client. */
export const CLIENT_DISPOSITIONS: Readonly<Record<string, ClientDisposition>> = {
  // Permissions: no duty to test; each names the duty that bounds it and a case that can fail that duty.
  "4.7-33": permission(
    "It lets a client apply its own policy to absent or invalid evidence; the bounds are 4.7-9, 4.7-10 and 4.7-12.",
    ["4.7-9", "4.7-10", "4.7-12"],
    "4.7-10/delivered-evidence-is-not-verification"
  ),
  "7-1333-2": permission(
    "A request with several details is allowed; each detail must still meet its own rule.",
    ["7.22-2"],
    "CL-21/observed-client-recovery-request-carries-only-the-recovery-detail"
  ),
  "7-1483-6": permission(
    "Reusing the token inside its window is allowed; the client duty that ends use is to stop on invalid_token (S10-revocation-21), beside the AS duty 7.8-3.",
    ["S10-revocation-21"],
    "CL-9/later-read-stops-using-invalid-token"
  ),
  "7-1597-2": permission(
    "Continuing use while the AS is unreachable is allowed; the bound is the first-use and reconciliation duty.",
    ["7-1597-0", "7-1599-0"],
    "CL-20/first-use-requires-a-positive-assessment"
  ),
  "7-1608-9": permission(
    "Waiting as `Retry-After` says is allowed in place of the retry interval; the bound is the retry duty.",
    ["7.17-8", "7-1608-5"],
    "CL-21/C1a-retry-unanswered-query"
  ),
  "7-1698-3": permission(
    "A confidential client may name several grants in one query; a public client must name one (7.21-3).",
    ["7.21-3"],
    "CL-21/observed-client-names-grants-as-lifecycle-requires"
  ),
  "7-1713-4": permission(
    "Omitting the token is allowed for the client that authenticates; the duty is the authentication of 7.21-7.",
    ["7.21-7"],
    "CL-21/observed-client-authentication-and-assertions"
  ),
  "7-1804-0": permission(
    "A recovery request may carry one lifecycle detail; the duty is that it carries only that detail (7.22-2).",
    ["7.22-2", "7.22-2b"],
    "CL-21/observed-client-recovery-request-carries-only-the-recovery-detail"
  ),
  "8.16-5": permission(
    "Keeping unknown identifiers is allowed; the duty is that they never break parsing (8.16-4).",
    ["8.16-4"],
    "CL-7/unknown-error-identifiers-do-not-break-parser"
  ),
  "S10-revocation-11": permission(
    "Sending the owner's disposition on revocation is allowed; the duty that governs a revocation is 7.8-3 and 7.L1582-1.",
    ["7-1569-2"],
    "CL-21/observed-client-revocation-conveys-the-owner-choice"
  ),
  "S10-revocation-14": permission(
    "Sending the time of the choice is allowed; the duty that governs it is 7.L1582-1.",
    ["7.L1582-1"],
    "CL-21/observed-client-revocation-reports-the-time-of-the-choice"
  ),
  // Conditions the case text states as exemptions: nothing for a client in that state to do.
  "CL-8c": {
    bucket: "out-of-role",
    basis:
      "States that a client with no provenance-dependent policy has nothing to check; the duty it exempts is CL-8a, and CL-8/reads-source-kind-from-grant fails a client that depends on source kind and does not read it.",
    governedBy: ["CL-8a", "CL-8b"],
    failableBy: "CL-8/reads-source-kind-from-grant",
  },
  "CL-15c": {
    bucket: "out-of-role",
    basis:
      "Limits the reach of the extension rule: profile-defined objects are parsed by their profiles. The duty it bounds is CL-15a and CL-15b.",
    governedBy: ["CL-15a", "CL-15b"],
    failableBy: "CL-15/ignores-list-and-record-response-extensions",
  },
  "C1-2": {
    bucket: "out-of-role",
    basis:
      "States that no attempt is required while no held data remains; the duty it bounds is C1-1, and C1-3 and C1-4 fail a client that stops attempting after it holds data again.",
    governedBy: ["C1-1", "C1-3", "C1-4"],
    failableBy: "CL-21/C1-reacquisition-restarts-attempts-before-use",
  },
  "C1-5": {
    bucket: "out-of-role",
    basis:
      "States that a voluntary lifecycle query does not fail the case; it is a scoring rule of C1-1, not a client duty.",
    governedBy: ["C1-1"],
    failableBy: "CL-21/C1-reconciliation-while-holding",
  },
  // A rule that applies only to a client that does something the reference client does not. Each case that would decide
  // one of these is not run, because the condition it reads never occurs.
  "7.21-8": { bucket: "out-of-role", basis: noAssertionOrProof },
  "7.21-12": { bucket: "out-of-role", basis: noAssertionOrProof },
  "7.21-13": { bucket: "out-of-role", basis: noAssertionOrProof },
  "7-1715-0": { bucket: "out-of-role", basis: noAssertionOrProof },
  "7-1715-0b": { bucket: "out-of-role", basis: noAssertionOrProof },
  // Rules that bind the reference client and that no check shows able to fail.
  "7.21-7": missing(
    "The reference client is confidential and authenticates with client_secret_basic, so the rule binds it, and the peer's log shows the method. The case that decides it also needs an assertion facet the reference client never produces, so it is not run and the rule has no verdict."
  ),
  "7.21-3": missing(
    "A public client names the grant once. The reference client registers as one confidential client, so the case finds no public-client request and is not run; the contract has no way yet to register a second client of the other type."
  ),
  "7.21-4": missing(
    "A public client names the grant once. The reference client registers as one confidential client, so the case finds no public-client request and is not run; the contract has no way yet to register a second client of the other type."
  ),
  "6.6-4": missing(
    "The rule binds a request that carries the AI training processing permission. The reference client requests none, so the case that reads such a request has nothing to read; a reference client option that requests it makes the rule decidable."
  ),
  "O9a-2": missing(
    "The case for it ends in an error: it needs a registered processing profile to define the exception, and none is published (Core 2660, 2682), so the exception cannot be exercised."
  ),
  "4.7-35": missing(
    "Needs two reads of one record under a pinned profile, one verified and one with a changed covered value, with the client's decision on each."
  ),
  "6.R1057-2": missing(
    "Needs a request that carries retention or access-mode terms with an unambiguous equivalent wording, read from the peer."
  ),
  "6.L1091-1": missing("Needs a request that used an Appendix A purpose code, read from the peer."),
  "7-1569-2": missing(
    "Needs the reference client to disconnect a grant, and the owner's recorded choice, so the revocation request can be read from the peer."
  ),
  "7.L1582-1": missing(
    "Needs the reference client to disconnect a grant, and the owner's recorded choice, so the revocation request can be read from the peer."
  ),
  "7.L1808-2": missing("Needs a report the AS refused for an expired credential, and the client's later resend."),
  "7.18-10": missing("Needs independent acknowledgement, forwarding and AS record changes, with deadline readback."),
  "8.11-1": missing("Needs the client's claims under contrasting freshness of the same query."),
  "8.L2247d": missing("Needs a new changes_since context after a change of stream, filter, sort or limit."),
  "7.24-4": missing(
    "One observation is made (an invalid retention duration is treated as due); the record also needs the valid ceiling and the expiry action on stored records."
  ),
  "CL-3a": missing(
    "One observation is made (the cursor is forwarded byte for byte); the record also needs an independent checkpoint and the separation of the two token spaces."
  ),
  "CL-6a": missing(
    "One observation is made (an invalid duration is treated as due); the record also needs the valid ceiling and the expiry action."
  ),
  "CL-16c": missing(
    "One observation is made (a reference with no definition is not retrieved); treating an absent local reference as absent is a separate observation."
  ),
};

function clientRows(assessment: AssessmentReport) {
  return assessment.records.filter((row) => row.record.role === "client");
}

const UNFAULTED_BASIS =
  "The reference client passes the case, but no seeded fault that breaks only this duty turns the record to a fail, so the check is not shown able to fail.";

const NO_GOVERNING_CHECK =
  "Its governing duty has no case that a seeded fault fails, so nothing shows the duty it rests on is checked.";

const ownAccountBasis = (reads: readonly string[]) =>
  `A case that decides it reads the client's own account (${reads.join(", ")}). A check of the suite's oracle on its stand-in; a product cannot earn it until the contract can observe that account at the peer.`;

function passBasis(cases: readonly string[], evidence: ClientEvidence): { bucket: "oracle-pass" | "peer-pass"; basis: string } {
  const reads = new Set<string>();
  for (const caseId of cases) {
    const measured = evidence.caseBasis.get(caseId);
    if (!measured) {
      throw new Error(`No measured basis for case ${caseId}.`);
    }
    for (const read of measured.reads) {
      reads.add(read);
    }
  }
  return reads.size > 0
    ? { bucket: "oracle-pass", basis: ownAccountBasis([...reads].toSorted()) }
    : { bucket: "peer-pass", basis: "" };
}

/**
 * One row per client record. A record passes (peer-pass or oracle-pass) only when a case decides it, the reference client
 * passes it, and a seeded fault that breaks only this duty fails it. Throws on a record in no bucket, or on a
 * disposition that contradicts a verdict.
 */
export function classifyClientRecords(assessment: AssessmentReport, evidence: ClientEvidence): ClientRecordRow[] {
  const rows: ClientRecordRow[] = [];
  const named = new Set<string>();
  const casesOf = casesOfRecords(assessment);
  for (const row of clientRows(assessment)) {
    const { id, evidenceMethod } = row.record;
    const disposition = CLIENT_DISPOSITIONS[id];
    if (disposition) {
      named.add(id);
    }
    const verdict = row.state === "selected" ? row.verdict : row.state;
    const cases = casesOf.get(id) ?? [];
    const base = { id, cases, governedBy: disposition?.governedBy ?? [], failableBy: disposition?.failableBy ?? "" };
    if (row.state === "selected" && (row.verdict === "pass" || row.verdict === "fail")) {
      if (disposition) {
        throw new Error(`${id} has a ${row.verdict} verdict and also a disposition; remove the disposition.`);
      }
      if (row.verdict === "fail") {
        rows.push({ ...base, bucket: "tested-fail", verdict, basis: "" });
      } else if (evidence.faultCovered.has(id)) {
        rows.push({ ...base, ...passBasis(cases, evidence), verdict });
      } else {
        rows.push({ ...base, bucket: "not-yet-tested", verdict, basis: UNFAULTED_BASIS });
      }
    } else if (disposition) {
      rows.push({ ...base, bucket: disposition.bucket, verdict, basis: disposition.basis });
    } else if (evidenceMethod === "signed-statement") {
      const reason = STATEMENT_REASONS[id];
      if (!reason) {
        throw new Error(`${id} is statement-only and has no reason of its own in self-test-client-statements.ts.`);
      }
      rows.push({ ...base, bucket: "statement-only", verdict, basis: reason });
    } else {
      throw new Error(`${id} (${verdict}, ${evidenceMethod}) is in no bucket: give it a disposition.`);
    }
  }
  const unknown = Object.keys(CLIENT_DISPOSITIONS).filter((id) => !named.has(id));
  if (unknown.length) {
    throw new Error(`Dispositions name records that are not client records of this catalog: ${unknown.join(", ")}.`);
  }
  return withGoverningChecks(rows, evidence);
}

/**
 * A permission is out of role only when the case named for it, run alone, is failed by a seeded fault that breaks a
 * governing duty (`evidence.governingFailed`, measured by the test). Otherwise nothing shows the duty is checked, and the
 * permission is not yet tested.
 */
function withGoverningChecks(rows: ClientRecordRow[], evidence: ClientEvidence): ClientRecordRow[] {
  return rows.map((row) => {
    if (row.bucket !== "out-of-role" || row.governedBy.length === 0 || evidence.governingFailed.has(row.id)) {
      return row;
    }
    return { ...row, bucket: "not-yet-tested", basis: `${row.basis} ${NO_GOVERNING_CHECK}` };
  });
}

export function countClientBuckets(rows: readonly ClientRecordRow[]): Record<ClientBucket, number> {
  const counts: Record<ClientBucket, number> = {
    "peer-pass": 0,
    "oracle-pass": 0,
    "tested-fail": 0,
    "statement-only": 0,
    "out-of-role": 0,
    "not-yet-tested": 0,
  };
  for (const row of rows) {
    counts[row.bucket] += 1;
  }
  return counts;
}

export const CLIENT_RESULT_COLUMNS = ["record", "bucket", "verdict", "cases", "governed_by", "failable_by", "basis"] as const;

export function clientResultsTsv(rows: readonly ClientRecordRow[]): string {
  const cell = (text: string) => text.replace(/[\t\n]+/g, " ");
  const lines = rows.map((row) =>
    [row.id, row.bucket, row.verdict, row.cases.join(" "), row.governedBy.join(" "), row.failableBy, row.basis]
      .map(cell)
      .join("\t")
  );
  return `${[CLIENT_RESULT_COLUMNS.join("\t"), ...lines].join("\n")}\n`;
}
