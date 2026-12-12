// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How each of the 72 publisher and collection-runtime rule records ends. A record ends as a check run against a
// reference target, a statement the publisher signs (the rule's own text is what is signed), a permission that
// needs no test, or a maintainers' row (a test would ask more than Core defines). Nothing here changes how the
// suite plans or scores a run: it is the account of where each record stands, and a test keeps it honest.

export type Ending = "check" | "statement" | "permission" | "maintainers";

export interface PublisherRecord {
  readonly basis: string;
  readonly ending: Ending;
  readonly id: string;
}

const check = (id: string, basis: string): PublisherRecord => ({ id, ending: "check", basis });
const statement = (basis: string, ...ids: string[]): PublisherRecord[] =>
  ids.map((id) => ({ id, ending: "statement", basis }));
const maintainers = (basis: string, ...ids: string[]): PublisherRecord[] =>
  ids.map((id) => ({ id, ending: "maintainers", basis }));
const permission = (...ids: string[]): PublisherRecord[] =>
  ids.map((id) => ({
    id,
    ending: "permission",
    basis: "The rule states a permission (MAY). No conduct breaks it, so no test can fail it.",
  }));

const PROSE =
  "A prose profile document. Core defines no machine-readable profile form, so only the publisher can say its document defines this.";
const PROCESS =
  "A duty about how the publisher publishes (what it controls, or what a later revision may change). It leaves no mark in one document.";
const TEST_DESIGN =
  "Says how a conformance test is built. The suite maker states it for its own cases; the client cases of the same held-data scenario carry the evidence.";

export const PUBLISHER_RECORDS: readonly PublisherRecord[] = [
  // Collection runtime: the RECORD envelope of the records it emitted.
  check("4.6-1a", "runtime-record-envelope on runtime-output"),
  check("4.6-2", "runtime-record-envelope on runtime-output"),
  check("4.6-5a", "runtime-record-envelope on runtime-output"),
  check("4.6-9a", "runtime-record-envelope on runtime-output"),
  ...permission("4.6-1b"),
  ...maintainers(
    "Core defines no ingest or write interface ('Core defines no ingest path'). A test needs a profile-defined one, which is more than Core.",
    "4.2-2a",
    "4.2-2b"
  ),
  ...statement(
    "What a runtime logs or stores is not visible in what it emits. The runtime's maker signs the duty.",
    "S10-credential-handling-1"
  ),
  ...statement(
    "A SHOULD about how a deployment is run (sandboxing, trusted registries). The deployer states whether it follows it.",
    "S10-connector-trust-1"
  ),
  // Profile publisher.
  ...permission("4.6-14", "4.7-32", "6.R1112-4", "8.L2016c"),
  ...statement(PROSE, "4.6-13", "4.7-5", "4.7-6", "4.7-7", "4.7-34"),
  ...statement(PROSE, "4.7-30a", "4.7-30b", "4.7-30c", "4.7-30d", "4.7-30e", "4.7-30f", "4.7-30g", "4.7-30h"),
  ...statement(PROCESS, "6.7-5", "8.3-20", "6.8-6", "6.8-7"),
  ...statement(
    PROSE,
    "6.8-9",
    "6.8-10",
    "6.8-11",
    "6.8-12a",
    "6.8-13",
    "6.8-14",
    "6.8-15",
    "6.8-16",
    "6.8-17",
    "6.8-18",
    "6.16-7",
    "7.0-3",
    "7.0-3b"
  ),
  check("7.3-11", "profile-publisher-observations on profile-7.3-11"),
  check("7.8-2", "profile-publisher-observations on profile-7.8-2"),
  check("8.17-2", "profile-publisher-observations on profile-8.17-2"),
  ...statement(PROCESS, "8.17-23"),
  // Declaration publisher.
  ...statement(
    "Whether two translations say the same thing is a judgment of meaning, not a check on a document's shape.",
    "5.5-4"
  ),
  // Registry maintainer.
  ...statement(PROCESS, "6.8-5"),
  ...statement(
    "Says a registration lists every result that survives erasure. A document can show the list is present, not that it is complete, so the registry maintainer signs it.",
    "6.8-8"
  ),
  check("C7-6", "registry-entry-cessation on registry-entry"),
  // Specification publisher.
  ...statement(PROCESS, "8.6-2", "8.17-22", "S11-auditability-and-transparency-boundary-2"),
  ...permission("8.L2498a"),
  // Conformance report publisher.
  check("HD-report-1", "report-classification on report-shareable (Core 9.4-1)"),
  check("IR-report-1", "report-classification on report-shareable (Core 9.5-1)"),
  check("HD-report-2", "report-verdicts on report-full and report-shareable"),
  check("IR-report-2", "report-verdicts on report-full and report-shareable"),
  check(
    "HD-report-3",
    "report-verdicts on report-full (the shareable report omits the deployment, so it reads incomplete)"
  ),
  check("HD-test-2", "report-verdicts on report-full and report-shareable"),
  check("C7-2", "report-verdicts on report-full and report-shareable"),
  check("O9a-1", "report-verdicts on report-full and report-shareable"),
  ...statement(TEST_DESIGN, "C2-2", "C2-3", "C2-7", "C7-1", "C7-5", "C8-4", "C8-5", "HD-test-1", "HD-test-3"),
];
