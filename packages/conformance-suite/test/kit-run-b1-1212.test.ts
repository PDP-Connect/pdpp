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
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compareRuns } from "../src/kit/compare.ts";
import { runLauncher } from "../src/kit/launcher.ts";
import { movePin } from "../src/kit/pin.ts";
import { KitFileError, validateKitFile } from "../src/kit/schemas.ts";
import { parseGroupText, splitGroup } from "../src/kit/shard.ts";

const fixtures = fileURLToPath(new URL("./fixtures/kit-b1/", import.meta.url));
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const scratch = () => mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "kit-b1-"));

function cliRun(args: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [...process.execArgv, cli, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

function cliRunAsync(
  args: string[],
  env: Record<string, string>
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [...process.execArgv, cli, ...args], { env: { ...process.env, ...env } });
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
  assert.ok(existsSync(join(out, "assessment.json")), r.stderr);
  const results = JSON.parse(readFileSync(join(out, "evidence", "private", "results.json"), "utf8"));
  assert.deepEqual(results.group, ["legacy:RS-1/list-streams-envelope"]);
  assert.ok([0, 1, 2].includes(r.status ?? -1), `exit ${r.status}: ${r.stderr}`);
  assert.equal(JSON.parse(readFileSync(join(out, "provenance.json"), "utf8")).launcher.servingInstance.commit, "abc");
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
  assert.match(diff.stdout, /case legacy:x: pass -> pass some-reason/u);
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
