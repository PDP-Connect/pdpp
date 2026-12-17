// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner page's review: what the browser received for it, and what the case's exchange log and the review model keep of it.

import { bindExchangeRecorder } from "@pdpp/conformance-suite";
import type { KeptByRequest } from "./vana-ps-page-exchanges.ts";

/** The page's read of the review of its own session (Account's consent route and its recovery form). */
export const REVIEW_PATH = /^\/api\/pdpp-(?:consent|recovery)\/[^/]+\/review$/u;

/** The request as the browser sent it; the bytes read in the route handler are filed under it. */
export interface PageRequest {
  method(): string;
  headers(): Record<string, string>;
  postData?(): string | null;
}

export interface PageResponse {
  headers(): Record<string, string>;
  json(): Promise<unknown>;
  request(): PageRequest;
  status(): number;
  text(): Promise<string>;
  url(): string;
}

/** Response bodies read in the route handler, in full, before the browser had them. */
export type CapturedBodies = WeakMap<object, string>;

/** The exchange the log keeps of a product route's response: with the body read in the route handler, else the page's own read. */
export function keepProductExchange(
  response: PageResponse,
  bodies: CapturedBodies,
  keepExchange: ReturnType<typeof bindExchangeRecorder>,
  keptFor: KeptByRequest,
): Promise<void> {
  const sent = response.request();
  const exchange = {
    method: sent.method(),
    url: response.url(),
    requestHeaderNames: Object.keys(sent.headers()),
    requestHeaders: sent.headers(),
    ...(sent.postData?.() != null && { requestBody: sent.postData?.() as string }),
    status: response.status(),
    headers: response.headers(),
  };
  // A redirect has no body to read; the exchange is still kept.
  return (bodies.has(sent) ? Promise.resolve(bodies.get(sent) as string) : response.text()).then(
    (body) => keptFor.keep(sent, keepExchange({ ...exchange, body })),
    () => keptFor.keep(sent, keepExchange(exchange)),
  );
}

/**
 * The review the page fetched, for the model: the bytes read in the route handler, which are the ones the exchange log holds. A
 * review the handler did not read is the page's own read of the response; no second request is made for it, so the model never
 * uses a review the log does not hold.
 */
export function followReview(response: PageResponse, bodies: CapturedBodies, keepReview: (body: unknown) => void): Promise<void> {
  const sent = response.request();
  const captured = bodies.get(sent);
  if (captured !== undefined) {
    try {
      keepReview(JSON.parse(captured));
    } catch {
      // Not JSON: nothing for the model, and the log still holds what the browser received.
    }
    return Promise.resolve();
  }
  return response.json().then(keepReview, () => undefined);
}

/** The route the browser's request for the review goes through: what the handler may do with it. */
export interface PageRoute {
  continue(): Promise<void>;
  fetch(options?: { maxRedirects?: number }): Promise<{ text(): Promise<string> }>;
  fulfill(options: { body: string; response: unknown }): Promise<void>;
  request(): PageRequest;
}

/**
 * The owner page's request for its review is made here and its answer is read once, in full, before the browser has it. The same
 * bytes go to the page unchanged, to the exchange log and to the review model, so none of them depends on a second read of the
 * response. When the request cannot be made here, it passes on to the product unchanged.
 */
export async function handleReviewRoute(route: PageRoute, bodies: CapturedBodies): Promise<void> {
  let fetched: Awaited<ReturnType<PageRoute["fetch"]>>;
  let body: string;
  try {
    fetched = await route.fetch({ maxRedirects: 0 });
    body = await fetched.text();
  } catch {
    // A page that is closing has no one left to answer: a rejection here must not leave the handler.
    return route.continue().catch(() => undefined);
  }
  // Filed before the browser has the answer, because the page's response event can run before fulfill() resolves; taken back
  // if the browser was not given these bytes, so the log and the model never hold a review the page did not receive.
  const sent = route.request();
  bodies.set(sent, body);
  return route.fulfill({ body, response: fetched }).catch(() => {
    bodies.delete(sent);
  });
}
