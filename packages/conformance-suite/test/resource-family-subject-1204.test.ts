// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The internal subject identifier is searched in every response of a record read, at any depth.

import assert from "node:assert/strict";
import { test } from "node:test";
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

// ---- positive control: a product answer binds the internal subject id to this grant

const NOT_OBSERVABLE = "fixture:subject-id-not-observable";
const PRIVACY_IDS = [
  "internal-subject-id-absent-from-record-reads-and-refusals",
  "subject-id-never-reaches-a-client",
] as const;
const PRIVACY_CASES = PRIVACY_IDS.map((id) => {
  const matching = RESOURCE_CASES.filter(({ caseId }) => caseId.endsWith(`/${id}`));
  assert.equal(matching.length, 1, id);
  return matching[0] as (typeof RESOURCE_CASES)[number];
});

type Binding = Awaited<ReturnType<NonNullable<ResourcesFamily["subjectIdForGrant"]>>>;

/** The same family whose product answers the subject lookup as `answer` says. */
function binding(family: ResourcesFamily, answer: (grantId: string) => Binding): ResourcesFamily {
  return { ...family, subjectIdForGrant: async (grant) => answer(grant.grantId) };
}

const bound = (grantId: string, id = "subject-of-the-owner") =>
  ({ grantId, id, source: "introspection", evidence: "test answer" }) as const;

test("the privacy cases pass only when a product answer binds the subject id to this grant", async () => {
  await behind({}, async (family) => {
    for (const found of PRIVACY_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
      const clean = await runFamilyCase(found, { families: { resources: family } });
      assert.equal(clean.outcome, "pass", `${found.caseId}: ${JSON.stringify(clean)}`);
      const unbound: readonly [string, (grantId: string) => Binding][] = [
        ["no source yields the id", () => undefined],
        ["the answer names another grant", () => bound("another-grant")],
        ["the answer carries an empty id", (grantId) => bound(grantId, "")],
      ];
      for (const [label, answer] of unbound) {
        // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
        const result = await runFamilyCase(found, { families: { resources: binding(family, answer) } });
        assert.equal(result.outcome, "not-run", `${found.caseId} ${label}: ${JSON.stringify(result)}`);
        assert.equal(result.reason.code, NOT_OBSERVABLE, `${found.caseId} ${label}`);
      }
    }
  });
});

test("a target with no subject lookup reaches the named positive-control need", async () => {
  await behind({}, async (family) => {
    const { subjectIdForGrant: _absent, ...without } = family;
    for (const found of PRIVACY_CASES) {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
      const result = await runFamilyCase(found, { families: { resources: without } });
      assert.equal(result.outcome, "not-run", `${found.caseId}: ${JSON.stringify(result)}`);
      assert.equal(result.reason.code, NOT_OBSERVABLE, found.caseId);
    }
  });
});

test("the id the product bound, not a configured one, is what the client reads are searched for", async () => {
  // The fixture still names the stand-in's id; the product answer names another, which the reads do not contain.
  await behind(
    {
      edit: (exchange, answer) =>
        RECORD_READ.test(exchange.url.pathname) && answer.status === 200
          ? json(answer, { ...parsed(answer), meta: { alias: "bound-by-the-product" } })
          : answer,
    },
    async (family) => {
      for (const found of PRIVACY_CASES) {
        // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
        const result = await runFamilyCase(found, {
          families: { resources: binding(family, (grantId) => bound(grantId, "bound-by-the-product")) },
        });
        assert.equal(result.outcome, "fail", `${found.caseId}: ${JSON.stringify(result)}`);
        assert.match(JSON.stringify(result), DISCLOSED, found.caseId);
      }
    }
  );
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

test("a disclosure fails and the failure names the disclosure", async () => {
  await behind(
    clientReads((answer) =>
      answer.status === 200 ? json(answer, { ...parsed(answer), meta: { subject_id: "subject-of-the-owner" } }) : answer
    ),
    async (family) => {
      for (const found of PRIVACY_CASES) {
        // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
        const result = await runFamilyCase(found, { families: { resources: family } });
        assert.equal(result.outcome, "fail", `${found.caseId}: ${JSON.stringify(result)}`);
        assert.match(JSON.stringify(result), DISCLOSED, found.caseId);
      }
    }
  );
});

test("an unanswered client read stays inconclusive", async () => {
  await behind(
    clientReads((answer) => ({
      ...answer,
      status: 503,
      body: JSON.stringify({ error: { code: "temporarily_unavailable" } }),
    })),
    async (family) => {
      for (const found of PRIVACY_CASES) {
        // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one front
        const result = await runFamilyCase(found, { families: { resources: family } });
        assert.equal(result.outcome, "inconclusive", `${found.caseId}: ${JSON.stringify(result)}`);
        assert.match(JSON.stringify(result), UNANSWERED, found.caseId);
      }
    }
  );
});
