// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { FamilyCase } from "../harness/runner.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { issue } from "./authorization-family-grants.ts";
import { input, observed, record, selection } from "./authorization-family-support.ts";

export const V1_03_AUTHORIZATION_CASES: readonly FamilyCase<"authorization">[] = [
  {
    caseId: "7.2-2/required-fields-explicit-in-issued-stream-grants",
    family: "authorization",
    requirements: [requirementRecord("7.2-2")],
    async run(family) {
      const declared = input(family.controls?.declareEmptyRequiredFloor, "Declared empty required-field floor");
      const { stream: name, field } = await declared();
      const issued = await issue(family, selection({ streams: [{ name, fields: [field] }] }));
      const row = Array.isArray(issued.grant.streams)
        ? issued.grant.streams.find((entry) => record(entry).name === name)
        : undefined;
      if (!(issued.issued && row)) {
        return { outcome: "not-verified", missingInput: "Issued StreamGrant for the empty-floor control" };
      }
      return observed(
        "Issued StreamGrant",
        isDeepStrictEqual(record(row).required_fields, []),
        "The required_fields array was explicit for the empty-floor control.",
        "A decoded empty-floor StreamGrant omitted or misstated required_fields."
      );
    },
  },
];
