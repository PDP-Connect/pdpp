// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { stop } from "../harness/case-stop.ts";
import type { OwnerCaptureShape, OwnerCaptureView } from "../harness/owner-lifecycle.ts";
import { OWNER_CAPTURE_DESTINATIONS } from "../harness/owner-lifecycle.ts";

const PROPERTY = /^[A-Za-z_][A-Za-z0-9_-]*$/u;
const UNSAFE = new Set(["__proto__", "constructor", "prototype"]);

function path(value: unknown, destination = false): readonly string[] | undefined {
  if (typeof value !== "string") {
    return;
  }
  const parts = value.split(".");
  if (
    parts.every(
      (part, index) => (PROPERTY.test(part) && !UNSAFE.has(part)) || (destination && index > 0 && part === "0")
    )
  ) {
    return parts;
  }
  return undefined;
}

function dataEntries(value: unknown): readonly (readonly [string, unknown])[] | undefined {
  if (value === null || typeof value !== "object") {
    return;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return;
  }
  const entries: (readonly [string, unknown])[] = [];
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !descriptor || !Object.hasOwn(descriptor, "value")) {
      return;
    }
    entries.push([key, descriptor.value]);
  }
  return entries;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function read(value: unknown, parts: readonly string[], destination: string): unknown {
  let current = value;
  for (const key of parts) {
    if (!record(current)) {
      badShape(destination);
    }
    const descriptor = Object.getOwnPropertyDescriptor(current, key);
    if (!descriptor) {
      return undefined;
    }
    if (!Object.hasOwn(descriptor, "value")) {
      badShape(destination);
    }
    current = descriptor.value;
  }
  return current;
}

function validShape(shape: OwnerCaptureShape, value: unknown): boolean {
  switch (shape) {
    case "text":
      return typeof value === "string";
    case "nullable-text":
      return value === null || typeof value === "string";
    case "flag":
      return typeof value === "boolean";
    case "text-list":
      return Array.isArray(value) && value.every((part) => typeof part === "string");
    case "object":
      return record(value);
    case "rows":
      return Array.isArray(value) && value.every(record);
    case "json":
      return value !== undefined;
    default:
      return false;
  }
}

function checkValue(
  value: unknown,
  shape: OwnerCaptureShape,
  destination: string,
  allowed: Readonly<Record<string, OwnerCaptureShape>>
) {
  if (!validShape(shape, value)) {
    badShape(destination);
  }
  if (shape !== "object" && shape !== "rows") {
    return;
  }
  // A whole captured object/array can carry optional fields; validate each canonical field it actually carries.
  const prefix = shape === "rows" ? `${destination}.0.` : `${destination}.`;
  const containers: readonly unknown[] = Array.isArray(value) ? value : [value];
  for (const [member, memberShape] of Object.entries(allowed)) {
    if (!member.startsWith(prefix)) {
      continue;
    }
    for (const container of containers) {
      const parts = member.slice(prefix.length).split(".");
      if (parts.length !== 1) {
        continue; // A listed direct object child validates its own descendants.
      }
      const observed = read(container, parts, member);
      if (observed !== undefined) {
        checkValue(observed, memberShape, member, allowed);
      }
    }
  }
}

function mappingError(): never {
  throw stop.fixture("owner-capture-projection", "A data-only owner capture projection with distinct, plain paths.");
}

function missing(destination: string): never {
  throw stop.fixture(
    "owner-capture-projection-field",
    `Captured product field for mapped owner member ${destination}.`
  );
}

function badShape(destination: string): never {
  throw stop.fixture("owner-capture-shape", `A value of the expected shape for mapped owner member ${destination}.`);
}

type From =
  | { readonly kind: "path"; readonly parts: readonly string[] }
  | {
      readonly kind: "row";
      readonly list: readonly string[];
      readonly key: readonly string[];
      readonly field: readonly string[];
    };

function sourceOf(source: unknown): From {
  if (typeof source === "string") {
    const parts = path(source);
    if (!parts) {
      mappingError();
    }
    return { kind: "path", parts };
  }
  const selector = dataEntries(source);
  if (selector?.length !== 3) {
    mappingError();
  }
  const settings = new Map(selector);
  const list = path(settings.get("list"));
  const key = path(settings.get("key"));
  const field = path(settings.get("field"));
  if (!(list && key && field)) {
    mappingError();
  }
  return { kind: "row", list, key, field };
}

function overlaps(a: readonly string[], b: readonly string[]): boolean {
  return a.slice(0, Math.min(a.length, b.length)).every((part, index) => part === b[index]);
}

function write(output: Record<string, unknown>, parts: readonly string[], value: unknown) {
  let container: object = output;
  for (const [index, key] of parts.entries()) {
    if (index === parts.length - 1) {
      if (Object.hasOwn(container, key)) {
        mappingError();
      }
      Reflect.set(container, key, structuredClone(value));
    } else {
      const array = parts[index + 1] === "0";
      if (!Object.hasOwn(container, key)) {
        Reflect.set(container, key, array ? [] : {});
      }
      const child: unknown = Reflect.get(container, key);
      if (child === null || typeof child !== "object" || Array.isArray(child) !== array) {
        mappingError();
      }
      container = child;
    }
  }
}

/** A projection reads values from captured JSON only, with the grant ID supplied by the case. */
export function projectOwnerCapture(
  json: unknown,
  mapping: unknown,
  view: OwnerCaptureView,
  grantId?: string
): Readonly<Record<string, unknown>> {
  const entries = dataEntries(mapping);
  if (!entries?.length) {
    mappingError();
  }
  const allowed = OWNER_CAPTURE_DESTINATIONS[view];
  const inputs: (readonly string[])[] = [];
  const outputs: (readonly string[])[] = [];
  const fields = entries.map(([destination, source]) => {
    const out = path(destination, true);
    const shape = Object.hasOwn(allowed, destination) ? allowed[destination] : undefined;
    if (!(out && shape) || outputs.some((other) => overlaps(out, other))) {
      mappingError();
    }

    const from = sourceOf(source);
    const slots = out.filter((part) => part === "0").length;
    if (slots > 1 || (slots === 1 && from.kind !== "row")) {
      mappingError();
    }
    const sourcePath = from.kind === "path" ? from.parts : [...from.list, ...from.field];
    if (inputs.some((other) => overlaps(sourcePath, other))) {
      mappingError();
    }
    inputs.push(sourcePath);
    outputs.push(out);
    return { destination, out, from, shape };
  });

  const output: Record<string, unknown> = {};
  for (const { destination, out, from, shape } of fields) {
    let value: unknown;
    if (from.kind === "path") {
      value = read(json, from.parts, destination);
    } else {
      const rows = read(json, from.list, destination);
      if (rows === undefined || grantId === undefined) {
        missing(destination);
      }
      if (!Array.isArray(rows)) {
        badShape(destination);
      }
      const matches = rows.filter((row) => {
        const key = read(row, from.key, destination);
        if (key !== undefined && typeof key !== "string") {
          badShape(destination);
        }
        return key === grantId;
      });
      if (matches.length > 1) {
        badShape(destination);
      }
      if (matches.length === 0) {
        missing(destination);
      }
      value = read(matches[0], from.field, destination);
    }
    if (value === undefined) {
      missing(destination);
    }
    checkValue(value, shape, destination, allowed);
    write(output, out, value);
  }
  return output;
}
