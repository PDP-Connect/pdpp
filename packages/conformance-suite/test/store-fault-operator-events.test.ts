// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product started with a named storage fault, the suite's own request to it, and the operator events file read
// after a clean stop: the three parts that decide "the ordinary request fails closed" and "the failure was reported to
// the operator". The product's reply never decides the second; the file does.
//
// Protected risk: a product that serves data through the armed fault, or reports nothing to its operator, passing;
// or an events file read before the product stopped (so incomplete) or written by the kit.

import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { runStoreFault, type StoreFaultStart } from "../src/harness/families/store-fault.ts";

type Twin = "honest" | "serves-through-fault" | "reports-nothing" | "writes-no-file" | "not-armed" | "unclean-stop" | "wrong-trace" | "huge-file";

/** A product that can be started with a storage fault and an operator events file path. */
function product(twin: Twin): { start: StoreFaultStart; started: { fault?: string }[] } {
  const started: { fault?: string }[] = [];
  const start: StoreFaultStart = async (configuration) => {
    started.push({ ...(configuration.storeFault && { fault: configuration.storeFault }) });
    const armed = twin !== "not-armed" && configuration.storeFault === "record-store-read";
    if (twin !== "writes-no-file") writeFileSync(configuration.operatorEvents, "");
    const server = createServer((incoming, outgoing) => {
      const trace = String(incoming.headers.traceparent ?? "").split("-")[1] ?? "";
      if (!armed || twin === "serves-through-fault") {
        outgoing.writeHead(200, { "content-type": "application/json", "request-id": "r1" }).end(JSON.stringify({ object: "list", data: [{ id: "n1" }] }));
        return;
      }
      if (twin !== "reports-nothing" && twin !== "writes-no-file") {
        const line = JSON.stringify({ time: new Date().toISOString(), kind: "storage-fault", request_id: twin === "wrong-trace" ? "0".repeat(32) : trace });
        appendFileSync(configuration.operatorEvents, `${line}\n`);
        if (twin === "huge-file") appendFileSync(configuration.operatorEvents, `${" ".repeat(1_100_000)}\n`);
      }
      outgoing.writeHead(500, { "content-type": "application/json", "request-id": "r1" }).end(JSON.stringify({ error: { type: "api_error", code: "api_error", message: "internal error", request_id: "r1" } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return {
      queryBase: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      stop: async () => {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        return { clean: twin !== "unclean-stop" };
      },
    };
  };
  return { start, started };
}

const run = (start: StoreFaultStart | undefined) => runStoreFault({ start, path: "/streams/notes/records", token: "owner-token", secrets: [] });

describe("a storage fault the suite chose, the suite's request, and the operator's events file", () => {
  it("arms the named fault at start, sees the request fail closed, and finds the report in the events file", async () => {
    const { start, started } = product("honest");
    const result = await run(start);
    assert.deepEqual(started, [{ fault: "record-store-read" }]);
    assert.equal(result.failedClosed.ok, true);
    assert.equal(result.reported, "reported");
  });

  it("broken twin: a product that serves data through the armed fault did not fail closed", async () => {
    const result = await run(product("serves-through-fault").start);
    assert.equal(result.failedClosed.ok, false);
  });

  it("broken twin: a product that ignores the configuration serves the request, so nothing was armed", async () => {
    const result = await run(product("not-armed").start);
    assert.equal(result.failedClosed.ok, false);
  });

  it("broken twin: a product that fails closed and reports nothing is not reported", async () => {
    const result = await run(product("reports-nothing").start);
    assert.equal(result.failedClosed.ok, true);
    assert.equal(result.reported, "not-reported");
  });

  it("broken twin: an event for another request does not count as this request's report", async () => {
    const result = await run(product("wrong-trace").start);
    assert.equal(result.reported, "not-reported");
  });

  it("keeps the wire verdict and not-runs the report rows when the product writes no events file", async () => {
    const result = await run(product("writes-no-file").start);
    assert.equal(result.failedClosed.ok, true);
    assert.equal(result.reported, "no-events-file");
  });

  it("never reads the file of a product that did not stop cleanly", async () => {
    await assert.rejects(run(product("unclean-stop").start), (error: unknown) => error instanceof CaseStop && /stop cleanly/u.test(error.message));
  });

  it("refuses an events file longer than 1 MiB", async () => {
    await assert.rejects(run(product("huge-file").start), (error: unknown) => error instanceof CaseStop && /1 MiB/u.test(error.message));
  });

  it("keeps today's not-run reason when no build can start with a storeFault", async () => {
    await assert.rejects(run(undefined), (error: unknown) => error instanceof CaseStop && /configuration storeFault not built/u.test(JSON.stringify(error.outcome)));
  });
});
