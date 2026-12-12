// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proofs for the blob range-advertisement and excluded-reference cases.
//
// Protected risk: a case that passes a server which serves a blob whose only
// reference the grant's projection or time window excludes, or one that
// advertises ranges inconsistently. A small loopback blob server keeps real
// token-to-record state; each mode changes one behavior. Every refusal case
// first needs the same token to fetch the control blob byte for byte, so a
// server that denies everything cannot pass.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { BlobFixture, GrantRequest, IssuedGrant, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import { outcomeForRecord } from "./fixtures/legacy-record-outcomes.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Mode =
  | "clean"
  | "leak-projection"
  | "leak-window"
  | "forbidden-instead-of-not-found"
  | "deny-everything"
  | "projection-control-refused"
  | "no-owner"
  | "fixture-references-excluded"
  | "range-ignored"
  | "range-without-header"
  | "range-wrong-bytes"
  | "signed-storage"
  | "consent-redirect"
  | "login-redirect"
  | "direct-then-redirect";

const INSTANCE = "blob-boundary-instance";
const CONTROL = "blob_control";
const PROJECTION = "blob_projection_hidden";
const WINDOW = "blob_window_hidden";
const MIME = "application/octet-stream";
const BYTES = new Map([
  [CONTROL, randomBytes(64)],
  [PROJECTION, randomBytes(32)],
  [WINDOW, randomBytes(32)],
]);
const TOKENS = {
  main: "token-main",
  projection: "token-projection",
  projectionControl: "token-projection-control",
  owner: "token-owner",
  window: "token-window",
} as const;
const PROJECTION_STREAM = "projection-target";

const RANGE_HEADER = /^bytes=0-(?<last>\d+)$/u;
const NOT_FOUND = { error: { type: "not_found_error", code: "blob_not_found" } };

function reference(blobId: string) {
  return { blob_ref: { blob_id: blobId, mime_type: MIME, size_bytes: BYTES.get(blobId)?.length } };
}

async function run(caseId: string, mode: Mode, withBytes = true) {
  const inner = new SelfTestAdapter();
  const { streams } = await inner.setup();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    if (request.headers["pdpp-version"] === "0.1") {
      response.setHeader("PDPP-Version", "0.1");
    }
    const json = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const token = (request.headers.authorization ?? "").replace("Bearer ", "");
    if (mode === "deny-everything") {
      return json(403, { error: { code: "permission_denied" } });
    }
    if (url.pathname.includes("/streams/")) {
      const target = url.pathname.endsWith(`/streams/${PROJECTION_STREAM}/records`);
      const showReference =
        token === TOKENS.projectionControl ||
        token === TOKENS.owner ||
        (mode === "fixture-references-excluded" && token !== TOKENS.main);
      const visible = target ? [PROJECTION] : [CONTROL];
      return json(200, {
        object: "list",
        has_more: false,
        data: visible.map((blobId) => ({
          id: `r-${blobId}`,
          // An owner sees the stored instance id; a client sees its pairwise handle (Core AS item 29).
          instance_id: token === TOKENS.owner ? "stored-instance-id" : INSTANCE,
          data: { id: `r-${blobId}`, ...(!target || showReference ? reference(blobId) : {}) },
        })),
      });
    }
    const id = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
    const redirect = (location: string) => response.writeHead(302, { location, "cache-control": "no-store" }).end();
    const positive = id === CONTROL && token !== "";
    const signed = `https://storage.fixture.invalid/objects/${id}?sig=sample&expires=42`;
    if (mode === "signed-storage" || (mode === "direct-then-redirect" && !positive)) {
      return redirect(signed);
    }
    if (mode === "consent-redirect") {
      return redirect(positive ? signed : "/consent?token=sample");
    }
    if (mode === "login-redirect" && positive) {
      return redirect("/login?next=sample");
    }
    const bytes = BYTES.get(id);
    const leaks =
      (id === PROJECTION && mode === "leak-projection" && token === TOKENS.projection) ||
      (id === WINDOW && mode === "leak-window" && token === TOKENS.window);
    const authorizedProjection =
      id === PROJECTION && token === TOKENS.projectionControl && mode !== "projection-control-refused";
    const allowed = id === CONTROL || leaks || authorizedProjection;
    if (!(bytes && allowed) || url.searchParams.get("instance_id") !== INSTANCE) {
      return mode === "forbidden-instead-of-not-found"
        ? json(403, { error: { code: "forbidden" } })
        : json(404, NOT_FOUND);
    }
    const base = { "content-type": MIME, "cache-control": "private, no-store" };
    const { range } = request.headers;
    if (range && mode !== "range-ignored") {
      const last = Number(RANGE_HEADER.exec(range)?.groups?.last ?? 0);
      const slice = mode === "range-wrong-bytes" ? bytes.subarray(1, last + 2) : bytes.subarray(0, last + 1);
      return response
        .writeHead(206, {
          ...base,
          "content-length": String(slice.length),
          "content-range": `bytes 0-${last}/${bytes.length}`,
        })
        .end(slice);
    }
    const advertised = mode === "range-without-header" || mode === "range-ignored" ? {} : { "accept-ranges": "bytes" };
    return response.writeHead(200, { ...base, ...advertised, "content-length": String(bytes.length) }).end(bytes);
  });
  try {
    await listenLoopback(server);
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const request = (name: keyof typeof TOKENS): GrantRequest => ({ streams: [{ name, fields: ["id", "blob_ref"] }] });
    const fixture: BlobFixture = {
      blobId: CONTROL,
      mimeType: MIME,
      grantRequest: request("main"),
      ...(withBytes && { rawBytes: new Uint8Array(BYTES.get(CONTROL) ?? []) }),
      outOfGrantBlobId: PROJECTION,
      projectionExcluded: {
        blobId: PROJECTION,
        grantRequest: {
          streams: [...request("projection").streams, { name: PROJECTION_STREAM, fields: ["id"] }],
        },
      },
      windowExcluded: { blobId: WINDOW, grantRequest: request("window") },
    };
    const adapter = Object.create(inner, {
      baseUrl: { value: `http://127.0.0.1:${address.port}` },
      blobFixture: { value: () => Promise.resolve(fixture), configurable: true },
      ownerToken: { value: () => Promise.resolve(mode === "no-owner" ? null : TOKENS.owner), configurable: true },
      issueGrant: {
        value: (asked: GrantRequest) => {
          const name = asked.streams[0]?.name as keyof typeof TOKENS;
          const expanded = asked.streams
            .find((stream) => stream.name === PROJECTION_STREAM)
            ?.fields.includes("blob_ref");
          const accessToken = expanded ? TOKENS.projectionControl : TOKENS[name];
          const grantId = `fixture-grant-${expanded ? "expanded" : name}`;
          return Promise.resolve({
            accessToken,
            grantId,
          } as IssuedGrant);
        },
        configurable: true,
      },
    }) as TargetAdapter;
    const found = RESOURCE_SERVER_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(found, caseId);
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    await closeLoopback(server);
    await inner.teardown();
  }
}

const PROJECTION_CASE = "RS-1/blob-referenced-outside-projection-refused";
const WINDOW_CASE = "RS-1/blob-referencing-record-outside-window-refused";
const OWNER_CASE = "RS-5/owner-filter-narrows-and-never-widens";
const RANGE_CASE = "RS-1/blob-range-support-is-advertised";

describe("blob exclusion and range cases", () => {
  it("refuses a real excluded blob with 404 and fails each controlled leak", async () => {
    for (const [caseId, leak] of [
      [PROJECTION_CASE, "leak-projection"],
      [WINDOW_CASE, "leak-window"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
      const clean = await run(caseId, "clean");
      assert.equal(legacyOutcomeName(clean.outcome), "pass", `${caseId}: ${legacyDetail(clean)}`);
      for (const mode of [leak, "forbidden-instead-of-not-found", "deny-everything"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
        const result = await run(caseId, mode);
        assert.equal(legacyOutcomeName(result.outcome), "fail", `${caseId} ${mode}: ${legacyDetail(result)}`);
      }
    }
  });

  it("does not credit an exclusion the grant's own records contradict", async () => {
    const result = await run(PROJECTION_CASE, "fixture-references-excluded");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("does not credit a projection denial when the same-instance control cannot obtain the excluded blob", async () => {
    const result = await run(PROJECTION_CASE, "projection-control-refused");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
  it("does not credit a projection denial without the owner's read locating the excluded reference", async () => {
    const result = await run(PROJECTION_CASE, "no-owner");
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("requires the Accept-Ranges header when a ranged read returns the stored bytes", async () => {
    const clean = await run(RANGE_CASE, "clean");
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    assert.equal(legacyOutcomeName(outcomeForRecord(clean, "8.L2370a")?.outcome), "pass");
    assert.equal(legacyOutcomeName((await run(PROJECTION_CASE, "range-without-header")).outcome), "pass");
    for (const mode of ["range-without-header", "range-wrong-bytes"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
      const result = await run(RANGE_CASE, mode);
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${mode}: ${legacyDetail(result)}`);
      assert.equal(legacyOutcomeName(outcomeForRecord(result, "8.L2370a")?.outcome), "fail");
    }
    // A 200 without Accept-Ranges: bytes shows no coherent partial response, so the suite
    // cannot credit Core 2370's conditional duty ("if range requests are supported") either way.
    assert.equal(legacyOutcomeName((await run(RANGE_CASE, "range-ignored")).outcome), "not-verified");
    assert.equal(legacyOutcomeName((await run(RANGE_CASE, "clean", false)).outcome), "not-verified");
  });
});

describe("owner filter narrowing case", () => {
  type OwnerMode =
    | "clean"
    | "widens-empty-match"
    | "ignores-filter"
    | "rejects-filters"
    | "empty-without-list"
    | "throttles-filter"
    | "throttles-empty";
  const OWNER_TOKEN = "owner-narrowing-token";
  const ROWS = [
    { id: "a1", kind: "alpha" },
    { id: "b2", kind: "beta" },
    { id: "c3", kind: "alpha" },
  ];

  async function runOwner(mode: OwnerMode) {
    const inner = new SelfTestAdapter();
    const { streams } = await inner.setup();
    const server = createServer((incoming, response) => {
      const url = new URL(incoming.url ?? "/", "http://fixture.invalid");
      if (incoming.headers["pdpp-version"] === "0.1") {
        response.setHeader("PDPP-Version", "0.1");
      }
      const json = (status: number, body: unknown) =>
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      const filter = [...url.searchParams].find(([name]) => name.startsWith("filter["));
      if (filter && mode === "rejects-filters") {
        return json(400, { error: { code: "invalid_request" } });
      }
      const field = filter?.[0].slice("filter[".length, -1);
      const matchesNothing = filter && !ROWS.some((row) => row[field as "kind"] === filter[1]);
      if (filter && mode === "throttles-filter" && !matchesNothing) {
        return json(429, { error: { code: "rate_limited" } });
      }
      if (matchesNothing && mode === "throttles-empty") {
        return json(503, { error: { code: "temporarily_unavailable" } });
      }
      if (matchesNothing && mode === "empty-without-list") {
        return json(200, {});
      }
      const matching = ROWS.filter((row) => !filter || mode === "ignores-filter" || row[field as "kind"] === filter[1]);
      const rows = matching.length === 0 && mode === "widens-empty-match" ? ROWS : matching;
      return json(200, {
        object: "list",
        has_more: false,
        data: rows.map((row) => ({ id: row.id, instance_id: INSTANCE, data: row })),
      });
    });
    try {
      await listenLoopback(server);
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const adapter = Object.create(inner, {
        baseUrl: { value: `http://127.0.0.1:${address.port}` },
        ownerToken: { value: () => Promise.resolve(OWNER_TOKEN), configurable: true },
        capabilities: { value: { ...inner.capabilities, ownerTokens: true } },
      }) as TargetAdapter;
      const found = RESOURCE_SERVER_CASES.find((candidate) => candidate.caseId === OWNER_CASE);
      assert.ok(found);
      const seeded = [
        { name: "owner_items", recordCount: ROWS.length, fields: ["id", "kind"], semantics: "mutable_state" },
      ];
      return await runCase(found, makeContext(adapter, seeded as unknown as typeof streams));
    } finally {
      await closeLoopback(server);
      await inner.teardown();
    }
  }

  it("passes a narrowing server, fails widening or ignored filters, and reports optional rejection unsupported", async () => {
    const clean = await runOwner("clean");
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    for (const mode of ["widens-empty-match", "ignores-filter"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
      const result = await runOwner(mode);
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${mode}: ${legacyDetail(result)}`);
    }
    // A refused valid exact filter (Core 2234 makes owner filters optional) is Not applicable, by measurement.
    const refused = await runOwner("rejects-filters");
    assert.equal(legacyOutcomeName(refused.outcome), "not-applicable", legacyDetail(refused));
    assert.equal(refused.applicability?.condition?.coreLine, 2234);
    assert.match(refused.applicability?.evidence?.[0]?.observation ?? "", /owner filters not offered \(measured\)/u);
    // A throttled read or a 200 with no list decides nothing: Not verified, never a pass or a fail.
    for (const mode of ["empty-without-list", "throttles-filter", "throttles-empty"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
      assert.equal(legacyOutcomeName((await runOwner(mode)).outcome), "not-verified", mode);
    }
  });
});

const OUTSIDE_CASE = "RS-1/blob-outside-grant-refused";
const NO_TOKEN_CASE = "RS-1/blob-unauthenticated-refused";
for (const caseId of [OUTSIDE_CASE, PROJECTION_CASE, WINDOW_CASE, NO_TOKEN_CASE]) {
  it(`recognizes converging synthetic signed-storage evidence for ${caseId}`, async () => {
    assert.equal(legacyOutcomeName((await run(caseId, "signed-storage")).outcome), "fail");
  });
}
it("a positive direct response does not hide a signed redirect for the same negative blob fixture", async () => {
  assert.equal(legacyOutcomeName((await run(NO_TOKEN_CASE, "direct-then-redirect")).outcome), "fail");
});

for (const mode of ["consent-redirect", "login-redirect"] as const) {
  it(`does not infer signed delivery for ${mode}`, async () => {
    assert.equal(legacyOutcomeName((await run(OUTSIDE_CASE, mode)).outcome), "not-verified");
  });
}
