// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { clauseById, isPartialFor } from "../src/requirements/matrix.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const caseId = "8.L2071a/stream-list-counts-match-token-scope";

test("the exact stream-count record has a direct case and the legacy link stays partial", () => {
  const clause = clauseById("8.8-1");
  assert.ok(clause);
  assert.equal(isPartialFor(clause, "resource-server"), true);
  assert.deepEqual(clause.caseIds, ["RS-1/list-streams-envelope"]);
  const entry = buildAssessmentPlan({ roles: ["resource-server"] }).entries.find(
    ({ record }) => record.id === "8.L2071a"
  );
  assert.equal(entry?.kind, "cases");
  assert.deepEqual(
    entry.cases.map((item) => item.caseId),
    [caseId]
  );
});

test("the stand-in's count and membership pass in both token scopes and fail with a seeded lie", async () => {
  const probe = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(probe);
  const peer = await startResourceStandIn();
  try {
    const clean = await probe.run(peer);
    assert.ok("outcome" in clean && clean.outcome === "pass", JSON.stringify(clean));
    assert.ok(clean.evidence.some(({ observation }) => observation.startsWith("GET /(query-base)/streams → HTTP 200")));
    assert.ok(
      clean.evidence.some(({ observation }) =>
        observation.startsWith("GET /(query-base)/streams/(stream)/records → HTTP 200")
      )
    );
    peer.fault("8.L2071a");
    const faulty = await probe.run(peer);
    assert.ok("outcome" in faulty && faulty.outcome === "fail");
    assert.ok(faulty.detail?.includes("client listing disagrees with the authorized stream set"));
    assert.ok(faulty.detail?.includes("owner stream count does not match the accessible records"));
  } finally {
    await peer.close();
  }
});

test("8.L2071a verifies an optional row that is actually listed with the same owner token", async () => {
  const [{ compareStreamCounts }, { Observation }] = await Promise.all([
    import("../src/tests/resource-family-access.ts"), import("../src/tests/resource-family-kit.ts"),
  ]);
  const reads: string[] = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://fixture.invalid").pathname;
    reads.push(`${path} ${request.headers.authorization ?? ""}`);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(path === "/streams"
      ? { object: "list", data: [{ name: "notes", record_count: 1 }, { name: "legacy_instants", record_count: 2 }] }
      : { object: "list", has_more: false, data: [{ id: "one" }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const queryBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const seen = new Observation("optional owner count");
    await compareStreamCounts({ queryBase } as never, seen, "fixture-owner", ["notes"], "owner", ["legacy_instants"]);
    assert.equal(reads.at(-1), "/streams/legacy_instants/records Bearer fixture-owner");
    assert.equal(seen.outcome().outcome, "fail");
  } finally {
    server.close();
  }
});

test("8.L2071a: the owner listing may also name a stream a fixture wrote on demand, and nothing else extra", async () => {
  const { listsExpectedStreams } = await import("../src/tests/resource-family-access.ts");
  const expected = ["notes", "tags"];
  assert.equal(listsExpectedStreams(["notes", "tags"], expected, ["legacy_instants"]), true);
  assert.equal(listsExpectedStreams(["legacy_instants", "notes", "tags"], expected, ["legacy_instants"]), true);
  assert.equal(listsExpectedStreams(["legacy_instants", "notes", "tags"], expected), false);
  assert.equal(listsExpectedStreams(["notes", "other", "tags"], expected, ["legacy_instants"]), false);
  assert.equal(listsExpectedStreams(["notes"], expected, ["legacy_instants"]), false);
});
