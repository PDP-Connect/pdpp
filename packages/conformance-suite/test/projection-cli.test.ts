// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const server = new URL("../examples/projection-server.mjs", import.meta.url);
const loopback = new URL("../src/harness/loopback.ts", import.meta.url);
const fixture = new URL("../examples/projection-target.json", import.meta.url);
const accessor = fileURLToPath(new URL("../examples/accessor.mjs", import.meta.url));
const httpAdapter = new URL("../src/targets/http-target.ts", import.meta.url);
const UNKNOWN = /Unknown case/u;
const WRONG_ROLE = /does not match a role/u;
const WRONG_SETUP_ROLE = /does not declare the authorization-server role/u;
const OWNER_TOKEN_ENV = "PDPP_PREFLIGHT_TEST_OWNER_TOKEN";
const RERUN_TARGET = /do not identify the same target/u;
const RERUN_PINS = /does not match the report's deployment and adapter fixture pins/u;
const MATCH_SCOPE = /Matched declared target identity, role scope, suite and Core revision/u;
const MATCH_PINS = /Matched reported deployment and adapter fixture pins/u;
const NO_PINS = /earlier report has no deployment or fixture pins/u;
const NO_PEER = /client-only rerun did not verify the peer endpoint/u;
const DESTINATION_ALIAS = /distinct from each other and from inputs/u;
const caseId = "RS-2/field-projection-not-exceeded";

test("can check a client adapter before its disposable peer has started", async () => {
  const checked = await run(process.execPath, [
    "--import",
    "tsx",
    cli,
    "--target",
    accessor,
    "--check-target",
    "client",
  ]);
  assert.equal(checked.stderr, "");
  assert.deepEqual(JSON.parse(checked.stdout), {
    roles: ["client"],
    arrangement: { ownerApproval: false, selectionFixture: false, clientActions: true },
    casesRun: 0,
  });
});

test("a report-bound rerun refuses a different target before executing its case", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-rerun-target-cli-"));
  try {
    const target = join(directory, "target.mjs");
    const invoked = join(directory, "case-invoked");
    const before = join(directory, "before.json");
    const after = join(directory, "after.json");
    const unpinned = join(directory, "unpinned.json");
    const writeTarget = (version: string, fixturePin = "b") =>
      writeFile(
        target,
        `
        import { writeFile } from "node:fs/promises";
        export default () => ({
          targetId: "same-test-target",
          targetVersion: ${JSON.stringify(version)},
          roles: ["resource-server"],
          baseUrl: "http://127.0.0.1:1",
          capabilities: {},
          reviewIdentity: { deploymentSha256: "a".repeat(64), adapterFixtureSha256: ${JSON.stringify(fixturePin)}.repeat(64) },
          async setup() { return { streams: [{ name: "notes", fields: ["id", "title"], primaryKey: ["id"] }] }; },
          async issueGrant() {
            await writeFile(${JSON.stringify(invoked)}, "case");
            return null;
          },
          async teardown() {},
        });
      `
      );
    const args = ["--import", "tsx", cli, "--target", target, "--case", caseId];
    await writeTarget("original");
    await assert.rejects(run(process.execPath, [...args, "--json", before]), { code: 2 });
    await rm(invoked);
    await assert.rejects(run(process.execPath, [...args, "--match-report", before, "--json", before]), {
      code: 1,
      stderr: DESTINATION_ALIAS,
    });
    await writeTarget("changed");
    await assert.rejects(run(process.execPath, [...args, "--match-report", before, "--json", after]), {
      code: 1,
      stderr: RERUN_TARGET,
    });
    await assert.rejects(stat(invoked), { code: "ENOENT" });
    await assert.rejects(stat(after), { code: "ENOENT" });
    await writeTarget("original", "c");
    await assert.rejects(run(process.execPath, [...args, "--match-report", before, "--json", after]), {
      code: 1,
      stderr: RERUN_PINS,
    });
    await assert.rejects(stat(invoked), { code: "ENOENT" });
    await assert.rejects(stat(after), { code: "ENOENT" });

    await writeTarget("original");
    await assert.rejects(
      run(process.execPath, [...args, "--match-report", before, "--json", after]),
      (error: { code?: number; stdout: string; stderr: string }) => {
        assert.equal(error.code, 2);
        assert.match(error.stderr, MATCH_SCOPE);
        assert.match(error.stderr, MATCH_PINS);
        assert.doesNotMatch(error.stderr, NO_PEER);
        assert.doesNotMatch(error.stdout, MATCH_SCOPE);
        return true;
      }
    );
    assert.equal(await readFile(invoked, "utf8"), "case");
    assert.equal(JSON.parse(await readFile(after, "utf8")).run.selectedCaseId, caseId);

    const detached = JSON.parse(await readFile(before, "utf8"));
    detached.target.reviewIdentity = undefined;
    await writeFile(unpinned, JSON.stringify(detached));
    await assert.rejects(
      run(process.execPath, [...args, "--match-report", unpinned]),
      (error: { code?: number; stderr: string }) => {
        assert.equal(error.code, 2);
        assert.match(error.stderr, MATCH_SCOPE);
        assert.match(error.stderr, NO_PINS);
        assert.doesNotMatch(error.stderr, MATCH_PINS);
        return true;
      }
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("client-only report matching does not claim to verify its disposable peer endpoint", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-client-rerun-cli-"));
  try {
    const original = join(directory, "original.json");
    const args = [
      "--import",
      "tsx",
      cli,
      "--target",
      accessor,
      "--case",
      "CL-2/grant-revocation-stops-further-requests",
    ];
    await assert.rejects(run(process.execPath, [...args, "--json", original]), { code: 2 });
    await assert.rejects(
      run(process.execPath, [...args, "--match-report", original]),
      (error: { code?: number; stdout: string; stderr: string }) => {
        assert.equal(error.code, 2);
        assert.match(error.stderr, MATCH_SCOPE);
        assert.match(error.stderr, NO_PEER);
        assert.doesNotMatch(error.stdout, NO_PEER);
        return true;
      }
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("checks the role and environment before probing a disposable target", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-check-target-cli-"));
  try {
    const target = join(directory, "target.json");
    const report = join(directory, "report.json");
    const config = JSON.parse(await readFile(fixture, "utf8"));
    config.baseUrl = "http://127.0.0.1:1";
    config.ownerToken = `\${${OWNER_TOKEN_ENV}}`;
    await writeFile(target, JSON.stringify(config));
    const args = ["--import", "tsx", cli, "--target", target, "--check-target"];
    const env = { ...process.env, PDPP_PREFLIGHT_TEST_OWNER_TOKEN: "" };
    await assert.rejects(run(process.execPath, [...args, "resource-server"], { env }), {
      code: 1,
      stderr: new RegExp(OWNER_TOKEN_ENV, "u"),
    });
    env.PDPP_PREFLIGHT_TEST_OWNER_TOKEN = "synthetic-preflight-value";
    await assert.rejects(run(process.execPath, [...args, "authorization-server"], { env }), {
      code: 1,
      stderr: WRONG_SETUP_ROLE,
    });
    const checked = await run(process.execPath, [...args, "resource-server"], { env });
    assert.equal(checked.stderr, "");
    assert.deepEqual(JSON.parse(checked.stdout).roles, ["resource-server"]);
    assert.equal(checked.stdout.includes(env.PDPP_PREFLIGHT_TEST_OWNER_TOKEN), false);
    await assert.rejects(run(process.execPath, [...args, "resource-server", "--json", report], { env }), { code: 1 });
    await assert.rejects(stat(report), { code: "ENOENT" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a cleanup failure does not hide an incompatible case selection", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-case-selection-cli-"));
  try {
    const target = join(directory, "target.mjs");
    const cleaned = join(directory, "cleanup-attempted");
    await writeFile(
      target,
      `
      import { writeFile } from "node:fs/promises";
      export default () => ({
        roles: ["resource-server"],
        async teardown() {
          await writeFile(${JSON.stringify(cleaned)}, "attempted");
          throw new Error("cleanup failed");
        },
      });
    `
    );
    await assert.rejects(
      run(process.execPath, [
        "--import",
        "tsx",
        cli,
        "--target",
        target,
        "--case",
        "CL-2/grant-revocation-stops-further-requests",
      ]),
      { code: 1, stderr: WRONG_ROLE }
    );
    assert.equal(await readFile(cleaned, "utf8"), "attempted");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an adapter module that throws on load yields the error class and a reason code, and the cause only in the private file", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-load-failure-cli-"));
  try {
    const target = join(directory, "target.mjs");
    const private_ = join(directory, "private.json");
    // The cause carries a value that must stay out of the default output: a path and a configured secret.
    await writeFile(
      target,
      `
      export default () => {
        class AcmeTenant7Error extends RangeError {
          name = "AcmeTenant7Error";
        }
        const failure = new AcmeTenant7Error("cannot read /home/someone/.config/kit.json with token synthetic-secret-value");
        failure.code = "ACME_TENANT_7_FAILED";
        throw failure;
      };
    `
    );
    const args = ["--import", "tsx", cli, "--target", target, "--case", "CL-2/grant-revocation-stops-further-requests"];
    const failed = await run(process.execPath, args, { env: process.env }).then(
      () => undefined,
      (error: { code?: number; stderr: string }) => error
    );
    assert.equal(failed?.code, 1);
    assert.match(failed?.stderr ?? "", /Could not initialize the target adapter module \(other, other\)\./u);
    assert.match(failed?.stderr ?? "", /--private-diagnostics/u);
    assert.equal((failed?.stderr ?? "").includes("synthetic-secret-value"), false);
    assert.equal((failed?.stderr ?? "").includes("/home/someone"), false);
    // The product's own class name and code are product-controlled text: neither reaches the default output.
    assert.equal((failed?.stderr ?? "").includes("AcmeTenant7"), false);
    assert.equal((failed?.stderr ?? "").includes("ACME_TENANT"), false);
    await assert.rejects(run(process.execPath, [...args, "--private-diagnostics", private_]), { code: 1 });
    const recorded = JSON.parse(await readFile(private_, "utf8"));
    assert.equal(recorded.disclosure, "private-diagnostics");
    assert.match(recorded.message, /synthetic-secret-value/u);
    assert.deepEqual(recorded.cause, { class: "AcmeTenant7Error", code: "ACME_TENANT_7_FAILED" });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a target configuration's product-specific kind is not echoed to the default output", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-kind-cli-"));
  try {
    const target = join(directory, "target.json");
    await writeFile(target, JSON.stringify({ kind: "AcmeTenant7Kind" }));
    const failed = await run(process.execPath, ["--import", "tsx", cli, "--target", target]).then(
      () => undefined,
      (error: { code?: number; stderr: string }) => error
    );
    assert.equal(failed?.code, 1);
    assert.match(failed?.stderr ?? "", /product-specific kind, which is not a suite target/u);
    assert.equal((failed?.stderr ?? "").includes("AcmeTenant7"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the exact-case CLI rerun reproduces a real HTTP failure and keeps a passing case partial", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-projection-cli-"));
  try {
    const target = join(directory, "target.mjs");
    const args = ["--import", "tsx", cli, "--target", target];
    const reportPath = join(directory, "report.json");

    // The hermetic test guard grants loopback access to the process that binds the port.
    // Use the public adapter entry point to launch the same fixture inside the CLI process.
    async function writeTarget(fixed: boolean) {
      await writeFile(
        target,
        `
        import { closeLoopback } from ${JSON.stringify(loopback.href)};
        import { startProjectionTarget, projectApprovedFields } from ${JSON.stringify(server.href)};
        import config from ${JSON.stringify(fixture.href)} with { type: "json" };
        import { httpTargetFromConfig } from ${JSON.stringify(httpAdapter.href)};
        export default async function () {
          const target = await startProjectionTarget({ projectFields: ${fixed ? "projectApprovedFields" : "(record) => record"} });
          const adapter = httpTargetFromConfig({ ...config, baseUrl: "http://127.0.0.1:" + target.address().port });
          adapter.teardown = () => closeLoopback(target);
          return adapter;
        }
      `
      );
    }
    async function check(outcome: "fail" | "pass", code: number) {
      await assert.rejects(
        run(process.execPath, [...args, "--case", caseId, "--json", reportPath]),
        (error: { code?: number; stderr: string; stdout: string }) => {
          assert.equal(error.code, code);
          assert.equal(error.stderr, "");
          assert.equal(error.stdout.split("\n")[0], `${outcome.toUpperCase()} ${caseId}`);
          return true;
        }
      );
      const report = JSON.parse(await readFile(reportPath, "utf8"));
      const cases = report.requirements.flatMap((row: { cases: unknown[] }) => row.cases).concat(report.clauseCases);
      assert.equal(report.run.selectedCaseId, caseId);
      assert.equal(report.summary.allApplicableMustsTestedAndPassed, false);
      assert.deepEqual(
        cases.map(({ caseId: id, outcome: verdict }: { caseId: string; outcome: string }) => [id, verdict]),
        [[caseId, outcome]]
      );
    }

    await assert.rejects(run(process.execPath, [...args, "--case", "unknown"]), { code: 1, stderr: UNKNOWN });
    await writeTarget(false);
    await assert.rejects(run(process.execPath, [...args, "--case", "CL-2/grant-revocation-stops-further-requests"]), {
      code: 1,
      stderr: WRONG_ROLE,
    });
    await check("fail", 1);
    await writeTarget(true);
    await check("pass", 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
