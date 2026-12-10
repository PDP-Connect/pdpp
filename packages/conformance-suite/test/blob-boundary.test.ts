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
import { isDeepStrictEqual } from "node:util";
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
  | "direct-then-redirect"
  | "control-other-record"
  | "control-other-instance"
  | "control-wrong-bytes"
  | `${Reader}-${"paged" | "paged-null-end" | ListFault | ReferenceFault}`;

/** The two reads that must each place the excluded reference: the owner's and the same-instance control grant's. */
type Reader = "owner" | "control";
const READERS: readonly Reader[] = ["owner", "control"];

/** A record list the suite cannot read to a clean end, or a row it cannot read as a placed record. */
const INSTANCE_FOR_FAULT_ROW = "fault-row-instance";

type ListFault =
  | "no-cursor"
  | "cursor-after-end"
  | "empty-cursor-after-end"
  | "page-fails"
  | "cursor-cycle"
  | "repeated-page"
  | "row-not-record"
  | "reference-unplaced"
  | RowFault
  | "more-with-null-cursor";

/** A non-referencing row that is not a record of the list: only the row-shape rule can withhold credit. */
type RowFault = "row-without-id" | "row-empty-id" | "row-empty-instance" | "row-data-not-object" | "row-other-stream";
const ROW_FAULTS: Readonly<Record<RowFault, Record<string, unknown>>> = {
  "row-without-id": { instance_id: INSTANCE_FOR_FAULT_ROW, data: {} },
  "row-empty-id": { id: "", instance_id: INSTANCE_FOR_FAULT_ROW, data: {} },
  "row-empty-instance": { id: "r-fault", instance_id: "", data: {} },
  "row-data-not-object": { id: "r-fault", instance_id: INSTANCE_FOR_FAULT_ROW, data: "not-an-object" },
  "row-other-stream": { id: "r-fault", instance_id: INSTANCE_FOR_FAULT_ROW, stream: "another-stream", data: {} },
};
const LIST_FAULTS: readonly ListFault[] = [
  "no-cursor",
  "cursor-after-end",
  "empty-cursor-after-end",
  "page-fails",
  "cursor-cycle",
  "repeated-page",
  "row-not-record",
  "reference-unplaced",
  ...(Object.keys(ROW_FAULTS) as RowFault[]),
  "more-with-null-cursor",
];

/** A referencing row the suite cannot place as the one record, field and stream that holds the excluded blob. */
type ReferenceFault = "second-reference" | "multi-field-reference" | "wrong-stream-reference";
const REFERENCE_FAULTS: readonly ReferenceFault[] = [
  "second-reference",
  "multi-field-reference",
  "wrong-stream-reference",
];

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
const OWNER_INSTANCE = "stored-instance-id";

const RANGE_HEADER = /^bytes=0-(?<last>\d+)$/u;
const NOT_FOUND = { error: { type: "not_found_error", code: "blob_not_found" } };

function reference(blobId: string) {
  return { blob_ref: { blob_id: blobId, mime_type: MIME, size_bytes: BYTES.get(blobId)?.length } };
}

function readerOf(token: string): Reader | undefined {
  if (token === TOKENS.owner) {
    return "owner";
  }
  return token === TOKENS.projectionControl ? "control" : undefined;
}

/** Whether `mode` puts `fault` on the reads made with `token`. */
function faulted(token: string, mode: Mode, fault: string): boolean {
  const reader = readerOf(token);
  return reader !== undefined && mode === `${reader}-${fault}`;
}

/**
 * The projection-target list as the given token reads it. In the paged modes the referencing record sits on page two, so
 * an enumeration that stops at page one misses it. In the broken modes the referencing record is on page one and the
 * list's end is unusable, so only a suite that refuses an incomplete enumeration withholds credit.
 */
function listPage(
  token: string,
  mode: Mode,
  cursor: string | null,
  rows: readonly unknown[],
  visit: number
): readonly [number, Record<string, unknown>] {
  const page = (data: readonly unknown[], more: boolean, next?: string | null) =>
    [200, { object: "list", has_more: more, ...(next !== undefined && { next_cursor: next }), data }] as const;
  const is = (fault: string) => faulted(token, mode, fault);
  if (is("paged") || is("paged-null-end")) {
    return cursor === "page-2" ? page(rows, false, is("paged") ? undefined : null) : page([], true, "page-2");
  }
  if (is("no-cursor")) {
    return page(rows, true);
  }
  if (is("cursor-after-end") || is("empty-cursor-after-end")) {
    // A follow-up of that cursor reaches a clean empty end, so only the has_more false rule can withhold credit.
    return cursor === "page-2" || cursor === ""
      ? page([], false)
      : page(rows, false, is("cursor-after-end") ? "page-2" : "");
  }
  if (is("more-with-null-cursor")) {
    return page(rows, true, null);
  }
  if (is("page-fails")) {
    return cursor === "page-2" ? [500, { error: { code: "internal_error" } }] : page(rows, true, "page-2");
  }
  if (is("cursor-cycle")) {
    // A, then B, then A again, which then claims the end: a revisited cursor may have skipped a page.
    const next = { "": "A", A: visit === 0 ? "B" : undefined, B: "A" }[cursor ?? ""];
    return cursor === null ? page(rows, true, next) : page([], next !== undefined, next);
  }
  if (is("repeated-page")) {
    return cursor === null ? page(rows, true, "page-2") : page(rows, false);
  }
  return page(rows, false);
}

/** An owner sees the stored instance id; a client sees its pairwise handle (Core AS item 29). */
function instanceFor(token: string, mode: Mode): string {
  if (token === TOKENS.owner) {
    return OWNER_INSTANCE;
  }
  return token === TOKENS.projectionControl && mode === "control-other-instance" ? "other-handle" : INSTANCE;
}

async function run(caseId: string, mode: Mode, withBytes = true) {
  const visits = new Map<string, number>();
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
      const control = token === TOKENS.projectionControl;
      const fault = (name: ReferenceFault | ListFault) => target && faulted(token, mode, name);
      // Another record in both the row and its data, so only comparing the control's record with the owner's withholds credit.
      const recordId = (blobId: string) =>
        control && mode === "control-other-record" ? `r-other-${blobId}` : `r-${blobId}`;
      const rows = [
        ...visible.map((blobId) => ({
          id: recordId(blobId),
          ...(fault("reference-unplaced") ? {} : { instance_id: instanceFor(token, mode) }),
          ...(fault("wrong-stream-reference") && { stream: "another-stream" }),
          data: {
            id: recordId(blobId),
            ...(!target || showReference ? reference(blobId) : {}),
            ...(fault("multi-field-reference") && { blob_copy: reference(blobId).blob_ref }),
          },
        })),
        ...(fault("second-reference")
          ? [
              {
                id: "r-second",
                instance_id: instanceFor(token, mode),
                data: { id: "r-second", ...reference(PROJECTION) },
              },
            ]
          : []),
        // A row the suite cannot read as a record could hide a second reference.
        ...(fault("row-not-record") ? ["not-a-record"] : []),
        ...(Object.keys(ROW_FAULTS) as RowFault[]).filter((name) => fault(name)).map((name) => ROW_FAULTS[name]),
      ];
      const cursor = url.searchParams.get("cursor");
      const visitKey = `${token} ${cursor}`;
      const visit = visits.get(visitKey) ?? 0;
      visits.set(visitKey, visit + 1);
      const [status, body] = target
        ? listPage(token, mode, cursor, rows, visit)
        : [200, { object: "list", has_more: false, data: rows }];
      return json(status, body);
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
    const ownerFetch = token === TOKENS.owner && url.searchParams.get("instance_id") === OWNER_INSTANCE;
    const wrongBytes = mode === "control-wrong-bytes" && token === TOKENS.projectionControl && id === PROJECTION;
    const bytes = wrongBytes ? BYTES.get(WINDOW) : BYTES.get(id);
    const leaks =
      (id === PROJECTION && mode === "leak-projection" && token === TOKENS.projection) ||
      (id === WINDOW && mode === "leak-window" && token === TOKENS.window);
    const authorizedProjection =
      id === PROJECTION && token === TOKENS.projectionControl && mode !== "projection-control-refused";
    const allowed = id === CONTROL || leaks || authorizedProjection;
    if (ownerFetch && bytes) {
      return response.writeHead(200, { "content-type": MIME, "content-length": String(bytes.length) }).end(bytes);
    }
    const otherHandle =
      mode === "control-other-instance" &&
      token === TOKENS.projectionControl &&
      url.searchParams.get("instance_id") === "other-handle";
    if (!(bytes && allowed && (otherHandle || url.searchParams.get("instance_id") === INSTANCE))) {
      return mode === "forbidden-instead-of-not-found"
        ? json(403, { error: { code: "forbidden" } })
        : json(404, NOT_FOUND);
    }
    const base = { "content-type": MIME, "cache-control": "private, no-store" };
    const { range } = request.headers;
    if (range && mode !== "range-ignored") {
      const last = Number(RANGE_HEADER.exec(range)?.groups?.last ?? 0);
      const slice = mode === "range-wrong-bytes" ? bytes.subarray(1, last + 2) : bytes.subarray(0, last + 1);
      return response.writeHead(206, { ...base, "content-length": String(slice.length) }).end(slice);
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
          const narrowed = fixture.projectionExcluded?.grantRequest;
          // Only a request equal to the narrowed one except for the one added field earns the control token.
          const expanded =
            narrowed !== undefined &&
            isDeepStrictEqual(asked, {
              ...narrowed,
              streams: narrowed.streams.map((stream) =>
                stream.name === PROJECTION_STREAM ? { ...stream, fields: [...stream.fields, "blob_ref"] } : stream
              ),
            });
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
  it("follows the owner's and the control's record lists past their first page to an absent or null cursor", async () => {
    for (const reader of READERS) {
      for (const end of ["paged", "paged-null-end"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
        const result = await run(PROJECTION_CASE, `${reader}-${end}`);
        assert.equal(legacyOutcomeName(result.outcome), "pass", `${reader}-${end}: ${legacyDetail(result)}`);
      }
    }
  });
  it("decides nothing from a record list it could not read to the end or a row it cannot place", async () => {
    for (const reader of READERS) {
      for (const fault of LIST_FAULTS) {
        // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
        const result = await run(PROJECTION_CASE, `${reader}-${fault}`);
        assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${reader}-${fault}: ${legacyDetail(result)}`);
      }
    }
  });
  it("does not credit a projection denial when the control shows another record, another instance or other bytes", async () => {
    for (const mode of ["control-other-record", "control-other-instance", "control-wrong-bytes"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
      const result = await run(PROJECTION_CASE, mode);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${mode}: ${legacyDetail(result)}`);
    }
  });
  it("does not credit a projection denial unless each read places the reference in one record, field and stream", async () => {
    for (const reader of READERS) {
      for (const fault of REFERENCE_FAULTS) {
        // biome-ignore lint/performance/noAwaitInLoops: each mode owns a loopback server.
        const result = await run(PROJECTION_CASE, `${reader}-${fault}`);
        assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${reader}-${fault}: ${legacyDetail(result)}`);
      }
    }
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
      assert.equal(
        legacyOutcomeName(outcomeForRecord(result, "8.L2370a")?.outcome),
        mode === "range-without-header" ? "fail" : "not-verified"
      );
    }
    assert.equal(legacyOutcomeName((await run(RANGE_CASE, "range-ignored")).outcome), "not-verified");
    assert.equal(legacyOutcomeName((await run(RANGE_CASE, "clean", false)).outcome), "not-verified");
  });
});

describe("owner filter narrowing case", () => {
  type OwnerMode = "clean" | "widens-empty-match" | "ignores-filter" | "rejects-filters";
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
    assert.equal(legacyOutcomeName((await runOwner("rejects-filters")).outcome), "not-verified");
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
