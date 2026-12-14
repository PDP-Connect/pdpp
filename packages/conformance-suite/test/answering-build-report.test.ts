// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The report records once per run which build answered: the build the server under test reports in its health reply,
// against the build the run declares it measured. Pattern: test/capability-consistency.test.ts (a synthetic adapter run
// through runSuite).

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { runSuite } from "../src/suite.ts";

const DECLARED = { commit: "0123456789abcdef0123456789abcdef01234567", dirty: false };

async function runWith(health: unknown, answeringBuild?: TargetAdapter["answeringBuild"] | "serve") {
  let reads = 0;
  const server = createServer((req, res) => {
    if (req.url === "/health") {
      reads += 1;
    }
    res.writeHead(req.url === "/health" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(health));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const buildFor = (named: NonNullable<TargetAdapter["answeringBuild"]> | "serve") =>
    named === "serve" ? { declared: DECLARED, healthUrl: `${origin}/health` } : named;
  const adapter = {
    targetId: "synthetic-answering-build",
    targetVersion: "1",
    baseUrl: origin,
    roles: ["authorization-server"],
    capabilities: {
      incrementalSync: false,
      ownerTokens: false,
      separatedDeployment: false,
      selfExport: false,
      singleUseGrants: false,
      views: false,
    },
    ...(answeringBuild && { answeringBuild: buildFor(answeringBuild) }),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
    issueGrant: () => Promise.reject(new Error("No grant issuance in this fixture.")),
    revokeGrant: () => Promise.reject(new Error("No grant revocation in this fixture.")),
    ownerToken: () => Promise.reject(new Error("No owner token in this fixture.")),
  } satisfies TargetAdapter;
  const cases: readonly ConformanceCase[] = [
    {
      caseId: "AS-1/answering-build-synthetic",
      requirementId: "AS-1",
      assertion: "Run one synthetic check.",
      run: () => Promise.resolve({ outcome: "pass" }),
    },
  ];
  try {
    return { report: await runSuite(adapter, cases), reads };
  } finally {
    await new Promise((done) => server.close(done));
  }
}

const reporting = (build: unknown) => ({ status: "healthy", build });

test("the report records the answering build once per run: equal, different, absent, launcher-declared", async () => {
  const equal = await runWith(reporting({ ...DECLARED, source: "embedded" }), "serve");
  assert.equal(equal.reads, 1);
  assert.equal(equal.report.answeringBuild?.kind, "equal");
  assert.deepEqual(equal.report.answeringBuild, {
    kind: "equal",
    declared: DECLARED,
    answered: { ...DECLARED, source: "embedded" },
  });

  const published = shareableReport({
    ...equal.report,
    suite: { ...equal.report.suite, revision: "0".repeat(40), dirty: false },
  });
  assert.deepEqual(published.answeringBuild, equal.report.answeringBuild);

  const unknownSource = await runWith(reporting({ ...DECLARED, source: "anything the target wrote" }), "serve");
  assert.equal(unknownSource.report.answeringBuild?.kind, "absent");

  const different = await runWith(reporting({ ...DECLARED, dirty: true, source: "git" }), "serve");
  assert.equal(different.report.answeringBuild?.kind, "different");

  const absent = await runWith({ status: "healthy" }, "serve");
  assert.equal(absent.report.answeringBuild?.kind, "absent");

  const noRoute = await runWith({}, { declared: DECLARED });
  assert.equal(noRoute.report.answeringBuild?.kind, "absent");

  const launcher = await runWith(reporting({ ...DECLARED, source: "launcher" }), "serve");
  assert.equal(launcher.report.answeringBuild?.kind, "launcher-declared");

  const unnamed = await runWith(reporting({ ...DECLARED, source: "git" }));
  assert.equal("answeringBuild" in unnamed.report, false);
  assert.equal(unnamed.reads, 0);
});
