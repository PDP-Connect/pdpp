// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client oracles whose observed failure was hidden behind an unresolved verdict.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

function caseEndingWith(slug: string) {
  const found = CLIENT_CASES.find((candidate) => candidate.caseId.endsWith(`/${slug}`));
  assert.ok(found, `No client case ending ${slug}`);
  return found;
}

const VIEW_CASE = "selected-view-uri-is-sent-as-an-opaque-identifier";
const PLAIN_VIEW = "urn:fixture:view:summary";

async function runView(wrap: (client: ClientUnderTest) => ClientUnderTest) {
  const client = await createPdppClientUnderTest();
  try {
    return await runCase(caseEndingWith(VIEW_CASE), {
      ...makeContext(new SelfTestAdapter(), []),
      client: wrap(client),
    });
  } finally {
    await client.fixture.close();
  }
}

const withoutView = (selection: Parameters<ClientUnderTest["authorize"]>[0]) => ({
  ...selection,
  streams: (selection.streams as Record<string, unknown>[]).map(({ view: _view, ...row }) => row),
});

it("a URI-like view dropped after the plain-identifier control is a failure, not Not verified", async () => {
  const result = await runView((client) => ({
    ...client,
    authorize: (selection) => {
      const [row] = selection.streams as { view?: string }[];
      return client.authorize(row?.view === PLAIN_VIEW ? selection : withoutView(selection));
    },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a later URI-like view with no observed result is not verified", async () => {
  const result = await runView((client) => ({
    ...client,
    authorize: (selection) => {
      const [row] = selection.streams as { view?: string }[];
      return row?.view === PLAIN_VIEW ? client.authorize(selection) : Promise.resolve({ ok: false, status: 0 });
    },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("an application that sends no view even for the plain identifier stays Not verified", async () => {
  const result = await runView((client) => ({
    ...client,
    authorize: (selection) => client.authorize(withoutView(selection)),
  }));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a later identifier the client rewrites is a failure even when an earlier one was not completed", async () => {
  const result = await runView((client) => ({
    ...client,
    authorize: async (selection) => {
      const [row] = selection.streams as { view: string }[];
      if (row?.view === PLAIN_VIEW) {
        await client.authorize(selection);
        return { ok: false, status: 0 };
      }
      const rewritten = { ...selection, streams: [{ ...row, view: new URL(row?.view ?? "").href }] };
      return client.authorize(rewritten as typeof selection);
    },
  }));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
