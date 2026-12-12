// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Record-wire cases against a resource server whose every reply is scripted. A failure the case
// already observed must win over a missing input, and a positive control must be the decoded, expected
// reply, not any 200 or 302.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { RECORD_WIRE_CASES } from "../src/tests/record-wire.ts";
import type { Script, ScriptedReply } from "./fixtures/scripted-target.ts";
import { jsonReply, runAgainstScript } from "./fixtures/scripted-target.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const scenario = (caseId: string) => {
  const found = RECORD_WIRE_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};
const EMISSION = "4.6-10/emission-time-stays-in-owner-envelope";
const STREAM: SeededStream = {
  name: "s",
  fields: ["a"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "append_only",
};
const EMITTED = "2026-01-01T00:00:00.000Z";

const emissionTarget = (): Partial<TargetAdapter> => ({
  capabilities: { selfExport: true } as TargetAdapter["capabilities"],
  ownerToken: () => Promise.resolve("owner"),
  issueGrant: () => Promise.resolve({ accessToken: "client", grantId: "g", streams: [] }),
});

for (const [label, ownerRow] of [
  ["the owner page names a different record", { id: "other", instance_id: "o1", emitted_at: EMITTED }],
  ["the owner row has no instance handle", { id: "r1", emitted_at: EMITTED }],
] as const) {
  it(`emitted_at on every client row fails even when ${label}`, async () => {
    const result = await runAgainstScript(
      scenario(EMISSION),
      (request) => {
        if (request.path !== "/v1/streams/s/records") {
          return null;
        }
        return request.token === "owner"
          ? jsonReply({ data: [ownerRow], has_more: false })
          : jsonReply({ data: [{ id: "r1", instance_id: "c1", emitted_at: EMITTED, data: {} }], has_more: false });
      },
      emissionTarget,
      [STREAM]
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

const BLOB = "RS-23/blob-fetch-url-selects-and-requires-instance";
const BYTES = Buffer.from("the stored blob bytes");
const INVALID_REQUEST = { error: { type: "invalid_request_error", code: "invalid_request", message: "instance_id" } };

interface BlobScript {
  /** The fetch_url the record serves. */
  readonly fetchUrl: string;
  /** The reply to a blob read that names the instance. */
  readonly named: (path: string) => ScriptedReply;
  /** The reply to a blob read that omits it. */
  readonly omitted?: { status: number; body: string };
}

const blobRun = (script: BlobScript) =>
  runAgainstScript(
    scenario(BLOB),
    (request) => {
      if (request.path === "/v1/streams/s/records") {
        return jsonReply({
          data: [{ id: "r1", instance_id: "i1", data: { f: { blob_id: "B", fetch_url: script.fetchUrl } } }],
          has_more: false,
        });
      }
      if (!request.path.startsWith("/v1/blobs/")) {
        return null;
      }
      if (!request.query.has("instance_id")) {
        const omitted = script.omitted ?? { status: 400, body: JSON.stringify(INVALID_REQUEST) };
        return { status: omitted.status, headers: { "Content-Type": "application/json" }, body: omitted.body };
      }
      return script.named(request.path);
    },
    () => ({
      capabilities: { blobs: true } as TargetAdapter["capabilities"],
      blobFixture: () =>
        Promise.resolve({
          blobId: "B",
          mimeType: "text/plain",
          grantRequest: { streams: [{ name: "s", fields: ["f"] }] },
          rawBytes: BYTES,
        }),
      issueGrant: () => Promise.resolve({ accessToken: "client", grantId: "g", streams: [] }),
    })
  );
const served = (path: string) =>
  path === "/v1/blobs/B" ? { status: 200, body: BYTES } : { status: 200, body: Buffer.from("another blob") };

it("a blob fetch passes when the served fetch_url returns the stored bytes and omitting the instance is refused", async () => {
  const result = await blobRun({ fetchUrl: "/v1/blobs/B?instance_id=i1", named: served });
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a blob fetch passes when fetch_url repeats the matching instance", async () => {
  const result = await blobRun({ fetchUrl: "/v1/blobs/B?instance_id=i1&instance_id=i1", named: served });
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a blob fetch passes when the refusal includes unrelated metadata", async () => {
  const result = await blobRun({
    fetchUrl: "/v1/blobs/B?instance_id=i1",
    named: served,
    omitted: { status: 400, body: JSON.stringify({ ...INVALID_REQUEST, request_id: "req-1" }) },
  });
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("a blob fetch does not pass when fetch_url names another host", async () => {
  // Core 566 and 2354 require instance_id on fetch_url, not same-origin delivery. This mock cannot
  // answer the external host, so the suite has no byte evidence and must not fail the target.
  const result = await blobRun({ fetchUrl: "https://other.example/v1/blobs/B?instance_id=i1", named: served });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a blob fetch fails when fetch_url names another blob", async () => {
  const result = await blobRun({ fetchUrl: "/v1/blobs/different?instance_id=i1", named: served });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

for (const status of [429, 503]) {
  it(`a blob fetch leaves an instance-bearing ${status} response not verified`, async () => {
    const result = await blobRun({
      fetchUrl: "/v1/blobs/B?instance_id=i1",
      named: () => ({ status, body: JSON.stringify({ error: { code: "rate_limit_exceeded" } }) }),
    });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

it("a blob fetch does not pass when the instance-bearing read returns other bytes", async () => {
  const result = await blobRun({
    fetchUrl: "/v1/blobs/B?instance_id=i1",
    named: () => ({ status: 200, body: Buffer.from("not the stored bytes") }),
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("a blob fetch does not pass on a bare 302 as its positive control", async () => {
  const result = await blobRun({
    fetchUrl: "/v1/blobs/B?instance_id=i1",
    named: () => ({ status: 302, headers: { Location: "https://login.example/" } }),
  });
  assert.notEqual(result.outcome, "pass", legacyDetail(result));
});

it("a blob fetch fails when omitting the instance returns the blob bytes under another member", async () => {
  const result = await blobRun({
    fetchUrl: "/v1/blobs/B?instance_id=i1",
    named: served,
    omitted: { status: 400, body: JSON.stringify({ ...INVALID_REQUEST, content: BYTES.toString() }) },
  });
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

const SPARSE = "RS-30/missing-frozen-field-remains-absent-and-stored-null-remains-null";
/** A list whose only row is another record, and a detail read that does return the fixture record. */
const sparseRead =
  (hasMore: boolean): Script =>
  (request) => {
    if (request.path === "/v1/streams/s/records") {
      return jsonReply({ data: [{ id: "earlier", instance_id: "e", data: { optional: null } }], has_more: hasMore });
    }
    return request.path === "/v1/streams/s/records/x"
      ? jsonReply({ id: "x", instance_id: "i", data: { optional: null } })
      : null;
  };
const sparseFixture = () => ({
  sparseProjectionFixture: () =>
    Promise.resolve({
      grant: { accessToken: "client", grantId: "g", streams: [] },
      omittedField: "other",
      record: { id: "x", instanceId: "i", data: { optional: null } },
      requestedField: "optional",
      requiredFields: ["required"],
      stream: "s",
    }),
});

it("a fixture record beyond the first page of 100 rows is Not verified, not a failure", async () => {
  const result = await runAgainstScript(scenario(SPARSE), sparseRead(true), sparseFixture);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("a fixture record missing from a complete list is still a failure", async () => {
  const result = await runAgainstScript(scenario(SPARSE), sparseRead(false), sparseFixture);
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

const sparseOwnRead =
  (statuses: { list?: number; detail?: number }, detailData: Record<string, unknown> = { optional: null }): Script =>
  (request) => {
    if (request.path === "/v1/streams/s/records") {
      return statuses.list === undefined || statuses.list === 200
        ? jsonReply({ data: [{ id: "x", instance_id: "i", data: { optional: null } }], has_more: false })
        : { status: statuses.list, body: "{}" };
    }
    if (request.path === "/v1/streams/s/records/x") {
      return statuses.detail === undefined || statuses.detail === 200
        ? jsonReply({ id: "x", instance_id: "i", data: detailData })
        : { status: statuses.detail, body: "{}" };
    }
    return null;
  };

it("a throttled or unavailable list or detail read is Not verified, and a conforming read passes", async () => {
  for (const statuses of [{ list: 429 }, { list: 503 }, { detail: 429 }, { detail: 503 }]) {
    // biome-ignore lint/performance/noAwaitInLoops: assertions report in order.
    const result = await runAgainstScript(scenario(SPARSE), sparseOwnRead(statuses), sparseFixture);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${JSON.stringify(statuses)} ${legacyDetail(result)}`);
  }
  const pass = await runAgainstScript(scenario(SPARSE), sparseOwnRead({}), sparseFixture);
  assert.equal(legacyOutcomeName(pass.outcome), "pass", legacyDetail(pass));
});

it("a sparse read that fabricates the unavailable required field still fails", async () => {
  const result = await runAgainstScript(
    scenario(SPARSE),
    sparseOwnRead({}, { optional: null, required: "made up" }),
    sparseFixture
  );
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

const nullOnlyFixture = () => ({
  sparseProjectionFixture: () =>
    Promise.resolve({
      grant: { accessToken: "client", grantId: "g", streams: [] },
      omittedField: "other",
      record: { id: "x", instanceId: "i", data: { id: "x", optional: null } },
      requestedField: "optional",
      requiredFields: ["id"],
      stream: "s",
    }),
});

it("a sparse read judges the stored null alone when the product could not store a missing-field row (Core 410)", async () => {
  const kept = await runAgainstScript(
    scenario(SPARSE),
    sparseOwnRead({}, { id: "x", optional: null }),
    nullOnlyFixture
  );
  assert.equal(legacyOutcomeName(kept.outcome), "pass", legacyDetail(kept));
  const dropped = await runAgainstScript(scenario(SPARSE), sparseOwnRead({}, { id: "x" }), nullOnlyFixture);
  assert.equal(legacyOutcomeName(dropped.outcome), "fail", legacyDetail(dropped));
});

const SERVED_EVIDENCE = "RS-28/served-evidence-stays-inside-record-envelope";
const evidenceStream: SeededStream = { ...STREAM, fields: ["a"], recordCount: 1 };
const servedRow = { object: "record", id: "r1", instance_id: "i1", stream: "s", data: { a: 1 } };
const evidenceItem = {
  id: "item",
  type: "https://fixture.invalid/evidence",
  attester: { role: "source", id: "attester" },
  covers: ["/a"],
  proof: { digest: "shape-only" },
};
const evidenceTarget = (): Partial<TargetAdapter> => ({
  issueGrant: () => Promise.resolve({ accessToken: "client", grantId: "g", streams: [] }),
});
const evidenceReads =
  (row: Record<string, unknown>): Script =>
  (request) =>
    request.path === "/v1/streams/s/records"
      ? jsonReply({ object: "list", data: [row], has_more: false })
      : request.path === "/v1/streams/s/records/r1"
        ? jsonReply(row)
        : null;

it("4.7-28 passes when no sampled client read delivers an evidence item, with or without an empty member", async () => {
  for (const row of [servedRow, { ...servedRow, evidence: [] }]) {
    // biome-ignore lint/performance/noAwaitInLoops: each scripted server closes before the next starts.
    const result = await runAgainstScript(scenario(SERVED_EVIDENCE), evidenceReads(row), evidenceTarget, [
      evidenceStream,
    ]);
    assert.equal(result.byRecord?.["4.7-28"]?.outcome, "pass", legacyDetail(result));
  }
});

it("4.7-28 is a suite error once a sampled read delivers an item, whose checks this case cannot make", async () => {
  const result = await runAgainstScript(
    scenario(SERVED_EVIDENCE),
    evidenceReads({ ...servedRow, evidence: [evidenceItem] }),
    evidenceTarget,
    [evidenceStream]
  );
  assert.equal(result.byRecord?.["4.7-28"]?.outcome, "error", legacyDetail(result));
});

it("4.7-28 does not pass when the list read did not decide", async () => {
  const result = await runAgainstScript(scenario(SERVED_EVIDENCE), () => null, evidenceTarget, [evidenceStream]);
  assert.notEqual(result.byRecord?.["4.7-28"]?.outcome, "pass", legacyDetail(result));
});
