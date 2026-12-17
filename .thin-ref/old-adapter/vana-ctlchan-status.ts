import type { AuthorizationFamily } from "@pdpp/conformance-suite";

/**
 * The client-visible transaction-status channels of the Personal Server's authorization server, established from the
 * server's own route registry (packages/core/src/pdpp-http/pdpp-auth.ts), not from any captured sample.
 *
 * The server registers, for an authorization transaction: POST /authorize (the owner's broker opens the session),
 * GET /authorize/:id/review, POST /authorize/:id/approve and POST /authorize/:id/deny (owner-token only), and the client's
 * POST /token, /introspect and /token/revoke (keyed by a code or token, never by a transaction identifier). It
 * registers no status, polling, pushed-authorization or front-channel route that a client could read. The only
 * client-visible outcome of a transaction is therefore the callback redirect that the deny or approve answer names,
 * which the matched-refusal comparison already reads. The inventory lists no additional channel.
 */
export const VANA_PRIVACY_STATUS_CHANNELS: NonNullable<AuthorizationFamily["privacyStatusChannels"]> = {
  source:
    "Route registry of the Personal Server authorization server (packages/core/src/pdpp-http/pdpp-auth.ts): no client-readable transaction-status, polling or pushed-authorization route is registered; the owner-only /authorize/:id/{review,approve,deny} routes and the code- or token-keyed /token, /introspect and /token/revoke routes are the whole authorization surface",
  channels: [],
};
