// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// AS-34: a chosen declaration label is identified by its primary language subtag.
// A review may report the requested tag (es-MX) or the declaration key's own case
// (FR for default fr); both name the same selected version, whose exact text must match.
export function primaryLanguage(tag: string | undefined): string | undefined {
  const primary = tag?.trim().toLowerCase().split("-")[0];
  return primary ? primary : undefined;
}
export function localizedLabelMatches(
  values: readonly { readonly language?: string; readonly member: string; readonly text: string }[],
  member: string,
  expected: Readonly<Record<string, string>>,
  language: string
): boolean {
  const want = primaryLanguage(language);
  const text = Object.entries(expected).find(([key]) => primaryLanguage(key) === want)?.[1];
  if (!want || text === undefined) return false;
  const selected = values.filter((value) => value.member === member);
  return selected.length > 0 && selected.every((value) => primaryLanguage(value.language) === want && value.text === text);
}
