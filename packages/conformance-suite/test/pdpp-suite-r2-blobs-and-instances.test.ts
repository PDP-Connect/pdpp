// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Blob and instance duties on served records: each record this group closes is judged by a resource case that
// observes it, passes on the clean stand-in, and fails when the one exchange that decides it is faulted.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import type { Answer, Edit } from "./fixtures/edit-proxy.ts";
import { startEditProxy } from "./fixtures/edit-proxy.ts";
import { behind, json, parsed, rowsOf } from "./fixtures/resource-front.ts";

const INSTANCE_CASE = "RS-23a/instance-handles-on-records-and-reads";
const BLOB_CASE = "RS-18a/blob-served-only-through-a-readable-reference";
const BLOB_TEXT = "PDPP resource blob\n";

const RECORD_PATH = /\/streams\/[^/]+\/records\/[^/]+$/u;
const LIST_PATH = /\/streams\/[^/]+\/records$/u;
const BLOB_PATH = /\/blobs\//u;

/** The records this group closes, and the case that judges each. */
const CLOSED_BY_INSTANCE = ["RS-23a", "RS-23d", "8.L2336a", "8.L2336d", "8.13-6"] as const;
const CLOSED_BY_BLOB = ["8.L2358a", "8.L2360a", "8.L2364b", "8.L2428a"] as const;
const CLOSED = [...CLOSED_BY_INSTANCE, ...CLOSED_BY_BLOB];

function caseOf(caseId: string) {
  const found = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, `${caseId} is registered`);
  return found;
}

/** The outcome of each record a case cites, keyed by record id, from one run against the stand-in edited by `edit`. */
async function outcomesOf(caseId: string, edit: Edit = {}) {
  const testCase = caseOf(caseId);
  let results: readonly { readonly outcome: string }[] = [];
  await behind(edit, async (family) => {
    results = await runFamilyAssertions(testCase, { families: { resources: family } });
  });
  return new Map(testCase.requirements.map((record, index) => [record.id, results[index]?.outcome]));
}

/** Replaces the body of a reply and keeps its status. */
const withBody = (answer: Answer, body: unknown): Answer => json(answer, body);

test("each record this group closes is cited by a resource case that judges it", () => {
  for (const id of CLOSED) {
    const cases = RESOURCE_CASES.filter((candidate) => candidate.requirements.some((record) => record.id === id));
    assert.ok(cases.length > 0, `${id} is cited by no resource case`);
    const judged = cases.some(
      (candidate) =>
        candidate.verdict === "per-record" ||
        (candidate.verdict === "every-record" && candidate.unjudged?.[id] === undefined)
    );
    assert.ok(judged, `${id} is cited, but no citing case judges it`);
  }
});

test("the plan no longer reports any record this group closes as a suite gap", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of CLOSED) {
    const entry = plan.entries.find((candidate) => candidate.record.id === id);
    assert.ok(entry, `${id} is in the resource-server plan`);
    assert.notEqual(entry.kind === "gap" && entry.cause === "suite", true, `${id} is still a suite gap`);
  }
});

test("the clean stand-in passes every instance record and every blob record this group closes", async () => {
  const instance = await outcomesOf(INSTANCE_CASE);
  for (const id of CLOSED_BY_INSTANCE) {
    assert.equal(instance.get(id), "pass", `${id}: ${instance.get(id)}`);
  }
  const blob = await outcomesOf(BLOB_CASE);
  for (const id of CLOSED_BY_BLOB) {
    assert.equal(blob.get(id), "pass", `${id}: ${blob.get(id)}`);
  }
});

// ---- Instance handles and single-record instance selection (RS-23a, RS-23d, 8.L2336a, 8.L2336d, 8.13-6).

test("8.13-6 fails when a read for an instance outside the grant is answered with the wrong refusal", async () => {
  const outcomes = await outcomesOf(INSTANCE_CASE, {
    edit: (exchange, answer) =>
      RECORD_PATH.test(exchange.url.pathname) && answer.status === 404
        ? withBody(answer, { error: { type: "not_found_error", code: "blob_not_found", message: "not here" } })
        : answer,
  });
  assert.equal(outcomes.get("8.13-6"), "fail");
  assert.equal(outcomes.get("8.L2336a"), "pass");
  assert.equal(outcomes.get("8.L2336d"), "pass");
});

test("8.L2336a fails when a read with instance_id returns a record of another instance", async () => {
  const outcomes = await outcomesOf(INSTANCE_CASE, {
    edit: (exchange, answer) =>
      RECORD_PATH.test(exchange.url.pathname) && exchange.url.searchParams.has("instance_id") && answer.status === 200
        ? withBody(answer, { ...parsed(answer), instance_id: "someone-else" })
        : answer,
  });
  assert.equal(outcomes.get("8.L2336a"), "fail");
  assert.equal(outcomes.get("8.13-6"), "pass");
});

test("8.L2336d fails when a read without instance_id is served instead of refused", async () => {
  const outcomes = await outcomesOf(INSTANCE_CASE, {
    edit: (exchange, answer) =>
      RECORD_PATH.test(exchange.url.pathname) && !exchange.url.searchParams.has("instance_id") && answer.status === 400
        ? { ...answer, status: 200 }
        : answer,
  });
  assert.equal(outcomes.get("8.L2336d"), "fail");
  assert.equal(outcomes.get("8.13-6"), "pass");
});

test("RS-23a fails when a listed record carries a handle the grant does not list", async () => {
  const outcomes = await outcomesOf(INSTANCE_CASE, {
    edit: (exchange, answer) => {
      if (!LIST_PATH.test(exchange.url.pathname) || exchange.url.searchParams.has("changes_since")) {
        return answer;
      }
      const rows = rowsOf(parsed(answer)).map((row) => ({ ...row }));
      const [first] = rows;
      if (first === undefined) {
        return answer;
      }
      first.instance_id = "not-granted";
      return withBody(answer, { ...parsed(answer), data: rows });
    },
  });
  assert.equal(outcomes.get("RS-23a"), "fail");
  assert.equal(outcomes.get("8.L2336a"), "pass");
});

test("RS-23d fails when the two instances' rows swap handles, and RS-23a still passes", async () => {
  const outcomes = await outcomesOf(INSTANCE_CASE, {
    edit: (exchange, answer) => {
      if (!LIST_PATH.test(exchange.url.pathname) || exchange.url.searchParams.has("changes_since")) {
        return answer;
      }
      const rows = rowsOf(parsed(answer)).map((row) => ({ ...row }));
      const twin = rows.findIndex((row, index) => rows.some((candidate, j) => j > index && candidate.id === row.id));
      if (twin < 0) {
        return answer;
      }
      const other = rows.findIndex((row, j) => j > twin && row.id === rows[twin]?.id);
      const [left, right] = [rows[twin], rows[other]];
      if (left === undefined || right === undefined) {
        return answer;
      }
      [left.instance_id, right.instance_id] = [right.instance_id, left.instance_id];
      return withBody(answer, { ...parsed(answer), data: rows });
    },
  });
  assert.equal(outcomes.get("RS-23d"), "fail");
  assert.equal(outcomes.get("RS-23a"), "pass");
});

// ---- Blob fetch under a grant that lists the other instance, a projection, and an unknown blob_id.

test("8.L2358a fails when a blob the grant's instance does not list is served", async () => {
  const outcomes = await outcomesOf(BLOB_CASE, {
    edit: (exchange, answer) =>
      BLOB_PATH.test(exchange.url.pathname) && answer.status === 404
        ? { status: 200, headers: { "content-type": "application/octet-stream" }, body: BLOB_TEXT }
        : answer,
  });
  assert.equal(outcomes.get("8.L2358a"), "fail");
  assert.equal(outcomes.get("8.L2360a"), "fail");
});

test("8.L2428a fails when an unknown blob_id is refused with a code other than blob_not_found", async () => {
  // The blob case asks for a blob_id no record holds by appending this suffix to the referenced id.
  const outcomes = await outcomesOf(BLOB_CASE, {
    edit: (exchange, answer) =>
      BLOB_PATH.test(exchange.url.pathname) && exchange.url.pathname.endsWith("-unheld") && answer.status === 404
        ? withBody(answer, { error: { type: "not_found_error", code: "not_found", message: "missing" } })
        : answer,
  });
  assert.equal(outcomes.get("8.L2428a"), "fail");
  assert.equal(outcomes.get("8.L2364b"), "fail");
  assert.equal(outcomes.get("8.L2358a"), "pass");
  assert.equal(outcomes.get("8.L2360a"), "pass");
});

// ---- 8.L2336d when the server refuses a client grant over two instances (Core 1398): the owner's scope is the context.

/** The instance case run against a product that refuses a grant over two instances of one stream. */
async function refusingFanIn(edit: Edit = {}) {
  const testCase = caseOf(INSTANCE_CASE);
  const peer = await startResourceStandIn();
  let results: readonly { readonly outcome: string }[] = [];
  try {
    const grant: typeof peer.grant = (selections) =>
      selections.some(({ instanceIds }) => instanceIds.length > 1)
        ? Promise.reject(
            new ProductAnswer("authorization.review", { status: 400, body: { error: "unsupported_instance_fan_in" } })
          )
        : peer.grant(selections);
    const refusing = new Proxy(peer, { get: (target, name) => (name === "grant" ? grant : Reflect.get(target, name)) });
    const front = await startEditProxy(peer.queryBase, edit);
    try {
      const family = { ...refusing, queryBase: `${front.origin}/v1`, resource: front.origin };
      results = await runFamilyAssertions(testCase, { families: { resources: family } });
    } finally {
      await front.close();
    }
  } finally {
    await peer.close();
  }
  return new Map(testCase.requirements.map((record, index) => [record.id, results[index]?.outcome]));
}

test("8.L2336d: a server that refuses fan-in grants is judged on the owner's two-instance scope and passes", async () => {
  assert.equal((await refusingFanIn()).get("8.L2336d"), "pass");
});

test("8.L2336d: the owner's two-instance scope fails when a read without instance_id is served", async () => {
  const outcomes = await refusingFanIn({
    edit: (exchange, answer) =>
      RECORD_PATH.test(exchange.url.pathname) && !exchange.url.searchParams.has("instance_id") && answer.status === 400
        ? { ...answer, status: 200 }
        : answer,
  });
  assert.equal(outcomes.get("8.L2336d"), "fail");
});
