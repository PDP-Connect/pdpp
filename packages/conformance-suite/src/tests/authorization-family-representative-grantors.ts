// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { unavailableMember } from "../harness/family.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { assessRepresentativeGrantorIds, tryRepresentativeGrant } from "./authorization-family-grants.ts";
import { defineAuthorizationCase } from "./authorization-family-support.ts";

/**
 * Core 1390: a grantor identifier is "pairwise for the grant's client". The record's Core condition is that
 * representatives approved on the subject's behalf, so it has its own case: it needs three representative grants, and a
 * target with no representative approval never runs it. The case cites only this record so that the target's
 * `representative-approval` declaration can close it (the tie guard refuses a test that also cites an unconditional record).
 */
export const AUTHORIZATION_REPRESENTATIVE_GRANTOR_CASES = [
  defineAuthorizationCase(
    ["7-1390-10"],
    "representative-grantor-ids-are-pairwise",
    async (family): Promise<AssertionOutcome> => {
      const { otherClient: other, representativeSessions } = family;
      if (!representativeSessions) {
        return {
          outcome: "not-run",
          reason: reason.control(
            "representativeSessions",
            unavailableMember(family, "representativeSessions", "Authorized representative sessions")
          ),
        };
      }
      if (!other) {
        return {
          outcome: "not-run",
          reason: reason.control("otherClient", "A second synthetic client for the same owner and instance"),
        };
      }
      // One grant for each client, and a second for the first client to show its grantors[] are stable.
      const grants = [
        await tryRepresentativeGrant(family, family.client),
        await tryRepresentativeGrant(family, family.client),
        await tryRepresentativeGrant(family, other),
      ];
      return (
        assessRepresentativeGrantorIds(grants) ?? {
          outcome: "not-run",
          reason: reason.fixture(
            "representative-grants",
            "Three grants every authorized representative approved: two for one client and one for a second client."
          ),
        }
      );
    }
  ),
];
