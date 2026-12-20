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

/**
 * Why a record is open. `cannot-be-decided`: no artefact a check can read shows it (a signed statement, or a procedure no
 * published form records). `form-not-chosen`: a check could decide it once a form exists that the suite or Core has not
 * chosen yet. `deployment-provenance-missing`: a check tells conforming from broken, but its conforming input is
 * synthetic. `no-fault`: the conforming reference passes and no seeded fault fails the record yet. `form-incomplete`: the
 * record passes on one form a publisher may publish (the full report) and another form (the shareable report) omits the
 * evidence the rule reads, so it cannot show it either way.
 */
export type WhyOpen =
  | "cannot-be-decided"
  | "form-not-chosen"
  | "deployment-provenance-missing"
  | "no-fault"
  | "form-incomplete";

export interface PublisherDisposition {
  readonly basis: string;
  readonly bucket: Exclude<PublisherBucket, "tested-pass" | "tested-fail" | "statement-only">;
  /** For a permission: a seeded fault (`target/name`) that fails the governing duty. */
  readonly failableBy?: string;
  /** For a permission: the duty records that govern it. */
  readonly governedBy?: readonly string[];
  readonly whyOpen?: WhyOpen;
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
  readonly forms: readonly string[];
  readonly verdict: string;
  readonly whyOpen: WhyOpen | "";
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

const missing = (whyOpen: WhyOpen, basis: string): PublisherDisposition => ({ bucket: "not-yet-tested", basis, whyOpen });

const SYNTHETIC_CEILING =
  "The check tells the conforming observation file from the twin that breaks the rule, and the twin fails. The conforming file is synthetic, and the check caps a synthetic file at incomplete (a run that never ran a deployment shows nothing a deployment did). Missing: a reference companion binding that serves the observations from a running deployment, so the file carries deployment provenance.";

const TEST_PROCEDURE =
  "States how the test itself runs. A published report does not show it, and Core defines no interface on which a test tool's procedure is observed, so no artefact a check can read decides it. Open until such an observation exists (what the tool ran, in what order, with what controls).";

const FORM_NOT_CHOSEN = "A check could decide this once the suite or Core chooses a form for it; none is chosen yet. ";

/** Records with no verdict from any reference, or with an incomplete one, and that are not signed statements. */
export const PUBLISHER_DISPOSITIONS: Readonly<Record<string, PublisherDisposition>> = {
  // Permissions: no duty to test; each names the duties that bound it, and a fault when a twin can fail that bound.
  "4.6-1b": permission(
    "It lets a delete omit fields other than the key; the duty that bounds it is 4.6-1a (every primary-key field present).",
    ["4.6-1a"],
    "runtime-output/delete-without-key-field"
  ),
  "4.6-14": permission(
    "It lets a profile define partial-update instructions for mutable-state streams. What an applied instruction triggers: 4.6-13 (a profile MUST NOT use one on an append-only record, not yet tested), 4.6-12 (a resource server MUST apply it atomically to a record that satisfies the schema and identity rule; a resource-server record, outside these six roles) and 4.6-9a (the resulting record's identity). No twin defines a partial update, so no fault fails any of them through this permission.",
    ["4.6-13", "4.6-12", "4.6-9a"],
    ""
  ),
  "4.7-32": permission(
    "A composed binding triggers every duty on a binding, for each part and for the chain: the profile's 4.7-5, 4.7-6, 4.7-7 and 4.7-34; the resource server's 4.7-8a and 4.7-8b (the mapping item names and authenticates the attester's item and record identifier, resource-server records outside these six roles); and the client's 4.7-9 (a chain it cannot verify attests only detached values). No twin composes a binding, so no fault fails these through this permission.",
    ["4.7-5", "4.7-6", "4.7-7", "4.7-34", "4.7-8a", "4.7-8b", "4.7-9"],
    ""
  ),
  // Rules a check discriminates but cannot yet credit: the reference observation is synthetic.
  "7.3-11": missing("deployment-provenance-missing", SYNTHETIC_CEILING),
  "7.8-2": missing("deployment-provenance-missing", SYNTHETIC_CEILING),
  "8.17-2": missing("deployment-provenance-missing", SYNTHETIC_CEILING),
  // Rules a check could decide once a form exists.
  "4.6-13": missing(
    "form-not-chosen",
    'Core 412: "Core defines no partial-update syntax." A check needs a profile\'s partial-update instruction, which is more than Core defines. Missing: a profile that defines one, and an append-only record it tries to change.'
  ),
  "4.7-30e": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}The executable evidence profile answers one typed question today (ownerReads, checked against what the verifier does). A typed answer for whether an item discloses a derived field's raw inputs, checked by issuing items over a derived record and reading them, would decide this the same way. Not built.`
  ),
  "4.7-30f": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}A typed answer for whether an item covers a blob_ref or resource_ref field, checked by issuing items over such a record and verifying them, would decide this the way ownerReads is decided. The probe records carry no such field. Not built.`
  ),
  "4.7-30g": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}Holder binding shows in the 4.7-5 probes, but the verification procedure takes no time input, so its validity semantics (expiry, revocation) need a form Core does not define. Missing: a time input to the verification procedure, or the profile's definition of validity.`
  ),
  "6.7-5": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}Whether a profile-defined class is an absolute URI, and whether two profiles' classes collide, are decidable from a supplied class list. The executable profile form carries no class list. That the publisher controls the URI stays a signed statement. Not built.`
  ),
  "8.3-20": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}Whether a profile-defined kind is an absolute URI, and whether two profiles' kinds collide, are decidable from a supplied kind list. The executable profile form carries no kind list. That the publisher controls the URI stays a signed statement. Not built.`
  ),
  "6.8-5": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}A replaced profile reference shows in a before entry and an after entry of the registry. Core defines no registry entry form, and the suite's entry form (cessation only) carries no reference to compare. Missing: a before and after pair of entries in a form Core defines.`
  ),
  "6.8-11": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}It shows in what the profile's issuer does when an erasure instruction covers the acquisition copy. The verifier form the suite takes has no erasure input, and the lifecycle profile's issuer exchange is a different form. Missing: an executable profile form that takes an erasure state and issues.`
  ),
  "6.8-13": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}A profile's recipient or recipient-class list would be read from the profile's definition. The suite takes no such definition today.`
  ),
  "7.0-3": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}A companion binding's definition of the resolved details and its correlation of each requested detail with its outcome would be read from the binding. The suite takes no such binding definition today.`
  ),
  "7.0-3b": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}The same companion binding definition as 7.0-3: the correlation of each requested detail with its outcome. The suite takes no such binding definition today.`
  ),
  "C2-7": { ...missing("cannot-be-decided", TEST_PROCEDURE) },
  "C7-1": { ...missing("cannot-be-decided", TEST_PROCEDURE) },
  "C7-5": missing(
    "form-not-chosen",
    `${FORM_NOT_CHOSEN}It is about where the test reads a bound from, which shows in a trace of the test tool, not in a report. The processing check here does read the bound from the registration and observes the verifier, but that decides the profile's duty, not the tool's.`
  ),
  "HD-test-3": { ...missing("cannot-be-decided", TEST_PROCEDURE) },
};

/**
 * A record some check decides and the conforming reference passes, but whose pass rests on a form the suite invented
 * where Core defines none. It is not credited as tested. Each names the reason; a record without a verdict cannot be
 * demoted.
 */
export const PUBLISHER_DEMOTIONS: Readonly<Record<string, PublisherDisposition>> = {
  "C7-6": missing(
    "form-not-chosen",
    "A check reads cessation from a registry-entry document and tells the conforming entry from a twin whose bound is over one hour. The entry form (a cessation number and a digest of any text) is the suite's own: Core defines no registry entry, and the digest is bound to no profile document. A pass here shows the check discriminates that invented form, not that a registry caps what it registers. Missing: a registry entry form Core defines, and a profile document the digest is checked against."
  ),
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
    const forms = [...verdicts]
      .filter(([key, records]) => key.endsWith("/conforming") && records.has(id))
      .map(([key, records]) => `${key.replace(/\/conforming$/u, "")}:${records.get(id)}`)
      .sort();
    const verdict: string = decided.length ? decided.reduce((best, status) => (rank(status) > rank(best) ? status : best)) : "none";
    const faults = [...verdicts]
      .filter(([key, records]) => !key.endsWith("/conforming") && records.get(id) === "fail")
      .map(([key]) => key)
      .sort();
    const base = {
      id,
      role,
      verdict,
      forms,
      whyOpen: "" as WhyOpen | "",
      faults,
      checks: [...(checks.get(id) ?? [])].sort(),
      governedBy: disposition?.governedBy ?? [],
      failableBy: disposition?.failableBy ?? "",
      inStatementList: why.has(id),
    };
    const demotion = PUBLISHER_DEMOTIONS[id];
    if (demotion && verdict !== "pass") {
      throw new Error(`${id} is demoted but its verdict is ${verdict}; a demotion applies to a pass.`);
    }
    if (demotion && disposition) {
      throw new Error(`${id} has a demotion and a disposition; keep one.`);
    }
    if (verdict === "pass" || verdict === "fail") {
      if (disposition) {
        throw new Error(`${id} has a ${verdict} verdict and also a disposition; remove the disposition.`);
      }
      if (demotion) {
        rows.push({ ...base, bucket: demotion.bucket, basis: demotion.basis, whyOpen: demotion.whyOpen ?? "" });
      } else if (verdict === "pass" && !faults.length) {
        rows.push({ ...base, bucket: "not-yet-tested", basis: UNFAULTED_BASIS, whyOpen: "no-fault" });
      } else {
        const partial = forms.filter((form) => form.endsWith(":incomplete"));
        const decidedForms = forms.filter((form) => !partial.includes(form)).join(", ");
        if (verdict === "pass" && partial.length) {
          // A pass counts as tested only when every form a publisher may publish passes. A form that omits the evidence
          // this rule reads cannot show it either way, so the record is open until that form carries it.
          rows.push({
            ...base,
            bucket: "not-yet-tested",
            whyOpen: "form-incomplete",
            basis: `Passes on ${decidedForms}; incomplete on ${partial.join(", ")} (the shareable form omits the evidence this rule reads, so it cannot show it either way). Counted tested only when every form the publisher may publish passes.`,
          });
        } else {
          rows.push({ ...base, bucket: verdict === "pass" ? "tested-pass" : "tested-fail", basis: "" });
        }
      }
    } else if (disposition) {
      rows.push({ ...base, bucket: disposition.bucket, basis: disposition.basis, whyOpen: disposition.whyOpen ?? "" });
    } else if (record.evidenceMethod === "signed-statement") {
      rows.push({ ...base, bucket: "statement-only", basis: statementBasis(record), whyOpen: "cannot-be-decided" });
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
  "forms",
  "why_open",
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
      row.forms.join(" "),
      row.whyOpen,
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
