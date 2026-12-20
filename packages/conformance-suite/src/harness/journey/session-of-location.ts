// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The session a location names, read against the kit's review-entry address (already expanded to the run's
// bases, with {sessionId} where the product's session goes).

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * The session segment between the entry address's two halves. The page may fetch the review address with a
 * query (a cache or language parameter), a fragment, or a trailing slash; the session is still the segment
 * the kit's address names. Only that suffix is tolerated, nothing else moves.
 */
export function sessionFromParts(before: string, after: string, location: string, base?: string): string | undefined {
  const match = new RegExp(`^${escapeRegExp(before)}([^/?#&]+)${escapeRegExp(after)}/?(?:[?#].*)?$`, "u").exec(
    new URL(location, base).href
  );
  return match?.[1] === undefined ? undefined : decodeURIComponent(match[1]);
}
