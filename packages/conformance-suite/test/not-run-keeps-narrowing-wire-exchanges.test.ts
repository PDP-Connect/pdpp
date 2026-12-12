// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: (1) a case that stopped with "not run" dropped every exchange it made, so nobody could check that its
// reason was true; (2) the pre-final narrowing case stopped at a reviewer input although the owner's own narrowing
// answer, already recorded as the deciding exchange, shows the read state and the keep and delete options.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import {
  familyResultWithExchanges,
  installExchangeRecorder,
  withExchangeLog,
  decidingRun,
} from "../src/harness/case-exchanges.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { privateFamilyResults } from "../src/report/rerun-pack.ts";
import type { AssertionResult, Evidence } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const server = createServer((_request, response) => {
  response.setHeader("content-type", "application/json");
  response.end("{}");
});
let baseUrl = "";
before(async () => {
  installExchangeRecorder();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const notRun = {
  caseId: "X-1/not-run",
  outcome: "not-run",
  reason: { code: "input:review:grant-disposition", text: "needs a reviewer" },
} as unknown as AssertionResult;

describe("a not-run result keeps the exchanges its case made", () => {
  it("keeps every exchange, unmarked only when a deciding run made it", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      await fetch(`${baseUrl}/setup`);
      await decidingRun(() => fetch(`${baseUrl}/decides`, { method: "POST", body: "{}" }));
    });
    const result = familyResultWithExchanges(notRun, exchanges) as AssertionResult & { exchanges: readonly Evidence[] };
    assert.equal(result.outcome, "not-run");
    assert.equal(result.exchanges.length, 2);
    assert.equal(result.exchanges.find((row) => row.request.method === "GET")?.appended, true);
    assert.ok(!result.exchanges.find((row) => row.request.method === "POST")?.appended);
    assert.equal("evidence" in result, false);
  });

  it("a not-run result with no exchange stays as it was", () => {
    assert.deepEqual(familyResultWithExchanges(notRun, []), notRun);
  });

  it("the private results hold the exchanges beside the not-run reason", async () => {
    const { exchanges } = await withExchangeLog(() => fetch(`${baseUrl}/setup`));
    const kept = familyResultWithExchanges(notRun, exchanges);
    const packed = privateFamilyResults([{ caseId: "X-1/not-run", results: [kept] }]);
    const results = (packed[0]?.results ?? []) as readonly (AssertionResult & { evidence?: readonly Evidence[] })[];
    assert.equal(results[0]?.outcome, "not-run");
    assert.equal(results[0]?.evidence?.length, 1);
    assert.equal(results[0]?.evidence?.[0]?.response.status, 200);
  });
});

describe("P3-1 is decided on the owner's narrowing answer", () => {
  const probe = AUTHORIZATION_CASES.find(
    ({ caseId }) => caseId === "P3-1/authorization-family-prefinal-narrowing-disposition-effects"
  );

  it("is not run without a reviewer, and judges complete and incomplete reviewed wording", async () => {
    assert.ok(probe);
    const authorization = createAuthorizationStandIn();
    const { reviewNarrowingDisclosure: _reviewer, ...withoutReviewer } = authorization;
    const result = await runFamilyCase(probe, { families: { authorization: withoutReviewer } });
    assert.equal(result.outcome, "not-run");
    assert.equal((await runFamilyCase(probe, { families: { authorization } })).outcome, "pass");
    authorization.fault("P3-1");
    assert.equal((await runFamilyCase(probe, { families: { authorization } })).outcome, "fail");
  });
});
