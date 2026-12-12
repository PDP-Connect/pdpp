// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Block B1: the run CLI, the launcher runner, the target.json loader and the kit file schemas. A fake launcher (a
// shell script) and a fixture target.json run one group end to end; no kit TypeScript is involved.
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/complexity/noForEach: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/noAwaitInLoops: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/useTopLevelRegex: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noIncrementDecrement: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noNestedTernary: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useDestructuring: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useErrorCause: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useNamedCaptureGroup: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useTemplate: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noExplicitAny: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noReturnAssign: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noThenProperty: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useArraySortCompare: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useIterableCallbackReturn: a port of the shell runners; the style rule is not about behaviour.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ANSWERS_FILE_ENV, loadKitAdapter } from "../src/kit/adapter.ts";
import { compareRuns } from "../src/kit/compare.ts";
import { runLauncher } from "../src/kit/launcher.ts";
import { acquireLock, LockBusyError } from "../src/kit/lock.ts";
import { movePin } from "../src/kit/pin.ts";
import { KitFileError, validateKitFile } from "../src/kit/schemas.ts";
import { parseGroupText, splitGroup } from "../src/kit/shard.ts";

const fixtures = fileURLToPath(new URL("./fixtures/kit-b1/", import.meta.url));
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const scratch = () => mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "kit-b1-"));

function cliRun(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [...process.execArgv, cli, ...args], {
    encoding: "utf8",
    env: { PDPP_MEASURE_LOCK: join(scratch(), "measure.lock"), ...process.env, ...env },
  });
}

function cliRunAsync(
  args: string[],
  env: Record<string, string>
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [...process.execArgv, cli, ...args], {
      env: { PDPP_MEASURE_LOCK: join(scratch(), "measure.lock"), ...process.env, ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

test("a fake launcher and a fixture target.json run one group end to end with no kit code", async () => {
  // The product the launcher "starts": answers every request 404 with a JSON body.
  const server = createServer((_req, res) => {
    res.writeHead(404, { "content-type": "application/json" }).end("{}");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const address = server.address();
  const base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  const dir = scratch();
  const log = join(dir, "calls.log");
  const out = join(dir, "out");
  const r = await cliRunAsync(
    [
      "run",
      "--launcher",
      join(fixtures, "launch"),
      "--target",
      join(fixtures, "target.json"),
      "--group",
      join(fixtures, "group.txt"),
      "--out",
      out,
    ],
    { FAKE_LOG: log, FAKE_SERVER: base }
  );
  server.close();
  const calls = readFileSync(log, "utf8").trim().split("\n");
  assert.match(calls[0] ?? "", /^up slot=- --state /u);
  assert.match(calls.at(-1) ?? "", /^down slot=- --state /u);
  assert.equal(calls.length, 2);
  // The suite ran against the launcher's environment and wrote its reports; the group was one test.
  assert.ok(existsSync(join(out, "assessment.json")), readFileSync(join(out, "suite.stderr"), "utf8") || r.stderr);
  const results = JSON.parse(readFileSync(join(out, "evidence", "private", "results.json"), "utf8"));
  assert.deepEqual(results.group, ["legacy:RS-1/list-streams-envelope"]);
  assert.ok([0, 1, 2].includes(r.status ?? -1), `exit ${r.status}: ${r.stderr}`);
  assert.equal(
    JSON.parse(readFileSync(join(out, "provenance.json"), "utf8")).launcher.servingInstance.value.commit,
    "abc"
  );
});

test("a launcher that cannot start is Not run, still runs nothing, and ends in setup failure", () => {
  const dir = scratch();
  const r = cliRun(
    [
      "run",
      "--launcher",
      join(fixtures, "launch"),
      "--target",
      join(fixtures, "target.json"),
      "--out",
      join(dir, "out"),
    ],
    { FAKE_LOG: join(dir, "calls.log"), FAKE_UP_FAILS: "1" }
  );
  assert.equal(r.status, 70);
  assert.match(r.stderr, /Not run: no case could run because the launcher's `up` did not complete/u);
  assert.match(readFileSync(join(dir, "out", "launch-failed.txt"), "utf8"), /boot failed/u);
});

test("a malformed target.json is rejected before the launcher starts, naming the file and the member", () => {
  const dir = scratch();
  const bad = join(dir, "target.json");
  writeFileSync(
    bad,
    JSON.stringify({ id: "x", version: "1", discoveryUrl: {}, routes: { bogus: { method: "GET", path: "/x" } } })
  );
  const log = join(dir, "calls.log");
  const r = cliRun(["run", "--launcher", join(fixtures, "launch"), "--target", bad, "--out", join(dir, "out")], {
    FAKE_LOG: log,
  });
  assert.equal(r.status, 64);
  assert.match(r.stderr, /target\.json is not a valid kit file/u);
  assert.match(r.stderr, /discoveryUrl/u);
  assert.match(r.stderr, /routes/u);
  assert.equal(existsSync(log), false, "the launcher was not called");
});

test("each kit file category has a schema that rejects a malformed file with a clear message", () => {
  const throwsFor = (kind: Parameters<typeof validateKitFile>[0], value: unknown, pattern: RegExp) =>
    assert.throws(
      () => validateKitFile(kind, "f.json", value),
      (e: unknown) => e instanceof KitFileError && pattern.test(e.message)
    );
  throwsFor("target", { id: "x", version: "1" }, /lacks "discoveryUrl"/u);
  throwsFor(
    "target",
    { id: "x", version: "1", discoveryUrl: { resourceServer: "http://x" }, token: "secret" },
    /unknown member "token"/u
  );
  throwsFor("answers", { "made-up-key": 1 }, /name the suite does not read/u);
  throwsFor(
    "browser-script",
    [{ match: "/consent", tasks: [{ task: "approve", commands: [["tap", "id", "x"]] }] }],
    /one of text, click, select, wait/u
  );
  throwsFor(
    "statement",
    {
      requirementIds: [],
      signer: "a",
      statement: "s",
      signature: "g",
      kind: "reviewed",
      issuedAt: "2026-01-01T00:00:00Z",
      expiresAt: "2027-01-01T00:00:00Z",
      subjectSha256: "0".repeat(64),
    },
    /lacks "reviewer"|fewer than 1/u
  );
  throwsFor("expected", { "AS-1": { verdict: "maybe" } }, /one of pass/u);
  validateKitFile("answers", "answers.json", { "capability:blobs": true, lifetimes: { access: 60 } });
  validateKitFile("expected", "expected.json", { "AS-1": { verdict: "pass" } });
});

test("a launcher verb output that breaks the contract is a launcher error", async () => {
  await assert.rejects(runLauncher({ launcher: "/bin/echo", verb: "up" }), /not one JSON object|exit|stdout/u);
});

test("--slots splits deterministically: longest first to the lightest part, ties to the lowest part", () => {
  const ids = parseGroupText("legacy:a, legacy:b\nlegacy:c # comment\nfamily:d legacy:a");
  assert.deepEqual(ids, ["legacy:a", "legacy:b", "legacy:c", "family:d"]);
  const before = {
    legacy: [
      { caseId: "a", durationMs: 9000 },
      { caseId: "b", durationMs: 1000 },
    ],
  };
  const first = splitGroup(ids, 2, before);
  assert.deepEqual(first.parts, [["legacy:a"], ["legacy:c", "family:d", "legacy:b"]]);
  assert.deepEqual(first.loadMs, [9000, 4000]);
  assert.deepEqual(splitGroup(ids, 2, before), first);
  assert.throws(() => splitGroup(ids, 5), /1, 2, 3 or 4/u);
});

test("--slots runs each part with its own slot env and state, joined into measure.json", () => {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const group = join(dir, "group.txt");
  writeFileSync(group, "legacy:RS-1/list-streams-envelope\nlegacy:RS-1/get-blob-bytes\n");
  const out = join(dir, "out");
  const r = cliRun(
    [
      "run",
      "--launcher",
      join(fixtures, "launch"),
      "--target",
      join(fixtures, "target.json"),
      "--group",
      group,
      "--slots",
      "2",
      "--stagger-ms",
      "0",
      "--out",
      out,
    ],
    { FAKE_LOG: log }
  );
  const calls = readFileSync(log, "utf8");
  assert.match(calls, /up slot=0 --state .*slot-0/u);
  assert.match(calls, /up slot=1 --state .*slot-1/u);
  assert.match(readFileSync(join(out, "groups", "slot-0.txt"), "utf8"), /legacy:/u);
  const measure = JSON.parse(readFileSync(join(out, "measure.json"), "utf8"));
  assert.equal(measure.tests.length, 2, r.stderr + r.stdout);
  assert.equal(measure.slots.length, 2);
});

function fakeRun(dir: string, outcome: string, reason?: string) {
  mkdirSync(join(dir, "evidence", "private"), { recursive: true });
  writeFileSync(
    join(dir, "evidence", "private", "results.json"),
    JSON.stringify({
      receipts: [
        { caseId: "legacy:x", outcome },
        { caseId: "legacy:y", outcome: "pass" },
      ],
      legacy: reason ? [{ caseId: "x", reason: { code: reason } }] : [],
    })
  );
}

test("--compare exits non-zero on any per-rule difference and zero on none", () => {
  const dir = scratch();
  for (const n of ["a", "b", "c"]) {
    mkdirSync(join(dir, n));
  }
  fakeRun(join(dir, "a"), "pass");
  fakeRun(join(dir, "b"), "pass");
  fakeRun(join(dir, "c"), "pass", "some-reason");
  assert.equal(cliRun(["run", "--compare", join(dir, "a"), join(dir, "b")]).status, 0);
  const diff = cliRun(["run", "--compare", join(dir, "a"), join(dir, "c")]);
  assert.equal(diff.status, 1);
  assert.match(diff.stdout, /case legacy:x: pass -> pass \[some-reason\]/u);
  assert.equal(compareRuns(join(dir, "a"), join(dir, "b")).differences.length, 0);
});

test("pin moves PDPP_SUITE_COMMIT and nothing else, and refuses a short hash", () => {
  const dir = scratch();
  const file = join(dir, "suite.env");
  writeFileSync(
    file,
    "PDPP_SUITE_REPO=https://example.test/pdpp.git\nPDPP_SUITE_COMMIT=" + "0".repeat(40) + "\nOTHER=1\n"
  );
  movePin("a".repeat(40), file);
  assert.equal(
    readFileSync(file, "utf8"),
    "PDPP_SUITE_REPO=https://example.test/pdpp.git\nPDPP_SUITE_COMMIT=" + "a".repeat(40) + "\nOTHER=1\n"
  );
  assert.throws(() => movePin("abc", file), /40-character/u);
  copyFileSync(file, join(dir, "copy"));
});

const launcherArgs = (out: string, extra: string[] = []) => [
  "run",
  "--launcher",
  join(fixtures, "launch"),
  "--target",
  join(fixtures, "target.json"),
  "--out",
  out,
  ...extra,
];

function waitForLog(log: string, pattern: RegExp): Promise<void> {
  return new Promise((ok, fail) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (existsSync(log) && pattern.test(readFileSync(log, "utf8"))) {
        clearInterval(timer);
        ok();
      } else if (Date.now() - started > 20_000) {
        clearInterval(timer);
        fail(new Error(`no ${pattern} in ${log}`));
      }
    }, 50);
  });
}

function executable(path: string, source: string): string {
  writeFileSync(path, source, { mode: 0o755 });
  return path;
}

test("down waits for interrupted up and its grandchild to stop", { timeout: 20_000 }, async () => {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const worker = join(dir, "worker.cjs");
  writeFileSync(
    worker,
    `
    const fs = require("node:fs");
    const log = ${JSON.stringify(log)};
    process.on("SIGTERM", () => {
      fs.appendFileSync(log, "grandchild stopped\\n");
      process.exit(0);
    });
    fs.appendFileSync(log, "ready " + process.pid + "\\n");
    setTimeout(() => process.exit(0), 8000);
  `
  );
  const launcher = executable(
    join(dir, "launch"),
    `#!/usr/bin/env node
    const fs = require("node:fs");
    const log = ${JSON.stringify(log)};
    if (process.argv[2] === "down") {
      fs.appendFileSync(log, "down\\n");
      console.log('{"state":"stopped"}');
    } else {
      require("node:child_process").spawn(process.execPath, [${JSON.stringify(worker)}], { stdio: "ignore" });
      // Keep starting up briefly after SIGTERM. The child must get its own SIGTERM.
      process.on("SIGTERM", () => setTimeout(() => {
        fs.appendFileSync(log, "up stopped\\n");
        process.exit(0);
      }, 200));
      setTimeout(() => process.exit(0), 8000);
    }
  `
  );
  const out = join(dir, "out");
  const args = launcherArgs(out, ["--lock", join(dir, "lock")]);
  args[2] = launcher;
  const child = spawn(process.execPath, [...process.execArgv, cli, ...args], { stdio: "ignore" });
  const closed = once(child, "close");
  await waitForLog(log, /^ready /mu);
  child.kill("SIGTERM");
  assert.deepEqual(await closed, [143, null]);
  const lines = readFileSync(log, "utf8").trim().split("\n");
  try {
    assert.deepEqual(lines.slice(1), ["grandchild stopped", "up stopped", "down"]);
  } finally {
    if (!lines.includes("grandchild stopped")) {
      process.kill(Number(lines[0]?.split(" ")[1]), "SIGTERM");
    }
  }
});

async function interruptWithGroupProbe(mode: "empty" | "populated" | "receipt-write-fails" | "slots") {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const lock = join(dir, "lock");
  const slotLock = mode === "slots" ? `${lock}.slot-1` : lock;
  const out = join(dir, "out");
  const receipt = join(out, "provenance.json");
  const probe = join(dir, "probe.cjs");
  // This models a surviving group member after SIGKILL without relying on kernel exit timing.
  // Only the outer CLI uses the preload. The launcher's actual signals still go to the OS.
  writeFileSync(
    probe,
    `
    const fs = require("node:fs");
    const { appendFileSync } = fs;
    const { spawnSync } = require("node:child_process");
    if (${mode === "receipt-write-fails"}) {
      const write = fs.writeFileSync;
      fs.writeFileSync = (path, ...args) => {
        if (path === ${JSON.stringify(receipt)}) {
          const status = spawnSync("flock", ["-n", ${JSON.stringify(lock)}, "true"]).status;
          appendFileSync(${JSON.stringify(log)}, "receipt write, lock contender exit " + status + "\\n");
          throw Object.assign(new Error("no space left for the receipt"), { code: "ENOSPC" });
        }
        return write(path, ...args);
      };
      require("node:module").syncBuiltinESMExports();
    }
    const kill = process.kill;
    let group;
    let killed = false;
    let checked = false;
    process.kill = (pid, signal) => {
      if (pid < 0 && signal === "SIGTERM" && group === undefined) group = pid;
      if (pid === group && signal === "SIGKILL") {
        killed = true;
        appendFileSync(${JSON.stringify(log)}, "SIGKILL\\n");
        try {
          return kill(pid, signal);
        } catch (error) {
          if (error.code !== "ESRCH") throw error;
          return true;
        }
      }
      if (pid === group && signal === 0) {
        if (!killed) return true;
        if (checked && ${mode === "empty"}) {
          appendFileSync(${JSON.stringify(log)}, "empty\\n");
          throw Object.assign(new Error("no such process group"), { code: "ESRCH" });
        }
        if (!checked) {
          const status = spawnSync("flock", ["-n", ${JSON.stringify(slotLock)}, "true"]).status;
          appendFileSync(${JSON.stringify(log)}, "populated, lock contender exit " + status + "\\n");
          checked = true;
        }
        return true;
      }
      return kill(pid, signal);
    };
    `
  );
  const launcher = executable(
    join(dir, "launch"),
    `#!/usr/bin/env node
    const { appendFileSync } = require("node:fs");
    const { spawnSync } = require("node:child_process");
    const log = ${JSON.stringify(log)};
    if (process.argv[2] === "down") {
      const status = spawnSync("flock", ["-n", ${JSON.stringify(slotLock)}, "true"]).status;
      appendFileSync(log, "down, lock contender exit " + status + "\\n");
      console.log('{"state":"stopped"}');
    } else if (process.env.PDPP_CONFORMANCE_SLOT === "0") {
      console.log('{"env":{"FAKE_BASE":"http://127.0.0.1:9"},"servingInstance":{"commit":"stale"}}');
    } else {
      appendFileSync(log, "up\\n");
      setTimeout(() => process.exit(0), 8000);
    }
    `
  );
  const args = launcherArgs(out, ["--lock", lock]);
  args[2] = launcher;
  if (mode === "slots") {
    args.push(
      "--group",
      join(fixtures, "group.txt"),
      "--slots",
      "2",
      "--stagger-ms",
      "0",
      "--expect-commit",
      "expected"
    );
  }
  const child = spawn(process.execPath, [...process.execArgv, "--require", probe, cli, ...args], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  const closed = once(child, "close");
  await waitForLog(log, /^up$/mu);
  if (mode === "slots") {
    await waitForLog(join(out, "slot-0", "provenance.json"), /"exitCode": 0/u);
  }
  child.kill("SIGTERM");
  const exit = await closed;
  const lines = readFileSync(log, "utf8").trim().split("\n");
  assert.equal(spawnSync("flock", ["-n", slotLock, "true"]).status, 0);
  return { dir, exit, lines, lock, out, receipt, stderr };
}

test("down and lock release wait for the interrupted up group to empty after SIGKILL", {
  timeout: 25_000,
}, async () => {
  const { exit, lines, receipt } = await interruptWithGroupProbe("empty");
  assert.ok(existsSync(receipt));
  assert.deepEqual(exit, [143, null]);
  assert.deepEqual(lines, [
    "up",
    "SIGKILL",
    "populated, lock contender exit 1",
    "empty",
    "down, lock contender exit 1",
  ]);
});

test("a group still populated at the cleanup deadline records incomplete cleanup and exits 70", {
  timeout: 25_000,
}, async () => {
  const { dir, exit, lines, lock, receipt } = await interruptWithGroupProbe("populated");
  const provenance = JSON.parse(readFileSync(receipt, "utf8"));
  assert.deepEqual(exit, [70, null]);
  assert.deepEqual(lines, ["up", "SIGKILL", "populated, lock contender exit 1", "down, lock contender exit 1"]);
  assert.equal(provenance.exitCode, 70);
  assert.equal(provenance.interruptedBySignalCode, 143);
  assert.equal(provenance.launcher.down.ok, true);
  assert.equal(provenance.incompleteCleanup[0].stage, "up");
  assert.match(provenance.incompleteCleanup[0].error, /still be populated.*10000 ms/u);
  const marker = `${lock}.cleanup-pending`;
  const retryLog = join(dir, "retry.log");
  const retry = () =>
    cliRun(launcherArgs(join(scratch(), "retry"), ["--lock", lock]), { FAKE_LOG: retryLog, FAKE_UP_FAILS: "1" });
  assert.deepEqual(
    { exit: retry().status, marker: existsSync(marker), launched: existsSync(retryLog) },
    { exit: 75, marker: true, launched: false }
  );
  const group = /process group \d+/u.exec(provenance.incompleteCleanup[0].error)?.[0];
  assert.ok(group);
  assert.ok(readFileSync(marker, "utf8").includes(group));
  const wrong = cliRun(["run", "--acknowledge-cleanup", join(dir, "other.json"), "--lock", lock]);
  assert.equal(wrong.status, 75, wrong.stderr);
  assert.match(wrong.stderr, /Cleanup acknowledgement refused/u);
  assert.ok(wrong.stderr.includes(receipt), wrong.stderr);
  assert.ok(wrong.stderr.includes(group), wrong.stderr);
  assert.ok(existsSync(marker));
  const ack = cliRun(["run", "--acknowledge-cleanup", receipt, "--lock", lock]);
  assert.equal(ack.status, 0, ack.stderr);
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(retryLog), false);
  assert.equal(retry().status, 70, "the launcher can run after acknowledgement");
  assert.ok(existsSync(retryLog));
});

test("a failed cleanup receipt write exits 74 and blocks the next run using the same lock", {
  timeout: 25_000,
}, async () => {
  const { dir, exit, lines, lock, receipt, stderr } = await interruptWithGroupProbe("receipt-write-fails");
  const retryLog = join(dir, "retry.log");
  const retry = cliRun(launcherArgs(join(dir, "retry"), ["--lock", lock]), {
    FAKE_LOG: retryLog,
    FAKE_UP_FAILS: "1",
  });
  assert.equal(existsSync(receipt), false);
  assert.equal(lines.at(-1), "receipt write, lock contender exit 1");
  assert.deepEqual({ exit, retry: retry.status }, { exit: [74, null], retry: 75 });
  assert.match(stderr, /cleanup receipt.*no space left for the receipt/iu);
  assert.match(stderr, /up: Could not confirm cleanup: process group/u);
  assert.match(retry.stderr, /Cleanup outcome pending (a receipt|verification)/u);
  assert.ok(retry.stderr.includes(receipt), retry.stderr);
  assert.ok(retry.stderr.includes(`state=${join(dir, "out", "state")}`), retry.stderr);
  assert.equal(existsSync(retryLog), false);
});

test("incomplete cleanup takes priority over a void slot and is recorded in measure.json", {
  timeout: 25_000,
}, async () => {
  const { exit, out, stderr } = await interruptWithGroupProbe("slots");
  assert.deepEqual(exit, [70, null], stderr);
  const measure = JSON.parse(readFileSync(join(out, "measure.json"), "utf8"));
  assert.equal(measure.void, true);
  assert.equal(measure.slots[0].void, true);
  assert.equal(measure.slots[1].exitCode, 70);
  assert.equal(measure.incompleteCleanup, true);
  assert.equal(measure.slots[1].incompleteCleanup, true);
});

test("ordinary launcher exit can still leave a populated process group after down", () => {
  const dir = scratch();
  const out = join(dir, "out");
  const lock = join(dir, "lock");
  const pidFile = join(dir, "up.pid");
  const launcher = executable(
    join(dir, "launch"),
    `#!/usr/bin/env node
    if (process.argv[2] === "up") {
      require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
      console.log('{"servingInstance":{"commit":"stale"},"env":{"FAKE_BASE":"http://127.0.0.1:9"}}');
    } else {
      console.log('{"state":"stopped"}');
    }
    `
  );
  const probe = join(dir, "probe.cjs");
  writeFileSync(
    probe,
    `const { existsSync, readFileSync } = require("node:fs");
    const file = ${JSON.stringify(pidFile)};
    const kill = process.kill;
    process.kill = (pid, signal) =>
      signal === 0 && existsSync(file) && pid === -Number(readFileSync(file, "utf8")) ? true : kill(pid, signal);
    `
  );
  const args = launcherArgs(out, ["--expect-commit", "expected", "--lock", lock]);
  args[2] = launcher;
  const run = spawnSync(process.execPath, [...process.execArgv, "--require", probe, cli, ...args], {
    encoding: "utf8",
  });
  const marker = `${lock}.cleanup-pending`;
  assert.deepEqual({ exit: run.status, marker: existsSync(marker) }, { exit: 70, marker: true });
  const group = readFileSync(pidFile, "utf8");
  assert.ok(readFileSync(marker, "utf8").includes(`process group ${group}`));
});

for (const failDown of [false, true]) {
  test(`a slot with an unwritten receipt reports ${failDown ? "failed down" : "unknown cleanup provenance"}`, () => {
    const dir = scratch();
    const out = join(dir, "out");
    const lock = join(dir, "lock");
    const receipt = join(out, "slot-0", "provenance.json");
    const launcher = executable(
      join(dir, "launch"),
      `#!/usr/bin/env node
      if (process.argv[2] === "up") {
        console.log('{"servingInstance":{"commit":"stale"},"env":{"FAKE_BASE":"http://127.0.0.1:9"}}');
      } else {
        require("node:fs").mkdirSync(${JSON.stringify(receipt)});
        if (${failDown}) process.exit(4);
        console.log('{"state":"stopped"}');
      }
      `
    );
    const args = launcherArgs(out, [
      "--group",
      join(fixtures, "group.txt"),
      "--slots",
      "1",
      "--expect-commit",
      "expected",
      "--lock",
      lock,
    ]);
    args[2] = launcher;
    const run = cliRun(args);
    const measure = JSON.parse(readFileSync(join(out, "measure.json"), "utf8"));
    assert.deepEqual(
      {
        exit: run.status,
        marker: existsSync(`${lock}.slot-0.cleanup-pending`),
        incomplete: measure.slots[0].incompleteCleanup,
        reason: measure.slots[0].incompleteCleanupReason,
      },
      { exit: 74, marker: true, incomplete: true, reason: failDown ? "down" : "unknown" }
    );
    assert.equal(measure.incompleteCleanup, true);
  });
}

test("the run exits 75 and tears down when the lock holder dies", { timeout: 20_000 }, async () => {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const pidFile = join(dir, "holder.pid");
  executable(
    join(dir, "flock"),
    `#!/usr/bin/env bash
    printf '%s\\n' "$$" > "${pidFile}"
    printf 'held\\n'
    exec cat >/dev/null
  `
  );
  const child = spawn(
    process.execPath,
    [...process.execArgv, cli, ...launcherArgs(join(dir, "out"), ["--lock", join(dir, "lock")])],
    {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_LOG: log, FAKE_UP_SLEEP: "2" },
      stdio: ["ignore", "ignore", "pipe"],
    }
  );
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const closed = once(child, "close");
  await waitForLog(log, /^up /mu);
  process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  try {
    assert.deepEqual(await closed, [75, null], stderr);
    assert.match(stderr, /lost.*lock/iu);
    assert.match(readFileSync(log, "utf8"), /^down /mu);
  } finally {
    clearTimeout(timer);
  }
});

test("P1-3: a signal during `up` stops the run and still runs `down`; provenance is written", async () => {
  for (const [signal, code] of [
    ["SIGTERM", 143],
    ["SIGHUP", 129],
    ["SIGINT", 130],
  ] as const) {
    const dir = scratch();
    const log = join(dir, "calls.log");
    const out = join(dir, "out");
    const child = spawn(process.execPath, [...process.execArgv, cli, ...launcherArgs(out)], {
      env: { ...process.env, FAKE_LOG: log, FAKE_UP_SLEEP: "30", PDPP_MEASURE_LOCK: join(dir, "m.lock") },
    });
    const closed = new Promise<number | null>((done) => child.on("close", done));
    await waitForLog(log, /^up /mu);
    child.kill(signal);
    assert.equal(await closed, code, signal);
    assert.match(readFileSync(log, "utf8"), /^down /mu, `${signal}: down ran`);
    assert.equal(JSON.parse(readFileSync(join(out, "provenance.json"), "utf8")).interruptedBySignalCode, code);
  }
});

test("P1-3: a signal during the stagger starts no further slot and still runs `down` for the started one", async () => {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const group = join(dir, "g.txt");
  writeFileSync(group, "legacy:RS-1/list-streams-envelope\nlegacy:RS-1/get-blob-bytes\n");
  const child = spawn(
    process.execPath,
    [
      ...process.execArgv,
      cli,
      ...launcherArgs(join(dir, "out"), ["--group", group, "--slots", "2", "--stagger-ms", "20000"]),
    ],
    { env: { ...process.env, FAKE_LOG: log, FAKE_UP_SLEEP: "30" } }
  );
  const closed = new Promise<number | null>((done) => child.on("close", done));
  await waitForLog(log, /^up slot=0/mu);
  child.kill("SIGTERM");
  assert.equal(await closed, 143);
  const calls = readFileSync(log, "utf8");
  assert.doesNotMatch(calls, /up slot=1/u);
  assert.match(calls, /down slot=0/u);
});

test("failed down takes priority over an interrupt with a confirmed empty group", { timeout: 20_000 }, async () => {
  const dir = scratch();
  const out = join(dir, "out");
  const lock = join(dir, "lock");
  const log = join(dir, "calls.log");
  const child = spawn(process.execPath, [...process.execArgv, cli, ...launcherArgs(out, ["--lock", lock])], {
    env: { ...process.env, FAKE_LOG: log, FAKE_UP_SLEEP: "30", FAKE_DOWN_FAILS: "1" },
  });
  const closed = once(child, "close");
  await waitForLog(log, /^up /mu);
  child.kill("SIGTERM");
  const [exit] = await closed;
  const provenance = JSON.parse(readFileSync(join(out, "provenance.json"), "utf8"));
  assert.deepEqual(
    { exit, marker: existsSync(`${lock}.cleanup-pending`), stage: provenance.incompleteCleanup?.[0].stage },
    { exit: 70, marker: true, stage: "down" }
  );
  assert.equal(provenance.interruptedBySignalCode, 143);
});

test("P1-3: a failed `down` is recorded in provenance and the exit is non-zero; a failed launch writes provenance too", () => {
  const dir = scratch();
  const out = join(dir, "out");
  const lock = join(dir, "lock");
  const r = cliRun(launcherArgs(out, ["--group", join(fixtures, "group.txt"), "--lock", lock]), {
    FAKE_LOG: join(dir, "calls.log"),
    FAKE_DOWN_FAILS: "1",
  });
  const provenance = JSON.parse(readFileSync(join(out, "provenance.json"), "utf8"));
  assert.equal(provenance.launcher.down.ok, false);
  assert.match(provenance.launcher.down.error, /teardown failed/u);
  assert.ok(existsSync(join(out, "suite.stdout")));
  assert.deepEqual(
    { exit: r.status, marker: existsSync(`${lock}.cleanup-pending`), stage: provenance.incompleteCleanup?.[0].stage },
    { exit: 70, marker: true, stage: "down" }
  );

  const out2 = join(dir, "out2");
  cliRun(launcherArgs(out2), { FAKE_LOG: join(dir, "calls2.log"), FAKE_UP_FAILS: "1" });
  const failed = JSON.parse(readFileSync(join(out2, "provenance.json"), "utf8"));
  assert.match(failed.failure, /did not complete/u);
});

test("P1-2: --dry-run starts nothing on every path", () => {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const single = cliRun(launcherArgs(join(dir, "o1"), ["--dry-run"]), { FAKE_LOG: log });
  assert.equal(single.status, 0, single.stderr);
  assert.match(single.stdout, /Dry run: nothing started/u);
  const slotted = cliRun(
    launcherArgs(join(dir, "o2"), ["--group", join(fixtures, "group.txt"), "--slots", "2", "--dry-run"]),
    {
      FAKE_LOG: log,
    }
  );
  assert.equal(slotted.status, 0, slotted.stderr);
  assert.match(slotted.stdout, /legacy:RS-1\/list-streams-envelope/u);
  assert.equal(existsSync(join(dir, "o2")), false);
  assert.equal(existsSync(log), false, "the launcher was never called");
});

test("P1-2: flag combinations that can never work are refused up front with exit 64", () => {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const pack = join(dir, "pack");
  mkdirSync(pack);
  const group = join(fixtures, "group.txt");
  const cases: [string[], RegExp][] = [
    [["--rerun-failed", pack, "--group", group], /--rerun-failed on its own/u],
    [["--rerun-failed", pack, "--group", group, "--slots", "2"], /--rerun-failed on its own/u],
    [["--before", pack], /needs --slots/u],
    [["--allow-missing-answers"], /allow-missing-answers/u],
    [["--slots", "2", "--full"], /needs --before/u],
    [["--stagger-ms", "0"], /needs --slots/u],
  ];
  for (const [extra, message] of cases) {
    const r = cliRun(launcherArgs(join(dir, `o-${extra.length}-${extra[0]?.length}`), extra), { FAKE_LOG: log });
    assert.equal(r.status, 64, `${extra.join(" ")}: ${r.stderr}`);
    assert.match(r.stderr, message);
  }
  assert.equal(existsSync(log), false, "the launcher was never called");
  const a = join(dir, "a.json");
  writeFileSync(a, '{"receipts":[]}');
  for (const extra of [["--dry-run"], ["--slots", "2"], ["--launcher", "irrelevant"]]) {
    const r = cliRun(["run", "--compare", a, a, ...extra]);
    assert.equal(r.status, 64, extra.join(" "));
    assert.match(r.stderr, /--compare/u);
  }
});

test("compare detects changes to violation details and declared answers, and ignores reason-code order", () => {
  const dir = scratch();
  const a = join(dir, "a.json");
  const b = join(dir, "b.json");
  const rows = [
    { record: { id: "violation" }, violations: [{ code: "same", detail: "before" }] },
    { record: { id: "answer" }, declaredAnswer: { status: "meets", reason: "before" } },
    { record: { id: "order" }, reasons: [{ code: "a" }, { code: "b" }] },
  ];
  writeFileSync(a, JSON.stringify({ records: rows }));
  writeFileSync(
    b,
    JSON.stringify({
      records: [
        { ...rows[0], violations: [{ code: "same", detail: "after" }] },
        { ...rows[1], declaredAnswer: { reason: "after", status: "meets" } },
        { ...rows[2], reasons: [{ code: "b" }, { code: "a" }] },
      ],
    })
  );
  assert.deepEqual(
    compareRuns(a, b).differences.map((d) => d.id),
    ["record answer", "record violation"]
  );
});

test("compare rejects a duplicate record ID even when only one side has an assessment", () => {
  const dir = scratch();
  const a = join(dir, "a.json");
  const b = join(dir, "b.json");
  const row = { record: { id: "R1" }, state: "selected", verdict: "pass" };
  writeFileSync(a, JSON.stringify({ records: [row, row] }));
  writeFileSync(b, '{"receipts":[]}');
  const result = cliRun(["run", "--compare", a, b]);
  assert.equal(result.status, 64);
  assert.match(result.stderr, /duplicate.*R1/iu);
});

test("P1-4: the lock is a real kernel lock: a second holder is refused, release frees it, nothing is leaked", async () => {
  const path = join(scratch(), "m.lock");
  const first = await acquireLock(path, "first");
  await assert.rejects(
    acquireLock(path, "second"),
    (e: unknown) => e instanceof LockBusyError && /group=first/u.test(e.holder)
  );
  await Promise.all([first.release(), first.release()]);
  assert.equal(first.signal.aborted, false);
  await first.release();
  const again = await acquireLock(path, "third");
  await again.release();
});

test("a lock description that cannot be written fails acquisition", async () => {
  // flock can hold a directory, but the holder cannot open it for writing.
  const path = scratch();
  await assert.rejects(acquireLock(path, "invalid lock file"), /could not write its description/u);
  const contender = spawnSync("flock", ["-n", path, "true"]);
  assert.equal(contender.status, 0, contender.stderr.toString());
});

test("P1-4: a held lock stops a run with exit 75 before the launcher starts; --lock is honoured with --slots", async () => {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const lockPath = join(dir, "m.lock");
  const held = await acquireLock(lockPath, "someone else");
  const single = await cliRunAsync(launcherArgs(join(dir, "o1"), ["--lock", lockPath]), { FAKE_LOG: log });
  assert.equal(single.status, 75);
  assert.match(single.stderr, /someone else/u);
  const slotHeld = await acquireLock(`${lockPath}.slot-1`, "slot holder");
  const group = join(fixtures, "group.txt");
  const r = await cliRunAsync(
    launcherArgs(join(dir, "o2"), ["--group", group, "--slots", "2", "--stagger-ms", "0", "--lock", lockPath]),
    { FAKE_LOG: log, FAKE_SERVER: "http://127.0.0.1:9" }
  );
  const slots = JSON.parse(readFileSync(join(dir, "o2", "measure.json"), "utf8")).slots;
  assert.equal(slots[1].exitCode, 75, r.stderr);
  assert.doesNotMatch(readFileSync(log, "utf8"), /up slot=1/u);
  await held.release();
  await slotHeld.release();
});

test("P1-1: --compare flags a view present on one side only", () => {
  const dir = scratch();
  for (const n of ["a", "b"]) {
    mkdirSync(join(dir, n));
    fakeRun(join(dir, n), "pass");
  }
  writeFileSync(
    join(dir, "a", "assessment.json"),
    JSON.stringify({ records: [{ record: { id: "R1" }, state: "selected", verdict: "pass", reasons: [] }] })
  );
  const r = cliRun(["run", "--compare", join(dir, "a"), join(dir, "b")]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /rule \(rules view\): present -> missing/u);
  const mirrored = cliRun(["run", "--compare", join(dir, "b"), join(dir, "a")]);
  assert.equal(mirrored.status, 1);
});

test("P1-1: --compare sees every reason code, duplicate receipts and the full record", () => {
  const dir = scratch();
  const write = (name: string, results: unknown, assessment: unknown) => {
    mkdirSync(join(dir, name, "evidence", "private"), { recursive: true });
    writeFileSync(join(dir, name, "evidence", "private", "results.json"), JSON.stringify(results));
    writeFileSync(join(dir, name, "assessment.json"), JSON.stringify(assessment));
  };
  const record = (extra: object) => ({
    records: [{ record: { id: "R1" }, state: "not-applicable", caseIds: ["c"], ...extra }],
  });
  write(
    "a",
    {
      receipts: [
        { caseId: "legacy:x", outcome: "pass" },
        { caseId: "legacy:x", outcome: "pass" },
      ],
      legacy: [{ caseId: "x", reason: { code: "r1" } }],
      family: [],
    },
    record({ basis: { code: "capability:views" } })
  );
  write(
    "b",
    {
      receipts: [
        { caseId: "legacy:x", outcome: "pass" },
        { caseId: "legacy:x", outcome: "fail" },
      ],
      legacy: [
        { caseId: "x", reason: { code: "r1" } },
        { caseId: "x", reason: { code: "r2" } },
      ],
      family: [],
    },
    record({ basis: { code: "role:data-holder" } })
  );
  const d = compareRuns(join(dir, "a"), join(dir, "b")).differences;
  assert.ok(
    d.some((x) => x.view === "case" && x.after.includes("pass|fail")),
    "duplicate receipt change"
  );
  assert.ok(
    d.some((x) => x.view === "case" && x.after.includes("r1,r2")),
    "second reason code"
  );
  assert.ok(
    d.some((x) => x.view === "rule" && x.id === "record R1"),
    "not-applicable basis change"
  );
});

test("P1-5: kit code and kit environment cannot reach the run unasked", () => {
  const dir = scratch();
  const log = join(dir, "calls.log");
  const bad = cliRun(launcherArgs(join(dir, "o1")), {
    FAKE_LOG: log,
    FAKE_UP_BAD_ENV: "1",
    FAKE_SERVER: "http://127.0.0.1:9",
  });
  assert.equal(bad.status, 70);
  assert.match(bad.stderr, /may not set.*NODE_OPTIONS|NODE_OPTIONS.*may not set/u);
  assert.match(readFileSync(log, "utf8"), /^down /mu, "down ran after refusing the launcher's env");

  const kit = scratch();
  copyFileSync(join(fixtures, "launch"), join(kit, "launch"));
  copyFileSync(join(fixtures, "answers.json"), join(kit, "answers.json"));
  writeFileSync(
    join(kit, "target.json"),
    JSON.stringify({
      id: "x",
      version: "1",
      discoveryUrl: { resourceServer: "http://127.0.0.1:9" },
      adapterModule: "./a.ts",
    })
  );
  const refused = cliRun(
    ["run", "--launcher", join(kit, "launch"), "--target", join(kit, "target.json"), "--out", join(kit, "o")],
    { FAKE_LOG: join(kit, "log") }
  );
  assert.equal(refused.status, 64);
  assert.match(refused.stderr, /--legacy-adapter-module/u);
});

test("suite and down inherit only allowed environment names, and down gets no rejected output", () => {
  const dir = scratch();
  const target = join(dir, "target.json");
  writeFileSync(
    target,
    JSON.stringify({
      id: "x",
      version: "1",
      discoveryUrl: { resourceServer: { env: "FIXTURE_URL" } },
      adapterModule: "./adapter.cjs",
    })
  );
  const names = ["FIXTURE_URL", "FIXTURE_UNREFERENCED", "FIXTURE_PARENT_PRIVATE", "NODE_OPTIONS", "LANG"];
  const adapterLog = join(dir, "suite-env");
  const downLog = join(dir, "down-env");
  const snapshot = `JSON.stringify(${JSON.stringify(names)}.map((key) => process.env[key] ?? null))`;
  writeFileSync(
    join(dir, "adapter.cjs"),
    `
    module.exports = () => {
      require("node:fs").writeFileSync(${JSON.stringify(adapterLog)}, ${snapshot});
      throw new Error("fixture recorded the suite environment");
    };
  `
  );
  const launcher = executable(
    join(dir, "launch"),
    `#!/usr/bin/env node
    if (process.argv[2] === "up") {
      const env = { FIXTURE_URL: "http://127.0.0.1:9", FIXTURE_UNREFERENCED: "ignored" };
      if (process.env.FIXTURE_REJECT) env.NODE_OPTIONS = "--trace-warnings";
      console.log(JSON.stringify({env}));
    } else {
      require("node:fs").writeFileSync(${JSON.stringify(downLog)}, ${snapshot});
      console.log('{"state":"stopped"}');
    }
  `
  );
  const args = ["run", "--launcher", launcher, "--target", target, "--legacy-adapter-module", "--out"];
  const env = { FIXTURE_PARENT_PRIVATE: "fixture-private-value", LANG: "C" };
  const out = join(dir, "valid");
  cliRun([...args, out], env);
  const validDown = JSON.parse(readFileSync(downLog, "utf8"));
  const rejected = cliRun([...args, join(dir, "rejected")], { ...env, FIXTURE_REJECT: "1" });
  assert.equal(rejected.status, 70);
  assert.deepEqual(JSON.parse(readFileSync(downLog, "utf8")), [null, null, null, null, "C"]);
  assert.deepEqual(JSON.parse(readFileSync(adapterLog, "utf8")), ["http://127.0.0.1:9", null, null, null, "C"]);
  assert.deepEqual(validDown, ["http://127.0.0.1:9", null, null, null, "C"]);
  const provenance = readFileSync(join(out, "provenance.json"), "utf8");
  assert.ok(JSON.parse(provenance).kit.droppedParentEnv.includes("FIXTURE_PARENT_PRIVATE"));
  assert.doesNotMatch(provenance, /fixture-private-value/u);
});

test("a legacy adapter symlink cannot leave the kit directory", async () => {
  const dir = scratch();
  const target = join(dir, "target.json");
  const outside = join(scratch(), "adapter.cjs");
  writeFileSync(outside, "module.exports = () => ({ id: 'outside' });\n");
  symlinkSync(outside, join(dir, "adapter.cjs"));
  writeFileSync(
    target,
    JSON.stringify({
      id: "x",
      version: "1",
      discoveryUrl: { resourceServer: "http://127.0.0.1:9" },
      adapterModule: "./adapter.cjs",
    })
  );
  await assert.rejects(
    loadKitAdapter(target, { PDPP_CONFORMANCE_ALLOW_ADAPTER_MODULE: "1" }),
    /inside the kit directory/u
  );
});

test("P1-6: validated kit files the suite does not read yet are refused, not silently dropped", () => {
  const kit = scratch();
  chmodLaunch(kit);
  copyFileSync(join(fixtures, "target.json"), join(kit, "target.json"));
  writeFileSync(join(kit, "answers.json"), JSON.stringify({ "capability:views": false, "limit:max-page": 5 }));
  writeFileSync(join(kit, "expected.json"), JSON.stringify({ "AS-1": { verdict: "pass" } }));
  const log = join(kit, "log");
  const r = cliRun(
    ["run", "--launcher", join(kit, "launch"), "--target", join(kit, "target.json"), "--out", join(kit, "o")],
    { FAKE_LOG: log }
  );
  assert.equal(r.status, 64);
  assert.match(r.stderr, /answers\.json limit:max-page.*expected\.json/u);
  assert.equal(existsSync(log), false);
});

function chmodLaunch(kit: string) {
  copyFileSync(join(fixtures, "launch"), join(kit, "launch"));
  chmodSync(join(kit, "launch"), 0o755);
}

test("P1-6: the generic adapter takes capability truth from answers.json and assumes none", async () => {
  const dir = scratch();
  const target = join(dir, "target.json");
  writeFileSync(
    target,
    JSON.stringify({ id: "x", version: "1", discoveryUrl: { resourceServer: "http://127.0.0.1:9" } })
  );
  await assert.rejects(loadKitAdapter(target, {}), /capability answers from answers\.json/u);
  const answers = join(dir, "answers.json");
  writeFileSync(answers, JSON.stringify({ "capability:views": true }));
  await assert.rejects(
    loadKitAdapter(target, { [ANSWERS_FILE_ENV]: answers }),
    /must answer capability:incrementalSync/u
  );
  const full = JSON.parse(readFileSync(join(fixtures, "answers.json"), "utf8"));
  full["capability:views"] = true;
  writeFileSync(answers, JSON.stringify(full));
  const adapter = await loadKitAdapter(target, { [ANSWERS_FILE_ENV]: answers });
  assert.equal(adapter.capabilities.views, true);
  assert.equal(adapter.capabilities.selfExport, false);
});
