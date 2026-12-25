// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// Only the suite's disposable display fixture uses these distinctive values.
import { createHash } from "node:crypto";
import type { DeclarationDisplayValueChange, VisibleDeclarationValue } from "./declaration-display-binding.ts";
import type { DeclarationLabel } from "./selection-fixture.ts";

type Doc = Record<string, unknown>;
const object = (value: unknown): Doc => typeof value === "object" && value !== null && !Array.isArray(value) ? value as Doc : {};
const rows = (value: unknown): Doc[] => Array.isArray(value) ? value.map(object) : [];
const normalized = (value: string) => value.normalize("NFC").replace(/\s+/gu, " ").trim();
const fixturePrefix = "AS34C fixture";
const distinct = (value: unknown, member: string): unknown => {
  const mark = (text: string) => `${fixturePrefix} ${member}: ${text}`;
  return typeof value === "string" ? mark(value) : Object.fromEntries(Object.entries(object(value)).map(([tag, text]) => [tag, typeof text === "string" ? mark(text) : text]));
};

/** Change only authored display values, never meaning-bearing schema or request identifiers. */
export function markDisplayFixture(document: Doc): Doc {
  const out = structuredClone(document);
  for (const stream of rows(out.streams)) {
    const name = String(stream.name), display = object(stream.display);
    for (const key of ["label", "detail"] as const) if (display[key] !== undefined) display[key] = distinct(display[key], `${name} ${key}`);
    if (stream.description !== undefined) stream.description = distinct(stream.description, `${name} description`);
    for (const [field, value] of Object.entries(object(display.fields))) {
      const fieldDisplay = object(value);
      for (const key of ["label", "meaning"] as const) if (fieldDisplay[key] !== undefined) fieldDisplay[key] = distinct(fieldDisplay[key], `${name} ${field} ${key}`);
    }
    for (const view of rows(stream.views)) if (view.label !== undefined) view.label = distinct(view.label, `${name} view ${String(view.id)}`);
  }
  for (const preset of rows(out.selection_presets)) if (preset.label !== undefined) preset.label = distinct(preset.label, `preset ${String(preset.id)}`);
  return out;
}

const one = (matches: Doc[], description: string): Doc => {
  if (matches.length !== 1) throw new Error(`A unique fixture ${description} is required`);
  return matches[0]!;
};
/** Versioning and publication are the caller's job. Reject absent or ambiguous member selectors. */
export function changeDisplayFixture(document: Doc, change: DeclarationDisplayValueChange, fixtureStream: string): Doc {
  const out = structuredClone(document);
  const streams = rows(out.streams);
  if (change.kind === "preset-label") {
    one(rows(out.selection_presets).filter((preset) => change.preset === undefined || preset.id === change.preset), "preset").label = change.text;
  } else if (change.kind === "view-label") {
    one(streams.filter((stream) => change.stream === undefined || stream.name === change.stream).flatMap((stream) => rows(stream.views)).filter((view) => change.view === undefined || view.id === change.view), "view").label = change.text;
  } else if (change.kind === "meaning" && change.field === undefined) {
    const fields = streams.filter((stream) => change.stream === undefined || stream.name === change.stream).flatMap((stream) => Object.values(object(object(stream.display).fields)).map(object)).filter((display) => display.meaning !== undefined);
    one(fields, "field meaning").meaning = change.text;
  } else {
    const stream = one(streams.filter((row) => row.name === (change.stream ?? fixtureStream)), "stream");
    if (change.kind === "stream-description") stream.description = change.text;
    else {
      const display = object(stream.display); stream.display = display;
      if (change.kind === "stream-label") display.label = change.text;
      else if (change.kind === "stream-detail") display.detail = change.text;
      else if (change.kind === "field-label" || change.kind === "meaning") {
        const field = change.field;
        if (field === undefined || !Object.hasOwn(object(object(stream.schema).properties), field)) throw new Error("A declared fixture field is required");
        const fields = object(display.fields); display.fields = fields;
        const entry = object(fields[field]); fields[field] = entry;
        entry[change.kind === "meaning" ? "meaning" : "label"] = change.text;
      }
    }
  }
  return out;
}

function candidates(document: Doc): VisibleDeclarationValue[] {
  const result: VisibleDeclarationValue[] = [];
  const defaultLanguage = object(document.display).default_language;
  const plain = typeof defaultLanguage === "string" ? { defaultLanguage } : {};
  const add = (value: unknown, descriptor: Omit<VisibleDeclarationValue, "text" | "language">) => {
    for (const [language, text] of typeof value === "string" ? [[null, value]] as const : Object.entries(object(value))) {
      if (typeof text === "string" && text.trim()) result.push({ ...descriptor, language, text, ...(language === null && plain) });
    }
  };
  add(object(document.display).name, { member: "display.name", kind: "source-name" });
  for (const stream of rows(document.streams)) {
    if (typeof stream.name !== "string") continue;
    const name = stream.name, base = `streams[${name}]`, display = object(stream.display);
    add(stream.description, { member: `${base}.description`, kind: "stream-description", stream: name });
    add(display.label, { member: `${base}.display.label`, kind: "stream-label", stream: name });
    add(display.detail, { member: `${base}.display.detail`, kind: "stream-detail", stream: name });
    for (const [field, value] of Object.entries(object(display.fields))) {
      add(object(value).label, { member: `${base}.display.fields[${field}].label`, kind: "field-label", stream: name, field });
      add(object(value).meaning, { member: `${base}.display.fields[${field}].meaning`, kind: "meaning", stream: name, field });
    }
    for (const view of rows(stream.views)) if (typeof view.id === "string") add(view.label, { member: `${base}.views[${view.id}].label`, kind: "view-label", stream: name, view: view.id });
  }
  for (const preset of rows(document.selection_presets)) if (typeof preset.id === "string") add(preset.label, { member: `selection_presets[${preset.id}].label`, kind: "preset-label", preset: preset.id });
  return result;
}

const wholePattern = (value: string, flags: string): RegExp => {
  const escaped = normalized(value).replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, flags);
};
const whole = (text: string, value: string): boolean => wholePattern(value, "u").test(text);

/** The fewest letters of a shortened value that identify it: more than the word every fixture value begins with. */
const SHORTENED_MIN = "Fixture ".length + 2;

/**
 * Whether the page shows a fixture value in another form than its own text: in other letter case (CSS `text-transform`
 * reaches the visible text) or cut short. Such a page shows more than the values found whole, so it is no inventory.
 */
function showsAlteredValue(page: string, values: readonly VisibleDeclarationValue[], seen: readonly VisibleDeclarationValue[]): boolean {
  const longestFirst = seen.map((entry) => entry.text).sort((a, b) => b.length - a.length);
  const rest = longestFirst.reduce((text, value) => text.replace(wholePattern(value, "gu"), " \n "), page).toLowerCase();
  if (rest.includes(fixturePrefix.toLowerCase())) return true;
  const cut = rest.split(/\u2026|\.{3}/u).slice(0, -1).map((text) => text.replace(/ +$/u, ""));
  return values.some((entry) => {
    const value = normalized(entry.text).toLowerCase();
    if (whole(rest, value)) return true;
    for (let length = value.length - 1; length >= SHORTENED_MIN; length--) if (cut.some((text) => text.endsWith(value.slice(0, length)))) return true;
    return false;
  });
}

/** An inventory of distinctive whole values actually visible in the independently captured page text.
 * Missing, ambiguous, duplicate or ordinary non-fixture values never establish absence. The declaration
 * supplies the vocabulary of the disposable fixture, not observations of the approval or retained record.
 */
export function observeDisplayFixture(document: Doc | undefined, visibleText: string | undefined): readonly VisibleDeclarationValue[] | undefined {
  if (!document || !visibleText?.trim()) return undefined;
  const all = candidates(document), page = normalized(visibleText);
  const names = all.filter((entry) => entry.kind === "source-name");
  const nameTexts = new Set(names.map((entry) => normalized(entry.text)));
  const other = all.filter((entry) => entry.kind !== "source-name" && !nameTexts.has(normalized(entry.text)));
  // All authored values in this particular fixture have distinctive text. If a non-marker slipped
  // through, it cannot establish a complete inventory; the case must remain undecided.
  if (other.some((entry) => !entry.text.startsWith(fixturePrefix) && !entry.text.startsWith("Fixture "))) return undefined;
  const seen = [...names, ...other].filter((entry) => whole(page, entry.text));
  if (seen.filter((entry) => entry.kind === "source-name").length !== 1 || new Set(seen.map((entry) => entry.member)).size !== seen.length || new Set(seen.map((entry) => normalized(entry.text))).size !== seen.length) return undefined;
  return showsAlteredValue(page, other, seen) ? undefined : seen;
}

interface CapturedPage {
  readonly task: string;
  readonly phase: string;
  readonly url: string;
  readonly visible?: string;
}

/**
 * What the settled final page shows of the fixture. Only the last `show` task's own page counts, read at the address where
 * the owner now is, and only for the declaration version that the review names: another page or version is no observation.
 */
export function observeFinalPage(input: {
  readonly captures: readonly CapturedPage[];
  readonly url: string;
  readonly lastTask: string | undefined;
  readonly fixture: Doc | undefined;
  readonly reviewedVersion: string | undefined;
}): readonly VisibleDeclarationValue[] | undefined {
  const [before, after] = input.captures.slice(-2);
  const settled = before?.task === "show" && before.phase === "before" && before.url === input.url &&
    after?.task === "show" && after.phase === "after" && after.url === input.url && input.lastTask === "show";
  if (!settled || !input.fixture || input.reviewedVersion === undefined || input.fixture.declaration_version !== input.reviewedVersion) return undefined;
  return observeDisplayFixture(input.fixture, after.visible);
}

/** The owner's record of exactly this grant. A record that names another grant, or no review revision, is none. */
export function retainedDisplayRecord(
  grantId: string | undefined,
  record: Doc | undefined,
  values: readonly DeclarationLabel[] | undefined
): { readonly revision: string; readonly values: readonly DeclarationLabel[] | null } | null {
  const revision = object(record?.evidence).review_digest;
  if (!grantId || !record || typeof revision !== "string" || !revision) return null;
  if (Object.hasOwn(record, "grant_id") && record.grant_id !== grantId) return null;
  return { revision, values: values ?? null };
}

/** The product's independent review response and owner readback are not reconstructed from the known fixture. */
export function pairedDisplayObservation(input: {
  readonly approved: boolean;
  readonly revision: string | undefined;
  readonly html: string | undefined;
  readonly visible: readonly VisibleDeclarationValue[] | undefined;
  readonly approvedValues: readonly DeclarationLabel[] | undefined;
  readonly retained: { readonly revision: string; readonly values: readonly DeclarationLabel[] | null } | null;
}) {
  if (!input.approved || !input.revision || !input.html || !input.visible) return null;
  return {
    approvedReview: { provenance: "approved-owner-review-response" as const, revision: input.revision, values: input.approvedValues ?? null },
    retained: input.retained && { provenance: "independent-owner-readback" as const, ...input.retained },
    finalPage: { provenance: "independent-final-owner-page" as const, complete: true as const, revision: input.revision, htmlSha256: createHash("sha256").update(input.html, "utf8").digest("hex"), values: input.visible },
  };
}
