// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Selection requests sent as the client on the kit's `authorizeRequest` route (flow `api-approval`), and the product's
// answer, without approving (`submitSelection`, `submitRetentionSelection`), and the disposable selection fixture over the
// suite's seeded selection source (`selectionFixture`): submit the case's own details, read the owner's review from the
// product's routes, apply the owner's narrowing where the routes carry it, approve, and redeem the code with PKCE.
//
// Every outcome is the product's reply as received. A member whose routes the kit does not declare is left out, so the
// case keeps today's reason.

import { createHash, randomBytes } from "node:crypto";
import type { SelectionOutcome, SelectionRequest } from "../adapter.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import type { AuthorizationOwnerChoice } from "../families/authorization.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, type RouteContext, type RouteReply } from "../kit/route-template.ts";
import { type OwnerSelection, SELECTION_FIXTURE, type SelectionDecision, type SelectionFixture, type SelectionSubmission } from "../selection-fixture.ts";
import { caseChannelFromEnv } from "../case-channel-client.ts";
import { approvalLinkFromKit } from "../seed/approval-link.ts";
import { streamCompletionFromChannel } from "../seed/stream-completion.ts";
import { coreConditionsOf, ownerGrantsListing, retainedDisplayFromKit } from "../seed/consent-readback.ts";
import { productSourceId, sentRequestOf } from "./api-approval.ts";
import { reviewBySession } from "./api-approval-review.ts";
import { routeCarries } from "./api-approval-members.ts";

const PURPOSE_EXPORT = "https://pdpp.dev/purpose/export";

export interface SelectionMemberParts {
  readonly run: KitRun;
  readonly client: (name?: string) => Promise<{ readonly id: string; readonly redirectUri: string }>;
  readonly session: () => Promise<RouteContext["session"]>;
  /** The source a bare selection request names: the source the suite seeded. */
  readonly sourceId: () => Promise<string>;
  /** The suite's seeded selection source (seeded at the fixture's boot revision): the owner's one instance of it. Undefined
   * when it was not seeded. */
  readonly selectionSource: () => Promise<SelectionSourceRead | undefined>;
  /** The product's own answer to a token question (the kit's `introspect` route), where the kit declares one. */
  readonly introspectToken?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
}

/** What the seed of the selection source gives its fixture: the owner's one instance, and the owner's count of one stream's records. */
export interface SelectionSourceRead {
  readonly instanceId: string;
  /** The handle the suite wrote the fixture's records under, when the product's owner reads name the instance otherwise. */
  readonly writtenAs?: string;
  readonly countRecords?: NonNullable<SelectionFixture["countRecords"]>;
  /** The members the declared streams give, each present only when the product's own metadata showed it (seed/declaration-facts.ts). */
  readonly declarationFacts?: () => Promise<Partial<SelectionFixture>>;
  /** The fields each stream of the seeded declaration declares: what an owner who keeps some may clear on the page. */
  readonly declaredFields?: (stream: string) => readonly string[] | undefined;
}

/**
 * The product's own answer to which stored connection each of the client's instance handles names: the token just issued is
 * put to the product's introspection, which lists its instance bindings. Nothing is mapped by position or by what the
 * request said; a product that answers no binding gives none. A product may state the stored connection by the handle the
 * suite wrote the records under, and show the owner another one: the seed read those records back, so both are the fixture's
 * instance. Any other stored connection stays as the product stated it.
 */
export async function instanceBindingsOf(
  introspect: SelectionMemberParts["introspectToken"],
  tokenBody: unknown,
  grant: unknown,
  clientId: string,
  seeded?: Pick<SelectionSourceRead, "instanceId" | "writtenAs">
): Promise<NonNullable<SelectionDecision["instanceBindings"]>> {
  const token = text(plainObject(tokenBody).access_token);
  const grantId = text(plainObject(grant).grant_id);
  if (introspect === undefined || token === undefined || grantId === undefined) return [];
  const asked = await introspect(token).catch(() => undefined);
  const rows = plainObject(asked?.body).pdpp_instance_bindings;
  return (Array.isArray(rows) ? rows : []).flatMap((row) => {
    const { stream, instance_id: handle, rs_instance: stored } = plainObject(row);
    return typeof stream === "string" && typeof handle === "string" && typeof stored === "string"
      ? [{ authority: "rs-enforcement" as const, clientHandle: handle, clientId, grantId, ownerInstanceId: stored === seeded?.writtenAs ? seeded.instanceId : stored, sourceId: SELECTION_FIXTURE.source, stream }]
      : [];
  });
}

const outcomeOf = (sent: RouteReply): SelectionOutcome => {
  const errorCode = text(plainObject(sent.reply.json).error);
  return { status: sent.reply.status, body: sent.reply.json, request: sentRequestOf(sent), ...(errorCode !== undefined && { errorCode }) };
};

/** The data-access detail of a selection request as the case wrote it; nothing the case left out is filled in. */
export function selectionDetail(wanted: SelectionRequest, sourceId: string, retention?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    type: DATA_ACCESS,
    source: { id: sourceId },
    purpose_code: wanted.purposeCode ?? PURPOSE_EXPORT,
    access_mode: "continuous",
    ...(wanted.streams && {
      streams: wanted.streams.map((stream) => ({
        name: stream.name,
        // An absent field list is the request-time convenience the product must expand; it reaches the product absent.
        ...(stream.fields && { fields: [...stream.fields] }),
        ...(stream.view && { view: stream.view }),
        ...(wanted.timeRange && { time_range: { ...wanted.timeRange } }),
      })),
    }),
    ...(wanted.purposeDescription !== undefined && { purpose_description: wanted.purposeDescription }),
    ...(wanted.processingPermissions !== undefined && { processing_permissions: [...wanted.processingPermissions] }),
    ...(retention !== undefined && { retention: { ...retention } }),
    ...(wanted.selectionPreset !== undefined && { selection_preset: wanted.selectionPreset }),
  };
}

/** The owner's narrowing as the review reader takes it: kept streams with their fields and window, every other stream dropped. */
export function choiceOf(selection: OwnerSelection, requested: readonly string[]): AuthorizationOwnerChoice {
  const kept = new Map(selection.streams.map((stream) => [stream.name, stream]));
  return {
    ...(selection.proposedCondition !== undefined && { condition: selection.proposedCondition }),
    ...(selection.proposedRetention !== undefined && { retention: selection.proposedRetention }),
    streams: Object.fromEntries(
      requested.map((name) => {
        const stream = kept.get(name);
        return [name, stream === undefined ? null : { ...(stream.fields && { fields: [...stream.fields] }), ...(stream.timeRange && { timeRange: stream.timeRange }) }];
      })
    ),
  };
}

export function selectionMembers(parts: SelectionMemberParts) {
  const { run } = parts;
  const { authorizeRequest, reviewRead, reviewDecision, tokenExchange } = run.parameters.routes ?? {};
  if (run.parameters.authorizationEntry?.flow !== "api-approval" || authorizeRequest === undefined) return undefined;

  /** Send one request as the client; the verifier stays here, for the redemption after an approval. */
  const send = async (details: readonly unknown[], clientId?: string) => {
    const client = await parts.client();
    const verifier = randomBytes(32).toString("base64url");
    const values = {
      ...baseValues(run),
      clientId: clientId ?? client.id,
      redirectUri: client.redirectUri,
      state: randomBytes(12).toString("base64url"),
      responseType: "code",
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
      codeChallengeMethod: "S256",
      authorizationDetails: details,
      authorizationDetailsJson: JSON.stringify(details),
    };
    const sent = await callRoute(authorizeRequest, values, routeContext(run, await parts.session()));
    return { sent, verifier, values };
  };

  const submitSelection = async (wanted: SelectionRequest, retention?: Readonly<Record<string, unknown>>) =>
    outcomeOf((await send([selectionDetail(wanted, await parts.sourceId(), retention)])).sent);

  const submit: SelectionFixture["submit"] = async (details, options): Promise<SelectionSubmission | null> => {
    // The owner's grant listing before the request, for the transaction's issuance journal (AS-53).
    const issuedBefore = await ownerGrantsListing(run, await parts.session(), productSourceId(run, SELECTION_FIXTURE.source));
    const { sent, verifier, values } = await send(details, options?.clientId);
    const outcome = outcomeOf(sent);
    const sessionId = sent.reply.status >= 200 && sent.reply.status < 300 ? text(sent.returned.sessionId) : undefined;
    if (sessionId === undefined || !(reviewRead && reviewDecision && tokenExchange)) return { outcome, ...(outcome.request && { sent: outcome.request }) };
    const requested = details.flatMap((detail) => (Array.isArray(plainObject(detail).streams) ? (plainObject(detail).streams as unknown[]) : [])).map((stream) => String(plainObject(stream).name));
    const choose = async (selection?: OwnerSelection) => {
      // A proposed retention has no route to travel on here: that choice was not exercised. A proposed condition
      // travels on the review/decision routes when they carry `{ownerCondition}` (ownerChoiceValues stops naming it).
      if (selection?.proposedRetention !== undefined && !routeCarries(reviewDecision, "ownerConditions")) return null;
      const named = plainObject(plainObject(details[0]).source).id;
      const review = await reviewBySession({ run, sessionId, session: await parts.session(), ...(typeof named === "string" && { sourceAlias: named }), ...(selection && { choice: choiceOf(selection, requested) }) });
      if (review.shown === null) return null;
      return {
        review: {
          shown: review.shown,
          ...(review.artifact && { artifact: review.artifact }),
          // The terms the review revision binds are the ones the review route read under that digest.
          ...(review.artifact && review.revision !== "" && { revision: review.artifact }),
          approve: async () => {
            const finished = await review.finish("approve", review.revision);
            const location = finished.status >= 300 && finished.status < 400 ? finished.headers.get("location") : null;
            const code = location === null ? null : new URL(location).searchParams.get("code");
            if (code === null) {
              const body = await finished.json().catch(() => undefined);
              const errorCode = text(plainObject(body).error);
              const refusedAfter = issuedBefore && (await ownerGrantsListing(run, await parts.session(), productSourceId(run, SELECTION_FIXTURE.source)));
              const refusalConditions = coreConditionsOf(body);
              return {
                outcome: { status: finished.status, body, ...(errorCode !== undefined && { errorCode }) },
                ...(issuedBefore && refusedAfter && { issuanceReads: { before: issuedBefore, after: refusedAfter } }),
                ...(refusalConditions && { refusalCoreConditions: refusalConditions }),
              };
            }
            const redeemed = await callRoute(tokenExchange, { ...values, code, codeVerifier: verifier }, routeContext(run));
            const details = plainObject(redeemed.reply.json).authorization_details;
            const grant = (Array.isArray(details) ? details : []).map((detail) => plainObject(detail).grant).find((value) => Object.keys(plainObject(value)).length > 0);
            const bindings = await instanceBindingsOf(parts.introspectToken, redeemed.reply.json, grant, options?.clientId ?? (await parts.client()).id, await parts.selectionSource());
            const issuedAfter = issuedBefore && (await ownerGrantsListing(run, await parts.session(), productSourceId(run, SELECTION_FIXTURE.source)));
            const retainedDisplay = await retainedDisplayFromKit(
              run,
              text(plainObject(redeemed.reply.json).grant_id),
              typeof named === "string" ? named : undefined,
              await parts.session()
            );
            return {
              outcome: outcomeOf(redeemed),
              ...(grant !== undefined && { issuance: [{ phase: "approved" as const, grant }] }),
              ...(bindings.length > 0 && { instanceBindings: bindings }),
              ...(issuedBefore && issuedAfter && { issuanceReads: { before: issuedBefore, after: issuedAfter } }),
              ...(retainedDisplay && { retainedDisplay }),
            };
          },
        },
      };
    };
    return { outcome, ...(outcome.request && { sent: outcome.request }), choose };
  };

  return {
    submitSelection: (wanted: SelectionRequest) => submitSelection(wanted),
    submitRetentionSelection: (wanted: SelectionRequest, maxDuration: unknown) => submitSelection(wanted, { max_duration: maxDuration, on_expiry: "delete" }),
    selectionFixture: async (): Promise<SelectionFixture | null> => {
      const seeded = await parts.selectionSource();
      if (seeded === undefined) return null;
      const completion = await streamCompletionFromChannel(caseChannelFromEnv(), { source: productSourceId(run, await parts.sourceId()), instance: seeded.instanceId });
      const approvalLink = approvalLinkFromKit(run, undefined, productSourceId(run, await parts.sourceId()));
      return { clientId: (await parts.client()).id, instanceId: seeded.instanceId, submit, ...completion, ...(approvalLink && { approvalLink }), ...(seeded.countRecords && { countRecords: seeded.countRecords }), ...(await seeded.declarationFacts?.()), ...(run.parameters.declarationAcceptance && { declarationAcceptance: run.parameters.declarationAcceptance }), ...(run.parameters.disclosureTemplate && { disclosureTemplate: run.parameters.disclosureTemplate }), ...(run.parameters.clientOffersDeletion && { clientOffersDeletion: run.parameters.clientOffersDeletion.offers }) };
    },
  };
}
