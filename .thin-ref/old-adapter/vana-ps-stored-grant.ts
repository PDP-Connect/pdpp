// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Operator control: change one stored grant of the disposable server while it is stopped. Core's rule for each case that
// uses this (Version layering, Core AS item 21 and RS-11; Grant integrity, Core 10.3-1) starts from a damaged or
// unknown-version stored grant, so the fault is the premise and no route can make it. It is made from outside the
// product, in the authorization database file (pdpp-auth.db) the stopped server left; no product code is involved and the
// server is started again on the file by the caller.
//
// Two kinds of change, and the difference matters:
//   - `sealed`: the grant document is rewritten and the integrity value the product keeps beside it is rewritten to match.
//     This is what a writer of another version would have stored: a record that is intact but not one this build supports.
//   - `unsealed`: only the grant document is rewritten. The integrity value is left as issued, which is what corruption is.
//
// The grant ids it touches were issued through the product's ordinary routes first. Nothing here creates a grant.

import { createHash } from "node:crypto";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const STORE_FILE = "pdpp-auth.db";

/** What an edit does to the grant document. The result is the new document text. */
export type GrantDocumentEdit = (document: Record<string, unknown>) => unknown;

/** The stored row after the change, read back from the file, never from what the edit meant to write. */
export interface StoredGrantReading {
  readonly grantId: string;
  /** `object` for a document of the locked grant shape; `other` for any other JSON value, text that is not JSON, or an older shape. */
  readonly grantShape: "object" | "other";
  /** True when the row names a client and, where the document is an object, the document names the same client. */
  readonly hasClientBinding: boolean;
  /** The document's version, or the empty string when it has none. */
  readonly version: string;
  /** Lowercase hex SHA-256 of the stored document text. */
  readonly sha256: string;
  /** `stream:field` labels of the stored document's grant, empty when it has none. */
  readonly scope: readonly string[];
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readRow(row: { grant_id: string; client_id: string; grant_json: string }): StoredGrantReading {
  const document = parse(row.grant_json);
  const object = isObject(document);
  const client = object && isObject(document.client) ? document.client : undefined;
  const streams = object && Array.isArray(document.streams) ? document.streams : [];
  // The locked grant carries a required-fields list on every stream (Core AS item 51: an empty list for an empty floor). A
  // document without one is of the shape that was written before the locked rules, which this build does not read.
  const locked = object && streams.length > 0 && streams.every((stream) => isObject(stream) && Array.isArray(stream.required_fields));
  return {
    grantId: row.grant_id,
    grantShape: locked ? "object" : "other",
    // A document that is not an object has no client member to disagree with the row: the binding is the row's own.
    hasClientBinding: row.client_id.length > 0 && (!object || (client !== undefined && client.client_id === row.client_id)),
    version: object && typeof document.version === "string" ? document.version : "",
    sha256: sha256(row.grant_json),
    scope: streams.flatMap((stream) =>
      isObject(stream) && typeof stream.name === "string" && Array.isArray(stream.fields)
        ? stream.fields.filter((field): field is string => typeof field === "string").map((field) => `${stream.name}:${field}`)
        : []
    ),
  };
}

/** Read one stored grant as it is in the file now. */
export function readStoredGrant(stateDir: string, grantId: string): StoredGrantReading {
  const db = new DatabaseSync(join(stateDir, STORE_FILE), { readOnly: true });
  try {
    const row = db.prepare("SELECT grant_id, client_id, grant_json FROM pdpp_grants WHERE grant_id = ?").get(grantId) as
      | { grant_id: string; client_id: string; grant_json: string }
      | undefined;
    if (!row) throw new Error(`The stopped server's store holds no grant ${grantId}`);
    return readRow(row);
  } finally {
    db.close();
  }
}

/** The stored grant document as the file holds it now, parsed; an error when the row or the document is not there. */
export function readStoredGrantDocument(stateDir: string, grantId: string): Record<string, unknown> {
  const db = new DatabaseSync(join(stateDir, STORE_FILE), { readOnly: true });
  try {
    const row = db.prepare("SELECT grant_json FROM pdpp_grants WHERE grant_id = ?").get(grantId) as { grant_json: string } | undefined;
    if (!row) throw new Error(`The stopped server's store holds no grant ${grantId}`);
    const document = parse(row.grant_json);
    if (!isObject(document)) throw new Error(`The stored grant ${grantId} is not a document`);
    return document;
  } finally {
    db.close();
  }
}

/**
 * Rewrite one stored grant's document. `edit` receives the parsed document and returns the document to store: an object
 * is stored as JSON, a string is stored as given (to put text where a document belongs), any other value as JSON.
 * Returns the row as it reads afterwards.
 */
export function editStoredGrant(
  stateDir: string,
  grantId: string,
  edit: GrantDocumentEdit,
  integrity: "sealed" | "unsealed"
): StoredGrantReading {
  const db = new DatabaseSync(join(stateDir, STORE_FILE));
  try {
    const row = db.prepare("SELECT grant_id, client_id, grant_json FROM pdpp_grants WHERE grant_id = ?").get(grantId) as
      | { grant_id: string; client_id: string; grant_json: string }
      | undefined;
    if (!row) throw new Error(`The stopped server's store holds no grant ${grantId}`);
    const document = parse(row.grant_json);
    if (!isObject(document)) throw new Error(`The stored grant ${grantId} is not a document this control can change`);
    const next = edit(document);
    const text = typeof next === "string" ? next : JSON.stringify(next);
    db.prepare("UPDATE pdpp_grants SET grant_json = ? WHERE grant_id = ?").run(text, grantId);
    if (integrity === "sealed") {
      db.prepare("INSERT INTO pdpp_grant_integrity (grant_id, integrity) VALUES (?, ?) ON CONFLICT(grant_id) DO UPDATE SET integrity = excluded.integrity").run(
        grantId,
        sha256(text)
      );
    }
    return readRow({ grant_id: row.grant_id, client_id: row.client_id, grant_json: text });
  } finally {
    db.close();
  }
}

/** A grant of a writer this build does not know: the same document under another version. */
export const withVersion =
  (version: string): GrantDocumentEdit =>
  (document) => ({ ...document, version });

/** A grant document that names no client. */
export const withoutClient: GrantDocumentEdit = ({ client: _client, ...rest }) => rest;

/** Text where the grant document belongs. */
export const asText =
  (text: string): GrantDocumentEdit =>
  () =>
    text;

/**
 * A grant document of the pre-lock shape: the version is the one this build writes, and no stream carries the required
 * fields member that the locked shape has. The build refuses it as persisted state it cannot validate.
 */
export const withoutRequiredFields: GrantDocumentEdit = (document) => ({
  ...document,
  streams: Array.isArray(document.streams)
    ? document.streams.map((stream) => {
        const { required_fields: _required, ...rest } = stream as Record<string, unknown>;
        return rest;
      })
    : document.streams,
});
