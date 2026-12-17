// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How a throwaway Personal Server keeps the credentials it issued, read from outside the process (Core 1718: the AS keeps
// digests of tokens, not the tokens themselves).
//
// The kit issues credentials through the server's ordinary routes, so it knows every issued value. The server is then
// stopped and the bytes of every file in its data directory (the database, its write-ahead log and anything else the
// server wrote) are searched for two things per credential: the value itself, and its SHA-256 digest in hex, which is
// how the product keys its token tables (packages/core/src/pdpp/auth-state.ts `hashToken`, `token_hash` columns). A raw
// value anywhere is "raw-token-retained". A representation of "digests-only" needs the opposite proof as well: the digest
// of each credential is found, so the search is shown to read the store and not an empty or unrelated file. If a
// credential's digest is not found and its raw value is not found either, nothing is concluded.
//
// Nothing here edits the store or answers for the product. No credential is returned or logged: the result is counts and
// one word.

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface StoredCredentialInspection {
  readonly inspected: number;
  readonly representation: "digests-only" | "raw-token-retained";
}

async function filesUnder(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await filesUnder(path)));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

/** The product's digest of a token: SHA-256, lowercase hex (auth-state.ts `hashToken`). */
export const digestOf = (token: string): string => createHash("sha256").update(token).digest("hex");

/**
 * Search the stopped server's whole data directory for each issued credential and for its digest. Returns undefined when
 * there is nothing to conclude from: no credentials, no files, or a credential found neither raw nor as a digest.
 */
export async function inspectStoredCredentials(
  stateDir: string,
  credentials: readonly string[]
): Promise<StoredCredentialInspection | undefined> {
  const distinct = [...new Set(credentials.filter((value) => value.length > 0))];
  if (distinct.length === 0) return undefined;
  const files = await filesUnder(stateDir);
  if (files.length === 0) return undefined;
  const bytes = Buffer.concat(await Promise.all(files.map((file) => readFile(file))));
  if (distinct.some((value) => bytes.includes(value))) {
    return { inspected: distinct.length, representation: "raw-token-retained" };
  }
  if (distinct.every((value) => bytes.includes(digestOf(value)))) {
    return { inspected: distinct.length, representation: "digests-only" };
  }
  return undefined;
}
