// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { captureSourceArtifact } from "../harness/families/source-artifacts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { isObject } from "../source/family-oracles.ts";

const requirement = requirementRecord("4.8-1");
const evidenceSource = "Captured declaration and independently supplied platform field names";
const timestampNames = [
  {
    reserved: "source_created_at",
    aliases: ["created_at", "createdAt", "creation_time", "creationTime", "created_time"],
  },
  {
    reserved: "source_updated_at",
    aliases: ["updated_at", "updatedAt", "modified_at", "modifiedAt", "update_time", "updateTime"],
  },
] as const;

type TimestampNames = (typeof timestampNames)[number];

/**
 * Read each declared stream's property names: which reserved timestamp names are present, whether a stream's schema
 * is unreadable, and the first reserved name for which a stream declares an alias instead.
 */
function scanDeclaredStreams(streams: readonly unknown[], expected: readonly TimestampNames[]) {
  const observed = new Set<string>();
  let unreadable = false;
  for (const stream of streams) {
    const schema = isObject(stream) ? stream.schema : undefined;
    if (!(isObject(schema) && isObject(schema.properties))) {
      unreadable = true;
      continue;
    }
    const { properties } = schema;
    for (const { reserved, aliases } of expected) {
      if (aliases.some((alias) => Object.hasOwn(properties, alias))) {
        return { alternativeFor: reserved, observed, unreadable };
      }
      if (Object.hasOwn(properties, reserved)) {
        observed.add(reserved);
      }
    }
  }
  return { alternativeFor: undefined, observed, unreadable };
}

export const RESERVED_SOURCE_NAME_CASES: readonly FamilyCase<"sourceArtifacts">[] = [
  {
    caseId: "4.8-1/uses-reserved-source-timestamp-names",
    family: "sourceArtifacts",
    requirements: [requirement],
    // biome-ignore lint/suspicious/useAwait: the family case interface types `run` as returning a Promise.
    async run(family) {
      if (family.platformFieldNames === undefined) {
        return {
          outcome: "not-run",
          reason: reason.input(
            "platformFieldNames",
            "The source platform's independently observed field-name list (platformFieldNames) for Core 4.8-1"
          ),
        };
      }
      const platform = new Set(family.platformFieldNames);
      const expected = timestampNames.filter(
        ({ reserved, aliases }) => platform.has(reserved) || aliases.some((alias) => platform.has(alias))
      );
      if (expected.length === 0 && requirement.trigger.kind !== "unconditional") {
        const { condition, coreLine } = requirement.trigger;
        return {
          outcome: "not-applicable",
          condition: { condition, coreLine },
          evidence: [
            { source: evidenceSource, observation: "The platform field list names neither reserved timestamp." },
          ],
        };
      }

      const { declaration } = captureSourceArtifact(family, false);
      if (!(isObject(declaration) && Array.isArray(declaration.streams))) {
        return {
          outcome: "not-run",
          reason: reason.input(
            INPUT.artifact("source-declaration"),
            "A captured declaration with readable stream schemas for Core 4.8-1"
          ),
        };
      }
      const { alternativeFor, observed, unreadable } = scanDeclaredStreams(declaration.streams, expected);
      if (alternativeFor !== undefined) {
        const observation = `A stream declares an alternative to ${alternativeFor} for a timestamp supplied by the platform.`;
        return { outcome: "fail", detail: observation, evidence: [{ source: evidenceSource, observation }] };
      }
      if (unreadable || observed.size < expected.length || expected.length === 0) {
        return {
          outcome: "not-run",
          reason: reason.input(
            INPUT.artifact("source-declaration"),
            "Readable declared stream fields corresponding to the observed platform timestamps for Core 4.8-1"
          ),
        };
      }
      return {
        outcome: "pass",
        evidence: [
          { source: evidenceSource, observation: "The observed platform timestamps use reserved field names." },
        ],
      };
    },
  },
];
