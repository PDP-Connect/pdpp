// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { projectApprovedFields, startProjectionTarget } from "../examples/projection-server.mjs";

const run = promisify(execFile);
const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixture = new URL("../examples/projection-target.json", import.meta.url);
const UNKNOWN = /Unknown case/u;
const WRONG_ROLE = /does not match a role/u;
const caseId = "RS-2/field-projection-not-exceeded";

test("the exact-case CLI rerun reproduces a real HTTP failure and does not promote a passing case", async () => {
  const directory = await mkdtemp(join(tmpdir(), "pdpp-projection-cli-"));
  let corrected = false;
  const server = await startProjectionTarget({
    projectFields: (record, fields) => (corrected ? projectApprovedFields(record, fields) : record),
  });
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const config = JSON.parse(await readFile(fixture, "utf8"));
    config.baseUrl = `http://127.0.0.1:${address.port}`;
    const target = join(directory, "target.json");
    await writeFile(target, JSON.stringify(config));
    const args = ["--import", "tsx", cli, "--target", target, "--quiet"];
    const reportPath = join(directory, "report.json");
    await assert.rejects(run(process.execPath, [...args, "--case", "unknown"]), { code: 1, stderr: UNKNOWN });
    await assert.rejects(run(process.execPath, [...args, "--case", "CL-2/grant-revocation-stops-further-requests"]), {
      code: 1,
      stderr: WRONG_ROLE,
    });
    async function check(outcome: "fail" | "pass", code: number) {
      await assert.rejects(run(process.execPath, [...args, "--case", caseId, "--json", reportPath]), { code });
      const report = JSON.parse(await readFile(reportPath, "utf8"));
      const cases = report.requirements.flatMap((row: { cases: unknown[] }) => row.cases).concat(report.clauseCases);
      assert.equal(report.run.selectedCaseId, caseId);
      assert.equal(report.summary.allApplicableMustsTestedAndPassed, false);
      assert.deepEqual(
        cases.map(({ caseId: id, outcome: verdict }: { caseId: string; outcome: string }) => [id, verdict]),
        [[caseId, outcome]]
      );
    }
    await check("fail", 1);
    corrected = true;
    await check("pass", 2);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await rm(directory, { recursive: true, force: true });
  }
});
