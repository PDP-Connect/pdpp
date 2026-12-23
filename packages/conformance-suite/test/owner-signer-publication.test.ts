// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { type OwnerPages, ownerTaskFailureReason } from "../src/harness/browser/flip-pages-owner-browser.ts";
import type { SignerRecord } from "../src/harness/browser/owner-signer.ts";
import { withOwnerPages } from "../src/harness/families/flip-pages-owner-members.ts";
import { SuiteStepError } from "../src/harness/published-failure.ts";
import { makeContext, pass, runCase } from "../src/harness/runner.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import { buildReport } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";

test("owner action signer diagnostics keep page method labels out of public results", async () => {
  const marker = "fixture private wallet method label";
  const origin = "https://owner.invalid";
  const record: SignerRecord = {
    signatures: 0,
    asked: [
      { method: marker, origin, outcome: "refused" },
      { method: "eth_chainId", origin, outcome: "answered" },
    ],
  };
  const pages = {
    task: (name: string) => name === "erase" ? { commands: [] } : undefined,
    regions: () => undefined,
    run: async () => ({
      kind: "stuck",
      reason: ownerTaskFailureReason(new SuiteStepError("The owner control did not finish."), true, record, []),
      url: `${origin}/erase`,
      writes: [],
    }),
  } as unknown as OwnerPages;
  const lifecycle = withOwnerPages({}, { pages, scope: async () => ({}) });
  const adapter = new SelfTestAdapter();
  const result = await runCase({
    requirementId: "AS-27",
    caseId: "AS-27/owner-signer-publication",
    assertion: "A stopped owner action reports only public signer labels.",
    run: async () => {
      assert.ok(lifecycle.ownerErase);
      await lifecycle.ownerErase("fixture-grant", "now");
      return pass();
    },
  }, makeContext(adapter, []));
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason?.code, "control:owner-page.erase");
  assert.match(result.reason?.text ?? "", /unrecognized request refused; eth_chainId answered/u);
  assert.ok(!result.reason?.text.includes(marker));
  assert.equal(record.asked[0]?.method, marker, "the private record is unchanged");

  const timestamp = new Date().toISOString();
  const publicReport = shareableReport(buildReport({
    suite: { name: "conformance", version: "0.1", revision: "cff9658c66d14b01296cac23c1c321f9e0b04f07", dirty: false },
    target: { id: "disposable", version: "0.1", roles: ["authorization-server"], baseUrl: adapter.baseUrl },
    run: { startedAt: timestamp, finishedAt: timestamp, timestampsFixed: false },
    cases: [result],
  }));
  for (const published of [JSON.stringify(publicReport), renderMarkdown(publicReport)]) {
    assert.ok(!published.includes(marker));
  }
});
