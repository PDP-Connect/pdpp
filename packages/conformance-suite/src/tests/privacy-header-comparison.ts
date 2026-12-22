// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export type HeaderComparison = "same" | "different" | "undecided";
type HeaderValues = Readonly<Partial<Record<string, string>>>;
type HeaderControl = readonly [HeaderValues, HeaderValues];

/** A moment the server read from its own clock says when it answered, not whom it answered. */
const MOMENTS = [
  /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2}[ -](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[ -]\d{4} \d{2}:\d{2}:\d{2} GMT/gu,
  /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/gu,
  /(?<![A-Za-z0-9])1\d{9}(?:\d{3})?(?![A-Za-z0-9])/gu,
];
const withoutMoments = (value: string): string => MOMENTS.reduce((text, moment) => text.replace(moment, "<moment>"), value);

const EPOCH = /^1\d+$/u;
const momentsOf = (value: string): readonly number[] =>
  MOMENTS.flatMap((moment) => value.match(moment) ?? []).map((text) => EPOCH.test(text) ? Number(text) * (text.length === 10 ? 1000 : 1) : Date.parse(text.replace(/(\d{2})-([A-Z][a-z]{2})-(\d{4})/u, "$1 $2 $3")));

/** Two answers of one run are minutes apart. A moment further away, such as a shorter cookie life, is a difference. */
const SAME_RUN_MS = 10 * 60_000;
function momentsAgree(a: string, b: string): boolean {
  const [left, right] = [momentsOf(a), momentsOf(b)];
  return left.length === right.length && left.every((at, i) => Math.abs(at - (right[i] as number)) <= SAME_RUN_MS);
}

/**
 * List and attribute punctuation, and an attribute's name, split a header. `/`, `-`, `_`, `.` and trailing `=` do not:
 * they also occur by chance inside random base64 values, so splitting on them would compare two random values by luck.
 */
const tokens = (value: string): string[] =>
  withoutMoments(value).split(/([;,\s'"]+|(?<=[;,\s'"][\w-]+|^[\w-]+)=(?!=|$))/u).filter((part) => part !== "");
const finePieces = (token: string): string[] => decoded(token).match(/[/._:=+?&-]|[^/._:=+?&-]+/gu) ?? [];

/** A URL inside a header can carry another URL, percent-encoded once or twice. */
function decoded(token: string): string {
  let text = token;
  for (let depth = 0; depth < 3 && /%[0-9A-Fa-f]{2}/u.test(text); depth += 1) {
    try {
      text = decodeURIComponent(text);
    } catch {
      return text;
    }
  }
  return text;
}

function aligns(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((part, i) => {
    const other = b[i] as string;
    return /^\W$/u.test(part) || /^\W$/u.test(other) ? part === other : true;
  });
}

const NUMBER = /^\d+(?:\.\d+)?$/u;

const alike = (values: readonly string[]): boolean =>
  values.every((value) => NUMBER.test(value)) || values.every((value) => value.length === values[0]?.length);

/** One token the server varied between two identical requests. */
function compareVarying(...all: readonly [string, string, string, string]): HeaderComparison {
  const [left, right, u, v] = all.map(finePieces) as [string[], string[], string[], string[]];
  const aligned = [left, right, v].every((parts) => aligns(u, parts));
  // A fixed part inside the varying token, such as the prefix of `req_…`, still compares exactly.
  if (aligned && u.some((part, i) => part === v[i] && left[i] !== right[i])) return "different";
  if (alike(all)) return "same";
  return aligned && u.every((part, i) => alike([left[i] as string, right[i] as string, part, v[i] as string])) ? "same" : "undecided";
}

const CORRELATION_NAME = /^(?:(?:x-)?(?:request|correlation|trace)-id|traceparent)$/u;

function plausibleUnsampledVariation(name: string, a: string, b: string): boolean {
  if (CORRELATION_NAME.test(name)) {
    // A non-correlating fragment of an identifier header still compares exactly. Without a
    // same-stage observation, only ordinary identifier-shaped alternatives remain undecided.
    return /^[A-Za-z0-9._-]{8,}$/u.test(a) && /^[A-Za-z0-9._-]{8,}$/u.test(b);
  }
  const dynamic = name === "content-security-policy"
    ? /\bnonce-[A-Za-z0-9+/_=-]{8,}/gu
    : name === "set-cookie" ? /^(\s*[^=;\s,]+=)[A-Za-z0-9._-]{8,}/u : undefined;
  if (!dynamic) return false;
  const replacement = name === "set-cookie" ? "$1<unsampled cookie value>" : "<unsampled nonce>";
  return a.replace(dynamic, replacement) === b.replace(dynamic, replacement);
}

function compareValue(name: string, a: string, b: string, first?: string, second?: string): HeaderComparison {
  if (a === b) return "same";
  if (withoutMoments(a) === withoutMoments(b)) return momentsAgree(a, b) ? "same" : "different";
  if (first === undefined || second === undefined) return plausibleUnsampledVariation(name, a, b) ? "undecided" : "different";
  const [left, right, u, v] = [a, b, first, second].map(tokens) as [string[], string[], string[], string[]];
  // The control itself changes form, so it gives no position-by-position pattern: not a wildcard, and not a difference.
  if (u.length !== v.length) return "undecided";
  if (left.length !== u.length || right.length !== u.length || !momentsAgree(a, b)) return "different";
  let result: HeaderComparison = "same";
  for (const [i, part] of u.entries()) {
    const [l, r, other] = [left[i], right[i], v[i]] as [string, string, string];
    if (l === r) continue;
    // A small counter or duration can repeat by chance in the control, so a number is then not decided either way.
    const compared = part !== other ? compareVarying(l, r, part, other)
      : [l, r, part].every((value) => NUMBER.test(value)) ? "undecided" : "different";
    if (compared === "different") return "different";
    if (compared === "undecided") result = "undecided";
  }
  return result;
}

export function comparePrivacyHeaders(a: HeaderValues, b: HeaderValues, control?: HeaderControl): HeaderComparison {
  let result: HeaderComparison = "same";
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = a[name], right = b[name];
    if (left === undefined || right === undefined) {
      if (left !== right) return "different";
      continue;
    }
    const compared = compareValue(name, left, right, control?.[0][name], control?.[1][name]);
    if (compared === "different") return "different";
    if (compared === "undecided") result = "undecided";
  }
  return result;
}
