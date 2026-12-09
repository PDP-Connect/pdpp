// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

import { strict as assert } from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { configurationSha256, readEvidencePack, writeEvidencePack } from "../src/report/evidence-pack.ts";

const identity = {
  mode: "full-suite" as const,
  configurationSha256: "c".repeat(64),
  suite: { name: "PDPP", version: "fixture-suite", sha256: "a".repeat(64) },
  spec: { sha256: "b".repeat(64), version: "fixture-spec" },
  run: { startedAt: "2026-01-01T12:00:00Z", finishedAt: "2026-01-01T12:01:00Z" },
  target: { id: "fixture product", version: "1", roles: ["resource-server"] },
};
const views = {
  report: {
    records: [{ id: "RS-1", verdict: "fail", code: "valid_typed_reason", client_secret: "fixture-private-value" }],
  },
  markdown: "# Report\n\nAuthorization: Bearer private-fixture\n",
  assessment: { records: [{ id: "RS-1", verdict: "fail" }] },
  requirements: { items: [{ id: "8.1-1", verdict: "fail" }] },
};
const privateParts = {
  results: { receipts: [], note: "keeps outcomes and codes" },
  assessment: { records: [{ id: "RS-1", verdict: "fail" }] },
  exchanges: {
    "RS-1/case": {
      exchanges: [
        {
          request: { headers: { authorization: "Bearer private-fixture" } },
          response: { status: 500, body: "answer-body" },
        },
      ],
    },
  },
};

test("the evidence pack hashes the exact redacted views without changing verdicts", () => {
  const parent = mkdtempSync(join(tmpdir(), "pdpp-evidence-test-"));
  try {
    const dir = join(parent, "fresh");
    writeEvidencePack(dir, identity, views, privateParts);
    assert.deepEqual(
      readdirSync(dir).sort((a, b) => a.localeCompare(b)),
      ["manifest.json", "private", "public"]
    );
    assert.deepEqual(
      readdirSync(join(dir, "public")).sort((a, b) => a.localeCompare(b)),
      ["assessment.json", "report.json", "report.md", "requirements.json"]
    );
    assert.deepEqual(
      readdirSync(join(dir, "private")).sort((a, b) => a.localeCompare(b)),
      ["assessment.json", "exchanges.json", "results.json"]
    );
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.suite, identity.suite);
    assert.deepEqual(manifest.target, identity.target);
    assert.equal(manifest.configurationSha256, identity.configurationSha256);
    assert.equal(manifest.commandMode, "full-suite");
    assert.equal(manifest.parent, undefined);
    const filenames = [
      "private/assessment.json",
      "private/exchanges.json",
      "private/results.json",
      "public/assessment.json",
      "public/report.json",
      "public/report.md",
      "public/requirements.json",
    ];
    assert.deepEqual(
      Object.keys(manifest.files).sort((a, b) => a.localeCompare(b)),
      filenames
    );
    for (const filename of filenames) {
      const contents = readFileSync(join(dir, filename));
      assert.equal(manifest.files[filename].sha256, createHash("sha256").update(contents).digest("hex"));
      // Credentials are removed everywhere, private files included.
      assert.doesNotMatch(contents.toString(), /fixture-private-value|private-fixture/u);
      if (process.platform !== "win32") {
        assert.equal(statSync(join(dir, filename)).mode.toString(8).slice(-2), "00");
      }
    }
    // The private request and answer stay private: the public views hold none of it.
    assert.match(readFileSync(join(dir, "private/exchanges.json"), "utf8"), /answer-body/u);
    for (const filename of filenames.filter((name) => name.startsWith("public/"))) {
      assert.doesNotMatch(readFileSync(join(dir, filename), "utf8"), /answer-body/u);
    }
    const [row] = JSON.parse(readFileSync(join(dir, "public/report.json"), "utf8")).records;
    assert.equal(row.verdict, "fail");
    assert.equal(row.code, "valid_typed_reason");
    assert.throws(() => writeEvidencePack(dir, identity, views, privateParts), /new evidence-pack directory/u);
    assert.equal(readFileSync(join(dir, "public/report.json"), "utf8").includes("valid_typed_reason"), true);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("the configuration hash ignores secrets and key order, and changes with any other setting", () => {
  const target = {
    kind: "config",
    config: {
      baseUrl: "https://example.invalid",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a placeholder in configuration text, not a template.
      ownerToken: "${OWNER_TOKEN}",
      client_secret: "first-secret",
      headers: { authorization: "Bearer first-private" },
    },
  };
  const hash = (value: unknown, worksheets: Record<string, unknown> = { "pics.yaml": { items: [] } }) =>
    configurationSha256({ target: value, worksheets });
  const base = hash(target);
  assert.match(base, /^[a-f0-9]{64}$/u);
  const rotated = {
    kind: "config",
    config: {
      headers: { authorization: "Bearer second-private" },
      client_secret: "second-secret",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a placeholder in configuration text, not a template.
      ownerToken: "${OWNER_TOKEN}",
      baseUrl: "https://example.invalid",
    },
  };
  assert.equal(hash(rotated), base);
  assert.notEqual(hash({ ...target, config: { ...target.config, baseUrl: "https://other.invalid" } }), base);
  assert.notEqual(hash(target, { "pics.yaml": { items: [] }, "pixit.yaml": { baseUrl: "/x" } }), base);
});

test("a pack is read back only if every file still matches its manifest", () => {
  const parent = mkdtempSync(join(tmpdir(), "pdpp-evidence-read-"));
  try {
    const dir = join(parent, "fresh");
    writeEvidencePack(dir, identity, views, privateParts);
    const read = readEvidencePack(dir);
    assert.equal(
      read.manifestSha256,
      createHash("sha256")
        .update(readFileSync(join(dir, "manifest.json")))
        .digest("hex")
    );
    assert.deepEqual((read.results as { receipts: unknown[] }).receipts, []);
    writeFileSync(join(dir, "public/report.md"), "# edited\n");
    assert.throws(() => readEvidencePack(dir), /public\/report\.md does not match its manifest hash/u);
    assert.throws(() => readEvidencePack(join(parent, "missing")), /missing manifest\.json/u);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
