// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { startClientFixture } from "../client-adapter.ts";
import type { ResourceStandIn } from "../families/resources.ts";

/** A fresh, in-process peer for resource metadata and challenge exchanges. */
export async function startResourceStandIn(): Promise<ResourceStandIn> {
  const peer = await startClientFixture();
  return {
    kind: "resources",
    resource: peer.url,
    protectedUrl: `${peer.url}/v1/streams`,
    limits: ["Only protected resource metadata and authentication challenges are assessed by this fixture."],
    controls: peer.tokenLifecycle.controls,
    close: peer.close,
    fault(id) {
      peer.configureFault(id === "RS-16" ? (request) =>
        request.path === "/.well-known/oauth-protected-resource"
          ? { status: 200, body: { resource: peer.url } }
          : undefined : undefined);
    },
  };
}
