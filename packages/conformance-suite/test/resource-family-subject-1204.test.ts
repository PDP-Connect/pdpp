// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The internal subject identifier is searched in every response of a record read, at any depth.

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import type { Answer, Exchange } from "./fixtures/edit-proxy.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";

const RECORD_READ = /\/records\/[^/]+$/u;
const DISCLOSED = /exposed the private identifier/u;
const UNANSWERED = /decided nothing about/u;

// ---- subject_id

const SUBJECT_CASE = RESOURCE_CASES.find(({ caseId }) =>
  caseId.endsWith("/internal-subject-id-absent-from-record-reads-and-refusals")
);

test("a subject_id nested below the record or the error is a disclosure", async () => {
  assert.ok(SUBJECT_CASE);
  for (const nest of [
    (body: Record<string, unknown>) => ({
      ...body,
      data: { ...(body.data as object), meta: { subject_id: "subject-of-the-owner" } },
    }),
    (body: Record<string, unknown>) => ({ ...body, links: [{ subject_id: "subject-of-the-owner" }] }),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: one front at a time
    await behind(
      {
        edit: (exchange, answer) =>
          RECORD_READ.test(exchange.url.pathname) && answer.status === 200
            ? json(answer, nest(parsed(answer)))
            : answer,
      },
      async (family) => {
        const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
        assert.equal(result.outcome, "fail", JSON.stringify(result));
      }
    );
  }
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 404
          ? json(answer, {
              error: { ...(parsed(answer).error as object), details: { subject_id: "subject-of-the-owner" } },
            })
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("a subject_id in the first 400 refusal of a bare read is judged, not only the retried read", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      answer: (exchange) =>
        RECORD_READ.test(exchange.url.pathname) && !exchange.url.searchParams.has("instance_id")
          ? {
              status: 400,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                error: {
                  type: "invalid_request_error",
                  code: "invalid_request",
                  message: "x",
                  subject_id: "subject-of-the-owner",
                },
              }),
            }
          : undefined,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("a nested alias that copies the internal subject fails the privacy record", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 200
          ? json(answer, { ...parsed(answer), meta: { alias: "subject-of-the-owner" } })
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("a distinct subject_id value does not establish an internal identifier disclosure", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 200
          ? json(answer, { ...parsed(answer), meta: { subject_id: "a-distinct-public-id" } })
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("a privacy refusal does not decide whether a single record uses the correct error status", async () => {
  assert.ok(SUBJECT_CASE);
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 404 ? { ...answer, status: 403 } : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("the internal subject identifier in a different letter case is still a disclosure", async () => {
  assert.ok(SUBJECT_CASE);
  const edits: Array<(body: Record<string, unknown>) => unknown> = [
    (body) => ({ ...body, meta: { alias: "SUBJECT-of-the-OWNER" } }),
    (body) => ({ ...body, meta: { "Subject-Of-The-Owner": 1 } }),
  ];
  for (const edit of edits) {
    // biome-ignore lint/performance/noAwaitInLoops: one front at a time
    await behind(
      {
        edit: (exchange, answer) =>
          RECORD_READ.test(exchange.url.pathname) && answer.status === 200
            ? json(answer, edit(parsed(answer)))
            : answer,
      },
      async (family) => {
        const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
        assert.equal(result.outcome, "fail", JSON.stringify(result));
      }
    );
  }
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 200
          ? { ...answer, headers: { ...answer.headers, "x-trace": "Subject-Of-The-Owner" } }
          : answer,
    },
    async (family) => {
      const result = await runFamilyCase(SUBJECT_CASE, { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

// ---- positive control: the resource server's own captured introspection of the bearer received the identifier

const NO_WITNESS = "fixture:product-shows-rs-holds-subject-identifier";
const PRIVACY_IDS = [
  "internal-subject-id-absent-from-record-reads-and-refusals",
  "subject-id-never-reaches-a-client",
] as const;
const PRIVACY_CASES = PRIVACY_IDS.map((id) => {
  const matching = RESOURCE_CASES.filter(({ caseId }) => caseId.endsWith(`/${id}`));
  assert.equal(matching.length, 1, id);
  return matching[0] as (typeof RESOURCE_CASES)[number];
});

type Call = ReturnType<NonNullable<ResourcesFamily["introspection"]>["calls"]>[number];
/** A change to every captured call: drop its decoded answer, or override call members and answer members. */
type Rewrite =
  | "drop-answer"
  | {
      readonly call?: Partial<Pick<Call, "active" | "authenticated" | "kind">>;
      readonly context?: Partial<NonNullable<Call["context"]>>;
    };

/** The same family with every captured introspection call rewritten, so only the rewritten calls can witness. */
function witnessing(family: ResourcesFamily, rewrite: Rewrite): ResourcesFamily {
  const { introspection } = family;
  assert.ok(introspection);
  return {
    ...family,
    introspection: {
      ...introspection,
      calls: () =>
        introspection.calls().map((call): Call => {
          const { context, ...shape } = call;
          if (rewrite === "drop-answer" || context === undefined) {
            return shape;
          }
          return { ...shape, ...rewrite.call, context: { ...context, ...rewrite.context } };
        }),
    },
  };
}

const FAULTY_WITNESSES: readonly Rewrite[] = [
  "drop-answer",
  { context: { subject: "someone-else" } },
  { context: { grantId: "another-grant" } },
  { call: { authenticated: false } },
  { call: { kind: "owner" } },
  { call: { active: false } },
];

test("the privacy cases pass only on the resource server's own captured introspection of this bearer", async () => {
  await behind({}, async (family) => {
    const captured = () => family.introspection?.calls().length ?? 0;
    for (const found of PRIVACY_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
      const clean = await runFamilyCase(found, { families: { resources: witnessing(family, {}) } });
      assert.equal(clean.outcome, "pass", `${found.caseId}: ${JSON.stringify(clean)}`);
      for (const rewrite of FAULTY_WITNESSES) {
        const before = captured();
        // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
        const result = await runFamilyCase(found, { families: { resources: witnessing(family, rewrite) } });
        const label = `${found.caseId} ${JSON.stringify(rewrite)}`;
        // The run made its own introspection calls, so only the rewrite can have withheld the witness.
        assert.ok(captured() > before, `${label}: no new introspection call was captured`);
        assert.equal(result.outcome, "not-run", `${label}: ${JSON.stringify(result)}`);
        assert.equal(result.reason.code, NO_WITNESS, label);
      }
    }
  });
});

test("a target that does not capture introspection calls reaches the named positive-control need", async () => {
  await behind({}, async (family) => {
    assert.ok(family.introspection);
    const uncaptured: ResourcesFamily = {
      ...family,
      introspection: {
        ...family.introspection,
        calls: () => {
          throw stop.control("resources.introspection.calls", "The target does not capture introspection calls.");
        },
      },
    };
    for (const found of PRIVACY_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
      const result = await runFamilyCase(found, { families: { resources: uncaptured } });
      assert.equal(result.outcome, "not-run", `${found.caseId}: ${JSON.stringify(result)}`);
      assert.equal(result.reason.code, NO_WITNESS, found.caseId);
    }
  });
});

/** Rewrites only the client bearer's record reads; the owner's setup reads pass through unchanged. */
const clientReads = (change: (answer: Answer) => Answer) => (peer: ResourcesFamily) => ({
  edit: (exchange: Exchange, answer: Answer) =>
    RECORD_READ.test(exchange.url.pathname) &&
    exchange.headers.authorization !== undefined &&
    exchange.headers.authorization !== `Bearer ${peer.ownerToken}`
      ? change(answer)
      : answer,
});

test("a disclosure fails without the positive control, and the failure names the disclosure", async () => {
  await behind(
    clientReads((answer) =>
      answer.status === 200 ? json(answer, { ...parsed(answer), meta: { subject_id: "subject-of-the-owner" } }) : answer
    ),
    async (family) => {
      for (const found of PRIVACY_CASES) {
        // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
        const result = await runFamilyCase(found, { families: { resources: witnessing(family, "drop-answer") } });
        assert.equal(result.outcome, "fail", `${found.caseId}: ${JSON.stringify(result)}`);
        assert.match(JSON.stringify(result), DISCLOSED, found.caseId);
      }
    }
  );
});

test("an unanswered client read stays inconclusive rather than a missing positive control", async () => {
  await behind(
    clientReads((answer) => ({
      ...answer,
      status: 503,
      body: JSON.stringify({ error: { code: "temporarily_unavailable" } }),
    })),
    async (family) => {
      for (const found of PRIVACY_CASES) {
        // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
        const result = await runFamilyCase(found, { families: { resources: witnessing(family, "drop-answer") } });
        assert.equal(result.outcome, "inconclusive", `${found.caseId}: ${JSON.stringify(result)}`);
        assert.match(JSON.stringify(result), UNANSWERED, found.caseId);
      }
    }
  );
});
