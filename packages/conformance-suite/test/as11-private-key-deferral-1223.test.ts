// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { resourceKeyDeferrals } from "../src/tests/authorization-family-grants.ts";
import { judgeRefusals, privateCallbackHasWrongError, type RefusalDecisions } from "../src/tests/authorization-family-support.ts";

const all = [0, 1, 2, 3, 4, 5, 6];
const spelling = [0, 3, 4, 5, 6];
const privateAcceptance = { scope: "owner", source: "synthetic accepted declaration" } as const;
const publicAcceptance = { scope: "public", source: "synthetic published declaration" } as const;
const decisions = (refused: boolean): RefusalDecisions => ({
  controlsAccepted: [true],
  probesAccepted: all.map(() => !refused),
  probesRefused: all.map(() => refused),
  probesUnanswered: all.map(() => false),
});

test("all bracket-led key strings use the observed owner deferral under private declaration acceptance", async () => {
  const visited: number[] = [];
  const deferred = await resourceKeyDeferrals(privateAcceptance, all.length, async (index) => {
    visited.push(index);
    return { deferral: { outcome: "decided", observed: ["pushed entry"] }, responses: [] };
  });
  assert.deepEqual(visited, all);
  assert.equal(judgeRefusals(decisions(false), all, "fixture", privateAcceptance, deferred).outcome, "pass");
  assert.equal(judgeRefusals(decisions(false), spelling, "fixture", privateAcceptance, deferred).outcome, "pass");

  const issued = await resourceKeyDeferrals(privateAcceptance, all.length, async (index) => ({
    deferral: index === 4 ? { outcome: "fail", detail: "Fixture issued despite invalid key" } : { outcome: "decided", observed: ["pushed entry"] },
    responses: [],
  }));
  assert.equal(judgeRefusals(decisions(false), spelling, "fixture", privateAcceptance, issued).outcome, "fail");
});

test("public declarations still require the public refusal; unestablished acceptance is not a pass", async () => {
  const notObserved = async (): Promise<never> => { throw new Error("public or unknown acceptance must not open the owner review"); };
  const direct = await resourceKeyDeferrals(publicAcceptance, all.length, notObserved);
  assert.equal(judgeRefusals(decisions(true), spelling, "fixture", publicAcceptance, direct).outcome, "pass");
  assert.notEqual(judgeRefusals(decisions(false), spelling, "fixture", publicAcceptance, direct).outcome, "pass");
  const unknown = await resourceKeyDeferrals(undefined, all.length, notObserved);
  assert.equal(judgeRefusals(decisions(true), all, "fixture", undefined, unknown).outcome, "not-run");
});

test("only a matched client callback can show that the private refusal had the wrong public error", () => {
  const redirect = "https://client.fixture.invalid/callback";
  const response = (error: string) => Response.redirect(`${redirect}?state=expected&error=${error}`);
  assert.equal(privateCallbackHasWrongError(response("access_denied"), redirect, "expected"), false);
  assert.equal(privateCallbackHasWrongError(response("invalid_authorization_details"), redirect, "expected"), true);
  assert.equal(privateCallbackHasWrongError(response("invalid_authorization_details"), redirect, "elsewhere"), false);
  assert.equal(privateCallbackHasWrongError(new Response(null, { status: 403 }), redirect, "expected"), false);
});
