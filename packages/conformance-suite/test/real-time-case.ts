// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Test helper (not a test file): cases that wait for a grant to end in real time. They cannot run on a fixture whose clock
// is held at a fixed instant, and a seeded fault that does not name one of them leaves its result as in a clean run, so the
// clean run is waited for once per test file and shared.

// A 4 s lifetime keeps each real wait near 6 s (lifetime plus the case's 2 s margin) and leaves room for the owner approval.
process.env.PDPP_CONFORMANCE_SHORT_GRANT_SECONDS ??= "4";

const clean = new Map<string, Promise<unknown>>();

/** A case says so itself (`realTime`), the same flag the self-test target reads to let its clock run. */
export const runsOnRealTime = (testCase: { readonly realTime?: true }) => testCase.realTime === true;

/** Fixture options for the peer: a real clock for a real-time case, the held instant for every other. */
export const peerClock = (testCase: { readonly realTime?: true }, held: number) =>
  runsOnRealTime(testCase) ? {} : { clock: () => held };

/** Run live when the case is not a real-time one, or the fault names it. Otherwise share the one clean run. */
export function sharedRealTimeRun<T, F extends string>(
  testCase: { readonly caseId: string; readonly realTime?: true },
  fault: F | undefined,
  namesCase: boolean,
  live: (fault: F | undefined) => Promise<T>
): Promise<T> {
  if (!runsOnRealTime(testCase) || (fault !== undefined && namesCase)) {
    return live(fault);
  }
  const key = `${testCase.caseId}`;
  const known = clean.get(key) as Promise<T> | undefined;
  if (known) {
    return known;
  }
  const started = live(undefined);
  clean.set(key, started);
  return started;
}
