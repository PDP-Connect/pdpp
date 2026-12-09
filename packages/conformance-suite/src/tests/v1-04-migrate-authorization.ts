// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { DATA_ACCESS } from "../harness/client-selection.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { observed } from "./authorization-family-support.ts";

export const V1_04_AUTHORIZATION_CASES: readonly FamilyCase<"authorization">[] = [
  {
    caseId: "8.4-1/data-access-in-authorization-server-metadata",
    family: "authorization",
    requirements: [requirementRecord("8.4-1")],
    async run(family) {
      const response = await family.request(new Request(family.metadataUrl));
      if (response.status !== 200) {
        return { outcome: "not-verified", missingInput: "Successful authorization-server metadata response" };
      }
      const document: unknown = await response.json().catch(() => null);
      if (!document || typeof document !== "object" || Array.isArray(document)) {
        return { outcome: "not-verified", missingInput: "Decoded authorization-server metadata object" };
      }
      const advertised = Reflect.get(document, "authorization_details_types_supported");
      return observed(
        "Authorization-server metadata",
        Array.isArray(advertised) && advertised.includes(DATA_ACCESS),
        "The authorization_details_types_supported list includes the exact Core data-access identifier.",
        "Decoded metadata did not advertise the exact Core data-access identifier in a list."
      );
    },
  },
];
