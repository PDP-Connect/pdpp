// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseDocument } from "yaml";
import type { TargetAdapter } from "../harness/adapter.ts";
import type { Role } from "../requirements/catalog.ts";
import { isCoreRole, SPEC_SOURCE } from "../requirements/catalog.ts";
import type { GuidedCapabilityAnswers } from "./guided-start-catalog.ts";
import { GUIDED_CAPABILITIES, isGuidedItem } from "./guided-start-catalog.ts";

export class WorksheetError extends Error {}

const PICS_FIELDS = [
  "schemaVersion",
  "coreRevision",
  "roles",
  "deployment",
  "topology",
  "separateAuthorizationBroker",
  "hostedAppService",
  "items",
  "recommendationDepartures",
] as const;
const PIXIT_FIELDS = [
  "targetId",
  "targetVersion",
  "baseUrl",
  "authorizationMetadata",
  "ownerReview",
  "authorizationFixture",
  "queryBase",
  "wellKnownPath",
  "streams",
  "resourceFixture",
  "clientFixture",
  "authorizationResourceBoundary",
  "authorizationBroker",
  "dataHolder",
  "holdsRecordPayload",
] as const;
const BINDING_FIELDS = ["targetId", "targetVersion", "baseUrl", "queryBase", "wellKnownPath"] as const;
type BindingField = (typeof BINDING_FIELDS)[number];

interface Pics {
  readonly answers: GuidedCapabilityAnswers;
  readonly roles: readonly Role[];
}

/** Only existing target configuration fields are consumed; worksheet notes don't create hooks or evidence. */
type Pixit = Readonly<Partial<Record<BindingField, string>>>;

export interface RunWorksheets {
  readonly files: readonly string[];
  readonly pics?: Pics;
  readonly pixit?: Pixit;
}

const SAFE_FIELD_NAME = /^[a-z][a-zA-Z0-9-]{0,64}$/u;
const SAFE_ITEM_NAME = /^[a-z][a-z0-9-]{0,64}$/u;
const SAFE_PATH = /^\/(?!\/)[^\s?#]*$/u;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
const nonblank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function unknownFields(row: Record<string, unknown>, allowed: readonly string[], label: string, issues: string[]) {
  for (const key of Object.keys(row)) {
    if (!allowed.includes(key)) {
      issues.push(`${label}: unknown field${SAFE_FIELD_NAME.test(key) ? ` ${key}` : ""}.`);
    }
  }
}

function documentAt(path: string | undefined, fallback: string, directory: string, issues: string[]) {
  const fullPath = resolve(directory, path ?? fallback);
  let text: string;
  try {
    text = readFileSync(fullPath, "utf8");
  } catch (error) {
    if (path !== undefined || (error as NodeJS.ErrnoException).code !== "ENOENT") {
      issues.push(`${fallback}: could not read the worksheet.`);
    }
    return;
  }
  const file = { path: fullPath, row: undefined as Record<string, unknown> | undefined };
  try {
    const document = parseDocument(text, { strict: true, uniqueKeys: true, prettyErrors: false });
    for (const problem of [...document.errors, ...document.warnings]) {
      const line = text.slice(0, problem.pos[0]).split("\n").length;
      issues.push(`${fallback}: invalid YAML at line ${line} (${problem.code}).`);
    }
    if (document.errors.length || document.warnings.length) {
      return file;
    }
    file.row = record(document.toJS({ maxAliasCount: 0 }));
    if (!file.row) {
      issues.push(`${fallback}: expected a mapping.`);
    }
  } catch {
    issues.push(`${fallback}: expected plain YAML values without aliases or custom data types.`);
  }
  return file;
}

const PICS = "pics.yaml";

function readRoles(row: Record<string, unknown>, issues: string[]): Role[] {
  const roles: Role[] = [];
  if (!Array.isArray(row.roles) || row.roles.length === 0) {
    issues.push(`${PICS}: roles must list at least one Core role.`);
    return roles;
  }
  for (const [index, role] of (row.roles as unknown[]).entries()) {
    if (typeof role !== "string" || !isCoreRole(role) || roles.includes(role)) {
      issues.push(`${PICS}: roles[${index}] must be a known, unrepeated Core role.`);
    } else {
      roles.push(role);
    }
  }
  return roles;
}

/** Deployment, topology and the two service flags are notes for the maker; each may be unanswered. */
function checkSetupFields(row: Record<string, unknown>, issues: string[]) {
  const { deployment, topology } = row;
  if (deployment !== undefined && deployment !== null && deployment !== "test" && deployment !== "production") {
    issues.push(`${PICS}: deployment must be test, production or null.`);
  }
  if (topology !== undefined && topology !== null && topology !== "separate" && topology !== "co-located") {
    issues.push(`${PICS}: topology must be separate, co-located or null.`);
  }
  for (const key of ["separateAuthorizationBroker", "hostedAppService"] as const) {
    if (row[key] !== undefined && row[key] !== null && typeof row[key] !== "boolean") {
      issues.push(`${PICS}: ${key} must be true, false or null.`);
    }
  }
}

function readItem(
  entry: unknown,
  index: number,
  roles: readonly Role[],
  seen: Set<string>,
  answers: Partial<Record<keyof GuidedCapabilityAnswers, boolean | null>>,
  issues: string[]
) {
  const label = `${PICS}: items[${index}]`;
  const item = record(entry);
  if (!item) {
    issues.push(`${label}: expected a mapping.`);
    return;
  }
  unknownFields(item, ["item", "answer", "coreLines", "source"], label, issues);
  const { item: id, answer } = item;
  if (!isGuidedItem(id)) {
    issues.push(
      `${label}: unknown capability item${typeof id === "string" && SAFE_ITEM_NAME.test(id) ? ` ${id}` : ""}.`
    );
  } else if (seen.has(id)) {
    issues.push(`${label}: duplicate capability item ${id}.`);
  } else {
    seen.add(id);
    const forRole = GUIDED_CAPABILITIES[id].roles as readonly Role[];
    if (!roles.some((role) => forRole.includes(role))) {
      issues.push(`${label}: ${id} does not apply to the listed roles.`);
    }
    if (typeof answer === "boolean" || answer === null) {
      answers[id] = answer;
    }
  }
  if (typeof answer !== "boolean" && answer !== null) {
    issues.push(`${label}: answer must be true, false or null.`);
  }
  if (item.source !== undefined && !["explicit", "topology", "unanswered"].includes(String(item.source))) {
    issues.push(`${label}: source must be explicit, topology or unanswered.`);
  }
  if (item.coreLines !== undefined && !(Array.isArray(item.coreLines) && item.coreLines.every(Number.isSafeInteger))) {
    issues.push(`${label}: coreLines must be a list of line numbers.`);
  }
}

function checkDepartures(departures: unknown, issues: string[]) {
  if (!Array.isArray(departures)) {
    issues.push(`${PICS}: recommendationDepartures must be a list.`);
    return;
  }
  for (const [index, entry] of (departures as unknown[]).entries()) {
    const label = `${PICS}: recommendationDepartures[${index}]`;
    const departure = record(entry);
    if (!departure) {
      issues.push(`${label}: expected a mapping.`);
      continue;
    }
    unknownFields(departure, ["item", "coreLine", "statement"], label, issues);
    if (!isGuidedItem(departure.item)) {
      issues.push(`${label}: unknown capability item.`);
    }
    if (!Number.isSafeInteger(departure.coreLine)) {
      issues.push(`${label}: coreLine must be a line number.`);
    }
    if (departure.statement !== null && !nonblank(departure.statement)) {
      issues.push(`${label}: statement must be a sentence or null.`);
    }
  }
}

function readPics(row: Record<string, unknown>, issues: string[]): Pics {
  unknownFields(row, PICS_FIELDS, PICS, issues);
  if (row.schemaVersion !== 1) {
    issues.push(`${PICS}: schemaVersion must be 1.`);
  }
  if (row.coreRevision !== undefined && row.coreRevision !== SPEC_SOURCE.revision) {
    issues.push(`${PICS}: coreRevision does not match this suite's locked Core revision.`);
  }
  const roles = readRoles(row, issues);
  checkSetupFields(row, issues);
  const answers: Partial<Record<keyof GuidedCapabilityAnswers, boolean | null>> = {};
  if (Array.isArray(row.items)) {
    const seen = new Set<string>();
    for (const [index, entry] of (row.items as unknown[]).entries()) {
      readItem(entry, index, roles, seen, answers, issues);
    }
  } else {
    issues.push(`${PICS}: items must be a list of item/answer mappings.`);
  }
  const { topology } = row;
  if (
    (topology === "separate" || topology === "co-located") &&
    typeof answers["separated-topology"] === "boolean" &&
    answers["separated-topology"] !== (topology === "separate")
  ) {
    issues.push(`${PICS}: the separated-topology answer conflicts with topology.`);
  }
  if (row.recommendationDepartures !== undefined) {
    checkDepartures(row.recommendationDepartures, issues);
  }
  return { answers, roles };
}

function validBase(value: string): boolean {
  const url = URL.parse(value);
  return (
    !!url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  );
}

function readPixit(row: Record<string, unknown>, issues: string[]): Pixit {
  const name = "pixit.yaml";
  unknownFields(row, ["schemaVersion", "target"], name, issues);
  if (row.schemaVersion !== 1) {
    issues.push(`${name}: schemaVersion must be 1.`);
  }
  const target = record(row.target);
  if (!target) {
    issues.push(`${name}: target must be a mapping.`);
    return {};
  }
  unknownFields(target, PIXIT_FIELDS, `${name}: target`, issues);
  const result: Partial<Record<BindingField, string>> = {};
  for (const key of BINDING_FIELDS) {
    const value = target[key];
    if (value === undefined || value === null) {
      continue;
    }
    if (
      !nonblank(value) ||
      value.trim() !== value ||
      (key === "baseUrl" && !validBase(value)) ||
      ((key === "queryBase" || key === "wellKnownPath") && !SAFE_PATH.test(value))
    ) {
      issues.push(`${name}: target.${key} is not a valid target setting.`);
    } else {
      result[key] = value;
    }
  }
  if (
    target.holdsRecordPayload !== undefined &&
    target.holdsRecordPayload !== null &&
    typeof target.holdsRecordPayload !== "boolean"
  ) {
    issues.push(`${name}: target.holdsRecordPayload must be true, false or null.`);
  }
  return result;
}

function refuse(issues: readonly string[]) {
  if (issues.length) {
    throw new WorksheetError(`Cannot use the run worksheets:\n${issues.map((issue) => `- ${issue}`).join("\n")}`);
  }
}

export function readRunWorksheets(
  options: { readonly directory?: string; readonly pics?: string; readonly pixit?: string } = {}
): RunWorksheets {
  const directory = options.directory ?? process.cwd();
  const issues: string[] = [];
  const picFile = documentAt(options.pics, "pics.yaml", directory, issues);
  const pixitFile = documentAt(options.pixit, "pixit.yaml", directory, issues);
  const pics = picFile?.row ? readPics(picFile.row, issues) : undefined;
  const pixit = pixitFile?.row ? readPixit(pixitFile.row, issues) : undefined;
  refuse(issues);
  const files = [picFile?.path, pixitFile?.path].filter((path) => path !== undefined);
  return { ...(pics && { pics }), ...(pixit && { pixit }), files };
}

export function verifyWorksheetTarget(worksheets: RunWorksheets, target: Pick<TargetAdapter, "roles" | BindingField>) {
  const issues: string[] = [];
  if (worksheets.pics?.roles.some((role) => !target.roles.includes(role))) {
    issues.push("pics.yaml: its roles are not all in the chosen target.");
  }
  for (const key of BINDING_FIELDS) {
    const expected = worksheets.pixit?.[key];
    if (expected !== undefined && expected !== target[key]) {
      issues.push(`pixit.yaml: target.${key} does not match the chosen target configuration.`);
    }
  }
  refuse(issues);
}
