// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { RequirementRecord } from "../catalog.ts";

export const SEC7_RECORDS: readonly RequirementRecord[] = [
  {
    id: "7.2-13", coreLine: 1411, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "Declaration display text shown on an earlier consent step that affected an owner choice MUST be recorded in the same way in retained consent evidence, or shown again on final review and bound there.",
    trigger: { kind: "core-condition", coreLine: 1411, condition: "Earlier declaration display text affected an owner choice." },
  },
  {
    id: "7.4-4", coreLine: 1433, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The final approval artifact MUST bind the exact identifier and the receiving client, and retained consent evidence MUST preserve that binding.",
    trigger: { kind: "core-condition", coreLine: 1433, condition: "The owner chooses to disclose a global subject identifier." },
  },
  {
    id: "7.4-5", coreLine: 1433, level: "must-not", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST NOT change a client's `subject.id` between the pairwise value and the chosen identifier in a later grant.",
    trigger: { kind: "core-condition", coreLine: 1433, condition: "A client has a fixed subject identifier." },
  },
  {
    id: "7.4-6", coreLine: 1435, level: "must-not", role: "resource-server", evidenceMethod: "exchange",
    text: "The RS MUST NOT disclose it to a client.",
    trigger: { kind: "core-condition", coreLine: 1435, condition: "The RS holds an internal subject identifier." },
  },
  {
    id: "7.5-1a", coreLine: 1445, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "authenticate each listed grantor;",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7.5-1b", coreLine: 1446, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "verify, before showing a prospective grantor any subject-specific information or accepting their approval, that the grantor may approve the complete proposed disclosure under an explicit deployment or profile policy.",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7.5-1c", coreLine: 1446, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "The AS MUST reject approval when verification fails.",
    trigger: { kind: "core-condition", coreLine: 1446, condition: "Grantor authority verification fails." },
  },
  {
    id: "7.5-1d", coreLine: 1447, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "show each grantor, on the approval surface, that they approve on the subject's behalf and in which capacity;",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7.5-1e", coreLine: 1448, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "bind each grantor and capacity into the final approval artifact with the other decision fields;",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7.5-1f", coreLine: 1449, leadInLine: 1443, level: "must", role: "authorization-server", evidenceMethod: "isolated-control",
    text: "never record a grantor's identity as the subject.",
    trigger: { kind: "core-condition", coreLine: 1443, condition: "The AS issues a grant with grantors." },
  },
  {
    id: "7-reconciliation-1603", coreLine: 1603, leadInLine: 1601, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "a read or refresh fails in a way that shows the grant may have ended, such as HTTP 401 with Bearer error `invalid_token`, `grant_revoked`, `grant_expired`, `package_child_inactive`, or `invalid_grant` from the token endpoint;",
    trigger: { kind: "core-condition", coreLine: 1603, condition: "A read or refresh fails in a way that shows the grant may have ended." },
  },
  {
    id: "7-reconciliation-1604", coreLine: 1604, leadInLine: 1601, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "the client resumes from suspension or power-off after an attempt fell due.",
    trigger: { kind: "core-condition", coreLine: 1604, condition: "The client resumes after an attempt fell due." },
  },
  {
    id: "7-erasure-1637", coreLine: 1637, leadInLine: 1635, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "its first authenticated receipt of the instruction plus the deletion bound;",
    trigger: { kind: "core-condition", coreLine: 1635, condition: "An erasure instruction applies." },
  },
  {
    id: "7-erasure-1638", coreLine: 1638, leadInLine: 1635, level: "must", role: "client", evidenceMethod: "isolated-control",
    text: "each record's [retention ceiling](#grant-retention).",
    trigger: { kind: "core-condition", coreLine: 1635, condition: "An erasure instruction applies." },
  },
];
