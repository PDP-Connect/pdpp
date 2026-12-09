// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { grantSchemaViolations } from "../src/harness/grant-schema.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import type { Patch } from "./fixtures/lifecycle-decided.ts";
import { expectOutcomes, targetWith } from "./fixtures/lifecycle-decided.ts";

describe("Core 1378: subject.id is opaque with no format constraint", () => {
  const base = {
    subject: { id: "" },
  };
  it("does not flag an empty subject.id as a format violation", () => {
    const paths = grantSchemaViolations(base as never).map((violation) => violation.path);
    assert.ok(!paths.includes("subject.id"), paths.join(","));
  });
  it("still flags a non-string subject.id", () => {
    const paths = grantSchemaViolations({ subject: { id: 7 } } as never).map((violation) => violation.path);
    assert.ok(paths.includes("subject.id"), paths.join(","));
  });
});

describe("sbk2 review fixes: an unsupported answer is never credited as the Core 1739 exception", () => {
  const durability = (suffix: string) => LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  const keep: Patch = () => ({});

  it("an excess query answered 503 with Retry-After, with no evidence either way about ordered state, is no decision for C1a", () =>
    expectOutcomes([
      [
        "excess 503 + Retry-After",
        durability("C1a-admits-lifecycle-query-per-retry-interval"),
        targetWith(keep, "excess-query-unavailable"),
        "not-verified",
      ],
      [
        "control: the unmodified stand-in passes",
        durability("C1a-admits-lifecycle-query-per-retry-interval"),
        targetWith(keep),
        "pass",
      ],
    ]));

  it("a second owner-review row for a seeded grant that contradicts its stage fails, with no global row count imposed", () => {
    const conflicting: Patch = (fixture) => ({
      ownerReview: async (...args) => {
        const review = await fixture.ownerReview?.(...args);
        const first = review?.grants[0];
        return review && first
          ? { ...review, grants: [...review.grants, { ...first, stage: "receipt-reported" as never }] }
          : (review as never);
      },
    });
    const unrelated: Patch = (fixture) => ({
      ownerReview: async (...args) => {
        const review = await fixture.ownerReview?.(...args);
        return review
          ? { ...review, grants: [...review.grants, { ...review.grants[0], grantId: "unrelated" } as never] }
          : (review as never);
      },
    });
    return expectOutcomes([
      [
        "conflicting second row",
        durability("P9-decommission-distinguishes-four-disposition-stages"),
        targetWith(conflicting),
        "fail",
      ],
      [
        "unrelated extra row",
        durability("P9-decommission-distinguishes-four-disposition-stages"),
        targetWith(unrelated),
        "pass",
      ],
    ]);
  });

  it("a decisive revocation response is graded even when the later introspection is missing", () => {
    const lostIntrospection =
      (status: number): Patch =>
      (fixture) => {
        let calls = 0;
        return {
          revokeToken: () => Promise.resolve(status as never),
          introspect: (token) => {
            calls += 1;
            return calls > 2 ? Promise.resolve(undefined as never) : (fixture.introspect?.(token) as never);
          },
        };
      };
    return expectOutcomes([
      [
        "revocation refused with 400, introspection lost",
        durability("P5-standalone-access-without-disposition"),
        targetWith(lostIntrospection(400)),
        "fail",
      ],
      [
        "revocation answered 503 (no decision), introspection lost",
        durability("P5-standalone-access-without-disposition"),
        targetWith(lostIntrospection(503)),
        "not-verified",
      ],
      [
        "revocation answered 500 (no decision), introspection lost",
        durability("P5-standalone-access-without-disposition"),
        targetWith(lostIntrospection(500)),
        "not-verified",
      ],
    ]);
  });
});
