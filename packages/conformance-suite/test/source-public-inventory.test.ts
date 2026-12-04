// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runSourceSuite } from "../src/source/runner.ts";
import { parseSourceTarget } from "../src/source/target.ts";
import { OWNER_TOKEN, sourceFixture } from "./fixtures/source-target.ts";

test("Source keeps declaration 404 unobserved but fails its required public inventory probe", async (t) => {
  const fixture = await sourceFixture(t, {
    serve(_request, response, url) {
      if (url.pathname !== "/source.json") return false;
      response.writeHead(404).end();
      return true;
    },
  });
  fixture.manifest.endpoint_inventory.endpoints.push({
    url: fixture.manifest.declaration.url,
    method: "GET",
    public: true,
  });

  const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
  assert.equal(report.status, "fail");
  assert.deepEqual(report.declaration, {
    status: "not-tested",
    code: "declaration-unavailable",
    http_status: 404,
  });
  assert.deepEqual(report.endpoint_inventory, {
    status: "fail",
    probes: [
      { index: 0, status: "pass", http_status: 204 },
      { index: 1, status: "fail", code: "declared-public-endpoint-missing", http_status: 404 },
    ],
  });
  assert.deepEqual(report.records, {
    status: "not-tested",
    code: "declaration-unavailable-for-record-check",
    streams: [],
  });
  assert.equal(fixture.requests.filter(({ url }) => url.pathname === "/source.json").length, 2);
  assert.ok(fixture.requests.every(({ authorization, url }) =>
    !authorization && !url.pathname.startsWith("/core/streams/"),
  ));
});

for (const scenario of [
  { visibility: "public", public: true, inventoryStatus: "fail", code: "declared-public-endpoint-missing" },
  { visibility: "nonpublic", public: false, inventoryStatus: "not-tested", code: "declared-endpoint-inaccessible" },
] as const) {
  test(`Source treats declaration 410 as ${scenario.inventoryStatus} for a ${scenario.visibility} inventory endpoint`, async (t) => {
    const fixture = await sourceFixture(t, {
      serve(_request, response, url) {
        if (url.pathname !== "/source.json") return false;
        response.writeHead(410).end();
        return true;
      },
    });
    fixture.manifest.endpoint_inventory.endpoints.push({
      url: fixture.manifest.declaration.url,
      method: "GET",
      public: scenario.public,
    });

    const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
    assert.equal(report.status, scenario.inventoryStatus);
    assert.deepEqual(report.declaration, {
      status: "not-tested",
      code: "declaration-unavailable",
      http_status: 410,
    });
    assert.deepEqual(report.endpoint_inventory, {
      status: scenario.inventoryStatus,
      probes: [
        { index: 0, status: "pass", http_status: 204 },
        { index: 1, status: scenario.inventoryStatus, code: scenario.code, http_status: 410 },
      ],
    });
    assert.deepEqual(report.records, {
      status: "not-tested",
      code: "declaration-unavailable-for-record-check",
      streams: [],
    });
    assert.equal(fixture.requests.filter(({ url }) => url.pathname === "/source.json").length, 2);
    assert.ok(fixture.requests.every(({ authorization, url }) =>
      !authorization && !url.pathname.startsWith("/core/streams/"),
    ));
  });
}
