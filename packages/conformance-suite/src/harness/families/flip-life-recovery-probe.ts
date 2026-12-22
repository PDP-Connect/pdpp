// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The staged recovery of the lifecycle cases (Core 1804), for a product that takes the client's request by push and whose
// owner reviews it on a page of its own: the suite, as the client, pushes the recovery request (the kit's `recoveryRequest`
// route, or its `pushedRequest` when the product takes both alike), the owner's browser opens the product's page, the
// suite reads the review on the kit's `recoveryReview` route, and the owner's approval is the kit's `recoveryApprove`
// route. The client then redeems the code at `tokenExchange`; a second approval of the same request is redeemed as the
// kit's second client. Every reply is the product's, returned as it came; no reply stands in for another. A request the
// product refuses is that refusal, and a signed-out visit is the product's own answer to a visit with no credential.

import { createHash, randomBytes } from "node:crypto";
import { CaseStop, stop } from "../case-stop.ts";
import { LIFECYCLE_RECOVERY } from "../client-selection.ts";
import type { CapturedExchange } from "../http-evidence-shape.ts";
import { pushedStartUrl } from "../journey/pushed-request.ts";
import { historyNotCurrent, reestablishHistory } from "../kit/history-recovery.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, type RouteReply, type RouteTemplate } from "../kit/route-template.ts";
import type { LifecycleRecoveryProbe, RecoveryReview } from "../lifecycle-deployment.ts";
import { ProductAnswer } from "../product-answer.ts";
import { OwnerPageRefusal } from "../owner-page-notice.ts";
import { clientByName, type PushedOwner, sessionOfPage } from "./flip-auth-pushed-approval.ts";

/** How long the suite waits for a recovery page to read its review after the page first showed. */
const PAGE_READS_REVIEW_MS = 15_000;

export interface RecoveryProbeParts {
  readonly owner: () => Promise<PushedOwner>;
  readonly run: KitRun;
  /** How long to wait for the page to read its review (a test shortens it). */
  readonly reviewWaitMs?: number;
}

/**
 * The refusal the owner's page shows for this request. Core 1806 forbids revealing which grant failed, so the page is also
 * read for the request's own grant ids: showing some of them, but not all, singles one out.
 */
async function pageRefusal(
  owner: PushedOwner,
  refusal: NonNullable<Awaited<ReturnType<PushedOwner["shownRefusal"]>>>,
  details: readonly Readonly<Record<string, unknown>>[]
): Promise<OwnerPageRefusal> {
  const named = [...new Set(details.flatMap(({ grant_ids: ids }) => strings(ids)).filter((id) => id !== ""))];
  const shown = named.length > 1 ? await owner.valuesShown?.(named) : undefined;
  return new OwnerPageRefusal("authorization.review", refusal, { singlesOut: shown !== undefined && shown.length > 0 && shown.length < named.length });
}

type Stage = Awaited<ReturnType<LifecycleRecoveryProbe["stage"]>>;
type Approval = NonNullable<Awaited<ReturnType<NonNullable<Stage["approve"]>>>>;

const exchangeOf = (sent: RouteReply): CapturedExchange => ({
  status: sent.reply.status,
  body: sent.reply.json,
  ...(sent.reply.evidence?.request && { request: sent.reply.evidence.request }),
});

const strings = (value: unknown): readonly string[] => (Array.isArray(value) ? value.map((item) => (typeof item === "string" ? item : "")) : []);

/** The grants a review lists, from the parallel lists the kit's `recoveryReview` route returns. A row missing a fact is left out. */
export function recoveryRows(returned: Readonly<Record<string, unknown>>): RecoveryReview["grants"] {
  const ids = strings(returned.grantIds);
  const clients = strings(returned.clientIds);
  const sources = strings(returned.sourceIds);
  const issued = strings(returned.issuedAts);
  const descriptions = strings(returned.purposeDescriptions);
  const codes = strings(returned.purposeCodes);
  return ids.flatMap((grantId, index) => {
    const purpose = descriptions[index] || codes[index];
    const clientId = clients[index];
    const sourceId = sources[index];
    const issuedAt = issued[index];
    return grantId && clientId && sourceId && issuedAt && purpose ? [{ grantId, clientId, sourceId, purpose, issuedAt }] : [];
  });
}

/** The probe, or undefined when the kit declares no way to read a recovery review or to redeem the code. */
export function recoveryProbeFromKit(parts: RecoveryProbeParts): LifecycleRecoveryProbe | undefined {
  const { run } = parts;
  const routes = run.parameters.routes ?? {};
  const { recoveryReview, recoveryApprove, tokenExchange } = routes;
  const push = routes.recoveryRequest ?? routes.pushedRequest;
  if (!(recoveryReview && recoveryApprove && tokenExchange && push)) return undefined;
  // The page's own location, or an address it fetched, names the session; for a recovery that address is the review route's.
  const reviewRoute = recoveryReview;
  const entry = recoveryReview.url;
  const pushRun: KitRun = { ...run, parameters: { ...run.parameters, routes: { ...routes, pushedRequest: push } } };
  const sessionRun: KitRun = { ...run, parameters: { ...run.parameters, addresses: { ...run.parameters.addresses, reviewEntry: entry } } };

  /** Push one recovery request and take the owner to the product's page for it. */
  const open = async (owner: PushedOwner, details: readonly unknown[]) => {
    const client = owner.client();
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(12).toString("base64url");
    const start = await pushedStartUrl({
      authorizeUrl: run.parameters.addresses?.consentEntry === undefined ? owner.authorizationEndpoint() : "",
      authorizationDetails: details,
      clientId: client.id,
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
      redirectUri: client.redirectUri,
      run: pushRun,
      state,
    });
    return { client, verifier, state, opened: await owner.openReview(start, undefined, { state, redirectUri: client.redirectUri }) };
  };

  /** The owner's approval of the page's review, as the product's route takes it; the code the redirect carries. */
  const approveCode = async (owner: PushedOwner, sessionId: string, digest: string | undefined, state: string) => {
    const decided = await callRoute(recoveryApprove, { ...baseValues(run), sessionId, decision: "approve", ...(digest && { reviewDigest: digest }) }, routeContext(run, await owner.ownerSession()));
    const location = text(decided.returned.redirectUri) ?? text(plainObject(decided.reply.json).redirect_uri);
    const arrival = location === undefined ? undefined : new URL(location).searchParams;
    return { decided, location, code: arrival?.get("code") ?? undefined, stateEchoed: arrival?.get("state") === state };
  };

  const redeem = (code: string, clientId: string, redirectUri: string, verifier: string) =>
    callRoute(tokenExchange, { ...baseValues(run), code, clientId, redirectUri, codeVerifier: verifier }, routeContext(run));

  const probe: LifecycleRecoveryProbe = {
    // The data grants the owner's own list shows for one client (the kit's `ownerGrants` route, whose `grants` return is the rows).
    ...(routes.ownerGrants && { inventory: grantsOfClient(run, routes.ownerGrants) }),
    stage: async (clientId, ownerId, details) => {
      const owner = await parts.owner();
      if (clientId !== owner.client().id) {
        throw stop.control("lifecycleDeployment.open.recoveryProbe.stage", "A recovery request by a second separately provisioned client (parameters.clients)");
      }
      let started: Awaited<ReturnType<typeof open>>;
      try {
        started = await open(owner, details);
      } catch (error) {
        // The product's refusal of the push is the answer to the request.
        if (error instanceof ProductAnswer) return { status: error.status, body: error.errorCode ? { error: error.errorCode } : undefined };
        throw error;
      }
      const { client, verifier, state, opened } = started;
      const pushed = { method: "POST", url: push.url } as const;
      if (ownerId === null) {
        // No owner credential: the visit the suite made at the product's entry is all there is; no review is read or approved.
        return { status: opened.outcome.kind === "awaiting-decision" ? 200 : 401, body: undefined, request: pushed };
      }
      if (opened.outcome.kind !== "awaiting-decision") {
        const arrival = opened.outcome.kind === "returned" ? opened.arrival : undefined;
        const error = arrival?.get("error");
        if (error) return { status: 302, body: { error }, request: pushed };
        const refusal = await owner.shownRefusal();
        if (refusal !== undefined) throw await pageRefusal(owner, refusal, details);
        throw stop.control("owner-review", `The product's own pages did not open the recovery review: ${opened.outcome.kind === "stuck" ? opened.outcome.reason : "the owner was sent back to the client with no error"}`);
      }
      // The page may name the session at the kit's ordinary review address before it fetches the recovery
      // review (the signed adapter read both addresses); either names the same session.
      const sessionId = (await sessionOfPage(sessionRun, owner, opened.outcome.url, parts.reviewWaitMs ?? PAGE_READS_REVIEW_MS)) ?? (await sessionOfPage(run, owner, opened.outcome.url));
      if (sessionId === undefined) {
        // A request the product refuses at its authorize route opens no session; the page then shows its refusal, which is the product's answer.
        const refusal = await owner.shownRefusal();
        if (refusal !== undefined) throw await pageRefusal(owner, refusal, details);
        throw stop.control("owner-review", "The session the product's page opened for the recovery request, named by the page's location or the recoveryReview address it fetched");
      }
      const read = await callRoute(recoveryReview, { ...baseValues(run), sessionId }, routeContext(run, await owner.ownerSession()));
      if (read.reply.status !== 200) return { status: read.reply.status, body: read.reply.json, request: pushed };
      const digest = text(read.returned.reviewDigest);
      const statement = text(read.returned.statement);
      const review: RecoveryReview = {
        grants: recoveryRows(read.returned),
        exchange: exchangeOf(read),
        ...(statement && { prose: [statement] }),
      };
      return {
        status: 201,
        body: undefined,
        request: pushed,
        review,
        approve: async (): Promise<Approval> => {
          const approved = await approveCode(owner, sessionId, digest, state);
          const answer = { status: approved.decided.reply.status, body: approved.decided.reply.json, ...(approved.decided.reply.evidence?.request && { request: approved.decided.reply.evidence.request }) };
          if (answer.status !== 200 || approved.code === undefined) return answer;
          const redeemed = await redeem(approved.code, client.id, client.redirectUri, verifier);
          const element = (Array.isArray(plainObject(redeemed.reply.json).authorization_details) ? (plainObject(redeemed.reply.json).authorization_details as unknown[]) : [])
            .map(plainObject)
            .find((detail) => detail.type === LIFECYCLE_RECOVERY);
          const grantIds = Array.isArray(element?.grant_ids) && element.grant_ids.every((id) => typeof id === "string") ? (element.grant_ids as string[]) : undefined;
          // A fresh code from a second approval of the same request, redeemed as the second client with the first one's redirect
          // address and verifier: a code redeemed with the wrong client is spent, so the first code cannot show the binding.
          const other = owner.otherClient?.();
          const foreign = other && (await foreignRedemption(owner, details, other));
          return {
            ...answer,
            oneStoredRow: true as const,
            redemption: exchangeOf(redeemed),
            ...(redeemed.reply.status === 200 && grantIds && { approved: { clientId: client.id, grantIds } }),
            ...(foreign && { foreignRedemption: foreign }),
          };
        },
      };
    },
  };
  const stageOnce = probe.stage;
  return {
    ...probe,
    stage: async (clientId, ownerId, details) => {
      // A request by another client is the kit's missing control, not a page the product refused: nothing to recover.
      if (clientId !== (await parts.owner()).client().id) return stageOnce(clientId, ownerId, details);
      try {
        return await stageOnce(clientId, ownerId, details);
      } catch (error) {
        // A product restored from a backup refuses the owner's pages until the owner re-establishes its history: the
        // owner's declared recovery, then the same request once more. A product whose history is current has nothing to recover.
        if (error instanceof CaseStop && (await historyNotCurrent(run)) && (await reestablishHistory(run))) return await stageOnce(clientId, ownerId, details);
        // A page that failed and names no code, stage or status answers nothing about the request: the owner tries once more.
        if (error instanceof OwnerPageRefusal && Object.keys(error.notice).length === 1) return await stageOnce(clientId, ownerId, details);
        throw error;
      }
    },
  };

  async function foreignRedemption(owner: PushedOwner, details: readonly unknown[], other: { readonly id: string }) {
    const second = await open(owner, details);
    if (second.opened.outcome.kind !== "awaiting-decision") return undefined;
    const sessionId = (await sessionOfPage(sessionRun, owner, second.opened.outcome.url, parts.reviewWaitMs ?? PAGE_READS_REVIEW_MS)) ?? (await sessionOfPage(run, owner, second.opened.outcome.url));
    if (sessionId === undefined) return undefined;
    const read = await callRoute(reviewRoute, { ...baseValues(run), sessionId }, routeContext(run, await owner.ownerSession()));
    const approved = await approveCode(owner, sessionId, text(read.returned.reviewDigest), second.state);
    if (approved.code === undefined) return undefined;
    const redeemed = await redeem(approved.code, other.id, second.client.redirectUri, second.verifier);
    return { ...exchangeOf(redeemed), clientId: other.id };
  }
}

/** The ids of the grants the owner's list shows for one client; a list the kit does not return as rows is a control the kit lacks. */
export function grantsOfClient(run: KitRun, route: RouteTemplate): NonNullable<LifecycleRecoveryProbe["inventory"]> {
  return async (_ownerId, clientId) => {
    const sent = await callRoute(route, baseValues(run), routeContext(run));
    if (sent.reply.status !== 200) {
      throw stop.control("lifecycleDeployment.open.recoveryProbe.inventory", `The owner's grant list answered ${sent.reply.status}`);
    }
    const rows = sent.returned.grants;
    if (!Array.isArray(rows)) {
      throw stop.control("routes.ownerGrants.returns.grants", "The owner's grant rows (returns.grants of the ownerGrants route), whose client and grant ids the suite lists");
    }
    return rows.map(plainObject).flatMap((row) => (text(row.client_id) === clientId && text(row.grant_id) !== undefined ? [text(row.grant_id) as string] : []));
  };
}
