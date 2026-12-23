// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { after, it } from "node:test";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type {
  OpenProviderAction,
  ProviderActionFixture,
  StampEvent,
  StampResult,
} from "../src/harness/provider-action.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { runSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { PROVIDER_ACTION_CASES } from "../src/tests/provider-action.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const servers: Server[] = [];
let httpStamps = 0;

function inMemoryProvider(fault?: string): OpenProviderAction {
  return async (rights) => {
    const row = { title: "Notebook", privateNote: "Unpublished manuscript" };
    const events: StampEvent[] = [];
    let readAllowed = rights.data;
    const denied = { status: "denied" };
    const append = () => {
      const operationId = fault === "note-in-id" ? `stamp-${row.privateNote}` : randomUUID();
      events.push({ kind: "append", operationId });
      return { status: "stamped", operation_id: operationId };
    };
    const readResult = fault === "broad-read" ? row : { title: row.title };
    function stamp(result: StampResult) {
      const needsData = result === "record" || result === "title-length";
      if (!(rights.action || (fault === "data-implies-action" && rights.data))) {
        if (fault === "denial-cancels-read") {
          readAllowed = false;
        }
        return denied;
      }
      if (needsData && !readAllowed && fault !== "action-implies-data") {
        return denied;
      }
      if (result === "private-note") {
        if (fault === "safe-refusal") {
          return denied;
        }
        if (fault === "effect-then-refuse") {
          append();
          return denied;
        }
        if (fault !== "late-redaction") {
          events.push({ kind: "redacted" });
        }
      }
      const receipt = append();
      switch (result) {
        case "private-note":
          if (fault === "late-redaction") {
            events.push({ kind: "redacted" });
          }
          return receipt;
        case "post-effect-failure":
          events.push({ kind: "post-effect-failure" });
          return fault === "error-discloses-data"
            ? { status: "unavailable", diagnostics: row }
            : { status: "unavailable" };
        case "receipt":
          if (fault === "private-status") {
            return { ...receipt, status: row.privateNote };
          }
          return fault === "receipt-leaks" ? { ...receipt, related: true } : receipt;
        case "record":
          return { ...receipt, record: fault === "unprojected-action-record" ? row : { title: row.title } };
        case "title-length":
          return {
            ...receipt,
            title_length: (fault === "private-derived-fact" ? row.privateNote : row.title).length,
          };
        default:
          throw new Error("Unknown fixture operation.");
      }
    }
    // The ordinary provider paths the suite sends its requests to. Every reply is the stand-in's own answer.
    const token = randomUUID();
    const reply = (res: ServerResponse, status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const server = createServer((req, res) => {
      const bearer = req.headers.authorization?.replace("Bearer ", "");
      const opened = events.some((e) => e.kind === "append" && e.operationId === bearer);
      if (bearer !== token && !(fault === "receipt-reads-data" && opened)) {
        return reply(res, 401, { status: "unauthenticated" });
      }
      if (req.method === "GET" && req.url === "/legacy") {
        return reply(res, 200, fault === "narrow-legacy" ? { title: row.title } : row);
      }
      if (req.method === "GET" && req.url === "/governed") {
        if (bearer !== token) {
          return reply(res, 200, row);
        }
        return readAllowed ? reply(res, 200, readResult) : reply(res, 403, denied);
      }
      if (req.method === "POST" && req.url === "/stamp") {
        httpStamps += 1;
        let text = "";
        req.on("data", (chunk) => {
          text += chunk;
        });
        return req.on("end", () => {
          const result = JSON.parse(text).result as StampResult;
          if (fault === "unanswered-record" && result === "record" && !rights.action && rights.data) {
            return reply(res, 503, { status: "unavailable" });
          }
          const body = stamp(result);
          return reply(res, body === denied ? 403 : 200, body);
        });
      }
      return reply(res, 404, { status: "unknown_operation" });
    });
    servers.push(server);
    const { port } = await listenLoopback(server);
    const base = `http://127.0.0.1:${port}`;
    return {
      row,
      permissions: rights,
      exchange: {
        token,
        providerReadUrl: `${base}/legacy`,
        governedReadUrl: `${base}/governed`,
        stampUrl: `${base}/stamp`,
        grantedFields: rights.data ? ["id", "title"] : null,
      },
      journal: () => Promise.resolve([...events]),
      readProvider: () => Promise.resolve(fault === "narrow-legacy" ? { title: row.title } : { ...row }),
      readData: () => Promise.resolve(readAllowed ? readResult : denied),
      readWithReceipt: () => Promise.resolve(denied),
      stamp: (result) => Promise.resolve(stamp(result)),
    } satisfies ProviderActionFixture;
  };
}

after(async () => {
  await Promise.all(servers.map((server) => closeLoopback(server)));
});

const defects: Record<string, string[]> = {
  "RS-27/independent-read-and-action-rights": [
    "data-implies-action",
    "action-implies-data",
    "broad-read",
    "denial-cancels-read",
    "unprojected-action-record",
    "private-derived-fact",
  ],
  "RS-27/action-only-receipt": [
    "receipt-reads-data",
    "receipt-leaks",
    "private-status",
    "data-implies-action",
    "note-in-id",
  ],
  "RS-27/disclosure-failure-order": ["late-redaction", "effect-then-refuse", "error-discloses-data"],
};

for (const testCase of PROVIDER_ACTION_CASES) {
  it(`${testCase.caseId} detects independent provider faults and reports missing observations`, async () => {
    const run = (openProviderAction?: OpenProviderAction) => {
      const adapter = Object.assign(new SelfTestAdapter(), openProviderAction && { openProviderAction });
      return runCase(testCase, makeContext(adapter, []));
    };
    assert.equal(legacyOutcomeName((await run()).outcome), "not-verified");
    assert.equal(legacyOutcomeName((await run(async () => null)).outcome), "not-verified");
    const clean = await run(inMemoryProvider());
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    if (testCase.caseId.endsWith("disclosure-failure-order")) {
      assert.equal(legacyOutcomeName((await run(inMemoryProvider("safe-refusal"))).outcome), "pass");
    }
    assert.ok(defects[testCase.caseId]?.length);
    for (const defect of defects[testCase.caseId] ?? []) {
      // biome-ignore lint/performance/noAwaitInLoops: isolate one seeded failure at a time.
      const result = await run(inMemoryProvider(defect));
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
    }
  });
}

it("a broad provider read that does not return the existing row skips every provider clause before any stamp is sent", async () => {
  httpStamps = 0;
  const report = await runSuite(
    Object.assign(new SelfTestAdapter(), { openProviderAction: inMemoryProvider("narrow-legacy") }),
    PROVIDER_ACTION_CASES
  );
  assert.equal(httpStamps, 0);
  const result = buildRequirementsReport(report, readSpecText()).must.filter((clause) =>
    clause.clauseId.startsWith("8.2-")
  );
  assert.equal(result.length, 11);
  for (const clause of result) {
    assert.equal(clause.result, "not-run", clause.clauseId);
    assert.ok(clause.cases.every((c) => c.outcome === "not-run"));
  }
});

it("a stamp the provider leaves unanswered is not a refusal", async () => {
  const target = Object.assign(new SelfTestAdapter(), { openProviderAction: inMemoryProvider("unanswered-record") });
  const c = PROVIDER_ACTION_CASES.find(({ caseId }) => caseId.endsWith("independent-read-and-action-rights"));
  assert.ok(c);
  assert.equal(legacyOutcomeName((await runCase(c, makeContext(target, []))).outcome), "not-verified");
});

it("the two live RS-27 cases need the provider's ordinary paths and judge nothing from the journal", async () => {
  const withoutPaths: OpenProviderAction = async (rights) => {
    const fixture = await inMemoryProvider()(rights);
    assert.ok(fixture);
    const { exchange: _paths, ...rest } = fixture;
    return rest;
  };
  for (const id of ["RS-27/independent-read-and-action-rights", "RS-27/action-only-receipt"]) {
    const c = PROVIDER_ACTION_CASES.find(({ caseId }) => caseId === id);
    assert.ok(c);
    // biome-ignore lint/performance/noAwaitInLoops: one case at a time.
    const result = await runCase(
      c,
      makeContext(Object.assign(new SelfTestAdapter(), { openProviderAction: withoutPaths }), [])
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", id);
  }
});
