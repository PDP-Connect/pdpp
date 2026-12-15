// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Get one grant for a product whose owner approves through the product's own routes, with no page (adapter contract:
// slot `owner-review`, form `route`: `reviewDecision`). The suite starts the request as the client, reads the review
// the owner would be shown and refuses to approve it when it does not carry what the case asked for, takes the owner's
// decision on the product's own decision route, and redeems the code with PKCE. Every value that decides a result is
// read back from the product's own answers; a route's return only carries ids from one step to the next.

import { createHash, randomBytes } from "node:crypto";
import { DATA_ACCESS } from "../client-selection.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, kitFault, type RouteContext } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";

const PURPOSE_EXPORT = "https://pdpp.dev/purpose/export";

/** The route names an API-approval kit declares, in the order the suite calls them. */
export const API_APPROVAL_ROUTES = ["authorizeRequest", "reviewRead", "reviewDecision", "tokenExchange"] as const;

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The streams a review names, from the list of names the kit's `reviewRead` route returned as `streams`. */
function reviewedNames(returned: unknown): readonly string[] | undefined {
  return Array.isArray(returned)
    ? returned.flatMap((item) => (typeof item === "string" ? [item] : text(object(item).name) ? [object(item).name as string] : []))
    : undefined;
}

export interface ApiApprovalOptions {
  readonly clientId: string;
  readonly decision: "approve" | "deny";
  /** Where the suite's own listener receives redirects; the product registered the client with it. */
  readonly redirectUri: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  readonly sourceId: string;
  readonly handlesOf: (selection: readonly ResourceStreamSelection[], details: readonly unknown[]) => Readonly<Record<string, string>> | undefined;
}

export type ApiApprovalResult =
  | { readonly kind: "granted"; readonly grant: ResourceGrant }
  | { readonly kind: "refused"; readonly error: string; readonly description?: string };

export async function approveByApi(selection: readonly ResourceStreamSelection[], options: ApiApprovalOptions): Promise<ApiApprovalResult> {
  const { run, clientId, redirectUri, sourceId } = options;
  const routes = run.parameters.routes ?? {};
  for (const name of API_APPROVAL_ROUTES) {
    if (name !== "reviewRead" && !routes[name]) {
      throw kitFault("routes", `parameters declare no "${name}" route, which the API-approval flow needs.`);
    }
  }
  const context = routeContext(run, options.session);
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(12).toString("base64url");
  const details = [
    {
      type: DATA_ACCESS,
      purpose_code: PURPOSE_EXPORT,
      access_mode: "continuous",
      source: { id: sourceId },
      streams: selection.map((stream) => ({
        name: stream.name,
        fields: stream.fields,
        ...(stream.instanceIds.length > 0 && { instance_ids: stream.instanceIds }),
        ...(stream.resources && { resources: stream.resources }),
        ...(stream.timeRange && { time_range: stream.timeRange }),
      })),
    },
  ];
  const base = {
    ...baseValues(run),
    clientId,
    redirectUri,
    state,
    sourceId,
    authorizationDetails: details,
    codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    codeChallengeMethod: "S256",
  };
  const started = await callRoute(routes.authorizeRequest as NonNullable<typeof routes.authorizeRequest>, base, context);
  const sessionId = text(started.returned.sessionId);
  if (started.reply.status < 200 || started.reply.status >= 300 || sessionId === undefined) {
    // The product refused the request itself: its answer, which the suite judges.
    throw new ProductAnswer("issueGrant", { status: started.reply.status, body: started.reply.json });
  }
  let reviewDigest: string | undefined;
  if (routes.reviewRead) {
    const read = await callRoute(routes.reviewRead, { ...base, sessionId }, context);
    if (read.reply.status < 200 || read.reply.status >= 300) {
      throw new ProductAnswer("reviewRead", { status: read.reply.status, body: read.reply.json });
    }
    reviewDigest = text(read.returned.reviewDigest);
    const shown = reviewedNames(read.returned.streams);
    if (shown !== undefined) {
      const missing = selection.map(({ name }) => name).filter((name) => !shown.includes(name));
      if (missing.length > 0) {
        // The review the owner would approve does not carry what the case asked for: the product's answer, not a decision.
        throw new ProductAnswer("reviewMismatch", { status: read.reply.status, body: { requested: selection.length, shown: shown.length, missing: missing.length } });
      }
    }
  }
  const decided = await callRoute(routes.reviewDecision as NonNullable<typeof routes.reviewDecision>, { ...base, sessionId, decision: options.decision, ...(reviewDigest !== undefined && { reviewDigest }) }, context);
  const code = text(decided.returned.code);
  if (options.decision === "deny") {
    return { kind: "refused", error: text(decided.returned.error) ?? "access_denied" };
  }
  if (decided.reply.status < 200 || decided.reply.status >= 300 || code === undefined) {
    throw new ProductAnswer("issueGrant", { status: decided.reply.status, body: decided.reply.json });
  }
  const exchanged = await callRoute(routes.tokenExchange as NonNullable<typeof routes.tokenExchange>, { ...base, code, codeVerifier: verifier }, context);
  const body = object(exchanged.reply.json);
  const token = text(exchanged.returned.accessToken) ?? text(body.access_token);
  const grantId = text(exchanged.returned.grantId) ?? text(body.grant_id) ?? text(decided.returned.grantId);
  if (exchanged.reply.status !== 200 || !(token && grantId)) {
    throw new ProductAnswer("issueGrant", { status: exchanged.reply.status, body: exchanged.reply.json });
  }
  const issuedDetails = Array.isArray(body.authorization_details) ? body.authorization_details : [];
  const issuedGrant = issuedDetails.map((detail) => object(detail).grant).find((grant) => Object.keys(object(grant)).length > 0);
  const handles = options.handlesOf(selection, issuedDetails);
  return {
    kind: "granted",
    grant: {
      grantId,
      token,
      issuanceCapture: exchanged.reply,
      ...(handles !== undefined && { handles }),
      ...(issuedGrant !== undefined && { issuedGrant }),
    },
  };
}
