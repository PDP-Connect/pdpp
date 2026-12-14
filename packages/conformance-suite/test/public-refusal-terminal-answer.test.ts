// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { refusalOutcome } from "../src/tests/authorization-family-support.ts";
import type { PublicRefusalAnswer } from "../src/tests/public-refusal-answer.ts";
import { reason, recordsOf, TYPED } from "./declaration-deferral-kit.ts";
import { legacyStop } from "./legacy-outcome-kit.ts";

const ISSUED_A_CODE = /issued a correlated authorization code/iu;
const TERMINAL_ACCESS_DENIED = /terminal answer was access_denied/u;
const NO_TERMINAL_ANSWER = /no terminal answer|without a terminal answer/u;
const ACCEPTED_INVALID = /accepted invalid request/iu;
const ACCESS_DENIED = /access_denied/u;
const EXPECTED_REFUSAL = /expected invalid_authorization_details/u;
const COULD_NOT_FINISH = /review could not be finished/u;

function verdict(entry: "direct" | "PAR", terminal?: PublicRefusalAnswer) {
  const pending = { kind: "pending", detail: `${entry} reached review without a terminal answer` } as const;
  const answers = terminal === undefined ? [pending] : [terminal];
  return refusalOutcome(
    {
      controlsAccepted: [true],
      // The previous opening classified these as accepted. The verdict must prefer the terminal evidence.
      probesAccepted: [true],
      probesRefused: [false],
      probesUnanswered: [undefined],
      publicAnswers: [answers],
    },
    [0],
    "synthetic public-refusal observation"
  );
}

for (const entry of ["direct", "PAR"] as const) {
  test(`${entry}: review followed by a public invalidity refusal passes`, () => {
    assert.equal(verdict(entry, { kind: "terminal-error", code: "invalid_authorization_details" }).outcome, "pass");
  });

  test(`${entry}: correlated terminal issuance fails with terminal evidence`, () => {
    const result = verdict(entry, { kind: "issued", artifact: "authorization code" });
    assert.equal(result.outcome, "fail");
    assert.ok(result.outcome === "fail");
    assert.match(result.detail, ISSUED_A_CODE);
  });

  test(`${entry}: the wrong terminal error is not treated as acceptance or a pass`, () => {
    const result = verdict(entry, { kind: "terminal-error", code: "access_denied" });
    assert.equal(result.outcome, "fail");
    assert.ok(result.outcome === "fail");
    assert.match(result.detail, TERMINAL_ACCESS_DENIED);
  });

  test(`${entry}: review without a terminal answer remains target-owned Not verified`, () => {
    const result = legacyStop(verdict(entry));
    assert.equal(result.outcome, "not-verified");
    assert.ok(result.outcome === "not-verified");
    assert.equal(result.cause, "target");
    assert.match(result.missingInput, NO_TERMINAL_ANSWER);
  });
}

// Behavioral cases: the suite takes an invalid request that reached the owner's review to its end, with the owner approving
// it, and judges what the server then issues or refuses (Core 1218 lets a server check a request after the owner signs in).
// The stand-in accepts these invalid time ranges in public (the AS-27b fault), so each one reaches review on its own.

type Entry = "direct" | "PAR";
type Approval = "refuses with invalid_authorization_details" | "issues a code" | "access_denied" | "cannot finish";

/**
 * The typed-time-bounds case sends this many valid controls, and finishes all of them before it finishes any invalid request.
 * 10ddb4020c removed the leap-second control (an owner page that cannot finish it), leaving the date, the instant and the timeless one.
 */
const VALID_CONTROLS = 3;

/** The stand-in whose owner approval ends as `approval` says, reached through one entry point only. */
function approvedAs(entry: Entry, approval: Approval) {
  const base = createAuthorizationStandIn(undefined, {
    supportsProcessingPermission: false,
    ...(entry === "direct" ? { pushedRequests: false } : {}),
  });
  base.fault("AS-27b");
  const decisions: string[] = [];
  let finishing = 0;
  const target: AuthorizationFamily = {
    ...base,
    request: async (request) => {
      const response = await base.request(request);
      if (entry === "PAR" && request.url === base.metadataUrl) {
        // A server that requires PAR offers no direct entry point.
        return Response.json({
          ...((await response.json()) as Record<string, unknown>),
          require_pushed_authorization_requests: true,
        });
      }
      return response;
    },
    review: async (location, choice) => {
      const review = (await base.review?.(location, choice)) ?? null;
      return (
        review && {
          ...review,
          finish: async (decision, revision) => {
            decisions.push(decision);
            finishing += 1;
            const control = finishing <= VALID_CONTROLS;
            if (approval === "cannot finish") {
              throw new Error("the owner's session ended");
            }
            const issued = await review.finish(decision, revision);
            // Only the invalid request ends as `approval` says. The valid control is accepted, or a server that ends every
            // approved request in a refusal would leave the refusals unattributable (RFC 6749 section 4.1.2.1).
            if (approval === "issues a code" || control) {
              return issued;
            }
            const callback = new URL(issued.headers.get("location") ?? "");
            callback.searchParams.delete("code");
            callback.searchParams.set(
              "error",
              approval === "access_denied" ? "access_denied" : "invalid_authorization_details"
            );
            return new Response(null, { status: 302, headers: { Location: callback.href } });
          },
        }
      );
    },
  };
  return { target, decisions };
}

async function timeBounds(entry: Entry, approval: Approval) {
  const { target, decisions } = approvedAs(entry, approval);
  const records = await recordsOf(TYPED, target);
  return { records, decisions };
}

for (const entry of ["direct", "PAR"] as const) {
  test(`${entry}: an invalid request the owner approved and the server then refused as invalid is not a Fail`, async () => {
    const { records, decisions } = await timeBounds(entry, "refuses with invalid_authorization_details");
    assert.ok(decisions.includes("approve"), "the owner's review was approved to its end");
    assert.equal(records["6.11-16"]?.outcome, "pass", reason(records["6.11-16"]));
    assert.equal(records["6.11-14"]?.outcome, "pass", reason(records["6.11-14"]));
  });

  test(`${entry}: an invalid request the owner approved and the server issued a code for fails`, async () => {
    const { records, decisions } = await timeBounds(entry, "issues a code");
    assert.ok(decisions.includes("approve"), "the owner's review was approved to its end");
    const result = records["6.11-16"];
    assert.ok(result?.outcome === "fail", reason(result));
    assert.match(result.detail, ACCEPTED_INVALID);
    assert.match(result.detail, ISSUED_A_CODE);
  });

  test(`${entry}: an invalid request the owner approved and the server refused as access_denied fails as the wrong refusal`, async () => {
    const { records, decisions } = await timeBounds(entry, "access_denied");
    assert.ok(decisions.includes("approve"), "the owner's review was approved to its end");
    const result = records["6.11-16"];
    assert.ok(result?.outcome === "fail", reason(result));
    assert.match(result.detail, ACCESS_DENIED);
    assert.match(result.detail, EXPECTED_REFUSAL);
  });

  test(`${entry}: a review the suite cannot finish is Not verified with the target as owner`, async () => {
    const { records, decisions } = await timeBounds(entry, "cannot finish");
    assert.ok(decisions.includes("approve"), "the suite tried to finish the owner's review");
    const result = records["6.11-16"];
    assert.ok(result?.outcome === "not-verified", reason(result));
    assert.equal(result.cause, "target", reason(result));
    assert.match(result.missingInput, COULD_NOT_FINISH);
  });
}
