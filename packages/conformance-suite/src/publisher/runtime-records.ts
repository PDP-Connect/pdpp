// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 4.6 states the RECORD envelope rules a collection runtime meets when it emits records. A runtime's output is a
// document: the stream declarations it ran under and the RECORD envelopes it emitted. This check reads that document
// offline; it never starts a runtime. A document passes a rule only when it holds a record that could have broken it.

import type { DocumentInspection, Finding } from "./finding.ts";
import { inspection, object, parseDocument, rows, text } from "./finding.ts";

const NON_ASCII = /[^ -~]/u;

export const RUNTIME_RECORD_RULES = ["4.6-1a", "4.6-2", "4.6-5a", "4.6-9a"] as const;

interface Envelope {
  readonly data: Record<string, unknown>;
  readonly index: number;
  readonly key: readonly unknown[];
  /** A record with no op is an upsert (Core's default); an op that is neither upsert nor delete is "unknown". */
  readonly op: "upsert" | "delete" | "unknown";
  /** The stream's declared primary key; empty when the stream is undeclared, declared twice, or declared with no usable key. */
  readonly primaryKey: readonly string[];
}

/** The two changes Core 4.6 names: a Unicode normalization form, and letter case. */
const normalizedOnly = (stored: string, key: string) =>
  stored !== key && (stored.normalize("NFC") === key.normalize("NFC") || stored.toLowerCase() === key.toLowerCase());

const usableKey = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === "string" && part.trim() !== "");

/**
 * Every record becomes an envelope. None is dropped and none is left out of a rule: a record the check cannot place
 * (undeclared stream, a stream declared twice, a primary key that is empty or holds a non-text or blank name) keeps an
 * empty primaryKey, and the three rules that need no declaration still run over it.
 */
function envelopes(document: Record<string, unknown>): readonly Envelope[] {
  const declared = new Map<unknown, readonly string[]>();
  const twice = new Set<unknown>();
  for (const stream of rows(document.streams)) {
    if (declared.has(stream.name)) {
      twice.add(stream.name);
    }
    declared.set(stream.name, usableKey(stream.primary_key) ? stream.primary_key : []);
  }
  return rows(document.records).map((record, index) => {
    const op = record.op === undefined || record.op === "upsert" ? "upsert" : record.op === "delete" ? "delete" : "unknown";
    return {
      index,
      key: Array.isArray(record.key) ? record.key : [record.key],
      op,
      data: object(record.data),
      primaryKey: twice.has(record.stream) ? [] : (declared.get(record.stream) ?? []),
    };
  });
}

const where = (list: readonly Envelope[], pick: (envelope: Envelope) => boolean) =>
  list
    .filter(pick)
    .map(({ index }) => `record ${index}`)
    .join(", ");

function deleteRule(list: readonly Envelope[]): Finding {
  const unknownOp = where(list, ({ op }) => op === "unknown");
  if (unknownOp) {
    return {
      rule: "4.6-1a",
      status: "fail",
      reason: `op-is-neither-upsert-nor-delete-so-a-delete-cannot-be-told-apart: ${unknownOp}`,
    };
  }
  const deletes = list.filter(({ op }) => op === "delete");
  if (deletes.length === 0) {
    return { rule: "4.6-1a", status: "incomplete", reason: "no-delete-record-in-the-document" };
  }
  const broken = where(
    deletes,
    ({ data, key, primaryKey }) =>
      primaryKey.length === 0 ||
      primaryKey.length !== key.length ||
      primaryKey.some((field, at) => !(Object.hasOwn(data, field) && data[field] === key[at]))
  );
  return broken
    ? { rule: "4.6-1a", status: "fail", reason: `delete-data-lacks-or-contradicts-primary-key: ${broken}` }
    : { rule: "4.6-1a", status: "pass", reason: "every-delete-carries-its-primary-key" };
}

function keyStringRule(list: readonly Envelope[]): Finding {
  if (list.length === 0) {
    return { rule: "4.6-2", status: "incomplete", reason: "no-record-in-the-document" };
  }
  const broken = where(list, ({ key }) => key.some((part) => typeof part !== "string"));
  return broken
    ? { rule: "4.6-2", status: "fail", reason: `key-component-is-not-a-string: ${broken}` }
    : { rule: "4.6-2", status: "pass", reason: "every-key-component-is-a-string" };
}

function storedValueRule(list: readonly Envelope[]): Finding {
  const defect = (envelope: Envelope) => {
    const { data, key, primaryKey } = envelope;
    return key.length === 0 || key.some((part, at) => {
      const stored = data[primaryKey[at] ?? ""];
      return !text(part) || (typeof stored === "string" && normalizedOnly(stored, part));
    });
  };
  // An empty or altered key fails whatever else the document holds. Only a pass needs a key that normalization could change.
  const broken = where(list, defect);
  if (broken) {
    return { rule: "4.6-5a", status: "fail", reason: `key-empty-or-normalized: ${broken}` };
  }
  const compound = list.some(({ key }) => key.length > 1);
  const nonAscii = list.some(({ key }) => key.some((part) => typeof part === "string" && NON_ASCII.test(part)));
  if (!(compound || nonAscii) || list.length === 0) {
    return { rule: "4.6-5a", status: "incomplete", reason: "no-key-that-normalization-could-change" };
  }
  return { rule: "4.6-5a", status: "pass", reason: "keys-are-non-empty-and-exactly-as-stored" };
}

function identityRule(list: readonly Envelope[]): Finding {
  const unplaced = where(list, ({ primaryKey }) => primaryKey.length === 0);
  if (unplaced) {
    return {
      rule: "4.6-9a",
      status: "fail",
      reason: `record-on-an-undeclared-or-twice-declared-stream-or-one-with-no-usable-primary-key-so-its-identity-cannot-be-shown: ${unplaced}`,
    };
  }
  if (list.length === 0) {
    return { rule: "4.6-9a", status: "incomplete", reason: "no-record-in-the-document" };
  }
  const broken = where(
    list,
    ({ data, key, primaryKey }) =>
      primaryKey.length !== key.length ||
      primaryKey.some((field, at) => {
        const stored = data[field];
        const part = key[at];
        return !(typeof stored === "string" && typeof part === "string" && stored === part);
      })
  );
  return broken
    ? { rule: "4.6-9a", status: "fail", reason: `data-key-fields-differ-from-key: ${broken}` }
    : { rule: "4.6-9a", status: "pass", reason: "data-key-fields-equal-key-in-order" };
}

/** Evaluate one runtime output document. The result names the rule that each finding decides. */
export function inspectRuntimeRecords(bytes: Uint8Array): DocumentInspection {
  const list = envelopes(parseDocument(bytes));
  return inspection("collection-runtime", "runtime-record-envelope", bytes, [
    deleteRule(list),
    keyStringRule(list),
    storedValueRule(list),
    identityRule(list),
  ]);
}
