// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeDeclarationDisplayBinding, type DeclarationDisplayFrame, type DeclarationDisplayValueChange } from "../src/harness/declaration-display-binding.ts";
import { changeDisplayFixture, markDisplayFixture, observeDisplayFixture, observeFinalPage, pairedDisplayObservation, retainedDisplayRecord } from "../src/harness/kit-display-observation.ts";

const fixture = { display: { name: { en: "Fixture library", fr: "Bibliothèque" } }, streams: [{ name: "fixture_items", display: { label: "Records", detail: "Details", fields: { title: { label: "Title", meaning: "Meaning" } } }, description: "Description", schema: { properties: { title: { type: "string" } } }, views: [{ id: "main", label: "View" }] }], selection_presets: [{ id: "main", label: "Preset" }] };
const marked = markDisplayFixture(fixture);
const stream = "fixture_items";
const from = { kind: "stream-label", text: "Fixture records" } as const;
const to = { kind: "stream-label", text: "Fixture entries" } as const;
const changed = (change: DeclarationDisplayValueChange) => changeDisplayFixture(marked, change, stream);

test("name-only kit page is classified by actual words, not ordinary page copy or partial phrases", () => {
  const seen = observeDisplayFixture(changed(from), "Review Fixture library; Fixture recordshift and Records are ordinary words");
  assert.equal(seen?.length, 1);
  assert.equal(seen?.[0]?.kind, "source-name");
  const sameName = changeDisplayFixture(marked, { kind: "stream-label", text: "Fixture library" }, stream);
  assert.equal(observeDisplayFixture(sameName, "Fixture library")?.length, 1);
});

test("kit page with the complete distinctive stream label observes that member independently", () => {
  const seen = observeDisplayFixture(changed(to), "Fixture library\nFixture entries");
  assert.equal(seen?.length, 2);
  assert.equal(seen?.[1]?.member, "streams[fixture_items].display.label");
  assert.equal(seen?.[1]?.text, "Fixture entries");
});

function frame(change: typeof from | typeof to, revision: string, stale = false): DeclarationDisplayFrame {
  const name = { member: "display.name", language: "en", text: "Fixture library" };
  const label = { member: "streams[fixture_items].display.label", language: null, text: change.text };
  const html = `<h1>Fixture library</h1><p>${change.text}</p>`;
  const visible = observeDisplayFixture(changed(change), `Fixture library\n${change.text}`);
  // The stand-in supplies fictional separate response and readback arrays, not the observed inventory.
  const actualApproval = [name, { ...label, text: stale ? from.text : change.text }];
  const actualRetained = [name, label];
  return { renderedHtml: html, binding: pairedDisplayObservation({ approved: true, revision, html, visible, approvedValues: actualApproval, retained: { revision, values: actualRetained } }) };
}

test("a changed visible label without bound approval evidence fails the defensive oracle", () => {
  const baseline = frame(from, "first"), varied = frame(to, "second", true);
  assert.equal(judgeDeclarationDisplayBinding([baseline], [{ baseline: { change: from, frame: baseline }, varied: { change: to, frame: varied } }], stream), "approved-value-differs");
});

test("independent review and retained observations bind both variants", () => {
  const baseline = frame(from, "first"), varied = frame(to, "second");
  assert.equal(judgeDeclarationDisplayBinding([baseline], [{ baseline: { change: from, frame: baseline }, varied: { change: to, frame: varied } }], stream), "bound");
});

test("unread page, missing name, ambiguous name, or missing current approval never establish a binding", () => {
  assert.equal(observeDisplayFixture(changed(to), undefined), undefined);
  assert.equal(observeDisplayFixture(changed(to), "Fixture entries"), undefined);
  assert.equal(observeDisplayFixture(changed(to), "Fixture library Bibliothèque Fixture entries"), undefined);
  assert.equal(pairedDisplayObservation({ approved: false, revision: "first", html: "<p>Fixture library</p>", visible: undefined, approvedValues: undefined, retained: null }), null);
  const baseline = frame(from, "first"), absent = { binding: null, renderedHtml: undefined };
  assert.equal(judgeDeclarationDisplayBinding([baseline], [{ baseline: { change: from, frame: baseline }, varied: { change: to, frame: absent } }], stream), "page-or-record-unobserved");
});

test("all declaration display selectors change one named member without changing the input", () => {
  const variants: DeclarationDisplayValueChange[] = [from, { kind: "field-label", field: "title", text: "Fixture new title" }, { kind: "stream-description", text: "Fixture new description" }, { kind: "stream-detail", text: "Fixture new detail" }, { kind: "preset-label", preset: "main", text: "Fixture new preset" }, { kind: "view-label", view: "main", text: "Fixture new view" }, { kind: "meaning", field: "title", text: "Fixture new meaning" }];
  for (const change of variants) {
    const output = changed(change);
    const found = observeDisplayFixture(output, `Fixture library\n${change.text}`);
    assert.equal(found?.length, 2);
    assert.equal(found?.[1]?.kind, change.kind);
    assert.ok(!JSON.stringify(marked).includes(change.text));
  }
  assert.throws(() => changed({ kind: "field-label", field: "absent", text: "Fixture absent" }));
});

test("a page that shows a value in capitals or cut short is no inventory, never a name-only page", () => {
  for (const shown of ["FIXTURE RECORDS", "Fixture rec…", "Fixture rec...", "AS34C FIXTURE FIXTURE_ITEMS DETAIL: DETAILS", "AS34C fixture fixture_items det…"])
    assert.equal(observeDisplayFixture(changed(from), `Fixture library\n${shown}`), undefined, shown);
  // The value found whole does not hide a second one in another form.
  assert.equal(observeDisplayFixture(changed(from), "Fixture library\nFixture records\nAS34C FIXTURE FIXTURE_ITEMS DESCRIPTION: DESCRIPTION"), undefined);
  // Ordinary words with an ellipsis, and the same value twice, change nothing.
  assert.equal(observeDisplayFixture(changed(from), "Fixture library\nLoading…\nFixture records and Fixture records")?.length, 2);
});

const verdictFor = (declared: string | undefined, recorded: { member?: string; language?: string | null; omit?: boolean; text?: string }) => {
  const at = (change: typeof from | typeof to, revision: string): DeclarationDisplayFrame => {
    const document = changed(change);
    if (declared !== undefined) (document.display as Record<string, unknown>).default_language = declared;
    const name = { member: "display.name", language: "en", text: "Fixture library" };
    const values = recorded.omit ? [name]
      : [name, { member: recorded.member ?? "streams[fixture_items].display.label", language: recorded.language ?? null, text: recorded.text ?? change.text }];
    const html = `<h1>Fixture library</h1><p>${change.text}</p>`;
    return { renderedHtml: html, binding: pairedDisplayObservation({ approved: true, revision, html,
      visible: observeDisplayFixture(document, `Fixture library\n${change.text}`), approvedValues: values, retained: { revision, values } }) };
  };
  const baseline = at(from, "first"), varied = at(to, "second");
  return judgeDeclarationDisplayBinding([baseline], [{ baseline: { change: from, frame: baseline }, varied: { change: to, frame: varied } }], stream);
};

test("a plain label may be recorded with the declaration's default language, and with no other one", () => {
  assert.equal(verdictFor("fr", { language: "FR" }), "bound");
  assert.equal(verdictFor("fr", { language: null }), "bound");
  assert.equal(verdictFor("fr", { language: "en" }), "approved-value-differs");
  assert.equal(verdictFor(undefined, { language: "fr" }), "approved-value-differs", "Core 858: the server must not assume a language");
});

test("a shown text recorded under another id stays undecided; one the record holds nowhere differs, whatever the ids", () => {
  for (const member of ["/streams/0/display/label", "streams[0].display.label", 'streams["fixture_items"].display.label'])
    assert.equal(verdictFor("fr", { member }), "page-or-record-unobserved", member);
  assert.equal(verdictFor("fr", { omit: true }), "approved-value-differs");
  assert.equal(verdictFor("fr", { member: "streams[0].display.label", text: "Fixture older words" }), "approved-value-differs");
});

test("only the settled final page of the reviewed declaration version is an observation", () => {
  const url = "https://product.example/review", document = { ...changed(from), declaration_version: "7" };
  const page = (over: Record<string, unknown> = {}, before: Record<string, unknown> = {}) => [
    { task: "show", phase: "before", url, ...before },
    { task: "show", phase: "after", url, visible: "Fixture library\nFixture records", ...over },
  ];
  const read = (captures: ReturnType<typeof page>, over: Record<string, unknown> = {}) =>
    observeFinalPage({ captures, url, lastTask: "show", fixture: document, reviewedVersion: "7", ...over })?.length;
  assert.equal(read(page()), 2);
  assert.equal(read(page({ url: `${url}/next` })), undefined, "the page moved while it was read");
  assert.equal(read(page({}, { url: `${url}/earlier` })), undefined, "the page moved before it was read");
  assert.equal(read(page({ visible: undefined })), undefined, "the words were not read");
  assert.equal(read(page(), { url: `${url}/next` }), undefined, "the owner is on another page now");
  assert.equal(read(page(), { lastTask: "approve" }), undefined);
  assert.equal(read(page(), { reviewedVersion: "6" }), undefined, "another version's review");
  assert.equal(read(page(), { reviewedVersion: undefined }), undefined);
});

test("the owner's record counts only for exactly this grant and only with its review revision", () => {
  const values = [{ member: "display.name", language: "en", text: "Fixture library" }], evidence = { review_digest: "d1" };
  assert.deepEqual(retainedDisplayRecord("g1", { grant_id: "g1", evidence }, values), { revision: "d1", values });
  assert.deepEqual(retainedDisplayRecord("g1", { evidence }, undefined), { revision: "d1", values: null });
  assert.equal(retainedDisplayRecord("g1", { grant_id: "g2", evidence }, values), null);
  assert.equal(retainedDisplayRecord(undefined, { evidence }, values), null);
  assert.equal(retainedDisplayRecord("g1", { grant_id: "g1", evidence: {} }, values), null);
});
