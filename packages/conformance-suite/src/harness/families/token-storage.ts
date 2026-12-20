// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How the suite reads, from outside the product, whether issued credentials are kept as digests (Core 1718). The suite
// issues credentials through the product's ordinary routes, so it knows each value. The run searches the product's state
// folder, read only, for the value itself and for its SHA-256 digest (lowercase hex and base64url, the two forms a store
// keys a token by). A raw value anywhere is "raw-token-retained". "digests-only" needs the opposite proof as well: the
// digest of every credential is found, so the search is shown to read the store and not an empty or unrelated folder.
// A credential found in neither form concludes nothing. No credential is returned or logged: the result is a count and
// one word.

import { createHash } from "node:crypto";

export interface StoredCredentialInspection {
  readonly inspected: number;
  readonly representation: "digests-only" | "raw-token-retained";
}

export const digestForms = (token: string): readonly string[] => {
  const digest = createHash("sha256").update(token).digest();
  return [digest.toString("hex"), digest.toString("base64url")];
};

/** Search `credentials` in the state folder through `search` (the case channel's `searchState`). */
export async function inspectStoredCredentials(
  credentials: readonly string[],
  search: (values: readonly string[]) => Promise<{ readonly files: number; readonly found: readonly boolean[] }>
): Promise<StoredCredentialInspection | undefined> {
  const distinct = [...new Set(credentials.filter((value) => value.length > 0))];
  if (distinct.length === 0) return undefined;
  const probes = distinct.flatMap((token) => [token, ...digestForms(token)]);
  const { files, found } = await search(probes);
  if (files === 0 || found.length !== probes.length) return undefined;
  const at = (token: string) => distinct.indexOf(token) * 3;
  if (distinct.some((token) => found[at(token)])) return { inspected: distinct.length, representation: "raw-token-retained" };
  if (distinct.every((token) => found[at(token) + 1] || found[at(token) + 2])) return { inspected: distinct.length, representation: "digests-only" };
  return undefined;
}
