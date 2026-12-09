// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Explicit field contracts for sanitized operator artifacts.
//
// An operator hands the suite records it already holds. The suite never builds
// a token, replays a request or contacts a target to produce them. A contract
// lists every field an artifact may carry and what each one may hold. Anything
// else, including a field that could hold a credential, makes the whole
// artifact unusable. A field's own label ("passed", "revoked") never decides a
// result: the verifier recomputes outcomes from timestamps, digests and counts.

import { findCredentialMaterial } from "./lifecycle-wire-trace.ts";

const SHA256 = /^[0-9a-f]{64}$/u;
const BEARER_PREFIX = /^bearer\s/iu;
const NON_EMPTY_SINGLE_LINE = /^[^\s?#][^\n\r?#]*$/u;
const URL_PATH = /^\/[^\s?#]*$/u;
const MAX_REPORTED = 6;

export type FieldContract =
  | "boolean"
  /** A timestamp as non-negative integer epoch milliseconds. */
  | "epoch-ms"
  | "integer"
  /** A short non-secret label: one line, no query string or fragment. */
  | "label"
  /** An absolute URL path with no query string or fragment. */
  | "path"
  /** Lowercase hex SHA-256 digest. */
  | "sha256"
  | { readonly fields: ObjectContract }
  | { readonly list: FieldContract }
  | { readonly literal: string }
  | { readonly oneOf: readonly string[] }
  | { readonly optional: FieldContract };

export interface ObjectContract {
  readonly [field: string]: FieldContract;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function scalarProblem(value: unknown, kind: "label" | "path" | "sha256"): string | undefined {
  if (typeof value !== "string") {
    return `must be a ${kind === "sha256" ? "SHA-256 digest" : kind} string`;
  }
  if (kind === "sha256") {
    return SHA256.test(value) ? undefined : "must be a lowercase hex SHA-256 digest";
  }
  if (kind === "path") {
    return URL_PATH.test(value) ? undefined : "must be an absolute path without query or fragment";
  }
  if (!NON_EMPTY_SINGLE_LINE.test(value) || BEARER_PREFIX.test(value)) {
    return "must be a short non-secret label";
  }
  return undefined;
}

function leafProblem(value: unknown, contract: FieldContract): string | undefined {
  if (contract === "boolean") {
    return typeof value === "boolean" ? undefined : "must be a boolean";
  }
  if (contract === "integer") {
    return Number.isSafeInteger(value) ? undefined : "must be an integer";
  }
  if (contract === "epoch-ms") {
    return Number.isSafeInteger(value) && (value as number) >= 0 ? undefined : "must be integer epoch milliseconds";
  }
  if (contract === "label" || contract === "path" || contract === "sha256") {
    return scalarProblem(value, contract);
  }
  if ("literal" in contract) {
    return value === contract.literal ? undefined : `must be exactly "${contract.literal}"`;
  }
  if ("oneOf" in contract) {
    return typeof value === "string" && contract.oneOf.includes(value)
      ? undefined
      : `must be one of ${contract.oneOf.join(", ")}`;
  }
  return undefined;
}

function checkObject(value: unknown, fields: ObjectContract, path: string, problems: string[]): void {
  if (!isRecord(value)) {
    problems.push(`${path} must be an object`);
    return;
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key)) {
      problems.push(`${path}.${key} is not a field of the artifact contract`);
    }
  }
  for (const [key, member] of Object.entries(fields)) {
    const isOptional = typeof member === "object" && "optional" in member;
    if (value[key] === undefined && !isOptional) {
      problems.push(`${path}.${key} is missing`);
    } else {
      check(value[key], member, `${path}.${key}`, problems);
    }
  }
}

function checkList(value: unknown, member: FieldContract, path: string, problems: string[]): void {
  if (!Array.isArray(value)) {
    problems.push(`${path} must be a list`);
    return;
  }
  for (const [index, entry] of value.entries()) {
    check(entry, member, `${path}[${index}]`, problems);
  }
}

function check(value: unknown, contract: FieldContract, path: string, problems: string[]): void {
  if (typeof contract === "object" && "optional" in contract) {
    if (value !== undefined) {
      check(value, contract.optional, path, problems);
    }
  } else if (typeof contract === "object" && "fields" in contract) {
    checkObject(value, contract.fields, path, problems);
  } else if (typeof contract === "object" && "list" in contract) {
    checkList(value, contract.list, path, problems);
  } else {
    const problem = leafProblem(value, contract);
    if (problem) {
      problems.push(`${path} ${problem}`);
    }
  }
}

/**
 * Every way `artifact` departs from `contract`, or an empty list. A value shaped
 * like a bearer or signed token, or any field named like a credential, is a
 * departure wherever it appears, even in a field the contract allows.
 */
export function contractProblems(artifact: unknown, contract: ObjectContract, name = "artifact"): string[] {
  const problems: string[] = [];
  const material = findCredentialMaterial(artifact, name);
  if (material) {
    problems.push(`${material} holds credential material. Supply digests and labels only`);
  }
  check(artifact, { fields: contract }, name, problems);
  return problems.slice(0, MAX_REPORTED);
}
