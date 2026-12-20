// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Placeholders in parameters.json (contract section 6): `${NAME}` is a value from the launcher's `env` output or a suite
// value; it is never read from the runner's own environment, so a parameters file cannot pull a credential out of the shell
// the suite runs in. `{name}` is a value the run knows (a listener's address, a peer's address).

export type Values = Record<string, unknown>;

const WHOLE = /^\{([\w.-]+)\}$/u;
const DOLLAR = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/gu;
const BRACE = /\{([\w.-]+)\}/gu;

function dollarValue(name: string, values: Values): string | undefined {
  const found = values[name];
  return found === undefined ? undefined : String(found);
}

/** Fill `${NAME}` and `{name}`. A leaf that is exactly one `{name}` keeps the value's own type. Unknown names stay as written. */
export function fill(template: unknown, values: Values): unknown {
  if (typeof template === "string") {
    const whole = WHOLE.exec(template)?.[1];
    if (whole !== undefined && whole in values) {
      return values[whole];
    }
    return template
      .replace(DOLLAR, (match, name: string) => dollarValue(name, values) ?? match)
      .replace(BRACE, (match, name: string) => (name in values ? String(values[name]) : match));
  }
  if (Array.isArray(template)) {
    return template.map((item) => fill(item, values));
  }
  if (template && typeof template === "object") {
    return Object.fromEntries(Object.entries(template).map(([key, item]) => [String(fill(key, values)), fill(item, values)]));
  }
  return template;
}

/** The placeholders still standing in a filled string, so a refusal can name them. */
export function unresolved(filled: string): string[] {
  const dollars = [...filled.matchAll(DOLLAR)].map((match) => `\${${match[1]}}`);
  const braces = [...filled.replaceAll(DOLLAR, "").matchAll(/\{([\w.-]+\??)\}/gu)].map((match) => `{${match[1]}}`);
  return [...new Set([...dollars, ...braces])];
}
