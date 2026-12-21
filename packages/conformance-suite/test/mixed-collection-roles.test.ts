// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExecContext, ExecResult, Executor } from "../src/run/executor.ts";
import { collectionMode } from "../src/run/flip-collect-executor.ts";
import { mixedCollectionExecutor } from "../src/run/mixed-collection-executor.ts";
import type { RecordRow } from "../src/run/result-folder.ts";

const roles = ["source-declaration", "declaration-publisher", "collection-runtime"];
const collection = roles[2] as string;
const template = { product: { name: "ical", version: "0.1.34" }, roles };
const row = (role: string, verdict: string, id = "shared-id"): RecordRow => ({ id, role, verdict, reasons: [] });
const reply = (rows: readonly RecordRow[], exit = 0): ExecResult => ({ rows, exit, notes: [] });
const executor = (name: string, run: Executor["run"]): Executor => ({ name, run });
function context(writes: string[] = []): ExecContext {
  // Only executor-facing fields read by the fake phases; the real run supplies its one lifecycle/fence.
  return {
    declaration: template,
    parameters: { collect: { runs: [{ declaration: "ical" }] } },
    signal: new AbortController().signal,
    put: (name: string) => { writes.push(name); },
  } as unknown as ExecContext;
}

test("one mixed run measures each role from its owning executor under the same product", async () => {
  const writes: string[] = [];
  const order: string[] = [];
  const collect = executor("collect", async (ctx) => {
    order.push("collect");
    assert.ok(ctx.parameters.collect);
    ctx.put("collect/summary.json", "{}");
    return reply([row(collection, "pass"), row(roles[0] as string, "not-run"), row(roles[1] as string, "not-run")]);
  });
  const declarations = executor("suite", async (ctx) => {
    order.push("declarations");
    assert.deepEqual(ctx.declaration?.roles, roles.slice(0, 2));
    assert.deepEqual(ctx.declaration?.product, template.product);
    assert.equal(ctx.parameters.collect, undefined);
    ctx.put("assessment.json", "{}");
    return reply([row(roles[0] as string, "pass"), row(roles[1] as string, "fail"), row(collection, "not-run")], 1);
  });
  const result = await mixedCollectionExecutor(collect, declarations).run(context(writes));
  assert.deepEqual(order, ["collect", "declarations"]);
  assert.deepEqual(result.rows.map(({ role, verdict }) => [role, verdict]), [
    [collection, "pass"], [roles[0], "pass"], [roles[1], "fail"],
  ]);
  assert.equal(result.exit, 1);
  assert.deepEqual(writes, ["collect/summary.json", "declarations/assessment.json"]);
  assert.deepEqual(template.roles, roles, "the full intake declaration was not rewritten");
});

test("selection keeps declaration-only and explicit collect requests separate", () => {
  assert.equal(collectionMode(template, "suite"), "mixed");
  assert.equal(collectionMode(template), "mixed");
  assert.equal(collectionMode(template, "collect"), "collect");
  assert.equal(collectionMode({ roles: roles.slice(0, 2) }, "suite"), undefined);
  assert.equal(collectionMode({ roles: roles.slice(0, 2) }, "collect"), undefined);
  assert.equal(collectionMode({ roles: [collection] }, "suite"), "collect");
  assert.equal(collectionMode(template, "session"), undefined);
  assert.equal(collectionMode(template, "suite", "custom-target"), undefined);
});

test("duplicate owning records and hard executor failures cannot become a pass", async () => {
  const declarations = executor("suite", async () => reply([row(roles[0] as string, "pass")]));
  const duplicate = executor("collect", async () => reply([row(collection, "pass"), row(collection, "fail")]));
  const duplicateResult = await mixedCollectionExecutor(duplicate, declarations).run(context());
  assert.equal(duplicateResult.exit, 70);
  assert.match(duplicateResult.failed ?? "", /duplicate/);
  const incomplete = executor("collect", async () => reply([row(collection, "not-run")], 2));
  assert.equal((await mixedCollectionExecutor(incomplete, declarations).run(context())).exit, 2);
  const refused = executor("collect", async () => ({ ...reply([], 64), failed: "fixture contract refused" }));
  assert.equal((await mixedCollectionExecutor(refused, declarations).run(context())).exit, 64);
});
