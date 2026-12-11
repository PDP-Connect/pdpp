// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An in-process authorization-server stand-in for the CLI run tests: no network beyond loopback.
// It supplies only the token family, so every other duty is honestly Not verified.
// PDPP_TEST_FAULT names one token-lifecycle requirement the stand-in should break.

import type { TargetAdapter, TargetCapabilities } from "../../src/harness/adapter.ts";
import { startClientFixture } from "../../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../../src/harness/families/tokens.ts";

const capabilities: TargetCapabilities = {
  blobs: false,
  incrementalSync: false,
  ownerTokens: false,
  refreshTokens: false,
  selfExport: false,
  separatedDeployment: false,
  singleUseGrants: false,
  views: false,
};

export const CLOCK = Date.parse("2026-12-01T00:00:00Z");
export const SUBJECT_PINS = {
  party: { id: "operator-app" },
  artifactSha256: ["a".repeat(64)],
  configSha256: "b79606fb3afea5bd1609ed40b622142f1c98125abcfe89a76a661b0e8e343910",
} as const;

export default function target(): TargetAdapter {
  let peer: Awaited<ReturnType<typeof startClientFixture>> | undefined;
  const adapter = {
    targetId: "run-report stand-in",
    subject: SUBJECT_PINS,
    targetVersion: "1",
    baseUrl: "http://127.0.0.1:1",
    roles: ["authorization-server"],
    capabilities,
    async setup() {
      peer = await startClientFixture(
        undefined,
        { clientId: "fixture-client", clientSecret: "synthetic + secret" },
        undefined,
        undefined,
        {
          clock: () => CLOCK,
        }
      );
      peer.tokenLifecycle.fault(process.env.PDPP_TEST_FAULT as TokenLifecycleFault | undefined);
      adapter.families = { tokens: peer.tokenLifecycle };
      return { streams: [] };
    },
    async teardown() {
      await peer?.close();
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
  } as unknown as TargetAdapter & { families?: TargetAdapter["families"] };
  return adapter;
}
