// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Where the owner reviews a lifecycle recovery request.
//
// The Personal Server answers the owner's review of a recovery session with `{ session_id, recovery, expires_at }`
// (packages/core/src/pdpp-http/pdpp-auth.ts:1256-1275), a different member from the `review` of a data-access session.
// Account's consent route decodes only `review` or `instance_choice_required` (apps/account
// src/lib/pdpp-consent/review-decoder.ts `envelope`, pinned unity-surfaces 0e717e04), so it answers a recovery session
// HTTP 400 `invalid_request` ("the personal server refused the request") although the server accepted the request and
// answered 200. That refusal is Account's own and is not a date narrowing. Core places no duty on how the owner
// approves a recovery (1802-1808), so a recovery session is reviewed and decided on the server's own owner routes,
// the same ones the staged recovery in vana-ps-lifecycle.ts uses. The server's answers are passed through unchanged.

/** The server's own review route for a session. */
export function serverReviewLocation(baseUrl: string, sessionId: string): string {
  return `${baseUrl}/pdpp/v1/authorize/${encodeURIComponent(sessionId)}/review`;
}

/**
 * Owner headers for a review location: Account's cookie and header pair for Account's origin, else the bearer.
 * `personalServerOrigin` names the server the owner means, as the owner's browser does with x-personal-server-origin.
 * Account uses its own configured server without it, so it is set only for a server Account is not configured for
 * (the disposable one), and then only because the Gateway lists that server for the owner.
 */
export function ownerHeadersFor(
  location: URL,
  account: { readonly origin: string; readonly sessionCookie: string; readonly personalServerOrigin?: string } | undefined,
  owner: string
): Record<string, string> {
  return account && location.origin === account.origin
    ? {
        cookie: `vana_account_session=${account.sessionCookie}`,
        "x-pdpp-owner-token": owner,
        ...(account.personalServerOrigin ? { "x-personal-server-origin": account.personalServerOrigin } : {}),
      }
    : { authorization: `Bearer ${owner}` };
}
