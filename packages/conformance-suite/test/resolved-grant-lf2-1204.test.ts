// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { IssuedGrant, TargetAdapter } from "../src/harness/adapter.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import { resolvedFieldAllowlist } from "../src/tests/resolved-grant.ts";

const DATA_ACCESS = "https://pdpp.dev/data-access";
const GRANT = "grant-1";

const streams = (...rows: [string, string[]][]) => rows.map(([name, fields]) => ({ name, fields }));
const grantBody = (id: string, rows: unknown) => ({ grant_id: id, streams: rows });

const issued = (rawGrant: unknown): IssuedGrant =>
  ({
    accessToken: "token",
    grantId: GRANT,
    rawGrant,
    streams: [{ name: "items", fields: ["requested"] }],
  }) as IssuedGrant;

const introspection = (body: unknown, status = 200) =>
  ({
    status,
    json: body,
    headers: new Headers(),
    text: "",
    body: new Uint8Array(),
    evidence: {},
  }) as unknown as PdppResponse;

const adapter = (response: PdppResponse | null): TargetAdapter =>
  ({ coLocatedIntrospect: () => Promise.resolve(response) }) as unknown as TargetAdapter;

const active = (detail: unknown, extra: Record<string, unknown> = {}) =>
  introspection({
    active: true,
    pdpp_token_kind: "client",
    authorization_details: [detail],
    ...extra,
  });
const detailFor = (id: string, rows: unknown) => ({ type: DATA_ACCESS, grant: grantBody(id, rows) });

const read = (grant: IssuedGrant, response: PdppResponse | null) =>
  resolvedFieldAllowlist(adapter(response), grant, "items");

it("reads the allowlist from an approval body for this grant", async () => {
  assert.deepEqual(await read(issued(grantBody(GRANT, streams(["items", ["id", "a"]]))), null), ["id", "a"]);
});

it("does not take the allowlist from an approval body for another grant", async () => {
  const other = issued(grantBody("other-grant", streams(["items", ["id", "wide"]])));
  assert.equal(await read(other, null), undefined);
  assert.deepEqual(await read(other, active(detailFor(GRANT, streams(["items", ["id"]])))), ["id"]);
});

it("does not take the allowlist from an approval body that names no grant", async () => {
  assert.equal(await read(issued({ streams: streams(["items", ["id", "wide"]]) }), null), undefined);
});

it("does not guess between duplicate stream rows in the approval body", async () => {
  const duplicate = issued(grantBody(GRANT, streams(["items", ["id"]], ["items", ["id", "wide"]])));
  assert.equal(await read(duplicate, null), undefined);
});

it("does not guess between duplicate stream rows in the introspected grant", async () => {
  const duplicate = detailFor(GRANT, streams(["items", ["id"]], ["items", ["id", "wide"]]));
  assert.equal(await read(issued(undefined), active(duplicate)), undefined);
});

it("does not take the allowlist from an inactive token's introspection", async () => {
  const detail = detailFor(GRANT, streams(["items", ["id"]]));
  assert.equal(await read(issued(undefined), active(detail, { active: false })), undefined);
});

it("does not take the allowlist from a non-200 introspection", async () => {
  const detail = detailFor(GRANT, streams(["items", ["id"]]));
  assert.equal(
    await read(
      issued(undefined),
      introspection({ active: true, pdpp_token_kind: "client", authorization_details: [detail] }, 500)
    ),
    undefined
  );
});

it("does not take the allowlist from an introspection of another token kind", async () => {
  const detail = detailFor(GRANT, streams(["items", ["id"]]));
  assert.equal(await read(issued(undefined), active(detail, { pdpp_token_kind: "owner" })), undefined);
});

it("does not guess between two data-access details for this grant", async () => {
  const response = introspection({
    active: true,
    pdpp_token_kind: "client",
    authorization_details: [
      detailFor(GRANT, streams(["items", ["id"]])),
      detailFor(GRANT, streams(["items", ["id", "wide"]])),
    ],
  });
  assert.equal(await read(issued(undefined), response), undefined);
});

it("reads the allowlist from an active client introspection for this grant", async () => {
  assert.deepEqual(await read(issued(undefined), active(detailFor(GRANT, streams(["items", ["id", "a"]])))), [
    "id",
    "a",
  ]);
});
