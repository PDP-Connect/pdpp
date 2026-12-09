// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A positive control for a selection request counts only when the target's answer decodes as a pushed-request
// success. A bare 2xx or a redirect is no evidence the ordinary request reached review, and an observed forbidden
// acceptance is a failure whether or not the control could be read.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SeededStream, SelectionOutcome, SelectionRequest, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { VIEW_CASES } from "../src/tests/views.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const STREAM: SeededStream = {
  name: "entries",
  fields: ["id", "title"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "mutable_state",
};
const DECODED: SelectionOutcome = {
  status: 201,
  body: JSON.stringify({ request_uri: "urn:ietf:params:oauth:request_uri:1", expires_in: 60 }),
};
const REFUSED: SelectionOutcome = { status: 400, errorCode: "invalid_authorization_details" };

const caseNamed = (cases: readonly { caseId: string }[], id: string) => {
  const found = cases.find(({ caseId }) => caseId === id) as (typeof VIEW_CASES)[number] | undefined;
  assert.ok(found, id);
  return found;
};

function target(answer: (request: SelectionRequest) => SelectionOutcome): TargetAdapter {
  return {
    capabilities: { views: true },
    selectionCapabilitiesArePublic: true,
    declaredViews: () => Promise.resolve([{ stream: "entries", view: "basic", fields: ["id"] }]),
    submitSelection: (request: SelectionRequest) => Promise.resolve(answer(request)),
  } as unknown as TargetAdapter;
}

async function outcome(testCase: (typeof VIEW_CASES)[number], adapter: TargetAdapter) {
  return legacyOutcomeName((await runCase(testCase, makeContext(adapter, [STREAM]))).outcome);
}

const both = (request: SelectionRequest) =>
  request.streams?.some(({ view, fields }) => view !== undefined && fields !== undefined) === true;

const MUTUAL = caseNamed(VIEW_CASES, "AS-2/view-and-fields-mutually-exclusive");
const OPAQUE_VIEW = caseNamed(VIEW_CASES, "AS-13/unrecognized-view-uri-treated-as-opaque");
it("AS-2 view+fields passes only beside a decoded control", async () => {
  assert.equal(
    await outcome(
      MUTUAL,
      target((r) => (both(r) ? REFUSED : DECODED))
    ),
    "pass"
  );
  for (const control of [{ status: 200 }, { status: 302 }, { status: 100 }, { status: 201, body: "{}" }]) {
    // biome-ignore lint/performance/noAwaitInLoops: Small fixed table.
    const result = await outcome(
      MUTUAL,
      target((r) => (both(r) ? REFUSED : control))
    );
    assert.equal(result, "not-verified", JSON.stringify(control));
  }
});

it("AS-2 view+fields fails an accepted combination even when the control was refused or unreadable", async () => {
  for (const control of [{ status: 503 }, REFUSED, { status: 200 }]) {
    // biome-ignore lint/performance/noAwaitInLoops: Small fixed table.
    const result = await outcome(
      MUTUAL,
      target((r) => (both(r) ? DECODED : control))
    );
    assert.equal(result, "fail", JSON.stringify(control));
  }
});

it("AS-13 does not treat a 503 with a selection code as an opaque-view refusal", async () => {
  const result = await outcome(
    OPAQUE_VIEW,
    target(() => ({ status: 503, errorCode: "invalid_authorization_details" }))
  );
  assert.equal(result, "not-verified");
});

const TRAINING_CASE = caseNamed(AUTHORIZATION_SERVER_CASES, "AS-14/reserved-ai-training-permission-refused");
const asked = (request: SelectionRequest) => (request.processingPermissions?.length ?? 0) > 0;
it("AS-14 training refusal passes only beside a decoded control", async () => {
  assert.equal(
    await outcome(
      TRAINING_CASE,
      target((r) => (asked(r) ? REFUSED : DECODED))
    ),
    "pass"
  );
  for (const control of [{ status: 200 }, { status: 302 }, { status: 201, body: "not json" }]) {
    // biome-ignore lint/performance/noAwaitInLoops: Small fixed table.
    const result = await outcome(
      TRAINING_CASE,
      target((r) => (asked(r) ? REFUSED : control))
    );
    assert.equal(result, "not-verified", JSON.stringify(control));
  }
});

it("AS-14 training refusal fails an accepted reserved permission even when the control was unreadable", async () => {
  for (const control of [{ status: 503 }, { status: 200 }]) {
    // biome-ignore lint/performance/noAwaitInLoops: Small fixed table.
    const result = await outcome(
      TRAINING_CASE,
      target((r) => (asked(r) ? DECODED : control))
    );
    assert.equal(result, "fail", JSON.stringify(control));
  }
});

it("AS-13 withholds an opaque view pass when the declared view also failed", async () => {
  assert.equal(
    await outcome(
      OPAQUE_VIEW,
      target(() => REFUSED)
    ),
    "not-verified"
  );
  assert.equal(
    await outcome(
      OPAQUE_VIEW,
      target((request) => (request.streams?.[0]?.view === "basic" ? DECODED : REFUSED))
    ),
    "pass"
  );
});
