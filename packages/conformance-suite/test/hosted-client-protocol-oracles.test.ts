// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientSelection } from "../src/harness/client-adapter.ts";
import {
  blankCustomPurposeHandling,
  hasExplicitHostedProjection,
  hostedCursorMatches,
} from "../src/tests/hosted-client-protocol.ts";

test("a changed-context restart uses no cursor, while a continuation retains its peer-issued cursor", () => {
  assert.equal(hostedCursorMatches("restart", undefined), true);
  assert.equal(hostedCursorMatches("restart", "page+cursor%/test"), false);
  assert.equal(hostedCursorMatches("continue", "page+cursor%/test"), true);
});

test("explicit fields or a view meet the projection rule without exact equality to requested fields", () => {
  assert.equal(hasExplicitHostedProjection([{ name: "books", fields: ["title", "id"] }]), true);
  assert.equal(hasExplicitHostedProjection([{ name: "books", view: "summary" }]), true);
  assert.equal(hasExplicitHostedProjection([{ name: "books", fields: ["id"] }, { name: "notes" }]), false);
});

test("a blank custom purpose still needs a decision even though Appendix A descriptions are optional", () => {
  const custom = { purpose_code: "urn:fixture:purpose:catalogue" } as ClientSelection;
  assert.equal(blankCustomPurposeHandling([{ ...custom, purpose_description: "Catalogue books." }], {
    ok: true,
    status: 200,
  }), "handled");
  assert.equal(blankCustomPurposeHandling([{ ...custom, purpose_description: " " }], {
    ok: false,
    status: 400,
  }), "unhandled");
  assert.equal(blankCustomPurposeHandling([], { ok: false, status: 400 }), "handled");
  assert.equal(blankCustomPurposeHandling([], { ok: false, status: 503 }), "undecided");
});
