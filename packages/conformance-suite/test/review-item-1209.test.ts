// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";
import {
  buildReviewItem,
  formatReviewJudgements,
  parseReviewJudgements,
  resolveReviewJudgement,
  reviewJudgementKey,
} from "../src/review/item.ts";

// Synthetic fixture bytes only: no rendering, browser, network, or target I/O.
const capture = {
  capturedAt: "2026-12-09T12:00:00Z",
  html: Buffer.from("<main>Synthetic preview</main>"),
  htmlPath: "captures/preview.html",
  image: Buffer.from("synthetic-image-fixture"),
  imagePath: "captures/preview.png",
};
const seed = {
  checklist: [
    { coreLine: "Core synthetic line 1", duty: "Describe the retained use", recordId: "EX-2a" },
    { coreLine: "Core synthetic line 2", duty: "Describe when deletion is possible", recordId: "EX-2b" },
  ],
  machineChecks: [{ detail: "Synthetic fixture label matched", outcome: "pass" as const, recordId: "EX-1" }],
  recordId: "EX-2",
  role: "authorization-server",
  specSha256: "1".repeat(64),
  suiteSha256: "2".repeat(64),
  target: { adapterFixtureSha256: "3".repeat(64), deploymentSha256: "4".repeat(64) },
};
const entry = {
  answers: { "EX-2b": "yes", "EX-2a": "yes" },
  evidenceMode: "judged by the maker",
  judge: "synthetic-maker",
  judgedOn: "2026-12-09",
  verdict: "pass",
};
const item = buildReviewItem(seed, capture);
const key = reviewJudgementKey(item.recordId, item.capture.sha256);
const load = (value: unknown) => parseReviewJudgements(JSON.stringify({ [key]: value }));

test("starts pending, retains machine checks, and does not copy captured bytes into the row", () => {
  assert.equal(item.status, "pending");
  assert.deepEqual(item.machineChecks, seed.machineChecks);
  assert.deepEqual(item.checklist, seed.checklist);
  assert.equal(item.judgement, undefined);
  assert.equal(resolveReviewJudgement(item, parseReviewJudgements("{}")).reason, "review:pending");
  assert.equal(JSON.stringify(item).includes("synthetic-image-fixture"), false);
  assert.equal(JSON.stringify(item).includes("<main>"), false);
  assert.equal(buildReviewItem(seed, { ...capture, capturedAt: "2026-12-09T12:01:00Z" }).capture.sha256, item.capture.sha256);
  assert.notEqual(buildReviewItem(seed, { ...capture, image: Buffer.from("different image") }).capture.sha256, item.capture.sha256);
});

test("validates exact checklist answers, and round-trips maker judgement deterministically", () => {
  const file = formatReviewJudgements(load(entry));
  assert.equal(file, formatReviewJudgements(parseReviewJudgements(file)));
  const result = resolveReviewJudgement(item, parseReviewJudgements(file));
  assert.equal(result.item.status, "pass");
  assert.equal(result.item.judgement?.evidenceMode, "judged by the maker");
  assert.equal(result.item.judgement?.captureSha256, item.capture.sha256);
  assert.deepEqual(result.staleKeys, []);
  const incomplete = load({ ...entry, answers: { "EX-2a": "yes", "EX-other": "yes" } });
  assert.equal(resolveReviewJudgement(item, incomplete).invalid, "incomplete-checklist");
  const failEntry = { ...entry, answers: { ...entry.answers, "EX-2a": "no" } };
  assert.equal(resolveReviewJudgement(item, load(failEntry)).invalid, "inconsistent-verdict");
  assert.equal(resolveReviewJudgement(item, load({ ...failEntry, verdict: "fail" })).item.status, "fail");
});

test("changed exact capture bytes invalidate an old judgement and report the stale key", () => {
  const changed = buildReviewItem(seed, { ...capture, html: Buffer.concat([capture.html, Buffer.from("\n")]) });
  assert.notEqual(changed.capture.sha256, item.capture.sha256);
  const result = resolveReviewJudgement(changed, load(entry));
  assert.equal(result.item.status, "pending");
  assert.equal(result.reason, "review:pending");
  assert.deepEqual(result.staleKeys, [key]);
  assert.equal(result.item.judgement, undefined);
});

test("a supplied synthetic machine check failure cannot be overridden by positive judgement", () => {
  const failing = buildReviewItem(
    { ...seed, machineChecks: [{ detail: "Synthetic fixture label did not match", outcome: "fail", recordId: "EX-1" }] },
    capture,
  );
  assert.equal(failing.status, "fail");
  const result = resolveReviewJudgement(failing, load(entry));
  assert.equal(result.item.status, "fail");
  assert.equal(result.item.judgement?.verdict, "pass");
});

test("independence is not inferred without the maker ID, or when the IDs match", () => {
  const independent = load({ ...entry, evidenceMode: "judged independently" });
  assert.equal(resolveReviewJudgement(item, independent).invalid, "independence-not-established");
  assert.equal(resolveReviewJudgement(item, independent, "synthetic-maker").item.status, "pending");
  assert.equal(resolveReviewJudgement(item, independent, "other-id").item.status, "pass");
});

test("processed judgements are never carried in memory when the entry is removed", () => {
  const judged = resolveReviewJudgement(item, load(entry)).item;
  const unresolved = resolveReviewJudgement(judged, parseReviewJudgements("{}"));
  assert.equal(unresolved.item.status, "pending");
  assert.equal(unresolved.item.judgement, undefined);
});
