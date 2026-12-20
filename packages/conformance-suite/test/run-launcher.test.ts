// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${NAME} is the contract's own placeholder syntax, written as text on purpose.
// The two small parts of the run command every verb goes through: placeholder filling and the launcher call.

import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fill, unresolved } from "../src/run/fill.ts";
import { Root } from "../src/run/safe-remove.ts";
import { launcherEnv, runVerb, startForeground } from "../src/run/launcher.ts";

const sandbox = Root.make("pdpp-test-");
const dir = sandbox.path;
after(() => sandbox.dispose());
const script = (name: string, body: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};
const call = (command: string, verb: string, timeoutMs = 5000, extra: Record<string, string> = {}) =>
  runVerb({ command: [command], cwd: dir, env: { ...process.env, ...extra }, flags: [], timeoutMs, verb });

test("fill: ${NAME} comes from the values only, never from the runner's environment; {name} keeps a whole-string value's type; unknown names stay", () => {
  assert.equal(fill("a-${X}-b", { X: "1" }), "a-1-b");
  assert.equal(unresolved(fill("${PATH}", {}) as string).length, 1, "the runner's PATH is not a value the contract can read");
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
    // The pid is the one the script above wrote. An empty or odd file reads as 0 or NaN, and `kill(0)` would signal the whole
    // process group of this test, so anything that is not a process id above 1 is not signalled.
    const pid = Number(readFileSync(pidFile, "utf8"));
    if (Number.isInteger(pid) && pid > 1) {
      process.kill(pid, "SIGKILL");
    }
  }
});

test("a launcher gets a short fixed part of the runner's environment, plus the names the operator passes", () => {
  const source = { PATH: "/bin", HOME: "/h", RUNNER_TOKEN: "runner-secret", API_KEY: "key-secret", LANG: "C" };
  assert.deepEqual(Object.keys(launcherEnv(source)).sort(), ["HOME", "LANG", "PATH"]);
  assert.deepEqual(Object.keys(launcherEnv(source, ["API_KEY"])).sort(), ["API_KEY", "HOME", "LANG", "PATH"]);
});

// Version 3: `up` stays in the foreground in its own group; the suite stops it with SIGTERM to the group and crashes it
// with SIGKILL (contract section 4.1).
test("a foreground verb keeps running until the suite stops its group; a clean stop is one that ends on SIGTERM", async () => {
  const up = startForeground({
    command: [script("fg.sh", "sleep 30 & child=$!; trap 'kill $child; exit 0' TERM; wait $child")],
    cwd: dir,
    env: process.env,
    flags: [],
    verb: "up",
  });
  const early = await Promise.race([up.exited.then(() => "exited"), new Promise((done) => setTimeout(() => done("running"), 300))]);
  assert.equal(early, "running");
  assert.deepEqual(await up.stop(), { clean: true });
  // The suite ended it: `stopped`, not `done`, so a run tells a stop it asked for from a verb that finished on its own.
  assert.equal((await up.exited).status, "stopped");
});

test("a foreground group that ignores SIGTERM is not a clean stop, and is killed", async () => {
  const up = startForeground({
    command: [script("stubborn.sh", "trap '' TERM; sleep 30 & wait")],
    cwd: dir,
    env: process.env,
    flags: [],
    verb: "up",
  });
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual(await up.stop(300), { clean: false });
  assert.equal((await up.exited).status, "killed");
});

test("a crash kills the whole foreground group at once", async () => {
  const up = startForeground({ command: [script("crash.sh", "sleep 30 & sleep 30 & wait")], cwd: dir, env: process.env, flags: [], verb: "up" });
  await new Promise((done) => setTimeout(done, 200));
  assert.deepEqual(await up.kill(), { gone: true });
  // A crash the suite caused is `killed`, not an `error` of the product.
  assert.equal((await up.exited).status, "killed");
});
