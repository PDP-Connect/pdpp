// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The internal subject identifier is searched in every response of a record read, at any depth.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";

const RECORD_READ = /\/records\/[^/]+$/u;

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
