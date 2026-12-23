// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * The operator's whole-store backup and restore of a throwaway deployment (Core 315, 321, 601, 2599: history the
 * resource server no longer holds expires the session). Both steps are made from outside the product, on the files
 * the deployment keeps: the deployment is stopped, its whole persisted state is copied or put back, and it is started
 * again. Nothing is edited, no clock moves, and no history is picked out one checkpoint at a time.
 *
 * A case takes a copy while the history it later needs is still present, goes on with ordinary requests that add
 * history, restores the copy, and presents a checkpoint that the restored store never held. A copy can be restored
 * more than once.
 */
export interface WholeStoreBackup {
  /** Stop the deployment, copy all of its persisted state, start it again. Names the copy. */
  readonly capture: () => Promise<string>;
  /** Stop the deployment, replace all of its persisted state with the named copy, start it again. */
  readonly restore: (backup: string) => Promise<void>;
}
