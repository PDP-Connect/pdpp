// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { deleteNoticeReviewed, ownerNoticeTextDigest } from "../src/tests/owner-notice-observation.ts";

// The owner's delete statements as a target worded them: every statement Core 1652 requires, in other words than the
// case's own patterns look for, so the case's check leaves the record Not run.
const STATEMENTS = [
  "The app must stop using covered data as soon as practicable after it receives this request: within 48 hours after the request takes effect if it receives it by then, and at once if it receives it later.",
  "It must delete covered data within 30 days of receiving the request, or earlier when a record reaches its retention limit.",
  "The app learns of this request only when it gets an answer from your server. While the app runs, it tries daily to check with your server, but a try is not a received request, and there is no maximum delivery delay.",
  "An app that is not running does not check, and learns of this request only when it next runs and checks.",
  "If your server is offline, the app cannot learn of the request until your server answers.",
  "If your server never answers again before the app receives this request, the app may keep using the data for the approved purpose until its retention limit.",
  "If the app offers deletion, deleting inside it binds the app at once. That is an instruction, not instant physical deletion.",
  "The request covers all data the app received under this grant, its derivatives, and copies held by parties acting for the app and in backups. Learned model parameters, data made non-identifiable before the request, copies acquired independently under another grant, and legally required copies may remain.",
  "These are duties of a conforming app, not proof of remote deletion."
];

const owner = { statements: STATEMENTS };
const TEXT = STATEMENTS.join("\n");
const reading = (verdict: boolean, patch: Record<string, unknown> = {}) => ({
  verdict,
  textSha256: ownerNoticeTextDigest(TEXT),
  reviewer: "independent review agent, separate session from the kit author",
  ...patch,
});

test("a delete notice the case's check cannot match is Not run without a review", async () => {
  const result = await deleteNoticeReviewed(owner, "grant-1");
  assert.equal(result.outcome, "not-run");
  // The words are a person's reading, not a test's: the record waits for a statement bound to the exact words.
  assert.equal(result.outcome === "not-run" && result.reason.code, "input:statement-list");
  assert.equal(result.outcome === "not-run" && "readings" in result && result.readings?.length, 1);
});

test("an independent review of the exact words decides what the check left Not run", async () => {
  const seen: string[] = [];
  const pass = await deleteNoticeReviewed(owner, "grant-1", undefined, async (grantId, text) => {
    seen.push(`${grantId}\n${text}`);
    return reading(true);
  });
  assert.equal(pass.outcome, "pass");
  assert.deepEqual(seen, [`grant-1\n${STATEMENTS.join("\n")}`]);
  const fail = await deleteNoticeReviewed(owner, "grant-1", undefined, async () => reading(false));
  assert.equal(fail.outcome, "fail");
  const unreviewed = await deleteNoticeReviewed(owner, "grant-1", undefined, async () => null);
  assert.equal(unreviewed.outcome, "not-run");
});

test("a review never overrules a contradiction the check found, and is not asked", async () => {
  let asked = false;
  const contrary = { statements: [...STATEMENTS, "The app need not stop using covered data."] };
  const result = await deleteNoticeReviewed(contrary, "grant-1", undefined, async () => {
    asked = true;
    return reading(true);
  });
  assert.equal(result.outcome, "fail");
  assert.equal(asked, false);
});

test("an empty or missing delete section is never sent for review", async () => {
  let asked = false;
  const review = async () => {
    asked = true;
    return reading(true);
  };
  assert.equal((await deleteNoticeReviewed({ statements: [""] }, "grant-1", undefined, review)).outcome, "fail");
  assert.equal((await deleteNoticeReviewed(undefined, "grant-1", undefined, review)).outcome, "not-run");
  assert.equal(asked, false);
});

test("a bare boolean from the target is not a reading and leaves the words Not run", async () => {
  const asBoolean = (async () => true) as unknown as Parameters<typeof deleteNoticeReviewed>[3];
  assert.equal((await deleteNoticeReviewed(owner, "grant-1", undefined, asBoolean)).outcome, "not-run");
  const asFalse = (async () => false) as unknown as Parameters<typeof deleteNoticeReviewed>[3];
  assert.equal((await deleteNoticeReviewed(owner, "grant-1", undefined, asFalse)).outcome, "not-run");
});

test("a reading keyed to other words, or by no independent reader, is not a reading", async () => {
  const other = await deleteNoticeReviewed(owner, "grant-1", undefined, async () =>
    reading(true, { textSha256: ownerNoticeTextDigest(`${TEXT} `) })
  );
  assert.equal(other.outcome, "not-run");
  for (const reviewer of ["", "kit", "Kit author", "self", "the kit", "conformance kit", "Acme kit"]) {
    const result = await deleteNoticeReviewed(owner, "grant-1", undefined, async () => reading(true, { reviewer }));
    assert.equal(result.outcome, "not-run", `reviewer "${reviewer}"`);
  }
});

// Protected risk: the kit-author refusal names no product ("Acme kit" is refused above), and it must not refuse a
// person's name, which would leave every independent reading unusable.
test("a reading by a named person stands", async () => {
  const person = await deleteNoticeReviewed(owner, "grant-1", undefined, async () =>
    reading(true, { reviewer: "Jane Doe" })
  );
  assert.equal(person.outcome, "pass");
});

test("a standing reading's reader is named in the evidence", async () => {
  const result = await deleteNoticeReviewed(owner, "grant-1", undefined, async () => reading(true));
  assert.equal(result.outcome, "pass");
  assert.match(result.outcome === "pass" ? (result.evidence?.[0]?.source ?? "") : "", /independent review agent/u);
});

test("a period belongs to the duty whose words hold it, also when one sentence states both duties", async () => {
  const outcome = async (sentence: string) =>
    (await deleteNoticeReviewed({ statements: [`${sentence} It may keep other data until its retention limit.`] }, "grant-1")).outcome;
  // "30 days" is the deletion period here; the sentence states no period for stopping.
  assert.equal(await outcome("The app must stop using the data as soon as practicable and delete it within 30 days."), "not-run");
  assert.equal(await outcome("The app must stop using the data within 48 hours and delete it within 30 days."), "not-run");
  // Protected risk: a wrong period for either duty still fails.
  assert.equal(await outcome("The app must stop using the data within 5 days and delete it within 30 days."), "fail");
  assert.equal(await outcome("Within 5 days the app must stop using the data, and delete it as soon as practicable."), "fail");
  assert.equal(await outcome("The app must stop using the data as soon as practicable and delete it within 60 days."), "fail");
});

test("a notice that states every other duty still needs the stop-use period in the words about stopping", async () => {
  const notice = (stop: string) => ({
    statements: [
      "The request covers all data the app received, derivatives, training examples, and copies, also in backups.",
      "Learned parameters, data that is non-identifiable, copies independently acquired, and copies kept under legal obligations may remain.",
      `The app must stop using the data as soon as practicable, ${stop}, counted from the effective time, and at once if that has passed.`,
      "It must delete the data 30 days after first authenticated receipt, or at the retention limit, whichever comes first.",
      "Reader hears of the request only when your server answers. It tries daily while it runs, an attempt does not count as receipt, and there is no maximum delay.",
      "If your server never answers again, the app may keep the data for its approved purpose until the retention limit, or indefinitely if there is none.",
      "Support replies in 48 hours.",
      "These are duties of conforming clients, not proof of remote erasure.",
    ],
  });
  assert.equal((await deleteNoticeReviewed(notice("in 48 hours"), "grant-1")).outcome, "pass");
  // Protected risk: a 48-hour period for something else must not stand in for the period to stop.
  assert.equal((await deleteNoticeReviewed(notice("in 5 days"), "grant-1")).outcome, "not-run");
});
