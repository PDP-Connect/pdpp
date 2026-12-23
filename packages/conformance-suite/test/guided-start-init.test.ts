// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/useTopLevelRegex: Each literal identifies the expected text beside its CLI assertion and runs once.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const tsx = import.meta.resolve("tsx");
// The command must never touch fetch, even when handed the production label.
const offline =
  "data:text/javascript,globalThis.fetch%3D()%3D%3E%7Bthrow%20new%20Error('init%20must%20not%20fetch')%7D";
const fixture = () => mkdtempSync(join(tmpdir(), "pdpp-init-test-"));

function run(cwd: string, args: readonly string[], input?: string) {
  return spawnSync(process.execPath, ["--import", offline, "--import", tsx, cli, "init", ...args], {
    cwd,
    encoding: "utf8",
    input,
    timeout: 20_000,
  });
}

function withAnswers(directory: string, answers: unknown) {
  writeFileSync(join(directory, "answers.json"), JSON.stringify(answers));
  return run(directory, ["--answers", "answers.json"]);
}

function worksheets(directory: string) {
  return {
    pics: readFileSync(join(directory, "pics.yaml"), "utf8"),
    pixit: readFileSync(join(directory, "pixit.yaml"), "utf8"),
  };
}

function removed(stdout: string, item: string): readonly string[] {
  const row = stdout.split("\n").find((line) => line.startsWith(`- ${item}: `));
  assert.ok(row, item);
  const ids = row.slice(item.length + 4).replace(/\.$/u, "");
  return ids.startsWith("none;") ? [] : ids.split(", ");
}

test("authorization setup records a separate authorization broker, and no does not remove Core recommendations or unconditional duties", (context) => {
  const dir = fixture();
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = withAnswers(dir, {
    roles: ["authorization-server"],
    topology: "separate",
    deployment: "production",
    separateAuthorizationBroker: true,
    hostedAppService: false,
    capabilities: { par: false, "refresh-tokens": false, "representative-approval": false, views: false },
  });
  assert.equal(result.status, 0, result.stderr);
  const { pics, pixit } = worksheets(dir);
  assert.match(pics, /roles: \["authorization-server"\]/u);
  assert.match(pics, /deployment: "production"/u);
  assert.match(pics, /separateAuthorizationBroker: true/u);
  assert.match(pics, /item: "par"\n {4}answer: false\n {4}coreLines: \[1232,2751\]/u);
  assert.match(
    pics,
    /item: "separated-topology"\n {4}answer: true\n {4}coreLines: \[107,2581\]\n {4}source: "topology"/u
  );
  assert.match(pics, /recommendationDepartures:/u);
  assert.match(pics, /item: "par"\n {4}coreLine: 2751\n {4}statement: null/u);
  assert.match(pics, /item: "refresh-tokens"\n {4}coreLine: 1484\n {4}statement: null/u);
  assert.doesNotMatch(pics, /item: "freshness"/u);
  assert.match(pixit, /authorizationBroker: null #/u);
  assert.match(pixit, /authorizationResourceBoundary: null #/u);
  assert.match(result.stdout, /Plans after target configuration \(preview only; no tests ran\)/u);
  assert.match(result.stdout, /Authorization server \(authorization-server\): [1-9]\d* cases/u);
  assert.match(result.stdout, /production recommendation \(Core 2751\); no statement has been made/u);
  assert.match(result.stdout, /continuous-grant recommendation \(Core 1484\); no statement has been made/u);
  assert.deepEqual(removed(result.stdout, "par"), []);
  assert.deepEqual(removed(result.stdout, "views"), ["5.8-2"]);
  assert.ok(removed(result.stdout, "refresh-tokens").includes("S10-token-security-13"));
  assert.ok(removed(result.stdout, "representative-approval").includes("AS-23a"));
  assert.ok(removed(result.stdout, "representative-approval").includes("7-1390-10"));
});

test("resource setup retains mandatory controls when the same catalog contains an optional freshness or signed redirect", (context) => {
  const dir = fixture();
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = withAnswers(dir, {
    roles: ["resource-server"],
    topology: "co-located",
    deployment: "test",
    capabilities: {
      freshness: false,
      "signed-blob-redirect": false,
      "provider-actions": false,
      "multi-instance": false,
      "multi-resource": false,
      expansions: false,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const { pics, pixit } = worksheets(dir);
  assert.match(pics, /topology: "co-located"/u);
  assert.match(pics, /item: "freshness"\n {4}answer: false\n {4}coreLines: \[2175\]/u);
  assert.match(pixit, /streams: null #/u);
  assert.doesNotMatch(pixit, /authorizationResourceBoundary:/u);
  assert.match(result.stdout, /Resource server \(resource-server\): [1-9]\d* cases/u);
  assert.ok(removed(result.stdout, "separated-topology").includes("RS-3a"));
  assert.ok(!removed(result.stdout, "separated-topology").includes("RS-3b"));
  assert.ok(removed(result.stdout, "freshness").includes("RS-25b"));
  assert.ok(!removed(result.stdout, "freshness").includes("RS-16a"));
  assert.ok(removed(result.stdout, "signed-blob-redirect").includes("8.L2373a"));
  assert.ok(!removed(result.stdout, "signed-blob-redirect").includes("RS-18a"));
  assert.ok(!removed(result.stdout, "provider-actions").includes("8.2-1"));
  assert.ok(!removed(result.stdout, "provider-actions").includes("8.2-2"));
  // A No on several instances per stream removes the four checks that only apply to such a product (W2 lane,
  // test/multi-instance-conditions-1209.test.ts); nothing mandatory goes with them.
  assert.deepEqual([...removed(result.stdout, "multi-instance")].sort(), ["7-1398-7", "8.13-2", "8.13-3", "8.L2336d"]);
  assert.deepEqual(removed(result.stdout, "multi-resource"), []);
  for (const item of [
    "separated-topology",
    "freshness",
    "signed-blob-redirect",
    "provider-actions",
    "expansions",
    "multi-instance",
  ]) {
    for (const id of removed(result.stdout, item)) {
      const record = CORE_RECORDS.find((entry) => entry.id === id);
      assert.ok(record, id);
      assert.equal(record.role, "resource-server");
      assert.notEqual(record.trigger.kind, "unconditional", id);
    }
  }
});

test("a hosted app gets the client plan and blank holder inputs; an unanswered item is not No", (context) => {
  const dir = fixture();
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = withAnswers(dir, {
    roles: ["client"],
    hostedAppService: true,
    capabilities: { "extension-profiles": null, freshness: false },
  });
  assert.equal(result.status, 0, result.stderr);
  const { pics, pixit } = worksheets(dir);
  assert.match(pics, /hostedAppService: true/u);
  assert.match(pics, /item: "extension-profiles"\n {4}answer: null/u);
  assert.doesNotMatch(pics, /item: "freshness"/u);
  assert.match(pixit, /dataHolder: null #/u);
  assert.match(pixit, /holdsRecordPayload: null #/u);
  assert.match(result.stdout, /App client \(client\): [1-9]\d* cases/u);
  assert.match(result.stdout, /Unanswered \(kept\):.*extension-profiles/u);
  assert.match(result.stdout, /Answers ignored for unselected roles: freshness/u);
  assert.doesNotMatch(result.stdout, /^- freshness:/mu);
});

test("bad and unknown answers never write either output; an existing worksheet is not overwritten", (context) => {
  const dir = fixture();
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const roles = ["authorization-server"];
  const unknown = withAnswers(dir, { roles, capabilities: { "not-a-core-item": false } });
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /Unknown capability item: "not-a-core-item"/u);
  const conflict = withAnswers(dir, { roles, topology: "separate", capabilities: { "separated-topology": false } });
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /conflicts with the selected deployment topology/u);
  assert.ok(!existsSync(join(dir, "pics.yaml")));
  assert.ok(!existsSync(join(dir, "pixit.yaml")));
  writeFileSync(join(dir, "pixit.yaml"), "keep my notes\n");
  const existing = withAnswers(dir, { roles });
  assert.equal(existing.status, 1);
  assert.match(existing.stderr, /already exists/u);
  assert.equal(readFileSync(join(dir, "pixit.yaml"), "utf8"), "keep my notes\n");
  assert.ok(!existsSync(join(dir, "pics.yaml")));
});

test("interactive setup asks only relevant capabilities and shows their Core sentences", (context) => {
  const dir = fixture();
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  // App role; leave the four deployment answers and five applicable capabilities unanswered.
  const result = run(dir, [], `3\n${"\n".repeat(9)}`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /What does your product do\?/u);
  assert.match(result.stdout, /Core 1146: “Only this specification, or a profile registered/u);
  assert.doesNotMatch(result.stdout, /Core 2175:/u);
  assert.match(result.stdout, /App client \(client\): [1-9]\d* cases/u);
});

test("combined roles retain both published plan scopes, and invalid options cannot start a run", (context) => {
  const dir = fixture();
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const rejected = run(dir, ["--target", "not-a-real-target"]);
  assert.equal(rejected.status, 1);
  assert.ok(!existsSync(join(dir, "pics.yaml")));
  const result = withAnswers(dir, { roles: ["resource-server", "authorization-server"] });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Authorization server \(authorization-server\): [1-9]\d* cases/u);
  assert.match(result.stdout, /Resource server \(resource-server\): [1-9]\d* cases/u);
  assert.match(worksheets(dir).pics, /roles: \["resource-server","authorization-server"\]/u);
});

test("the preview applies the catalog's optional-capability decisions to the matching setup answers", (context) => {
  const dir = fixture();
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const result = withAnswers(dir, {
    roles: ["authorization-server", "resource-server"],
    topology: "co-located",
    capabilities: {
      "multiple-http-contracts": false,
      "multi-grant-credentials": false,
      "non-expiring-tokens": false,
      "confidential-clients": false,
      "extension-profiles": false,
      "refresh-tokens": false,
      views: false,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const expected: Readonly<Record<string, readonly string[]>> = {
    "multiple-http-contracts": ["8.17-8", "8.17-18"],
    "multi-grant-credentials": ["AS-26"],
    "non-expiring-tokens": ["8.L2000b"],
    "confidential-clients": ["P4-6"],
    "extension-profiles": ["S12-extensions-1"],
    "refresh-tokens": ["P8-1", "P8-2", "P8-3"],
    views: ["5.8-2"],
  };
  for (const [item, ids] of Object.entries(expected)) {
    const dropped = removed(result.stdout, item);
    for (const id of ids) {
      assert.ok(dropped.includes(id), `${item} should drop ${id}`);
    }
    for (const id of dropped) {
      const record = CORE_RECORDS.find((entry) => entry.id === id);
      assert.ok(record, id);
      assert.notEqual(record.trigger.kind, "unconditional", id);
    }
  }
});
