// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { kitIntrospectByScope } from "../src/harness/seed/token-introspect.ts";
import type { IntrospectedIssuance } from "../src/harness/separated-introspection.ts";
import { pairwiseComparisons } from "../src/tests/separated-introspection.ts";

test("source-scoped introspection reuses only the reader for the same source and instance", async () => {
  const run = {} as KitRun;
  const created: unknown[] = [];
  const calls: string[] = [];
  const inspect = kitIntrospectByScope(run, (received, mintValues) => {
    assert.equal(received, run);
    assert.ok(mintValues);
    const values = mintValues();
    created.push(values);
    return async (fixture) => {
      const scope = await values;
      calls.push(String(scope.sourceAlias) + ":" + String(scope.instanceId) + ":" + fixture);
      return { status: 200, body: {} };
    };
  });
  const primary = { source: "source-one", sourceAlias: "product-source-one", instance: "one" };
  const foreign = { source: "source-two", sourceAlias: "product-source-two", instance: "two" };
  await inspect("first", primary);
  await inspect("repeat", { ...primary });
  await inspect("other-client", primary);
  await inspect("other-source", foreign);
  await inspect("another-instance", { ...primary, instance: "three" });
  assert.deepEqual(await Promise.all(created), [
    { ...primary, instanceId: "one" },
    { ...foreign, instanceId: "two" },
    { ...primary, instance: "three", instanceId: "three" },
  ]);
  assert.deepEqual(calls, [
    "product-source-one:one:first",
    "product-source-one:one:repeat",
    "product-source-one:one:other-client",
    "product-source-two:two:other-source",
    "product-source-one:three:another-instance",
  ]);
  assert.equal(await kitIntrospectByScope(run, () => undefined)("unavailable", primary), undefined);
});

function fixture(subject: string, handle: string, stored = "fixture-stored-one"): IntrospectedIssuance {
  return {
    approved: {
      clientId: "fixture-client", sourceId: "fixture-source", revision: "fixture-revision",
      streams: [{ name: "example-stream", requiredFields: ["id"], instances: [{ handle, stored }] }],
    },
    introspection: { status: 200, body: {} },
    tokenResult: { status: 200, body: { authorization_details: [{ type: "https://pdpp.dev/data-access", grant: { subject: { id: subject } } }] } },
  };
}

test("AS-29 evidence identifies exact wrong comparisons while redacting both values", () => {
  const subject = "invented-original-identity";
  const sector = "invented-other-sector-identity";
  const handle = "invented-primary-handle";
  const crossSource = "invented-other-source-handle";
  const client = fixture(subject, handle);
  const good = {
    client,
    repeatedClient: fixture(subject, handle),
    otherClient: fixture(sector, "invented-other-sector-handle"),
    otherSource: fixture(subject, crossSource, "fixture-stored-two"),
  };
  assert.deepEqual(pairwiseComparisons(good).failed, []);

  const broken = pairwiseComparisons({
    ...good,
    repeatedClient: fixture(sector, handle),
    otherSource: fixture(subject, handle, "fixture-stored-two"),
  });
  assert.deepEqual(broken.failed, ["repeat: client subject stays equal", "other source: no handle is reused"]);
  const evidence = JSON.stringify(broken.evidence);
  assert.match(evidence, /client: subject-1; \[handle-1\]/u);
  assert.match(evidence, /repeatedClient: subject-2; \[handle-1\]/u);
  assert.match(evidence, /otherSource: subject-1; \[handle-1\]/u);
  assert.doesNotMatch(evidence, /invented-|fixture-stored/u);
});
