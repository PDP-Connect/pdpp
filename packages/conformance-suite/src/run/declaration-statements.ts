// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { type SlotAttestation, screenStatementSlots } from "../report/attestation.ts";
import { buildAttestationContext, readableStatement, readStatements } from "../report/publish.ts";
import type { SelectedRecord } from "../report/record-result.ts";
import { reason } from "../report/verdict.ts";
import type { ExecContext } from "./executor.ts";
import type { RecordRow } from "./result-folder.ts";
import { statementScreening } from "./subject-pins.ts";

const read = (directory: string, file: string): unknown => JSON.parse(readFileSync(join(directory, file), "utf8"));
type SlotContext = Pick<ExecContext, "subjectPins" | "preparedBuildVerified" | "parameters">;
export interface RefusedDeclarationStatement {
  readonly signer: string;
  readonly requirementIds: readonly string[];
  readonly refusals: readonly { readonly reason: string; readonly detail: string; readonly requirementId?: string }[];
}
type Screening = { readonly slots: readonly SlotAttestation[]; readonly refused: readonly RefusedDeclarationStatement[]; readonly notes: readonly string[] };

export function declarationStatementCandidates(
  rows: readonly RecordRow[], catalogue: readonly RequirementRecord[],
): SelectedRecord[] {
  const indexed = new Map(catalogue.map((record) => [record.role + "/" + record.id, record]));
  return rows.flatMap((row): SelectedRecord[] => {
    const record = indexed.get(row.role + "/" + row.id);
    if (record?.evidenceMethod !== "signed-statement" || row.verdict !== "not-run" ||
        !row.reasons.includes("input:signed-statement")) return [];
    return [{ record, state: "selected", verdict: "not-run", caseIds: [],
      evidenceMode: "attested", reasons: [reason.input("signed-statement", "This selected maker-statement slot is open.")] }];
  });
}

export function screenDeclarationStatements(
  directory: string,
  context: SlotContext,
  records: readonly SelectedRecord[],
): Screening {
  const held = (note: string, notes: readonly string[] = []): Screening => ({ slots: [], refused: [], notes: [note, ...notes] });
  if (!context.preparedBuildVerified || !context.subjectPins) {
    return held("Declaration statements were not screened: the launcher did not verify the exact pinned build.");
  }
  if (records.length === 0) return held("No selected declaration maker-statement slot is open.");
  try {
    // The same artifact/config identity check used by the suite executor. Use the returned subject, not a re-read.
    const screened = statementScreening(directory, context.subjectPins);
    if (!screened.subject) return held("Declaration statements were not screened: the signed subject or bundle is missing, invalid, or does not match the run pins.", screened.notes);
    if (screened.subject.party.id !== context.parameters.subject.id) {
      return held("Declaration statements were not screened: the party does not match the planned subject.");
    }
    const inputs = readStatements(read(directory, "statements.json"));
    const statements = inputs.flatMap((input) => {
      const statement = readableStatement(input);
      return statement ? [statement] : [];
    });
    const trust = buildAttestationContext({
      now: new Date(), subject: screened.subject, trustRoot: read(directory, "trust-root.json"),
      ...(existsSync(join(directory, "revocations.json")) && { revocations: read(directory, "revocations.json") }),
    });
    const screenedSlots = screenStatementSlots({ records, required: [], should: [], may: [] }, statements, trust);
    const { slots } = screenedSlots;
    const refused: RefusedDeclarationStatement[] = [
      ...screenedSlots.refused.map(({ statement, refusals }) => ({
        signer: statement.signer, requirementIds: statement.requirementIds, refusals,
      })),
      ...screenedSlots.accepted.filter(({ refusedSlots }) => refusedSlots.length > 0)
        .map(({ statement, refusedSlots }) => ({
          signer: statement.signer, requirementIds: statement.requirementIds, refusals: refusedSlots,
        })),
    ];
    return { slots, refused, notes: [
      "Declaration statement screening closed " + slots.length + " selected slot(s) as attested, not measured.",
      ...screened.notes,
      ...refused.flatMap(({ signer, requirementIds, refusals }) => refusals.map(({ reason, detail, requirementId }) =>
        "Declaration statement refused (" + signer + ", " + (requirementId ?? requirementIds.join(", ")) + "): " + reason + " \u2014 " + detail)),
      ...(inputs.length !== statements.length ? ["Unreadable signed statements were ignored."] : []),
    ] };
  } catch {
    return held("Declaration statements were not screened: the supplied statement or trust files are invalid.");
  }
}

export function markDeclarationAttestations(rows: readonly RecordRow[], slots: readonly SlotAttestation[]): RecordRow[] {
  const byId = new Map(slots.map(({ requirementId, label }) => [requirementId, label]));
  return rows.map((row) => {
    const attestation = byId.get(row.id);
    if (!attestation || row.verdict !== "not-run" ||
        (row.role !== "source-declaration" && row.role !== "declaration-publisher") ||
        !row.reasons.includes("input:signed-statement")) return row;
    // As in the full suite, a closed statement slot is not an observed verdict.
    return { ...row, evidenceMode: "attested", reasons: ["attested:maker"], attestation };
  });
}
