// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite seeds the authorization fixture source itself: its date-time stream declares only `id` and `event_at`. A case
// that asks for another field of that stream (`title`) is refused by the product at review as a request for a field absent
// from the retained schema, so the case ends in the product's refusal and never reaches the issued constraint it judges.
//
// Protected risk: AS-27 instant-bounds, AS-27 leap-second and AS-53 instant-minimum fail for the suite's own request.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { selectionDescriptors } from "../src/harness/seed/selection-seed.ts";

describe("the fixture's date-time stream", () => {
  const events = selectionDescriptors().streams.find(({ name }) => name === "fixture_events");
  it("declares only the fields the cases ask for", () => {
    assert.deepEqual(Object.keys(events?.properties ?? {}).sort(), ["event_at", "id"]);
  });
  it("is asked for by no case under a field it does not declare", () => {
    const source = ["selection-resolution", "minimum-collection-independence"].map((name) => readFileSync(new URL(`../src/tests/${name}.ts`, import.meta.url), "utf8")).join("\n");
    const asked = [...source.matchAll(/name: FIXTURE\.dateTime,\s*fields: \[([^\]]*)\]/gu)].map((match) => match[1] ?? "");
    assert.ok(asked.length >= 3);
    for (const fields of asked) assert.doesNotMatch(fields, /FIXTURE\.minimum/u);
  });
});
