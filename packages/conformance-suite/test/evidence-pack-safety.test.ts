// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";

const identity = {
  suite: { name: "PDPP", version: "fixture-suite", sha256: "a".repeat(64) },
  spec: { sha256: "b".repeat(64), version: "fixture-spec" },
  run: { startedAt: "2026-01-01T12:00:00Z", finishedAt: "2026-01-01T12:01:00Z" },
  target: { id: "fixture product", version: "1", roles: ["resource-server"] },
};
const views = {
  report: { records: [{ id: "RS-1", verdict: "fail", code: "valid_typed_reason", client_secret: "fixture-private-value" }] },
  markdown: "# Report\n\nAuthorization: Bearer private-fixture\n",
  assessment: { records: [{ id: "RS-1", verdict: "fail" }] },
  requirements: { items: [{ id: "8.1-1", verdict: "fail" }] },
};

test("the evidence pack hashes the exact redacted views without changing verdicts", () => {
  const parent = mkdtempSync(join(tmpdir(), "pdpp-evidence-test-"));
  try {
    const dir = join(parent, "fresh");
    writeEvidencePack(dir, identity, views);
    assert.deepEqual(readdirSync(dir).sort(), ["assessment.json", "manifest.json", "report.json", "report.md", "requirements.json"]);
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.suite, identity.suite);
    assert.deepEqual(manifest.target, identity.target);
    for (const filename of ["assessment.json", "report.json", "report.md", "requirements.json"]) {
      const contents = readFileSync(join(dir, filename));
      assert.equal(manifest.files[filename].sha256, createHash("sha256").update(contents).digest("hex"));
      assert.doesNotMatch(contents.toString(), /fixture-private-value|private-fixture/u);
      if (process.platform !== "win32") assert.equal(statSync(join(dir, filename)).mode & 0o077, 0);
    }
    const row = JSON.parse(readFileSync(join(dir, "report.json"), "utf8")).records[0];
    assert.equal(row.verdict, "fail");
    assert.equal(row.code, "valid_typed_reason");
    assert.throws(() => writeEvidencePack(dir, identity, views), /new evidence-pack directory/u);
    assert.equal(readFileSync(join(dir, "report.json"), "utf8").includes("valid_typed_reason"), true);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
