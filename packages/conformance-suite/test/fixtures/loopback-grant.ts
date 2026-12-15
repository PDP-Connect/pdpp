// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Tests that start the product in another process reach it over loopback. The shared network guard allows only addresses
// a server bound inside the process itself, so each test names the one address it expects the product to take, and takes the
// grant back when the run ends. A child process keeps the guard too, and is given exactly the origins it is meant to reach.

// The guard module ships as plain JavaScript without types, so it is loaded by path and typed here.
const guard = (await import(new URL("../../../../scripts/hermetic/guard-runtime.mjs", import.meta.url).href)) as {
  registerEphemeralOrigin(url: string): void;
  unregisterEphemeralOrigin(url: string): void;
};

const originOf = (port: number) => `http://127.0.0.1:${port}`;

/** The loopback ports a test run has allowed so far, so that one call takes every grant back. */
export class LoopbackGrants {
  private readonly ports = new Set<number>();

  /** Pass this as RunOptions.portChosen. */
  readonly allow = (port: number): void => {
    if (!this.ports.has(port)) {
      this.ports.add(port);
      guard.registerEphemeralOrigin(originOf(port));
    }
  };

  /** Take back every grant; a port that a later process binds is refused again. */
  revoke(): void {
    for (const port of this.ports) {
      guard.unregisterEphemeralOrigin(originOf(port));
    }
    this.ports.clear();
  }
}

/** Allow one port for the rest of the test process, for a test that owns the whole process. */
export function allowLoopbackPort(port: number): void {
  guard.registerEphemeralOrigin(originOf(port));
}

const GRANT_PRELOAD = new URL("./grant-origins.preload.mjs", import.meta.url).href;

/**
 * The environment for a command a test runs as a child process. The child keeps the network guard it inherits and may reach
 * the origins listed here, one by one; an address it falls back to on its own is refused as it is in the test process.
 */
export function guardedChildEnvironment(environment: NodeJS.ProcessEnv, origins: readonly string[]): NodeJS.ProcessEnv {
  const options = environment.NODE_OPTIONS ?? "";
  return {
    ...environment,
    NODE_OPTIONS: `${options} --import ${GRANT_PRELOAD}`.trim(),
    PDPP_TEST_GRANT_ORIGINS: origins.join(","),
  };
}
