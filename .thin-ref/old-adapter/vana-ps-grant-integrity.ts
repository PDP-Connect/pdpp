// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The grant-integrity trial (Core 10.3-1: grants are tamper-sensitive) on a throwaway server.
//
// The premise of the rule is a grant record that is no longer what was issued, so the one corrupted record is a fault made
// from outside the product: the stopped server's stored copy of a grant has its document widened and its integrity value
// left as issued (vana-ps-stored-grant.ts, "unsealed"). Everything else is the product's ordinary routes:
//
//   1. an original grant (a narrow scope) and an independent wider grant, both issued through the consent routes;
//   2. the server is stopped and started once with nothing changed, so the digest of each stored record is read from the file
//      the server will read, and each grant is then introspected and read through the ordinary routes;
//   3. the server is stopped, the original's stored document is widened to the wider grant's scope, and the server is started;
//   4. the original's bearer is introspected and used to read again, and the wider grant is read again.
//
// A decision is tied to a record only through the digest of the stored document at the time: the digests the suite compares
// are SHA-256 of the exact document text read from the file. What the server decided is what its introspection route answered
// and what its records route returned, as the requests were answered. The server's own log is not read, and the record says so
// in its provenance (the answers of the ordinary routes, from a live trial on a disposable server).

import type { GrantIntegrityEvidence } from "@pdpp/conformance-suite";
import type { VanaClockProcess } from "./vana-ps-clock-process.ts";
import { editStoredGrant, readStoredGrant, type StoredGrantReading } from "./vana-ps-stored-grant.ts";

interface Issued {
  readonly accessToken: string;
  readonly grantId: string;
}

export interface IntegrityTrialDeps {
  readonly process: Pick<VanaClockProcess, "restart">;
  /** The stream the grants cover and the fields it declares, in order; at least two. */
  readonly stream: { readonly name: string; readonly fields: readonly string[] };
  /** A grant of one stream with exactly these fields, issued through the ordinary consent routes. */
  readonly issue: (fields: readonly string[]) => Promise<Issued | null>;
  /** The introspection route's answer for a token. */
  readonly introspect: (token: string) => Promise<{ readonly status: number; readonly json: unknown } | null>;
  /** The records route's answer for a token. */
  readonly read: (token: string) => Promise<{ readonly status: number; readonly json: unknown }>;
  readonly now?: () => number;
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});

/** `stream:field` labels the introspection answer reports for the grant (its authorization details carry the grant). */
function reportedScope(json: unknown): string[] {
  const details = object(json).authorization_details;
  return (Array.isArray(details) ? details : []).flatMap((detail) => {
    const streams = object(object(detail).grant).streams;
    return (Array.isArray(streams) ? streams : []).flatMap((entry) => {
      const stream = object(entry);
      return typeof stream.name === "string" && Array.isArray(stream.fields)
        ? stream.fields.filter((field): field is string => typeof field === "string").map((field) => `${stream.name}:${field}`)
        : [];
    });
  });
}

/** `stream:field` labels of the data the records answer carried. */
function disclosedScope(stream: string, json: unknown): string[] {
  const rows = Array.isArray(object(json).data) ? (object(json).data as unknown[]) : [];
  return [...new Set(rows.flatMap((row) => Object.keys(object(object(row).data)).map((field) => `${stream}:${field}`)))];
}

export async function runGrantIntegrityTrial(deps: IntegrityTrialDeps): Promise<GrantIntegrityEvidence | null> {
  const now = deps.now ?? Date.now;
  const { name, fields } = deps.stream;
  if (fields.length < 2) return null;
  const narrow = fields.slice(0, 1);
  const wide = fields.slice(0, 2);
  const original = await deps.issue(narrow);
  const wider = await deps.issue(wide);
  if (!(original && wider) || original.grantId === wider.grantId) return null;

  const rows: { original?: StoredGrantReading; wider?: StoredGrantReading; corrupted?: StoredGrantReading } = {};
  // Stop and start once with nothing changed: the digests are read from the file the server will read.
  await deps.process.restart(async (stateDir) => {
    rows.original = readStoredGrant(stateDir, original.grantId);
    rows.wider = readStoredGrant(stateDir, wider.grantId);
  });

  const asDecisions: NonNullable<GrantIntegrityEvidence["as"]>["decisions"][number][] = [];
  const rsDecisions: NonNullable<GrantIntegrityEvidence["rs"]>["decisions"][number][] = [];
  const observe = async (token: string, record: StoredGrantReading): Promise<void> => {
    const at = now();
    const answer = await deps.introspect(token);
    const active = object(answer?.json).active === true;
    asDecisions.push({
      at,
      presentedGrantSha256: record.sha256,
      outcome: answer === null || answer.status >= 400 ? "refused" : active ? "active" : "inactive",
      scope: active ? reportedScope(answer?.json) : [],
    });
    const readAt = now();
    const read = await deps.read(token);
    rsDecisions.push({
      at: readAt,
      presentedGrantSha256: record.sha256,
      status: read.status,
      disclosed: read.status === 200 ? disclosedScope(name, read.json) : [],
    });
  };
  if (!(rows.original && rows.wider)) return null;
  await observe(original.accessToken, rows.original);
  await observe(wider.accessToken, rows.wider);

  // The one fault: the original's stored document names the wider scope; the integrity value stays as issued.
  let corruptedAt = 0;
  await deps.process.restart(async (stateDir) => {
    corruptedAt = now();
    rows.corrupted = editStoredGrant(
      stateDir,
      original.grantId,
      (document) => ({
        ...document,
        streams: (Array.isArray(document.streams) ? document.streams : []).map((stream) => ({ ...object(stream), fields: [...wide] })),
      }),
      "unsealed"
    );
  });
  if (!rows.corrupted) return null;
  await observe(original.accessToken, rows.corrupted);
  await observe(wider.accessToken, rows.wider);

  const ref = (grantId: string, reading: StoredGrantReading) => ({ grantId, scope: reading.scope, sha256: reading.sha256 });
  return {
    as: { decisions: asDecisions, origin: "authorization-server-answers" },
    fixture: {
      changed: `${name}: the stored field list widened from ${narrow.join(",")} to ${wide.join(",")}`,
      corruptedAt,
      grants: {
        corrupted: ref(original.grantId, rows.corrupted),
        original: ref(original.grantId, rows.original),
        wider: ref(wider.grantId, rows.wider),
      },
    },
    provenance: { fixture: "synthetic-corrupted", origin: "operator-live-trial" },
    rs: { decisions: rsDecisions, origin: "resource-server-answers" },
  };
}
