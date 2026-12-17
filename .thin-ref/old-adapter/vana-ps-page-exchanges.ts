// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which of the owner page's requests are exchanges with the product, and the bookkeeping that names the ones a verdict
// rests on. The page may reach Account, the Personal Server, and Account by the name the browser was opened with.

import type { KeptExchange } from "@pdpp/conformance-suite";

/** A page banner alone is not an observed answer to the owner's decision. */
export function recordedOwnerDecision<Request>(
  response: { readonly body: string; readonly request: Request; readonly status: number } | undefined,
) {
  return response
    ? { kind: "answered" as const, ...response }
    : { kind: "blocked" as const, reason: "No decision reply or return to the app was observed." };
}

/** A request the page made to the product's own routes (not its scripts and styles), on an origin the page may reach. */
export function isProductRoute(url: string, productOrigins: readonly string[]): boolean {
  const parsed = URL.parse(url);
  return parsed !== null && productOrigins.includes(parsed.origin) && /^\/(?:api|pdpp)\//u.test(parsed.pathname);
}

/** The kept exchange for each page request, so the ones the verdict rests on can be named after the page has run. */
export class KeptByRequest {
  readonly #kept = new Map<unknown, KeptExchange>();

  keep(request: unknown, kept: KeptExchange | undefined): void {
    if (kept) {
      this.#kept.set(request, kept);
    }
  }

  /** The verdict rests on this request's exchange. A request that was not kept is ignored. */
  decides(request: unknown): void {
    this.#kept.get(request)?.decides();
  }
}
