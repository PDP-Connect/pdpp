// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Whether the provenance flag is on for the run in progress, for a case that must change what it requires (a restart
// read back). The suite sets it once per run from the target's `enforceProvenance`; the result builder takes the same
// value as an argument.

import { AsyncLocalStorage } from "node:async_hooks";

const enforced = new AsyncLocalStorage<boolean>();

/** True while a run with the provenance flag on is in progress. */
export const provenanceEnforced = (): boolean => enforced.getStore() === true;

/** Run `run` with the provenance flag as given. */
export function withProvenanceFlag<T>(on: boolean, run: () => T): T {
  return enforced.run(on, run);
}
