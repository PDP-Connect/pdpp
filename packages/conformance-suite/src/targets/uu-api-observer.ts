// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Local facts from synthetic fixtures only. This module owns no connection or verdict.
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

type ObserverSql = (sql: string, bindings: Readonly<Record<string, string>>) => Promise<string>;

export interface UuSeededGrantScope {
  readonly rowId: string;
  readonly appId: string;
  readonly connectionId: string;
}

const GRANT_READ_SQL = `
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL statement_timeout = '3s';
SELECT COALESCE(json_agg(observed), '[]'::json)
FROM (
  SELECT status, disposition, erasure_deadline_at, erasure_receipt_sent_at,
    erasure_completed_at, last_lifecycle_checked_at, updated_at, source_kind,
    token_expires_at, (superseded_by IS NOT NULL) AS superseded
  FROM pdpp_grants
  WHERE id = :'row' AND connection_id = :'connection' AND app_id = :'app'
    AND mode = 'test'
) observed;
COMMIT;
`;

const AUDIT_READ_SQL = `
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL statement_timeout = '3s';
SELECT COALESCE(json_agg(observed), '[]'::json)
FROM (
  SELECT record_count, created_at
  FROM reads
  WHERE connection_id = :'connection' AND session_id = :'session' AND scope = :'scope'
    AND created_at >= :'boundary' AND created_at <= :'until'
  ORDER BY created_at, id
  LIMIT 101
) observed;
COMMIT;
`;

function observerTimestamp(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(value))
    return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

/** The caller supplies the existing sandbox query seam; raw process errors never escape into evidence. */
export function createUuLocalObserver(run: ObserverSql) {
  async function selected(
    sql: string,
    bindings: Readonly<Record<string, string>>,
  ): Promise<readonly unknown[] | undefined> {
    try {
      const value: unknown = JSON.parse(await run(sql, bindings));
      return Array.isArray(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }

  const seeded = (scope: UuSeededGrantScope) =>
    /^pg_[0-9a-f]{32}$/.test(scope.rowId) &&
    /^conn_[0-9a-f]{32}$/.test(scope.connectionId) &&
    /^app_[0-9a-f]{32}$/.test(scope.appId);
  return {
    async grant(scope: UuSeededGrantScope) {
      if (!seeded(scope)) return undefined;
      const rows = await selected(GRANT_READ_SQL, {
        row: scope.rowId,
        app: scope.appId,
        connection: scope.connectionId,
      });
      if (!rows || rows.length > 1) return undefined;
      if (rows.length === 0) return grant(null);
      const fields = row(rows[0]);
      if (!fields) return undefined;
      const times = Object.fromEntries(
        keys.map((key) => [key, fields[key] === null ? null : observerTimestamp(fields[key])]),
      );
      return grant({ ...fields, ...times });
    },
    async firstPageAudit(
      scope: UuSeededGrantScope,
      sessionId: string,
      readScope: string,
      boundary: string,
      until: string,
    ) {
      const start = instant(boundary);
      const end = instant(until);
      if (
        !seeded(scope) ||
        start === undefined ||
        end === undefined ||
        end < start ||
        !/^[a-z0-9_-]{1,96}$/i.test(sessionId) ||
        !/^pdpp\.fixture\.[a-z0-9_-]+$/i.test(readScope)
      )
        return undefined;
      const rows = await selected(AUDIT_READ_SQL, {
        connection: scope.connectionId,
        session: sessionId,
        scope: readScope,
        boundary,
        until,
      });
      if (!rows || rows.length > 100) return undefined;
      const result: { record_count: number; created_at: string }[] = [];
      for (const value of rows) {
        const fact = row(value);
        const created = observerTimestamp(fact?.created_at);
        const at = instant(created);
        const count = fact?.record_count;
        if (
          created === undefined ||
          at === undefined ||
          at < start ||
          at > end ||
          typeof count !== "number" ||
          !Number.isSafeInteger(count) ||
          count < 0
        )
          return undefined;
        result.push({ record_count: count, created_at: created });
      }
      return result;
    },
  };
}
