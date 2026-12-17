// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which source's owner token the product accepts for one grant.
//
// The product scopes an owner token to one source and answers a grant outside that scope 404 "grant not found"
// (packages/core/src/pdpp/lifecycle.ts:1626, packages/core/src/pdpp-http/pdpp-auth.ts:2799), the same as a grant it
// does not hold. A write that tries each source on a 404 could let a later acknowledgment hide the refusal under
// test, so the source is found with a read first (GET /pdpp/v1/owner/grants/affected, pdpp-auth.ts:2226) and the
// write is then sent once, with that source's token. The product's answer to the write is passed through unchanged.

type Fetch = typeof fetch;

/**
 * The first source (the deployment's own first) whose owner token the product serves the grant to, or undefined when
 * none does. Reads only; nothing is written and no answer here decides an outcome.
 */
export async function ownerSourceServing(
  baseUrl: string,
  http: Fetch,
  grantId: string,
  sources: readonly string[],
  ownerFor: (sourceId: string) => Promise<string>
): Promise<string | undefined> {
  for (const sourceId of sources) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: the next source is tried only when this one's token is not served
      const owner = await ownerFor(sourceId);
      const query = new URLSearchParams({ action: "revoke", grant_id: grantId });
      // biome-ignore lint/performance/noAwaitInLoops: same
      const response = await http(`${baseUrl}/pdpp/v1/owner/grants/affected?${query.toString()}`, {
        headers: { authorization: `Bearer ${owner}` },
      });
      if (response.ok) {
        return sourceId;
      }
    } catch {
      // A source whose token cannot be had is not the grant's; the write below reports the product's own answer.
    }
  }
  return undefined;
}
