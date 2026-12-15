// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the publisher and collection-runtime reference targets say about every record of those six roles
// (profile publisher, conformance-report publisher, collection runtime, specification publisher, registry maintainer,
// declaration publisher): one row each, in exactly one bucket. The buckets are the ones the client self-test uses.
//
//   tested-pass    a check decides the record, the conforming reference passes it, and a seeded fault fails it
//   tested-fail    a check decides the record and the conforming reference fails it (never expected)
//   statement-only the catalog's method is a signed statement and no check decides it
//   out-of-role    a permission: it grants a freedom and no duty to test; the row names the governing duty and a fault
//                  that fails that duty
//   not-yet-tested the rule binds the reference and no observation decides it yet; the row names what is missing
//
// The dispositions below are the only hand-written part. `classifyPublisherRecords` reads the observations of every
// reference and refuses a record in no bucket, in two, or in the wrong one (a disposition on a record that has a
// verdict, other than the named incomplete ones).

import type { RequirementRecord } from "../requirements/catalog.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import { SOURCE_SIGNED_STATEMENT_DUTIES } from "../source/family-statements.ts";
import type { ExpectedDocument } from "./run.ts";

export type PublisherBucket = "tested-pass" | "tested-fail" | "statement-only" | "out-of-role" | "not-yet-tested";

export const PUBLISHER_ROLES = [
  "profile-publisher",
  "conformance-report-publisher",
  "collection-runtime",
  "specification-publisher",
  "registry-maintainer",
  "declaration-publisher",
] as const;

export interface PublisherDisposition {
  readonly basis: string;
  readonly bucket: Exclude<PublisherBucket, "tested-pass" | "tested-fail" | "statement-only">;
  /** For a permission: a seeded fault (`target/name`) that fails the governing duty. */
  readonly failableBy?: string;
  /** For a permission: the duty records that govern it. */
  readonly governedBy?: readonly string[];
}

export interface PublisherRecordRow {
  readonly basis: string;
  readonly bucket: PublisherBucket;
  readonly checks: readonly string[];
  readonly failableBy: string;
  readonly faults: readonly string[];
  readonly governedBy: readonly string[];
  readonly id: string;
  readonly inStatementList: boolean;
  readonly role: string;
  readonly verdict: string;
}

/** The report-classification rules are Core clauses; the records are the report publisher's duties they decide. */
const CLASSIFICATION_RECORD: Readonly<Record<string, string>> = { "9.4-1": "HD-report-1", "9.5-1": "IR-report-1" };

/** The record a finding of a check on a reference document decides. */
export function recordOfFinding(key: string, check: string, rule: string): string {
  if (check === "profile-publisher-observations") {
    // A whole observation file is graded together; the clause is in the target name, `profile-<clause>`.
    return key.split("/")[0]?.replace(/^profile-/u, "") ?? key;
  }
  return CLASSIFICATION_RECORD[rule] ?? rule;
}

/** Rule ids a reference declares it breaks, as record ids. */
export function declaredRecords(key: string, breaks: readonly string[]): string[] {
  const asRecords = key.startsWith("profile-")
    ? breaks.map(() => recordOfFinding(key, "profile-publisher-observations", ""))
    : breaks.map((rule) => CLASSIFICATION_RECORD[rule] ?? rule);
  return [...new Set(asRecords)].sort();
}

type RecordStatus = "pass" | "fail" | "incomplete";
export type ReferenceVerdicts = ReadonlyMap<string, ReadonlyMap<string, RecordStatus>>;

const rank = (status: RecordStatus) => (status === "fail" ? 2 : status === "pass" ? 1 : 0);

/** Per reference (`target/name`), the status of each record some check of it decides. Fail beats pass beats incomplete. */
export function referenceVerdicts(observations: Readonly<Record<string, ExpectedDocument>>): ReferenceVerdicts {
  const byReference = new Map<string, Map<string, RecordStatus>>();
  for (const [key, { results }] of Object.entries(observations)) {
    const records = byReference.get(key) ?? new Map<string, RecordStatus>();
    byReference.set(key, records);
    for (const [check, result] of Object.entries(results)) {
      const found: [string, RecordStatus][] =
        check === "profile-publisher-observations"
          ? [[recordOfFinding(key, check, ""), result.status as RecordStatus]]
          : Object.entries(result.findings).map(([rule, status]) => [recordOfFinding(key, check, rule), status as RecordStatus]);
      for (const [id, status] of found) {
        const earlier = records.get(id);
        if (earlier === undefined || rank(status) > rank(earlier)) {
          records.set(id, status);
        }
      }
    }
  }
  return byReference;
}

const checksOf = (observations: Readonly<Record<string, ExpectedDocument>>) => {
  const byRecord = new Map<string, Set<string>>();
  for (const [key, { results }] of Object.entries(observations)) {
    for (const [check, result] of Object.entries(results)) {
      const ids =
        check === "profile-publisher-observations"
          ? [recordOfFinding(key, check, "")]
          : Object.keys(result.findings).map((rule) => recordOfFinding(key, check, rule));
      for (const id of ids) {
        const set = byRecord.get(id) ?? new Set<string>();
        set.add(check);
        byRecord.set(id, set);
      }
    }
  }
  return byRecord;
};

const permission = (
  basis: string,
  governedBy: readonly string[],
  failableBy: string
): PublisherDisposition => ({
  bucket: "out-of-role",
  basis: `A permission: it grants a freedom and no duty to test. ${basis}`,
  governedBy,
  failableBy,
});

const missing = (basis: string): PublisherDisposition => ({ bucket: "not-yet-tested", basis });

const SYNTHETIC_CEILING =
  "The check tells the conforming observation file from the twin that breaks the rule, and the twin fails. The conforming file is synthetic, and the check caps a synthetic file at incomplete (a run that never ran a deployment shows nothing a deployment did). Missing: a reference companion binding that serves the observations from a running deployment, so the file carries deployment provenance.";

const NO_PROFILE_FORM =
  "The executable profile form the suite takes carries nothing this rule names, and Core defines no form in which a profile states it; a check would ask for one. Missing: a form Core defines, or the profile's own published definition read by a deciding check.";

const TEST_PROCEDURE =
  "States how the test itself runs. A published report does not show it, and Core defines no interface on which a test tool's procedure is observed. Missing: an observation of the tool's procedure (what it ran, in what order, with what controls).";

/** Records with no verdict from any reference, or with an incomplete one, and that are not signed statements. */
export const PUBLISHER_DISPOSITIONS: Readonly<Record<string, PublisherDisposition>> = {
  // Permissions: no duty to test; each names the duty that bounds it and a fault that fails that duty.
  "4.6-1b": permission(
    "It lets a delete omit fields other than the key; the duty that bounds it is 4.6-1a (every primary-key field present).",
    ["4.6-1a"],
    "runtime-output/delete-without-key-field"
  ),
  "4.6-14": permission(
    "It lets a profile define partial-update instructions for mutable-state streams; the duty that bounds the same instruction is 4.6-13, which is not yet tested, so no fault fails the bound yet.",
    ["4.6-13"],
    ""
  ),
  "4.7-32": permission(
    "A binding may be composed; each composed part still meets the binding duties 4.7-5, 4.7-6, 4.7-7 and 4.7-34.",
    ["4.7-5", "4.7-6", "4.7-7", "4.7-34"],
    "evidence-profile/issuer-not-bound"
  ),
  // Rules a check discriminates but cannot yet credit: the reference observation is synthetic.
  "7.3-11": missing(SYNTHETIC_CEILING),
  "7.8-2": missing(SYNTHETIC_CEILING),
  "8.17-2": missing(SYNTHETIC_CEILING),
  // Rules a check would have to invent a form for.
  "4.6-13": missing(
    'Core 412: "Core defines no partial-update syntax." A check needs a profile\'s partial-update instruction, which is more than Core defines. Missing: a profile that defines one, and an append-only record it tries to change.'
  ),
  "4.7-30e": missing(NO_PROFILE_FORM),
  "4.7-30f": missing(NO_PROFILE_FORM),
  "4.7-30g": missing(
    "Holder binding shows in the 4.7-5 probes, but the verification procedure takes no time input, so its validity semantics (expiry, revocation) need a form Core does not define. Missing: a time input to the verification procedure, or the profile's definition of validity."
  ),
  "C2-7": missing(TEST_PROCEDURE),
  "C7-1": missing(TEST_PROCEDURE),
  "C7-5": missing(TEST_PROCEDURE),
  "HD-test-3": missing(TEST_PROCEDURE),
};

const why = new Map(SOURCE_SIGNED_STATEMENT_DUTIES.map(({ requirement, why: text }) => [requirement.id, text]));
const STATEMENT_MAY =
  "Marked MAY in Core with a signed-statement method: the catalog sends it to the product's signed answer, as the client self-test does for 7.13-1.";

const UNFAULTED_BASIS =
  "The conforming reference passes the check, but no seeded fault turns this record to a fail, so the check is not yet shown able to fail.";

function statementBasis(record: RequirementRecord): string {
  const text = why.get(record.id);
  if (!text) {
    throw new Error(`${record.id} is a signed statement with no suite text saying why no artefact shows it.`);
  }
  return `${record.level === "may" ? `${STATEMENT_MAY} ` : ""}Suite text: "${text}"`;
}

function publisherRecords(): readonly RequirementRecord[] {
  const roles = new Set<string>(PUBLISHER_ROLES);
  return CORE_RECORDS.filter((record) => roles.has(record.role));
}

/**
 * One row per record of the six roles. A record is tested only when a check decides it, the conforming reference
 * passes it, and a seeded fault fails it. Throws on a record in no bucket, a disposition that contradicts a verdict,
 * or a disposition naming a record that is not one of these roles.
 */
export function classifyPublisherRecords(
  observations: Readonly<Record<string, ExpectedDocument>>
): PublisherRecordRow[] {
  const verdicts = referenceVerdicts(observations);
  const checks = checksOf(observations);
  const rows: PublisherRecordRow[] = [];
  const named = new Set<string>();
  const known = new Set(publisherRecords().map(({ id }) => id));
  for (const id of [...verdicts.values()].flatMap((records) => [...records.keys()])) {
    if (!known.has(id)) {
      throw new Error(`A check decides ${id}, which is not a record of the six publisher and runtime roles.`);
    }
  }
  for (const record of publisherRecords()) {
    const { id, role } = record;
    const disposition = PUBLISHER_DISPOSITIONS[id];
    if (disposition) {
      named.add(id);
    }
    // The conforming references decide the verdict; every other reference is a twin.
    const conforming = [...verdicts].filter(([key]) => key.endsWith("/conforming")).map(([, records]) => records.get(id));
    const decided = conforming.filter((status): status is RecordStatus => status !== undefined);
    const verdict: string = decided.length ? decided.reduce((best, status) => (rank(status) > rank(best) ? status : best)) : "none";
    const faults = [...verdicts]
      .filter(([key, records]) => !key.endsWith("/conforming") && records.get(id) === "fail")
      .map(([key]) => key)
      .sort();
    const base = {
      id,
      role,
      verdict,
      faults,
      checks: [...(checks.get(id) ?? [])].sort(),
      governedBy: disposition?.governedBy ?? [],
      failableBy: disposition?.failableBy ?? "",
      inStatementList: why.has(id),
    };
    if (verdict === "pass" || verdict === "fail") {
      if (disposition) {
        throw new Error(`${id} has a ${verdict} verdict and also a disposition; remove the disposition.`);
      }
      if (verdict === "pass" && !faults.length) {
        rows.push({ ...base, bucket: "not-yet-tested", basis: UNFAULTED_BASIS });
      } else {
        rows.push({ ...base, bucket: verdict === "pass" ? "tested-pass" : "tested-fail", basis: "" });
      }
    } else if (disposition) {
      rows.push({ ...base, bucket: disposition.bucket, basis: disposition.basis });
    } else if (record.evidenceMethod === "signed-statement") {
      rows.push({ ...base, bucket: "statement-only", basis: statementBasis(record) });
    } else {
      throw new Error(`${id} (${verdict}, ${record.evidenceMethod}) is in no bucket: give it a disposition.`);
    }
  }
  const unknown = Object.keys(PUBLISHER_DISPOSITIONS).filter((id) => !named.has(id));
  if (unknown.length) {
    throw new Error(`Dispositions name records that are not publisher or runtime records of this catalog: ${unknown.join(", ")}.`);
  }
  return rows;
}

export function countPublisherBuckets(rows: readonly PublisherRecordRow[]): Record<PublisherBucket, number> {
  const counts: Record<PublisherBucket, number> = {
    "tested-pass": 0,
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

export const PUBLISHER_RESULT_COLUMNS = [
  "record",
  "role",
  "bucket",
  "verdict",
  "checks",
  "faults",
  "governed_by",
  "failable_by",
  "statement_list",
  "basis",
] as const;

const cell = (text: string) => text.replace(/[\t\n]+/gu, " ");

export function publisherResultsTsv(rows: readonly PublisherRecordRow[]): string {
  const lines = rows.map((row) =>
    [
      row.id,
      row.role,
      row.bucket,
      row.verdict,
      row.checks.join(" "),
      row.faults.join(" "),
      row.governedBy.join(" "),
      row.failableBy,
      row.inStatementList ? "yes" : "no",
      row.basis,
    ]
      .map(cell)
      .join("\t")
  );
  return `${[PUBLISHER_RESULT_COLUMNS.join("\t"), ...lines].join("\n")}\n`;
}

/** Records now decided by a check that the suite's signed statement list still names: the integrator removes them. */
export function statementListRemovals(rows: readonly PublisherRecordRow[]): string[] {
  return rows.filter((row) => row.bucket === "tested-pass" && row.inStatementList).map((row) => row.id);
}
