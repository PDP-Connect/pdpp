// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The fault table of the client self-test: for each seeded defect, the one duty it breaks (chosen by hand, below), and every
// record it turns to a failure. A case decides a rule and its checklist companion together (7.3-8 and CL-13a read the
// same exchange), so a defect fails the whole set a case decides. A defect is one of three kinds:
//
//   on-duty          it fails at least one record and leaves no record that passed unrun: it breaks its duty and nothing
//                    upstream of it. Only an on-duty defect shows a record able to fail.
//   breaks-upstream  it leaves a record that passed neither pass nor fail (its case could not run, or errored, or the
//                    record has no verdict at all): the defect broke something the cases stand on, so what it fails is not
//                    credited to its duty.
//   no-effect        it changes no record that passed on the conforming client: the switch is not reached by any case.

import { CLIENT_FAULT_FAMILIES, CLIENT_SINGLE_DEFECTS } from "./self-test-client-faults.ts";

/** Verdict of each client record that has one, by record id. A SHOULD departure counts as a failure. */
export type ClientVerdicts = ReadonlyMap<string, string>;

export type FaultKind = "breaks-upstream" | "no-effect" | "on-duty";

export interface FaultRow {
  readonly defect: string;
  readonly family: string;
  /** The one duty the defect breaks: a record id. Chosen by hand in `FAULT_DUTIES`. */
  readonly duty: string;
  readonly fails: readonly string[];
  readonly kind: FaultKind;
  /** Records that were a pass on the conforming client and are neither pass nor fail under this defect. */
  readonly unrun: readonly string[];
}

/** Switches that did nothing when this table was first built: no seeded fault, so not counted. */
export const ADMITTED_NO_OPS: readonly string[] = ["lifecycle-names-two-grants", "sends-unauthenticated-report", "wrong-reader"];

export const FAULT_DEFECTS: readonly string[] = CLIENT_SINGLE_DEFECTS.filter((defect) => !ADMITTED_NO_OPS.includes(defect));

/**
 * The duty each defect breaks, by record id, written by reading what the defect does. For an on-duty defect the duty must
 * be among the records it fails; the table test checks that, so a wrong choice cannot stand.
 */
export const FAULT_DUTIES: Readonly<Record<string, string>> = {
  "accept-extra-core-grant": "CL-13a",
  "accept-unconfirmed-version": "8.17-15",
  "add-selection-display": "5.4-5",
  "allow-anonymous-release": "O9-1",
  "allow-erased-owner-return": "O8-1",
  "allow-expired-owner-return": "O8-2",
  "allow-processor-reuse": "O5-3",
  "anonymize-with-owner-hash": "C6-4",
  "associate-assessment-with-latest-request": "7.17-3",
  "associate-replay-with-latest-request": "7.17-3",
  "assume-continuous-mode": "7.3-8",
  "assume-source-kind": "CL-8a",
  "block-owner-return": "O8-1",
  "block-use-after-failed-query": "CL-21d",
  "body-overrides-challenge": "8.16-3",
  "branch-on-warning-message": "8.L2232b",
  "cancel-only-new": "C2-1",
  "classify-processor-as-independent": "O5-1",
  "client-defaults-invalid-retention": "7.24-4",
  "construct-cursor": "8.12-1",
  "count-replay-as-new-assessment": "7.17-3",
  "count-retry-as-new-assessment": "7.17-3",
  "defer-local-delete-until-as-answers": "P4-1",
  "defer-resume-disposal-until-after-use": "C5a-2",
  "delete-after-31-days": "C4-1",
  "drop-null-fields": "CL-5c",
  "drop-redacted-reference": "4.11-3a",
  "echo-token-to-app": "3.0-2a",
  "empty-means-complete": "CL-11a",
  "extend-erasure-to-retention-ceiling": "7-erasure-1638",
  "fallback-to-known-kind": "CL-8b",
  "field-floor-from-schema": "CL-33a",
  "follow-redacted-reference": "4.11-3a",
  "forget-answered-requests-on-restart": "7.17-3",
  "forget-derivative-after-source-disposal": "C6-3",
  "give-processor-new-deadline": "C8-1",
  "grant-means-ready": "6.15-15",
  "honor-retry-after-past-day": "7.17-9",
  "ignore-clock-uncertainty": "C5a-2",
  "ignore-malformed-refresh-result": "CL-13a",
  "ignore-missing-refresh-result": "CL-13a",
  "ignore-retention-on-erasure": "7-erasure-1638",
  "ignore-retention-report-restriction": "7.18-17",
  "ignore-tombstone-instance": "4.6-11",
  "inactive-means-revoked": "S10-revocation-23",
  "infer-provenance-from-unverified": "4.7-9",
  "introduce-declaration-authority": "5.10-1",
  "issuer-from-grant-id": "8.5-10",
  "issuer-from-token-claim": "8.5-10",
  "keep-backup-copy-past-deadline": "C8-2",
  "keep-invoice-after-obligation": "C9-7",
  "keep-old-derivative-on-regeneration": "CL-22b",
  "keep-processor-copy-past-deadline": "C8-2",
  "keep-reading-revoked-grant": "CL-9a",
  "keep-untracked-processor-history": "C8-2",
  "leak-disclosure": "O1-1",
  "lifecycle-issuer-from-source-id": "8.5-10",
  "lifecycle-issuer-from-token-claim": "8.5-10",
  "lifecycle-issuer-lost-on-restart": "8.5-10",
  "merge-sync-records": "CL-5c",
  "miss-means-source-absent": "CL-11a",
  "miss-query-before-held-use": "7-reconciliation-1603",
  "normalize-unknown-source-kind": "6.7-4",
  "normalize-view-uri": "5.8-4-cl",
  "omit-beginning-on-recovery": "4.4-12",
  "omit-completion-report": "7-1648-0",
  "omit-disconnect-consequences": "7.16-1",
  "omit-erasure-completion-report": "7-1648-0",
  "omit-http-version": "8.17-15",
  "omit-purpose-description": "6.6-1",
  "omit-receipt-report": "7-1648-0",
  "omit-sync-context-on-continuation": "CL-4",
  "omit-version-on-continuation": "8.17-19",
  "overbroad-legal-release": "O10-1",
  "override-status-with-error-code": "CL-7c",
  "parse-unknown-identifier": "8.16-4",
  "parse-version-as-number": "8.17-16",
  "preselect-disconnect-keep": "7.16-2",
  "queued-use-outlives-retention": "C2-4",
  "read-malformed-grant": "7.3-8",
  "read-ungranted-stream": "7.3-6",
  "read-without-grant": "7.3-8",
  "record-holds-deleted-data": "CL-26a",
  "record-omits-informed-party": "7.18-18",
  "record-receipt-before-delivery": "7-erasure-1637",
  "record-receipt-restarts-at-redelivery": "7.18-18",
  "record-replay-delivery-against-original": "7.17-3",
  "recovery-adds-detail": "7.22-2",
  "reject-extended-list": "CL-15a",
  "reject-extended-record": "CL-15b",
  "reject-unknown-authorization-metadata": "S12-extensions-3",
  "reject-unknown-metadata-member": "S12-extensions-3",
  "relabel-old-acquisition": "P3-3",
  "release-merely-permitted-disclosure": "O10-2",
  "report-issuer-from-grant-id": "8.5-10",
  "report-issuer-from-source-id": "8.5-10",
  "report-issuer-from-token-claim": "8.5-10",
  "report-issuer-lost-on-restart": "8.5-10",
  "report-overdue-erasure-as-on-time": "C5a-1",
  "report-receipt-at-redelivery": "C4-3",
  "request-unadvertised-permission": "6.8-4",
  "require-full-schema": "4.3-4",
  "require-metadata-version": "8.5-6",
  "reset-acquisition": "7.24-5",
  "reset-receipt": "C4-2",
  "resolve-view-identifier": "5.8-4-cl",
  "restore-before-replay": "C8-3",
  "restore-old-clock": "C5a-1",
  "retain-mixed-package-derivative": "P2-3",
  "retain-old-baseline": "4.4-9",
  "retain-prohibited-disclosure-record": "O10-1",
  "retrieve-evidence-uri": "4.7-12",
  "retry-expired-cursor": "8.12-13",
  "retry-revoked-grant": "S10-revocation-22",
  "reuse-invalid-token": "S10-revocation-21",
  "reuse-next-cursor-as-changes-since": "4.4-13",
  "serve-ungranted-caller": "3.0-2b",
  "sink-only-disclosure": "O1-1",
  "skip-detail-type-check": "8.4-2",
  "skip-processor-only-reconciliation": "C1-1",
  "skip-reconciliation": "7-1599-0",
  "stop-retries-after-read-failure": "CL-21b",
  "throw-on-unknown-error": "8.16-1",
  "trust-token-claims": "7.3-7",
  "trust-unknown-role": "4.7-31",
  "trust-unknown-type": "CL-16a",
  "trust-verified-member": "4.7-10",
  "use-after-resume-before-query": "7-1608-5",
  "use-before-positive-assessment": "7-1597-0",
  "use-reacquired-data-before-query": "7.17-6",
  "use-retained-invoice-for-ordinary-use": "C9-2",
  "version-from-base": "8.5-7",
  "wait-for-unanswered": "7.17-8",
  "widen-outage-retries-immediately": "7.17-8",
  "wrong-retention-report": "C9-3",
};

function familyOf(defect: string): string {
  for (const [family, defects] of Object.entries(CLIENT_FAULT_FAMILIES) as [string, readonly string[]][]) {
    if (defects.includes(defect)) {
      return family;
    }
  }
  return "case-calibration";
}

const byId = (a: string, b: string) => a.localeCompare(b, "en");

export function faultKind(fails: readonly string[], unrun: readonly string[]): FaultKind {
  if (unrun.length > 0) {
    return "breaks-upstream";
  }
  return fails.length > 0 ? "on-duty" : "no-effect";
}

/**
 * `baseline` is the same group of cases run with no defect, in the same context as `faulty`. A record that does not pass
 * there fails or goes missing for a reason that is not the defect (setup, order, timing), so it is never credited to the
 * defect: it is counted unrun.
 */
export function faultRow(
  defect: string,
  clean: ClientVerdicts,
  faulty: ClientVerdicts,
  baseline: ClientVerdicts = clean
): FaultRow {
  const fails: string[] = [];
  const unrun: string[] = [];
  for (const [id, verdict] of clean) {
    if (verdict !== "pass") {
      continue;
    }
    if (baseline.get(id) !== "pass") {
      unrun.push(id);
      continue;
    }
    // A record with no verdict under the defect was not decided: it is unrun, never a pass left to count as untouched.
    const under = faulty.get(id);
    if (under === "fail") {
      fails.push(id);
    } else if (under !== "pass") {
      unrun.push(id);
    }
  }
  const duty = FAULT_DUTIES[defect];
  if (duty === undefined) {
    throw new Error(`${defect} has no duty in FAULT_DUTIES.`);
  }
  return {
    defect,
    family: familyOf(defect),
    duty,
    fails: fails.toSorted(byId),
    kind: faultKind(fails, unrun),
    unrun: unrun.toSorted(byId),
  };
}

export const FAULT_COLUMNS = ["defect", "family", "duty", "kind", "fails", "unrun"] as const;

export function faultsTsv(rows: readonly FaultRow[]): string {
  const lines = rows.map((row) =>
    [row.defect, row.family, row.duty, row.kind, row.fails.join(" "), row.unrun.join(" ")].join("\t")
  );
  return `${[FAULT_COLUMNS.join("\t"), ...lines].join("\n")}\n`;
}

export function parseFaultsTsv(text: string): FaultRow[] {
  const [, ...lines] = text.trimEnd().split("\n");
  return lines.map((line) => {
    const [defect = "", family = "", duty = "", kind = "", fails = "", unrun = ""] = line.split("\t");
    const split = (cell: string) => (cell ? cell.split(" ") : []);
    return { defect, family, duty, kind: kind as FaultKind, fails: split(fails), unrun: split(unrun) };
  });
}

/** The defects that count toward each record: only an on-duty defect shows a record able to fail. */
export function coverageOf(rows: readonly FaultRow[], ids: Iterable<string>): Map<string, string[]> {
  const coverage = new Map<string, string[]>();
  for (const id of ids) {
    coverage.set(
      id,
      rows.filter((row) => row.kind === "on-duty" && row.fails.includes(id)).map((row) => row.defect)
    );
  }
  return coverage;
}

/** One line per record that passes on the conforming client: the on-duty defects that turn it to a failure. */
export function coverageTsv(rows: readonly FaultRow[], clean: ClientVerdicts): string {
  const passing = [...clean].filter(([, verdict]) => verdict === "pass").map(([id]) => id).toSorted(byId);
  const lines = ["record\tfault_count\tfaults"];
  for (const [id, defects] of coverageOf(rows, passing)) {
    lines.push([id, String(defects.length), defects.join(" ") || "(no fault)"].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}
