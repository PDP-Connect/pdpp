// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Evidence } from "../report/result.ts";
import { CaseStop, stop, stopEvidence } from "./case-stop.ts";
import { RESOURCE_METADATA_PATH } from "./evidence-routes.ts";
import { type PdppResponse, request, requestCore } from "./http.ts";
import type { LifecycleFixture } from "./lifecycle-deployment.ts";
import { ProductAnswer } from "./product-answer.ts";

type Json = Record<string, unknown>;

function object(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

/** Whether the suite, not the adapter, makes the B7-slice reads that can be switched with the kit unchanged. */
export function suiteMakesKitReads(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PDPP_CONFORMANCE_SUITE_READS === "suite";
}

/** Read the advertised identifier at the path-aware RFC 9728 §3.1 location. */
export async function advertisedResource(baseUrl: string): Promise<{
  readonly evidence: readonly Evidence[];
} & ({ readonly resourceId: string } | { readonly resourceId?: undefined; readonly detail: string })> {
  const base = new URL(baseUrl);
  const path = RESOURCE_METADATA_PATH + (base.pathname === "/" ? "" : base.pathname) + base.search;
  let answer: PdppResponse;
  try {
    answer = await request(base.origin, path, { advertisedEvidenceRoute: path });
  } catch (error) {
    if (!(error instanceof CaseStop)) throw error;
    return { evidence: stopEvidence(error), detail: "The protected-resource metadata exchange did not complete." };
  }
  const evidence = [answer.evidence];
  if (answer.status !== 200) {
    return { evidence, detail: `The protected-resource metadata endpoint answered HTTP ${answer.status}.` };
  }
  const value = object(answer.json).resource;
  if (typeof value !== "string" || /\s|#/u.test(value) || !URL.canParse(value)) {
    return { evidence, detail: "The protected-resource metadata did not advertise a usable absolute resource URI." };
  }
  return { resourceId: value, evidence };
}

export interface OwnerRecordCountObservation {
  readonly count: number | null;
  readonly evidence: readonly Evidence[];
}

/** Count the owner's enumerable records, with the exchanges that establish the count. */
export function ownerRecordCount(options: {
  readonly baseUrl: string;
  readonly ownerBearer: () => Promise<string>;
  /** The product's advertised query base, as a full URL, when it is not `/v1` on `baseUrl`. */
  readonly queryBase?: string;
  /** What the product needs on an owner-token read (the kit's `ownerReadScope`), sent with every page. */
  readonly scope?: Readonly<Record<string, string>>;
}): (stream: string) => Promise<OwnerRecordCountObservation> {
  return async (stream) => {
    const token = await options.ownerBearer();
    if (!token) throw stop.fixture("selection-owner-credential", "An owner credential for the records read.");
    const path = `${options.queryBase ?? "/v1"}/streams/${encodeURIComponent(stream)}/records`;
    const evidence: Evidence[] = [];
    const cursors = new Set<string>();
    let count = 0;
    let cursor: string | undefined;
    for (;;) {
      const reply = await requestCore(options.baseUrl, path, { token, query: { ...options.scope, limit: "100", cursor } });
      evidence.push(reply.evidence);
      if (reply.status < 200 || reply.status >= 300) {
        throw new ProductAnswer("selection-fixture.countRecords", {
          status: reply.status,
          body: reply.json,
          exchange: reply.evidence,
        });
      }
      const { data, next_cursor: next } = object(reply.json);
      if (reply.status !== 200 || !Array.isArray(data)) return { count: null, evidence };
      count += data.length;
      if (next == null) return { count, evidence };
      if (typeof next !== "string" || !next || cursors.has(next)) return { count: null, evidence };
      cursors.add(next);
      cursor = next;
    }
  };
}

/**
 * Whether a records reply is the resource server's own decision: a Core list page for a served read, or a structured
 * error for a refused one. A bare proxy reply, an HTML page or an empty body is no decision.
 */
export function bodyDecided(reply: PdppResponse): boolean {
  const body = object(reply.json);
  if (reply.status >= 200 && reply.status < 300) {
    return Array.isArray(body.data);
  }
  if (reply.status !== 401 && reply.status !== 403) {
    return false;
  }
  return typeof body.error === "string" || typeof object(body.error).code === "string";
}

export type RecordReadMembers = Required<Pick<LifecycleFixture, "readAsRecipient" | "readObservation">>;

/** Read the ordinary records route and independently inspect the binding of the bearer that was served. */
export function recordReadMembers(options: {
  readonly baseUrl: string;
  readonly introspectionPath: string;
  readonly ownerBearer: () => Promise<string | null | undefined>;
  readonly stream: string;
}): RecordReadMembers {
  const recordsPath = `/v1/streams/${encodeURIComponent(options.stream)}/records`;
  const introspectionUrl = new URL(options.introspectionPath, options.baseUrl);
  if (introspectionUrl.origin !== new URL(options.baseUrl).origin || introspectionUrl.username || introspectionUrl.password) {
    throw new TypeError("The co-located introspection endpoint must be on the records origin.");
  }
  const read = (token: string, limit: string) => requestCore(options.baseUrl, recordsPath, { token, query: { limit } });
  return {
    readObservation: async (accessToken) => {
      const reply = await read(accessToken, "1");
      return { status: reply.status, evidence: [reply.evidence], decodedDecision: bodyDecided(reply) };
    },
    // A bearer read carries only the presented token. Its binding comes from the server.
    readAsRecipient: async (accessToken) => {
      const reply = await read(accessToken, "5");
      const evidence = [reply.evidence];
      const data = object(reply.json).data;
      if (reply.status !== 200 || !Array.isArray(data)) return { status: reply.status, evidence };
      const recordIds = data.flatMap((row) => {
        const id = object(row).id;
        return typeof id === "string" ? [id] : [];
      });
      let resolved: Json = {};
      try {
        const token = await options.ownerBearer();
        if (token) {
          const inspection = await request(options.baseUrl, introspectionUrl.href, {
            method: "POST",
            token,
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token: accessToken }).toString(),
          });
          evidence.push(inspection.evidence);
          if (inspection.status === 200) resolved = object(inspection.json);
        }
      } catch (error) {
        if (error instanceof CaseStop || error instanceof ProductAnswer) evidence.push(...stopEvidence(error));
        else throw error;
      }
      const active = resolved.active === true;
      return {
        status: reply.status,
        evidence,
        ...(active && typeof resolved.grant_id === "string" && { grantId: resolved.grant_id }),
        ...(active && typeof resolved.client_id === "string" && { clientId: resolved.client_id }),
        recordIds,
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
      if (label === undefined) return primary;
      const known = taken.get(label);
      if (known !== undefined) return known;
      const available = (client: string | undefined): client is string =>
        client !== undefined && ![...taken.values()].includes(client);
      const explicit = [primary, other, expiry].includes(label);
      const next = explicit ? [label].find(available) : [primary, other].find(available);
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
    clientOf: (token: string): string | undefined => byToken.get(token),
  };
}
