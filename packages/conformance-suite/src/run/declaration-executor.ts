// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runFamilyAssertions } from "../harness/runner.ts";
import { foldFailForLevel } from "../report/verdict.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import { SOURCE_ARTIFACT_ORACLES, isObject } from "../source/family-oracles.ts";
import { SOURCE_ARTIFACT_CASES } from "../source/family.ts";
import { OBSERVED_SOURCE_SNAPSHOT_CASES } from "../tests/source-observed-snapshots.ts";
import { PROVIDER_NATIVE_SOURCE_CASES } from "../tests/source-provider-native.ts";
import { RESERVED_SOURCE_NAME_CASES } from "../tests/source-reserved-names.ts";
import { V1_10_SOURCE_ARTIFACT_CASES } from "../tests/v1-10-migrate-sourceartifacts.ts";
import { declarationStatementCandidates, markDeclarationAttestations, screenDeclarationStatements } from "./declaration-statements.ts";
import { declarationFrom } from "./flip-collect-declaration.ts";
import type { ExecContext, Executor } from "./executor.ts";
import type { RecordRow } from "./result-folder.ts";
import type { FetchedSubject } from "./subject-fetch.ts";

const DECLARATION_ROLES = new Set(["source-declaration", "declaration-publisher"]);
// These single-record cases already run in the general family registry. A
// declaration executor has just the published artifact, not the separate
// platform, AS, owner-read or request-context captures some cases require.
const declarationCases = [
  ...SOURCE_ARTIFACT_CASES,
  ...RESERVED_SOURCE_NAME_CASES,
  ...PROVIDER_NATIVE_SOURCE_CASES,
  ...OBSERVED_SOURCE_SNAPSHOT_CASES,
  ...V1_10_SOURCE_ARTIFACT_CASES,
];
const cases = new Map(declarationCases.flatMap((check) => check.requirements.map(({ id }) => [id, check] as const)));
const severity: Readonly<Record<string, number>> = { "not-applicable": 0, pass: 1, warning: 2, "not-run": 3, error: 4, fail: 5 };

export function isDeclarationOnlyKit(declaration: unknown): boolean {
  const roles = isObject(declaration) ? declaration.roles : undefined;
  return Array.isArray(roles) && roles.length > 0 &&
    roles.every((role: unknown) => typeof role === "string" && DECLARATION_ROLES.has(role));
}

export function declarationOnlyKitFile(file: string): boolean {
  try {
    return isDeclarationOnlyKit(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return false;
  }
}

/** Decode exactly the digest-checked text. Do not reserialize it: repeated language keys would disappear. */
function publishedArtifact(subject: FetchedSubject | undefined) {
  const read = declarationFrom(subject);
  if ("problem" in read) return undefined;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(read.bytes);
    const declaration: unknown = JSON.parse(text);
    return isObject(declaration) ? {
      declaration, text, digest: `sha256:${createHash("sha256").update(read.bytes).digest("hex")}`,
    } : undefined;
  } catch {
    return undefined;
  }
}

function selected(context: ExecContext, id: string, caseId?: string): boolean {
  const matches = (value: string) => {
    const name = value.replace(/^(legacy|family):/u, "");
    return name === id || name === caseId;
  };
  return (context.select.length === 0 || context.select.some(matches)) && !context.skip.some(matches);
}

const separateObservation: Readonly<Record<string, string>> = {
  "S12-predicate-based-grant-scoping-2": "input:deployed-consent-ui",
};

export function declarationExecutor(options: { readonly statementsDir?: string } = {}): Executor {
  return {
    name: "declaration",
    needsProduct: false,
    async run(context) {
      const claimed = new Set(Array.isArray(context.declaration?.roles) ? context.declaration.roles : []);
      const subjects = (Array.isArray(context.parameters.subjects) ? context.parameters.subjects : [])
        .filter((subject) => isObject(subject) && subject.kind === "source-declaration");
      const artifacts = subjects.map((subject) => ({
        subject,
        artifact: subject.origin === "published" && typeof subject.name === "string"
          ? publishedArtifact(context.subjects?.get(subject.name))
          : undefined,
      }));
      const rows: RecordRow[] = [];
      const observations: { subject: string; role: string; id: string; verdict: string; reasons: readonly string[] }[] = [];
      for (const record of CORE_RECORDS) {
        context.signal.throwIfAborted();
        const { id, role } = record;
        const check = role === "source-declaration" ? cases.get(id) : undefined;
        if (!selected(context, id, check?.caseId)) continue;
        if (!claimed.has(role)) {
          rows.push({ id, role, verdict: "not-applicable", reasons: [] });
          continue;
        }
        const base = { id, role, ...(check && { cases: [check.caseId] }) };
        const results: RecordRow[] = [];
        for (const { subject, artifact } of artifacts) {
          let result: RecordRow;
          if (!artifact) {
            result = { ...base, verdict: "not-run", reasons: ["input:published-source-declaration"] };
          } else if (check) {
            const [observed] = await runFamilyAssertions(check, {
              families: { sourceArtifacts: { kind: "sourceArtifacts", limits: [], declaration: artifact.declaration, declarationText: artifact.text } },
            });
            if (!observed) {
              result = { ...base, verdict: "not-run", reasons: ["input:source-declaration-observation"] };
            } else if (observed.outcome === "fail") {
              const { verdict, reason } = foldFailForLevel(record.level, observed.detail);
              result = { ...base, verdict, reasons: [reason.code] };
            } else {
              result = { ...base, verdict: observed.outcome, reasons: "reason" in observed && observed.reason ? [observed.reason.code] : [] };
            }
          } else if (role === "declaration-publisher" && id === "5.5-4" &&
                     SOURCE_ARTIFACT_ORACLES["5.5-1"](artifact.declaration) === "inapplicable") {
            // Same language-map trigger as the syntax check, but syntax never proves equivalent meaning.
            result = { ...base, verdict: "not-applicable", reasons: [] };
          } else {
            result = { ...base, verdict: "not-run",
              reasons: [record.evidenceMethod === "signed-statement" ? "input:signed-statement" :
                (separateObservation[id] ?? "input:separate-record-observation")] };
          }
          results.push(result);
          if (typeof subject.name === "string") {
            observations.push({ subject: subject.name, role, id, verdict: result.verdict, reasons: result.reasons });
          }
        }
        const worst = results.reduce<RecordRow | undefined>((current, next) =>
          !current || (severity[next.verdict] ?? 3) > (severity[current.verdict] ?? 3) ? next : current, undefined);
        rows.push(worst ?? { ...base, verdict: "not-run", reasons: ["input:published-source-declaration"] });
      }
      const product = context.declaration?.product;
      const sole = artifacts.length === 1 ? artifacts[0] : undefined;
      const exactSubject = sole?.artifact && isObject(product) && sole.subject.name === product.name &&
        sole.subject.version === product.version && sole.subject.name === context.parameters.subject.id;
      if (context.preparedBuildVerified && exactSubject && sole?.artifact && sole.subject.digest === sole.artifact.digest) {
        context.put("declaration-subject.json", JSON.stringify({
          connectorKey: sole.subject.name, version: sole.subject.version, declarationDigest: sole.subject.digest,
        }) + "\n");
      }
      const screening = !options.statementsDir ? { slots: [], refused: [], notes: [] } : exactSubject ?
        screenDeclarationStatements(options.statementsDir, context, declarationStatementCandidates(rows, CORE_RECORDS)) :
        { slots: [], refused: [], notes: ["Declaration statements need one verified published declaration matching the named subject and version."] };
      const marked = markDeclarationAttestations(rows, screening.slots);
      if (options.statementsDir) {
        context.put("declaration-attestations.json", JSON.stringify({ slots: screening.slots, refused: screening.refused, notes: screening.notes }, null, 2) + "\n");
      }
      context.put("declaration-observations.json", JSON.stringify(observations, null, 2) + "\n");
      if (context.collectionRecordCounts) {
        context.put("declaration-collection-coverage.json", JSON.stringify({
          cleanCollectionRecords: context.collectionRecordCounts,
        }, null, 2) + "\n");
      }
      const exit = rows.some(({ verdict }) => verdict === "fail") ? 1 :
        rows.length === 0 || rows.some(({ verdict }) => ["not-run", "error", "inconclusive"].includes(verdict)) ? 2 : 0;
      return { exit, rows: marked, notes: [
        "Declaration observations use only exact, digest-checked published subject bytes.",
        "Clean collection counts show which fixture runs emitted records; they do not prove upstream facts or request-variant behavior.",
        "A language map's equivalence of meaning requires signed evidence; syntax does not establish it.",
        ...screening.notes,
      ] };
    },
  };
}
