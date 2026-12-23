// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product folder may hold `parameters.base.json` and `parts/*.json` instead of one `parameters.json`; the run and the
// `assemble` command put them together by the rules in src/run/flip-zero-assemble.ts.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { assembleForRun, assembleParameters } from "../src/run/flip-zero-assemble.ts";
import { Root } from "../src/run/safe-remove.ts";

const roots: Root[] = [];
after(() => {
  for (const root of roots) root.dispose();
});

function folder(base: unknown, parts: Record<string, unknown>): string {
  const root = Root.make("zero-test-");
  roots.push(root);
  writeFileSync(join(root.path, "parameters.base.json"), JSON.stringify(base));
  mkdirSync(join(root.path, "parts"));
  for (const [name, part] of Object.entries(parts)) writeFileSync(join(root.path, "parts", name), JSON.stringify(part));
  return root.path;
}

test("parts merge onto the base: objects by key, named lists by name, other lists without repeats, parts win", () => {
  const dir = folder(
    { contract: "x", launcher: { verbs: ["up"] }, clients: [{ name: "a", secret: "base" }], tags: ["one"] },
    {
      "1.json": { launcher: { verbs: ["down"] }, clients: [{ name: "a", secret: "part" }], tags: ["one", "two"] },
      "2.json": { clients: [{ name: "b" }], extra: true },
    }
  );
  assert.deepEqual(JSON.parse(assembleParameters(dir)), {
    contract: "x",
    launcher: { verbs: ["up", "down"] },
    clients: [{ name: "a", secret: "part" }, { name: "b" }],
    tags: ["one", "two"],
    extra: true,
  });
});

test("two parts that set one value differently are refused, naming both parts and the path", () => {
  const dir = folder({}, { "a.json": { x: 1 }, "b.json": { x: 2 } });
  assert.throws(() => assembleParameters(dir), /parts\/a\.json and parts\/b\.json set \.x differently \(1 and 2\)/u);
});

test("no input: a folder with no parameters.base.json is not assembled, so the run reads its parameters.json", () => {
  const root = Root.make("zero-test-");
  roots.push(root);
  assert.equal(assembleForRun(root.path), undefined);
});

test("pdpp-conformance assemble DIR prints the assembled document", () => {
  const dir = folder({ contract: "x" }, { "1.json": { extra: 1 } });
  const cli = new URL("../src/cli.ts", import.meta.url).pathname;
  const done = spawnSync(process.execPath, ["--import", "tsx", cli, "assemble", dir], { encoding: "utf8", timeout: 60_000 });
  assert.equal(done.status, 0, done.stderr);
  assert.deepEqual(JSON.parse(done.stdout), { contract: "x", extra: 1 });
});
