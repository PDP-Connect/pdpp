// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { keepTermsShown, quotedKeepConflict } from "../src/tests/owner-keep-terms.ts";

const ordinary = {
  ordinarySurvivingUse: "The app may use the data only for the approved purpose. It must not disclose to an independent recipient.",
  purpose: "fixture.analytics",
  allowsNewUse: false,
  independentRecipientDisclosure: false,
};
test("a quoted rejected example is ambiguous rather than an observed contrary policy", () => {
  const keep = { ...ordinary, ordinarySurvivingUse: ordinary.ordinarySurvivingUse +
    ' Do not treat Keep as "no restrictions on independent recipient disclosure".' };
  assert.equal(keepTermsShown(keep, ordinary.purpose), false);
  assert.equal(quotedKeepConflict(keep, ordinary.purpose), true);
  assert.equal(quotedKeepConflict({ ...keep, allowsNewUse: true }, ordinary.purpose), false);
  assert.equal(quotedKeepConflict({ ...keep, purpose: "wrong" }, ordinary.purpose), false);
});
test("unquoted contrary permission is never treated as a quoted example", () => {
  const keep = { ...ordinary, ordinarySurvivingUse: ordinary.ordinarySurvivingUse +
    " There are now no restrictions on independent recipient disclosure." };
  assert.equal(keepTermsShown(keep, ordinary.purpose), false);
  assert.equal(quotedKeepConflict(keep, ordinary.purpose), false);
});
