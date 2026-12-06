// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { FamilyCase } from "../harness/runner.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { input, observed } from "./authorization-family-support.ts";

const source = { id: "urn:conformance:source:admission", kind: "connector" };
function declaration(field: string) {
  return {
    protocol_version: "0.1.0",
    source,
    publisher: { id: "urn:conformance:publisher:admission" },
    declaration_version: randomUUID(),
    display: { name: { en: "Library" }, default_language: "en" },
    streams: [
      {
        name: "books",
        semantics: "mutable_state",
        selection: { fields: true, resources: true },
        primary_key: ["id"],
        schema: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } }, required: ["id"] },
        views: [{ id: "overview", label: "Overview", fields: [field] }],
      },
    ],
  };
}

export const V1_01_AUTHORIZATION_CASES: readonly FamilyCase<"authorization">[] = [
  {
    caseId: "5.8-2/authorization-family-retained-view-membership",
    family: "authorization",
    requirements: requirementRecords(["5.8-2"]),
    async run(family) {
      const registry = input(family.declarations, "Operator declaration admission and readback");
      const valid = declaration("title");
      const invalid = declaration("outside");
      const invalidDecision = await registry.admit(invalid);
      if (invalidDecision === "accepted") {
        return observed(
          "Declaration admission",
          false,
          "",
          "The AS accepted a view field absent from its stream schema."
        );
      }
      if (invalidDecision !== "rejected") {
        return { outcome: "not-verified", missingInput: "A determinate response to the invalid declaration" };
      }
      const validDecision = await registry.admit(valid);
      if (validDecision !== "accepted") {
        return { outcome: "not-verified", missingInput: "Acceptance of the declared-field control" };
      }
      const retained = await registry.read(source.id, valid.declaration_version);
      if (!isDeepStrictEqual(retained, valid)) {
        return { outcome: "not-verified", missingInput: "Readback matching the declared-field control" };
      }
      return observed(
        "Declaration admission and readback",
        true,
        "The AS refused the undeclared field and retained the declared-field control.",
        ""
      );
    },
  },
];
