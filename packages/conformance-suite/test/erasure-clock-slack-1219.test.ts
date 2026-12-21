import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOCK_MOVE_SLACK_MS, isWithinProductClock } from "../src/tests/lifecycle-erasure-evidence.ts";
import { otherGrantsNote, refusalNote } from "../src/tests/owner-lifecycle-ending.ts";

// The launcher moves a product's clock by whole seconds, so a time the product stamps can sit up to that far from real time.
test("a product time up to the whole-second step outside the real window still counts as inside", () => {
  assert.equal(isWithinProductClock(1000 - CLOCK_MOVE_SLACK_MS, 1000, 2000), true);
  assert.equal(isWithinProductClock(2000 + CLOCK_MOVE_SLACK_MS, 1000, 2000), true);
});

test("a product time beyond the step, or not a number, is outside", () => {
  assert.equal(isWithinProductClock(1000 - CLOCK_MOVE_SLACK_MS - 1, 1000, 2000), false);
  assert.equal(isWithinProductClock(2000 + CLOCK_MOVE_SLACK_MS + 1, 1000, 2000), false);
  assert.equal(isWithinProductClock(undefined, 1000, 2000), false);
});

test("a refused complete submission is noted with its status and code; an accepted one adds nothing", () => {
  const reply = (status: number, json: unknown) => ({ status, json, headers: {}, text: "" }) as never;
  assert.equal(refusalNote(reply(200, {})), "");
  assert.match(refusalNote(reply(400, { error: "disposition_required" })), /HTTP 400 disposition_required/);
  assert.match(refusalNote(reply(409, null)), /HTTP 409\)/);
  // The product's own description is not published; its length is.
  assert.match(refusalNote(reply(400, { error: "invalid_request", error_description: "missing g1" })), /invalid_request: an error description \(10 characters\)/);
  assert.doesNotMatch(refusalNote(reply(400, { error: "invalid_request", error_description: "missing g1" })), /missing g1/);
  assert.match(refusalNote(reply(400, { error: "invalid_request", missing: ["g1", "g2"] })), /lists 2 grant\(s\) without a choice\)/);
});

test("the other grants of a client in an ending's scope are counted with their states", async () => {
  const review = async () =>
    ({ status: 200, json: { grants: [{ grantId: "a" }, { grantId: "x", readState: "active", effect: "end", keep: { purpose: "p1" } }, { grantId: "y", readState: "revoked", effect: "record" }] } }) as never;
  assert.equal(
    await otherGrantsNote(review, { clientId: "c" }, ["a"]),
    ` The client's other 2 grant(s) in scope: x active/end {"grantId":"x","readState":"active","effect":"end","keep":{"purpose":"p1"}}; y revoked/record {"grantId":"y","readState":"revoked","effect":"record"}.`
  );
  assert.equal(await otherGrantsNote(review, { clientId: "c" }, ["a", "x", "y"]), "");
  assert.equal(await otherGrantsNote(undefined, { clientId: "c" }, []), "");
});
