// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** Core 1443: "An authorization server that issues a grant with `grantors` MUST". */
export const REPRESENTATIVE_APPROVAL_CASE_RECORDS: Readonly<Record<string, string>> = {
  "AS-23/each-listed-grantor-approves-the-same-final-revision-before-issuance": "AS-23a",
  "AS-23/authority-is-verified-before-subject-information-and-approval": "7.5-1b",
  "AS-23/artifact-and-retained-evidence-bind-each-grantor-and-capacity": "7.5-1e",
  "AS-23/approval-surface-states-the-subject-and-capacity": "7.5-1d",
  "AS-23/grantor-identity-never-becomes-the-subject": "7.5-1f",
  "AS-23/unauthorized-grantor-sees-no-subject-information-and-cannot-approve": "7.5-1c",
};
