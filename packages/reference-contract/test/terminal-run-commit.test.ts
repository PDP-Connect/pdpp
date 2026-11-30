// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import { canonicalTerminalRunCommitJson } from "../src/common/terminal-run-commit.ts";

test("terminal run commit canonical envelope has a stable cross-runtime golden hash", () => {
  const canonical = canonicalTerminalRunCommitJson({
    collection_boundary: "unscoped",
    commit_id: "commit-1",
    connector_id: "codex",
    connector_instance_id: "cin-1",
    device_id: "dev-1",
    run_id: "run-1",
    source_instance_id: "src-1",
    state_delta: { z: { cursor: 2 }, a: { cursor: 1 } },
    terminal_facts: [
      { coverage_statuses: ["missing", "collected", "missing"], stream: "z" },
      { coverage_statuses: ["collected"], scoped: false, stream: "a" },
    ],
    version: 1,
  });
  assert.equal(
    canonical,
    '{"collection_boundary":"unscoped","commit_id":"commit-1","connector_id":"codex","connector_instance_id":"cin-1","device_id":"dev-1","run_id":"run-1","source_instance_id":"src-1","state_delta":{"a":{"cursor":1},"z":{"cursor":2}},"terminal_facts":[{"coverage_statuses":["collected"],"scoped":false,"stream":"a"},{"coverage_statuses":["collected","missing"],"stream":"z"}],"version":1}'
  );
  assert.equal(
    createHash("sha256").update(canonical).digest("hex"),
    "147b0baeb81e66a5dfb3f0862596d50aeb87fe8a6723306740e9446dddb72648"
  );
});

const localeEnvelope = {
  collection_boundary: "unscoped",
  commit_id: "commit-1",
  connector_id: "example",
  connector_instance_id: "cin-1",
  device_id: "dev-1",
  run_id: "run-1",
  source_instance_id: "src-1",
  state_delta: {},
  terminal_facts: ["A", "a", "a_", "a0", "aab", "b"].map((stream) => ({ stream, coverage_statuses: ["collected"] })),
  version: 1 as const,
};

function canonicalInLocale(locale: string, version: 1 | 2): string {
  const moduleUrl = new URL("../src/common/terminal-run-commit.ts", import.meta.url).href;
  return execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { canonicalTerminalRunCommitJson } from ${JSON.stringify(moduleUrl)}; process.stdout.write(canonicalTerminalRunCommitJson(${JSON.stringify({ ...localeEnvelope, version })}));`,
    ],
    { env: { ...process.env, LANG: locale, LC_ALL: locale }, encoding: "utf8" }
  );
}

test("v1 keeps the English locale digest for mixed case, punctuation and Danish-sensitive stream names", () => {
  const canonical = canonicalInLocale("en_US.UTF-8", 1);
  assert.equal(
    createHash("sha256").update(canonical).digest("hex"),
    "4b6357b0f451e0ed0c21f9c0b20874d21fb7c7a25eb5861cd464879ae40bc0e0"
  );
});

test("v2 bytes are identical under Danish and English and use UTF-16 code-unit order", () => {
  const english = canonicalInLocale("en_US.UTF-8", 2);
  const danish = canonicalInLocale("da_DK.UTF-8", 2);
  assert.equal(danish, english);
  assert.deepEqual(
    JSON.parse(english).terminal_facts.map((fact: { stream: string }) => fact.stream),
    ["A", "a", "a0", "a_", "aab", "b"]
  );
  assert.equal(JSON.parse(english).version, 2);
});

test("unknown canonicalization versions cannot produce a digest", () => {
  assert.throws(
    () => canonicalTerminalRunCommitJson({ ...localeEnvelope, version: 3 as 1 }),
    /unsupported terminal run commit version/
  );
});
