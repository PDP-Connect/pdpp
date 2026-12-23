// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A kit that claims only collection roles has no product to bring up (contract section 4.10, worked kit 10.3): its
// launcher offers `collect` and no `up`, and it names no listeners or addresses. The run must reach an executor that
// says it needs no product, without starting one.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Executor } from "../src/run/executor.ts";
import { readSuiteRevision } from "../src/suite-revision.ts";
import { fixtureProduct3, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

const SUITE = new URL("..", import.meta.url).pathname;

function collectOnlyKit() {
  const product = fixtureProduct3();
  writeFileSync(product.declarationFile, readFileSync(join(SUITE, "examples", "adapter-3", "runtime", "declaration.json")));
  const parameters = JSON.parse(readFileSync(join(SUITE, "examples", "adapter-3", "runtime", "parameters.json"), "utf8"));
  parameters.subject.pins.suite = readSuiteRevision().revision;
  parameters.launcher.command = ["./run3-fixture-launcher.sh"];
  writeFileSync(product.parametersFile, JSON.stringify(parameters, null, 2));
  return product;
}

test("a collect-only kit reaches an executor that needs no product, and nothing is brought up", async () => {
  let reached = false;
  const executor: Executor = {
    name: "collect-stub",
    needsProduct: false,
    run: async () => {
      reached = true;
      return { exit: 0, notes: [], rows: [] };
    },
  };
  const captured = await runCaptured(collectOnlyKit(), executor);
  assert.ok(reached, `the executor was not reached: ${captured.stderr.slice(0, 800)}`);
  assert.ok(!(captured.manifest.steps ?? []).some((step: { verb?: string }) => step.verb === "up"), "no up was run");
});

test("no input: an executor that needs the product still refuses a kit with no `up`, naming it", async () => {
  const executor: Executor = { name: "needs-product", run: async () => ({ exit: 0, notes: [], rows: [] }) };
  const captured = await runCaptured(collectOnlyKit(), executor);
  assert.notEqual(captured.exit, 0);
  assert.match(captured.stderr, /`up`/u);
});
