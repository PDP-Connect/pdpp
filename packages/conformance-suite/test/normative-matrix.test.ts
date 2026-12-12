// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Drift tests for the clause-level normative matrix.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { REPORT_CLASSIFICATION_CHECK_IDS } from "../src/report/classification.ts";
import { caseRole } from "../src/report/requirements.ts";
import { isCoreRole, REQUIREMENTS } from "../src/requirements/catalog.ts";
import { evidenceProcedureFor } from "../src/requirements/evidence-plans.ts";
import { CLAUSE_MATRIX, DEFAULT_SPEC_VERSION, hasClauseCheck } from "../src/requirements/matrix.ts";
import { makeSpecLocator, missingVerbatimCitations, verbatimClauseFragments } from "../src/requirements/spec-scan.ts";
import { sourceDeclarationCheckId } from "../src/source/declaration-evidence.ts";
import { ALL_CASES } from "../src/suite.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SPEC = readFileSync(join(REPO_ROOT, "packages/conformance-suite/spec/spec-core.md"), "utf8");
const SPEC_LINES = SPEC.split("\n");
const HEADING = /^#{1,6} (?<title>.+)$/u;
const EXPLICIT_ANCHOR = /\{#(?<anchor>[^}]+)\}/u;
const NON_SLUG_CHARS = /[^a-z0-9 -]/gu;
const SPACES = / /gu;
const SECTION_HEADING = /^## (?<number>\d+)\./u;
const NORMATIVE_KEYWORD = /\b(?:MUST NOT|MUST|SHALL NOT|SHALL|SHOULD NOT|SHOULD|REQUIRED|MAY)\b/u;

function specAnchors(): ReadonlySet<string> {
  const anchors = new Set<string>();
  for (const line of SPEC_LINES) {
    const title = HEADING.exec(line)?.groups?.title;
    if (!title) {
      continue;
    }
    const explicit = EXPLICIT_ANCHOR.exec(title)?.groups?.anchor;
    if (explicit) {
      anchors.add(`#${explicit}`);
    } else {
      anchors.add(`#${title.trim().toLowerCase().replace(NON_SLUG_CHARS, "").replace(SPACES, "-")}`);
    }
  }
  return anchors;
}

function normativeSpecLines(): readonly { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  let sectionOrdinal = 0;
  let inFence = false;
  for (const [index, line] of SPEC_LINES.entries()) {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const sectionNumber = SECTION_HEADING.exec(line)?.groups?.number;
    if (sectionNumber) {
      sectionOrdinal = Number(sectionNumber);
      continue;
    }
    const inScope = (sectionOrdinal >= 4 && sectionOrdinal <= 8) || sectionOrdinal === 10;
    if (inScope && NORMATIVE_KEYWORD.test(line)) {
      found.push({ line: index + 1, text: line.trim() });
    }
  }
  return found;
}

const clauses = CLAUSE_MATRIX;

test("the clause inventory uses the adopted Core revision", () => {
  assert.equal(DEFAULT_SPEC_VERSION, "0.1");
});

test("every catalogue requirement traces to at least one clause", () => {
  const mapped = new Set(clauses.flatMap((clause) => clause.requirementIds));
  const orphans = REQUIREMENTS.filter((requirement) => !requirement.retired)
    .map((requirement) => requirement.id)
    .filter((id) => !mapped.has(id));
  assert.deepEqual(orphans, [], `Section 9 items with no underlying clause: ${orphans.join(", ")}.`);
});

test("every requirement id a clause cites exists in the catalogue", () => {
  const known = new Set(REQUIREMENTS.map((requirement) => requirement.id));
  const unknown = [...new Set(clauses.flatMap((clause) => clause.requirementIds))].filter((id) => !known.has(id));
  assert.deepEqual(unknown, [], `Unknown requirement ids: ${unknown.join(", ")}.`);
});

test("every clause anchor is a heading anchor spec-core.md defines", () => {
  const anchors = specAnchors();
  const dangling = [
    ...new Set(
      clauses
        .filter((clause) => !anchors.has(clause.specAnchor))
        .map((clause) => `${clause.clauseId} -> ${clause.specAnchor}`)
    ),
  ];
  assert.deepEqual(dangling, [], `Clauses point at missing anchors: ${dangling.join(", ")}.`);
});

test("every case id a clause cites is registered", () => {
  const registered = new Set([...ALL_CASES, ...registeredFamilyCaseList()].map(({ caseId }) => caseId));
  const dangling = [
    ...new Set(
      clauses.flatMap((clause) =>
        clause.caseIds.filter((id) => !registered.has(id)).map((id) => `${clause.clauseId} -> ${id}`)
      )
    ),
  ];
  assert.deepEqual(dangling, [], `Clauses cite missing cases: ${dangling.join(", ")}.`);
});

test("every executable clause mapping includes a case scoped to a role the clause binds", () => {
  const rolesByCase = new Map(ALL_CASES.map((entry) => [entry.caseId, caseRole(entry.caseId)] as const));
  const oppositeRoleOnly = clauses
    .filter((clause) => clause.caseIds.some((id) => rolesByCase.has(id)))
    .filter(
      (clause) =>
        !clause.caseIds.some((id) => {
          const role = rolesByCase.get(id);
          return role !== undefined && clause.role.includes(role);
        })
    )
    .map((clause) => `${clause.clauseId}: ${clause.caseIds.join(", ")}`);
  assert.deepEqual(oppositeRoleOnly, [], "Cases scoped solely to other roles cannot prove a clause.");
});

test("every uncovered MUST clause has an evidence procedure", () => {
  const silent = clauses
    .filter((clause) => clause.level === "must" && clause.caseIds.length === 0 && !evidenceProcedureFor(clause))
    .map((clause) => clause.clauseId);
  assert.deepEqual(silent, [], `MUST clauses with no case and no procedure: ${silent.join(", ")}.`);
});

test("each role bound by a machine-observable MUST with cases has an observation from that role", () => {
  for (const clause of clauses.filter((row) => row.level === "must" && row.role.some(isCoreRole))) {
    const method = evidenceProcedureFor(clause)?.method;
    if (clause.caseIds.length > 0 && (method === "executable-coverage" || method === "mixed-evidence")) {
      for (const role of clause.role.filter(isCoreRole)) {
        assert.ok(
          clause.caseIds.some((id) => caseRole(id) === role),
          `${clause.clauseId} lacks ${role} evidence`
        );
      }
    }
    if (clause.observable === "review-only") {
      assert.equal(clause.caseIds.length, 0, clause.clauseId);
    }
  }
});

test("a partial clause names a registered check and the part it leaves out", () => {
  const publisherChecks = new Set<string>(REPORT_CLASSIFICATION_CHECK_IDS);
  const bad = clauses
    .filter((clause) => {
      if (!clause.partial) {
        return false;
      }
      assert.ok(Object.keys(clause.partial).length > 0, clause.clauseId);
      for (const [role, coverage] of Object.entries(clause.partial)) {
        assert.ok(
          clause.role.some((binding) => binding === role),
          `${clause.clauseId} does not bind ${role}`
        );
        assert.ok(coverage.reason.trim(), `${clause.clauseId} lacks the reason for ${role}'s partial coverage`);
      }
      const artifactChecks = clause.publisherCheckIds ?? [];
      const registeredArtifactCheck =
        clause.observable === "artifact-static" &&
        artifactChecks.some((id) => id === clause.clauseId) &&
        artifactChecks.every((id) => publisherChecks.has(id));
      return !clause.gapNote?.trim() || (clause.caseIds.length === 0 && !registeredArtifactCheck);
    })
    .map((clause) => clause.clauseId);
  assert.deepEqual(bad, [], `Partial clauses need a registered check and a gapNote naming the gap: ${bad.join(", ")}.`);
});

test("partial cases do not count as full MUST-clause coverage", () => {
  const partial = CLAUSE_MATRIX.find(
    (clause) => clause.level === "must" && clause.partial && clause.caseIds.length > 0
  );
  assert.ok(partial);
  assert.equal(hasClauseCheck(partial), false);
});

test("clause ids are unique", () => {
  const ids = clauses.map((clause) => clause.clauseId);
  assert.equal(new Set(ids).size, ids.length, "Clause ids are primary keys and must be unique.");
});

test("every clause text is verbatim spec-core.md text", () => {
  const missing: string[] = [];
  for (const clause of clauses) {
    for (const fragment of missingVerbatimCitations(SPEC, clause.text)) {
      missing.push(`${clause.clauseId}: ${fragment.slice(0, 60)}...`);
    }
  }
  assert.deepEqual(missing, [], `Clause text not found verbatim:\n${missing.join("\n")}`);
});

test("freshness, detail and deletion rules in the lock have the right level and resource-server scope", () => {
  const clausesFromLock = [
    {
      id: "8.10-7",
      level: "must",
      anchor: "#freshness",
      quote:
        "The array lists every such instance, whatever the page contains, including an instance that the server has never collected. It lists each instance once.",
    },
    {
      id: "8.10-8",
      level: "must",
      anchor: "#freshness",
      quote:
        "When the resource server cannot establish safely which operations are relevant to the scope, the value is null.",
    },
    {
      id: "8.10-9",
      level: "must",
      anchor: "#freshness",
      quote:
        "It carries that exact snapshot through the session's page cursors and repeats it unchanged on every later page of the session.",
    },
    {
      id: "8.10-10",
      level: "may",
      anchor: "#freshness",
      quote: "An owner-token response MAY carry `last_failure_at` in each entry.",
    },
    {
      id: "8.13-5",
      level: "may",
      anchor: "#get-a-single-record",
      quote: "Otherwise `instance_id` is OPTIONAL.",
    },
    {
      id: "8.13-6",
      level: "must",
      anchor: "#get-a-single-record",
      quote: "It returns 404 `not_found` for an `instance_id` that the query context does not cover.",
    },
    {
      id: "8.14-3",
      level: "must",
      anchor: "#delete-a-record-owner-authenticated",
      quote: "Permanently removes a record from the stream.",
    },
  ];
  for (const { id, level, anchor, quote } of clausesFromLock) {
    assert.ok(SPEC.includes(quote), `Locked wording changed for ${id}`);
    const clause = clauses.find(({ clauseId }) => clauseId === id);
    assert.ok(clause, `The matrix lost ${id}`);
    assert.ok(clause.text.includes(quote), `The matrix lost the locked rule for ${id}`);
    assert.equal(clause.level, level, id);
    assert.equal(clause.specAnchor, anchor, id);
    assert.deepEqual(clause.role, ["resource-server"], id);
  }
});

test("owner deletion is mandatory under RS-1 independently of disposable fixture availability", () => {
  assert.ok(SPEC.includes("get a blob, delete a record (owner-authenticated)."));
  for (const [id, applicability] of [
    ["8.14-1", "an owner DELETE succeeds"],
    ["8.14-2", "an owner DELETE request is made"],
    ["8.14-3", "an owner DELETE succeeds"],
    ["8.14-4", "the resource server chooses how to store a deletion"],
  ] as const) {
    assert.equal(clauses.find(({ clauseId }) => clauseId === id)?.applicability, applicability, id);
  }
});

test("the matrix accounts for every normative line in the spec scan", () => {
  const unaccounted: string[] = [];
  for (const { line, text } of normativeSpecLines()) {
    const covered = clauses.some((clause) =>
      verbatimClauseFragments(clause.text).some((fragment) => text.includes(fragment))
    );
    if (!covered) {
      unaccounted.push(`L${line}: ${text.slice(0, 120)}`);
    }
  }
  assert.deepEqual(unaccounted, [], `Normative lines missing from the matrix:\n${unaccounted.join("\n")}`);
});

test("list-records citations retain their frozen line, role and level", () => {
  const locate = makeSpecLocator(SPEC);
  const expected = [
    ["8.12-5", 2224, "resource-server", "must"],
    ["8.12-6", 2225, "resource-server", "must"],
    ["8.12-9", 2232, "resource-server", "must"],
    ["8.L2232-1", 2232, "client", "should"],
    ["8.12-23", 2247, "resource-server", "must"],
    ["8.12-24", 2232, "resource-server", "may"],
    ["8.12-25", 2253, "resource-server", "must"],
    ["8.12-26", 2253, "client", "must"],
    ["8.12-27", 2261, "resource-server", "must"],
    ["8.12-28", 2255, "resource-server", "must"],
    ["8.12-29", 2245, "resource-server", "must"],
    ["8.12-30", 2245, "resource-server", "must"],
    ["8.12-31", 2245, "resource-server", "must"],
    ["8.12-32", 2245, "resource-server", "must"],
    ["8.12-33", 2228, "resource-server", "may"],
    ["8.12-34", 2234, "resource-server", "may"],
    ["8.12-35", 2239, "resource-server", "may"],
  ] as const;
  const byId = new Map(clauses.map((clause) => [clause.clauseId, clause]));
  for (const [id, line, role, level] of expected) {
    const clause = byId.get(id);
    assert.ok(clause, id);
    assert.deepEqual(
      [locate(clause.text, "8", clause.specAnchor), clause.role, clause.level],
      [line, [role], level],
      id
    );
  }
  assert.equal(byId.get("8.12-9")?.text, "Warnings are not errors and MUST NOT change the HTTP status.");
  assert.equal(byId.get("8.L2232-1")?.text, "clients SHOULD branch on `code`, not on message text.");
  assert.ok(SPEC_LINES[2246]?.startsWith(byId.get("8.12-23")?.text ?? ""));
  assert.ok(byId.get("8.12-23")?.text.endsWith("The selected `PDPP-Version` contract is also part of that context."));
});

test("a Source-runner link names the check the Source runner reports for that clause", () => {
  const linked = CLAUSE_MATRIX.filter((clause) => clause.externalCheckIds !== undefined);
  assert.ok(linked.length > 0);
  for (const clause of linked) {
    assert.ok(clause.role.includes("source-declaration"), clause.clauseId);
    assert.deepEqual(clause.externalCheckIds, [sourceDeclarationCheckId(clause.clauseId)], clause.clauseId);
    assert.deepEqual(clause.caseIds, [], clause.clauseId);
    assert.equal(clause.partial, undefined, clause.clauseId);
  }
});

test("every case a clause lists runs in a role that the clause binds", () => {
  const stray = CLAUSE_MATRIX.flatMap((clause) =>
    clause.caseIds.flatMap((caseId) => {
      const role = caseRole(caseId);
      return role !== undefined && !clause.role.includes(role) ? [`${clause.clauseId} lists ${caseId} (${role})`] : [];
    })
  );
  assert.deepEqual(stray, []);
});
