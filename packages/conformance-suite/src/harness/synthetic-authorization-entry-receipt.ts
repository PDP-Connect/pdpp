// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { AuthorizationPrivacyArchive } from "./adapter.ts";

const INVENTORY = "synthetic-authorization-entry-inventory/v1";
const CHRONOLOGY = "synthetic-authorization-entry-chronology/v1";
const EVENTS = ["entry-observed", "owner-authenticated", "owner-interaction-completed"] as const;
const LABEL = /^[a-z][a-z0-9-]{0,47}$/u;
const FIXTURE_ALIAS = /^fixture-[a-z0-9][a-z0-9-]{0,47}$/u;
const SHA256 = /^[a-f0-9]{64}$/u;
const FILE_LIMIT = 16_384;
const ENTRY_LIMIT = 16;

interface DeclaredEntry {
  readonly entryPoint: string;
  readonly transactionAlias: string;
}

type FixtureState = "fixture-matched" | "not-verified";
type Reason =
  | "inventory-missing"
  | "inventory-invalid"
  | "entry-not-declared"
  | "chronology-missing"
  | "chronology-invalid"
  | "wrong-lineage"
  | "fixture-matched";

interface FixtureInspection extends Pick<AuthorizationPrivacyArchive, "supportedEntryPoints"> {
  readonly entries: readonly { readonly entryPoint: string; readonly chronology: FixtureState }[];
  readonly productCoverage: "not-verified";
  readonly reason: Reason;
}

function record(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return;
  }
  const fields = value as Record<string, unknown>;
  return Object.keys(fields).length === keys.length && keys.every((key) => Object.hasOwn(fields, key))
    ? fields
    : undefined;
}

function parse(file: string): unknown {
  if (Buffer.byteLength(file) > FILE_LIMIT) {
    return undefined;
  }
  try {
    return JSON.parse(file) as unknown;
  } catch {
    return undefined;
  }
}

function declaredEntries(file: string): readonly DeclaredEntry[] | undefined {
  const value = record(parse(file), ["schema", "entries"]);
  const entries = value?.entries;
  if (value?.schema !== INVENTORY || !Array.isArray(entries) || !entries.length || entries.length > ENTRY_LIMIT) {
    return;
  }
  const subjects: DeclaredEntry[] = [];
  const entryPoints = new Set<string>();
  const aliases = new Set<string>();
  for (const row of entries) {
    const entry = record(row, ["entryPoint", "transactionAlias"]);
    const entryPoint = entry?.entryPoint;
    const transactionAlias = entry?.transactionAlias;
    if (
      typeof entryPoint !== "string" ||
      !LABEL.test(entryPoint) ||
      entryPoints.has(entryPoint) ||
      typeof transactionAlias !== "string" ||
      !FIXTURE_ALIAS.test(transactionAlias) ||
      aliases.has(transactionAlias)
    ) {
      return;
    }
    entryPoints.add(entryPoint);
    aliases.add(transactionAlias);
    subjects.push({ entryPoint, transactionAlias });
  }
  return subjects;
}

function checkChronology(subject: DeclaredEntry, inventoryFile: string, chronologyFile: string): Reason {
  const capture = record(parse(chronologyFile), [
    "schema",
    "inventorySha256",
    "entryPoint",
    "transactionAlias",
    "complete",
    "events",
  ]);
  if (
    capture?.schema !== CHRONOLOGY ||
    typeof capture.inventorySha256 !== "string" ||
    !SHA256.test(capture.inventorySha256) ||
    typeof capture.entryPoint !== "string" ||
    !LABEL.test(capture.entryPoint) ||
    typeof capture.transactionAlias !== "string" ||
    !FIXTURE_ALIAS.test(capture.transactionAlias) ||
    capture.complete !== true ||
    !Array.isArray(capture.events) ||
    capture.events.length !== EVENTS.length
  ) {
    return "chronology-invalid";
  }
  if (
    capture.inventorySha256 !== createHash("sha256").update(inventoryFile).digest("hex") ||
    capture.entryPoint !== subject.entryPoint ||
    capture.transactionAlias !== subject.transactionAlias
  ) {
    return "wrong-lineage";
  }
  let previousOrder = -1;
  for (const [index, row] of capture.events.entries()) {
    const event = record(row, ["kind", "transactionAlias", "order"]);
    if (
      !event ||
      event.kind !== EVENTS[index] ||
      typeof event.order !== "number" ||
      !Number.isSafeInteger(event.order) ||
      event.order <= previousOrder
    ) {
      return "chronology-invalid";
    }
    if (event.transactionAlias !== subject.transactionAlias) {
      return "wrong-lineage";
    }
    previousOrder = event.order;
  }
  return "fixture-matched";
}

/**
 * Inspect the two sanitized local fixture file contents explicitly supplied by the caller.
 * No file acquisition, target adapter or product evidence is provided by this function.
 */
export function inspectSyntheticAuthorizationEntry(
  entryPoint: string,
  inventoryFile?: string,
  chronologyFile?: string
): FixtureInspection {
  const declared = inventoryFile === undefined ? undefined : declaredEntries(inventoryFile);
  const supportedEntryPoints = declared?.map((entry) => entry.entryPoint) ?? [];
  const finish = (reason: Reason): FixtureInspection => ({
    supportedEntryPoints,
    entries: supportedEntryPoints.map((entry) => ({
      entryPoint: entry,
      chronology: reason === "fixture-matched" && entry === entryPoint ? "fixture-matched" : "not-verified",
    })),
    productCoverage: "not-verified",
    reason,
  });
  if (inventoryFile === undefined || !declared) {
    return finish(inventoryFile === undefined ? "inventory-missing" : "inventory-invalid");
  }
  const subject = declared.find((entry) => entry.entryPoint === entryPoint);
  if (!subject) {
    return finish("entry-not-declared");
  }
  return finish(
    chronologyFile === undefined ? "chronology-missing" : checkChronology(subject, inventoryFile, chronologyFile)
  );
}
