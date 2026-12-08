// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A neutral hosted client service statement for the suite's own tests of the hosted-client path. It has the shape a
// real implementation conformance statement (ICS) has: facts with source citations, duties placed on the app that
// holds the data, and conditions declared not applicable. Every source and name here is made up.

import type { AssertionEvidence } from "../../src/report/result.ts";
import type {
  DeclaredInapplicability,
  ImplementationStatement,
  TargetDeclarations,
} from "../../src/requirements/declared-outcomes.ts";
import type { HostedClientDuty } from "../../src/requirements/other-party.ts";
import { appDuty, sharedDuty } from "../../src/requirements/other-party.ts";

type Evidence = readonly [AssertionEvidence, ...AssertionEvidence[]];

export const FIXTURE_AUDITED_REVISION = "0123456789abcdef0123456789abcdef01234567";
export const FIXTURE_DATA_HOLDER = "the app that uses the service";

const fact = (source: string, observation: string): Evidence => [{ source, observation }];

const PUBLIC_CLIENT = fact(
  "example/src/client.ts:10",
  "The service publishes token_endpoint_auth_method none and uses public-client token and lifecycle forms."
);
const NO_DPOP = fact("example/src/client.ts:20", "The service sends Bearer tokens without a DPoP proof.");
const NO_ASSERTION = fact("example/src/client.ts:30", "The service sends no JWT client assertion.");
const NO_VIEW = fact("example/src/selection.ts:10", "The service's selections do not carry a view URI.");
const NO_PROCESSING = fact("example/src/selection.ts:20", "The service refuses processing permissions in requests.");
const CUSTODY = fact(
  "example/src/reads.ts:10",
  "The service holds payloads in memory for the response and persists no record payloads or derivatives."
);

const STATEMENT: ImplementationStatement = {
  schemaVersion: 1,
  implementation: "example/hosted-client 0.1.0",
  revision: FIXTURE_AUDITED_REVISION,
  facts: {
    build: fact("example/package.json:3", "The package version is 0.1.0."),
    clientAuthentication: PUBLIC_CLIENT,
    dpop: NO_DPOP,
    clientAssertions: NO_ASSERTION,
    views: NO_VIEW,
    processingPermissions: NO_PROCESSING,
    provenancePolicy: fact("example/src/reads.ts:20", "The service passes source.kind through unchanged."),
    custody: CUSTODY,
    refresh: fact("example/src/access.ts:10", "The service rotates refresh tokens on its read path."),
    blobReads: fact("example/src/reads.ts:30", "The service returns blob bytes to the requesting app."),
    grantState: fact("example/src/grants.ts:10", "The service persists grant and erasure state."),
    operationalLogs: fact("example/src/logs.ts:10", "The service logs read counts without record fields."),
    selectionAndApproval: fact(
      "example/src/sessions.ts:10",
      "The app selects sources, scope and terms. The service builds and sends the request."
    ),
    deliveryAndSync: fact(
      "example/src/reads.ts:40",
      "The app initiates reads. The service forwards the read context and gates delivery on grant state."
    ),
    inFlightReadCessation: fact(
      "example/src/reads.ts:50",
      "The service re-reads the grant immediately before handing a payload to the app."
    ),
    reconciliation: fact("example/src/lifecycle.ts:10", "The service queries lifecycle inline after read failures."),
    erasureAndDisconnect: fact(
      "example/src/lifecycle.ts:20",
      "The service requires an explicit disposition and sends lifecycle or revocation exchanges."
    ),
    lifecycleRecovery: fact("example/src/lifecycle.ts:30", "The service redeems an approved recovery handoff."),
  },
};

const syncTokens = (line: string, id: string) =>
  sharedDuty(
    line,
    "The app chooses which checkpoint or continuation to supply.",
    "The service forwards changes_since and cursor as distinct inputs, preserving the opaque token values.",
    [`hosted-client/list-forwards-sync-tokens@${id}`]
  );
const recordAddress = (line: string, id: string) =>
  sharedDuty(
    line,
    "The app indexes held copies by instance and record together.",
    "The service uses both the record ID and instance ID on a detail read.",
    [`hosted-client/detail-forwards-paired-identity@${id}`]
  );
const projection = (line: string, id: string) =>
  sharedDuty(
    line,
    "The app decides which data its purpose actually needs.",
    "The service forwards the app's explicit projection without widening it.",
    [`hosted-client/selection-preserves-explicit-projection@${id}`]
  );
const stopUse = (line: string, ...cases: readonly string[]) =>
  sharedDuty(
    line,
    "The app stops its jobs and use of any copy it already holds under the grant.",
    "The service checks for learned erasure immediately before handing the upstream record data to the app. The service has no queued reads.",
    cases
  );

const retentionGate = (line: string, id: string) =>
  sharedDuty(
    line,
    "The app applies retention to each acquired record and its derivatives, including the required action at the ceiling.",
    "The service refuses delivery under the tested malformed retention durations.",
    [`CL-23/invalid-retention-duration-is-already-due@${id}`]
  );

const firstUse = (line: string, id: string) =>
  sharedDuty(
    line,
    "The app waits for a positive assessment before first using a copy it holds.",
    "The service gates delivery on a positive assessment for the grant.",
    [`CL-20/first-use-requires-a-positive-assessment@${id}`]
  );

const beforeFurtherUse = (line: string, id: string) =>
  sharedDuty(
    line,
    "The app starts the lifecycle query before using its held copy again and starts a due attempt on resume from suspension or power-off.",
    "The service starts a lifecycle query on the request path after a read or refresh failure indicating the grant may have ended.",
    [
      `CL-9/before-use-after-token-expiry@${id}`,
      `CL-9/before-use-after-family-loss@${id}`,
      `CL-9/before-use-after-grant-revoked@${id}`,
    ]
  );

const deletionDeadline = (line: string) =>
  appDuty(
    line,
    "The app completes deletion of the data it holds by the first authenticated receipt plus the deletion bound."
  );

const erasureReceipt = (line: string, ...caseIds: readonly string[]) =>
  sharedDuty(
    line,
    "The app preserves its first receipt and deletion deadline for the data it holds.",
    "The service records the first authenticated receipt and preserves the deadline on its grant state.",
    caseIds
  );

const erasureRecord = (line: string, caseId: string) =>
  sharedDuty(
    line,
    "The app keeps the required records of its own cessation, disposal, exceptions and downstream notifications.",
    "The service keeps the erasure record for its grant, including recorded receipt and disposition.",
    [caseId]
  );
const APP_DISCONNECT =
  "Core applies to a client that offers the owner a way to disconnect. The service's dashboard serves developers, so each app owns any disconnect flow it offers the owner.";

const SERVICE_APP_DUTIES: Readonly<Record<string, HostedClientDuty>> = {
  "7.13-1": appDuty(
    "1540",
    "The app decides how to use its acquired copy after the grant ends. The service gates later reads separately."
  ),
  "7-1542-0": sharedDuty(
    "1542",
    "The app applies the surviving purpose and retention terms to ordinary held data.",
    "The service carries the app's purpose and retention commitment in the authorization selection.",
    ["hosted-client/selection-relays-retention-terms"]
  ),
  "7-1543-1": appDuty(
    "1543",
    "The app would keep any acquired data under a processing grant. The service holds no copy and refuses processing requests."
  ),
  "7-1646-0": appDuty(
    "1646",
    "The app decides what the law requires it to retain and limits use of its copy. The service relays and persists reported retention state."
  ),
  "7.L1648-2": appDuty(
    "1648",
    "The app owns the next interaction with the owner and prompts for recovery. The service runs the recovery exchange when the app asks."
  ),
  "7-1650-2": appDuty(
    "1650",
    "The app would exercise any pre-existing processing authority. This configuration has no registered processing profile or consumed processing grant."
  ),
  "7-1658-0": appDuty("1658", "The app imposes its obligations on any parties it engages to hold or process its copy."),
  "7.20-5": appDuty(
    "1674",
    "The app controls release of its held data to the owner. The service delivers the read to the requesting grantee."
  ),
  "7.20-6": appDuty("1674", "The app may make its downstream holders perform duties on its held data."),
  "4.4-13": syncTokens("323", "4.4-13"),
  "CL-3b": syncTokens("2622", "CL-3b"),
  "4.6-11": recordAddress("408", "4.6-11"),
  "CL-10a": recordAddress("2629", "CL-10a"),
  "8.L2247c": sharedDuty(
    "2247",
    "The app selects the context and chooses to continue with the cursor issued for it.",
    "The service preserves the grant, path, query context and version when forwarding continuation.",
    ["hosted-client/list-preserves-continuation-context"]
  ),
  "8.L2247d": sharedDuty(
    "2247",
    "The app restarts pagination without the old cursor when it changes context.",
    "The service sends the new context without reusing the preceding cursor.",
    ["hosted-client/list-restarts-without-old-cursor"]
  ),
  "7.16-1": appDuty("1582", `${APP_DISCONNECT} The app explains what happens to its held copy.`),
  "7.16-2": appDuty("1582", `${APP_DISCONNECT} The app offers keep and delete with neither preselected.`),
  "CL-25a": appDuty(
    "2644",
    `${APP_DISCONNECT} The app explains the effects and offers both choices without a default.`
  ),
  "7-1569-2": sharedDuty(
    "1569",
    "The app obtains the owner's choice when the owner directs it to revoke the grant.",
    "The service refuses an omitted choice at its API and conveys the explicit disposition on revocation.",
    [
      "hosted-client/disconnect-requires-an-explicit-choice",
      "CL-21/observed-client-revocation-conveys-the-owner-choice@7-1569-2",
    ]
  ),
  "6.L1090-2": sharedDuty(
    "1090",
    "The app judges which Appendix A purpose is semantically adequate.",
    "The service sends its Appendix A fallback when the app omits a purpose.",
    ["hosted-client/selection-defaults-to-an-appendix-a-purpose"]
  ),
  "6.L1091-1": sharedDuty(
    "1091",
    "The app writes a meaningful owner-facing description and decides whether to supply one for a standard purpose.",
    "The service carries standard-purpose descriptions unchanged and refuses a blank custom-purpose description.",
    ["hosted-client/selection-preserves-purpose-description"]
  ),
  "6.11-21": projection("1210", "6.11-21"),
  "S11-data-minimization-1": projection("2799", "S11-data-minimization-1"),
  "7.24-4": retentionGate("1847", "7.24-4"),
  "CL-6a": retentionGate("2625", "CL-6a"),
  "7-1597-0": firstUse("1597", "7-1597-0"),
  "CL-20a": firstUse("2639", "CL-20a"),
  "7-reconciliation-1603": beforeFurtherUse("1603", "7-reconciliation-1603"),
  "S10-revocation-24": beforeFurtherUse("2787", "S10-revocation-24"),
  "CL-9c": beforeFurtherUse("2628", "CL-9c"),
  "CL-21c": beforeFurtherUse("2640", "CL-21c"),
  "7.18-9": erasureReceipt(
    "1640",
    "CL-22/records-first-authenticated-lifecycle-receipt",
    "CL-22/records-owner-delete-as-first-receipt"
  ),
  "7.18-10": erasureReceipt("1640", "CL-22/receipt-events-do-not-restart-deletion-deadline"),
  "CL-22c": erasureReceipt("2641", "CL-22/C4-first-receipt-survives-redelivery@CL-22c"),
  "C4-2": erasureReceipt("2679", "CL-22/C4-first-receipt-survives-redelivery@C4-2"),
  "7-erasure-1637": deletionDeadline("1637"),
  "C4-1": deletionDeadline("2679"),
  "7.18-18": erasureRecord("1648", "CL-26/instruction-record-matches-observed-events-and-parties"),
  "CL-26a": erasureRecord("2645", "CL-26/C4-instruction-record-holds-times-parties-and-no-data"),
  "7-1633-0": stopUse("1633", "hosted-client/withholds-in-flight-read-on-erasure@7-1633-0"),
  "7.18-6": stopUse("1633", "hosted-client/withholds-in-flight-read-on-erasure@7.18-6"),
  "7.18-7": stopUse("1633", "hosted-client/withholds-in-flight-read-on-late-erasure@7.18-7"),
  "CL-22a": stopUse(
    "2641",
    "hosted-client/withholds-in-flight-read-on-erasure@CL-22a",
    "hosted-client/withholds-in-flight-read-on-late-erasure@CL-22a",
    "hosted-client/withholds-in-flight-read-after-as-outage@CL-22a"
  ),
  "C2-1": stopUse("2678", "hosted-client/withholds-in-flight-read-on-erasure@C2-1"),
  "C2-4": stopUse("2678", "hosted-client/withholds-in-flight-read-past-deadline"),
  "C2-5": stopUse("2678", "hosted-client/withholds-in-flight-read-on-late-erasure@C2-5"),
  "C2-6": stopUse("2678", "hosted-client/withholds-in-flight-read-after-as-outage@C2-6"),
};

const DUTIES_BY_FACT = {
  selectionAndApproval: ["6.L1090-2", "6.L1091-1", "6.11-21", "S11-data-minimization-1", "7-1542-0"],
  deliveryAndSync: [
    "4.4-13",
    "CL-3b",
    "4.6-11",
    "CL-10a",
    "8.L2247c",
    "8.L2247d",
    "7-1597-0",
    "CL-20a",
    "7.24-4",
    "CL-6a",
  ],
  reconciliation: ["7-reconciliation-1603", "S10-revocation-24", "CL-9c", "CL-21c"],
  inFlightReadCessation: ["7-1633-0", "7.18-6", "7.18-7", "CL-22a", "C2-1", "C2-4", "C2-5", "C2-6"],
  erasureAndDisconnect: [
    "7.16-1",
    "7.16-2",
    "CL-25a",
    "7-1569-2",
    "7.18-9",
    "7.18-10",
    "CL-22c",
    "C4-2",
    "7.18-18",
    "CL-26a",
  ],
};
const FACT_BY_DUTY = new Map(
  Object.entries(DUTIES_BY_FACT).flatMap(([factId, ids]) => ids.map((id) => [id, factId] as const))
);
const HOSTED_DUTIES = Object.fromEntries(
  Object.entries(SERVICE_APP_DUTIES).map(([recordId, duty]) => {
    const factId = FACT_BY_DUTY.get(recordId);
    const source = factId && STATEMENT.facts[factId]?.[0].source;
    return [recordId, source ? { ...duty, declarationSource: source } : duty];
  })
);

const row = (recordId: string, coreLine: number, condition: string, evidence: Evidence): DeclaredInapplicability => ({
  recordId,
  condition: { coreLine, condition },
  evidence,
});
const INAPPLICABLE: readonly DeclaredInapplicability[] = [
  row("5.8-4-cl", 920, "A client meets a view URI it does not recognize.", [...NO_VIEW]),
  row("7.21-7", 1713, "A confidential client sends a lifecycle query.", [...PUBLIC_CLIENT]),
  row("7.21-8", 1713, "A lifecycle request presents a DPoP-bound token.", [...NO_DPOP]),
  row("7.21-12", 1715, "A lifecycle request carries a DPoP proof.", [...NO_DPOP]),
  row("7.21-13", 1715, "A lifecycle request carries a DPoP proof and `token` is an access token.", [...NO_DPOP]),
  row("7-1715-0", 1715, "A client authenticates with a JWT assertion.", [...PUBLIC_CLIENT, ...NO_ASSERTION]),
  row("7-1715-0b", 1715, "A client authenticates with a JWT assertion.", [...PUBLIC_CLIENT, ...NO_ASSERTION]),
  row("6.6-4", 1091, "A detail that carries the AI training permission", [...NO_PROCESSING]),
  row("6.8-12b", 1148, "A processor receives input acquired under a grant not named by the credential.", [
    ...NO_PROCESSING,
  ]),
  row("6.8-19", 1154, "A client requests a processing permission in its own detail", [...NO_PROCESSING]),
  row("6.10-1", 1172, "A detail that carries the AI training permission", [...NO_PROCESSING]),
  row("7.13-2", 1543, "The grant carries a processing permission.", [...NO_PROCESSING]),
  row(
    "7.18-21",
    1650,
    "The client exercises processing authority issued before an erasure instruction's effective time.",
    [...NO_PROCESSING]
  ),
  row("CL-19b", 2638, "The client holds data only under a grant that carries a processing permission.", [
    ...NO_PROCESSING,
  ]),
  row("CL-26b", 2645, "The client exercises already-issued processing authority after effective erasure.", [
    ...NO_PROCESSING,
  ]),
  row("O9a-2", 2707, "A supported registered profile can supply valid processing authority", [...NO_PROCESSING]),
];

/** The fixture statement, reviewed for `FIXTURE_AUDITED_REVISION`; pass another revision to model a stale statement. */
export function hostedClientFixtureDeclarations(revision: string = FIXTURE_AUDITED_REVISION): TargetDeclarations {
  return {
    subjectRevision: revision,
    implementationStatement: STATEMENT,
    hostedClientService: {
      dataHolder: FIXTURE_DATA_HOLDER,
      holdsRecordPayload: false,
      source: CUSTODY[0].source,
    },
    hostedClientDuties: HOSTED_DUTIES,
    inapplicable: INAPPLICABLE,
  };
}
