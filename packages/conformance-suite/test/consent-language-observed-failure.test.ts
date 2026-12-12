// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The deterministic fixture implements async adapter contracts. */

// Observed failures win over missing controls, and every sink needs its own control and inert values.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { RenderedField, SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_LANGUAGE_CASES } from "../src/tests/consent-language-evidence.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const DECLARATION = "AS-49/declaration-label-renders-as-data-in-each-sink";
const VALUES = ["Plain catalogue label", "A & B < 3", "Fish &amp; Chips", "Tom &lt;and&gt; Jerry"];

function field(value: string, context: string, patch: Partial<RenderedField> = {}): RenderedField {
  return {
    context,
    elements: ["span"],
    raw: `<span>${value}</span>`,
    structure: "<span/>",
    value,
    visibleText: value,
    ...patch,
  };
}

async function renderOutcome(entries: readonly RenderedField[]) {
  const testCase = CONSENT_LANGUAGE_CASES.find((candidate) => candidate.caseId === DECLARATION);
  assert.ok(testCase);
  const selection: SelectionFixture = {
    clientId: "c",
    instanceId: "i",
    renderInert: async () => entries,
    submit: async () => null,
  };
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => selection;
  return runCase(testCase, makeContext(adapter, []));
}

it("a decoded alias fails even when the plain-text control and other values are missing", async () => {
  const result = await renderOutcome([
    field("Fish &amp; Chips", "label", { elements: [], visibleText: "Fish & Chips" }),
  ]);
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a sink with only its control entry is not verified, not passed, when another sink is complete", async () => {
  const complete = VALUES.map((value) => field(value, "html-text"));
  const result = await renderOutcome([...complete, field(VALUES[0] as string, "html-attribute")]);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a sink without its own control is not compared with another sink's structure", async () => {
  const complete = VALUES.map((value) => field(value, "html-text"));
  const uncontrolled = VALUES.slice(1).map((value) => field(value, "html-attribute", { elements: ["span", "b"] }));
  const result = await renderOutcome([...complete, ...uncontrolled]);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("an active element introduced in a sink with its own control fails", async () => {
  const complete = VALUES.map((value) => field(value, "html-text"));
  const attribute = VALUES.map((value, index) =>
    field(value, "html-attribute", { elements: index === 2 ? ["span", "script"] : ["span"] })
  );
  const result = await renderOutcome([...complete, ...attribute]);
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});
