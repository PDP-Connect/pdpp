// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Reads a product's kit used to make itself, now made by suite code over Core routes (ADAPTER-MIGRATION.md block B7,
// first slice: vana-ps-resource-observation.ts, vana-s-disp.ts and vana-ps-lifecycle-reads.ts at kit b1b502701eb8).
// Nothing here knows a product's mounting. A product action Core does not name (minting an owner bearer) and a
// product's introspection route stay the caller's: they are passed in as functions.
//
// One switch, PDPP_CONFORMANCE_SUITE_READS=suite, makes the suite read the advertised resource identifier itself
// instead of taking the adapter's `providerNativeResourceId`, so one suite commit runs both the old and the new path
// against an unchanged kit. Unset (or any other value) keeps the old path.

import { adapterStep } from "./case-stop.ts";
import { RESOURCE_METADATA_PATH } from "./evidence-routes.ts";
import type { PdppResponse } from "./http.ts";
import { request, requestCore } from "./http.ts";
import type { CapturedRequest } from "./http-evidence-shape.ts";

type Json = Record<string, unknown>;

function object(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

/** Whether the suite, not the adapter, makes the B7-slice reads that can be switched with the kit unchanged. */
export function suiteMakesKitReads(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PDPP_CONFORMANCE_SUITE_READS === "suite";
}

/**
 * The resource identifier the assessed service advertises on its own RFC 9728 route, read now. A redirect, a non-200
 * answer, a non-string or padded value is missing evidence, never an identity.
 */
export async function advertisedResource(baseUrl: string, http: typeof fetch = fetch): Promise<string | undefined> {
  try {
    const answer = await request(new URL(baseUrl).origin, RESOURCE_METADATA_PATH, { fetch: http });
    const value = answer.status === 200 ? object(answer.json).resource : undefined;
    return typeof value === "string" && value.trim() === value && value !== "" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The owner's own count of the records a stream holds, from the owner's ordinary Core list read. */
export function ownerRecordCount(options: {
  readonly baseUrl: string;
  readonly http: typeof fetch;
  readonly ownerBearer: () => Promise<string>;
}): (stream: string) => Promise<number | null> {
  return async (stream) => {
    const owner = await options.ownerBearer();
    const path = `/v1/streams/${encodeURIComponent(stream)}/records`;
    const response = await adapterStep(
      "selection-fixture.countRecords",
      () => options.http(`${options.baseUrl}${path}?limit=100`, { headers: { authorization: `Bearer ${owner}` } }),
      { request: { method: "GET", url: `${options.baseUrl}/v1/streams/${stream}/records` } }
    );
    if (response.status !== 200) {
      return null;
    }
    const body = object(await response.json().catch(() => undefined));
    return Array.isArray(body.data) ? body.data.length : null;
  };
}

/**
 * Whether a records reply is the resource server's own decision: a Core list page for a served read, or a structured
 * error for a refused one. A bare proxy reply, an HTML page or an empty body is no decision.
 */
function bodyDecided(reply: PdppResponse): boolean {
  const body = object(reply.json);
  if (reply.status >= 200 && reply.status < 300) {
    return Array.isArray(body.data);
  }
  if (reply.status !== 401 && reply.status !== 403) {
    return false;
  }
  return typeof body.error === "string" || typeof object(body.error).code === "string";
}

export interface RecordReadMembers {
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

/**
 * The lifecycle reads over Core's records route. The grant and client of a served read are what the product's own
 * introspection reports for the presented token, and only for a token it reports active. A bearer read carries no
 * client claim, so `readAsRecipient`'s `clientId` is not sent: another client's identity asked with this token reports
 * this client's identity, which is what the case compares.
 */
export function recordReadMembers(options: {
  readonly baseUrl: string;
  readonly introspect: (token: string) => Promise<unknown>;
  readonly stream: string;
}): RecordReadMembers {
  const recordsPath = `/v1/streams/${encodeURIComponent(options.stream)}/records`;
  const read = (token: string, limit: string) => requestCore(options.baseUrl, recordsPath, { token, query: { limit } });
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
 * The clients one throwaway server holds, by fixture label. A label that is itself a client id means that client;
 * each other label takes the first client no label has taken. A third distinct label has no client to take.
 */
export function fixtureClientRoster(primary: string, other: string | undefined, expiry?: string) {
  const taken = new Map<string, string>();
  const byToken = new Map<string, string>();
  return {
    /** The client a label names, or undefined when this server holds no further client for it. */
    clientFor(label: string | undefined): string | undefined {
      if (label === undefined || label === primary) {
        return primary;
      }
      if (other !== undefined && label === other) {
        return other;
      }
      if (expiry !== undefined && label === expiry) {
        return expiry;
      }
      const known = taken.get(label);
      if (known !== undefined) {
        return known;
      }
      const next = [primary, other].find(
        (client): client is string => client !== undefined && ![...taken.values()].includes(client)
      );
      if (next !== undefined) {
        taken.set(label, next);
      }
      return next;
    },
    /** Remember which client a token was issued to, so its refresh and revocation name that client. */
    bind(token: string | undefined, client: string): void {
      if (token !== undefined) {
        byToken.set(token, client);
      }
    },
    clientOf: (token: string): string => byToken.get(token) ?? primary,
  };
}
