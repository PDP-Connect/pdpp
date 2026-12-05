// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { requirementRecord } from "../src/requirements/records/index.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const BLOB_DECISION = /A protocol decision for the blob resource-server reply/u;

test("Core duties that need separate observations have separate triggers", () => {
  assert.notEqual(requirementRecord("5.R942-3a").trigger, requirementRecord("5.R942-3b").trigger);
  assert.notEqual(requirementRecord("6.R1090-5a").trigger, requirementRecord("6.R1090-5b").trigger);
  assert.notEqual(requirementRecord("6.11-1a").trigger, requirementRecord("6.11-1b").trigger);
  assert.ok(requirementRecord("RS-15b").trigger.kind === "core-condition");
  assert.ok(requirementRecord("RS-15c").trigger.kind === "core-condition");
});

test("dependency-history failure is decided before the fresh control", () => {
  const code = source("../src/tests/record-sync.ts");
  const invalidAcceptance = code.indexOf('expired.status !== 410 || errorBody(expired)?.code !== "cursor_expired"');
  const controlUnavailable = code.indexOf("isNonDecision(control.status)", invalidAcceptance);
  assert.ok(invalidAcceptance >= 0 && controlUnavailable > invalidAcceptance);
});

test("blob bytes are judged only after a decoded list and a decided blob reply", () => {
  const code = source("../src/tests/resource-family-access.ts");
  const gate = code.indexOf("const blob = listDecoded && blobUrl");
  const classify = code.indexOf("seen.expectResponse(\n      blob,", gate);
  assert.ok(gate >= 0 && classify > gate);
  assert.match(code.slice(classify, classify + 700), BLOB_DECISION);
});

test("a signed blob handoff is recognized before generic redirect non-decisions", () => {
  const code = source("../src/tests/resource-server.ts");
  const signedHandoff = code.indexOf("const signedHandoff =");
  const delivery = code.indexOf("response.status === 200 || signedHandoff", signedHandoff);
  const nonDecision = code.indexOf("isNonDecision(response.status)", delivery);
  assert.ok(signedHandoff >= 0 && delivery > signedHandoff && nonDecision > delivery);
});
