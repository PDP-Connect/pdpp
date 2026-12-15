// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${NAME} is the contract's own placeholder syntax, written as text on purpose.
// The two small parts of the run command every verb goes through: placeholder filling and the launcher call.

import assert from "node:assert/strict";
import { rmSync, chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fill, unresolved } from "../src/run/fill.ts";
import { runVerb } from "../src/run/launcher.ts";

const dir = mkdtempSync(join(process.env.TMPDIR ?? "/var/tmp", "run-launcher-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const script = (name: string, body: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};
const call = (command: string, verb: string, timeoutMs = 5000, extra: Record<string, string> = {}) =>
  runVerb({ command: [command], cwd: dir, env: { ...process.env, ...extra }, flags: [], timeoutMs, verb });

test("fill: ${NAME} comes from the values, then the environment; {name} keeps a whole-string value's type; unknown names stay", () => {
  assert.equal(fill("a-${X}-b", { X: "1" }), "a-1-b");
  assert.equal(fill("${PATH}", {}), process.env.PATH);
  assert.equal(fill("{port}", { port: 80 }), 80);
  assert.equal(fill("{app}/x", { app: "http://h" }), "http://h/x");
  assert.deepEqual(unresolved(fill("{nope}/${NOPE_X}", {}) as string), ["${NOPE_X}", "{nope}"]);
});

test("a verb that returns 0 is done, 3 is not offered, and another code is an error with its stderr", async () => {
  assert.equal((await call(script("ok.sh", "exit 0"), "up")).status, "done");
  assert.equal((await call(script("three.sh", "exit 3"), "reset")).status, "not-offered");
  const bad = await call(script("bad.sh", "echo reason >&2; exit 7"), "up");
  assert.equal(bad.status, "error");
  assert.equal(bad.exit, 7);
  assert.match(bad.stderr, /reason/u);
});

test("a verb that does not return in time is stopped, with its children", async () => {
  const began = Date.now();
  const result = await call(script("hang.sh", "sleep 600 & sleep 600"), "up", 500);
  assert.equal(result.status, "timeout");
  assert.ok(Date.now() - began < 10_000);
});

test("a launcher that cannot be started is a result, not a throw", async () => {
  assert.equal((await call(join(dir, "missing.sh"), "up")).status, "spawn-failed");
});

test("a verb that leaves a product running does not keep the call waiting", async () => {
  const began = Date.now();
  const pidFile = join(dir, "detached.pid");
  const result = await call(script("detach.sh", `setsid sleep 30 >/dev/null 2>&1 </dev/null &\necho $! > ${pidFile}\nexit 0`), "up");
  try {
    assert.equal(result.status, "done");
    assert.ok(Date.now() - began < 5000);
  } finally {
    process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
  }
});
