// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyCase } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { isObject } from "../source/family-oracles.ts";

const requirement = requirementRecord("6.17-1");

function presetStreamNames(declaration: unknown): "duplicate" | "unique" | "unreadable" {
  if (!(isObject(declaration) && Array.isArray(declaration.selection_presets))) {
    return "unreadable";
  }
  let unreadable = declaration.selection_presets.length === 0;
  for (const preset of declaration.selection_presets) {
    if (!(isObject(preset) && Array.isArray(preset.streams)) || preset.streams.length === 0) {
      unreadable = true;
      continue;
    }
    const names = new Set<string>();
    for (const stream of preset.streams) {
      if (!isObject(stream) || typeof stream.name !== "string" || stream.name.length === 0) {
        unreadable = true;
        continue;
      }
      if (names.has(stream.name)) {
        return "duplicate";
      }
      names.add(stream.name);
    }
  }
  return unreadable ? "unreadable" : "unique";
}

export const V1_10_SOURCE_ARTIFACT_CASES: readonly FamilyCase<"sourceArtifacts">[] = [
  {
    caseId: "6.17-1/unique-stream-names-per-published-preset",
    family: "sourceArtifacts",
    requirements: [requirement],
    run({ declaration }) {
      const source = "Parsed source declaration";
      if (isObject(declaration) && !Object.hasOwn(declaration, "selection_presets")) {
        const { trigger } = requirement;
        if (trigger.kind !== "core-condition") {
          throw new Error("6.17-1 must have a Core condition for selection presets.");
        }
        return Promise.resolve({
          outcome: "not-applicable",
          condition: { coreLine: trigger.coreLine, condition: trigger.condition },
          evidence: [{ source, observation: "The published declaration omits selection_presets." }],
        });
      }
      const verdict = presetStreamNames(declaration);
      if (verdict === "duplicate") {
        const observation = "A published selection preset contains the same stream name twice.";
        return Promise.resolve({ outcome: "fail", detail: observation, evidence: [{ source, observation }] });
      }
      if (verdict === "unreadable") {
        return Promise.resolve({
          outcome: "not-run",
          reason: reason.input(
            INPUT.artifact("source-declaration"),
            "Readable published selection presets and stream names"
          ),
        });
      }
      return Promise.resolve({
        outcome: "pass",
        evidence: [{ source, observation: "Every observed preset contains distinct stream names." }],
      });
    },
  },
];
