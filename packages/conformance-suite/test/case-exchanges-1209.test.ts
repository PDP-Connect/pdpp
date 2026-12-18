// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a case passed or failed with no request to the product in its evidence, so a reader could not tell
// whether the product was asked at all. Every exchange a case's adapter makes is now kept on that case.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { familyResultWithExchanges } from "../src/harness/case-exchanges.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { fail, makeContext, pass, runCase, shareObservation } from "../src/harness/runner.ts";
import type { AssertionResult, Evidence } from "../src/report/result.ts";

const server = createServer((_request, response) => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ object: "list", secret: "do-not-keep-this-value", data: [] }));
});
let baseUrl = "";
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const adapter = () =>
  ({ targetId: "fake", targetVersion: "0", baseUrl, roles: ["resource-server"] }) as unknown as TargetAdapter;
const caseOf = (run: ConformanceCase["run"]): ConformanceCase => ({
  caseId: "RS-1/exchange-recording",
  requirementId: "RS-1",
  assertion: "test double",
  run,
});

describe("exchanges recorded per case", () => {
  it("a case whose adapter made one request carries that request as evidence", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/pdpp/v1/token`, {
          method: "POST",
          headers: { authorization: "Bearer secret-token" },
          body: "{}",
        });
        return pass();
      }),
      makeContext(adapter(), [])
    );
    assert.equal(result.outcome, "pass");
    const evidence = result.evidence as readonly Evidence[];
    assert.equal(evidence.length, 1);
    assert.equal(evidence[0]?.request.method, "POST");
    assert.equal(evidence[0]?.response.status, 200);
    const text = JSON.stringify(evidence);
    assert.ok(!(text.includes("secret-token") || text.includes("do-not-keep-this-value")), text);
  });

  it("a failing case keeps the exchange too", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/v1/streams`);
        return fail("refused");
      }),
      makeContext(adapter(), [])
    );
    assert.equal(result.outcome, "fail");
    assert.equal((result.evidence as readonly Evidence[]).length, 1);
  });

  it("a case that made no request gets no evidence", async () => {
    const result = await runCase(
      caseOf(() => Promise.resolve(pass())),
      makeContext(adapter(), [])
    );
    assert.equal(result.outcome, "pass");
    assert.equal("evidence" in result ? result.evidence : undefined, undefined);
  });

  it("an exchange of one case is not carried into the next", async () => {
    const context = makeContext(adapter(), []);
    await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/v1/streams`);
        return pass();
      }),
      context
    );
    const second = await runCase(
      caseOf(() => Promise.resolve(pass())),
      context
    );
    assert.equal("evidence" in second ? second.evidence : undefined, undefined);
  });

  it("cases that share one observation each cite its exchange", async () => {
    const shared = shareObservation(async ({ adapter: target }) => {
      await fetch(`${target.baseUrl}/v1/streams`);
      return 1;
    });
    const context = { ...makeContext(adapter(), []), observationScope: {} };
    const read = caseOf(async (ctx) => {
      await shared(ctx);
      return pass();
    });
    const first = await runCase(read, context);
    const second = await runCase(read, context);
    assert.equal((first.evidence as readonly Evidence[]).length, 1);
    assert.equal((second.evidence as readonly Evidence[]).length, 1);
  });
});

describe("rows the harness appended are marked", () => {
  const rowsOf = (result: { evidence?: unknown }) => (result.evidence ?? []) as readonly Evidence[];

  it("a verdict citing its own exchange keeps it unmarked, and a duplicate is not appended", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        const own = await fetch(`${target.baseUrl}/v1/streams`);
        const evidence: Evidence = {
          request: { method: "GET", url: `${target.baseUrl}/v1/streams`, headers: {} },
          response: { status: own.status, headers: {}, body: "" },
        };
        return pass([evidence]);
      }),
      makeContext(adapter(), [])
    );
    const rows = rowsOf(result);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.appended, undefined);
  });

  it("setup exchanges the recorder appends are marked, the verdict's own row is not", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/pdpp/v1/token`, { method: "POST", body: "{}" });
        const evidence: Evidence = {
          request: { method: "GET", url: "<target>/.well-known/own", headers: {} },
          response: { status: 200, headers: {}, body: "" },
        };
        return pass([evidence]);
      }),
      makeContext(adapter(), [])
    );
    const rows = rowsOf(result);
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.appended, undefined);
    assert.equal(rows[1]?.appended, true);
    assert.equal(rows[1]?.request.method, "POST");
  });

  it("a case whose only exchange is setup has only marked rows", async () => {
    const result = await runCase(
      caseOf(async ({ adapter: target }) => {
        await fetch(`${target.baseUrl}/pdpp/v1/token`, { method: "POST", body: "{}" });
        return fail("the deciding request never ran");
      }),
      makeContext(adapter(), [])
    );
    const rows = rowsOf(result);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((row) => row.appended === true));
  });

  it("a family observation the harness adds is marked; the verdict's own is not", () => {
    const exchange: Evidence = {
      request: { method: "GET", url: "<target>/v1/streams", headers: {} },
      response: { status: 404, headers: {}, body: "" },
    };
    const result = familyResultWithExchanges(
      { caseId: "x@AS-1", outcome: "pass", evidence: [{ source: "s", observation: "Decoded." }] } as AssertionResult,
      [exchange]
    );
    assert.ok(result.outcome === "pass");
    assert.equal(result.evidence[0]?.appended, undefined);
    assert.equal(result.evidence[1]?.appended, true);
  });
});

describe("family results", () => {
  const exchange: Evidence = {
    request: { method: "GET", url: "<target>/v1/streams", headers: {} },
    response: { status: 404, headers: {}, body: "" },
  };
  const passing = {
    caseId: "x@AS-1",
    outcome: "pass",
    evidence: [{ source: "s", observation: "The refusal was decoded." }],
  } as AssertionResult;

  it("a pass that cites no HTTP answer gains one, and one that does is left alone", () => {
    const gained = familyResultWithExchanges(passing, [exchange]);
    assert.equal(gained.outcome === "pass" && gained.evidence.at(-1)?.observation, "HTTP 404; GET <target>/v1/streams");
    const cited = { ...passing, evidence: [{ source: "s", observation: "HTTP 302; callback" }] } as AssertionResult;
    const kept = familyResultWithExchanges(cited, [exchange]);
    assert.deepEqual(kept.outcome === "pass" && kept.evidence, cited.outcome === "pass" && cited.evidence);
  });

  it("a failure keeps the exchanges as its private exchanges; a stop and a case with none are unchanged", () => {
    const failing = {
      caseId: "x@AS-1",
      outcome: "fail",
      detail: "d",
      evidence: passing.outcome === "pass" ? passing.evidence : [],
    } as unknown as AssertionResult;
    const kept = familyResultWithExchanges(failing, [exchange]);
    assert.equal(kept.outcome === "fail" && kept.exchanges?.length, 1);
    assert.equal(familyResultWithExchanges(passing, []), passing);
    const stopped = {
      caseId: "x@AS-1",
      outcome: "error",
      reason: { code: "error:suite", text: "t" },
    } as unknown as AssertionResult;
    assert.equal(familyResultWithExchanges(stopped, [exchange]), stopped);
  });
});
