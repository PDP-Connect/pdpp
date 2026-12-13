// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

type Operation = "owner-erasure" | "client-revocation";
type Stage = "currency-commit" | "acknowledgement" | "disposition-commit" | "revocation-commit";

export interface TerminalOrderAnchor {
  readonly build: string;
  readonly log: string;
  readonly grantDigest: string;
  readonly eventAlias: string;
  readonly requestAlias: string;
  readonly operation: Operation;
  readonly disposition?: "delete" | "retain";
}

interface Step extends TerminalOrderAnchor {
  readonly stage: Stage;
  /** Position within this capture's common log, not a per-stream offset or a wall-clock timestamp. */
  readonly sequence: number;
  readonly transaction: string;
  readonly immutable: true;
  /** Evidence that the mechanism's currency advanced, not just a terminal bit or ack timestamp. */
  readonly previousCurrency?: string;
  readonly retainedCurrency?: string;
  /** Independently observed ordinal for this mechanism, not a wall clock. */
  readonly previousRank?: number;
  readonly retainedRank?: number;
}

export interface TerminalOrderReceipt {
  readonly provenance: "independent-immutable-order-capture";
  readonly anchor: TerminalOrderAnchor;
  readonly steps: readonly Step[];
}

export const terminalGrantDigest = (syntheticGrantId: string) =>
  createHash("sha256").update(syntheticGrantId).digest("hex");
const fingerprint = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const identified = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function sameEvent(a: TerminalOrderAnchor, b: TerminalOrderAnchor): boolean {
  return a.build === b.build && a.log === b.log && a.grantDigest === b.grantDigest &&
    a.eventAlias === b.eventAlias && a.requestAlias === b.requestAlias && a.operation === b.operation;
}

export function judgeTerminalOrder(
  receipt: TerminalOrderReceipt | undefined,
  claim: { readonly operation: Operation; readonly grantDigest: string; readonly build: string; readonly eventAlias: string; readonly disposition?: "delete" | "retain" },
  selected: "currency-before-ack" | "disposition-before-revocation"
) {
  const a = receipt?.anchor;
  if (receipt?.provenance !== "independent-immutable-order-capture" || !a ||
      !identified(a.log) || !identified(a.eventAlias) || !identified(a.requestAlias) ||
      !identified(claim.build) || a.build !== claim.build || !fingerprint(a.grantDigest) ||
      a.grantDigest !== claim.grantDigest || a.operation !== claim.operation || a.eventAlias !== claim.eventAlias || !Array.isArray(receipt.steps)) {
    return "not-run";
  }
  function entry(stage: Stage) {
    const candidates = receipt?.steps.filter((step) => step?.stage === stage && sameEvent(step, a as TerminalOrderAnchor)) ?? [];
    const [step] = candidates;
    return candidates.length === 1 && step?.immutable === true && fingerprint(step.transaction) &&
      Number.isSafeInteger(step.sequence) && step.sequence >= 0 ? step : undefined;
  }
  if (selected === "currency-before-ack") {
    const write = entry("currency-commit");
    const ack = entry("acknowledgement");
    if (!write || !ack || !fingerprint(write.previousCurrency) || !fingerprint(write.retainedCurrency) ||
        typeof write.previousRank !== "number" || typeof write.retainedRank !== "number" ||
        !Number.isSafeInteger(write.previousRank) || !Number.isSafeInteger(write.retainedRank) || write.previousRank < 0) {
      return "not-run";
    }
    return write.retainedCurrency !== write.previousCurrency && write.retainedRank > write.previousRank &&
      write.sequence < ack.sequence ? "pass" : "fail";
  }
  if (claim.operation !== "client-revocation" || !claim.disposition || a.disposition !== claim.disposition) {
    return "not-run";
  }
  const disposition = entry("disposition-commit");
  const revocation = entry("revocation-commit");
  if (!disposition || !revocation) {
    return "not-run";
  }
  // Both entries claim immutable commits in the same exact log. A mismatch is
  // ambiguous evidence, not an observed violation (or proof of atomicity).
  if ((disposition.transaction === revocation.transaction) !== (disposition.sequence === revocation.sequence)) {
    return "not-run";
  }
  const atomic = disposition.transaction === revocation.transaction && disposition.sequence === revocation.sequence;
  const prior = disposition.transaction !== revocation.transaction && disposition.sequence < revocation.sequence;
  return disposition.disposition === a.disposition && (atomic || prior) ? "pass" : "fail";
}
