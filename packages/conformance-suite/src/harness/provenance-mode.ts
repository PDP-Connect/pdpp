// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Whether the provenance flag is on for the run in progress, for a case that must change what it requires (a restart
// read back). The suite sets it once per run from the target's `enforceProvenance`; the result builder takes the same
// value as an argument.

import { AsyncLocalStorage } from "node:async_hooks";
import type { ProvenanceEnforcement } from "../report/evidence-origin.ts";
import type { AssertionResult } from "../report/result.ts";

const enforced = new AsyncLocalStorage<ProvenanceEnforcement | undefined>();
const liveFamilyAssertions = new WeakSet<AssertionResult>();

export const currentProvenance = () => enforced.getStore();
export const provenanceEnforced = (): boolean => currentProvenance() !== undefined;

/** Run cases with the same provenance inputs the assessment receives. */
export function withProvenanceFlag<T>(on: boolean | ProvenanceEnforcement, run: () => T): T {
  return enforced.run(on === true ? {} : on || undefined, run);
}

/** Retain the identity of the final result the live family runner wrote. This authority does not serialize. */
export function recordLiveFamilyAssertion(result: AssertionResult): AssertionResult {
  if (provenanceEnforced()) {
    liveFamilyAssertions.add(result);
  }
  return result;
}

export function isLiveFamilyAssertion(result: AssertionResult): boolean {
  return liveFamilyAssertions.has(result);
}
