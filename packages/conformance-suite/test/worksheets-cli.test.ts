// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

// Protected risk: `init` writes pics.yaml and pixit.yaml but the run ignores them, or the run reads them and
// a wrong answer goes unnoticed. This goes through the real `init` and the real CLI entry point: the answers a
// maker gave become worksheets, the worksheets reach the run, and a contradicting answer fails the capability
// consistency record. A bad worksheet is refused before the target starts.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const tsx = import.meta.resolve("tsx");

/** A target whose setup observed a revocation endpoint in its authorization metadata. It serves no cases. */
const TARGET = `
const issuer = "https://issuer.example.test";
export default () => ({
  targetId: "synthetic-worksheet",
  targetVersion: "1",
  baseUrl: issuer,
  roles: ["authorization-server"],
  capabilities: { incrementalSync: false, ownerTokens: false, separatedDeployment: false, selfExport: false, singleUseGrants: false, views: false },
  async setup() { globalThis.process.stderr.write("target-started\\n"); return { streams: [] }; },
  async capabilityObservations() {
    return { authorizationMetadata: { body: { issuer, revocation_endpoint: issuer + "/revoke" }, expectedIssuer: issuer, status: 200 } };
  },
  async teardown() {},
  async issueGrant() { throw new Error("not used"); },
  async revokeGrant() { throw new Error("not used"); },
  async ownerToken() { throw new Error("not used"); },
});
`;

function node(cwd: string, args: readonly string[]) {
  return spawnSync(process.execPath, ["--import", tsx, cli, ...args], { cwd, encoding: "utf8", timeout: 60_000 });
}

function initialised(context: { after: (fn: () => void) => void }, revocation: boolean | null) {
  const dir = mkdtempSync(join(tmpdir(), "pdpp-worksheets-cli-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "target.mjs"), TARGET);
  writeFileSync(
    join(dir, "answers.json"),
    JSON.stringify({
      roles: ["authorization-server"],
      topology: "co-located",
      deployment: "test",
      capabilities: { "token-revocation": revocation },
    })
  );
  const init = node(dir, ["init", "--answers", "answers.json"]);
  assert.equal(init.status, 0, init.stderr);
  return dir;
}

const consistency = (dir: string) => {
  const run = node(dir, ["--target", "./target.mjs", "--case", "capability-consistency", "--json", "out.json"]);
  const report = JSON.parse(readFileSync(join(dir, "out.json"), "utf8")) as {
    capabilityConsistency?: { outcome: string; findings: { item: string; outcome: string }[] };
  };
  return { run, report };
};

test("a No written by init reaches the run, and the target's own observation contradicts it", (context) => {
  const dir = initialised(context, false);
  assert.match(readFileSync(join(dir, "pics.yaml"), "utf8"), /item: "token-revocation"\n\s+answer: false/u);
  const { run, report } = consistency(dir);
  assert.equal(run.status, 1, run.stderr);
  assert.equal(report.capabilityConsistency?.outcome, "fail");
  assert.equal(report.capabilityConsistency?.findings.find(({ item }) => item === "token-revocation")?.outcome, "fail");
});

test("a matching Yes passes its finding; unanswered items keep the record not run, and the run is incomplete, not failed", (context) => {
  const dir = initialised(context, true);
  const { run, report } = consistency(dir);
  assert.equal(report.capabilityConsistency?.findings.find(({ item }) => item === "token-revocation")?.outcome, "pass");
  assert.equal(report.capabilityConsistency?.outcome, "not-run");
  assert.equal(run.status, 2, run.stderr);
});

test("an invalid worksheet is refused before the target starts", (context) => {
  const dir = initialised(context, false);
  writeFileSync(
    join(dir, "pics.yaml"),
    "schemaVersion: 1\nroles: [authorization-server]\nitems:\n  - item: imaginary\n    answer: maybe\n"
  );
  const run = node(dir, ["--target", "./target.mjs", "--case", "capability-consistency"]);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Cannot use the run worksheets/u);
  assert.doesNotMatch(run.stderr, /target-started/u);
});

test("a pixit target setting that differs from the chosen target is refused", (context) => {
  const dir = initialised(context, false);
  writeFileSync(join(dir, "pixit.yaml"), "schemaVersion: 1\ntarget:\n  baseUrl: https://other.example.test\n");
  const run = node(dir, ["--target", "./target.mjs", "--case", "capability-consistency"]);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /target\.baseUrl does not match/u);
});
