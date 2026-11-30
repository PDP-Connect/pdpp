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
  state_delta: { z: { cursor: 2 }, a: { cursor: 1 } },
  terminal_facts: [],
  version: 1 as const,
};

function canonicalInLocale(locale: string, streams: string[]): string {
  const moduleUrl = new URL("../src/common/terminal-run-commit.ts", import.meta.url).href;
  const input = {
    ...localeEnvelope,
    terminal_facts: streams.map((stream) => ({ stream, coverage_statuses: ["collected"] })),
  };
  return execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { canonicalTerminalRunCommitJson } from ${JSON.stringify(moduleUrl)}; process.stdout.write(canonicalTerminalRunCommitJson(${JSON.stringify(input)}));`,
    ],
    { env: { ...process.env, LANG: locale, LC_ALL: locale }, encoding: "utf8" }
  );
}

for (const locale of ["da_DK.UTF-8", "cs_CZ.UTF-8"]) {
  test(`terminal commit bytes use code-unit order on ${locale} hosts`, () => {
    const streams = ["data", "chats", "b", "aab", "channels"];
    const english = canonicalInLocale("en_US.UTF-8", streams);
    assert.equal(canonicalInLocale(locale, streams), english);
    assert.deepEqual(
      JSON.parse(english).terminal_facts.map((fact: { stream: string }) => fact.stream),
      ["aab", "b", "channels", "chats", "data"]
    );
  });
}

test("published stream names preserve the English-host v1 digest", () => {
  const canonical = canonicalInLocale("en_US.UTF-8", [
    "chats",
    "channels",
    "channel_stats",
    "cache_inventory",
    "attachments",
    "search_history",
    "watch_history",
  ]);
  assert.equal(
    createHash("sha256").update(canonical).digest("hex"),
    "39793e9c83730fa43c4da360662110851c8eec7229ffdf77cf2f3b75eb6c5ef7"
  );
  assert.equal(JSON.parse(canonical).version, 1);
});
