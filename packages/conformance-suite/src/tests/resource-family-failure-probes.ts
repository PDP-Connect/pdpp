// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { describeResourceExchange } from "../harness/families/resources.ts";
import { requestCore } from "../harness/http.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { defineCase, grantOf, Observation, object } from "./resource-family-kit.ts";

const INPUT =
  "Target exposes no openFailureProbe rate-limit control: a disposable operator quota and a trace correlated to the protected read are needed.";

function rateCase(record: "8.L2431a" | "8.L2431b", slug: string) {
  return defineCase(slug, [record], async (family) => {
    if (!family.openFailureProbe) {
      throw new MissingFamilyInput(INPUT, { owner: "target" });
    }
    const probe = await family.openFailureProbe("rate-limit").catch((cause: unknown) => {
      throw new MissingFamilyInput(INPUT, { cause, owner: "target" });
    });
    try {
      const { token } = await grantOf(probe, [
        {
          name: probe.fixture.cast.streams.primary,
          fields: ["id", "title"],
          instanceIds: [probe.fixture.cast.instances.first],
        },
      ]);
      const location = `${probe.queryBase}/streams`;
      const control = await requestCore(probe.queryBase, location, { token });
      if (control.status !== 200) {
        throw new MissingFamilyInput(
          "The target did not admit the first otherwise identical protected read in its disposable quota.",
          { owner: "target" }
        );
      }
      const refusal = await requestCore(probe.queryBase, location, { token });
      const requestId = refusal.headers.get("Request-Id");
      const trace = requestId === null ? null : await probe.traceFor(requestId);
      if (trace?.kind !== "rate-limit" || !trace.denied) {
        throw new MissingFamilyInput(
          "The target provided no Request-Id-correlated rate limiter denial for the observed exchange.",
          { owner: "target" }
        );
      }
      const observed = new Observation("Core protected read with a correlated operator limiter decision", true);
      observed.cite(describeResourceExchange(control));
      observed.cite(describeResourceExchange(refusal));
      const error = object(object(refusal.json).error);
      if (record === "8.L2431a") {
        observed.expect(
          refusal.status === 429 && error.code === "rate_limit_exceeded" && error.type === "rate_limit_error",
          "The exhausted quota returned HTTP 429 with the Core rate-limit error.",
          "The exhausted quota did not return HTTP 429 with the Core rate-limit error."
        );
      } else {
        observed.expect(
          Boolean(refusal.headers.get("Retry-After")?.trim()),
          "The limiter refusal carried Retry-After.",
          "The limiter refusal lacked Retry-After."
        );
      }
      return observed.outcome();
    } finally {
      await probe.close();
    }
  });
}

export const FAILURE_PROBE_CASES = [
  rateCase("8.L2431a", "rate-limit-exhaustion-refusal"),
  rateCase("8.L2431b", "rate-limit-refusal-retry-after"),
];
