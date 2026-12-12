// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A Not applicable verdict rests on a product reply that shows the condition absent. The reply the case read is kept
// with the verdict as its exchange, so an auditor can see the answer and not only the suite's sentence about it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { decidingRun, familyResultWithExchanges, recordProductExchange, withExchangeLog } from "../src/harness/case-exchanges.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import type { AssertionResult, Evidence } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { PROCESSING_PROFILE_CASES } from "../src/tests/processing-profiles.ts";
import { whenNoExtensionValue } from "../src/tests/unknown-extension-absence.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const metadataReply = (row: Evidence) =>
  row.request.url.includes("oauth-authorization-server") && row.response.status === 200;

test("AS-36 and AS-43: the empty processing advertisement is cited as the metadata reply it was read from", async () => {
  const adapter = { lifecycleDeployment: createLifecycleDeployment() } as TargetAdapter;
  for (const caseId of ["AS-36/processing-approval", "AS-43/processing-owner-stop-time"]) {
    const testCase = PROCESSING_PROFILE_CASES.find((entry) => entry.caseId === caseId);
    assert.ok(testCase, caseId);
    // biome-ignore lint/performance/noAwaitInLoops: one deployment per case.
    const result = await runCase(testCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "not-applicable", legacyDetail(result));
    assert.ok((result.evidence ?? []).some(metadataReply), JSON.stringify(result.evidence));
  }
});

test("7-1391-5: with no adapter capture, the absence rests on the recorded issuance reply, else it is not decided", async () => {
  const peer = await startResourceStandIn();
  try {
    const { openSeparatedResources: _fixture, ...withoutIssuer } = peer;
    const colocated: ResourcesFamily = { ...withoutIssuer, resourceTopology: "co-located" };

    const captured = await whenNoExtensionValue(colocated);
    assert.equal(captured?.outcome, "not-applicable", JSON.stringify(captured));
    assert.equal(captured.exchanges?.length, 1);

    // The adapter hands back the grant but no capture: the reply the recorder kept decides.
    const uncaptured: ResourcesFamily = {
      ...colocated,
      grant: async (streams) => {
        const { issuanceCapture: _capture, ...grant } = await peer.grant(streams);
        return grant;
      },
    };
    const { value: recorded } = await withExchangeLog(() => whenNoExtensionValue(uncaptured));
    assert.equal(recorded?.outcome, "not-applicable", JSON.stringify(recorded));
    const [answer] = recorded.exchanges ?? [];
    assert.ok(answer?.wire, JSON.stringify(recorded.exchanges));
    assert.match(recorded.evidence[0].source, /the issuance reply the grant objects were read from/u);

    // A grant only the adapter reports, issued before the case and with no product reply recorded now, decides nothing.
    const { issuanceCapture: _capture, ...earlier } = await peer.grant([
      { name: peer.fixture.cast.streams.primary, fields: ["id", "title"], instanceIds: [peer.fixture.cast.instances.first] },
    ]);
    const told: ResourcesFamily = { ...colocated, grant: () => Promise.resolve(earlier) };
    assert.equal(await whenNoExtensionValue(told), undefined);
  } finally {
    await peer.close();
  }
});

test("a family Not applicable keeps the reply it names beside the exchanges a deciding run marked", async () => {
  const row = (url: string): Evidence => ({
    request: { method: "GET", url, headers: {} },
    response: { status: 200, headers: {}, body: "{}" },
  });
  const named = row("https://as.example/.well-known/oauth-authorization-server");
  const result = {
    caseId: "X/y",
    outcome: "not-applicable",
    condition: { coreLine: 1, condition: "c" },
    evidence: [{ source: "s", observation: "o" }],
    exchanges: [named],
  } as unknown as AssertionResult;
  const send = (url: string) => recordProductExchange({ method: "GET", url, status: 200, headers: {}, body: "{}" });
  const { exchanges } = await withExchangeLog(async () => {
    send("https://as.example/context");
    await decidingRun(async () => send("https://as.example/deciding"));
  });
  const kept = familyResultWithExchanges(result, exchanges);
  const rows = "exchanges" in kept ? (kept.exchanges ?? []) : [];
  // The named reply stays, the marked one joins it (its URL redacted by the recorder), and the context row is not kept.
  assert.equal(rows.length, 2, JSON.stringify(rows));
  assert.equal(rows[0], named);
  assert.equal(rows[1], exchanges[1]);
});

/**
 * The in-process stand-in answers without `fetch`, so the recorder never sees it. A deployed target's requests go through
 * the recording `fetch`; this wrapper records each answer the same way, so the case's deciding marks can be observed.
 */
function recorded(standIn: ReturnType<typeof createAuthorizationStandIn>, strip: readonly string[] = []) {
  return {
    ...standIn,
    request: async (request: Request) => {
      let response = await standIn.request(request);
      if (request.url === standIn.metadataUrl && strip.length > 0) {
        const body = (await response.json()) as Record<string, unknown>;
        response = Response.json(Object.fromEntries(Object.entries(body).filter(([name]) => !strip.includes(name))), {
          status: response.status,
        });
      }
      recordProductExchange({
        method: request.method,
        url: request.url,
        status: response.status,
        headers: response.headers,
        body: await response.clone().text(),
      });
      return response;
    },
  };
}

for (const [record, standIn] of [
  [
    "6.R1041-1",
    () => {
      const { publicRegistrationInventory: _inventory, ...bare } = createAuthorizationStandIn();
      return recorded(bare as ReturnType<typeof createAuthorizationStandIn>, [
        "pdpp_registration_modes_supported",
        "pdpp_pre_registered_public_clients",
      ]);
    },
  ],
  ["6.12-25", () => recorded(createAuthorizationStandIn(undefined, { pushedRequests: false }))],
] as const) {
  test(`${record}: the metadata reply that shows the absence is kept as the deciding exchange`, async () => {
    const scenario = AUTHORIZATION_CASES.find(({ requirements }) => requirements.some(({ id }) => id === record));
    assert.ok(scenario);
    const [result] = await runFamilyAssertions(scenario, { families: { authorization: standIn() } });
    assert.equal(result?.outcome, "not-applicable", JSON.stringify(result));
    assert.ok(
      result?.outcome === "not-applicable" && (result.exchanges ?? []).some((row) => metadataReply(row) && !row.appended),
      JSON.stringify(result)
    );
  });
}
