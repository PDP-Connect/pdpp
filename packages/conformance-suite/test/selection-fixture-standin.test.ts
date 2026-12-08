// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { detail } from "../src/tests/selection-request-shape.ts";
import { finish, grantFrom, select } from "../src/tests/selection-resolution.ts";

const required = { name: FIXTURE.stream, necessity: "required", fields: [FIXTURE.minimum, FIXTURE.removable] };
const optional = { name: FIXTURE.optional, fields: [FIXTURE.floor] };
const choice = { streams: [{ name: FIXTURE.stream, fields: [FIXTURE.minimum] }] };

test("bundled reference issues only the fields chosen by the owner through pushed authorization", async () => {
  const adapter: TargetAdapter = new ReferenceTargetAdapter(undefined, undefined, { families: true });
  try {
    const fixture = await adapter.selectionFixture?.();
    assert.ok(fixture);
    const observed = await select(fixture, detail([required, optional]), choice);
    assert.ok("review" in observed);
    assert.equal(observed.submitted.status, 201);
    const approved = await finish(observed);
    assert.ok("decision" in approved);
    const grant = grantFrom(approved.decision);
    assert.deepEqual(
      (grant?.streams as { name: string; fields: string[] }[]).map(({ name, fields }) => ({ name, fields })),
      [{ name: FIXTURE.stream, fields: [FIXTURE.floor, FIXTURE.minimum] }],
    );
  } finally {
    await adapter.teardown();
  }
});

test("synthetic optional-stream fault affects its own check, not a required-only sibling", async () => {
  async function approvedStreams(faulted: boolean, includeOptional: boolean) {
    const standIn = createAuthorizationStandIn();
    if (faulted) standIn.fault("4.3-6a");
    const result = await finish(await select(
      standIn.selectionFixture(),
      detail(includeOptional ? [required, optional] : [required]),
      choice,
    ));
    assert.ok("decision" in result);
    const grant = grantFrom(result.decision);
    const streams = grant?.streams;
    assert.ok(Array.isArray(streams));
    return streams.map((stream: { name: string }) => stream.name);
  }

  assert.deepEqual(await approvedStreams(false, true), [FIXTURE.stream]);
  assert.deepEqual(await approvedStreams(true, true), [FIXTURE.stream, FIXTURE.optional]);
  assert.deepEqual(await approvedStreams(false, false), [FIXTURE.stream]);
  assert.deepEqual(await approvedStreams(true, false), [FIXTURE.stream]);
});
