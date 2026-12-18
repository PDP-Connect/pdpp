// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The order of a product's own lookups, read from the trace its operator route serves (Core 4.7-15, 8.12-11, 8.13-3).
//
// Protected risk: a product that looks a record up before it refuses a request passes because the suite never saw its
// trace, or a product that keeps no trace is passed on the wire answer alone.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { reviewFieldLookupOrder } from "../src/harness/field-lookup-trace.ts";
import { reviewFirstLookupOrder } from "../src/harness/first-resource-lookup.ts";
import type { ResourceGrant, ResourcesFamily } from "../src/harness/families/resources.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type { ObserverContext } from "../src/harness/observers/context.ts";
import { observerReceipts } from "../src/harness/observers/index.ts";
import { DEFAULT_NAMES, resourceData } from "../src/harness/standins/resources-data.ts";

const CAST = resourceData(DEFAULT_NAMES).cast;
type Fault = "clean" | "lookup-first" | "no-trace";

/** A product with a trace: every request gets an id; a refusal records its lookups, in order, before it decides. */
async function product(fault: Fault) {
  const traces = new Map<string, unknown[]>();
  let next = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://product.invalid");
    const id = `req-${(next += 1)}`;
    const events: unknown[] = [];
    const lookup = (kind: string) => events.push({ sequence: events.length, kind });
    const field = (name: string) => events.push({ sequence: events.length, field: name });
    const send = (status: number, body: unknown) => {
      events.push({ sequence: events.length, decided: status >= 400 ? "refused" : "proceeded", status });
      events.push({ sequence: events.length, complete: true });
      traces.set(id, events);
      response.writeHead(status, { "content-type": "application/json", "x-pdpp-request-id": id }).end(JSON.stringify(body));
    };
    if (url.pathname.startsWith("/operator/lookup-trace/")) {
      const wanted = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      const found = traces.get(wanted);
      return found && fault !== "no-trace"
        ? response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ requestId: wanted, events: found }))
        : response.writeHead(404).end("{}");
    }
    const refused = (code: string, status = 400) => send(status, { error: { type: "invalid_request_error", code } });
    const asksRelation = [...url.searchParams.keys()].some((name) => name.startsWith("expand"));
    const asksFilter = [...url.searchParams.keys()].some((name) => name.startsWith("filter["));
    const detail = url.pathname.endsWith(`/records/${CAST.records.shared}`);
    const bearer = (request.headers.authorization ?? "").replace("Bearer ", "");
    if (url.searchParams.get("fields") === "ungranted_field_probe") {
      field("syntax");
      field("active-grant");
      field("stream-authorized");
      field("field-comparison");
      return send(403, { error: { type: "permission_error", code: "field_not_granted" } });
    }
    if (url.searchParams.get("fields") === "id") {
      field("syntax");
      field("active-grant");
      field("stream-authorized");
      field("field-comparison");
      field("source-schema");
      lookup("record");
      return send(200, { object: "list", data: [] });
    }
    if (asksRelation || asksFilter) {
      if (fault === "lookup-first") lookup("stream");
      return refused("invalid_request");
    }
    if (detail && !url.searchParams.has("instance_id")) {
      if (fault === "lookup-first") lookup("record");
      return refused("invalid_request");
    }
    lookup("stream");
    lookup("record");
    void bearer;
    return send(200, { object: "record", data: {} });
  });
  const address = await listenLoopback(server);
  return { origin: `http://127.0.0.1:${address.port}`, close: () => closeLoopback(server) };
}

async function observe(fault: Fault) {
  const served = await product(fault);
  try {
    const context = {
      queryBase: `${served.origin}/v1`,
      fixture: { blobs: [], cast: CAST, storedInstances: [DEFAULT_NAMES.instances.first, DEFAULT_NAMES.instances.second], streams: [], sourceId: "s" } as unknown as ResourcesFamily["fixture"],
      ownerToken: "owner",
      ownerReadScope: {},
      grant: async () => ({ grantId: "g", token: "client" }) as unknown as ResourceGrant,
      serverTrace: {
        build: "build-1",
        read: async (requestId: string) => {
          const reply = await fetch(`${served.origin}/operator/lookup-trace/${encodeURIComponent(requestId)}`);
          return reply.status === 200 ? await reply.json() : undefined;
        },
      },
    } satisfies ObserverContext;
    const out = await observerReceipts(context);
    return out.receipts;
  } finally {
    await served.close();
  }
}

describe("the order of a product's own lookups, from its trace", () => {
  it("passes a product that refuses before it looks anything up, with a control that does look up", async () => {
    const receipts = await observe("clean");
    assert.ok(receipts.firstLookupOrder, "a capture is built from the trace");
    const byRecord = reviewFirstLookupOrder(receipts.firstLookupOrder, undefined);
    for (const record of ["8.12-11"]) assert.equal(byRecord[record]?.outcome, "pass", record);
    assert.equal(reviewFieldLookupOrder(receipts.fieldLookupOrder).outcome, "pass");
  });

  it("fails a product whose trace shows a lookup before the refusal", async () => {
    const receipts = await observe("lookup-first");
    const byRecord = reviewFirstLookupOrder(receipts.firstLookupOrder, undefined);
    assert.equal(byRecord["8.12-11"]?.outcome, "fail");
  });

  it("builds nothing when the product serves no trace, and the rule keeps its old not-run reason", async () => {
    const receipts = await observe("no-trace");
    assert.equal(receipts.firstLookupOrder, undefined);
    assert.equal(receipts.fieldLookupOrder, undefined);
    const verdict = reviewFirstLookupOrder(receipts.firstLookupOrder, undefined)["8.12-11"];
    assert.ok(verdict?.outcome === "not-run" && verdict.reason.code === "control:reviewReceipts.firstLookupOrder");
  });
});
