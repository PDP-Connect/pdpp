// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Return only a single authoritative grant for this completed approval.
 *
 * The approval answer names the app's callback with the code it minted; the page then sends the owner to that callback
 * with the parameters it adds when it completes the request (state, issuer, resource, handoff). The two addresses are the
 * same callback when they share origin and path: the added query parameters are not part of the callback's identity.
 */
export function completedApprovalGrant(answers: readonly unknown[], callback: string): string | undefined {
  const target = (value: unknown): string | undefined => {
    const url = typeof value === "string" ? URL.parse(value) : null;
    return url ? `${url.origin}${url.pathname}` : undefined;
  };
  const completed = target(callback);
  if (completed === undefined) return undefined;
  const matches = new Set<string>();
  for (const answer of answers) {
    if (answer === null || typeof answer !== "object") continue;
    const { redirect_uri, grant_id } = answer as Record<string, unknown>;
    if (target(redirect_uri) === completed && typeof grant_id === "string" && grant_id.trim().length > 0) {
      matches.add(grant_id);
    }
  }
  return matches.size === 1 ? matches.values().next().value : undefined;
}
