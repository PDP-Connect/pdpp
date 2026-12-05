// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { isCoreRole, SPEC_SOURCE } from "../requirements/catalog.ts";
import { ALL_CASES } from "../suite.ts";
import { SUITE_SHA256 } from "../suite-identity.ts";
import { buildSection9ScenarioEvidence } from "./section9-scenarios.ts";

/** Legacy outcomes a migrated row carries unchanged; every other legacy outcome migrates to not-verified. */
const CARRIED: ReadonlySet<string> = new Set(["pass", "fail", "advisory"]);
/** Every legacy tally the importer writes, zero or not; a count is never left out. */
const TALLY_KEYS = ["pass", "fail", "advisory", "skip", "unsupported", "not-tested"] as const;
const UNREGISTERED_LABEL = /^unregistered-case-\d{4}$/u;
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

/** A migrated legacy assessment: no Not applicable row, no pass it could not have, tallies that match its rows. */
function inspectMigrated(document: Record<string, unknown>, bytes: Uint8Array) {
  const migrated = rows(document.rows);
  const legacy = object(document.legacyTallies);
  const tally = (key: string) => migrated.filter((row) => row.legacyOutcome === key).length;
  const registered = new Set(ALL_CASES.map(({ caseId }) => caseId));
  const tallied = new Set<string>([...TALLY_KEYS, ...migrated.map((row) => String(row.legacyOutcome))]);
  const invalid = [
    ...(migrated.length === 0 ? ["no-rows"] : []),
    ...(new Set(migrated.map((row) => row.caseId)).size === migrated.length ? [] : ["duplicate-case"]),
    ...(migrated.some((row) => row.outcome === "not-applicable") ? ["not-applicable-without-evidence"] : []),
    ...(migrated.some((row) => row.outcome === "not-verified" && !row.reason) ? ["missing-reason"] : []),
    ...(migrated.some(
      (row) => row.outcome !== (CARRIED.has(String(row.legacyOutcome)) ? row.legacyOutcome : "not-verified")
    )
      ? ["outcome-polarity"]
      : []),
    ...(migrated.some(
      (row) => !(typeof row.caseId === "string" && (registered.has(row.caseId) || UNREGISTERED_LABEL.test(row.caseId)))
    )
      ? ["unknown-case"]
      : []),
    ...[...new Set([...tallied, ...Object.keys(legacy)])]
      .filter((key) => legacy[key] !== tally(key))
      .map((key) => `tally-${key}`),
    ...(document.exitCode === 1 || document.exitCode === 2 ? [] : ["complete-verdict"]),
  ];
  return {
    actor: "conformance-report-publisher",
    reportSha256: createHash("sha256").update(bytes).digest("hex"),
    checks: [
      {
        clauseId: "migrated-legacy-assessment",
        status: invalid.length ? "fail" : "pass",
        scenariosChecked: migrated.length,
        invalid,
      },
    ],
  };
}

/** Inspect the public artifact. No assertion about the deployment is made here. */
export function inspectReportClassification(bytes: Uint8Array) {
  const document = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (document.kind === "migrated-legacy-assessment") {
    return inspectMigrated(document, bytes);
  }
  const { roles } = object(document.target);
  const suite = object(document.suite);
  if (
    document.disclosure !== "shareable" ||
    typeof suite.revision !== "string" ||
    suite.dirty !== false ||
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
