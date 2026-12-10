// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { stop } from "../harness/case-stop.ts";
import { describeResourceExchange } from "../harness/families/resources.ts";
import { requestCore } from "../harness/http.ts";
import { defineCase, grantOf, Observation, object } from "./resource-family-kit.ts";

/** The most identical protected reads one grant makes before the case reports the refusal as not exercised. */
const BURST_BOUND = 150;

/**
 * Core's error table names the answer to "too many requests". A product that never limits reads never gives it,
 * so the case sends a bounded burst of identical reads on one disposable grant and judges the first 429 it gets.
 * No 429 inside the bound shows nothing about the answer, so the case is Not run, never a pass.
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
      throw stop.fixture(
        "limiter-not-reached-in-burst",
        `The target admitted ${BURST_BOUND} identical protected reads of one grant and never answered HTTP 429, so the rate-limit refusal was not exercised.`
      );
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
