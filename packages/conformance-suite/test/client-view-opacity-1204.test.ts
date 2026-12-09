// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client view opacity (Core 5.8): a client that selects by view for a plain identifier but drops
// the view for a URI-like one has treated the URI non-opaquely. The control identifier proves the
// application can select by view, so a confirmed dropped view differs from a missing observation.

import assert from "node:assert/strict";
import { it } from "node:test";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const CASE_ID = "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier";

function viewCase() {
  const found = CLIENT_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(found);
  return found;
}

async function run(drop: (view: string) => "keep" | "strip" | "refuse") {
  const base = await createPdppClientUnderTest();
  const client = {
    ...base,
    authorize: (selection: Record<string, unknown>) => {
      const rows = selection.streams as Record<string, unknown>[];
      const view = typeof rows[0]?.view === "string" ? rows[0].view : "";
      const action = view ? drop(view) : "keep";
      if (action === "refuse") {
        return Promise.resolve({ ok: false, status: 0 });
      }
      const streams = action === "strip" ? rows.map(({ view: _dropped, ...rest }) => rest) : rows;
      return base.authorize({ ...selection, streams });
    },
  };
  try {
    return await runCase(viewCase(), { ...makeContext(new SelfTestAdapter(), []), client });
  } finally {
    await base.fixture.close();
  }
}

it("a client that drops a later URI-like view after selecting by view fails", async () => {
  const result = await run((view) => (view.startsWith("https://Example.COM") ? "strip" : "keep"));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("an interrupted later URI-like view is not verified even after selecting by view", async () => {
  const result = await run((view) => (view.startsWith("HTTP://fixture") ? "refuse" : "keep"));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a client that sends no view for the plain control stays unresolved", async () => {
  const result = await run(() => "strip");
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
