// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { stop } from "../harness/case-stop.ts";
import { describeResourceExchange } from "../harness/families/resources.ts";
import { requestCore } from "../harness/http.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { defineCase, grantOf, Observation, object } from "./resource-family-kit.ts";

/** The most identical protected reads one grant makes before the case reports the refusal as not exercised. */
const BURST_BOUND = 150;

/**
 * Core's error table names the answer to "too many requests". A product that never limits reads never gives it,
 * so the case sends a bounded burst of identical reads on one disposable grant and judges the first 429 it gets.
 * A burst the read surface admits whole shows no limit within the bound and nothing beyond it: the case is Not run,
 * with the bound stated, and waits for the declaration that the target offers no read rate limit. It is never a
 * pass and never Not applicable.
 */
function rateCase(record: "8.L2431a" | "8.L2431b", slug: string) {
  return defineCase(slug, [record], async (family) => {
    const { token } = await grantOf(family, [
      {
        name: family.fixture.cast.streams.primary,
        fields: ["id", "title"],
        instanceIds: [family.fixture.cast.instances.first],
      },
    ]);
    const location = `${family.queryBase}/streams`;
    const control = await requestCore(family.queryBase, location, { token });
    if (control.status !== 200) {
      throw stop.fixture(
        "did-not-admit-first-otherwise",
        "The target did not admit the first protected read of a fresh client grant."
      );
    }
    let refusal = control;
    for (let sent = 1; sent < BURST_BOUND && refusal.status === 200; sent += 1) {
      refusal = await requestCore(family.queryBase, location, { token });
    }
    if (refusal.status === 200) {
      // Core 2431 is a row of Section 8's error table, which governs the resource server's read surface (Core 1951:
      // "The resource server stores records and serves them to clients filtered by grants"). Core never requires that
      // surface to limit reads, so the answer arises only where it does. A burst admitted whole shows nothing about a
      // limit set above the bound, so the burst never decides the rule: the case is Not run and waits for the target's
      // declaration that it offers no read rate limit (the `rate-limit` declaration, checked against the product's code).
      // A 429 inside the bound is still judged below. The authorization server's grant-lifecycle query is a different
      // surface (Core 1739: "The AS MAY rate-limit the operation with HTTP 429"), so a lifecycle 429 neither decides nor
      // excuses this record.
      return {
        outcome: "not-run",
        reason: reason.control(
          INPUT.capability("rate-limit"),
          `${BURST_BOUND} identical reads were all admitted, which does not rule out a limit above ${BURST_BOUND}; a declaration that the target offers no read rate limit decides this record`
        ),
        evidence: [
          {
            source: `${BURST_BOUND} identical GET ${location} reads with one client grant`,
            observation: `Every one of the ${BURST_BOUND} reads on the Core read surface was admitted with HTTP 200 and none was answered HTTP 429 (measured). A read limit set above ${BURST_BOUND} reads is not ruled out, so this does not show the target offers none.`,
          },
        ],
      };
    }
    if (refusal.status !== 429) {
      throw stop.rerun(
        `The burst of identical protected reads ended with HTTP ${refusal.status}, which is not the Core rate-limit refusal; run the case again.`
      );
    }
    const observed = new Observation("Core protected read answered HTTP 429 during a bounded burst", true);
    observed.cite(describeResourceExchange(control));
    observed.cite(describeResourceExchange(refusal));
    const error = object(object(refusal.json).error);
    if (record === "8.L2431a") {
      observed.expect(
        error.code === "rate_limit_exceeded" && error.type === "rate_limit_error",
        "The HTTP 429 answer carried the Core rate_limit_exceeded code and rate_limit_error type.",
        "The HTTP 429 answer did not carry the Core rate_limit_exceeded code and rate_limit_error type."
      );
    } else {
      observed.expect(
        Boolean(refusal.headers.get("Retry-After")?.trim()),
        "The HTTP 429 answer carried Retry-After.",
        "The HTTP 429 answer lacked Retry-After."
      );
    }
    return observed.outcome();
  });
}

export const FAILURE_PROBE_CASES = [
  rateCase("8.L2431a", "rate-limit-exhaustion-refusal"),
  rateCase("8.L2431b", "rate-limit-refusal-retry-after"),
];
