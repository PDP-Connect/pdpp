// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { SourceArtifactFault } from "../harness/families/source-artifacts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { checkDeclaration } from "./declaration.ts";

const definitions: readonly [SourceArtifactFault, string, number][] = [
  ["4.6-3", "primary-key-string-types", 402],
  ["4.6-4", "primary-key-required-fields", 402],
  ["5.3-3", "declared-key-and-cursor-fields", 787],
];

export const SOURCE_ARTIFACT_CASES: readonly FamilyCase<"sourceArtifacts">[] = definitions.map(([id, slug, coreLine]) => ({
  caseId: `${id}/${slug}`,
  family: "sourceArtifacts",
  requirement: { id, coreLine, role: "source-declaration", level: "must", trigger: { kind: "unconditional" }, evidenceMethod: "passive" },
  async run(family) {
    const result = checkDeclaration(family.declaration);
    const relevant = result.status === "pass" ? [] : result.issues.filter((issue) => issue.clauses?.includes(id));
    const evidence = [{ source: "Parsed source declaration", observation: relevant.length ? relevant.map((issue) => `${issue.path}: ${issue.code}`).join(", ") : `No ${id} violation found.` }] as const;
    if (relevant.length) return { outcome: "fail", detail: `Declaration violates ${id}.`, evidence };
    if (result.status !== "pass" && result.issues.some((issue) => !issue.clauses?.length && !result.issues.some((other) => other.path === issue.path && other.clauses?.length))) {
      return { outcome: "not-verified", missingInput: `Declaration valid enough to evaluate ${id}` };
    }
    return { outcome: "pass", evidence };
  },
}));
