// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The kit's target.json (ADAPTER-CONTRACT.md section 2): validated against its schema, with `{ "env": NAME }`
// references resolved from the environment the launcher's `up` printed. A reference to an unset name is a named error
// here, never a 401 inside a case.
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/complexity/noForEach: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/noAwaitInLoops: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/performance/useTopLevelRegex: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noIncrementDecrement: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/noNestedTernary: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useDestructuring: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useErrorCause: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useNamedCaptureGroup: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/style/useTemplate: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noExplicitAny: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noReturnAssign: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/noThenProperty: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useArraySortCompare: a port of the shell runners; the style rule is not about behaviour.
// biome-ignore-all lint/suspicious/useIterableCallbackReturn: a port of the shell runners; the style rule is not about behaviour.

import { readFileSync } from "node:fs";
import { KitFileError, validateKitFile } from "./schemas.ts";

export interface KitTarget {
  readonly adapterModule?: string;
  readonly clients?: readonly Record<string, unknown>[];
  readonly credentials?: Readonly<Record<string, { readonly env: string }>>;
  readonly discoveryUrl: {
    readonly authorizationServer?: string | { readonly env: string };
    readonly resourceServer?: string | { readonly env: string };
  };
  readonly entry?: string | { readonly env: string };
  readonly id: string;
  readonly routes?: Readonly<Record<string, Record<string, unknown>>>;
  readonly version: string;
}

/** Read and validate a kit file as JSON; throws `KitFileError` naming the file. */
export function readKitJson(kind: Parameters<typeof validateKitFile>[0], path: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new KitFileError(path, [cause instanceof SyntaxError ? `not JSON (${cause.message})` : "not readable"]);
  }
  validateKitFile(kind, path, value);
  return value;
}

export function loadKitTarget(path: string): KitTarget {
  return readKitJson("target", path) as KitTarget;
}

/** Every env name the target refers to, so a run can say what is missing before it starts. */
export function envNamesOf(value: unknown): string[] {
  const names = new Set<string>();
  const walk = (item: unknown) => {
    if (Array.isArray(item)) {
      item.forEach(walk);
    } else if (item !== null && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const keys = Object.keys(record);
      if (keys.length === 1 && keys[0] === "env" && typeof record.env === "string") {
        names.add(record.env);
      } else {
        Object.values(record).forEach(walk);
      }
    }
  };
  walk(value);
  return [...names].sort();
}

/** Replace each `{ "env": NAME }` with the value in `env`. Throws naming every unset name. */
export function resolveEnvRefs<T>(value: T, env: NodeJS.ProcessEnv): T {
  const missing = envNamesOf(value).filter((name) => env[name] === undefined || env[name] === "");
  if (missing.length > 0) {
    throw new KitFileError("target.json", [
      `needs ${missing.join(", ")} in the environment the launcher's \`up\` printed`,
    ]);
  }
  const walk = (item: unknown): unknown => {
    if (Array.isArray(item)) {
      return item.map(walk);
    }
    if (item !== null && typeof item === "object") {
      const record = item as Record<string, unknown>;
      const keys = Object.keys(record);
      if (keys.length === 1 && keys[0] === "env" && typeof record.env === "string") {
        return env[record.env];
      }
      return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, walk(v)]));
    }
    return item;
  };
  return walk(value) as T;
}
