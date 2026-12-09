// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyCase } from "../harness/runner.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { isObject } from "../source/family-oracles.ts";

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
    requirements: [requirementRecord("6.17-1")],
    run({ declaration }) {
      const verdict = presetStreamNames(declaration);
      const source = "Parsed source declaration";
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
