// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import type { TargetAdapter } from "@pdpp/conformance-suite";

type F04Members = Required<Pick<TargetAdapter, "declaredStreams" | "declaredStreamFields">>;

type Json = Record<string, unknown>;

function objectOf(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

/**
 * The boot declaration's streams, read fresh from the file the launcher wrote. Null when the launch gave no
 * declaration file or it cannot be read.
 */
function declaredStreamRows(declarationPath: string | undefined): Json[] | null {
  if (!declarationPath) return null;
  try {
    const doc = objectOf(JSON.parse(readFileSync(declarationPath, "utf8")));
    if (!doc || !Array.isArray(doc.streams)) return null;
    return doc.streams.flatMap((stream: unknown) => {
      const row = objectOf(stream);
      return row ? [row] : [];
    });
  } catch {
    return null;
  }
}

/**
 * The permitted field set of one declared stream for an unnarrowed wildcard: every property its schema declares,
 * plus any schema-required name not listed as a property. Empty when the schema declares no fields.
 */
function permittedFields(stream: Json): string[] {
  const properties = Object.keys(objectOf(objectOf(stream.schema)?.properties) ?? {});
  const required = Array.isArray(objectOf(stream.schema)?.required)
    ? (objectOf(stream.schema)?.required as unknown[]).filter((name): name is string => typeof name === "string")
    : [];
  return [...new Set([...properties, ...required])];
}

/**
 * `declaredStreams` and `declaredStreamFields` (AS-4 wildcard stream names and field sets): the stream names and
 * permitted field sets in the boot declaration the launcher wrote for the source under test. The hooks are the
 * adapter's own record of what it declared; the product answers the question by expanding "*" in its owner review,
 * and the suite compares that expansion with these values.
 * Each returns null when the launch gave no declaration file or it cannot be read, so the case stays not run.
 * declaredStreamFields also returns null when any declared stream names no field, since the wildcard field set for
 * that stream is then not established by the declaration.
 */
export function vanaFanF04(declarationPath: string | undefined): F04Members {
  return {
    declaredStreams: async () => {
      const rows = declaredStreamRows(declarationPath);
      if (!rows) return null;
      const names = rows.flatMap((row) => (typeof row.name === "string" ? [row.name] : []));
      return names.length > 0 ? names : null;
    },
    declaredStreamFields: async () => {
      const rows = declaredStreamRows(declarationPath);
      if (!rows) return null;
      const streams = rows.flatMap((row) => (typeof row.name === "string" ? [{ name: row.name, row }] : []));
      if (streams.length === 0) return null;
      const snapshots = streams.map(({ name, row }) => ({ name, fields: permittedFields(row) }));
      return snapshots.some((snapshot) => snapshot.fields.length === 0) ? null : snapshots;
    },
  };
}
