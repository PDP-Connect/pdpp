// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's review of one pending request, read from the product's own review and decision routes (adapter contract:
// flow `api-approval`). The suite reads the review as the owner, applies the owner's choice where the kit's routes carry
// it, sends the decision, and reads back what the product retained from the owner's grant listing. The kit says where each
// reply carries a value (`returns`); every term a case judges is the product's own.
//
// A choice the routes do not carry, or a term the kit does not map, is not observed: the choice stops with its name, and a
// term is left out (an artifact that cannot be read at all is null). Nothing is filled from the request or a default.

import { stop } from "../case-stop.ts";
import type { AuthorizationOwnerChoice, AuthorizationReview, AuthorizationReviewTerms } from "../families/authorization.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { jsonObjectOf, plainObject, text } from "../kit/reply-reading.ts";
import { suiteMaySendAs } from "../kit/route-rules.ts";
import { type Actor, callRoute, type RouteContext, type RouteReply } from "../kit/route-template.ts";
import { routeCarries } from "./api-approval-members.ts";

const strings = (value: unknown): string[] | undefined => (Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : undefined);

/** One stream row as Core names its members. A row the suite cannot read makes the whole list unread. */
function streamOf(entry: unknown): AuthorizationReviewTerms["streams"][number] | undefined {
  const row = plainObject(entry);
  const name = text(row.name);
  const fields = strings(row.fields);
  if (name === undefined || fields === undefined) return undefined;
  const window = plainObject(row.time_constraint);
  const field = text(window.field);
  const type = window.type === "date" || window.type === "date-time" ? window.type : undefined;
  return {
    name,
    fields,
    instance_ids: strings(row.instance_ids) ?? [],
    // A floor the reply does not state is absent, never an empty list.
    ...(strings(row.required_fields) && { required_fields: strings(row.required_fields) }),
    ...(strings(row.resources) && { resources: strings(row.resources) }),
    ...(text(row.sort_field) && { sort_field: text(row.sort_field) }),
    ...(field &&
      type && {
        time_constraint: { field, type, ...(text(window.since) && { since: text(window.since) }), ...(text(window.until) && { until: text(window.until) }) },
      }),
  } as AuthorizationReviewTerms["streams"][number];
}

/**
 * The terms one reply states, from the values the kit mapped out of it. Null when the reply states no readable streams or
 * no access mode: the suite does not guess either.
 */
export function reviewTermsOf(returned: Readonly<Record<string, unknown>>): AuthorizationReviewTerms | null {
  const listed = Array.isArray(returned.streams) ? returned.streams.map(streamOf) : [];
  const accessMode = returned.accessMode === "single_use" || returned.accessMode === "continuous" ? returned.accessMode : undefined;
  if (listed.length === 0 || listed.some((row) => row === undefined) || accessMode === undefined) return null;
  const retention = plainObject(returned.retention);
  const claims = strings(returned.clientClaims);
  const display = plainObject(returned.clientDisplay);
  return {
    accessMode,
    earlierDeclarationLabels: [],
    streams: listed as AuthorizationReviewTerms["streams"],
    ...(text(returned.clientId) && { clientId: text(returned.clientId) }),
    ...(Object.keys(display).length > 0 && { clientDisplay: display }),
    ...(claims && { clientClaims: claims }),
    ...(claims && text(returned.claimAttribution) && { claimAttribution: text(returned.claimAttribution) }),
    ...(text(returned.requesterLabel) && { requesterLabel: text(returned.requesterLabel) }),
    // Read from the page's regions (`readOpenReview`); a reply of the route states none of these.
    ...(returned.requesterMonogram === null || typeof returned.requesterMonogram === "string" ? { requesterMonogram: returned.requesterMonogram as string | null } : {}),
    ...(typeof returned.declarationLabel === "object" && returned.declarationLabel !== null ? { declarationLabel: returned.declarationLabel as AuthorizationReviewTerms["declarationLabel"] } : {}),
    ...(typeof returned.claimPresentation === "object" && returned.claimPresentation !== null ? { claimPresentation: returned.claimPresentation as AuthorizationReviewTerms["claimPresentation"] } : {}),
    ...(Array.isArray(returned.disclosureStatements) ? { disclosureStatements: returned.disclosureStatements as AuthorizationReviewTerms["disclosureStatements"] } : {}),
    // What the page's trust badge showed (null: no positive indicator); a reply of the route states none.
    ...((returned.positiveTrustIndicator === null || typeof returned.positiveTrustIndicator === "string") && { positiveTrustIndicator: returned.positiveTrustIndicator }),
    ...(text(returned.purposeCode) && { purposeCode: text(returned.purposeCode) }),
    ...(text(returned.purposeDescription) && { purposeDescription: text(returned.purposeDescription) }),
    // The time wording as the surface read states it; absent when that surface gave none.
    ...(text(returned.timeExplanation) && { timeExplanation: text(returned.timeExplanation) }),
    ...(text(returned.timeExplanationLanguage) && { timeExplanationLanguage: text(returned.timeExplanationLanguage) }),
    ...((retention.max_duration !== undefined || retention.on_expiry !== undefined) && { retention: retention as AuthorizationReviewTerms["retention"] }),
    // An expiry the reply states as null is an observed absence; one it does not state is unread.
    ...((typeof returned.expiresAt === "string" || returned.expiresAt === null) && { expiresAt: returned.expiresAt as string | null }),
    // The conditions the surface represents as Core-enforced, when it states them (a page region or a route member).
    ...(strings(returned.coreEnforcedConditions) && { coreEnforcedConditions: strings(returned.coreEnforcedConditions) }),
  } as AuthorizationReviewTerms;
}

/** A grant row from the owner's listing, in Core's names, read as the terms the product retained. */
function retainedTermsOf(row: Record<string, unknown>): AuthorizationReviewTerms | null {
  return reviewTermsOf({
    streams: row.streams,
    accessMode: row.access_mode,
    clientId: plainObject(row.client).client_id,
    purposeCode: row.purpose_code,
    purposeDescription: row.purpose_description,
    retention: row.retention,
    expiresAt: row.expires_at,
  });
}

/**
 * The case values that carry the owner's choice, or the stop that names the choice the routes cannot carry. The control
 * names are the ones the page flow stops with, so a product with neither keeps the same reason.
 */
export function ownerChoiceValues(run: KitRun, choice: AuthorizationOwnerChoice | undefined, alreadyChosenOnPage = false): Readonly<Record<string, unknown>> {
  if (choice === undefined) return {};
  const { reviewRead, reviewDecision } = run.parameters.routes ?? {};
  const carried = (...names: string[]) => alreadyChosenOnPage || names.some((name) => routeCarries(reviewRead, name) || routeCarries(reviewDecision, name));
  const values: Record<string, unknown> = {};
  if (choice.representativeSessions !== undefined && choice.representativeSessions.length > 0) {
    // A representative decides on the same route, sent as the grantor (route rules); one the kit gives no identity cannot.
    const unsendable = choice.representativeSessions.filter((name) => !(reviewDecision && suiteMaySendAs("reviewDecision", reviewDecision, name as Actor) && run.parameters.identities?.[name as "grantor"]));
    if (unsendable.length > 0) {
      throw stop.control("owner-review.approve-as-grantor", `A decision route the representative ${unsendable.join(", ")} may send, as an actor the kit gives an identity`);
    }
  }
  if (choice.streams !== undefined && Object.keys(choice.streams).length > 0) {
    if (!carried("ownerChoices", "ownerChoicesJson", "ownerNarrowing", "ownerReviewQuery")) {
      throw stop.control("owner-review.narrow", "A review or decision route that carries the owner's narrowing ({ownerChoices})");
    }
    const narrowed = Object.fromEntries(
      Object.entries(choice.streams).map(([name, kept]) => [
        name,
        kept === null
          ? null
          : {
              ...(kept.fields && { fields: kept.fields }),
              ...(kept.instanceIds && { instance_ids: kept.instanceIds }),
              ...(kept.resources && { resources: kept.resources }),
              ...(kept.timeRange && { time_range: kept.timeRange }),
            },
      ])
    );
    Object.assign(values, { ownerChoices: narrowed, ownerChoicesJson: JSON.stringify(narrowed), ownerNarrowing: narrowingByKind(choice.streams), ownerReviewQuery: ownerReviewQuery(choice.streams, choice.retention) });
  }
  if (choice.expiresAt !== undefined) {
    if (!carried("ownerExpiresAt")) throw stop.control("owner-review.set-expiry", "A review or decision route that carries the owner's expiry ({ownerExpiresAt})");
    values.ownerExpiresAt = choice.expiresAt;
  }
  if (choice.condition !== undefined) {
    if (!carried("ownerCondition")) throw stop.control("owner-review.propose-condition", "A review or decision route that carries the owner's proposed condition ({ownerCondition})");
    values.ownerCondition = choice.condition;
  }
  if (choice.retention !== undefined) {
    if (!carried("ownerConditions")) throw stop.control("owner-review.propose-retention", "A review or decision route that carries the owner's proposed retention ({ownerConditions})");
    values.ownerConditions = { retention: choice.retention };
    values.ownerReviewQuery = ownerReviewQuery(choice.streams ?? {}, choice.retention);
  }
  if (choice.language !== undefined) {
    if (!carried("ownerLanguage")) throw stop.control("owner-review.set-language", "A review or decision route that carries the owner's language ({ownerLanguage})");
    values.ownerLanguage = choice.language;
  }
  return values;
}

/**
 * The same narrowing as `{ownerNarrowing}`: what the owner dropped, which fields each kept stream keeps and which window
 * each keeps, in three members (`declined_streams`, `fields`, `time_ranges`), for a product whose decision takes the choice
 * by kind and not by stream. Members the choice does not use are left out.
 */
export function narrowingByKind(streams: NonNullable<AuthorizationOwnerChoice["streams"]>): Readonly<Record<string, unknown>> {
  const declined: string[] = [];
  const fields: Record<string, readonly string[]> = {};
  const windows: Record<string, { since?: string; until?: string }> = {};
  for (const [name, kept] of Object.entries(streams)) {
    if (kept === null) {
      declined.push(name);
      continue;
    }
    if (kept.fields !== undefined) fields[name] = kept.fields;
    if (kept.timeRange !== undefined) windows[name] = { ...kept.timeRange };
  }
  return {
    ...(declined.length > 0 && { declined_streams: declined }),
    ...(Object.keys(fields).length > 0 && { fields }),
    ...(Object.keys(windows).length > 0 && { time_ranges: windows }),
  };
}

/**
 * The same narrowing as the query a review route reads it from (`{ownerReviewQuery}` in the kit's `reviewRead` url, after
 * the `?`): `field[stream]=name` once per kept field, `since[stream]=` and `until[stream]=` for a window, `decline[stream]=1`
 * for a dropped stream. A product whose decision takes the choice in its body digests the review it was read with: the
 * digest the owner approves with is the one of this narrowed read. Empty when the choice narrows nothing.
 */
export function ownerReviewQuery(streams: NonNullable<AuthorizationOwnerChoice["streams"]>, retention?: AuthorizationOwnerChoice["retention"]): string {
  const params = new URLSearchParams();
  for (const [name, kept] of Object.entries(streams)) {
    if (kept === null) {
      params.append(`decline[${name}]`, "1");
      continue;
    }
    for (const field of kept.fields ?? []) params.append(`field[${name}]`, field);
    if (kept.timeRange?.since !== undefined) params.append(`since[${name}]`, kept.timeRange.since);
    if (kept.timeRange?.until !== undefined) params.append(`until[${name}]`, kept.timeRange.until);
  }
  // The owner's proposed retention is a condition on the review the owner reads, so the digest they approve binds it.
  if (retention !== undefined) {
    params.append("retention_max_duration", retention.max_duration);
    params.append("retention_on_expiry", retention.on_expiry);
  }
  return params.toString();
}

export interface ReviewBySessionInput {
  readonly run: KitRun;
  /** The pending request's session, as the product named it when the request was started. */
  readonly sessionId: string;
  readonly session?: RouteContext["session"];
  readonly choice?: AuthorizationOwnerChoice;
  /** The source the request named, as the product knows it: the owner's credential on the review and decision routes is for it. */
  readonly sourceAlias?: string;
}

/**
 * Read the owner's review of one pending request. `artifact` and `shown` are the review route's own terms (a product that
 * approves by its routes shows the owner that review); `retained` reads the owner's listing for the grant the decision
 * created; `finish` sends the decision and hands back the product's reply, or the product's own redirect when the decision
 * reply names one.
 */
export async function reviewBySession(input: ReviewBySessionInput): Promise<AuthorizationReview> {
  const { run, sessionId } = input;
  const { reviewRead, reviewDecision, ownerGrants } = run.parameters.routes ?? {};
  if (!(reviewRead && reviewDecision)) {
    throw stop.control("owner-review", "the routes reviewRead and reviewDecision");
  }
  const choiceValues = ownerChoiceValues(run, input.choice);
  const context = routeContext(run, input.session);
  const values = { ...choiceValues, ...baseValues(run), sessionId, ...(input.sourceAlias !== undefined && { sourceAlias: input.sourceAlias }) };
  const read = await callRoute(reviewRead, values, context);
  jsonObjectOf(read.reply, "authorization.review");
  const terms = reviewTermsOf(read.returned);
  let grantId: string | undefined;
  const asResponse = (decided: RouteReply): Response => {
    grantId = text(decided.returned.grantId) ?? grantId;
    const redirect = text(decided.returned.redirectUri);
    if (redirect !== undefined && decided.reply.status >= 200 && decided.reply.status < 300) {
      return new Response(null, { status: 302, headers: { location: redirect } });
    }
    return new Response(decided.reply.text === "" ? null : decided.reply.text, { status: decided.reply.status, headers: decided.reply.headers });
  };
  const decide = (decision: "approve" | "deny", revision: string, actor = reviewDecision.as) =>
    callRoute({ ...reviewDecision, as: actor }, { ...values, decision, ...(revision !== "" && { reviewDigest: revision }) }, context);
  // A representative's approval: the same decision route, sent as that actor. Its redirect, when it gives one, ends the review.
  const representatives = input.choice?.representativeSessions ?? [];
  const events: { phase: "approval"; session: string }[] = [];
  let representativeAnswer: Response | undefined;
  return {
    ...(representatives.length > 0 && {
      representative: {
        surface: "the product's reviewDecision route, sent as each representative",
        events,
        approve: async (session: string, revision: string) => {
          if (!representatives.includes(session)) return false;
          const decided = await decide("approve", revision, session as Actor);
          events.push({ phase: "approval", session });
          // A redirect, once given, is the review's end; a later refusal does not replace it.
          if (representativeAnswer?.status !== 302) representativeAnswer = asResponse(decided);
          return decided.reply.status >= 200 && decided.reply.status < 300;
        },
      },
    }),
    artifact: terms,
    shown: terms,
    revision: text(read.returned.reviewDigest) ?? "",
    retained: async () => {
      if (grantId === undefined || ownerGrants === undefined) return null;
      const listed = await callRoute(ownerGrants, { ...baseValues(run), grantId }, context);
      if (listed.reply.status !== 200 || !Array.isArray(listed.returned.grants)) return null;
      const row = listed.returned.grants.map(plainObject).find((grant) => grant.grant_id === grantId);
      return row === undefined ? null : retainedTermsOf(row);
    },
    finish: async (decision, revision) => {
      if (representatives.length === 0) return asResponse(await decide(decision === "approve" ? "approve" : "deny", revision));
      // A representatives' review ends on their own decisions: the owner sends none, so no grant comes from anyone else.
      if (representativeAnswer === undefined) {
        throw stop.fixture("representative-review-events", "A representative decision before the review ends; none was sent");
      }
      return representativeAnswer;
    },
  };
}
