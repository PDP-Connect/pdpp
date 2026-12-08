// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Implementation conformance statement in the sense of ISO/IEC 9646-1 and EUDI FCAF.
// Test configuration (endpoints, synthetic catalog, clocks) stays with the launcher and driver.

import type { AssertionEvidence } from "../report/result.ts";
import type {
  DeclaredInapplicability,
  ImplementationStatement,
  TargetDeclarations,
} from "../requirements/declared-outcomes.ts";
import { UU_APP_DUTIES } from "../requirements/other-party.ts";

type Evidence = readonly [AssertionEvidence, ...AssertionEvidence[]];

export const UU_AUDITED_REVISION = "f234ed08d446cbffa6e083521c2e1b6bdb163ea6";

const fact = (source: string, observation: string): Evidence => [{ source, observation }];

const PUBLIC_CLIENT = fact(
  "src/server/pdpp/cimd.ts:99; src/server/pdpp/wire-client.ts:536,641,1001",
  "UU publishes token_endpoint_auth_method none and uses public-client token and lifecycle forms."
);
const NO_DPOP = fact(
  "src/server/pdpp/wire-client.ts:455,563,687,1001",
  "UU accepts Bearer token responses, sends Bearer on protected reads and puts the opaque token in lifecycle forms without a DPoP proof."
);
const NO_ASSERTION = fact(
  "src/server/pdpp/cimd.ts:99; src/server/pdpp/wire-client.ts:536,609,641,1001",
  "UU sends no JWT client assertion for authorization-code, recovery, refresh or lifecycle exchanges."
);
const NO_VIEW = fact(
  "src/server/connect/sessions.ts:255,278; src/server/pdpp/consent.ts:67,199",
  "UU accepts stream and field selections. Its public input and outgoing selection do not carry a view URI."
);
const NO_PROCESSING = fact(
  "src/server/connect/sessions.ts:212,221,262; src/server/pdpp/selection.ts:238",
  "UU refuses processing permissions in requests. Core 0.1.0 registers no permission profile, so this configuration has no usable processing authority."
);
const UU_PROVENANCE_POLICY = fact(
  "src/server/pdpp/wire-client.ts:419; src/server/pdpp/consent.ts:713,884; src/server/pdpp/access.ts:575; src/server/connect/reads.ts:224",
  "UU parses source.kind as a string, stores and exposes it unchanged, and makes read decisions from grant state rather than source kind. The app owns its provenance policy."
);
const CUSTODY = fact(
  "src/server/connect/reads.ts:197,212,224,257,265,284; src/app/app/api/v1/connections/[id]/blobs/[blobId]/route.ts:26; src/server/db/schema.ts:287,418",
  "The source serves payloads through UU to the requesting app. UU holds payloads and bytes in memory for the response and persists no record payloads or derivatives. The app owns any retained copies and derivatives."
);

const STATEMENT: ImplementationStatement = {
  schemaVersion: 1,
  implementation: "vana-com/uu-api 0.1.0",
  revision: UU_AUDITED_REVISION,
  facts: {
    build: fact(
      "package.json:2,3",
      "The UU API package version is 0.1.0. This source review identifies the assessed Git revision."
    ),
    clientAuthentication: PUBLIC_CLIENT,
    dpop: NO_DPOP,
    clientAssertions: NO_ASSERTION,
    views: NO_VIEW,
    processingPermissions: NO_PROCESSING,
    provenancePolicy: UU_PROVENANCE_POLICY,
    custody: CUSTODY,
    refresh: fact(
      "src/server/pdpp/access.ts:396,428,575,587; src/server/pdpp/wire-client.ts:627",
      "UU consumes and rotates refresh tokens on its read-triggered credential path."
    ),
    blobReads: fact(
      "src/server/connect/reads.ts:275; src/app/app/api/v1/connections/[id]/blobs/[blobId]/route.ts:26",
      "UU fetches blob bytes and returns them to the requesting app."
    ),
    grantState: fact(
      "src/server/db/schema.ts:287,315; src/server/pdpp/consent.ts:705; src/server/pdpp/lifecycle.ts:139,643,872",
      "UU persists grant artifacts and terms, issuer and endpoints, encrypted credentials and grant and erasure state, including first receipt and reported disposition."
    ),
    operationalLogs: fact(
      "src/server/connect/reads.ts:190,212,223,240; src/server/db/schema.ts:410; src/server/connect/read-telemetry.ts:13,238; src/server/analytics.ts:19; src/server/connect/connections.ts:81",
      "UU stores read counts and billing metadata in its database and emits read telemetry without record fields. Analytics goes to its configured sink and operational errors go to server logs. The app keeps its processing, disclosure and erasure records."
    ),
    selectionAndApproval: fact(
      "src/server/connect/sessions.ts:221,255,450,454,783; src/server/pdpp/consent.ts:199,741",
      "The app asks to connect and selects sources, scope and terms. UU validates and constructs the request, sends it to Account, redeems the owner-approved handoff and persists replacement grants."
    ),
    deliveryAndSync: fact(
      "src/server/connect/reads.ts:182,205,224,247,275; src/server/pdpp/access.ts:299,321,575",
      "The app initiates reads, selects sync checkpoints or restarts and decides how to use delivered data. UU addresses records and blobs, forwards the read context and pagination inputs, and gates delivery on grant state."
    ),
    inFlightReadCessation: fact(
      "src/server/connect/reads.ts:205,222,224,257,264,265,284,292; src/server/pdpp/access.ts:88,575",
      "UU waits for the upstream read and holds its payload in memory before handing it to the app. The specified cessation point is immediately before that handoff, where UU re-reads the grant and refuses delivery once erasure, revocation or expiry is recorded. UU has no read queue. The in-flight read observations determine whether UU withholds data after learning of erasure."
    ),
    reconciliation: fact(
      "src/server/connect/connections.ts:74; src/server/pdpp/access.ts:533,575; src/server/pdpp/lifecycle.ts:354,949",
      "UU queries lifecycle inline in response to requests or qualifying read and refresh failures. The data-holding app schedules reconciliation and retries, and resumes due attempts after suspension or power-off."
    ),
    erasureAndDisconnect: fact(
      "src/server/connect/connections.ts:156,202,227; src/server/pdpp/lifecycle.ts:643,668,786; src/components/app/connections/disconnect-grant.tsx:9,41",
      "The app obtains and relays owner choices and acts on held data. UU requires explicit disposition, sends lifecycle or revocation exchanges, and persists the resulting grant state. The developer dashboard offers developers a separate disconnect control. The app owns any disconnect flow it offers the owner."
    ),
    lifecycleRecovery: fact(
      "src/server/connect/sessions.ts:748; src/server/pdpp/lifecycle.ts:584,610; src/app/app/api/v1/connections/[id]/lifecycle-recovery/route.ts:1",
      "The app initiates recovery and handles the next owner interaction. UU constructs the recovery request and redeems the approved handoff for a lifecycle credential."
    ),
  },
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
  Object.entries(UU_APP_DUTIES).map(([recordId, duty]) => {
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

/** Keep both revisions so the plan can explain when the reviewed claims cannot be applied. */
export function uuApiDeclarations(revision: string): TargetDeclarations {
  return {
    subjectRevision: revision,
    implementationStatement: STATEMENT,
    hostedClientService: {
      dataHolder: "the app that uses UU API",
      holdsRecordPayload: false,
      source: CUSTODY[0].source,
    },
    hostedClientDuties: HOSTED_DUTIES,
    inapplicable: INAPPLICABLE,
  };
}
