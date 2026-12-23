// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-34c (Core 2550, AS item 34): each declaration display value shown on final review is bound into the approval
// artifact, the review revision or digest, and retained consent evidence. The localized case approves the same request
// under different chosen labels. Each approval is its own request, and a server may number revisions per request, so one
// revision on two requests leaves the record open: it is neither a pass nor a failure.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { judgeDeclarationDisplayBinding } from "../src/harness/declaration-display-binding.ts";
import type { DeclarationDisplayBinding, DeclarationDisplayFrame, DeclarationDisplayPair, VisibleDeclarationValue } from "../src/harness/declaration-display-binding.ts";
import type { DeclarationLabel } from "../src/harness/selection-fixture.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const found = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("/authorization-family-localized-display-binding"));
assert.ok(found);
const localized = found;

async function outcomes(authorization: AuthorizationFamily) {
  const result = await runLegacyFamilyAssertions(localized, { families: { authorization } });
  const of = (id: string) => result.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
  return { "AS-34c": of("AS-34c"), "7.2-12": of("7.2-12") };
}

test("AS-34c passes when each chosen label has its own review revision", async () => {
  assert.deepEqual(await outcomes(createAuthorizationStandIn()), { "AS-34c": "pass", "7.2-12": "pass" });
});

test("AS-34c stays open when two requests with different shown labels carry one review revision", async () => {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  const authorization: AuthorizationFamily = {
    ...standIn,
    async review(...args) {
      const observed = await review(...args);
      // The product reports one revision for every review; approval still goes through the real one.
      return observed && { ...observed, revision: "one-revision-for-every-label", finish: (decision) => observed.finish(decision, observed.revision) };
    },
  };
  // 7.2-12 judges the chosen tag on the artifact and retained record, not the revision, so it keeps its verdict.
  assert.deepEqual(await outcomes(authorization), { "AS-34c": "not-verified", "7.2-12": "pass" });
});

function reading(declarationText: "name-only" | "more-shown" | undefined): AuthorizationFamily {
  const standIn = createAuthorizationStandIn();
  const { review } = standIn;
  assert.ok(review);
  return {
    ...standIn,
    async review(...args) {
      const observed = await review(...args);
      if (!observed) return observed;
      const { declarationText: _, ...rest } = observed.semanticReview ?? {};
      return { ...observed, semanticReview: declarationText === undefined ? rest : { ...rest, declarationText } };
    },
  };
}

test("AS-34c rests on the name's binding only where a reader found no other declaration text on the page", async () => {
  assert.deepEqual(await outcomes(reading("name-only")), { "AS-34c": "pass", "7.2-12": "pass" });
});

test("AS-34c is not run when the page shows declaration values these vectors do not change", async () => {
  assert.deepEqual(await outcomes(reading("more-shown")), { "AS-34c": "not-verified", "7.2-12": "pass" });
});

test("AS-34c is not run, never passed, when no reading of the page is recorded", async () => {
  assert.deepEqual(await outcomes(reading(undefined)), { "AS-34c": "not-verified", "7.2-12": "pass" });
});

const fixture = {
  stream: "fixture_items",
  field: "title",
  name: { member: "display.name", text: "Fixture library", language: "en" },
} as const;
const streamMember = "streams[fixture_items].display.label";
const fieldMember = "streams[fixture_items].display.fields[title].label";
const descriptionMember = "streams[fixture_items].description";

function distinctFrame(
  revision: string,
  stream: string,
  field: string,
  options: { readonly name?: DeclarationLabel; readonly preset?: boolean; readonly description?: string; readonly extra?: readonly VisibleDeclarationValue[] } = {}
): DeclarationDisplayFrame {
  const labels: VisibleDeclarationValue[] = [
    { ...(options.name ?? fixture.name), kind: "source-name" },
    { member: streamMember, text: stream, language: null, kind: "stream-label", stream: fixture.stream },
    { member: fieldMember, text: field, language: null, kind: "field-label", stream: fixture.stream, field: fixture.field },
  ];
  if (options.preset) labels.push({ member: "preset.fixture", text: "Fixture preset", language: null, kind: "preset-label" });
  if (options.description !== undefined)
    labels.push({ member: descriptionMember, text: options.description, language: null, kind: "stream-description", stream: fixture.stream });
  labels.push(...(options.extra ?? []));
  const values = labels.map(({ member, text, language }) => ({ member, text, language }));
  // The bank of inputs is fictional. Production supplies the browser page, its independent reading and the owner GET.
  const renderedHtml = `<section>${labels.map(({ text }) => `<p>${text}</p>`).join("")}</section>`;
  return {
    renderedHtml,
    binding: {
      approvedReview: { provenance: "approved-owner-review-response", revision, values },
      retained: { provenance: "independent-owner-readback", revision, values },
      finalPage: {
        provenance: "independent-final-owner-page", revision, complete: true, values: labels,
        htmlSha256: createHash("sha256").update(renderedHtml).digest("hex"),
      },
    },
  };
}

function displayPairs(): readonly DeclarationDisplayPair[] {
  return [
    {
      baseline: { change: { kind: "stream-label", text: "Records" }, frame: distinctFrame("review-a", "Records", "Title") },
      varied: { change: { kind: "stream-label", text: "Entries" }, frame: distinctFrame("review-b", "Entries", "Title") },
    },
    {
      baseline: { change: { kind: "field-label", field: fixture.field, text: "Title" }, frame: distinctFrame("review-c", "Entries", "Title") },
      varied: { change: { kind: "field-label", field: fixture.field, text: "Heading" }, frame: distinctFrame("review-d", "Entries", "Heading") },
    },
  ];
}

function replaceVaried(pairs: readonly DeclarationDisplayPair[], frame: DeclarationDisplayFrame): readonly DeclarationDisplayPair[] {
  return pairs.map((pair, index) => index === 0 ? { ...pair, varied: { ...pair.varied, frame } } : pair);
}

test("AS-34c binds each independently visible one-change stream and field value", () => {
  assert.equal(judgeDeclarationDisplayBinding([distinctFrame("local", "Original", "Title")], displayPairs(), fixture.stream), "bound");
});

test("AS-34c distinguishes mismatched bound text, persisted revision and unchanged review revision", () => {
  const pairs = displayPairs(), varied = distinctFrame("review-b", "Entries", "Title");
  assert.ok(varied.binding);
  const first = varied.binding;
  const staleValue: DeclarationDisplayBinding = {
    ...first,
    approvedReview: { ...first.approvedReview, values: first.approvedReview.values?.map((value) =>
      value.member === streamMember ? { ...value, text: "Records" } : value) ?? null },
  };
  const missing = { binding: null, renderedHtml: undefined };
  const local = [distinctFrame("local", "Original", "Title")];
  assert.equal(judgeDeclarationDisplayBinding([...local, missing], replaceVaried(pairs, { ...varied, binding: staleValue }), fixture.stream),
    "approved-value-differs", "an independently observed contradiction is not hidden by an unrelated missing pair");
  assert.ok(first.retained);
  assert.equal(judgeDeclarationDisplayBinding(local, replaceVaried(pairs, { ...varied, binding: {
    ...first, retained: { ...first.retained, revision: "unrelated-revision" },
  } }), fixture.stream), "retained-revision-differs");
  assert.equal(judgeDeclarationDisplayBinding(local, replaceVaried(pairs, distinctFrame("review-a", "Entries", "Title")), fixture.stream),
    "unchanged-review-revision");
});

test("AS-34c never fills in omitted page, owner evidence, unobserved stimulus or an uncovered visible member", () => {
  const pairs = displayPairs(), varied = distinctFrame("review-b", "Entries", "Title");
  assert.ok(varied.binding);
  const { finalPage: _, ...withoutPage } = varied.binding;
  const local = [distinctFrame("local", "Original", "Title")];
  assert.equal(judgeDeclarationDisplayBinding(local, replaceVaried(pairs, { ...varied, binding: withoutPage }), fixture.stream),
    "page-or-record-unobserved");
  assert.equal(judgeDeclarationDisplayBinding(local, replaceVaried(pairs, { ...varied, renderedHtml: "<p>Another page</p>" }), fixture.stream),
    "page-or-record-unobserved");
  assert.equal(judgeDeclarationDisplayBinding(local, replaceVaried(pairs, { ...varied, binding: { ...varied.binding, retained: null } }), fixture.stream),
    "page-or-record-unobserved");
  assert.equal(judgeDeclarationDisplayBinding(local, replaceVaried(pairs, distinctFrame("review-b", "Not the requested value", "Title")),
    fixture.stream), "shown-value-unmeasured");
  assert.equal(judgeDeclarationDisplayBinding(local, replaceVaried(pairs, distinctFrame("review-b", "Entries", "Other changed field")),
    fixture.stream), "shown-value-unmeasured");
  assert.equal(judgeDeclarationDisplayBinding([distinctFrame("local", "Original", "Title", { preset: true })], pairs, fixture.stream),
    "shown-value-unmeasured");
});

function describedPairs(describe: (revision: string, description: string) => DeclarationDisplayFrame): readonly DeclarationDisplayPair[] {
  return [
    ...displayPairs().map((pair, index) => ({
      baseline: { ...pair.baseline, frame: describe(`review-${"ac"[index]}`, "Notes") },
      varied: { ...pair.varied, frame: describe(`review-${"bd"[index]}`, "Notes") },
    })),
    {
      baseline: { change: { kind: "stream-description" as const, text: "Notes" }, frame: describe("review-e", "Notes") },
      varied: { change: { kind: "stream-description" as const, text: "Memo" }, frame: describe("review-f", "Memo") },
    },
  ];
}

test("AS-34c measures a shown stream description by its own one-value pair, and not by the label pairs", () => {
  const framed = (revision: string, description: string) => {
    const moved = ["review-b", "review-c", "review-d", "review-e", "review-f"].includes(revision);
    return distinctFrame(revision, moved ? "Entries" : "Records", revision === "review-d" ? "Heading" : "Title", { description });
  };
  const local = [distinctFrame("local", "Original", "Title", { description: "Notes" })];
  const [stream, field, described] = describedPairs(framed) as [DeclarationDisplayPair, DeclarationDisplayPair, DeclarationDisplayPair];
  assert.equal(judgeDeclarationDisplayBinding(local, [stream, field, described], fixture.stream), "bound");
  assert.equal(judgeDeclarationDisplayBinding(local, [stream, field], fixture.stream), "shown-value-unmeasured",
    "a shown description that no pair changes is not measured by the label pairs");
  const sameRevision = { ...described, varied: { ...described.varied, frame: framed("review-e", "Memo") } };
  assert.equal(judgeDeclarationDisplayBinding(local, [stream, field, sameRevision], fixture.stream), "unchanged-review-revision",
    "the review revision must move when only the description changed");
  const served = described.varied.frame.binding;
  assert.ok(served);
  const staleDescription = {
    ...served,
    approvedReview: { ...served.approvedReview, values: served.approvedReview.values?.map((value) =>
      value.member === descriptionMember ? { ...value, text: "Notes" } : value) ?? null },
  };
  const stale = { ...described, varied: { ...described.varied, frame: { ...described.varied.frame, binding: staleDescription } } };
  assert.equal(judgeDeclarationDisplayBinding(local, [stream, field, stale], fixture.stream), "approved-value-differs");
  assert.equal(judgeDeclarationDisplayBinding(local, [stream, field, sameRevision, stale], fixture.stream), "approved-value-differs",
    "an unchanged revision does not hide a difference another pair measured");
});

test("localized AS-34c uses six separate opt-in approvals and leaves the name record untouched", async () => {
  const target = createAuthorizationStandIn(), { review, controls } = target;
  assert.ok(review && controls);
  const events: string[] = [];
  let publication = 0, stream = "Original fixture records", field = "Original fixture title", description = "Original fixture notes";
  const fitted: AuthorizationFamily = {
    ...target,
    controls: {
      ...controls,
      async setDeclarationDisplayValue(change) {
        events.push(`publish:${change.kind}`);
        if (change.kind === "stream-label") stream = change.text;
        else if (change.kind === "field-label") field = change.text;
        else description = change.text;
        publication++;
        return { version: `fixture-version-${publication}`, digest: "fixture-declaration-ack" };
      },
    },
    async review(...args) {
      const ordinary = await review(...args);
      const name = ordinary?.artifact?.declarationLabel;
      if (!ordinary || !name) return ordinary;
      const step = publication, revision = step === 0 ? ordinary.revision : `fixture-approval-${step}`;
      const captured = distinctFrame(revision, stream, field, { name, description });
      let completed = false;
      return {
        ...ordinary,
        ...(captured.renderedHtml === undefined ? {} : { renderedHtml: captured.renderedHtml }),
        revision,
        semanticReview: { ...ordinary.semanticReview, declarationText: "more-shown" },
        async finish(decision) {
          const answer = await ordinary.finish(decision, ordinary.revision);
          completed = decision === "approve";
          if (step !== 0) events.push(`approve:${step}`);
          return answer;
        },
        async declarationDisplayBinding() { return completed ? captured.binding : null; },
      };
    },
  };
  assert.deepEqual(await outcomes(fitted), { "AS-34c": "pass", "7.2-12": "pass" });
  assert.deepEqual(events, ["publish:stream-label", "approve:1", "publish:stream-label", "approve:2",
    "publish:field-label", "approve:3", "publish:field-label", "approve:4",
    "publish:stream-description", "approve:5", "publish:stream-description", "approve:6"]);
});

const presetValue = (text: string): VisibleDeclarationValue => ({
  member: "preset.fixture", text, language: null, kind: "preset-label", preset: "fixture",
});
const viewValue = (text: string): VisibleDeclarationValue => ({
  member: "streams[fixture_items].views[fixture_view].label", text, language: null,
  kind: "view-label", stream: fixture.stream, view: "fixture_view",
});

function presetViewPairs(): readonly DeclarationDisplayPair[] {
  const framed = (revision: string, stream: string, field: string, preset: string, view: string) =>
    distinctFrame(revision, stream, field, { extra: [presetValue(preset), viewValue(view)] });
  return [
    {
      baseline: { change: { kind: "stream-label", text: "Records" }, frame: framed("review-a", "Records", "Title", "Fixture preset", "Fixture view") },
      varied: { change: { kind: "stream-label", text: "Entries" }, frame: framed("review-b", "Entries", "Title", "Fixture preset", "Fixture view") },
    },
    {
      baseline: { change: { kind: "field-label", field: fixture.field, text: "Title" }, frame: framed("review-c", "Entries", "Title", "Fixture preset", "Fixture view") },
      varied: { change: { kind: "field-label", field: fixture.field, text: "Heading" }, frame: framed("review-d", "Entries", "Heading", "Fixture preset", "Fixture view") },
    },
    {
      baseline: { change: { kind: "preset-label", preset: "fixture", text: "Fixture preset" }, frame: framed("review-e", "Entries", "Heading", "Fixture preset", "Fixture view") },
      varied: { change: { kind: "preset-label", preset: "fixture", text: "Fixture bundle" }, frame: framed("review-f", "Entries", "Heading", "Fixture bundle", "Fixture view") },
    },
    {
      baseline: { change: { kind: "view-label", stream: fixture.stream, view: "fixture_view", text: "Fixture view" }, frame: framed("review-g", "Entries", "Heading", "Fixture bundle", "Fixture view") },
      varied: { change: { kind: "view-label", stream: fixture.stream, view: "fixture_view", text: "Fixture lens" }, frame: framed("review-h", "Entries", "Heading", "Fixture bundle", "Fixture lens") },
    },
  ];
}

test("AS-34c binds a shown preset label and view label when pairs for them are captured", () => {
  const local = [distinctFrame("local", "Original", "Title", { extra: [presetValue("Fixture preset"), viewValue("Fixture view")] })];
  const pairs = presetViewPairs();
  assert.equal(judgeDeclarationDisplayBinding(local, pairs, fixture.stream), "bound");
  assert.equal(judgeDeclarationDisplayBinding(local, pairs.slice(0, 2), fixture.stream), "shown-value-unmeasured",
    "a shown preset or view label that no pair changes is not measured by the stream and field pairs");
  const missingPreset = pairs.map((pair, index) =>
    index === 2 ? { ...pair, varied: { ...pair.varied, frame: { binding: null, renderedHtml: undefined } } } : pair);
  assert.equal(judgeDeclarationDisplayBinding(local, missingPreset, fixture.stream), "page-or-record-unobserved",
    "a kit that cannot publish a shown preset label leaves the pair unobserved, never bound");
});

test("AS-34c fails when the approved or retained preset or view value differs from the shown one", () => {
  const local = [distinctFrame("local", "Original", "Title", { extra: [presetValue("Fixture preset"), viewValue("Fixture view")] })];
  const pairs = presetViewPairs();
  const stale = (index: number, member: string, text: string, where: "approvedReview" | "retained") =>
    pairs.map((pair, at) => {
      if (at !== index) return pair;
      const binding = pair.varied.frame.binding;
      assert.ok(binding);
      const replace = (values: typeof binding.approvedReview.values) =>
        values?.map((value) => value.member === member ? { ...value, text } : value) ?? null;
      const changed: DeclarationDisplayBinding = where === "approvedReview"
        ? { ...binding, approvedReview: { ...binding.approvedReview, values: replace(binding.approvedReview.values) } }
        : { ...binding, retained: binding.retained ? { ...binding.retained, values: replace(binding.retained.values) } : null };
      return { ...pair, varied: { ...pair.varied, frame: { ...pair.varied.frame, binding: changed } } };
    });
  assert.equal(judgeDeclarationDisplayBinding(local, stale(2, "preset.fixture", "Fixture preset", "approvedReview"), fixture.stream),
    "approved-value-differs");
  assert.equal(judgeDeclarationDisplayBinding(local, stale(3, "streams[fixture_items].views[fixture_view].label", "Fixture view", "retained"), fixture.stream),
    "retained-value-differs");
});

test("AS-34c binds a shown stream detail, field meaning, other stream label and other field label", () => {
  const extra = (detail: string, meaning: string, otherStream: string, otherField: string): VisibleDeclarationValue[] => [
    { member: "streams[fixture_items].display.detail", text: detail, language: null, kind: "stream-detail", stream: fixture.stream },
    { member: "streams[fixture_items].display.fields[title].meaning", text: meaning, language: null, kind: "meaning", stream: fixture.stream, field: fixture.field },
    { member: "streams[fixture_optional].display.label", text: otherStream, language: null, kind: "stream-label", stream: "fixture_optional" },
    { member: "streams[fixture_items].display.fields[note].label", text: otherField, language: null, kind: "field-label", stream: fixture.stream, field: "note" },
  ];
  const framed = (revision: string, stream: string, field: string, detail: string, meaning: string, otherStream: string, otherField: string) =>
    distinctFrame(revision, stream, field, { extra: extra(detail, meaning, otherStream, otherField) });
  const base = ["Fixture detail", "Fixture meaning one.", "Fixture other records", "Fixture other title"] as const;
  const pairs: DeclarationDisplayPair[] = [
    {
      baseline: { change: { kind: "stream-label", text: "Records" }, frame: framed("review-a", "Records", "Title", ...base) },
      varied: { change: { kind: "stream-label", text: "Entries" }, frame: framed("review-b", "Entries", "Title", ...base) },
    },
    {
      baseline: { change: { kind: "field-label", field: fixture.field, text: "Title" }, frame: framed("review-c", "Entries", "Title", ...base) },
      varied: { change: { kind: "field-label", field: fixture.field, text: "Heading" }, frame: framed("review-d", "Entries", "Heading", ...base) },
    },
    {
      baseline: { change: { kind: "stream-detail", stream: fixture.stream, text: "Fixture detail" }, frame: framed("review-e", "Entries", "Heading", ...base) },
      varied: { change: { kind: "stream-detail", stream: fixture.stream, text: "Fixture summary" }, frame: framed("review-f", "Entries", "Heading", "Fixture summary", base[1], base[2], base[3]) },
    },
    {
      baseline: { change: { kind: "meaning", stream: fixture.stream, field: fixture.field, text: "Fixture meaning one." }, frame: framed("review-g", "Entries", "Heading", "Fixture summary", base[1], base[2], base[3]) },
      varied: { change: { kind: "meaning", stream: fixture.stream, field: fixture.field, text: "Fixture meaning two." }, frame: framed("review-h", "Entries", "Heading", "Fixture summary", "Fixture meaning two.", base[2], base[3]) },
    },
    {
      baseline: { change: { kind: "stream-label", stream: "fixture_optional", text: "Fixture other records" }, frame: framed("review-i", "Entries", "Heading", "Fixture summary", "Fixture meaning two.", base[2], base[3]) },
      varied: { change: { kind: "stream-label", stream: "fixture_optional", text: "Fixture other entries" }, frame: framed("review-j", "Entries", "Heading", "Fixture summary", "Fixture meaning two.", "Fixture other entries", base[3]) },
    },
    {
      baseline: { change: { kind: "field-label", stream: fixture.stream, field: "note", text: "Fixture other title" }, frame: framed("review-k", "Entries", "Heading", "Fixture summary", "Fixture meaning two.", "Fixture other entries", base[3]) },
      varied: { change: { kind: "field-label", stream: fixture.stream, field: "note", text: "Fixture other heading" }, frame: framed("review-l", "Entries", "Heading", "Fixture summary", "Fixture meaning two.", "Fixture other entries", "Fixture other heading") },
    },
  ];
  const local = [framed("local", "Original", "Title", ...base)];
  assert.equal(judgeDeclarationDisplayBinding(local, pairs, fixture.stream), "bound");
  assert.equal(judgeDeclarationDisplayBinding(local, pairs.slice(0, 5), fixture.stream), "shown-value-unmeasured");
});

test("localized AS-34c captures preset and view pairs for a page that shows them, and stays not run when a kit cannot publish those kinds", async () => {
  const fitted = (publishNewKinds: boolean): { family: AuthorizationFamily; events: string[] } => {
    const target = createAuthorizationStandIn(), { review, controls } = target;
    assert.ok(review && controls);
    const events: string[] = [];
    let publication = 0, stream = "Original fixture records", field = "Original fixture title",
      description = "Original fixture notes", preset = "Fixture preset", view = "Fixture view";
    const family: AuthorizationFamily = {
      ...target,
      controls: {
        ...controls,
        async setDeclarationDisplayValue(change) {
          events.push(`publish:${change.kind}`);
          if (!publishNewKinds && (change.kind === "preset-label" || change.kind === "view-label"))
            throw new Error(`cannot publish ${change.kind}`);
          if (change.kind === "stream-label") stream = change.text;
          else if (change.kind === "field-label") field = change.text;
          else if (change.kind === "preset-label") preset = change.text;
          else if (change.kind === "view-label") view = change.text;
          else description = change.text;
          publication++;
          return { version: `fixture-version-${publication}`, digest: "fixture-declaration-ack" };
        },
      },
      async review(...args) {
        const ordinary = await review(...args);
        const name = ordinary?.artifact?.declarationLabel;
        if (!ordinary || !name) return ordinary;
        const step = publication, revision = step === 0 ? ordinary.revision : `fixture-approval-${step}`;
        const captured = distinctFrame(revision, stream, field, { name, description, extra: [presetValue(preset), viewValue(view)] });
        let completed = false;
        return {
          ...ordinary,
          ...(captured.renderedHtml === undefined ? {} : { renderedHtml: captured.renderedHtml }),
          revision,
          semanticReview: { ...ordinary.semanticReview, declarationText: "more-shown" },
          async finish(decision) {
            const answer = await ordinary.finish(decision, ordinary.revision);
            completed = decision === "approve";
            if (step !== 0) events.push(`approve:${step}`);
            return answer;
          },
          async declarationDisplayBinding() { return completed ? captured.binding : null; },
        };
      },
    };
    return { family, events };
  };
  const bound = fitted(true);
  assert.deepEqual(await outcomes(bound.family), { "AS-34c": "pass", "7.2-12": "pass" });
  assert.deepEqual(bound.events, ["publish:stream-label", "approve:1", "publish:stream-label", "approve:2",
    "publish:field-label", "approve:3", "publish:field-label", "approve:4",
    "publish:stream-description", "approve:5", "publish:stream-description", "approve:6",
    "publish:preset-label", "approve:7", "publish:preset-label", "approve:8",
    "publish:view-label", "approve:9", "publish:view-label", "approve:10"]);
  const cannotPublish = fitted(false);
  assert.deepEqual(await outcomes(cannotPublish.family), { "AS-34c": "not-verified", "7.2-12": "pass" },
    "a shown preset or view label a kit cannot republish stays not run, never passed");
});
