// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  expectedEffect,
  isLiveRoleObserved,
  keepTermsShown,
  quotedKeepConflict,
  retentionLimitShown,
} from "../src/tests/owner-keep-terms.ts";

const limited = { max_duration: "P17D", on_expiry: "delete" };
const SERVED_LIMIT =
  "The app may keep each record for at most 17 days after it first received it, then must delete it.";

test("quoted contrary terms require a reading; an unquoted conflict after contractions still fails", () => {
  const baseline = "Use is limited to the approved purpose. No independent recipient disclosure.";
  const contrary = "not limited to the approved purpose";
  const keep = (ordinarySurvivingUse: string) => ({ ordinarySurvivingUse, purpose: "fixture" });
  for (const [open, close] of [["'", "'"], ["‘", "’"], ["«", "»"]]) {
    assert.equal(quotedKeepConflict(keep(`${baseline} An example is ${open}${contrary}${close}.`), "fixture"), true);
  }
  const actual = keep(`${baseline} The app's use is ${contrary}. That isn't a quote.`);
  assert.equal(keepTermsShown(actual, "fixture"), false);
  assert.equal(quotedKeepConflict(actual, "fixture"), false);
});
const SERVED_NO_LIMIT =
  "The app states no retention limit, so it may keep the data until it receives a deletion request.";

test("typed retention is compared exactly, absence as null", () => {
  assert.equal(retentionLimitShown(limited, limited), true);
  assert.equal(retentionLimitShown({ ...limited, max_duration: "P3D" }, limited), false);
  assert.equal(retentionLimitShown(null, undefined), true);
  assert.equal(retentionLimitShown(undefined, limited), false);
});

test("served display text must name the issued ceiling and the expiry action", () => {
  assert.equal(retentionLimitShown(SERVED_LIMIT, limited), true);
  assert.equal(retentionLimitShown(SERVED_LIMIT.replace("17", "18"), limited), false);
  assert.equal(retentionLimitShown(SERVED_LIMIT, { ...limited, on_expiry: "anonymize" }), false);
  assert.equal(retentionLimitShown(SERVED_NO_LIMIT, limited), false);
});

test("a grant issued without retention must be shown as having no limit", () => {
  assert.equal(retentionLimitShown(SERVED_NO_LIMIT, undefined), true);
  assert.equal(retentionLimitShown(SERVED_LIMIT, undefined), false);
  assert.equal(retentionLimitShown("The app may keep the data.", undefined), false);
});

test("served retention text that negates the expiry action does not state it", () => {
  assert.equal(
    retentionLimitShown("The app may keep each record for at most 17 days, then must not delete it.", limited),
    false
  );
  assert.equal(
    retentionLimitShown("The app may keep each record for at most 17 days. Do not delete it.", limited),
    false
  );
  assert.equal(
    retentionLimitShown(
      "The app may keep each record for at most 17 days, then must make it non-identifiable.",
      { ...limited, on_expiry: "anonymize" }
    ),
    true
  );
  assert.equal(
    retentionLimitShown("The app may keep each record for at most 17 days, then must not make it non-identifiable.", {
      ...limited,
      on_expiry: "anonymize",
    }),
    false
  );
});

test("an unknown on_expiry is unobserved, not a pass", () => {
  assert.equal(retentionLimitShown(SERVED_LIMIT, { ...limited, on_expiry: "archive" }), false);
  assert.equal(retentionLimitShown(SERVED_LIMIT, { max_duration: "P17D" }), false);
});

test("a product that omits the retention limit still fails", () => {
  for (const omitted of [undefined, "", "The app may keep the data it already received."]) {
    assert.equal(retentionLimitShown(omitted, limited), false);
    assert.equal(retentionLimitShown(omitted, undefined), false);
  }
});

test("a live grant must be an end-grant entry; showing record for it fails", () => {
  assert.equal(expectedEffect("active"), "end-grant");
  assert.notEqual(expectedEffect("active"), "record-disposition");
});

test("Core 1483: a closed window is not an ending, so it stays an end-grant entry", () => {
  assert.equal(expectedEffect("window_closed"), "end-grant");
  assert.equal(expectedEffect("expired"), "record-disposition");
  assert.equal(expectedEffect("revoked"), "record-disposition");
  assert.equal(expectedEffect(undefined), undefined);
});

// A real capture: the affected-set review as a reference server served it to the conformance check.
const captured = JSON.parse(
  readFileSync(new URL("./fixtures/owner-affected-review.captured.json", import.meta.url), "utf8")
) as { reviews: { grants: Record<string, any>[] }[] };
const shown = captured.reviews.flatMap(({ grants }) => grants);

test("captured review: keep terms and limit are served as text the parser reads", () => {
  const live = shown.find((grant) => grant.read_state === "active");
  const closed = shown.find((grant) => grant.read_state === "window_closed");
  assert.ok(live && closed);
  assert.equal(
    retentionLimitShown(live.options.keep.retention_limit, { max_duration: "P17D", on_expiry: "delete" }),
    true
  );
  assert.equal(retentionLimitShown(live.options.keep.retention_limit, undefined), false);
  assert.equal(retentionLimitShown(closed.options.keep.retention_limit, undefined), true);
  assert.equal(
    retentionLimitShown(closed.options.keep.retention_limit, { max_duration: "P17D", on_expiry: "delete" }),
    false
  );
  // The same capture with the limit sentence removed fails.
  assert.equal(retentionLimitShown(undefined, { max_duration: "P17D", on_expiry: "delete" }), false);
});

test("captured review: the surviving-use parser reads the capture's surviving_use text", () => {
  // The capture serves no typed flags. Its surviving_use states both terms as sentences:
  // "keep using it only for the approved purpose" and "It may not give it to an independent
  // recipient." Each term is therefore observed as text, and the parser must accept it.
  for (const grant of shown) {
    assert.equal(
      keepTermsShown(
        { purpose: grant.purpose_code, ordinarySurvivingUse: grant.options.keep.surviving_use },
        grant.purpose_code
      ),
      true,
      `${grant.grant_id} ${grant.read_state}`
    );
  }
});

test("keep terms omitted as flags and as text fail; either observation alone passes", () => {
  const purpose = "https://pdpp.dev/purpose/personalization";
  const served = {
    purpose,
    allowsNewUse: false,
    independentRecipientDisclosure: false,
    ordinarySurvivingUse:
      "The app may keep the data it already received and keep using it only for the approved purpose. It may not give it to an independent recipient.",
  };
  assert.equal(keepTermsShown(served, purpose), true);
  // Typed flags alone observe each term, with no independent-recipient sentence served.
  assert.equal(
    keepTermsShown(
      { ...served, ordinarySurvivingUse: "Use only for the approved purpose within the grant retention limit." },
      purpose
    ),
    true
  );
  // Delete both flags and the independent-recipient sentence: that term is shown neither way.
  const { allowsNewUse: _newUse, independentRecipientDisclosure: _recipient, ...withoutFlags } = served;
  assert.equal(
    keepTermsShown(
      {
        ...withoutFlags,
        ordinarySurvivingUse:
          "The app may keep the data it already received and keep using it only for the approved purpose.",
      },
      purpose
    ),
    false
  );
  // A flag set true contradicts its term however the text reads.
  assert.equal(keepTermsShown({ ...served, allowsNewUse: true }, purpose), false);
  assert.equal(keepTermsShown({ ...served, independentRecipientDisclosure: true }, purpose), false);
});

test("only a still-active live grant observes a live end-grant row", () => {
  assert.equal(isLiveRoleObserved("active"), true);
  assert.equal(isLiveRoleObserved("expired"), false);
  assert.equal(isLiveRoleObserved("window_closed"), false);
  assert.equal(isLiveRoleObserved("revoked"), false);
  assert.equal(isLiveRoleObserved(undefined), false);
});

test("captured review: the role served for each read state is the one the suite expects", () => {
  const roles: Record<string, string> = { end: "end-grant", record: "record-disposition" };
  assert.ok(shown.some((grant) => grant.read_state === "window_closed"));
  for (const grant of shown) {
    assert.equal(roles[grant.effect], expectedEffect(grant.read_state), `${grant.grant_id} ${grant.read_state}`);
  }
});
