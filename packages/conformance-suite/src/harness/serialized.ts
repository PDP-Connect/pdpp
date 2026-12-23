// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Run work one piece at a time on a shared chain: a later piece starts only when the earlier one settled,
// and a failure does not poison the chain for the pieces after it.

export function serialized<T>(chain: { current: Promise<unknown> }, work: () => Promise<T>): Promise<T> {
  const run = chain.current.then(work, work);
  chain.current = run.catch(() => undefined);
  return run;
}
