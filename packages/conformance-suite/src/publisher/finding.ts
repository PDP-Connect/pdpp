// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

/** pass: the document meets the rule. fail: it breaks it. incomplete: the document cannot show either. */
export type FindingStatus = "pass" | "fail" | "incomplete";

export interface Finding {
  readonly reason: string;
  readonly rule: string;
  readonly status: FindingStatus;
}

export interface DocumentInspection {
  readonly actor: "collection-runtime" | "conformance-report-publisher" | "registry-maintainer";
  readonly check: string;
  readonly documentSha256: string;
  readonly findings: readonly Finding[];
  readonly status: FindingStatus;
}

export const sha256 = (value: Uint8Array | string): string => createHash("sha256").update(value).digest("hex");

export function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function rows(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

export const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

/** Fail outranks incomplete, and incomplete outranks pass: a document passes only when every rule passed. */
export function rollUp(findings: readonly Finding[]): FindingStatus {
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

export function parseDocument(bytes: Uint8Array): Record<string, unknown> {
  return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
}
