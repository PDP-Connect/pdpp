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
  readonly op: string;
  readonly primaryKey: readonly string[];
}

/** The two changes Core 4.6 names: a Unicode normalization form, and letter case. */
const normalizedOnly = (stored: string, key: string) =>
  stored !== key && (stored.normalize("NFC") === key.normalize("NFC") || stored.toLowerCase() === key.toLowerCase());

interface Placed {
  /** Records whose op is neither upsert nor delete: the check cannot tell whether one is a delete. */
  readonly unknownOp: readonly number[];
  readonly placed: Envelope[];
  /** Records on a stream the document does not declare, or one declared with no primary key: no key to hold them to. */
  readonly unplaced: readonly number[];
}

/** Every record is placed or named. None is dropped: a record the check cannot place fails, it is not skipped. */
function envelopes(document: Record<string, unknown>): Placed {
  const declared = new Map(
    rows(document.streams).map((stream) => [
      stream.name,
      Array.isArray(stream.primary_key) ? stream.primary_key.map(String) : [],
    ])
  );
  const result: { unknownOp: number[]; placed: Envelope[]; unplaced: number[] } = {
    placed: [],
    unplaced: [],
    unknownOp: [],
  };
  rows(document.records).forEach((record, index) => {
    const primaryKey = declared.get(record.stream);
    if (!primaryKey?.length) {
      result.unplaced.push(index);
      return;
    }
    if (record.op !== undefined && record.op !== "upsert" && record.op !== "delete") {
      result.unknownOp.push(index);
      return;
    }
    const key = Array.isArray(record.key) ? record.key : [record.key];
    result.placed.push({ index, key, op: record.op === "delete" ? "delete" : "upsert", data: object(record.data), primaryKey });
  });
  return result;
}

const where = (list: readonly Envelope[], pick: (envelope: Envelope) => boolean) =>
  list
    .filter(pick)
    .map(({ index }) => `record ${index}`)
    .join(", ");

function deleteRule(list: readonly Envelope[], unknownOp: readonly number[]): Finding {
  if (unknownOp.length > 0) {
    return {
      rule: "4.6-1a",
      status: "fail",
      reason: `op-is-neither-upsert-nor-delete-so-a-delete-cannot-be-told-apart: ${unknownOp.map((i) => `record ${i}`).join(", ")}`,
    };
  }
  const deletes = list.filter(({ op }) => op === "delete");
  if (deletes.length === 0) {
    return { rule: "4.6-1a", status: "incomplete", reason: "no-delete-record-in-the-document" };
  }
  const broken = where(
    deletes,
    ({ data, key, primaryKey }) =>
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
  const compound = list.some(({ key }) => key.length > 1);
  const nonAscii = list.some(({ key }) => key.some((part) => typeof part === "string" && NON_ASCII.test(part)));
  if (!(compound || nonAscii) || list.length === 0) {
    return { rule: "4.6-5a", status: "incomplete", reason: "no-key-that-normalization-could-change" };
  }
  const broken = where(list, ({ data, key, primaryKey }) =>
    key.some((part, at) => {
      const stored = data[primaryKey[at] ?? ""];
      return !text(part) || (typeof stored === "string" && normalizedOnly(stored, part));
    })
  );
  return broken
    ? { rule: "4.6-5a", status: "fail", reason: `key-empty-or-normalized: ${broken}` }
    : { rule: "4.6-5a", status: "pass", reason: "keys-are-non-empty-and-exactly-as-stored" };
}

function identityRule(list: readonly Envelope[], unplaced: readonly number[]): Finding {
  if (unplaced.length > 0) {
    return {
      rule: "4.6-9a",
      status: "fail",
      reason: `record-on-an-undeclared-stream-or-one-with-no-primary-key-so-its-identity-cannot-be-shown: ${unplaced.map((i) => `record ${i}`).join(", ")}`,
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
  const { placed: list, unknownOp, unplaced } = envelopes(parseDocument(bytes));
  return inspection("collection-runtime", "runtime-record-envelope", bytes, [
    deleteRule(list, unknownOp),
    keyStringRule(list),
    storedValueRule(list),
    identityRule(list, unplaced),
  ]);
}
