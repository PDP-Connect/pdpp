// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyCase } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { isObject } from "../source/family-oracles.ts";

const requirement = requirementRecord("5.R936-1");

/**
 * Core line 936: for a `provider_native` source, `source.id` is identical to the protected-resource identifier the
 * authorization server already accepted. The declaration is one side; the accepted identifier comes from the AS's own
 * resource configuration and is a named input, never taken from the declaration.
 */
export const PROVIDER_NATIVE_SOURCE_CASES: readonly FamilyCase<"sourceArtifacts">[] = [
  {
    caseId: "5.R936-1/provider-native-source-id-is-the-accepted-resource",
    family: "sourceArtifacts",
    requirements: [requirement],
    run(family) {
      const { declaration, acceptedResourceIdentifier } = family;
      const source = isObject(declaration) ? declaration.source : undefined;
      if (!(isObject(source) && typeof source.kind === "string" && source.kind.trim() !== "")) {
        return Promise.resolve({
          outcome: "not-run",
          reason: reason.input(
            INPUT.artifact("source-declaration"),
            "A captured declaration whose source member names a kind (Core 5.R936-1)"
          ),
        });
      }
      const evidenceSource = "Captured declaration object and the AS's accepted resource identifier";
      if (source.kind !== "provider_native") {
        const { condition, coreLine } = requirement.trigger as { condition: string; coreLine: number };
        return Promise.resolve({
          outcome: "not-applicable",
          condition: { condition, coreLine },
          evidence: [{ source: "Captured declaration object", observation: "The declared source kind is not provider_native." }],
        });
      }
      if (acceptedResourceIdentifier === undefined) {
        return Promise.resolve({
          outcome: "not-run",
          reason: reason.input(
            "acceptedResourceIdentifier",
            "The protected-resource identifier the authorization server accepted for this resource, from its own resource configuration"
          ),
        });
      }
      if (source.id !== acceptedResourceIdentifier) {
        const observation = "The provider_native source.id differs from the accepted protected-resource identifier.";
        return Promise.resolve({
          outcome: "fail",
          detail: observation,
          evidence: [{ source: evidenceSource, observation }],
        });
      }
      return Promise.resolve({
        outcome: "pass",
        evidence: [
          {
            source: evidenceSource,
            observation: "The provider_native source.id equals the accepted resource identifier.",
          },
        ],
      });
    },
  },
];
