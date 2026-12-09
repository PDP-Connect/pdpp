// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { RequirementRecord } from "./catalog.ts";
import { SPEC_SOURCE } from "./catalog.ts";
import type { DeclaredInapplicability } from "./declared-outcomes.ts";
import { inapplicabilityProblem } from "./declared-outcomes.ts";
import { CORE_RECORDS } from "./records/index.ts";

export interface StatementItem {
  readonly coreLine: number;
  readonly coreText: string;
  readonly recordId: string;
  readonly statement: string;
}

export interface StatementList {
  readonly coreRevision: string;
  readonly listDigest: string;
  readonly schemaVersion: 1;
  readonly statements: readonly StatementItem[];
  readonly suiteRelease: string;
}

export type StatementAnswerStatus = "meets" | "does-not-meet" | "not-applicable";

export interface StatementAnswer {
  readonly evidenceUrl?: string;
  readonly reason?: string;
  readonly recordId: string;
  readonly status: StatementAnswerStatus;
}

export interface StatementAnswers {
  readonly answers: readonly StatementAnswer[];
  readonly listDigest: string;
  readonly product: string;
  readonly revision: string;
  readonly schemaVersion: 1;
  readonly suiteRelease: string;
}

const statementRecords = CORE_RECORDS.filter(({ evidenceMethod }) => evidenceMethod === "signed-statement");
const byId = new Map(statementRecords.map((record) => [record.id, record]));

export class StatementAnswersError extends Error {}

/** Catalog order and fixed-position fields make the digest independent of object key order and JSON indentation. */
export function buildStatementList(suiteRelease: string): StatementList {
  const statements = statementRecords.map(
    ({ id, coreLine, text }): StatementItem => ({
      recordId: id,
      coreLine,
      coreText: text,
      statement: `This product revision meets the Core duty ${id}: ${text}`,
    })
  );
  const canonical = statements.map(({ recordId, coreLine, coreText, statement }) => [
    recordId,
    coreLine,
    coreText,
    statement,
  ]);
  return {
    schemaVersion: 1,
    suiteRelease,
    coreRevision: SPEC_SOURCE.revision,
    listDigest: createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex"),
    statements,
  };
}

const textValue = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function objectValue(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new StatementAnswersError("Expected a JSON object in the statement answer file.");
  }
  return value as Record<string, unknown>;
}

function answerStatus(value: unknown): StatementAnswerStatus {
  if (value === "meets" || value === "does-not-meet" || value === "not-applicable") {
    return value;
  }
  throw new StatementAnswersError("A statement answer must be meets, does-not-meet or not-applicable.");
}

export function isStatementRecommendation(record: RequirementRecord): boolean {
  return record.level === "should" || record.level === "should-not";
}

/** The author gives the reason, not an independent observation. The Core condition always comes from the catalog. */
export function statementInapplicability(record: RequirementRecord, answer: StatementAnswer): DeclaredInapplicability {
  const { trigger } = record;
  const condition =
    trigger.kind === "unconditional"
      ? { condition: "", coreLine: record.coreLine }
      : { condition: trigger.condition, coreLine: trigger.coreLine };
  return {
    recordId: record.id,
    condition,
    evidence: [{ source: "Product statement answers", observation: answer.reason ?? "" }],
  };
}

function parseAnswer(value: unknown, seen: Set<string>): StatementAnswer {
  const { recordId, status: rawStatus, reason, evidenceUrl } = objectValue(value);
  const record = typeof recordId === "string" ? byId.get(recordId) : undefined;
  if (!record) {
    throw new StatementAnswersError("Unknown recordId in the statement answer file.");
  }
  if (seen.has(record.id)) {
    throw new StatementAnswersError(`Duplicate statement answer for ${record.id}.`);
  }
  seen.add(record.id);
  const status = answerStatus(rawStatus);
  const requiresReason =
    status === "not-applicable" || (status === "does-not-meet" && isStatementRecommendation(record));
  if ((reason !== undefined || requiresReason) && !textValue(reason)) {
    throw new StatementAnswersError(`A nonblank reason is required for this answer to ${record.id}.`);
  }
  if (evidenceUrl !== undefined && !(textValue(evidenceUrl) && URL.canParse(evidenceUrl))) {
    throw new StatementAnswersError(`Evidence URL for ${record.id} must be absolute.`);
  }
  const answer: StatementAnswer = {
    recordId: record.id,
    status,
    ...(typeof reason === "string" && { reason }),
    ...(typeof evidenceUrl === "string" && { evidenceUrl }),
  };
  if (status === "not-applicable") {
    const problem = inapplicabilityProblem(record, statementInapplicability(record, answer));
    if (problem) {
      throw new StatementAnswersError(problem);
    }
  }
  return answer;
}

/** Parse inert JSON values only. No URL is requested and no answer is applied until the entire file validates. */
export function readStatementAnswers(value: unknown, suiteRelease: string): StatementAnswers {
  const input = objectValue(value);
  const list = buildStatementList(suiteRelease);
  if (input.schemaVersion !== 1) {
    throw new StatementAnswersError("The statement answer schemaVersion must be 1.");
  }
  if (input.suiteRelease !== list.suiteRelease || input.listDigest !== list.listDigest) {
    throw new StatementAnswersError(
      "Statement answers do not match this suite release and list digest. Generate a new list."
    );
  }
  const { product, revision, answers } = input;
  if (!(textValue(product) && textValue(revision) && Array.isArray(answers))) {
    throw new StatementAnswersError("Statement answers must name a product and revision and contain an answers array.");
  }
  const seen = new Set<string>();
  return {
    schemaVersion: 1,
    suiteRelease: list.suiteRelease,
    listDigest: list.listDigest,
    product,
    revision,
    answers: answers.map((answer: unknown) => parseAnswer(answer, seen)),
  };
}

export function assertStatementSubject(answers: StatementAnswers, product: string, revision: string): void {
  if (answers.product !== product || answers.revision !== revision) {
    throw new StatementAnswersError("Statement answers do not match the product and revision being assessed.");
  }
}
