// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CoreCondition } from "./catalog.ts";

export type RequestClass =
  | "authorization-request"
  | "owner-review"
  | "owner-review-resolution"
  | "owner-approval"
  | "token-exchange"
  | "grant-issuance"
  | "resource-read"
  | "as-metadata"
  | "rs-metadata"
  | "lifecycle-recovery";

export interface AcceptanceDuty {
  readonly mayRefuse?: readonly {
    readonly citation: CoreCondition;
    readonly when: "owner-dependent" | "local-policy";
    readonly fixture: string;
  }[];
  /** The catalog record that requires acceptance when the suite has proved the antecedents. */
  readonly mustAccept?: { readonly recordId: string };
  readonly requestClass: RequestClass;
  readonly stage: "public" | "authenticated" | "after-approval";
}

export const ACCEPTANCE_DUTIES: readonly AcceptanceDuty[] = [
  { requestClass: "authorization-request", stage: "public", mustAccept: { recordId: "AS-1" } },
  {
    requestClass: "authorization-request",
    stage: "authenticated",
    mayRefuse: [
      {
        citation: {
          coreLine: 1228,
          condition:
            "The AS MUST report an authorization refusal caused by source or instance ineligibility or failed representative-authority verification as `access_denied` in the OAuth binding.",
        },
        when: "owner-dependent",
        fixture: "owner-eligible-state",
      },
      {
        citation: {
          coreLine: 1023,
          condition:
            "the server MAY still deny authorization, rate-limit the client, or require a registry-derived trust or admission result, under local policy and for any reason other than the absence of preregistration.",
        },
        when: "local-policy",
        fixture: "admitted-test-client",
      },
    ],
  },
  // A general adapter's arrangement call does not establish a Core duty to accept that specific exchange.
  { requestClass: "owner-review", stage: "authenticated" },
  // Core 1244: expand declared presets, views and wildcards before applying owner choices.
  { requestClass: "owner-review-resolution", stage: "authenticated", mustAccept: { recordId: "6.13-1" } },
  { requestClass: "owner-approval", stage: "after-approval" },
  { requestClass: "token-exchange", stage: "after-approval" },
  { requestClass: "grant-issuance", stage: "after-approval" },
  // 1962 requires returning records only after all the checks in this section have passed.
  { requestClass: "resource-read", stage: "authenticated", mustAccept: { recordId: "8.L1962a" } },
  { requestClass: "as-metadata", stage: "public" },
  { requestClass: "rs-metadata", stage: "public", mustAccept: { recordId: "8.5-1" } },
  // The actual 1717 inventory record, not the broader Section 9 summary AS-47 (2563).
  { requestClass: "lifecycle-recovery", stage: "public", mustAccept: { recordId: "7.21-18" } },
  { requestClass: "lifecycle-recovery", stage: "after-approval", mustAccept: { recordId: "7-1808-0" } },
];

export function dutyFor(requestClass: RequestClass, stage: AcceptanceDuty["stage"]): AcceptanceDuty | undefined {
  return ACCEPTANCE_DUTIES.find((duty) => duty.requestClass === requestClass && duty.stage === stage);
}

/**
 * The record that holds the duty not to refuse an owner-dependent request in public (row B2). Its Core line says the
 * AS treats an infeasible-but-valid selection as an owner-dependent failure, never as malformed authorization details.
 */
export const PUBLIC_OWNER_ELIGIBILITY_RECORD_ID = "AS-2c";

const DUTY_RECORD_IDS: ReadonlySet<string> = new Set([
  PUBLIC_OWNER_ELIGIBILITY_RECORD_ID,
  ...ACCEPTANCE_DUTIES.flatMap(({ mustAccept }) => (mustAccept ? [mustAccept.recordId] : [])),
]);

/** Whether the suite attributes refusals to this record, so that a violation it proves is an explicit Core duty. */
export const isAcceptanceDutyRecord = (recordId: string): boolean => DUTY_RECORD_IDS.has(recordId);
