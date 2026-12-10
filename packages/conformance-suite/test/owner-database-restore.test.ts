// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { OWNER_DIRECT_READ_CASES } from "../src/tests/owner-direct-reads.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const NAMES = ["7.23-14b", "7.23-16b"];

for (const id of NAMES) {
  const scenario = OWNER_DIRECT_READ_CASES.find(({ requirements }) => requirements.some((record) => record.id === id));

  test(`${id} without direct-read trace and without a declared database-only restore names the missing restore`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    assert.ok(scenario);
    const open = peer.tokenLifecycle.openOwnerLifecycle;
    assert.ok(open);
    const results = await runLegacyFamilyAssertions(scenario, {
      families: {
        tokens: {
          ...peer.tokenLifecycle,
          openOwnerLifecycle: async () => {
            const fixture = await open();
            const { openDirectReads: _trace, databaseOnlyRestore: _declared, ...history } = fixture.ownerHistory ?? { endingSurfaces: [] };
            return { ...fixture, ownerHistory: history } as typeof fixture;
          },
        },
      },
    });
    const own = results[scenario.requirements.findIndex((record) => record.id === id)];
    assert.equal(own?.outcome, "not-verified");
    assert.match(own.missingInput, /direct read|database-only|trace/iu);
  });

  test(`${id} with a declared database-only restore takes the wire path, not the trace path`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    assert.ok(scenario);
    const open = peer.tokenLifecycle.openOwnerLifecycle;
    assert.ok(open);
    const calls: string[] = [];
    const outcomes = await runLegacyFamilyAssertions(scenario, {
      families: {
        tokens: {
          ...peer.tokenLifecycle,
          openOwnerLifecycle: async () => {
            const fixture = await open();
            const { openDirectReads: _trace, ...history } = fixture.ownerHistory ?? { endingSurfaces: [] };
            const refuse = async (): Promise<never> => {
              calls.push("called");
              throw new Error("stop here");
            };
            return {
              ...fixture,
              issue: async (options: Parameters<typeof fixture.issue>[0]) => {
                const grant = await fixture.issue(options);
                return grant && { ...grant, refreshToken: grant.refreshToken ?? "stand-in-refresh" };
              },
              exchangeRefresh: fixture.exchangeRefresh ?? (async () => ({ status: 400 })),
              introspect: fixture.introspect ?? (async () => ({ active: false })),
              stageSingleUseCode: fixture.stageSingleUseCode ?? (async () => async () => ({ status: 400, body: {} })),
              ownerHistory: {
                ...history,
                databaseOnlyRestore: {
                  name: "database-only",
                  declaredBy: "test",
                  history: refuse,
                  reestablish: refuse,
                  restore: refuse,
                  snapshot: refuse,
                },
              },
            } as typeof fixture;
          },
        },
      },
    }).catch(() => []);
    assert.deepEqual(calls, ["called"], JSON.stringify(outcomes));
  });
}
