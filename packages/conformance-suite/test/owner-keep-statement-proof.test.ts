import assert from "node:assert/strict";
import { test } from "node:test";
import { keepTermsShown } from "../src/tests/owner-keep-terms.ts";

test("keep prose cannot contradict its own limits", () => {
  const purpose = "https://example.test/purpose";
  const keep = { purpose, allowsNewUse: false, independentRecipientDisclosure: false };
  assert.equal(keepTermsShown({ ...keep, ordinarySurvivingUse: "Use is limited to the approved purpose. The app must not disclose to independent recipients." }, purpose), true);
  assert.equal(keepTermsShown({ ...keep, ordinarySurvivingUse: "Use is not limited to the approved purpose; no restriction on independent recipient disclosure." }, purpose), false);
});
