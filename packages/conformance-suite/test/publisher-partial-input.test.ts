// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A document a publisher supplies badly, or only in part, is an input problem and never a suite error: it reads as
// incomplete and says so. A rule the part that was supplied already breaks is still a failure. A claim that a rule
// does not apply is never decided from the file that makes the claim. (The 12-12 attempt at this role read a partly
// supplied clause as a suite error; a review found that.)

import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateDocument } from "../src/publisher/run.ts";
import { referenceTargets } from "../src/publisher/reference.ts";

const encode = (text: string) => new TextEncoder().encode(text);
const ROLES = ["client", "authorization-server"] as const;
const statusOf = (target: string, bytes: Uint8Array) =>
  Object.values(evaluateDocument(target, bytes, ROLES)).map(({ status }) => status);

const UNREADABLE: readonly (readonly [string, string])[] = [
  ["truncated JSON", '{"streams":[{"name":"a"'],
  ["not JSON", "hello"],
  ["empty file", ""],
  ["a JSON array", "[]"],
];

test("an unreadable document of every kind reads incomplete and never throws", () => {
  for (const target of ["runtime-output", "registry-entry", "report-full", "report-shareable", "profile-7.8-2"]) {
    for (const [label, text] of UNREADABLE) {
      const result = evaluateDocument(target, encode(text), ROLES);
      for (const [check, { status, findings, reasonCode }] of Object.entries(result)) {
        assert.equal(status, "incomplete", `${target} ${check} ${label}`);
        assert.deepEqual(findings, {}, `${target} ${check} ${label}`);
        assert.match(reasonCode ?? "", /document-unreadable$/u, `${target} ${check} ${label}`);
      }
    }
  }
});

test("a published assessment is not read: it reads incomplete and never throws", () => {
  const assessment = encode(JSON.stringify({ version: 3, records: [], required: [] }));
  for (const target of ["report-full", "report-shareable"]) {
    for (const [check, { status, findings }] of Object.entries(evaluateDocument(target, assessment, ROLES))) {
      assert.equal(status, "incomplete", `${target} ${check}`);
      assert.deepEqual(findings, {}, `${target} ${check}`);
    }
  }
});

test("an empty object decides nothing", () => {
  for (const target of ["runtime-output", "registry-entry", "profile-7.8-2"]) {
    for (const status of statusOf(target, encode("{}"))) {
      assert.equal(status, "incomplete", target);
    }
  }
});

test("a runtime output that holds only some records decides only the rules those records can break", () => {
  const upsertOnly = encode(
    JSON.stringify({
      streams: [{ name: "a", primary_key: ["id"] }],
      records: [{ stream: "a", op: "upsert", key: ["x"], data: { id: "x" } }],
    })
  );
  const [result] = Object.values(evaluateDocument("runtime-output", upsertOnly, ROLES));
  assert.equal(result?.status, "incomplete");
  // No delete in the document: 4.6-1a is not decided, not passed.
  assert.equal(result?.findings["4.6-1a"], "incomplete");
  assert.equal(result?.findings["4.6-2"], "pass");
});

test("a rule the supplied part already breaks fails even though the rest is missing", () => {
  const brokenDelete = encode(
    JSON.stringify({
      streams: [{ name: "a", primary_key: ["id"] }],
      records: [{ stream: "a", op: "delete", key: ["x"], data: {} }],
    })
  );
  const [result] = Object.values(evaluateDocument("runtime-output", brokenDelete, ROLES));
  assert.equal(result?.status, "fail");
  assert.equal(result?.findings["4.6-1a"], "fail");
  assert.equal(result?.findings["4.6-5a"], "incomplete");
});

test("a claim of not applicable is never decided from the file that makes it", () => {
  const entry = encode(JSON.stringify({ applicability: "not-applicable" }));
  const [result] = Object.values(evaluateDocument("registry-entry", entry, ROLES));
  assert.equal(result?.status, "incomplete");
  const conforming = referenceTargets()["profile-7.8-2"]?.conforming;
  assert.ok(conforming);
  const claim = { ...JSON.parse(new TextDecoder().decode(conforming.bytes)), applicability: "not-applicable" };
  for (const status of statusOf("profile-7.8-2", encode(JSON.stringify(claim)))) {
    assert.equal(status, "incomplete");
  }
});

test("a profile observation file with a part removed credits no finding as a pass", () => {
  const conforming = referenceTargets()["profile-7.8-2"]?.conforming;
  assert.ok(conforming);
  const whole = JSON.parse(new TextDecoder().decode(conforming.bytes));
  // The whole file credits its findings; each cut file credits none, and reads incomplete.
  const wholeResult = Object.values(evaluateDocument("profile-7.8-2", conforming.bytes, ROLES))[0];
  assert.ok(Object.values(wholeResult?.findings ?? {}).includes("pass"));
  for (const part of ["evidence", "profile"]) {
    const cut = { ...whole };
    delete cut[part];
    const [result] = Object.values(evaluateDocument("profile-7.8-2", encode(JSON.stringify(cut)), ROLES));
    assert.equal(result?.status, "incomplete", part);
    assert.ok(!Object.values(result?.findings ?? {}).includes("pass"), part);
  }
});

test("KNOWN GAP: a file with no subject still credits its findings, and reads incomplete at file level", () => {
  // The observation check does not bind the file to the subject it names, so per-finding passes survive the removal
  // of the subject. The file-level status stays incomplete (the check caps a synthetic file), so no record bucket
  // depends on it; a deployment-provenance file needs the binding first. docs/publisher-reference-targets.md lists it.
  const conforming = referenceTargets()["profile-7.8-2"]?.conforming;
  assert.ok(conforming);
  const cut = JSON.parse(new TextDecoder().decode(conforming.bytes));
  delete cut.subject;
  const [result] = Object.values(evaluateDocument("profile-7.8-2", encode(JSON.stringify(cut)), ROLES));
  assert.equal(result?.status, "incomplete");
  assert.ok(Object.values(result?.findings ?? {}).includes("pass"));
});
