// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// On the kit path the operator names no streams: the suite loads its own cast through the kit's routes. The cases then
// read the streams that seed loaded (TargetAdapter.setup), each fact one the suite declared or read back, and nothing the
// suite did not declare (no stream semantics: the kit's declaration route decides how the product holds a stream).

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { SeededStream } from "../src/harness/adapter.ts";
import { runCase } from "../src/harness/runner.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import { OWNER_TOKEN, parametersFor, runFor, standIn, type StandIn } from "./fixtures/kit-stand-in.ts";

let product: StandIn;
let adapter: HttpTargetAdapter;
let seeded: readonly SeededStream[];
const previous = process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;

before(async () => {
  process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = "suite";
  product = await standIn();
  adapter = new HttpTargetAdapter({
    targetId: "stand-in",
    targetVersion: "0",
    baseUrl: product.origin,
    queryBase: "/v1",
    roles: ["resource-server"],
    capabilities: { separatedDeployment: false, ownerTokens: true, selfExport: false, incrementalSync: true, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
    streams: [],
    ownerToken: OWNER_TOKEN,
    kit: { ...runFor(product.origin), parameters: parametersFor() },
  });
  seeded = (await adapter.setup()).streams;
});

after(async () => {
  await adapter?.teardown();
  await product?.close();
  if (previous === undefined) delete process.env.PDPP_CONFORMANCE_SUITE_RESOURCES;
  else process.env.PDPP_CONFORMANCE_SUITE_RESOURCES = previous;
});

const contextWith = (streams: readonly SeededStream[]) => ({
  adapter,
  streams,
  path: (suffix: string) => `/v1${suffix}`,
  streamWith: (semantics: string) => streams.find((stream) => stream.semantics === semantics),
  wellKnownPath: () => "/.well-known/oauth-protected-resource",
});
const unauthenticated = RESOURCE_SERVER_CASES.find(({ caseId }) => caseId === "RS-16/unauthenticated-request-refused");

test("setup returns the streams the seed loaded: the primary first, the records read back, no semantics invented", () => {
  assert.ok(seeded.length > 1, "the cast's streams");
  const [primary] = seeded;
  assert.equal(primary?.name, "notes");
  assert.deepEqual(primary?.primaryKey, ["id"]);
  assert.ok((primary?.recordCount ?? 0) > 0, "records the suite read back");
  assert.ok(seeded.every((stream) => !("semantics" in stream)), "the suite did not declare semantics");
});

test("a legacy resource-server case decides on the seeded streams", async () => {
  assert.ok(unauthenticated);
  const result = await runCase(unauthenticated, contextWith(seeded) as never);
  assert.equal(result.outcome, "pass", JSON.stringify(result.reason ?? result.detail));
});

test("broken twin: with the streams forced empty the same case is not run for want of seeded streams", async () => {
  assert.ok(unauthenticated);
  const result = await runCase(unauthenticated, contextWith([]) as never);
  assert.equal(result.outcome, "not-run");
  assert.equal(result.reason?.code, "fixture:seeded-streams");
});
