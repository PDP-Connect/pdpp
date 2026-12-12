// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { EvidenceOfCondition } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import type { CoreCondition } from "../requirements/catalog.ts";

/**
 * pass: the document meets the rule. fail: it breaks it. incomplete: the document cannot show either. not-applicable:
 * the rule's Core condition does not hold for what the document reports, and `condition` names it.
 */
export type FindingStatus = "pass" | "fail" | "incomplete" | "not-applicable";

export interface Finding {
  /** The record's own Core condition, on a Not applicable finding only. */
  readonly condition?: CoreCondition;
  readonly evidence?: EvidenceOfCondition;
  readonly need?: Reason<NeedCode>;
  readonly reason: string;
  readonly rule: string;
  readonly status: FindingStatus;
}

export interface DocumentInspection {
  readonly actor: "collection-runtime" | "conformance-report-publisher" | "registry-maintainer";
  readonly check: string;
  readonly documentSha256: string;
  readonly findings: readonly Finding[];
  readonly status: Exclude<FindingStatus, "not-applicable">;
}

export const sha256 = (value: Uint8Array | string): string => createHash("sha256").update(value).digest("hex");

export function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function rows(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

export const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/**
 * Fail outranks incomplete, and incomplete outranks pass: a document passes only when every rule passed or did not
 * apply.
 */
export function rollUp(findings: readonly Finding[]): Exclude<FindingStatus, "not-applicable"> {
  if (findings.some(({ status }) => status === "fail")) {
    return "fail";
  }
  return findings.some(({ status }) => status === "incomplete") ? "incomplete" : "pass";
}

export function inspection(
  actor: DocumentInspection["actor"],
  check: string,
  bytes: Uint8Array,
  findings: readonly Finding[]
): DocumentInspection {
  return { actor, check, documentSha256: sha256(bytes), findings, status: rollUp(findings) };
}

export class InvalidPublisherDocument extends Error {}

export function parseDocument(bytes: Uint8Array): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    throw new InvalidPublisherDocument("The supplied bytes must be readable UTF-8 JSON.", { cause: error });
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidPublisherDocument("The supplied JSON document must be an object.");
  }
  return value as Record<string, unknown>;
}

/** A report-classification status as a finding status: a check that found nothing in scope decides nothing. */
export const classificationStatus = (status: string): FindingStatus =>
  status === "pass" || status === "fail" ? status : "incomplete";
