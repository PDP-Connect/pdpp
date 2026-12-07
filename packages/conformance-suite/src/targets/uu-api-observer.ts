// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Passive projection only: these are already captured synthetic fixture facts.
// This module never loads a database, opens a client, or supplies a verdict.
export interface UuFixtureEvidenceBoundary {
  readonly grantId: string;
  readonly appId: string;
  readonly connectionId: string;
  readonly sessionId: string;
  readonly readScope: string;
  readonly actionAt: string;
}

type Row = Readonly<Record<string, unknown>>;
const keys = [
  "erasure_deadline_at",
  "erasure_receipt_sent_at",
  "erasure_completed_at",
  "last_lifecycle_checked_at",
  "updated_at",
  "token_expires_at",
] as const;

function row(value: unknown): Row | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Row) : undefined;
}

function instant(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return undefined;
  const millis = Date.parse(value);
  const expected = value.includes(".") ? value : value.replace(/Z$/, ".000Z");
  return Number.isFinite(millis) && new Date(millis).toISOString() === expected ? millis : undefined;
}

function code(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(value);
}

function grant(value: unknown) {
  if (value === null) return { kind: "absent" } as const;
  const fields = row(value);
  if (
    !fields ||
    !code(fields.status) ||
    !code(fields.source_kind) ||
    (fields.disposition !== null && !code(fields.disposition)) ||
    typeof fields.superseded !== "boolean"
  )
    return undefined;
  const times: Partial<Record<(typeof keys)[number], string | null>> = {};
  for (const key of keys) {
    const stamp = fields[key];
    if (stamp !== null && !(typeof stamp === "string" && instant(stamp) !== undefined)) return undefined;
    times[key] = stamp;
  }
  return {
    kind: "present",
    status: fields.status,
    disposition: fields.disposition,
    source_kind: fields.source_kind,
    superseded: fields.superseded,
    times,
  } as const;
}

function snapshot(value: unknown, expected: UuFixtureEvidenceBoundary) {
  const capture = row(value);
  if (
    !capture ||
    capture.grant_id !== expected.grantId ||
    capture.app_id !== expected.appId ||
    capture.connection_id !== expected.connectionId
  )
    return undefined;
  const at = instant(capture.captured_at);
  const observation = grant(capture.grant);
  return at === undefined || !observation ? undefined : { at, observation };
}

/**
 * Only local grant metadata and first-page audit facts are returned. Absence
 * is a statement about the scoped lookup, not physical copy deletion, peer
 * revocation, completion of ingestion, or nonuse of a credential.
 */
export function projectUuFixtureEvidence(
  expected: UuFixtureEvidenceBoundary,
  beforeCapture: unknown,
  afterCapture: unknown,
  readAuditCapture: unknown,
) {
  const unverified = { kind: "not-verified" } as const;
  const action = instant(expected.actionAt);
  const before = snapshot(beforeCapture, expected);
  const after = snapshot(afterCapture, expected);
  if (action === undefined || !before || !after || before.at >= action || action > after.at) return unverified;
  const audit = row(readAuditCapture);
  if (
    !audit ||
    audit.connection_id !== expected.connectionId ||
    audit.session_id !== expected.sessionId ||
    audit.scope !== expected.readScope ||
    audit.boundary !== expected.actionAt ||
    !Array.isArray(audit.rows)
  )
    return unverified;
  const reads: { readonly record_count: number; readonly created_at: string }[] = [];
  for (const value of audit.rows) {
    const fact = row(value);
    const count = fact?.record_count;
    const timestamp = fact?.created_at;
    const at = instant(timestamp);
    if (
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      typeof timestamp !== "string" ||
      at === undefined ||
      at < action ||
      at > after.at
    ) {
      return unverified;
    }
    reads.push({ record_count: count, created_at: timestamp });
  }
  return {
    kind: "observed-local-facts",
    before: before.observation,
    after: after.observation,
    firstPageAudit: reads,
  } as const;
}
