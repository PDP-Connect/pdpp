// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How each of the 72 publisher and collection-runtime rule records ends. A record ends as a check (a registered case
// reads the actor's artefact, and a reference twin that breaks the rule fails it), a statement the actor signs (the
// rule's own text is what is signed, and the suite's own text says why no artefact shows it), a permission that needs
// no test, or a maintainers' row (a test would ask more than Core defines). Nothing here changes how the suite plans
// or scores a run: the plan reads the case registry and the catalog. This is the account of where each record stands,
// and a test keeps it equal to what the plan does.

import { SOURCE_SIGNED_STATEMENT_DUTIES } from "../source/family-statements.ts";

export type Ending = "check" | "statement" | "permission" | "maintainers";

export interface PublisherRecord {
  readonly basis: string;
  /** For a check: the registered case that decides the record. */
  readonly caseId?: string;
  readonly ending: Ending;
  readonly id: string;
}

const check = (caseId: string, basis: string, ...ids: string[]): PublisherRecord[] =>
  ids.map((id) => ({ id, ending: "check", caseId, basis }));
const maintainers = (basis: string, ...ids: string[]): PublisherRecord[] =>
  ids.map((id) => ({ id, ending: "maintainers", basis }));
const permission = (...ids: string[]): PublisherRecord[] =>
  ids.map((id) => ({
    id,
    ending: "permission",
    basis: "The rule states a permission (MAY). No conduct breaks it, so no test can fail it.",
  }));

const why = new Map(SOURCE_SIGNED_STATEMENT_DUTIES.map(({ requirement, why: text }) => [requirement.id, text]));

/** A statement's basis is the suite's own text saying why no artefact shows the duty (family-statements.ts). */
const statement = (...ids: string[]): PublisherRecord[] =>
  ids.map((id) => {
    const text = why.get(id);
    if (!text) {
      throw new Error(`Statement ${id} has no suite text saying why no artefact shows it.`);
    }
    return { id, ending: "statement", basis: `Suite text: "${text}"` };
  });

const EVIDENCE = "evidence-profile-procedure on evidence-profile";
const PROCESSING = "processing-profile-procedure on processing-profile";
const REPORT = "report-verdicts on report-full, report-shareable and report-assessment";
const REPORT_FULL =
  "report-verdicts on report-full (the shareable report and the assessment omit the deployment, so they read incomplete)";
const CLIENT_SCENARIO =
  "report-verdicts on report-full. Core 2656 limits each scenario to the roles it names. C2 and C8 name the client. src/publisher/report-scope.ts reads the full or shareable report's target.roles or the assessment's role exclusions. A report outside client scope reads Not applicable. A shareable report or assessment in client scope lacks deployment evidence and reads incomplete.";
const TEST_PROCEDURE =
  "States how the test itself runs. A published report does not show it, and Core defines no interface on which a test tool's procedure is observed; a check would ask for one.";
const NO_PROFILE_FORM =
  "The executable profile form the suite takes carries nothing this rule names, and Core defines no form in which a profile states it; a check would ask for one.";

export const PUBLISHER_RECORDS: readonly PublisherRecord[] = [
  // Collection runtime: the RECORD envelope of the records it emitted.
  ...check(
    "publisher/runtime-record-envelope",
    "runtime-record-envelope on runtime-output",
    "4.6-1a",
    "4.6-2",
    "4.6-5a",
    "4.6-9a"
  ),
  ...permission("4.6-1b"),
  // The profile-defined write interface the runtime writes through; the resources family observes it.
  ...check(
    "4.2-2a/append-only-conflict-producer-and-owner",
    "Registered resources-family case on captured producer and owner exchanges; fault twins in test/pdpp-suite-partial-rs-distinct.test.ts",
    "4.2-2a",
    "4.2-2b"
  ),
  ...statement("S10-credential-handling-1", "S10-connector-trust-1"),
  // Profile publisher.
  ...permission("4.6-14", "4.7-32", "6.R1112-4", "8.L2016c"),
  ...maintainers(
    'Core 412: "Core defines no partial-update syntax." A check needs a profile\'s partial-update instruction, which is more than Core defines.',
    "4.6-13"
  ),
  ...check(
    "publisher/evidence-profile-procedure",
    EVIDENCE,
    "4.7-5",
    "4.7-6",
    "4.7-7",
    "4.7-34",
    "4.7-30a",
    "4.7-30b",
    "4.7-30c",
    "4.7-30d",
    "4.7-30h"
  ),
  ...maintainers(NO_PROFILE_FORM, "4.7-30e", "4.7-30f"),
  ...maintainers(
    "Holder binding shows in the 4.7-5 probes, but the verification procedure takes no time input, so its validity semantics (expiry, revocation) need a form Core does not define.",
    "4.7-30g"
  ),
  ...statement("6.7-5", "8.3-20", "6.8-6", "6.8-7"),
  ...check("publisher/processing-profile-procedure", PROCESSING, "6.8-9", "6.8-10", "6.8-12a"),
  ...statement("6.8-11", "6.8-13", "6.8-14", "6.8-15", "6.8-16", "6.8-17", "6.8-18", "6.16-7", "7.0-3", "7.0-3b"),
  ...check("publisher/profile-observations", "profile-publisher-observations on profile-<clause>", "7.3-11"),
  ...check("publisher/profile-observations", "profile-publisher-observations on profile-<clause>", "7.8-2"),
  ...check("publisher/profile-observations", "profile-publisher-observations on profile-<clause>", "8.17-2"),
  ...statement("8.17-23"),
  // Declaration publisher.
  ...statement("5.5-4"),
  // Registry maintainer.
  ...statement("6.8-5", "6.8-8"),
  ...check("publisher/registry-entry-cessation", "registry-entry-cessation on registry-entry", "C7-6"),
  // Specification publisher.
  ...statement("8.6-2", "8.17-22", "S11-auditability-and-transparency-boundary-2"),
  ...permission("8.L2498a"),
  // Conformance report publisher.
  ...check(
    "publisher/report-classification",
    "report-classification on report-shareable and report-assessment (Core 9.4-1)",
    "HD-report-1"
  ),
  ...check(
    "publisher/report-classification",
    "report-classification on report-shareable and report-assessment (Core 9.5-1)",
    "IR-report-1"
  ),
  ...check("publisher/report-verdicts", REPORT, "HD-report-2", "IR-report-2"),
  ...check("publisher/report-verdicts", REPORT_FULL, "HD-report-3"),
  ...check("publisher/report-verdicts", REPORT, "HD-test-2", "C7-2", "O9a-1", "HD-test-1"),
  ...check("publisher/report-verdicts", CLIENT_SCENARIO, "C2-2", "C2-3", "C8-4", "C8-5"),
  ...maintainers(TEST_PROCEDURE, "C2-7", "C7-1", "C7-5", "HD-test-3"),
];

export type AssessmentScope = "every target" | "a client target" | "a target without the client role";

/**
 * The report checks an assessment (version 3, the `assessment.json` a run writes) cannot decide, and for which targets.
 * The form carries no case observation (so no deployment and no failure domain) and no review procedure rows. Every
 * other report check decides on it. test/publisher-reference.test.ts runs the checks on a real self-test assessment and
 * on the reference assessments, and fails if this list names a rule that decides or misses one that does not.
 */
export const UNDECIDED_ON_ASSESSMENT: Readonly<Record<string, AssessmentScope>> = {
  // Core 2660: failure domains are named in the case observation's deployment, which the form omits.
  "HD-report-3": "every target",
  // Scenario C7 has review procedures and no registered case; the form has no procedure rows.
  "C7-2": "every target",
  // O9 names only the client, and this record's Core condition is the processing profile, not the role.
  "O9a-1": "a target without the client role",
  // Core 2678 and 2683: the adapter's deployment record, which the form omits. Not applicable without a client.
  "C2-2": "a client target",
  "C2-3": "a client target",
  "C8-4": "a client target",
  "C8-5": "a client target",
};
