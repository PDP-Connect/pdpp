// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 7-1391-5: a co-located target whose ordinary grants carry no `extensions` member has no unknown extension value for
// Core to preserve or ignore. A grant that carries one, or a target with a cooperating issuer, keeps the duty.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { whenNoExtensionValue } from "../src/tests/unknown-extension-absence.ts";

const COLOCATED_ABSENCE = /carries no `extensions` member/u;

test("a co-located target whose ordinary grant has no extensions member is Not applicable under Core 1391", async () => {
  const peer = await startResourceStandIn();
  try {
    const { openSeparatedResources: _fixture, ...withoutIssuer } = peer;
    const colocated: ResourcesFamily = { ...withoutIssuer, resourceTopology: "co-located" };
    const outcome = await whenNoExtensionValue(colocated);
    assert.equal(outcome?.outcome, "not-applicable", JSON.stringify(outcome));
    assert.equal(outcome.condition.coreLine, 1391);
    assert.match(outcome.evidence[0].observation, COLOCATED_ABSENCE);

    // Discovery documents that show one co-located server are the same evidence as a declared topology.
    const documents = [{ source: "discovery documents", observation: "Observed co-located deployment." }] as const;
    const documented = await whenNoExtensionValue(withoutIssuer, documents);
    assert.equal(documented?.outcome, "not-applicable", JSON.stringify(documented));
    assert.ok(documented.evidence.some(({ source }) => source === "discovery documents"));

    const carrying: ResourcesFamily = {
      ...colocated,
      grant: async (streams) => {
        const grant = await peer.grant(streams);
        return {
          ...grant,
          issuedGrant: { ...(grant.issuedGrant as object), extensions: { "https://x.invalid/e": {} } },
        };
      },
    };
    assert.equal(await whenNoExtensionValue(carrying), undefined, "a grant that carries extensions keeps the duty");
    assert.equal(await whenNoExtensionValue(peer), undefined, "a target with a cooperating issuer keeps the duty");
  } finally {
    await peer.close();
  }
});
