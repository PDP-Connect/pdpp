// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The two lifecycle members that read through the resource server's ordinary records route:
//
//   - `readObservation(token)`: the read's status and whether its body carried an authorization decision.
//   - `readAsRecipient(token, clientId)`: the read's status and the record ids it disclosed, with the grant and
//     client the server resolves for that token.
//
// The read itself names no grant and no client, so the grant and client are what the server's own introspection
// route reports for the presented token, asked in the same step. They are read from the server's answer, never
// derived here. A bearer read carries no client claim, so the `clientId` argument of `readAsRecipient` is not sent:
// asking for another client's identity with this client's token reports this client's identity, which is exactly
// what the case compares.

import type { CapturedRequest, PdppResponse } from "@pdpp/conformance-suite";
import { requestCore } from "@pdpp/conformance-suite";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * Whether the reply's body is the resource server's own answer to an authorization decision: a Core list
 * page for a served read, or a structured error for a refused one. A bare proxy reply, an HTML page or an
 * empty body is no decision.
 */
function bodyDecided(reply: PdppResponse): boolean {
  const body = object(reply.json);
  if (reply.status >= 200 && reply.status < 300) return Array.isArray(body.data);
  if (reply.status !== 401 && reply.status !== 403) return false;
  const error = body.error;
  return typeof error === "string" || typeof object(error).code === "string";
}

export interface LifecycleReadMembers {
  readonly readAsRecipient: (
    accessToken: string,
    clientId: string
  ) => Promise<{
    readonly request?: CapturedRequest;
    readonly status: number;
    readonly grantId?: string;
    readonly clientId?: string;
    readonly recordIds?: readonly string[];
  }>;
  readonly readObservation: (accessToken: string) => Promise<{
    readonly decodedDecision: boolean;
    readonly request?: CapturedRequest;
    readonly status: number;
  }>;
}

export function vanaLifecycleReads(options: {
  readonly baseUrl: string;
  readonly introspect: (token: string) => Promise<unknown>;
  readonly stream: string;
}): LifecycleReadMembers {
  const recordsPath = `/v1/streams/${encodeURIComponent(options.stream)}/records`;
  const read = (token: string, limit: string) =>
    requestCore(options.baseUrl, recordsPath, { token, query: { limit } });
  // The request as sent. The response's own evidence names a redacted address, which the suite cannot cite as an exchange.
  const sent = (limit: string): CapturedRequest => ({
    method: "GET",
    url: `${options.baseUrl}${recordsPath}?limit=${limit}`,
    headerNames: ["authorization"],
  });
  return {
    readObservation: async (accessToken) => {
      const reply = await read(accessToken, "1");
      return { status: reply.status, request: sent("1"), decodedDecision: bodyDecided(reply) };
    },
    readAsRecipient: async (accessToken) => {
      const reply = await read(accessToken, "5");
      const served = reply.status === 200 && bodyDecided(reply);
      const rows = served && Array.isArray(object(reply.json).data) ? (object(reply.json).data as unknown[]) : [];
      const recordIds = rows.flatMap((row) => {
        const id = object(row).id;
        return typeof id === "string" ? [id] : [];
      });
      // Only a token the server reports active is named; any other answer leaves the identity unobserved.
      const resolved = served ? object(await options.introspect(accessToken)) : {};
      const active = resolved.active === true;
      return {
        status: reply.status,
        request: sent("5"),
        ...(active && typeof resolved.grant_id === "string" && { grantId: resolved.grant_id }),
        ...(active && typeof resolved.client_id === "string" && { clientId: resolved.client_id }),
        ...(recordIds.length > 0 && { recordIds }),
      };
    },
  };
}

/**
 * The client registered with a short operator-configured grantLifetimeSeconds (vana-target.sh). A grant it issues ends
 * that many real seconds after issuance, and that ending is the deadline the real-time lifecycle cases observe.
 */
export const LIFECYCLE_EXPIRY_CLIENT_ID = "lifecycle_expiry";

/**
 * The clients one disposable server holds. The launcher registers two ordinary clients on it: the one it reports as
 * ready and a second, named by the target configuration. A fixture names its clients by label; a label that is
 * itself a client id means that client, and each other label takes the first client no label has taken. A third
 * distinct label has no client to take, and a missing second client is reported by the caller as the control it lacks.
 */
export function vanaClientRoster(primary: string, other: string | undefined, expiry?: string) {
  const taken = new Map<string, string>();
  const byToken = new Map<string, string>();
  return {
    /** The client a label names, or undefined when this server holds no further client for it. */
    clientFor(label: string | undefined): string | undefined {
      if (label === undefined || label === primary) return primary;
      if (other !== undefined && label === other) return other;
      if (expiry !== undefined && label === expiry) return expiry;
      const known = taken.get(label);
      if (known !== undefined) return known;
      const next = [primary, other].find(
        (client): client is string => client !== undefined && ![...taken.values()].includes(client)
      );
      if (next !== undefined) taken.set(label, next);
      return next;
    },
    /** Remember which client a token was issued to, so its refresh and revocation name that client. */
    bind(token: string | undefined, client: string): void {
      if (token !== undefined) byToken.set(token, client);
    },
    clientOf: (token: string): string => byToken.get(token) ?? primary,
  };
}
