// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Operator control for the AS-21 persisted-reader cases: give one of two stored grants a record this build does not support,
// while the throwaway server is stopped, and start the server again. Core's rule (Version layering, AS item 21) starts from
// unsupported persisted authorization state, so the damage is the premise: it is made in the database file from outside the
// product (vana-ps-stored-grant.ts), never by a route, and the control is the other grant of the same server, which stays as
// issued. The two grants were issued through the ordinary routes before the stop.
//
// The server keeps no counters at its authorization reader and the kit adds none, so the observation names no counts: the
// case judges what the server decides for the control and for the candidate. The inputs it names are read back from the
// stopped store's rows, not from what the edit meant to write.

import type { LifecycleFixture } from "@pdpp/conformance-suite";
import type { VanaClockProcess } from "./vana-ps-clock-process.ts";
import { editStoredGrant, readStoredGrant, type StoredGrantReading, withoutClient, withoutRequiredFields, withVersion } from "./vana-ps-stored-grant.ts";

type Open = NonNullable<LifecycleFixture["openPersistedAuthorization"]>;

/**
 * The versions this build reads (packages/core/src/pdpp/types.ts PDPP_GRANT_VERSION, PDPP_GRANT_VERSION_CANDIDATE,
 * PDPP_GRANT_VERSION_V02). The candidate's version is another version of the same writer, in the minor range this build
 * does not know: an unsupported major is answered with a version error of its own (RS-11), which is a different rule.
 */
export const SUPPORTED_GRANT_VERSIONS: readonly string[] = ["0.1.0", "0.1.0-candidate", "0.2.0"];
const UNKNOWN_VERSION = "0.9.0";

const DAMAGE = {
  "unknown-version": withVersion(UNKNOWN_VERSION),
  "missing-binding": withoutClient,
  // The shape written before the locked rules (no required-fields list on a stream), under a version this build supports.
  "unsupported-shape": withoutRequiredFields,
} as const;

const input = ({ grantId, grantShape, hasClientBinding, version }: StoredGrantReading) => ({ grantId, grantShape, hasClientBinding, version });

export function persistedReaderMember(process: Pick<VanaClockProcess, "restart">): Open {
  return async (controlId, candidateId, example) => {
    let control: StoredGrantReading | undefined;
    let candidate: StoredGrantReading | undefined;
    await process.restart(async (stateDir) => {
      // Sealed: the integrity value is rewritten, so the record is intact and the reader's answer is about its version or shape.
      candidate = editStoredGrant(stateDir, candidateId, DAMAGE[example], "sealed");
      control = readStoredGrant(stateDir, controlId);
    });
    if (!(control && candidate)) return null;
    return { inputs: [input(control), input(candidate)], supportedVersions: SUPPORTED_GRANT_VERSIONS };
  };
}
