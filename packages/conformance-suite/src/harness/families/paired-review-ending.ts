// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How a paired authorization-privacy flow ends (AS-52). The owner's page ends it first: the page's decline on an
// open review, or the page's own return control on a review the product refused. Only the page's ending carries
// the client's state (and iss) back to the callback; a denial sent straight to the authorization server's own
// route answers a redirect with the error alone, which the recorded-callback check cannot match to the request.
// That server route is the fallback for a page that offers no decision or return control, and for nothing else.

/** What ending the flow on the owner's page produced. */
export interface PageEnding {
  /** The callback parameters the page sent the owner back to the client with, when it sent them. */
  readonly arrival?: URLSearchParams;
  /** True when the page offered no decision or return control the owner could use to end the flow. */
  readonly pageHasNoControl?: boolean;
}

/** The callback a paired flow ended with, and which ending produced it. */
export interface PairedEnding {
  readonly arrival: URLSearchParams;
  readonly via: "page" | "server";
}

/**
 * End one paired flow on the owner's page first, falling back to the server's deny route only when the page
 * offered no control. A page that had a control but produced no arrival does not fall back: ending the same
 * session on the server then would answer a callback without the client's state and mask the page's failure.
 */
export async function endPairedReview(
  pageEnd: () => Promise<PageEnding>,
  serverDeny: () => Promise<{ readonly arrival?: URLSearchParams } | undefined>
): Promise<PairedEnding | undefined> {
  const page = await pageEnd();
  if (page.arrival !== undefined) return { arrival: page.arrival, via: "page" };
  if (page.pageHasNoControl !== true) return undefined;
  const denied = await serverDeny().catch(() => undefined);
  return denied?.arrival === undefined ? undefined : { arrival: denied.arrival, via: "server" };
}
