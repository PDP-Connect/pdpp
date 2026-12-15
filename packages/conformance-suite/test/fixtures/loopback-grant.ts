// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Tests that start the product in another process reach it over loopback. The shared network guard allows only addresses
// a server bound inside the test's own process, so each test names the one address it expects the product to take.

import { registerEphemeralOrigin } from "../../../../scripts/hermetic/guard.ts";

/** Allow the guard to pass requests to this loopback port for the rest of the test process. */
export function allowLoopbackPort(port: number): void {
  registerEphemeralOrigin(`http://127.0.0.1:${port}`);
}

/**
 * The environment for a suite or product command run as a child process of a test: the guard is not inherited, because that
 * child's requests go to a product another process started and the guard in the child cannot be told its address.
 */
export function withoutNetworkGuard(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next = { ...environment };
  delete next.PDPP_HERMETIC_GUARD;
  next.NODE_OPTIONS = (next.NODE_OPTIONS ?? "").replace(/--import\s+\S*hermetic\/preload\.mjs\s*/u, "").trim();
  if (next.NODE_OPTIONS === "") {
    delete next.NODE_OPTIONS;
  }
  return next;
}
