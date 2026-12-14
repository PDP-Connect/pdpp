// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

export const REVIEW_JUDGEMENTS_FILE = "review-judgements.json";

type Verdict = "pass" | "fail";
type Answer = "yes" | "no";
type EvidenceMode = "judged by the maker" | "judged independently";

export interface ReviewJudgement {
  verdict: Verdict;
  evidenceMode: EvidenceMode;
  judge: string;
  judgedOn: string;
  captureSha256: string;
  answers: Record<string, Answer>;
}

export interface ReviewItem {
  recordId: string;
  role: string;
  target: { deploymentSha256: string; adapterFixtureSha256: string };
  specSha256: string;
  suiteSha256: string;
  capture: { htmlPath: string; imagePath: string; sha256: string; capturedAt: string };
  machineChecks: Array<{ recordId: string; outcome: Verdict; detail: string }>;
  checklist: Array<{ recordId: string; coreLine: string; duty: string }>;
  judgement?: ReviewJudgement;
  status: "pending" | Verdict;
}

type ReviewItemSeed = Omit<ReviewItem, "capture" | "judgement" | "status">;
type CaptureInput = Omit<ReviewItem["capture"], "sha256"> & { html: Uint8Array; image: Uint8Array };
type FileJudgement = Omit<ReviewJudgement, "captureSha256">;

export type ReviewJudgements = ReadonlyMap<string, FileJudgement>;
export interface JudgementResolution {
  item: ReviewItem;
  reason?: "review:pending";
  staleKeys: string[];
  invalid?: "incomplete-checklist" | "inconsistent-verdict" | "independence-not-established";
}

const SHA256 = /^[a-f0-9]{64}$/u;
const JUDGEMENT_KEY = /^([\w.-]+)@sha256:([a-f0-9]{64})$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const sha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isAnswer = (value: unknown): value is Answer => value === "yes" || value === "no";

function isEvidencePath(value: string): boolean {
  return value
    .split("/")
    .every((part) => part !== "." && part !== ".." && /^[\w.-]+$/u.test(part));
}

export function captureSha256(html: Uint8Array, image: Uint8Array): string {
  if (html.length === 0 || image.length === 0) {
    throw new Error("Review requires both HTML and image evidence");
  }
  // The manifest has fixed field order/encoding and distinguishes the two media.
  // Paths and capture time are metadata; changes to either exact file are not.
  return sha256(JSON.stringify({ schema: "pdpp-review-capture/1", htmlSha256: sha256(html), imageSha256: sha256(image) }));
}

export function reviewJudgementKey(recordId: string, captureDigest: string): string {
  const key = `${recordId}@sha256:${captureDigest}`;
  if (!JUDGEMENT_KEY.test(key)) {
    throw new Error("Invalid review judgement key");
  }
  return key;
}

/** This constructor cannot interpret prose or create a human judgement. */
export function buildReviewItem(seed: ReviewItemSeed, evidence: CaptureInput): ReviewItem {
  const sha = captureSha256(evidence.html, evidence.image);
  reviewJudgementKey(seed.recordId, sha);
  if (
    ![seed.target.deploymentSha256, seed.target.adapterFixtureSha256, seed.specSha256, seed.suiteSha256].every((digest) =>
      SHA256.test(digest),
    )
  ) {
    throw new Error("Review requires exact deployment, adapter, spec and suite digests");
  }
  if (
    !isEvidencePath(evidence.htmlPath) ||
    !isEvidencePath(evidence.imagePath) ||
    evidence.htmlPath === evidence.imagePath ||
    !validTimestamp(evidence.capturedAt)
  ) {
    throw new Error("Invalid review evidence paths or capture time");
  }
  const checklistIds = new Set<string>();
  for (const { recordId, coreLine, duty } of seed.checklist) {
    reviewJudgementKey(recordId, sha);
    if (!coreLine.trim() || !duty.trim() || checklistIds.has(recordId)) {
      throw new Error("Review checklist needs distinct, cited duties");
    }
    checklistIds.add(recordId);
  }
  if (checklistIds.size === 0) {
    throw new Error("Review checklist cannot be empty");
  }
  return {
    recordId: seed.recordId,
    role: seed.role,
    target: { ...seed.target },
    specSha256: seed.specSha256,
    suiteSha256: seed.suiteSha256,
    capture: { htmlPath: evidence.htmlPath, imagePath: evidence.imagePath, sha256: sha, capturedAt: evidence.capturedAt },
    machineChecks: seed.machineChecks.map(({ recordId, outcome, detail }) => ({ recordId, outcome, detail })),
    checklist: seed.checklist.map(({ recordId, coreLine, duty }) => ({ recordId, coreLine, duty })),
    status: seed.machineChecks.some(({ outcome }) => outcome === "fail") ? "fail" : "pending",
  };
}

function validTimestamp(value: string): boolean {
  if (!UTC_TIMESTAMP.test(value)) {
    return false;
  }
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === (value.includes(".") ? value : value.replace("Z", ".000Z"));
}

function validJudgementDate(value: string): boolean {
  return validTimestamp(DAY.test(value) ? `${value}T00:00:00Z` : value);
}

function readAnswers(value: unknown): Record<string, Answer> {
  if (!isObject(value)) {
    throw new Error("Review answers must be an object");
  }
  const answers: Array<[string, Answer]> = [];
  for (const [recordId, answer] of Object.entries(value)) {
    if (!isAnswer(answer)) {
      throw new Error("Review answers must be yes or no");
    }
    answers.push([recordId, answer]);
  }
  return Object.fromEntries(answers);
}

function readJudgement(value: unknown): FileJudgement {
  if (!isObject(value)) {
    throw new Error("Review judgement must be an object");
  }
  const { judge, judgedOn, verdict, evidenceMode, answers } = value;
  if (
    typeof judge !== "string" ||
    judge.length === 0 ||
    judge !== judge.trim() ||
    typeof judgedOn !== "string" ||
    !validJudgementDate(judgedOn) ||
    (verdict !== "pass" && verdict !== "fail") ||
    (evidenceMode !== "judged by the maker" && evidenceMode !== "judged independently")
  ) {
    throw new Error("Invalid review judgement fields");
  }
  return { judge, judgedOn, verdict, evidenceMode, answers: readAnswers(answers) };
}

export function parseReviewJudgements(content: string): ReviewJudgements {
  const parsed: unknown = JSON.parse(content);
  if (!isObject(parsed)) {
    throw new Error("Review judgements must be an object keyed by record and capture");
  }
  const entries = new Map<string, FileJudgement>();
  for (const [key, value] of Object.entries(parsed)) {
    if (!JUDGEMENT_KEY.test(key)) {
      throw new Error("Invalid review judgement key");
    }
    entries.set(key, readJudgement(value));
  }
  return entries;
}

/** Stable content for the run's review-judgements.json; callers own file I/O. */
export function formatReviewJudgements(judgements: ReviewJudgements): string {
  const file = Object.fromEntries(
    [...judgements.keys()].sort().map((key) => {
      if (!JUDGEMENT_KEY.test(key)) {
        throw new Error("Invalid review judgement key");
      }
      const { judge, judgedOn, verdict, evidenceMode, answers } = readJudgement(judgements.get(key));
      const orderedAnswers = Object.fromEntries(Object.entries(answers).sort(([a], [b]) => Number(a > b) - Number(a < b)));
      return [key, { judge, judgedOn, verdict, evidenceMode, answers: orderedAnswers }];
    }),
  );
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** Does not create judgement evidence; applies only a complete, exact-file entry. */
export function resolveReviewJudgement(
  item: ReviewItem,
  judgements: ReviewJudgements,
  maker?: string,
): JudgementResolution {
  const exactKey = reviewJudgementKey(item.recordId, item.capture.sha256);
  const staleKeys = [...judgements.keys()].filter((key) => key.startsWith(`${item.recordId}@sha256:`) && key !== exactKey).sort();
  const { judgement: _ignored, ...seed } = item;
  const machineFailed = seed.machineChecks.some(({ outcome }) => outcome === "fail");
  const unresolved: JudgementResolution = machineFailed
    ? { item: { ...seed, status: "fail" }, staleKeys }
    : { item: { ...seed, status: "pending" }, staleKeys, reason: "review:pending" };
  const match = judgements.get(exactKey);
  if (!match) {
    return unresolved;
  }
  const checked = readJudgement(match);
  const checklist = seed.checklist;
  if (
    checklist.length !== Object.keys(checked.answers).length ||
    checklist.some(({ recordId }) => !Object.hasOwn(checked.answers, recordId))
  ) {
    return { ...unresolved, invalid: "incomplete-checklist" };
  }
  const verdict = checklist.every(({ recordId }) => checked.answers[recordId] === "yes") ? "pass" : "fail";
  if (checked.verdict !== verdict) {
    return { ...unresolved, invalid: "inconsistent-verdict" };
  }
  if (checked.evidenceMode === "judged independently" && (!maker?.trim() || checked.judge === maker.trim())) {
    return { ...unresolved, invalid: "independence-not-established" };
  }
  return {
    item: {
      ...seed,
      status: machineFailed ? "fail" : verdict,
      judgement: { ...checked, captureSha256: item.capture.sha256 },
    },
    staleKeys,
  };
}
