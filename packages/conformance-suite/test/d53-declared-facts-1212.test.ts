// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// D5-3 (Core: after the revoked credential delivers the instruction, the owner sees sent, no receipt report and no
// deletion date) passes only where the owner answer could show a receipt and a deletion date. A declared owner-view
// shape that does not map them reads both as absent whatever the product showed, so it decides nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { requestUrlOnWire } from "../src/harness/http.ts";
import type { OwnerLifecycleFixture } from "../src/harness/owner-lifecycle.ts";
import type { FactPath, OwnerViewDeclaration } from "../src/harness/owner-view-decoder.ts";
import { REAL_PAUSE } from "../src/tests/owner-lifecycle-kit.ts";
import { OWNER_REPORT_CASES } from "../src/tests/owner-lifecycle-reports.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

REAL_PAUSE.wait = (ms, fixture) => fixture.advanceTo(fixture.now() + ms);

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * Declare the owner view at the URL the product actually answered, mapping every member the first answer carried
 * (each optional) plus `extra`. At the sent stage the product shows no receipt and no deletion date, so without
 * `extra` the declaration maps neither.
 */
function declaringFirstView(extra: readonly string[]) {
  const declarations: OwnerViewDeclaration[] = [];
  return (fixture: OwnerLifecycleFixture): OwnerLifecycleFixture => {
    const history = fixture.ownerHistory;
    assert.ok(history?.captures);
    const captures = history.captures;
    const view: typeof history.view = async (name) => {
      const reply = await history.view(name);
      const url = requestUrlOnWire(reply.evidence);
      const raw = object(reply.json);
      if (url && Array.isArray(raw.grants) && !declarations.some((declared) => declared.url === url)) {
        const names = new Set([...raw.grants.flatMap((grant) => Object.keys(object(grant))), ...extra]);
        const facts: Record<string, FactPath> = {};
        for (const member of names) {
          facts[member] = { path: member, optional: true };
        }
        const top: Record<string, FactPath> = {};
        for (const member of Object.keys(raw).filter((key) => key !== "grants")) {
          top[member] = { path: member, optional: true };
        }
        declarations.push({ url, top, grants: { path: "grants", facts } });
      }
      return reply;
    };
    return {
      ...fixture,
      ownerHistory: {
        ...history,
        view,
        captures: { ...captures, ownerLifecycleView: declarations },
      },
    };
  };
}

async function d53(change?: (fixture: OwnerLifecycleFixture) => OwnerLifecycleFixture) {
  const peer = await startClientFixture();
  try {
    const scenario = OWNER_REPORT_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "D5-3"));
    const open = peer.tokenLifecycle.openOwnerLifecycle;
    assert.ok(scenario && open);
    const outcomes = await runLegacyFamilyAssertions(scenario, {
      families: {
        tokens: { ...peer.tokenLifecycle, openOwnerLifecycle: async () => (change ? change(await open()) : open()) },
      },
    });
    const index = scenario.requirements.findIndex(({ id }) => id === "D5-3");
    return outcomes[index];
  } finally {
    await peer.close();
  }
}

test("D5-3 passes on the built-in owner shape, which carries every fact under its own name", async () => {
  assert.equal((await d53())?.outcome, "pass");
});

test("D5-3 passes on a declared owner shape that maps the receipt report and the deletion date", async () => {
  const outcome = await d53(declaringFirstView(["receipt", "deletionDate"]));
  assert.equal(outcome?.outcome, "pass", JSON.stringify(outcome));
});

test("D5-3 decides nothing on a declared owner shape that cannot show a receipt or a deletion date", async () => {
  const outcome = await d53(declaringFirstView([]));
  assert.notEqual(outcome?.outcome, "pass", JSON.stringify(outcome));
  assert.notEqual(outcome?.outcome, "fail", JSON.stringify(outcome));
});

test("D5-3 decides nothing when the declared shape maps the receipt but not the deletion date", async () => {
  const outcome = await d53(declaringFirstView(["receipt"]));
  assert.notEqual(outcome?.outcome, "pass", JSON.stringify(outcome));
});
