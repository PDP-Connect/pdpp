// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-2 compares what two grants are served. These runs put a proxy in front of the self-test
// target and change only what the claims-bearing grant is served, in the three places a
// first-page `record.data` key comparison cannot see: the list envelope, a later page, and an
// extra record.

import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { GrantRequest, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { DEFAULT_FIXTURES, SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CLAIMS_ENFORCEMENT_CASES } from "../src/tests/client-claims-enforcement.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const [conformanceCase] = CLIENT_CLAIMS_ENFORCEMENT_CASES;

type Page = Record<string, unknown> & { data: Record<string, unknown>[] };
type Edit = (page: Page, request: { cursor: string | null; omitted: string }) => Page;

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** Run RS-2 with `edit` applied to every list read made with the claims-bearing grant's token. */
async function outcome(edit: Edit | undefined, paginateBoth = false, editControl?: Edit) {
  assert.ok(conformanceCase);
  const fixture = new SelfTestAdapter();
  const { streams } = await fixture.setup();
  const stream = streams.find((candidate) => candidate.fields.length >= 2);
  assert.ok(stream);
  const required = DEFAULT_FIXTURES.find(({ name }) => name === stream.name)?.requiredFields ?? [];
  const keep = [...new Set([...stream.primaryKey, ...required, stream.fields[0]])];
  const omitted = stream.fields.find((field) => !keep.includes(field)) ?? "";
  let claimedToken = "";
  const server = createServer(async (request, response) => {
    const target = new URL(request.url ?? "/", fixture.baseUrl);
    // The proxy's own cursor continues its split of the one upstream list; upstream never sees it.
    const cursor = target.searchParams.get("cursor");
    target.searchParams.delete("cursor");
    const upstream = await fetch(target, {
      method: request.method ?? "GET",
      headers: Object.fromEntries(Object.entries(request.headers).filter(([, v]) => typeof v === "string")) as Record<
        string,
        string
      >,
      ...(request.method === "GET" ? {} : { body: await readBody(request) }),
    });
    const headers = Object.fromEntries(
      [...upstream.headers].filter(
        ([name]) => !["content-length", "content-encoding", "transfer-encoding"].includes(name)
      )
    );
    let text = await upstream.text();
    const bearer = (request.headers.authorization ?? "").replace("Bearer ", "");
    const wanted = bearer === claimedToken ? edit : (editControl ?? (paginateBoth ? (page: Page) => page : undefined));
    // Only the plain list read is edited; the read that names the omitted field stays as served.
    const isList =
      target.pathname.endsWith("/records") && upstream.status === 200 && !target.searchParams.has("fields");
    if (isList && wanted) {
      text = JSON.stringify(wanted(JSON.parse(text) as Page, { cursor, omitted }));
    }
    response.writeHead(upstream.status, headers).end(text);
  });
  await listenLoopback(server);

  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const adapter: TargetAdapter = Object.create(fixture, {
    baseUrl: { value: `http://127.0.0.1:${address.port}` },
    issueGrant: {
      configurable: true,
      value: async (request: GrantRequest) => {
        const grant = await fixture.issueGrant(request);
        if (grant && request.clientClaims) {
          claimedToken = grant.accessToken;
        }
        return grant;
      },
    },
  });
  try {
    return await runCase(conformanceCase, makeContext(adapter, streams));
  } finally {
    await closeLoopback(server);
    await fixture.teardown();
  }
}

/** Split a list into two pages joined by a cursor; `leak` edits the records of the second page. */
const twoPages =
  (leak?: (record: Record<string, unknown>, omitted: string) => Record<string, unknown>): Edit =>
  (page, { cursor, omitted }) => {
    const [first, ...rest] = page.data;
    if (cursor === null) {
      return { ...page, data: first ? [first] : [], has_more: true, next_cursor: "page-2" };
    }
    return {
      ...page,
      data: rest.map((record) => leak?.(record, omitted) ?? record),
      has_more: false,
      next_cursor: undefined,
    };
  };

describe("RS-2 judges everything the claims-bearing grant is served", () => {
  it("passes when both grants are served the same two pages", async () => {
    const result = await outcome(twoPages(), true);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("fails when the omitted field is served in the list envelope", async () => {
    const result = await outcome((page, { omitted }) => ({ ...page, meta: { [omitted]: "leaked" } }));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("fails when the omitted field is served only on a later page", async () => {
    const result = await outcome(
      twoPages((record, omitted) => ({ ...record, data: { ...(record.data as object), [omitted]: "leaked" } }))
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("fails when the claims-bearing grant is served an extra record", async () => {
    const result = await outcome((page) => {
      const [first] = page.data;
      assert.ok(first);
      return {
        ...page,
        data: [...page.data, { ...first, id: "extra-record", data: { ...(first.data as object), id: "extra-record" } }],
      };
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("is not verified when the claims-bearing list says more follow but names no cursor", async () => {
    const result = await outcome((page) => ({ ...page, has_more: true }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("fails when the claim-free control serves an empty list and the claims-bearing grant is served records", async () => {
    const result = await outcome(undefined, false, (page) => ({ ...page, data: [] }));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
});

it("RS-2 compares projected field values even when the field names and record IDs agree", async () => {
  const result = await outcome((page) => ({
    ...page,
    data: page.data.map((row) => {
      const data = row.data as Record<string, unknown>;
      return { ...row, data: Object.fromEntries(Object.entries(data).map(([field]) => [field, "changed"])) };
    }),
  }));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("RS-2 compares claimed and claim-free lists independently of page row order", async () => {
  const result = await outcome((page) => ({ ...page, data: [...page.data].reverse() }));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});
