// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import {
  joinOrdinaryPushedConsent,
  type OrdinaryPushedConsentJoinSubject,
  type OrdinaryPushedConsentObservation,
} from "../../src/harness/ordinary-pushed-consent-receipt.ts";

type MissingReason = "stage-count" | "malformed-record" | "unbound-or-unordered-stages";
type Intake = { readonly status: "missing"; readonly reason: MissingReason } |
  { readonly status: "synthetic-fixture"; readonly fixture: NonNullable<ReturnType<typeof joinOrdinaryPushedConsent>> };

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
  const decoded = redactedStageFiles.map(decode);
  if (decoded.some(stage => stage === null)) return { status: "missing", reason: "malformed-record" };
  const stages = decoded.filter((stage): stage is OrdinaryPushedConsentObservation => stage !== null);
  const fixture = joinOrdinaryPushedConsent(subject, stages);
  return fixture
    ? { status: "synthetic-fixture", fixture }
    : { status: "missing", reason: "unbound-or-unordered-stages" };
}
