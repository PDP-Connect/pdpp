// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { stop } from "../harness/case-stop.ts";
import { describeResourceExchange } from "../harness/families/resources.ts";
import { requestCore } from "../harness/http.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { defineCase, grantOf, Observation, object } from "./resource-family-kit.ts";

/** The most identical protected reads one grant makes before the case reports the refusal as not exercised. */
const BURST_BOUND = 150;

/**
 * Core's error table names the answer to "too many requests". A product that never limits reads never gives it,
 * so the case sends a bounded burst of identical reads on one disposable grant and judges the first 429 it gets.
 * A burst the read surface admits whole imposes no limit within the bound: the record's condition is then shown false and
 * the case reads Not applicable, with the bound and the surface stated. It is never a pass.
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
      // surface to limit reads, so the answer arises only where it does. A burst admitted whole shows the read surface
      // imposed no limit within the bound. The authorization server's grant-lifecycle query is a different surface:
      // Core 1739 lets it answer HTTP 429 in the RFC 6749 form, "The AS MAY rate-limit the operation with HTTP 429",
      // without this row's code, type or Retry-After, so a lifecycle 429 neither decides nor excuses this record. The
      // bound is stated: a read limit set above it is not ruled out.
      const { trigger } = requirementRecord(record);
      if (trigger.kind !== "core-condition") {
        throw new Error(`${record} no longer conditions on too many requests.`);
      }
      return {
        outcome: "not-applicable",
        condition: { coreLine: trigger.coreLine, condition: trigger.condition },
        evidence: [
          {
            source: `${BURST_BOUND} identical GET ${location} reads with one client grant`,
            observation: `Every one of the ${BURST_BOUND} reads on the Core read surface was admitted with HTTP 200 and none was answered HTTP 429, so there was no "too many requests" answer to give (measured). A read limit set above ${BURST_BOUND} reads is not ruled out.`,
          },
          {
            source: "Core 1739 (grant lifecycle query)",
            observation:
              'This row governs the Section 8 read surface. The authorization server\'s lifecycle query is a separate surface where Core says "The AS MAY rate-limit the operation with HTTP 429", in the RFC 6749 error form; a 429 there is outside this record and was not used to decide it.',
          },
        ],
        exchanges: [control.evidence, refusal.evidence],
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
