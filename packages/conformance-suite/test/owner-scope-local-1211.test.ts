// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { ownerQueryNow } from "../src/harness/seed/owner-scopes.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const ID = "8.L1960a";

/** The stand-in as a co-located target: no separated fixture, so the case judges the owner credentials it was given. */
async function observe(change: (family: ResourcesFamily) => ResourcesFamily = (family) => family) {
  const peer = await startResourceStandIn();
  try {
    const { openSeparatedResources: _open, ...family } = peer;
    const probe = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some((record) => record.id === ID));
    assert.ok(probe);
    const outcomes = await runLegacyFamilyAssertions(probe, {
      families: { resources: change({ ...family, resourceTopology: "co-located" }) },
    });
    const result = outcomes.find(({ caseId }) => caseId === `${probe.caseId}@${ID}` || caseId === probe.caseId);
    assert.ok(result);
    return result;
  } finally {
    await peer.close();
  }
}

test("8.L1960a on a co-located target passes when each restricted owner credential reads only its own scope", async () => {
  const result = await observe();
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("8.L1960a on a co-located target fails when a credential called restricted reads the full owner's scope", async () => {
  const result = await observe((family) => {
    const scope = family.fixture.ownerQuery?.blobScope;
    assert.ok(scope && family.ownerToken);
    const full = family.ownerToken;
    return {
      ...family,
      fixture: {
        ...family.fixture,
        ownerQuery: {
          ...family.fixture.ownerQuery,
          blobScope: { ...scope, restrictions: scope.restrictions.map((arm) => ({ ...arm, token: full })) },
        },
      },
    };
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("8.L1960a on a co-located target is not decided when no source or connection credential exists", async () => {
  const result = await observe((family) => {
    const scope = family.fixture.ownerQuery?.blobScope;
    assert.ok(scope);
    return {
      ...family,
      fixture: {
        ...family.fixture,
        ownerQuery: {
          ...family.fixture.ownerQuery,
          blobScope: { ...scope, restrictions: scope.restrictions.filter(({ dimension }) => dimension === "subject") },
        },
      },
    };
  });
  assert.notEqual(result.outcome, "pass", JSON.stringify(result));
  assert.notEqual(result.outcome, "fail", JSON.stringify(result));
});

test("a case is given the first-connection owner credential minted for it, not the one the seed held", () => {
  const seed = { token: "seed", excludedInstance: "b" };
  const fresh = { token: "fresh", excludedInstance: "b" };
  const seeded = { sessionScope: seed, pageCursor: { equivalentView: { stream: "notes" }, narrowerScope: seed } } as unknown as Parameters<typeof ownerQueryNow>[0];
  const now = ownerQueryNow(seeded, { sessionScope: fresh });
  assert.deepEqual([now.sessionScope, now.pageCursor?.narrowerScope], [fresh, fresh]);
  assert.equal(ownerQueryNow(seeded, {}).pageCursor?.narrowerScope, seed, "with no new credential the seed's stays");
});
