// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { object } from "../src/tests/resource-family-kit.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const FRESHNESS = "8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity";
const PAGING = "8.L2218a/default-page-and-clamped-limit";
const QUERY = "RS-10/unknown-parameters-and-shapes-rejected";

function jsonLike(response: Response, body: object) {
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return Response.json(body, { status: response.status, headers });
}

async function observe(caseId: string, edit: (request: Request, response: Response) => Response | Promise<Response>) {
  const peer = await startResourceStandIn();
  const native = globalThis.fetch;
  const { origin } = new URL(peer.queryBase);
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await native(request);
    return new URL(request.url).origin === origin ? edit(request, response) : response;
  };
  try {
    const probe = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(probe, caseId);
    const results = await runFamilyAssertions(probe, { families: { resources: peer } });
    return (id: string) => results.find((result) => result.caseId === `${caseId}@${id}`)?.outcome;
  } finally {
    globalThis.fetch = native;
    await peer.close();
  }
}

test("an observed numeric granularity of zero fails the one-hour floor", async () => {
  const outcome = await observe(FRESHNESS, async (request, response) => {
    if (!(new URL(request.url).pathname.includes("/.well-known/oauth-protected-resource") && response.ok)) {
      return response;
    }
    return jsonLike(response, { ...object(await response.json()), pdpp_freshness_granularity_seconds: 0 });
  });
  assert.equal(outcome("8.10-5"), "fail");
});

test("default 25 does not pass the default-and-max record when a large request returns 101", async () => {
  const outcome = await observe(PAGING, async (request, response) => {
    if (new URL(request.url).searchParams.get("limit") !== "500" || !response.ok) {
      return response;
    }
    const list = object(await response.json());
    const { data } = list;
    assert.ok(Array.isArray(data));
    assert.equal(data.length, 100);
    return jsonLike(response, { ...list, data: [...data, data[0]] });
  });
  assert.equal(outcome("8.L2218a"), "fail");
  assert.equal(outcome("8.L2218b"), "fail");
});

test("a bare 400 on an unknown query parameter is accepted without a required error code", async () => {
  const outcome = await observe(QUERY, (request, response) =>
    new URL(request.url).searchParams.has("bogus")
      ? new Response("no structured error", { status: 400, headers: { "PDPP-Version": "0.1" } })
      : response
  );
  assert.equal(outcome("8.L2230b"), "pass");
  assert.equal(outcome("8.L2224a"), "pass");
});

test("an unknown query parameter that is served is still a failure once the control list is readable", async () => {
  const outcome = await observe(QUERY, (request, response) => {
    const url = new URL(request.url);
    return url.searchParams.has("bogus") ? Response.json({ object: "list", data: [] }, { status: 200 }) : response;
  });
  assert.equal(outcome("8.L2230b"), "fail");
});

test("unsupported expansion remains unverified when the same granted list cannot be read", async () => {
  const outcome = await observe(QUERY, (request, response) => {
    const url = new URL(request.url);
    return url.pathname.endsWith("/records") && !url.search
      ? Response.json(
          {
            error: {
              type: "permission_error",
              code: "insufficient_scope",
              message: "Control not readable",
              request_id: "fixture",
            },
          },
          { status: 403, headers: { "PDPP-Version": "0.1" } }
        )
      : response;
  });
  assert.equal(legacyOutcomeName(outcome("8.L2224a")), "not-verified");
  assert.equal(legacyOutcomeName(outcome("8.L2225a")), "not-verified");
  assert.equal(legacyOutcomeName(outcome("8.L2230b")), "not-verified");
});

test("the normal resource plan includes the revised evidence records", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of [`${FRESHNESS}@8.10-5`, `${PAGING}@8.L2218a`, `${QUERY}@8.L2230b`]) {
    assert.ok(
      plan.cases.some((entry) => entry.caseId === id),
      id
    );
  }
});
