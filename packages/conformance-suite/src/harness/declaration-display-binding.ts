// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { DeclarationLabel } from "./selection-fixture.ts";

/**
 * One declaration-authored display value a kit can republish on its own. The discriminators name which
 * stream, field, preset or view the value belongs to; a change without one names the suite's fixture
 * stream (or, for a preset or view, the only one shown), as the original three kinds did.
 */
export type DeclarationDisplayValueChange =
  | { readonly kind: "stream-label"; readonly stream?: string; readonly text: string }
  | { readonly kind: "field-label"; readonly stream?: string; readonly field: string; readonly text: string }
  | { readonly kind: "stream-description"; readonly stream?: string; readonly text: string }
  | { readonly kind: "stream-detail"; readonly stream?: string; readonly text: string }
  | { readonly kind: "preset-label"; readonly preset?: string; readonly text: string }
  | { readonly kind: "view-label"; readonly stream?: string; readonly view?: string; readonly text: string }
  | { readonly kind: "meaning"; readonly stream?: string; readonly field?: string; readonly text: string };

export type VisibleDeclarationValue = DeclarationLabel & {
  readonly kind: "source-name" | "stream-label" | "stream-description" | "stream-detail" | "field-label" | "preset-label" | "view-label" | "meaning" | "other";
  readonly stream?: string;
  readonly field?: string;
  readonly preset?: string;
  readonly view?: string;
  /** For a plain string: the declaration's `display.default_language`, which Core 858 makes its language. */
  readonly defaultLanguage?: string;
};

interface DisplayValueRead {
  readonly revision: string;
  readonly values: readonly DeclarationLabel[] | null;
}

/** Optional paired kit surfaces for one completed approval, never reconstructed from the publication input. */
export interface DeclarationDisplayBinding {
  /** This one response provides both the actually approved artifact and its review revision. */
  readonly approvedReview: DisplayValueRead & { readonly provenance: "approved-owner-review-response" };
  /** A separate owner read for the grant from this approval, not the grant or a copy of the review. */
  readonly retained: (DisplayValueRead & { readonly provenance: "independent-owner-readback" }) | null;
  /**
   * An independent reader's complete authored-display inventory of the exact final owner page. A binary
   * name-only/more-shown classification or a list derived from approvedReview is not this inventory.
   * The digest covers the exact UTF-8 captured page, not the response JSON.
   */
  readonly finalPage?: {
    readonly provenance: "independent-final-owner-page";
    readonly complete: true;
    readonly revision: string;
    readonly htmlSha256: string;
    readonly values: readonly VisibleDeclarationValue[];
  } | null;
}

export interface DeclarationDisplayFrame {
  readonly binding: DeclarationDisplayBinding | null;
  readonly renderedHtml: string | undefined;
}

export interface DeclarationDisplayPair {
  readonly baseline: { readonly change: DeclarationDisplayValueChange; readonly frame: DeclarationDisplayFrame };
  readonly varied: { readonly change: DeclarationDisplayValueChange; readonly frame: DeclarationDisplayFrame };
}

export type DeclarationDisplayVerdict =
  | "bound"
  | "page-or-record-unobserved"
  | "shown-value-unmeasured"
  | "approved-value-differs"
  | "retained-value-differs"
  | "retained-revision-differs"
  | "unchanged-review-revision";

const sourceName = "display.name";
const visibleKinds: ReadonlySet<string> = new Set(["source-name", "stream-label", "stream-description", "stream-detail", "field-label", "preset-label", "view-label", "meaning", "other"]);
const bounded = (value: unknown, length: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= length;

function labels<T extends DeclarationLabel>(rows: readonly T[] | null | undefined): ReadonlyMap<string, T> | null {
  if (!Array.isArray(rows) || rows.length > 200) return null;
  const values = new Map<string, T>();
  for (const row of rows as readonly T[]) {
    if (!row || !bounded(row.member, 256) || typeof row.text !== "string" || row.text.length > 2048 ||
      (row.language !== null && !bounded(row.language, 64)) || values.has(row.member)) return null;
    values.set(row.member, row);
  }
  return values;
}

interface EligibleDisplayFrame {
  readonly visible: ReadonlyMap<string, VisibleDeclarationValue>;
  readonly approved: ReadonlyMap<string, DeclarationLabel> | null;
  readonly retained: ReadonlyMap<string, DeclarationLabel> | null;
  readonly revision: string;
  readonly retainedRevision: string | null;
}

function eligible({ binding, renderedHtml }: DeclarationDisplayFrame): EligibleDisplayFrame | null {
  const approved = binding?.approvedReview;
  const page = binding?.finalPage;
  if (!approved || approved.provenance !== "approved-owner-review-response" || !bounded(approved.revision, 128) ||
    !page || page.provenance !== "independent-final-owner-page" || page.complete !== true ||
    page.revision !== approved.revision || !bounded(renderedHtml, 2_000_000) ||
    createHash("sha256").update(renderedHtml, "utf8").digest("hex") !== page.htmlSha256) return null;
  const visible = labels(page.values);
  if (!visible || visible.size === 0) return null;
  for (const value of visible.values()) {
    if (!visibleKinds.has(value.kind) || (value.kind === "source-name") !== (value.member === sourceName) ||
      (value.stream !== undefined && !bounded(value.stream, 128)) ||
      (value.field !== undefined && !bounded(value.field, 128)) ||
      (value.preset !== undefined && !bounded(value.preset, 128)) ||
      (value.view !== undefined && !bounded(value.view, 128)) ||
      ((value.kind === "stream-label" || value.kind === "stream-description" || value.kind === "stream-detail") && value.stream === undefined) ||
      (value.kind === "field-label" && (value.stream === undefined || value.field === undefined))) return null;
  }
  const retained = binding?.retained;
  const hasRetained = retained?.provenance === "independent-owner-readback" && bounded(retained.revision, 128);
  return {
    visible,
    approved: labels(approved.values),
    retained: hasRetained ? labels(retained.values) : null,
    revision: approved.revision,
    retainedRevision: hasRetained ? retained.revision : null,
  };
}

/** A plain string may be recorded with the declaration's default language or with none; no other language is its own (Core 858). */
function sameLanguage(shown: VisibleDeclarationValue, recorded: string | null): boolean {
  if (shown.language === recorded) return true;
  return shown.language === null && recorded !== null && shown.defaultLanguage?.toLowerCase() === recorded.toLowerCase();
}

function same(left: VisibleDeclarationValue, right: DeclarationLabel | undefined): boolean {
  return right !== undefined && left.member === right.member && left.text === right.text && sameLanguage(left, right.language);
}

/** The value ids that docs/adapter-contract.md names under `displayValues`. */
const DOCUMENTED_ID =
  /^(?:display\.name|streams\[.+\]\.(?:description|display\.(?:label|detail|fields\[.+\]\.(?:label|meaning))|views\[.+\]\.label)|selection_presets\[.+\]\.label)$/u;

/**
 * Whether a record binds every shown value. A shown value without a row is an omission only when the record uses the
 * documented ids: under ids of the product's own, the suite cannot tell which row is meant, and the reading is undecided.
 */
function binds(visible: EligibleDisplayFrame["visible"], recorded: ReadonlyMap<string, DeclarationLabel>): "bound" | "differs" | "unknown-ids" {
  const foreign = [...recorded.keys()].some((member) => !DOCUMENTED_ID.test(member));
  let unknown = false;
  for (const value of visible.values()) {
    const row = recorded.get(value.member);
    if (row === undefined && foreign) unknown = true;
    else if (!same(value, row)) return "differs";
  }
  return unknown ? "unknown-ids" : "bound";
}

function intermediate(frame: EligibleDisplayFrame): DeclarationDisplayVerdict {
  const approved = frame.approved && binds(frame.visible, frame.approved);
  const retained = frame.retained && binds(frame.visible, frame.retained);
  if (approved === "differs") return "approved-value-differs";
  if (frame.retainedRevision !== null && frame.revision !== frame.retainedRevision) return "retained-revision-differs";
  if (retained === "differs") return "retained-value-differs";
  return approved === "bound" && retained === "bound" ? "bound" : "page-or-record-unobserved";
}

function target(frame: EligibleDisplayFrame, change: DeclarationDisplayValueChange, stream: string): VisibleDeclarationValue | undefined {
  // A change that names no stream for a stream-bound kind names the fixture stream, as the original
  // pairs did. A preset, view or meaning change names its own discriminator when the page shows more
  // than one; without one it measures only a page that shows exactly one value of that kind.
  const wantedStream = "stream" in change && change.stream !== undefined ? change.stream
    : change.kind === "stream-label" || change.kind === "stream-description" || change.kind === "stream-detail" || change.kind === "field-label"
      ? stream
      : undefined;
  const matches = [...frame.visible.values()].filter((value) =>
    value.kind === change.kind &&
    (wantedStream === undefined || value.stream === wantedStream) &&
    (!("field" in change) || change.field === undefined || value.field === change.field) &&
    (!("preset" in change) || change.preset === undefined || value.preset === change.preset) &&
    (!("view" in change) || change.view === undefined || value.view === change.view));
  return matches.length === 1 ? matches[0] : undefined;
}

function sameOtherValues(left: EligibleDisplayFrame, right: EligibleDisplayFrame, member: string): boolean {
  return left.visible.size === right.visible.size && [...left.visible.values()].every((value) => {
    if (value.member === member) return true;
    const other = right.visible.get(value.member);
    return other !== undefined && same(value, other) &&
      value.kind === other.kind && value.stream === other.stream && value.field === other.field &&
      value.preset === other.preset && value.view === other.view;
  });
}

/**
 * Evaluate only already captured pages, approval responses and owner readbacks. Localized pages whose
 * independent reading was name-only need no entry; all other approved localized pages are supplied
 * here, including a null capture when missing. No label, input text, digest or page enters the verdict.
 */
export function judgeDeclarationDisplayBinding(
  localized: readonly DeclarationDisplayFrame[],
  pairs: readonly DeclarationDisplayPair[],
  stream: string
): DeclarationDisplayVerdict {
  const shown = new Set<string>(), measured = new Set<string>();
  let missing = false;
  let adverse: DeclarationDisplayVerdict | undefined;
  // Undecided, not adverse: it never hides a difference another pair measured.
  let revisionUnchanged = false;
  const collect = (frame: EligibleDisplayFrame | null): void => {
    if (frame === null) { missing = true; return; }
    for (const member of frame.visible.keys()) if (member !== sourceName) shown.add(member);
    const result = intermediate(frame);
    if (result === "page-or-record-unobserved") missing = true;
    else if (result !== "bound") adverse ??= result;
  };
  for (const frame of localized) {
    const observed = eligible(frame);
    // The additional path is entered only if a localized page was independently read as
    // showing more. The full inventory for each non-name-only page must substantiate that.
    if (observed !== null && ![...observed.visible.keys()].some((key) => key !== sourceName)) missing = true;
    collect(observed);
  }
  for (const pair of pairs) {
    const baseline = eligible(pair.baseline.frame), varied = eligible(pair.varied.frame);
    collect(baseline);
    collect(varied);
    if (baseline === null || varied === null) continue;
    const [from, to] = [pair.baseline.change, pair.varied.change];
    const discriminator = (change: DeclarationDisplayValueChange) => JSON.stringify([
      "stream" in change ? change.stream ?? null : null,
      "field" in change ? change.field ?? null : null,
      "preset" in change ? change.preset ?? null : null,
      "view" in change ? change.view ?? null : null,
    ]);
    if (from.kind !== to.kind || from.text === to.text || discriminator(from) !== discriminator(to)) continue;
    const before = target(baseline, from, stream), after = target(varied, to, stream);
    if (!before || !after || before.member !== after.member || before.text !== from.text || after.text !== to.text ||
      before.language !== null || after.language !== null || !sameOtherValues(baseline, varied, before.member)) continue;
    if (baseline.revision === varied.revision) revisionUnchanged = true;
    else measured.add(before.member);
  }
  if (adverse !== undefined) return adverse;
  if (revisionUnchanged) return "unchanged-review-revision";
  if (missing) return "page-or-record-unobserved";
  if (shown.size === 0 || [...shown].some((member) => !measured.has(member))) return "shown-value-unmeasured";
  return "bound";
}
