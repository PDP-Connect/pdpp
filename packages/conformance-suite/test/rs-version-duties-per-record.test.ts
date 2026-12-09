// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import type { Reply } from "./fixtures/query-surface-loopback.ts";
import { drive, R1, stream } from "./fixtures/query-surface-loopback.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const VERSION_CASE = "RS-11a/version-selection-and-rejection";
const ERRORS_CASE = "RS-6/structured-errors";
const AUTH_CASE = "RS-16a/protected-resource-metadata-and-challenge";

function reply(code: string, param = "PDPP-Version") {
  return Response.json({ error: { code, param } }, { status: 400 });
}

async function observe(caseId: string, edit: (request: Request, answer: Response, related: string) => Response) {
  const standIn = await startResourceStandIn();
  const native = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await native(request);
    return edit(request, response, standIn.fixture.cast.streams.unrelated);
  };
  try {
    const probe = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(probe, caseId);
    return await runFamilyAssertions(probe, { families: { resources: standIn } });
  } finally {
    globalThis.fetch = native;
    await standIn.close();
  }
}

test("quoted version status and parameter fail their own records without failing an omitted header", async () => {
  const results = await observe(VERSION_CASE, (request, answer) =>
    request.headers.get("PDPP-Version") === '"0.1"' ? reply("unsupported_version", "wrong") : answer
  );
  const verdict = (id: string) => results.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
  assert.equal(verdict("8.17-10"), "fail");
  assert.equal(verdict("8.17-11"), "fail");
  assert.equal(verdict("8.17-13"), "pass");

  const echoed = await observe(VERSION_CASE, (request, answer) => {
    if (request.headers.get("PDPP-Version") !== '"0.1"') {
      return answer;
    }
    const refusal = reply("invalid_request");
    refusal.headers.set("PDPP-Version", "0.1");
    return refusal;
  });
  const echoedVerdict = (id: string) => echoed.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
  assert.equal(echoedVerdict("8.17-10"), "pass");
  assert.equal(echoedVerdict("8.17-11"), "pass");
  assert.equal(echoedVerdict("8.17-13"), "fail");
});

test("an ungranted request answered by the version validator does not decide confirmation of a selected version", async () => {
  for (const code of ["invalid_request", "unsupported_version"]) {
    // biome-ignore lint/performance/noAwaitInLoops: Each run temporarily installs a local fixture fetch and must finish before the next.
    const results = await observe(VERSION_CASE, (request, answer, related) =>
      new URL(request.url).pathname.endsWith(`/streams/${related}`) ? reply(code) : answer
    );
    assert.equal(legacyOutcomeName(results.find(({ caseId }) => caseId.endsWith("@8.17-12"))?.outcome), "not-verified");
  }
});

test("the structured error table sends a malformed limit rather than interpreting zero", async () => {
  const limits: string[] = [];
  const results = await observe(ERRORS_CASE, (request, answer) => {
    const limit = new URL(request.url).searchParams.get("limit");
    if (limit !== null) {
      limits.push(limit);
    }
    if (limit === "abc") {
      return Response.json(
        {
          error: {
            type: "invalid_request_error",
            code: "invalid_request",
            message: "Bad limit",
            request_id: "fixture",
          },
        },
        { status: 400, headers: { "PDPP-Version": "0.1", "Request-Id": "fixture" } }
      );
    }
    if (limit === "0") {
      return Response.json({ object: "list", data: [] }, { headers: { "PDPP-Version": "0.1" } });
    }
    return answer;
  });
  assert.ok(limits.includes("abc"), limits.join(","));
  assert.ok(!limits.includes("0"));
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2414a"))?.outcome, "pass");
});

test("a version error instead of an inactive-bearer challenge fails the challenge record", async () => {
  const results = await observe(AUTH_CASE, (request, answer) => {
    const version = request.headers.get("PDPP-Version");
    return request.headers.has("Authorization") && version !== null && version !== "0.1"
      ? reply("unsupported_version")
      : answer;
  });
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.16-7"))?.outcome, "fail");
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2036b"))?.outcome, "pass");
});

test("the normal report plan selects the individual resource version and bearer duties", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of ["8.17-10", "8.17-11", "8.17-12", "8.17-13"]) {
    assert.ok(
      plan.cases.some(({ caseId }) => caseId === `${VERSION_CASE}@${id}`),
      id
    );
  }
  assert.ok(plan.cases.some(({ caseId }) => caseId === `${AUTH_CASE}@8.16-7`));
});

test("the legacy route reports the quoted refusal and the response field independently", async () => {
  const probe = RESOURCE_SERVER_CASES.find(({ caseId }) => caseId === "RS-11/http-contract-confirmation-on-read");
  assert.ok(probe);
  const native = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    return Promise.resolve(
      request.headers.get("PDPP-Version") === '"0.1"'
        ? reply("unsupported_version", "unrelated")
        : Response.json({ object: "list", data: [] }, { headers: { "PDPP-Version": "0.1" } })
    );
  };
  const adapter = {
    baseUrl: "http://127.0.0.1",
    issueGrant: () =>
      Promise.resolve({ accessToken: "fixture", grantId: "fixture", streams: [{ name: "items", fields: ["id"] }] }),
  } as unknown as TargetAdapter;
  try {
    const result = await runCase(probe, makeContext(adapter, [stream()]));
    assert.equal(result.outcome, "fail");
    assert.equal(result.byRecord?.["8.17-10"]?.outcome, "fail");
    assert.equal(result.byRecord?.["8.17-11"]?.outcome, "fail");
    assert.equal(result.byRecord?.["8.17-13"]?.outcome, "pass");
  } finally {
    globalThis.fetch = native;
  }
});

test("presence, omission, client shape and successful owner deletion are distinct sync observations", async () => {
  const id = "RS-20/time-window-tombstones-only-for-visible-records";
  const outside = { ...R1, id: "r1", data: { id: "r1", at: "2020-01-01T00:00:00Z" } };
  const inside = { ...R1, id: "r2", data: { id: "r2", at: "2021-01-01T00:00:00Z" } };
  const tombstone = { object: "record", id: "r2", instance_id: "i1", stream: "items", deleted: true };
  const list = (data: readonly unknown[]): Reply => ({
    status: 200,
    body: { object: "list", data, has_more: false, next_changes_since: "fixture-checkpoint" },
  });
  const result = await drive(
    id,
    (url, method) => {
      if (method === "DELETE") {
        return { status: 204, body: undefined };
      }
      const checkpoint = url.searchParams.get("changes_since");
      if (checkpoint === "beginning") {
        return list([inside]);
      }
      if (checkpoint) {
        return list([{ ...tombstone, data: { id: "unwanted" } }]);
      }
      return list([outside, inside]);
    },
    {
      streams: [
        stream({
          consentTimeField: "at",
          consentTimeFieldFormat: "date-time",
          disposableOwnerRecords: [
            { id: "r1", instanceId: "i1" },
            { id: "r2", instanceId: "i1" },
          ],
        }),
      ],
      adapter: {
        ownerToken: () => Promise.resolve("owner"),
        issueGrant: () =>
          Promise.resolve({
            accessToken: "fixture-grant",
            grantId: "fixture-grant",
            streams: [{ name: "items", fields: ["id", "at"] }],
            rawGrant: {
              grant_id: "fixture-grant",
              streams: [
                { name: "items", time_constraint: { field: "at", type: "date-time", since: "2021-01-01T00:00:00Z" } },
              ],
            },
          }),
      } as unknown as Partial<TargetAdapter>,
    }
  );
  assert.equal(result.outcome, "fail");
  assert.equal(result.byRecord?.["4.4-4"]?.outcome, "pass");
  assert.equal(result.byRecord?.["4.4-5"]?.outcome, "pass");
  assert.equal(result.byRecord?.["8.14-1"]?.outcome, "pass");
  assert.equal(result.byRecord?.["RS-20c"]?.outcome, "fail");
  assert.ok(
    buildAssessmentPlan({ roles: ["resource-server"] }).cases.some(
      (row) => row.requirement.id === "4.4-4" && row.legacy?.caseId === id && row.legacy.perRecord === true
    )
  );
});
