// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: AS-16a passed on a live product but its request/response rows reached the run evidence marked as
// added context, so the report did not show which exchanges the verdict rests on. The whole flow (staged request, owner
// review, both token exchanges, refresh) is the deciding exchange and stays unmarked.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { installExchangeRecorder } from "../src/harness/case-exchanges.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import type { Evidence } from "../src/report/result.ts";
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

/** The stand-in, whose every request to the product is also one the recorder sees (as a live product's would be). */
function recorded(): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  return {
    ...base,
    request: async (request) => {
      await fetch(`${baseUrl}${new URL(request.url).pathname}`, { method: request.method === "GET" ? "GET" : "POST" });
      return base.request(request);
    },
  };
}

test("AS-16a records its flow's exchanges unmarked", async () => {
  const testCase = AUTHORIZATION_CASES.find((candidate) => candidate.caseId.startsWith("AS-16a/"));
  assert.ok(testCase);
  const results = await runFamilyAssertions(testCase, { families: { authorization: recorded() } });
  const own = results.find(({ caseId }) => caseId.endsWith("@AS-16a"));
  assert.equal(own?.outcome, "pass");
  const rows = (own as { exchanges?: readonly Evidence[] }).exchanges ?? [];
  assert.ok(rows.length >= 4, `rows: ${rows.length}`);
  assert.ok(
    rows.every((row) => !row.appended),
    "a deciding exchange was marked appended"
  );
});
