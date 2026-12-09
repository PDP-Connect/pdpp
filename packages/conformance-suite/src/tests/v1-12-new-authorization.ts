// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { DATA_ACCESS } from "../harness/client-selection.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { issue } from "./authorization-family-grants.ts";
import { input, observed, record, selection, text } from "./authorization-family-support.ts";

/** Judge only the decoded active, known-one-grant result, not a sibling introspection duty. */
export function judgeSingleGrantEnvelope(
  value: unknown,
  expected: Readonly<Record<string, unknown>>
): AssertionOutcome {
  const reply = record(value);
  if (reply.active !== true || Object.keys(expected).length === 0) {
    return { outcome: "not-verified", missingInput: "Active introspection and its paired issued client grant" };
  }
  const details = reply.authorization_details;
  const entry = record(Array.isArray(details) && details.length === 1 ? details[0] : undefined);
  const grant = record(entry.grant);
  const correct = entry.type === DATA_ACCESS && Object.keys(expected).every((key) => Object.hasOwn(grant, key));
  return observed(
    "Active introspection paired with its issued grant",
    correct,
    "The one-grant control has a typed grant envelope with the client-visible top-level grant fields.",
    "The active one-grant control lacks a single typed grant envelope with the client-visible top-level grant fields."
  );
}

export const V1_12_AUTHORIZATION_CASES: readonly FamilyCase<"authorization">[] = [
  {
    caseId: "8.L2001a/active-introspection-one-grant-envelope",
    family: "authorization",
    requirements: [requirementRecord("8.L2001a")],
    async run(family) {
      const declare = input(family.controls?.declareEmptyRequiredFloor, "Isolated source grant control");
      const inspect = input(family.introspect, "Authorized resource-server result observation");
      const { stream: name, field } = await declare();
      const issued = await issue(family, selection({ streams: [{ name, fields: [field] }] }));
      if (!issued.issued) {
        return { outcome: "not-verified", missingInput: "A successful one-grant control" };
      }
      const access = input(text(issued.body.access_token), "Issued control credential");
      return judgeSingleGrantEnvelope(await inspect(access), issued.grant);
    },
  },
];
