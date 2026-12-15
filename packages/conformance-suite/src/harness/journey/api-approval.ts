// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Get one grant for a product whose owner approves through its own routes, with no page (adapter contract: slot
// `owner-review`, form `route`). The suite starts the request as the client, reads the review the owner would be shown
// and compares it with the request, takes the owner's decision on the product's own decision route, and redeems the code
// with PKCE. The suite sends every route as the actor its rules name (kit/route-rules.ts) and judges only what the
// product's own replies say: the review, the decision, the token reply's token and grant id.
//
// A review the suite cannot read is not approved: the case stops as "not run" with that reason. The page flow cannot be
// approved without a page that shows the request; this flow is held to the same bar.

import { createHash, randomBytes } from "node:crypto";
import { stop } from "../case-stop.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { jsonObjectOf, mappedText, plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";

const PURPOSE_EXPORT = "https://pdpp.dev/purpose/export";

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

const sameSet = (left: readonly string[], right: readonly string[]) => left.length === right.length && new Set(left).size === left.length && right.every((item) => left.includes(item));

/**
 * What differs between the review and the request, or undefined when they match. Compared both ways: the exact set of
 * streams (an added stream is a difference, as is a dropped or repeated one), the source, and, where the review lists
 * them, each stream's fields, resources and time range. The reply's own values are read; the kit only says where.
 */
function reviewDifference(
  reviewed: readonly Record<string, unknown>[],
  reviewedSource: string,
  selection: readonly ResourceStreamSelection[],
  source: { readonly id: string; readonly alias: string }
): string | undefined {
  if (reviewedSource !== source.id && reviewedSource !== source.alias) return "the source";
  if (!sameSet(reviewed.map(({ name }) => String(name)), selection.map(({ name }) => name))) return "the set of streams";
  for (const asked of selection) {
    const shown = reviewed.find(({ name }) => name === asked.name) as Record<string, unknown>;
    if (Array.isArray(shown.fields) && !sameSet(shown.fields.map(String), asked.fields)) return `the fields of ${asked.name}`;
    if (Array.isArray(shown.resources) && !sameSet(shown.resources.map(String), asked.resources ?? [])) return `the resources of ${asked.name}`;
    if ("time_range" in shown && JSON.stringify(plainObject(shown.time_range)) !== JSON.stringify(asked.timeRange ?? {})) return `the time range of ${asked.name}`;
  }
  return undefined;
}

export async function approveByApi(selection: readonly ResourceStreamSelection[], options: ApiApprovalOptions): Promise<ApiApprovalResult> {
  const { run, clientId, redirectUri, sourceId } = options;
  const routes = run.parameters.routes ?? {};
  // `validateKit` has refused a kit without these three, and any route sent as the wrong actor or missing a required value.
  const { authorizeRequest, reviewDecision, tokenExchange, reviewRead } = routes;
  if (!(authorizeRequest && reviewDecision && tokenExchange)) {
    throw stop.control("owner-review", "the routes authorizeRequest, reviewDecision and tokenExchange");
  }
  if (!reviewRead) {
    // Nobody read what the owner would approve, so no grant is credited for it.
    throw stop.control("owner-review", "a review the suite can read and compare with the request (route reviewRead, returning streams and source)");
  }
  const sourceAlias = run.parameters.sourceAliases?.[sourceId] ?? sourceId;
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
    sourceAlias,
    responseType: "code",
    authorizationDetails: details,
    authorizationDetailsJson: JSON.stringify(details),
    codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    codeChallengeMethod: "S256",
  };

  const started = await callRoute(authorizeRequest, base, context);
  const startedBody = jsonObjectOf(started.reply, "authorizeRequest");
  const sessionId = mappedText(started.returned, "sessionId", "authorizeRequest");
  // Where the product answers with a state, it is the one the suite sent.
  const echoed = text(started.returned.state) ?? text(startedBody.state);
  if (echoed !== undefined && echoed !== state) {
    throw new ProductAnswer("authorizationState", { status: started.reply.status, body: { stateEchoed: false } });
  }

  const read = await callRoute(reviewRead, { ...base, sessionId }, context);
  jsonObjectOf(read.reply, "reviewRead");
  const listed = read.returned.streams;
  const reviewedSource = text(read.returned.source);
  const reviewed = Array.isArray(listed) && listed.length > 0 && listed.every((item) => text(plainObject(item).name) !== undefined) ? listed.map(plainObject) : undefined;
  if (reviewed === undefined || reviewedSource === undefined) {
    throw stop.control("owner-review", "a review the suite can read: reviewRead must return a non-empty list of streams, each with a name, and the source");
  }
  const differs = reviewDifference(reviewed, reviewedSource, selection, { id: sourceId, alias: sourceAlias });
  if (differs !== undefined) {
    // The review the owner would approve is not the request: the product's answer. No decision is sent.
    throw new ProductAnswer("reviewMismatch", { status: read.reply.status, body: { differs } });
  }
  const reviewDigest = text(read.returned.reviewDigest);

  const decided = await callRoute(reviewDecision, { ...base, sessionId, decision: options.decision, ...(reviewDigest !== undefined && { reviewDigest }) }, context);
  if (options.decision === "deny") {
    // A denial counts only as the product answered it: a success status and its own error.
    const body = plainObject(decided.reply.json);
    const error = decided.reply.status >= 200 && decided.reply.status < 300 ? text(body.error) : undefined;
    if (error === undefined) {
      throw new ProductAnswer("denyDecision", { status: decided.reply.status, body: decided.reply.json });
    }
    const description = text(body.error_description);
    return { kind: "refused", error, ...(description && { description }) };
  }
  jsonObjectOf(decided.reply, "issueGrant");
  const code = mappedText(decided.returned, "code", "reviewDecision");

  const exchanged = await callRoute(tokenExchange, { ...base, code, codeVerifier: verifier }, context);
  // The token reply carries the token and the grant id itself, as the page flow requires.
  const body = plainObject(exchanged.reply.json);
  const token = text(body.access_token);
  const grantId = text(body.grant_id);
  if (exchanged.reply.status !== 200 || !(token && grantId)) {
    throw new ProductAnswer("issueGrant", { status: exchanged.reply.status, body: exchanged.reply.json });
  }
  const issuedDetails = Array.isArray(body.authorization_details) ? body.authorization_details : [];
  const issuedGrant = issuedDetails.map((detail) => plainObject(detail).grant).find((grant) => Object.keys(plainObject(grant)).length > 0);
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
