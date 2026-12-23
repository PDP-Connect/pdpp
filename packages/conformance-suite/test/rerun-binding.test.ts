// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { ConformanceReport } from "../src/report/result.ts";
import { assertRerunTarget } from "../src/report/shareable.ts";

const suiteSha256 = "a".repeat(64);
const specSha256 = "b".repeat(64);
const target: ConformanceReport["target"] = {
  id: "synthetic example",
  version: "build-one",
  baseUrl: "https://private.invalid/resource",
  roles: ["resource-server", "authorization-server"],
  reviewIdentity: { deploymentSha256: "c".repeat(64), adapterFixtureSha256: "d".repeat(64) },
};
const RAW_IDENTITY = /private\.invalid|other\.invalid|other deployment|build-two/u;
const FIXTURE_PINS = /fixture pins/u;
const SAME_TARGET = /same target/u;
const digest = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;

function wire(actual = target) {
  return {
    disclosure: "shareable",
    reportVersion: "3",
    suite: { sha256: suiteSha256 },
    spec: { sha256: specSha256 },
    target: {
      id: digest(actual.id),
      version: digest(actual.version),
      baseUrl: digest(actual.baseUrl),
      roles: actual.roles,
      ...(actual.reviewIdentity && { reviewIdentity: actual.reviewIdentity }),
    },
  };
}

const expected = { suiteSha256, specSha256, target };

test("the pinned rerun uses the original full role set regardless of ordering", () => {
  const reordered = { ...expected, target: { ...target, roles: [...target.roles].reverse() } };
  assert.deepEqual(assertRerunTarget(wire(), reordered), { fixturePinned: true });
  const { reviewIdentity: _removed, ...unpinned } = target;
  const report = wire(unpinned);
  assert.deepEqual(assertRerunTarget(report, expected), { fixturePinned: false });
});

test("the same roles do not qualify a different target, server URL, or fixture", () => {
  for (const other of [
    { ...target, id: "other deployment" },
    { ...target, version: "build-two" },
    { ...target, baseUrl: "https://other.invalid/resource" },
    { ...target, reviewIdentity: { deploymentSha256: "e".repeat(64), adapterFixtureSha256: "d".repeat(64) } },
    { ...target, reviewIdentity: { deploymentSha256: "c".repeat(64), adapterFixtureSha256: "e".repeat(64) } },
  ]) {
    assert.throws(
      () => assertRerunTarget(wire(), { ...expected, target: other }),
      (error: Error) => {
        assert.doesNotMatch(error.message, RAW_IDENTITY);
        return true;
      }
    );
  }
  const { reviewIdentity: _removed, ...unverified } = target;
  assert.throws(() => assertRerunTarget(wire(), { ...expected, target: unverified }), FIXTURE_PINS);
});

test("an isolated client rerun can receive a new fixture peer port", () => {
  const first: ConformanceReport["target"] = { ...target, roles: ["client"], baseUrl: "http://127.0.0.1:40001" };
  const second = { ...first, baseUrl: "http://127.0.0.1:40002" };
  assert.deepEqual(assertRerunTarget(wire(first), { ...expected, target: second }), { fixturePinned: true });

  const mixed: ConformanceReport["target"] = { ...first, roles: ["client", "resource-server"] };
  assert.throws(
    () => assertRerunTarget(wire(mixed), { ...expected, target: { ...mixed, baseUrl: second.baseUrl } }),
    SAME_TARGET
  );
});

test("wrong pins, private diagnostics, unsupported versions, and incomplete role lists cannot bind", () => {
  const report = wire();
  for (const invalid of [
    { ...report, disclosure: "private-diagnostics", diagnostic: "sensitive raw text" },
    { ...report, reportVersion: "1" },
    { ...report, reportVersion: "2" },
    { ...report, suite: { sha256: specSha256 } },
    { ...report, spec: { sha256: suiteSha256 } },
    { ...report, target: { ...report.target, roles: ["resource-server"] } },
    { ...report, target: { ...report.target, roles: ["resource-server", "resource-server"] } },
    { ...report, target: { ...report.target, roles: ["resource-server", "not-a-role"] } },
    { ...report, target: { ...report.target, reviewIdentity: null } },
  ]) {
    assert.throws(() => assertRerunTarget(invalid, expected));
  }
});
