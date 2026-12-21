import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOCK_MOVE_SLACK_MS, isWithinProductClock } from "../src/tests/lifecycle-erasure-evidence.ts";
import { otherGrantsNote, refusalNote } from "../src/tests/owner-lifecycle-ending.ts";
import { recordProductExchange, withExchangeLog } from "../src/harness/case-exchanges.ts";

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
  const extension = refusalNote(reply(400, { error: "disposition_required" }));
  assert.match(extension, /HTTP 400 an unregistered code/u);
  assert.doesNotMatch(extension, /disposition_required/u);
  assert.match(refusalNote(reply(409, null)), /HTTP 409\)/);
  // The product's own description is not published; its length is.
  assert.match(refusalNote(reply(400, { error: "invalid_request", error_description: "missing g1" })), /invalid_request: an error description \(10 characters\)/);
  assert.doesNotMatch(refusalNote(reply(400, { error: "invalid_request", error_description: "missing g1" })), /missing g1/);
  assert.match(refusalNote(reply(400, { error: "invalid_request", missing: ["g1", "g2"] })), /lists 2 grant\(s\) without a choice\)/);
});

test("the public note counts the other grants; their states, ids and purpose stay in private wire evidence", async () => {
  const body = {
    grants: [
      { grantId: "current-grant" },
      { grantId: "private-active-grant", readState: "active", effect: "end", keep: { purpose: "private-purpose" } },
      { grantId: "private-revoked-grant", readState: "revoked", effect: "record" },
    ],
  };
  const review = async () => {
    recordProductExchange({
      method: "GET", url: "https://as.example/owner/ending-review", status: 200,
      headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    return { status: 200, json: body } as never;
  };
  const captured = await withExchangeLog(() => otherGrantsNote(review, { clientId: "c" }, ["current-grant"]));
  assert.equal(captured.value, " The client has 2 other grant(s) in scope.");
  assert.doesNotMatch(captured.value, /private-active-grant|private-revoked-grant|private-purpose/u);
  assert.deepEqual(JSON.parse(captured.exchanges[0]?.wire?.response.body ?? "{}"), body);
  assert.equal(await otherGrantsNote(review, { clientId: "c" }, body.grants.map(({ grantId }) => grantId)), "");
  assert.equal(await otherGrantsNote(undefined, { clientId: "c" }, []), "");
});

test("the private wire can retain the unknown code and missing grants omitted from the public note", async () => {
  const body = { error: "disposition_required", missing: ["private-grant"], error_description: "private explanation" };
  const captured = await withExchangeLog(async () => {
    recordProductExchange({
      method: "POST", url: "https://as.example/owner/ending", status: 400,
      headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    return refusalNote({ status: 400, json: body } as never);
  });
  assert.match(captured.value, /HTTP 400 an unregistered code.*lists 1 grant/u);
  assert.doesNotMatch(captured.value, /disposition_required|private-grant|private explanation/u);
  assert.deepEqual(JSON.parse(captured.exchanges[0]?.wire?.response.body ?? "{}"), body);
});
