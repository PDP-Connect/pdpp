// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a run actually built, against what the kit pinned (contract section 6.4). `prepare` prints, as its last stdout
// line, `{"built": {"product": <commit>, "components": {<name>: <commit>}}}`. A signed item is accepted only when that
// report equals `subject.pins`: a pin is the kit's word, the launcher's report is what ran, and the two must agree.

export interface Built {
  readonly components?: Readonly<Record<string, string>>;
  readonly product: string;
}

export interface Pins {
  readonly components?: Readonly<Record<string, string>>;
  readonly product: string;
}

const PIN = /^([a-f0-9]{40}|sha256:[a-f0-9]{64})$/u;
const NOT_REPORTED = "the launcher's `prepare` did not report the commits it built";

const builtOf = (value: unknown): Built | undefined => {
  const built = value && typeof value === "object" ? (value as { built?: unknown }).built : undefined;
  if (!built || typeof built !== "object" || Array.isArray(built)) return undefined;
  const { product, components } = built as { product?: unknown; components?: unknown };
  if (typeof product !== "string" || !PIN.test(product)) return undefined;
  if (components === undefined) return { product };
  if (!components || typeof components !== "object" || Array.isArray(components)) return undefined;
  const entries = Object.entries(components);
  if (!entries.every(([, commit]) => typeof commit === "string" && PIN.test(commit))) return undefined;
  return { product, components: Object.fromEntries(entries) as Record<string, string> };
};

/** The kit's `subject.pins` (schema-checked at intake) as product and components, or undefined when it pins nothing. */
export function pinsOf(value: unknown): Pins | undefined {
  const built = builtOf({ built: value });
  return built && { product: built.product, components: built.components ?? {} };
}

/** The built report in `prepare`'s stdout (its last non-empty line), or the problem with it. */
export function builtFromPrepare(stdout: string): { readonly built?: Built; readonly problem?: string } {
  const last = stdout.trimEnd().split("\n").at(-1)?.trim() ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(last);
  } catch {
    return { problem: NOT_REPORTED };
  }
  const built = builtOf(parsed);
  return built ? { built } : { problem: `${NOT_REPORTED} in the form \`{"built": {"product": <commit>, "components": {…}}}\`` };
}

/** Why the built report does not match the pins, or undefined when product and every listed component agree. */
export function builtProblem(built: Built | undefined, pins: Pins): string | undefined {
  if (!built) return NOT_REPORTED;
  if (built.product !== pins.product) return `the launcher's built product ${built.product} is not the pinned product ${pins.product}`;
  for (const [name, commit] of Object.entries(pins.components ?? {})) {
    const reported = built.components?.[name];
    if (reported !== commit) {
      return reported === undefined
        ? `the launcher did not report the built component ${name} (pinned ${commit})`
        : `the launcher's built component ${name} is ${reported}, not the pinned ${commit}`;
    }
  }
  return undefined;
}
