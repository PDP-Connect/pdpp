// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Multi-instance (fan-in) grants. Vana's authorization server refuses a stream that lists more than one instance
// handle: packages/core/src/pdpp/approval.ts:515-523 (review) and :730-738 (approve) answer
// `unsupported_instance_fan_in` ("Select one connection per stream"). Core 1184 and 1398 make fan-in something a
// request lists explicitly, not a duty of every authorization server. When the product gives that answer to the
// review the fixture asked for, no fan-in grant can be arranged, and the case stops naming
// `issueMultiInstanceGrant` instead of attributing the review refusal to an owner-review fault. Any other answer
// is passed through unchanged for the suite to classify.

import type { MultiInstanceFixtureWithOwnerScope } from "@pdpp/conformance-suite";
import { isFanInRefusal } from "./vana-account-routes.ts";

export function vanaFanInGrant(
  issue: () => Promise<MultiInstanceFixtureWithOwnerScope | null>
): () => Promise<MultiInstanceFixtureWithOwnerScope | null> {
  return async () => {
    try {
      return await issue();
    } catch (error) {
      if (isFanInRefusal(error)) {
        return null;
      }
      throw error;
    }
  };
}
