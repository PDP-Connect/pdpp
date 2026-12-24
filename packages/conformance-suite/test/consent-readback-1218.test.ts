// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Kit-path consent readbacks (conf-w2-suite-consent-c-1218): the helpers both selection flows now share, plus the
// already-wired approval-link neighbours (stream completion, instance bindings) whose live stops are missing kit
// members, not missing suite code. Protected risk: a readback the product did not give (a malformed display row, a
// region the kit never named, a binding the introspection did not state) taken as observed, turning a not-run into a
// verdict.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REGION_READER } from "../src/harness/browser/owner-pages.ts";
import { instanceBindingsOf } from "../src/harness/journey/selection-members.ts";
import {
  coreConditionsFromRegion,
  coreConditionsOf,
  displayValuesOf,
  earlierStepsOf,
  retainedDisplayOf,
} from "../src/harness/seed/consent-readback.ts";
import { streamCompletionFromChannel } from "../src/harness/seed/stream-completion.ts";

describe("consent readback helpers", () => {
  it("reads display values in both spellings and refuses a malformed row", () => {
    assert.deepEqual(displayValuesOf([{ id: "display.name", value: "Notebook", language: "en" }]), [
      { member: "display.name", language: "en", text: "Notebook" },
    ]);
    assert.deepEqual(displayValuesOf([{ member: "display.name", text: "Carnet", language: null }]), [
      { member: "display.name", language: null, text: "Carnet" },
    ]);
    assert.equal(displayValuesOf([{ id: "display.name" }]), undefined);
    assert.equal(displayValuesOf("Notebook"), undefined);
  });

  it("reads retained display from the record or its evidence, and nothing when absent", () => {
    const rows = [{ id: "display.name", value: "Notebook", language: "en" }];
    assert.equal(retainedDisplayOf({ display_values: rows })?.[0]?.text, "Notebook");
    assert.equal(retainedDisplayOf({ evidence: { display_values: rows } })?.[0]?.text, "Notebook");
    assert.equal(retainedDisplayOf({}), undefined);
  });

  it("adds the wording of earlier steps that the record keeps in its own list", () => {
    const final = [{ id: "display.name", value: "Notebook", language: null }];
    const earlier = [{ id: "display.name", value: "Carnet", language: "fr" }];
    const texts = (body: unknown, own?: unknown) => retainedDisplayOf(body, own)?.map(({ text }) => text);
    assert.deepEqual(texts({ evidence: { display_values: final } }, earlier), ["Notebook", "Carnet"]);
    assert.deepEqual(texts({ evidence: { display_values: final } }), ["Notebook"]);
    assert.deepEqual(texts({ evidence: {} }, earlier), undefined);
  });

  it("core conditions: items, lines, observed absence, and unread are distinct", () => {
    assert.deepEqual(coreConditionsFromRegion({ found: true, items: ["Keep it local."] }, true), ["Keep it local."]);
    assert.deepEqual(coreConditionsFromRegion({ found: true, text: "One.\nTwo." }, true), ["One.", "Two."]);
    assert.deepEqual(coreConditionsFromRegion({ found: false }, true), []);
    assert.equal(coreConditionsFromRegion({ found: false }, false), undefined);
    assert.equal(coreConditionsFromRegion(undefined, true), undefined);
    assert.deepEqual(coreConditionsOf({ core_conditions: ["Send a paper copy."] }), ["Send a paper copy."]);
    assert.equal(coreConditionsOf({ core_conditions: [42] }), undefined);
  });

  it("earlier steps come from pre-review captures; the final show task is not an earlier step", () => {
    const steps = earlierStepsOf([
      {
        address: "https://product.example/choose",
        task: "choose",
        commands: [["click", "css", "#keep"]],
        captured: { declarationLabel: { found: true, text: "Library items", lang: "en" } },
      },
      {
        address: "https://product.example/review",
        task: "show",
        commands: [["capture", "declarationLabel", "#label", "render"]],
        captured: { declarationLabel: { found: true, text: "Library items", lang: "en" } },
      },
    ] as never);
    assert.deepEqual(steps, [
      {
        affectedChoice: true,
        label: { member: "display.name", language: "en", text: "Library items" },
        page: "https://product.example/choose",
      },
    ]);
  });

  it("the render capture reports element names and structure without text or attribute values", () => {
    const script = REGION_READER("#label", "render");
    assert.match(script, /elements:/u);
    assert.match(script, /structure: shape\(el\)/u);
    assert.doesNotMatch(script, /getAttribute\("value"\)/u);
  });
});

describe("already-wired kit members whose stops are missing declarations", () => {
  it("stream completion needs the launcher fault verb; without it no member is offered", async () => {
    assert.deepEqual(await streamCompletionFromChannel(undefined, { source: "s", instance: "i" }), {});
    const channel = {
      abilities: () => Promise.resolve({ fault: true }),
      fault: (name: string) =>
        Promise.resolve(name === "stream-complete" ? JSON.stringify({ liveCount: 3 }) : JSON.stringify({ state: "complete", read: "receipt" })),
    };
    const members = await streamCompletionFromChannel(channel as never, { source: "s", instance: "i" });
    assert.deepEqual(await members.recordStreamComplete?.("items"), { liveCount: 3 });
    assert.equal(await members.readStreamCompleteness?.("items"), "complete");
    const broken = {
      abilities: () => Promise.resolve({ fault: true }),
      fault: () => Promise.resolve(JSON.stringify({ liveCount: "three" })),
    };
    const brokenMembers = await streamCompletionFromChannel(broken as never, { source: "s", instance: "i" });
    assert.equal(await brokenMembers.recordStreamComplete?.("items"), null);
  });

  it("instance bindings come only from the introspection answer's pdpp_instance_bindings", async () => {
    const introspect = () =>
      Promise.resolve({
        status: 200,
        body: { pdpp_instance_bindings: [{ stream: "items", instance_id: "handle-1", rs_instance: "stored-1" }, { stream: "items" }] },
      });
    const bindings = await instanceBindingsOf(introspect, { access_token: "tok" }, { grant_id: "grt_1" }, "client-1");
    assert.equal(bindings.length, 1);
    assert.equal(bindings[0]?.ownerInstanceId, "stored-1");
    assert.deepEqual(await instanceBindingsOf(undefined, { access_token: "tok" }, { grant_id: "grt_1" }, "client-1"), []);
    assert.deepEqual(
      await instanceBindingsOf(() => Promise.resolve({ status: 200, body: {} }), { access_token: "tok" }, { grant_id: "grt_1" }, "client-1"),
      []
    );
  });
});
