// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Package `zero`. A product folder may hold `parameters.base.json` and `parts/*.json` instead of one `parameters.json`; the run
// command assembles them itself, so a product needs no generator of its own. The result is what the folder would hold as
// `parameters.json`: base first, then every part in name order. A part is a partial parameters document. The rules:
//   - objects merge key by key;
//   - an array whose items are all objects with a string `name` (such as `clients`) merges by name: a part's item replaces the
//     base's item of that name whole, and items of the same name in two parts merge by these rules;
//   - any other array concatenates, base first, and an item equal to one already there is not added again;
//   - a part's value replaces the base's value;
//   - two parts that set one value differently are an error naming both parts and the path, and so is a value one part sets
//     as an object or array and another as something else.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Root } from "./safe-remove.ts";

type Json = unknown;
type JsonObject = Record<string, Json>;

const isObject = (value: Json): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);
const isNamedList = (value: Json): value is JsonObject[] =>
  Array.isArray(value) && value.length > 0 && value.every((item) => isObject(item) && typeof item.name === "string");
const kind = (value: Json) => (Array.isArray(value) ? "array" : isObject(value) ? "object" : "value");
const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);
const nameOf = (item: Json) => (isObject(item) ? item.name : undefined);

function concatenate(into: Json[], items: Json[]): Json[] {
  const out = [...into];
  for (const item of items) {
    if (!out.some((have) => same(have, item))) {
      out.push(item);
    }
  }
  return out;
}

/** Merge part `b` (file `from`) onto the merged parts so far `a`. `owner` maps each path to the part that set it. */
function mergeParts(a: Json, b: Json, from: string, path: string, owner: Map<string, string>): Json {
  if (a === undefined) {
    claim(b, from, path, owner);
    return b;
  }
  if (kind(a) !== kind(b) || (Array.isArray(a) && isNamedList(a) !== isNamedList(b) && a.length > 0 && (b as Json[]).length > 0)) {
    throw new Error(`${owner.get(path)} and ${from} set ${path} as different kinds of value`);
  }
  if (isObject(a)) {
    const out: JsonObject = { ...a };
    for (const [key, value] of Object.entries(b as JsonObject)) {
      out[key] = mergeParts(a[key], value, from, `${path}.${key}`, owner);
    }
    return out;
  }
  if (Array.isArray(a)) {
    const items = b as Json[];
    if (isNamedList(a) || isNamedList(items)) {
      const out = [...a];
      for (const item of items) {
        const at = out.findIndex((have) => nameOf(have) === nameOf(item));
        const itemPath = `${path}[name=${nameOf(item)}]`;
        if (at < 0) {
          claim(item, from, itemPath, owner);
          out.push(item);
        } else {
          out[at] = mergeParts(out[at], item, from, itemPath, owner);
        }
      }
      return out;
    }
    return concatenate(a, items);
  }
  if (!same(a, b)) {
    throw new Error(`${owner.get(path)} and ${from} set ${path} differently (${JSON.stringify(a)} and ${JSON.stringify(b)})`);
  }
  return a;
}

function claim(value: Json, from: string, path: string, owner: Map<string, string>): void {
  owner.set(path, from);
  if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      claim(child, from, `${path}.${key}`, owner);
    }
  } else if (isNamedList(value)) {
    for (const item of value) {
      claim(item, from, `${path}[name=${item.name}]`, owner);
    }
  }
}

/** Lay the merged parts `b` over the base `a`: the parts win. */
function overlay(a: Json, b: Json): Json {
  if (a === undefined || kind(a) !== kind(b)) {
    return b;
  }
  if (isObject(a)) {
    const out: JsonObject = { ...a };
    for (const [key, value] of Object.entries(b as JsonObject)) {
      out[key] = overlay(a[key], value);
    }
    return out;
  }
  if (Array.isArray(a)) {
    const items = b as Json[];
    if (isNamedList(a) || isNamedList(items)) {
      const out = [...a];
      for (const item of items) {
        const at = out.findIndex((have) => isObject(have) && have.name === nameOf(item));
        if (at < 0) {
          out.push(item);
        } else {
          out[at] = item;
        }
      }
      return out;
    }
    return concatenate(a, items);
  }
  return b;
}

/** True when the folder holds a base to assemble: `parameters.base.json`. */
export function holdsParameterParts(dir: string): boolean {
  return existsSync(join(dir, "parameters.base.json"));
}

/** The text of the folder's parameters document, assembled from `parameters.base.json` and `parts/*.json`. Throws on a conflict. */
export function assembleParameters(dir: string): string {
  const read = (file: string): Json => JSON.parse(readFileSync(join(dir, file), "utf8"));
  let names: string[] = [];
  try {
    names = readdirSync(join(dir, "parts"))
      .filter((name) => name.endsWith(".json"))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  const owner = new Map<string, string>();
  let parts: Json;
  for (const name of names) {
    const part = read(join("parts", name));
    if (!isObject(part)) {
      throw new Error(`parts/${name} is not a JSON object`);
    }
    parts = mergeParts(parts, part, `parts/${name}`, "", owner);
  }
  const base = read("parameters.base.json");
  return `${JSON.stringify(parts === undefined ? base : overlay(base, parts), null, 2)}\n`;
}

/** Write the folder's assembled document to the file the operator named (`assemble --out`). */
export function writeAssembled(dir: string, out: string): void {
  writeFileSync(out, assembleParameters(dir));
}

/** The assembled document in a folder of the run's own; `dispose` removes it. */
export interface AssembledParameters {
  readonly file: string;
  dispose(): void;
}

/** Assemble the folder's parts into a file the run reads as its parameters, or undefined when the folder holds no base. */
export function assembleForRun(dir: string): AssembledParameters | undefined {
  return holdsParameterParts(dir) ? writeForRun(assembleParameters(dir)) : undefined;
}

function writeForRun(text: string): AssembledParameters {
  const root = Root.make("pdpp-params-");
  const file = join(root.path, "parameters.json");
  writeFileSync(file, text, { mode: 0o600 });
  return { file, dispose: () => root.dispose() };
}

/** `run --pin` names: the product's pin and each component's. The suite pin is not one: it must name the running suite. */
const PIN = /^(product|components\.[A-Za-z0-9_.-]+)=(.+)$/u;

/**
 * The parameters a run reads: the folder's base and parts when `product` holds them (and no file was named), with each
 * `--pin NAME=VALUE` set under `subject.pins`; undefined when neither applies, so the run reads the kit's own file.
 */
export function parametersForRun(input: { readonly product?: string; readonly parametersFile: string; readonly pins: readonly string[] }): AssembledParameters | undefined {
  const assembled = input.product && holdsParameterParts(input.product) ? assembleParameters(input.product) : undefined;
  if (input.pins.length === 0) {
    return assembled === undefined ? undefined : writeForRun(assembled);
  }
  const document = JSON.parse(assembled ?? readFileSync(input.parametersFile, "utf8")) as JsonObject;
  const subject = isObject(document.subject) ? document.subject : (document.subject = {});
  const pins = isObject(subject.pins) ? subject.pins : (subject.pins = {});
  for (const given of input.pins) {
    const match = PIN.exec(given);
    if (!match) {
      throw new Error(`--pin ${given}: give product=SHA or components.NAME=DIGEST; the suite pin must name the suite that runs, so it is not set here.`);
    }
    const [, name = "", value = ""] = match;
    if (name === "product") {
      pins.product = value;
    } else {
      const components = isObject(pins.components) ? pins.components : (pins.components = {});
      components[name.slice("components.".length)] = value;
    }
  }
  return writeForRun(`${JSON.stringify(document, null, 2)}\n`);
}
