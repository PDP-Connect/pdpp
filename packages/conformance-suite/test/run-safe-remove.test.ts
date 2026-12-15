// Deletes and kills in the run command are confined, and the tests that exercise them are confined the same way.
// `Root` (src/run/safe-remove.ts) is the only thing that deletes a folder: it removes a path only inside a real folder this
// code made, marked with a value only its maker knows. These tests try to make it delete what it must not, then read the
// sources of the run command and its tests to check that nothing else deletes and that every signal goes to a recorded pid.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { RemovalRefused, Root } from "../src/run/safe-remove.ts";

const sandbox = Root.make("pdpp-test-");
after(() => sandbox.dispose());

/** A root of its own inside the sandbox, with a file inside it and a file next to it that must survive every attempt. */
function fresh(name: string): { root: Root; inside: string; beside: string; parent: string } {
  const parent = join(sandbox.path, name);
  mkdirSync(parent);
  const root = Root.make("pdpp-test-", "proof-1", parent);
  const inside = join(root.path, "child", "file.txt");
  mkdirSync(dirname(inside));
  writeFileSync(inside, "inside");
  const beside = join(parent, "beside.txt");
  writeFileSync(beside, "keep");
  return { root, inside, beside, parent };
}

test("Root.remove deletes inside its folder and nothing else; a path it cannot place inside is refused", () => {
  const { root, inside, beside, parent } = fresh("a");
  for (const bad of ["", undefined, null, 0, "/", homedir(), parent, dirname(parent), beside, join(root.path, ".."), join(root.path, "..", "beside.txt"), root.path, join(root.path, ".pdpp-root")]) {
    assert.throws(() => root.remove(bad as unknown as string), RemovalRefused, `refused: ${JSON.stringify(bad)}`);
  }
  assert.equal(existsSync(beside), true);
  assert.equal(existsSync(inside), true);
  assert.equal(root.remove(join(root.path, "child")), true);
  assert.equal(existsSync(inside), false);
  assert.equal(root.remove(join(root.path, "child")), false, "a path that is already gone is not an error");
  assert.equal(existsSync(beside), true);
  root.dispose();
  assert.equal(existsSync(root.path), false);
  assert.equal(existsSync(beside), true);
});

test("Root.remove: a link inside the root that leads out is removed as a link, and a path through it is refused", () => {
  const { root, beside, parent } = fresh("b");
  const outside = join(parent, "outside-folder");
  mkdirSync(outside);
  writeFileSync(join(outside, "precious.txt"), "keep");
  symlinkSync(outside, join(root.path, "way-out"));
  assert.throws(() => root.remove(join(root.path, "way-out", "precious.txt")), RemovalRefused);
  assert.equal(existsSync(join(outside, "precious.txt")), true);
  assert.equal(root.remove(join(root.path, "way-out")), true, "the link itself goes");
  assert.equal(existsSync(join(outside, "precious.txt")), true, "what it led to stays");
  assert.equal(existsSync(beside), true);
  root.dispose();
});

test("a folder is a Root only with the right prefix, the right marker, and as a real folder owned by this user", () => {
  const { root, parent } = fresh("c");
  assert.throws(() => Root.adopt(root.path, "pdpp-other-", "proof-1"), RemovalRefused, "wrong prefix");
  assert.throws(() => Root.adopt(root.path, "pdpp-test-", "wrong-proof"), RemovalRefused, "wrong marker");
  const unmarked = join(parent, "pdpp-test-unmarked");
  mkdirSync(unmarked);
  writeFileSync(join(unmarked, "precious"), "keep");
  assert.throws(() => Root.adopt(unmarked, "pdpp-test-", "proof-1"), RemovalRefused, "no marker");
  for (const bad of ["", "relative/pdpp-test-x", "/", homedir(), "/pdpp-test-"]) {
    assert.throws(() => Root.adopt(bad, "pdpp-test-", "proof-1"), RemovalRefused, JSON.stringify(bad));
  }
  const link = join(parent, "pdpp-test-link");
  symlinkSync(root.path, link);
  assert.throws(() => Root.adopt(link, "pdpp-test-", "proof-1"), RemovalRefused, "a link to a root is not a root");
  assert.throws(() => Root.make("x", "p", parent), RemovalRefused, "a prefix that is too short or does not end in a dash");
  assert.equal(existsSync(join(unmarked, "precious")), true);
  root.dispose();
});

test("the fence's scratch folder is removed only through a Root that names this run", () => {
  // A decoy with the right prefix but another run's marker, as a changed ledger would name it.
  const decoy = Root.make("pdpp-run-", "another-run", sandbox.path);
  writeFileSync(join(decoy.path, "precious"), "keep");
  assert.throws(() => Root.adopt(decoy.path, "pdpp-run-", "this-run"), RemovalRefused);
  assert.equal(existsSync(join(decoy.path, "precious")), true);
  decoy.dispose();
});

// ---------------------------------------------------------------------------------------------------------------------
// The sources: no other delete, and signals only by a recorded process id

const here = new URL("./", import.meta.url).pathname;
const SRC = join(here, "..", "src", "run");
const own = (dir: string, pattern: RegExp) =>
  readdirSync(dir)
    .filter((name) => pattern.test(name))
    .map((name) => join(dir, name));
const codeOf = (file: string) =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\*|\/\*|import )/u.test(line))
    .join("\n");
const nameOf = (file: string) => file.slice(file.lastIndexOf("/") + 1);

test("no file of the run command, its tests or its fixtures deletes except Root, and none deletes with a shell", () => {
  const files = [...own(SRC, /\.ts$/u), ...own(here, /^run-(?!assessment\.test\.ts).*\.test\.ts$/u), ...own(join(here, "fixtures"), /^run-/u)].filter((file) => !file.endsWith("run-safe-remove.test.ts"));
  const deleting = files.filter((file) => /\b(rmSync|rmdirSync|unlinkSync|rm|rmdir|unlink)\s*\(|\brm\s+-|\bfs\.rm\b|rimraf/u.test(codeOf(file)));
  assert.deepEqual(deleting.map(nameOf), ["safe-remove.ts"]);
});

test("a signal is sent only by the three functions that hold a recorded process id; no test signals by name, group or glob", () => {
  const sources = own(SRC, /\.ts$/u);
  const calls = sources.flatMap((file) =>
    codeOf(file)
      .split("\n")
      .filter((line) => /\bprocess\.kill\(/u.test(line))
      .map((line) => `${nameOf(file)}: ${line.trim()}`)
  );
  assert.deepEqual(calls.sort(), [
    "fence.ts: process.kill(item.pid, name);",
    // The collect executor's own verb child, as the suite executor's (flip:collect; moves to ExecContext.verb later).
    "flip-collect-executor.ts: process.kill(-child.pid, signal);",
    "launcher.ts: process.kill(-pid, signal);",
    "suite-executor.ts: process.kill(-child.pid, signal);",
  ]);
  for (const file of sources) {
    assert.doesNotMatch(codeOf(file), /pkill|killall|["'`]kill["'`]|kill -/u, `${file} signals by name`);
  }
  const tests = [...own(here, /^run-(?!assessment\.test\.ts).*\.test\.ts$/u), ...own(join(here, "fixtures"), /^run-/u)].filter((file) => !file.endsWith("run-safe-remove.test.ts"));
  for (const file of tests) {
    const text = codeOf(file);
    assert.doesNotMatch(text, /pkill|killall|kill -|process\.kill\(\s*-|process\.kill\(\s*[01]\s*,/u, `${file} signals by name, group or a fixed id`);
    // Every pid a test signals is a child it spawned (`spawned`, the `.pid` of a spawn) or one its own script wrote to a file, guarded above 1.
    for (const line of text.split("\n").filter((entry) => /\bprocess\.kill\(/u.test(entry))) {
      assert.match(line, /process\.kill\((pid|[\w.]*\.pid as number)\s*,/u, `${nameOf(file)}: ${line.trim()}`);
    }
  }
});
