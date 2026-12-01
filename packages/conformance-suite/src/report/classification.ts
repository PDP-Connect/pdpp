// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { isCoreRole, SPEC_SOURCE } from "../requirements/catalog.ts";
import { ALL_CASES } from "../suite.ts";
import { SUITE_SHA256 } from "../suite-identity.ts";
import { buildSection9ScenarioEvidence } from "./section9-scenarios.ts";

const CLAUSES = ["9.4-1", "9.5-1"] as const;

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function rows(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

function indexed(value: unknown) {
  const entries = rows(value);
  const map = new Map(entries.map((entry) => [entry.id, entry]));
  return map.size === entries.length ? map : undefined;
}

/** Inspect the public artifact. No assertion about the deployment is made here. */
export function inspectReportClassification(bytes: Uint8Array) {
  const document = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  const { roles } = object(document.target);
  if (
    document.disclosure !== "shareable" ||
    object(document.spec).sha256 !== SPEC_SOURCE.sha256 ||
    object(document.suite).sha256 !== SUITE_SHA256 ||
    !Array.isArray(roles) ||
    !roles.length ||
    !roles.every(isCoreRole) ||
    new Set(roles).size !== roles.length
  ) {
    throw new Error("Supply a shareable report from this Core and suite revision with a valid role scope.");
  }
  const expected = buildSection9ScenarioEvidence(
    [],
    new Set(roles),
    undefined,
    ALL_CASES.map((entry) => ({
      caseId: entry.caseId,
      kind: entry.observation?.kind ?? "protocol-visible",
    }))
  );
  const scenarios = indexed(document.section9Scenarios);
  const known = new Set(expected.map(({ id }) => id));
  const scopeMatches = scenarios && [...scenarios.keys()].every((key) => typeof key === "string" && known.has(key));
  const checks = CLAUSES.map((clauseId) => {
    const group = expected.filter(({ id }) => id.startsWith("O") === (clauseId === "9.5-1"));
    const invalid = group.flatMap((entry) => {
      const assertions = indexed(scenarios?.get(entry.id)?.assertions);
      if (!assertions || assertions.size !== entry.assertions.length) {
        return [entry.id];
      }
      return entry.assertions
        .filter(({ id, kind, evidenceByRole }) => {
          const found = assertions.get(id);
          const roleRows = rows(found?.evidenceByRole);
          return (
            found?.kind !== kind ||
            roleRows.length !== evidenceByRole.length ||
            !evidenceByRole.every(({ role }) => roleRows.some((row) => row.role === role))
          );
        })
        .map(({ id }) => id);
    });
    let status = group.length ? "pass" : "outside-role-scope";
    if (!scopeMatches || invalid.length) {
      status = "fail";
    }
    return { clauseId, status, scenariosChecked: group.length, invalid };
  });
  return {
    actor: "conformance-report-publisher",
    reportSha256: createHash("sha256").update(bytes).digest("hex"),
    checks,
  };
}
