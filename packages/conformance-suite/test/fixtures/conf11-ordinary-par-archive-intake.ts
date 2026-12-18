// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import {
  joinOrdinaryPushedConsent,
  type OrdinaryPushedConsentJoinSubject,
  type OrdinaryPushedConsentObservation,
} from "../../src/harness/ordinary-pushed-consent-receipt.ts";

type MissingReason = "stage-count" | "malformed-record" | "unbound-or-unordered-stages";
interface SyntheticSourceFile {
  readonly kind: OrdinaryPushedConsentObservation["kind"];
  readonly order: number;
  readonly byteLength: number;
  readonly sha256: string;
}

type Intake = { readonly status: "missing"; readonly reason: MissingReason } |
  { readonly status: "synthetic-fixture";
    readonly fixture: NonNullable<ReturnType<typeof joinOrdinaryPushedConsent>>;
    /** Exact UTF-8 of the supplied test strings, not a source identity or a verdict. */
    readonly sourceFiles: readonly SyntheticSourceFile[] };


const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function decode(text: string): OrdinaryPushedConsentObservation | null {
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > 8192) return null;
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return null;
  }
  if (!record(input) || Object.keys(input).sort().join(",") !==
    "captureAlias,kind,logicalScopeDigest,order,origin,releaseDigest,transactionAlias") return null;

  const { releaseDigest, transactionAlias, logicalScopeDigest, captureAlias, kind, origin, order } = input;
  if (typeof releaseDigest !== "string" || typeof transactionAlias !== "string" ||
    typeof logicalScopeDigest !== "string" || typeof captureAlias !== "string" ||
    typeof order !== "number" || !record(origin) ||
    Object.keys(origin).sort().join(",") !== "alias,role" || typeof origin.alias !== "string") return null;
  if (kind !== "pushed-request-accepted" && kind !== "owner-authentication-confirmed" && kind !== "owner-decision")
    return null;
  const { alias, role } = origin;
  if (role !== "par-acceptance" && role !== "owner-authentication" && role !== "owner-resolution") return null;
  return { releaseDigest, transactionAlias, logicalScopeDigest, captureAlias, kind, order, origin: { alias, role } };
}

/**
 * File-only test adapter for separately supplied redacted bytes. It never opens files or obtains evidence itself.
 * The stage join remains the sole scope, order and attribution matcher. A fixture is not a product verdict.
 */
export function intakeOrdinaryConsentArchive(
  subject: OrdinaryPushedConsentJoinSubject,
  redactedStageFiles: readonly string[],
): Intake {
  if (redactedStageFiles.length !== 3) return { status: "missing", reason: "stage-count" };
  const stages: OrdinaryPushedConsentObservation[] = [];
  const sourceByKind = new Map<OrdinaryPushedConsentObservation["kind"], string>();
  for (const input of redactedStageFiles) {
    const stage = decode(input);
    if (!stage) return { status: "missing", reason: "malformed-record" };
    stages.push(stage);
    sourceByKind.set(stage.kind, input);
  }
  const fixture = joinOrdinaryPushedConsent(subject, stages);
  if (!fixture) return { status: "missing", reason: "unbound-or-unordered-stages" };

  // Only the canonical join determines order and confirms that each kind has
  // one input. Keep these fingerprints beside, not inside, its receipt.
  const sourceFiles: SyntheticSourceFile[] = [];
  for (const { kind, order } of fixture.receipt.events) {
    const input = sourceByKind.get(kind);
    if (input === undefined) return { status: "missing", reason: "unbound-or-unordered-stages" };
    sourceFiles.push({ kind, order, byteLength: Buffer.byteLength(input, "utf8"),
      sha256: createHash("sha256").update(input, "utf8").digest("hex") });
  }
  return { status: "synthetic-fixture", fixture, sourceFiles };
}
