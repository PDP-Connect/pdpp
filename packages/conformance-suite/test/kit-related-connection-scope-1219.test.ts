import assert from "node:assert/strict";
import { test } from "node:test";
import { independentlyHeldRelatedId } from "../src/harness/seed/owner-scopes.ts";

test("a second-connection witness needs the actual row and a definitive first-connection refusal", async () => {
  for (const status of [403, 404]) {
    assert.equal(await independentlyHeldRelatedId("f7", async () => true, async () => status), "f7");
  }
  for (const status of [200, 401, 429, 503]) {
    assert.equal(await independentlyHeldRelatedId("f7", async () => true, async () => status), undefined);
  }
  assert.equal(await independentlyHeldRelatedId("f7", async () => false, async () => 404), undefined);
  assert.equal(await independentlyHeldRelatedId("f7", async () => true, async () => { throw new Error("no reply"); }), undefined);
});
