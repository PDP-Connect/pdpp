// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_VIEW_CASES } from "../src/tests/client-view-opacity.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const PLAIN = "urn:fixture:view:summary";
const [viewCase] = CLIENT_VIEW_CASES;

/** The application over the synthetic client, with each selected view rewritten by `rewrite`; undefined drops the attempt. */
async function run(rewrite: (view: string) => string | undefined) {
  assert.ok(viewCase);
  const base = await createPdppClientUnderTest();
  const client: ClientUnderTest = {
    ...base,
    authorize: (selection) => {
      const [row] = selection.streams as { name: string; view: string }[];
      assert.ok(row);
      const view = rewrite(row.view);
      return view === undefined
        ? Promise.resolve({ ok: false, status: 0 })
        : base.authorize({ ...selection, streams: [{ ...row, view }] });
    },
  };
  try {
    return await runCase(viewCase, { ...makeContext(new SelfTestAdapter(), []), client });
  } finally {
    await base.fixture.close();
  }
}

describe("CL-1 view opacity: an unsent first identifier does not hide a later rewrite", () => {
  it("fails when the first identifier is never sent but a later URI is normalized", async () => {
    const result = await run((view) => (view === PLAIN ? undefined : view.toLowerCase()));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("stays unverified when the first identifier is never sent and every later one arrives unchanged", async () => {
    const result = await run((view) => (view === PLAIN ? undefined : view));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("does not infer rewriting from an interrupted later probe after the ordinary control", async () => {
    const result = await run((view) => (view.startsWith("HTTP://") ? undefined : view));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("never prints a returned identifier in a failure detail", async () => {
    const marker = "urn:fixture:returned-private-marker";
    const result = await run((view) => (view.startsWith("HTTP://") ? marker : view));
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.ok(!legacyDetail(result).includes(marker));
  });

  it("stays unverified, not failed, when no identifier is ever sent", async () => {
    const result = await run(() => undefined);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});

describe("CL-1 view opacity: an observed wrong redemption wins over the application reporting failure", () => {
  async function runRedeemed(reportOk: boolean) {
    assert.ok(viewCase);
    const base = await createPdppClientUnderTest();
    const issued = base.fixture.issuedAuthorizations;
    assert.ok(issued);
    const client: ClientUnderTest = {
      ...base,
      authorize: async (selection) => {
        const result = await base.authorize(selection);
        return reportOk ? result : { ok: false, status: 500 };
      },
      fixture: {
        ...base.fixture,
        issuedAuthorizations: () =>
          issued().map((entry) => ({
            ...entry,
            selection: {
              ...entry.selection,
              streams: (entry.selection.streams as { name: string; view: string }[]).map((row) => ({
                ...row,
                view: row.view.toLowerCase(),
              })),
            },
          })),
      },
    };
    try {
      return await runCase(viewCase, { ...makeContext(new SelfTestAdapter(), []), client });
    } finally {
      await base.fixture.close();
    }
  }

  it("fails when the fixture redeemed a different view and the application then reported failure", async () => {
    const result = await runRedeemed(false);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("fails the same way when the application reported success", async () => {
    const result = await runRedeemed(true);
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("stays unverified when the application reports failure and nothing contradicts the view", async () => {
    assert.ok(viewCase);
    const base = await createPdppClientUnderTest();
    const client: ClientUnderTest = {
      ...base,
      authorize: async (selection) => {
        await base.authorize(selection);
        return { ok: false, status: 500 };
      },
    };
    try {
      const result = await runCase(viewCase, { ...makeContext(new SelfTestAdapter(), []), client });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    } finally {
      await base.fixture.close();
    }
  });
});
