// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runSourceSuite } from "../src/source/runner.ts";
import { parseSourceTarget } from "../src/source/target.ts";
import { OWNER_TOKEN, sourceFixture } from "./fixtures/source-target.ts";

const missingPublicEndpoint = { status: "fail", diagnostic: true, code: "declared-public-endpoint-missing" } as const;
const inaccessibleEndpoint = {
  status: "not-tested",
  diagnostic: true,
  code: "declared-endpoint-inaccessible",
} as const;

for (const { name, httpStatus, isPublic, expectedProbe } of [
  { name: "public 404 fails", httpStatus: 404, isPublic: true, expectedProbe: missingPublicEndpoint },
  { name: "public 410 fails", httpStatus: 410, isPublic: true, expectedProbe: missingPublicEndpoint },
  { name: "nonpublic 410 stays untested", httpStatus: 410, isPublic: false, expectedProbe: inaccessibleEndpoint },
]) {
  test(`Source inventory: ${name} without producing record evidence`, async (t) => {
    const fixture = await sourceFixture(t, {
      serve(_request, response, url) {
        if (url.pathname !== "/source.json") {
          return false;
        }
        response.writeHead(httpStatus).end();
        return true;
      },
    });
    fixture.manifest.endpoint_inventory.endpoints.push({
      url: fixture.manifest.declaration.url,
      method: "GET",
      public: isPublic,
    });

    const report = await runSourceSuite(parseSourceTarget(fixture.manifest), OWNER_TOKEN);
    // The declared public route is proved missing; the record probes still did not run.
    assert.equal(report.status, isPublic ? "fail" : "not-tested");
    assert.deepEqual(report.declaration, {
      status: "not-tested",
      code: "declaration-unavailable",
      http_status: httpStatus,
    });
    assert.deepEqual(report.endpoint_inventory, {
      ...(isPublic ? { status: "fail", code: "declared-public-endpoint-missing" } : { status: "pass" }),
      probes: [
        { index: 0, status: "pass", diagnostic: true, http_status: 204 },
        { index: 1, ...expectedProbe, http_status: httpStatus },
      ],
    });
    assert.deepEqual(report.records, {
      status: "not-tested",
      code: "declaration-unavailable-for-record-check",
      streams: [],
    });
    assert.deepEqual(
      fixture.requests.map(({ authorization, method, url }) => ({ authorization, method, path: url.pathname })),
      [
        { authorization: undefined, method: "GET", path: "/source.json" },
        { authorization: undefined, method: "HEAD", path: "/public" },
        { authorization: undefined, method: "GET", path: "/source.json" },
      ]
    );
  });
}
