// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a retained consent record read as a copy of the review, so a record that kept different terms, or
// another approval's digest, is never told from the review it should equal.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AuthorizationReviewTerms } from "../src/harness/families/authorization.ts";
import { retainedTermsOf } from "../src/harness/families/retained-terms.ts";

const approved = {
  accessMode: "continuous",
  streams: [{ name: "notes", fields: ["id"], instance_ids: ["i"], required_fields: ["id"], time_constraint: { field: "day", type: "date", since: "2026-01-01", until: "2026-02-01" } }],
} as unknown as AuthorizationReviewTerms;

describe("the terms a retained consent record keeps", () => {
  it("does not infer retained claim attribution from the approved page", () => {
    const shown = { ...approved, clientClaims: ["shown"], claimAttribution: "review requester" };
    const sameDigest = { review_digest: "d-1", client_claims: { commitments: ["stored"] } };
    const omitted = retainedTermsOf(sameDigest, "d-1", shown);
    assert.deepEqual(omitted?.clientClaims, ["stored"]);
    assert.equal(omitted?.claimAttribution, undefined);
    const retained = retainedTermsOf(
      { ...sameDigest, client_claims: { commitments: ["stored"], attributed_to: "stored requester" } },
      "d-1",
      shown
    );
    assert.equal(retained?.claimAttribution, "stored requester");
  });
  it("is none for a record bound to another digest", () => {
    assert.equal(retainedTermsOf({ review_digest: "d-0" }, "d-1", approved), null);
  });
  it("takes the floor and window from the record and the display from what it displayed", () => {
    const terms = retainedTermsOf(
      {
        review_digest: "d-1",
        streams: [{ name: "notes", required_fields: ["id", "t"], time_window: { type: "date", since: "2026-01-02" } }],
        displayed: { display_values: [{ id: "display.name", value: "Notes", language: "en" }], client: { display_name: "App" } },
      },
      "d-1",
      approved
    ) as unknown as { streams: Record<string, unknown>[]; declarationLabel: unknown; requesterLabel: unknown };
    assert.deepEqual(terms.streams[0]?.required_fields, ["id", "t"]);
    assert.deepEqual(terms.streams[0]?.time_constraint, { field: "day", type: "date", since: "2026-01-02" });
    assert.deepEqual(terms.declarationLabel, { member: "display.name", language: "en", text: "Notes" });
    assert.equal(terms.requesterLabel, "App");
  });
});

import { floorOf } from "../src/harness/families/flip-auth-review-capture.ts";

describe("a page's required-fields line", () => {
  it("reads 'none' as the explicit empty floor and other words as fields", () => {
    assert.deepEqual(floorOf("Always included: none"), []);
    assert.deepEqual(floorOf("Always included: id, title"), ["id", "title"]);
    assert.equal(floorOf("no colon here"), undefined);
    assert.equal(floorOf(undefined), undefined);
  });
});

import { labelMemberMatches } from "../src/harness/seed/consent-readback.ts";

describe("a retained display member", () => {
  it("matches the fixture's label by the stream's own name, and not by the alias form (broken twin: alias form retained)", () => {
    assert.ok(labelMemberMatches("streams[fixture_items].display.label", "streams.items.display.label", "fixture_items"));
    assert.ok(!labelMemberMatches("streams.items.display.label", "streams.items.display.label", "fixture_items"));
    assert.ok(labelMemberMatches("display.name", "display.name", "fixture_items"));
    assert.ok(!labelMemberMatches("streams[other].display.label", "streams.items.display.label", "fixture_items"));
  });
});
