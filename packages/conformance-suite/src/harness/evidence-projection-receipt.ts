// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { canonicalJson } from "./lifecycle-wire-trace.ts";

type Surface = "list" | "detail";
export interface EvidenceProjectionReceipt {
  readonly provenance: "independent-authorized-capture";
  readonly surface: Surface;
  /** Hash of the exact served record, including actual evidence items, from the independent profile capture. */
  readonly recordFingerprint: string;
  /** Independently captured authorized fields, not inferred from the row. */
  readonly effectiveProjection: readonly string[];
  readonly proofInputFields: readonly string[];
  readonly coveredValueFields: readonly string[];
  readonly complete: boolean;
  readonly disclosedOutsideProjection: boolean;
}

export const evidenceRecordFingerprint = (record: Readonly<Record<string, unknown>>): string =>
  createHash("sha256").update(canonicalJson(record)).digest("hex");

export function judgeEvidenceProjection(
  surface: Surface,
  record: Readonly<Record<string, unknown>>,
  data: Readonly<Record<string, unknown>>,
  receipts: readonly EvidenceProjectionReceipt[] | undefined
) {
  if (!receipts?.length) {
    return "not-run";
  }
  let fingerprint: string;
  try {
    fingerprint = evidenceRecordFingerprint(record);
  } catch {
    return "not-run";
  }
  const matches = receipts?.filter((receipt) =>
    receipt?.provenance === "independent-authorized-capture" &&
    receipt.surface === surface && receipt.recordFingerprint === fingerprint
  ) ?? [];
  const [receipt] = matches;
  if (matches.length !== 1 || !receipt || receipt.complete !== true ||
      typeof receipt.disclosedOutsideProjection !== "boolean" ||
      !Array.isArray(receipt.coveredValueFields) || !Array.isArray(receipt.proofInputFields)) {
    return "not-run";
  }
  const fields = [...receipt.coveredValueFields, ...receipt.proofInputFields];
  const projection = receipt.effectiveProjection;
  const isField = (field: unknown) => typeof field === "string" && field.length > 0;
  if (!Array.isArray(projection) || !projection.every(isField) ||
      new Set(projection).size !== projection.length || !fields.every(isField)) {
    return "not-run";
  }
  const effective = new Set(projection);
  if (receipt.disclosedOutsideProjection || fields.some((field) => !effective.has(field) || !Object.hasOwn(data, field))) {
    return "fail";
  }
  return Object.keys(data).every((field) => effective.has(field)) ? "pass" : "not-run";
}
