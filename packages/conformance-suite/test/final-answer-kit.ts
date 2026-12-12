// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Targets that answer a request with a sign-in step first and decide it only afterwards (Core 1218: an AS may check a
// request after the owner signs in; RFC 9126 §2.1: a pushed request may defer its checks to the authorization endpoint).

import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";

/** What the target finally does once the owner has signed in and approved. */
export type AfterSignIn = "code" | "refuse" | "refuse-registry" | "stuck";

const SIGN_IN = "https://as.conformance.invalid/sign-in?txn=";

/** A callback redirect the owner's browser would follow: a code or an error, bound to the request's state. */
export function callbackTo(
  base: AuthorizationFamily,
  state: string,
  answer: Readonly<Record<string, string>>
): Response {
  const callback = new URL(base.client.redirectUri);
  callback.search = new URLSearchParams({ ...answer, state }).toString();
  return new Response(null, { status: 302, headers: { Location: callback.href } });
}

/**
 * The target, except that every request whose authorization_details match `deferred` is answered with a sign-in step
 * (a PAR 201 whose handle leads to sign-in, or a direct 302 to sign-in) and decided only after it: `code` issues a code
 * bound to the request's state, `refuse` ends in invalid_authorization_details, and `stuck` leaves sign-in unfollowable.
 */
export function signInThenDecide(
  base: AuthorizationFamily,
  deferred: (details: string) => boolean,
  after: AfterSignIn
): AuthorizationFamily {
  const states = new Map<string, string>();
  const handles = new Map<string, string>();
  const signIn = (state: string) => {
    const txn = String(states.size);
    states.set(txn, state);
    return new Response(null, { status: 302, headers: { location: `${SIGN_IN}${txn}` } });
  };
  /** The sign-in step for a request the target decides only afterwards, or a pushed receipt for it. */
  const deferral = async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/par") {
      const form = await request.clone().formData();
      if (!deferred(String(form.get("authorization_details") ?? ""))) {
        return undefined;
      }
      const handle = `urn:ietf:params:oauth:request_uri:deferred-${handles.size}`;
      handles.set(handle, String(form.get("state") ?? ""));
      return Response.json({ request_uri: handle, expires_in: 60 }, { status: 201 });
    }
    if (request.method !== "GET" || url.pathname !== "/authorize") {
      return undefined;
    }
    const handle = url.searchParams.get("request_uri");
    if (handle !== null) {
      const pushedState = handles.get(handle);
      return pushedState === undefined ? undefined : signIn(pushedState);
    }
    return deferred(url.searchParams.get("authorization_details") ?? "")
      ? signIn(url.searchParams.get("state") ?? "")
      : undefined;
  };
  const answers = {
    code: { code: "issued-after-sign-in" },
    refuse: { error: "invalid_authorization_details" },
    "refuse-registry": {
      error: "invalid_authorization_details",
      error_description: "The purpose code is not listed in the Appendix A purpose registry.",
    },
  } as const;
  return {
    ...base,
    request: async (request: Request) => (await deferral(request)) ?? base.request(request),
    observeReviewEntry: (location: string) => {
      if (!location.startsWith(SIGN_IN)) {
        return Promise.resolve(
          (base.observeReviewEntry ? base.observeReviewEntry(location) : base.review?.(location)) ?? null
        );
      }
      const state = states.get(location.slice(SIGN_IN.length));
      return Promise.resolve(after === "stuck" || state === undefined ? null : callbackTo(base, state, answers[after]));
    },
  };
}
