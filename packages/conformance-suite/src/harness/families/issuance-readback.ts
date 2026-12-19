// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** Preserve separately observed grant listings; missing evidence is not an empty issuance history. */
export async function pairedIssuanceReads<T>(
  before: T | undefined | null,
  readAfter: () => Promise<T | undefined | null>
): Promise<{ readonly issuanceReads: { readonly before: T; readonly after: T } } | Record<string, never>> {
  if (before == null) return {};
  const after = await readAfter();
  return after == null ? {} : { issuanceReads: { before, after } };
}
