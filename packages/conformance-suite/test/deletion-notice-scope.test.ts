// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import { request } from "../src/harness/http.ts";
import type { OwnerLifecycleFixture } from "../src/harness/owner-lifecycle.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { OWNER_PROCESSING_CASES } from "../src/tests/owner-processing-lifecycle.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const ADVERTISED_PERMISSION = /advertised processing permission/iu;
const allCases = [...OWNER_ENDING_CASES, ...OWNER_PROCESSING_CASES];
type FixtureEdit = (fixture: OwnerLifecycleFixture) => OwnerLifecycleFixture;
interface Notice {
  outage?: string;
}
interface Review {
  grants: { delete?: Notice }[];
}

async function judge(recordId: string, change: FixtureEdit, processing = false) {
  const peer = await startClientFixture();
  try {
    if (processing) {
      peer.tokenLifecycle.ownerLifecycleFault("processing-clean");
    }
    const scenario = allCases.find(({ requirements }) => requirements.some(({ id }) => id === recordId));
    const open = peer.tokenLifecycle.openOwnerLifecycle;
    assert.ok(scenario && open);
    const outcomes = await runLegacyFamilyAssertions(scenario, {
      families: { tokens: { ...peer.tokenLifecycle, openOwnerLifecycle: async () => change(await open()) } },
    });
    return outcomes[scenario.requirements.findIndex(({ id }) => id === recordId)];
  } finally {
    await peer.close();
  }
}

function changeNotices(change: (notice: Notice) => Notice, selected = false): FixtureEdit {
  return (fixture) => {
    const history = fixture.ownerHistory;
    assert.ok(history);
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        endingSurfaces: history.endingSurfaces.map((surface) => {
          const { endpoint, review, reviewDisposition } = surface;
          if (surface.kind !== "interactive" || !endpoint) {
            return surface;
          }
          const reviewEndpoint = endpoint;
          function capture(reply: PdppResponse) {
            const value = reply.json as Review;
            assert.ok(Array.isArray(value.grants) && value.grants.length > 0);
            const grants = value.grants.map((row) => (row.delete ? { ...row, delete: change(row.delete) } : row));
            // The suite captures the synthetic response body itself, rather than editing an already-captured object.
            return request(reviewEndpoint, reviewEndpoint, {
              fetch: () => Promise.resolve(Response.json({ ...value, grants })),
            });
          }
          return {
            ...surface,
            ...(!selected && review && { review: async (scope) => capture(await review(scope)) }),
            ...(selected &&
              reviewDisposition && {
                reviewDisposition: async (scope, disposition) => capture(await reviewDisposition(scope, disposition)),
              }),
          };
        }),
      },
    };
  };
}

const ordinaryOutage =
  "If the server never answers again, the client may keep and use the data for the approved purpose until the retention ceiling, or indefinitely if there is no limit.";

test("ordinary-grant wording passes both deletion notice checks without a processing sentence", async () => {
  const ordinary = changeNotices((notice) => ({ ...notice, outage: ordinaryOutage }));
  assert.equal((await judge("7.15-12", ordinary))?.outcome, "pass");
  // AS-43a is Not applicable on an issuer that advertises no processing permission (Core 1650): the owner's stop-time
  // display is owed only where a processing grant covers the data, so the notice wording is judged by 7.15-12 alone.
  assert.equal((await judge("AS-43a", ordinary))?.outcome, "not-applicable");
  const missingOrdinaryOutage = changeNotices((notice) => ({ ...notice, outage: "The outage is permanent." }));
  // Wording the suite cannot read as the outage statement is not a contradiction: it needs review, not a Fail (Core 1652).
  assert.equal((await judge("7.15-12", missingOrdinaryOutage))?.outcome, "not-verified");
  assert.equal((await judge("AS-43a", missingOrdinaryOutage))?.outcome, "not-applicable");
});

test("the selected delete of a processing grant still requires the no-authority statement", async () => {
  assert.equal((await judge("7.18-28", (fixture) => fixture, true))?.outcome, "pass");
  const missingAuthority = changeNotices(
    (notice) => ({ ...notice, outage: "If the server never answers again, the client may keep the data." }),
    true
  );
  // Keeping the data is stated but the no-authority sentence is not found in this field: needs review, not a Fail.
  assert.equal((await judge("7.18-28", missingAuthority, true))?.outcome, "not-verified");
});

test("a partly prepared processing roster is Not verified, without hiding a known ordinary-roster failure", async (t) => {
  let metadataUrl: string | undefined;
  let reviewedPartlyPreparedRoster = false;
  const fetchOriginal = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const response = await fetchOriginal(input, init);
    if (metadataUrl === undefined || String(input) !== metadataUrl || !response.ok) {
      return response;
    }
    const metadata = (await response.json()) as Record<string, unknown>;
    const permissions = metadata.pdpp_processing_permissions_supported;
    assert.ok(Array.isArray(permissions) && permissions.length === 1);
    return Response.json({
      ...metadata,
      // The first synthetic permission issues normally; the fixture has no profile for the second.
      pdpp_processing_permissions_supported: [...permissions, "https://example.test/second-processing-permission"],
    });
  });
  const partial: FixtureEdit = (fixture) => {
    ({ metadataUrl } = fixture);
    const { ownerHistory: history } = fixture;
    assert.ok(history);
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        endingSurfaces: history.endingSurfaces.map((surface) => {
          const { review } = surface;
          return {
            ...surface,
            ...(review && {
              async review(scope) {
                const reply = await review(scope);
                const value = reply.json as Review;
                reviewedPartlyPreparedRoster ||= value.grants.length > 3;
                return reply;
              },
            }),
          };
        }),
      },
    };
  };
  const outcome = await judge("AS-41b", partial, true);
  assert.ok(reviewedPartlyPreparedRoster, "the review actually includes an issued processing grant");
  assert.ok(outcome?.outcome === "not-verified", JSON.stringify(outcome));
  assert.match(outcome.missingInput, ADVERTISED_PERMISSION);
  const failed = await judge(
    "AS-41b",
    (fixture) => ({ ...partial(fixture), ownerEnd: () => Promise.resolve({ acknowledged: false, status: 500 }) }),
    true
  );
  // Since c464fbf893 AS-41b, a summary statement, files a roster departure under the MUST that carries it (7.15-2,
  // Core 1566): the known failure stays visible as that record's violation instead of an AS-41b Fail.
  assert.ok(failed?.outcome === "not-verified", JSON.stringify(failed));
  assert.equal(failed.blockedBy, "7.15-2");
  assert.match(failed.missingInput, /separately ended grant with held data/u);
  assert.equal(outcome.blockedBy, undefined);
});
