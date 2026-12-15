// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a case about a projection whose meaning needs a withheld unit that passes a server that repairs the
// projection (4.3-8), that accepts any 403 as the Core refusal (4.3-7, RS-26b, 8.L2427a), or that turns a served read into a
// refusal verdict it did not give. Each broken reply below is one the case must refuse to pass; the two honest replies (the
// named refusal, and the amount alone) must not fail.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import {
  disclosesWithheldUnit,
  PROJECTION_MEANING_CASE,
  RECORD_DISCLOSURE_MEANING_CASES,
} from "../src/tests/record-disclosure-meaning.ts";

const INSTANCE = "instance-1";
const STREAM = "priced";
const UNIT = "synthetic-unit";
const FIXTURE = {
  stream: STREAM,
  recordId: "row",
  whole: { accessToken: "client-whole", instanceId: INSTANCE },
  restricted: { accessToken: "client-restricted", instanceId: INSTANCE },
};

type Reply = (status: number, body: unknown) => void;

const list = (data: Record<string, unknown>) => ({
  object: "list",
  has_more: false,
  data: [{ object: "record", id: "row", instance_id: INSTANCE, data }],
});
const refusal = (error: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ error, ...extra });
const NAMED = { type: "permission_error", code: "disclosure_unavailable", message: "The projection cannot be served." };

/** Run the case against a loopback RS: the whole grant sees amount and unit, the restricted grant gets `restricted(reply)`. */
interface Options {
  /** What the whole grant is answered once the declaration revision has been applied. Omitted: no `declare` control is offered. */
  readonly afterRevision?: (reply: Reply) => unknown;
  /** The control accepts the revision but not the restoring one. */
  readonly restoreFails?: boolean;
}
let declareCalls: { declared: unknown; field: unknown; stream: unknown }[] = [];

async function run(
  restricted: (reply: Reply) => unknown,
  fixture: typeof FIXTURE | null = FIXTURE,
  options: Options = {}
) {
  declareCalls = [];
  let revised = false;
  const inner = new SelfTestAdapter();
  const { streams } = await inner.setup();
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://fixture.invalid");
    if (incoming.headers["pdpp-version"] === "0.1") {
      response.setHeader("PDPP-Version", "0.1");
    }
    const reply: Reply = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    let body: unknown;
    if (incoming.headers.authorization === "Bearer client-whole") {
      body = revised && options.afterRevision ? options.afterRevision(reply) : list({ id: "row", amount: 12, unit: UNIT });
    } else if (url.searchParams.get("fields") === "id") {
      body = list({ id: "row" });
    } else {
      body = restricted(reply);
    }
    if (!response.headersSent) {
      reply(200, body);
    }
  });
  try {
    await listenLoopback(server);
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter = Object.create(inner, {
      baseUrl: { value: `http://127.0.0.1:${address.port}` },
      projectionMeaningFixture: { value: fixture && (() => Promise.resolve(fixture)), configurable: true },
      controls: {
        value: options.afterRevision
          ? {
              declare: {
                kind: "binding",
                run: async (request: { source: string; revision?: string; declaration?: Record<string, unknown> }) => {
                  const { declared, field, stream } = request.declaration ?? {};
                  declareCalls.push({ declared, field, stream });
                  if (declared === false) {
                    revised = true;
                  } else if (options.restoreFails) {
                    throw new Error("cannot restore");
                  } else {
                    revised = false;
                  }
                  return { source: request.source, ...(request.revision === undefined ? {} : { revision: request.revision }) };
                },
              },
            }
          : undefined,
        configurable: true,
      },
    }) as TargetAdapter;
    const [testCase] = RECORD_DISCLOSURE_MEANING_CASES;
    assert.equal(testCase?.caseId, PROJECTION_MEANING_CASE);
    return await runCase(testCase, makeContext(adapter, streams));
  } finally {
    await closeLoopback(server);
    await inner.teardown();
  }
}

const outcomes = (result: Awaited<ReturnType<typeof run>>) =>
  Object.fromEntries(
    ["4.3-7", "4.3-8", "8.L2427a", "RS-26b"].map((id) => [id, result.byRecord?.[id]?.outcome ?? "absent"])
  );

describe("projection whose meaning needs a withheld unit (Core 288, 2427, 2605)", () => {
  it("passes every record for the named refusal", async () => {
    const result = await run((reply) => reply(403, refusal(NAMED)));
    assert.deepEqual(outcomes(result), { "4.3-7": "pass", "4.3-8": "pass", "8.L2427a": "pass", "RS-26b": "pass" });
    assert.equal(result.outcome, "pass");
  });

  it("passes 4.3-8 and leaves the refusal records Not run, naming the declare control, when the deployment offers none", async () => {
    const result = await run(() => list({ id: "row", amount: 12 }));
    assert.deepEqual(outcomes(result), {
      "4.3-7": "not-run",
      "4.3-8": "pass",
      "8.L2427a": "not-run",
      "RS-26b": "not-run",
    });
    assert.match(result.byRecord?.["4.3-7"]?.reason?.code ?? "", /^control:declare/u);
    assert.deepEqual(declareCalls, []);
  });

  describe("with a declare control that withdraws the declaration of one granted member", () => {
    const alone = () => list({ id: "row", amount: 12 });

    it("judges the refusal the revised state gives, and puts the declaration back", async () => {
      const result = await run(alone, FIXTURE, { afterRevision: (reply) => reply(403, refusal(NAMED)) });
      assert.deepEqual(outcomes(result), { "4.3-7": "pass", "4.3-8": "pass", "8.L2427a": "pass", "RS-26b": "pass" });
      assert.deepEqual(declareCalls, [
        { declared: false, field: "unit", stream: STREAM },
        { declared: true, field: "unit", stream: STREAM },
      ]);
    });

    it("fails the three records for a refusal that is not the Core refusal", async () => {
      const result = await run(alone, FIXTURE, {
        afterRevision: (reply) => reply(403, refusal(NAMED, { data: [{ amount: 12 }] })),
      });
      const seen = outcomes(result);
      assert.equal(seen["4.3-7"], "fail");
      assert.equal(seen["RS-26b"], "fail");
      assert.equal(seen["8.L2427a"], "fail");
    });

    it("fails only the error table row for the wrong error type", async () => {
      const result = await run(alone, FIXTURE, {
        afterRevision: (reply) => reply(403, refusal({ ...NAMED, type: "invalid_request_error" })),
      });
      assert.deepEqual(outcomes(result), { "4.3-7": "pass", "4.3-8": "pass", "8.L2427a": "fail", "RS-26b": "pass" });
    });

    it("fails 4.3-8 for a refusal that repeats the unit", async () => {
      const result = await run(alone, FIXTURE, {
        afterRevision: (reply) => reply(403, refusal({ ...NAMED, message: `needs ${UNIT}` })),
      });
      assert.equal(result.byRecord?.["4.3-8"]?.outcome, "fail");
      assert.equal(result.byRecord?.["4.3-7"]?.outcome, "pass");
    });

    it("shows the condition did not arise when the server still serves the undeclared member", async () => {
      const result = await run(alone, FIXTURE, {
        afterRevision: () => list({ id: "row", amount: 12, unit: UNIT }),
      });
      assert.deepEqual(outcomes(result), {
        "4.3-7": "not-applicable",
        "4.3-8": "pass",
        "8.L2427a": "not-applicable",
        "RS-26b": "not-applicable",
      });
      const applicability = result.byRecord?.["4.3-7"]?.applicability;
      assert.equal(applicability?.condition?.coreLine, 288);
      assert.match(applicability?.evidence?.[0]?.observation ?? "", /served the whole projection/u);
      assert.equal(result.byRecord?.["RS-26b"]?.applicability?.condition?.coreLine, 2605);
      assert.equal(result.byRecord?.["8.L2427a"]?.applicability?.condition?.coreLine, 2427);
    });

    it("decides nothing from a server error after the revision", async () => {
      const result = await run(alone, FIXTURE, {
        afterRevision: (reply) => reply(500, refusal({ type: "api_error", code: "internal_error" })),
      });
      assert.equal(result.byRecord?.["4.3-7"]?.outcome, "inconclusive");
      assert.equal(result.byRecord?.["4.3-8"]?.outcome, "pass");
    });

    it("reports nothing on a revision it could not put back", async () => {
      const result = await run(alone, FIXTURE, {
        afterRevision: (reply) => reply(403, refusal(NAMED)),
        restoreFails: true,
      });
      assert.equal(result.outcome, "inconclusive");
    });

    it("does not revise anything when the unrevised read is already refused", async () => {
      await run((reply) => reply(403, refusal(NAMED)), FIXTURE, { afterRevision: (reply) => reply(403, refusal(NAMED)) });
      assert.deepEqual(declareCalls, []);
    });
  });

  it("fails 4.3-8 for a read that repairs the projection with the withheld unit member", async () => {
    const result = await run(() => list({ id: "row", amount: 12, unit: UNIT }));
    assert.equal(result.byRecord?.["4.3-8"]?.outcome, "fail");
    assert.equal(result.outcome, "fail");
  });

  it("fails 4.3-8 for a read that carries the withheld unit's value under another member", async () => {
    const result = await run(() => list({ id: "row", amount: 12, label: `12 ${UNIT}` }));
    assert.equal(result.byRecord?.["4.3-8"]?.outcome, "fail");
  });

  it("fails 4.3-8 for a refusal whose body repeats the withheld unit", async () => {
    const result = await run((reply) => reply(403, refusal({ ...NAMED, message: `cannot show amount without ${UNIT}` })));
    assert.equal(result.byRecord?.["4.3-8"]?.outcome, "fail");
    assert.equal(result.byRecord?.["4.3-7"]?.outcome, "pass");
  });

  it("fails the refusal records for a refusal that carries data", async () => {
    const result = await run((reply) => reply(403, refusal(NAMED, { data: [{ amount: 12 }] })));
    const seen = outcomes(result);
    assert.equal(seen["4.3-7"], "fail");
    assert.equal(seen["RS-26b"], "fail");
    assert.equal(seen["8.L2427a"], "fail");
    assert.equal(seen["4.3-8"], "pass");
    assert.equal(result.outcome, "fail");
  });

  it("fails only the error table row for a refusal with the right code and the wrong type", async () => {
    const result = await run((reply) => reply(403, refusal({ ...NAMED, type: "invalid_request_error" })));
    assert.deepEqual(outcomes(result), { "4.3-7": "pass", "4.3-8": "pass", "8.L2427a": "fail", "RS-26b": "pass" });
  });

  it("does not accept another 403 code as the Core refusal", async () => {
    const result = await run((reply) => reply(403, refusal({ type: "permission_error", code: "forbidden" })));
    const seen = outcomes(result);
    assert.equal(seen["4.3-7"], "inconclusive");
    assert.equal(seen["RS-26b"], "inconclusive");
    assert.equal(seen["4.3-8"], "inconclusive");
  });

  it("decides nothing from a server error", async () => {
    const result = await run((reply) => reply(500, refusal({ type: "api_error", code: "internal_error" })));
    assert.deepEqual(outcomes(result), {
      "4.3-7": "inconclusive",
      "4.3-8": "inconclusive",
      "8.L2427a": "inconclusive",
      "RS-26b": "inconclusive",
    });
  });

  it("is Not run, not failed, when the target stages no amount-and-unit fixture", async () => {
    const result = await run(() => list({ id: "row", amount: 12 }), null);
    assert.equal(result.outcome, "not-run");
  });

  it("is Not run when the whole-grant control does not show the unit", async () => {
    const inner = FIXTURE;
    const result = await run(() => list({ id: "row", amount: 12 }), { ...inner, whole: { ...inner.whole, accessToken: "other" } });
    assert.equal(result.outcome, "not-run");
  });

  it("reads the withheld unit from any member or value", () => {
    assert.equal(disclosesWithheldUnit(list({ amount: 1 }), UNIT), false);
    assert.equal(disclosesWithheldUnit(list({ amount: 1, unit: null }), UNIT), true);
    assert.equal(disclosesWithheldUnit({ error: { message: UNIT } }, UNIT), true);
    assert.equal(disclosesWithheldUnit({ error: { message: "x" } }, UNIT), false);
    // A one-character unit is a leak only as a whole value.
    assert.equal(disclosesWithheldUnit(list({ id: "row", amount: 12 }), "a"), false);
    assert.equal(disclosesWithheldUnit(list({ id: "row", u: "a" }), "a"), true);
  });
});
