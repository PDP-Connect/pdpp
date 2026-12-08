// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What UU API declares about its own outcomes. UU is a hosted client service: it runs the protocol for the apps that
// use it, and each such app is the Core client, with its own client_id, grant and purpose, and holds its own data.
//
// A declaration fills only what no case observed. An observed Pass, Fail or Not applicable stands over every entry
// here. Sources name UU API's own code; the suite does not read them, so each entry is the maker's statement.

import type { AssertionEvidence } from "../report/result.ts";
import type {
  DeclaredInapplicability,
  RequiredStatement,
  TargetDeclarations,
} from "../requirements/declared-outcomes.ts";

type Evidence = readonly [AssertionEvidence, ...AssertionEvidence[]];

const row = (recordId: string, coreLine: number, condition: string, evidence: Evidence): DeclaredInapplicability => ({
  recordId,
  condition: { coreLine, condition },
  evidence,
});

const PUBLIC_CLIENT: AssertionEvidence = {
  source: "UU API client metadata: cimd.ts:99",
  observation:
    "UU API publishes token_endpoint_auth_method `none`: it is a public client, so no UU request authenticates as a confidential client or with a client assertion.",
};

const NO_DPOP_CODE: AssertionEvidence = {
  source: "UU API source tree (src)",
  observation: "The source holds no DPoP code: UU API presents no DPoP-bound token and sends no DPoP proof.",
};

const NO_ASSERTION_CODE: AssertionEvidence = {
  source: "UU API source tree (src)",
  observation: "The source holds no client_assertion code: UU API signs and sends no JWT assertion.",
};

const NO_VIEW: AssertionEvidence = {
  source: "UU API source: sessions.ts, consent.ts (StreamInput)",
  observation:
    "UU API's session input has no `view` member: it sends no view, so it never meets a view URI it does not recognize.",
};

const NO_PROCESSING_PERMISSION: AssertionEvidence = {
  source: "UU API source: sessions.ts:195, selection.ts",
  observation:
    "UU API refuses the processing_permissions member in a session: no UU API detail asks for a processing permission and no UU API grant carries one.",
};

const NO_REGISTERED_PROFILE: AssertionEvidence = {
  source: "Core v0.1.0 (cases C7 and O9a)",
  observation:
    "Core v0.1.0 registers no processing permission profile, so no processing authority and no defining profile exist for UU API to hold or exercise.",
};

const STATEMENT =
  "No UU API decision, response or stored state depends on grant.source.kind, except that UU API echoes it as source_kind (consent.ts:709, lifecycle.ts:260).";

/**
 * The Core conditions UU API shows false. Each condition is the record's own, with its Core line: the plan refuses a
 * declaration whose condition or line differs from the record's.
 */
const INAPPLICABLE: readonly DeclaredInapplicability[] = [
  row("5.8-4-cl", 920, "A client meets a view URI it does not recognize.", [NO_VIEW]),
  row("7.21-7", 1713, "A confidential client sends a lifecycle query.", [PUBLIC_CLIENT]),
  row("7.21-8", 1713, "A lifecycle request presents a DPoP-bound token.", [NO_DPOP_CODE]),
  row("7.21-12", 1715, "A lifecycle request carries a DPoP proof.", [NO_DPOP_CODE]),
  row("7.21-13", 1715, "A lifecycle request carries a DPoP proof and `token` is an access token.", [NO_DPOP_CODE]),
  row("7-1715-0", 1715, "A client authenticates with a JWT assertion.", [PUBLIC_CLIENT, NO_ASSERTION_CODE]),
  row("7-1715-0b", 1715, "A client authenticates with a JWT assertion.", [PUBLIC_CLIENT, NO_ASSERTION_CODE]),
  row("6.6-4", 1091, "A detail that carries the AI training permission", [NO_PROCESSING_PERMISSION]),
  row("6.8-12b", 1148, "A processor receives input acquired under a grant not named by the credential.", [
    NO_PROCESSING_PERMISSION,
    NO_REGISTERED_PROFILE,
  ]),
  row("6.8-19", 1154, "A client requests a processing permission in its own detail", [NO_PROCESSING_PERMISSION]),
  row("6.10-1", 1172, "A detail that carries the AI training permission", [NO_PROCESSING_PERMISSION]),
  row("7.13-2", 1543, "The grant carries a processing permission.", [NO_PROCESSING_PERMISSION]),
  row(
    "7.18-21",
    1650,
    "The client exercises processing authority issued before an erasure instruction's effective time.",
    [NO_PROCESSING_PERMISSION, NO_REGISTERED_PROFILE]
  ),
  row("CL-19b", 2638, "The client holds data only under a grant that carries a processing permission.", [
    NO_PROCESSING_PERMISSION,
  ]),
  row("CL-26b", 2645, "The client exercises already-issued processing authority after effective erasure.", [
    NO_PROCESSING_PERMISSION,
    NO_REGISTERED_PROFILE,
  ]),
  row("O9a-2", 2707, "A supported registered profile can supply valid processing authority", [NO_REGISTERED_PROFILE]),
];

const REQUIRED_STATEMENTS: readonly RequiredStatement[] = [
  { recordId: "CL-8a", statement: STATEMENT },
  { recordId: "CL-8b", statement: STATEMENT },
];

export const UU_API_DECLARATIONS: TargetDeclarations = {
  hostedClientService: {
    dataHolder:
      "the app that uses UU API: it is the Core client, with its own client_id, grant and purpose, and it holds the data",
    holdsRecordPayload: false,
    source:
      "UU API runs the protocol for each app it serves and keeps no record payload of its own (maker's declaration)",
  },
  inapplicable: INAPPLICABLE,
  requiredStatements: REQUIRED_STATEMENTS,
};
