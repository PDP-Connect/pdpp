// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** Scripted response metadata; no requests, credentials, or server state. */
export const v1BearerChallenges = {
  normal: [401, 'Basic realm="other", bearer realm="example"'],
  quotedOnly: [401, 'Basic realm="example, Bearer auth"'],
  parameterOnly: [401, 'Basic realm="other", Bearer = "parameter"'],
  missing: [401, null],
  nonDecision: [503, "Bearer"],
} as const;
