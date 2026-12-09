// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { stop } from "../harness/case-stop.ts";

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

function read(value: unknown, parts: readonly string[]): unknown {
  let current = value;
  for (const key of parts) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) {
      return;
    }
    current = Object.getOwnPropertyDescriptor(current, key)?.value;
  }
  return current;
}

function mappingError(): never {
  throw stop.fixture("owner-capture-projection", "A data-only owner capture projection with distinct, plain paths.");
}

function missing(destination: string): never {
  throw stop.fixture("owner-capture-projection-field", `Captured product field for mapped owner member ${destination}.`);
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

/** A projection reads values from the captured JSON only, with the grant ID supplied by the case. */
export function projectOwnerCapture(
  json: unknown,
  mapping: unknown,
  grantId?: string
): Readonly<Record<string, unknown>> {
  const entries = dataEntries(mapping);
  if (!entries?.length) {
    mappingError();
  }

  const output: Record<string, unknown> = {};
  const destinations = new Set(entries.map(([destination]) => destination));
  for (const [destination, source] of entries) {
    const out = path(destination, true);
    if (
      !out ||
      [...destinations].some((other) => other !== destination && destination.startsWith(`${other}.`))
    ) {
      mappingError();
    }

    let value: unknown;
    if (typeof source === "string") {
      const from = path(source);
      if (!from) {
        mappingError();
      }
      value = read(json, from);
    } else {
      const selector = dataEntries(source);
      if (selector?.length !== 3) {
        mappingError();
      }
      const settings = new Map(selector);
      const rows = path(settings.get("list"));
      const key = path(settings.get("key"));
      const field = path(settings.get("field"));
      if (!rows || !key || !field) {
        mappingError();
      }
      const selected = read(json, rows);
      if (grantId === undefined || !Array.isArray(selected)) {
        missing(destination);
      }
      const matches = selected.filter((row) => read(row, key) === grantId);
      if (matches.length !== 1) {
        missing(destination);
      }
      value = read(matches[0], field);
    }
    if (value === undefined) {
      missing(destination);
    }
    write(output, out, value);
  }
  return output;
}
