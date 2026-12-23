// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The ways an owner or operator ends a grant, through the product's own routes (adapter contract section 6.2:
// `grantEnd`, `grantErase`, `securityEnd`, and `ownerGrants` to list). The suite sends the credential of the actor the
// route table names and the values of the case, and returns the product's answer as it came. It never says an ending
// happened: a route that answers 200 and changes nothing is the product's answer, and the cases that use these members
// read Core afterwards (the token refused, the grant ended, the records gone) and decide from that.
//
// A route the kit does not declare gives no member, so the case that needs it keeps its not-run reason, naming the route.

import { randomUUID } from "node:crypto";
import { stop } from "../case-stop.ts";
import type { PdppResponse } from "../http.ts";
import { baseValues, defaultOwnerSourceValues, type KitRun, ownerLifecycleViewsOf, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteTemplate } from "../kit/route-template.ts";
import type { LifecycleDisposition } from "../lifecycle-deployment.ts";
import type { OwnerEndingScope, OwnerEndingSurface, OwnerHistoryView, OwnerLifecycleCapture } from "../owner-lifecycle.ts";
import { ProductAnswer } from "../product-answer.ts";
import { mintedOwner } from "./minted-owner.ts";
import { routeRefusal } from "./record-writes.ts";

export interface KitOwnerEndings {
  /** The grants the owner has, as ids the product's own list route returned. */
  readonly grantIds?: () => Promise<readonly string[]>;
  /** An owner's ending of named grants, by route, as a programmatic surface. */
  readonly programmatic?: OwnerEndingSurface;
  /** The owner's review of one grant's ending (the `ownerOffer` route) and its confirmation on `grantsEnd`, as the interactive surface. */
  readonly interactive?: OwnerEndingSurface;
  /** The surface a declared interface of this kind of use drives (`revoke`, `decommission`, `account`), when the kit declares its routes. */
  readonly driven?: (use: string, endpoint?: string) => OwnerEndingSurface | undefined;
  /** The decoders the kit declared for the owner's own views (data the suite applies to answers it captured itself). */
  readonly ownerLifecycleView?: OwnerLifecycleCapture["ownerLifecycleView"];
  /** The owner's views that the grant list route serves (`erasure`, `security`, `unrequested`): the exact reply of that route. */
  readonly view?: (view: Exclude<OwnerHistoryView, "ending">, grantId?: string) => Promise<PdppResponse>;
  /** The operator's security ending of one grant, with the reason the case supplies. */
  readonly securityEnd?: (grantId: string, reason: string) => Promise<PdppResponse>;
}

/**
 * An ending of a whole client names every grant of that client whose held data may remain, including ones that already
 * ended: the owner's review lists them with effect "record" and asks for a choice on each again. A case that ends its own
 * grants on a client other cases' grants were already ended on sends "keep" for those earlier ones, the choice they already
 * have; the case's own choices win, and a missing or invalid one still reaches the product.
 */
async function withEarlierEndingsKept(
  offer: (() => Promise<PdppResponse>) | undefined,
  choices: Readonly<Record<string, LifecycleDisposition>>
): Promise<Readonly<Record<string, LifecycleDisposition>>> {
  if (!offer) return choices;
  const reply = await offer();
  // Proceeding without the read would let the product refuse the earlier grants' missing choices, which looks like a refusal of this case's own.
  const rows = reply.status === 200 && typeof reply.json === "object" && reply.json !== null ? (reply.json as { grants?: unknown }).grants : undefined;
  if (!Array.isArray(rows)) throw stop.fixture("owner-ending-scope", "The owner's own read of the client's grants before an ending (an answer listing them)");
  const recorded = rows.flatMap((row) => {
    const { grant_id, grantId, effect } = (typeof row === "object" && row !== null ? row : {}) as Record<string, unknown>;
    const id = typeof grant_id === "string" ? grant_id : typeof grantId === "string" ? grantId : undefined;
    return effect === "record" && id !== undefined ? [id] : [];
  });
  return { ...Object.fromEntries(recorded.map((id) => [id, "keep" as const])), ...choices };
}

/** Members that need the owner to be listed or reviewed on a page have no route form; they are not built here. */
export function ownerEndingsFromKit(run: KitRun): KitOwnerEndings {
  const { ownerGrants, ownerOffer, ownerClientOffer, ownerDecommission, ownerRevoke, ownerRevokeNoChoice, decommissionConfirm, accountEnd, grantEnd, grantsEnd, grantErase, ownerClientEnd, securityEnd } = run.parameters.routes ?? {};
  const send = async (route: RouteTemplate, values: Readonly<Record<string, unknown>>) => {
    const all = { ...baseValues(run), ...defaultOwnerSourceValues(run), ...values };
    const context = routeContext(run);
    const first = (await callRoute(route, all, context)).reply;
    // A product whose own owner credential proves the owner only answers an owner route with 401: ask again under the
    // credential it mints for the source (`ownerTokenMint`).
    const underCredential = async (credential: string) => (await callRoute(route, all, { ...context, credentials: { ...context.credentials, owner: credential } })).reply;
    let answer = first;
    if (first.status === 401) {
      const minted = mintedOwner(run, context, all);
      if (!minted) return first;
      answer = await underCredential(await minted.reader());
    }
    if (answer.status !== 403 && answer.status !== 404) return answer;
    // A product that scopes the owner's credential per source answers 403 or 404 for a grant of another source: ask
    // under the credential minted for each source the kit names, until one is not refused that way.
    for (const sourceAlias of new Set(Object.values(run.parameters.sourceAliases ?? {}))) {
      const minted = mintedOwner(run, context, { ...all, sourceAlias });
      if (!minted) return answer;
      let reply: PdppResponse;
      try {
        reply = await underCredential(await minted.reader());
      } catch {
        continue;
      }
      if (reply.status !== 403 && reply.status !== 404) return reply;
    }
    return answer;
  };
  /**
   * A read whose rows a whole-server action must match. The owner's own credential may prove the owner only (401), and
   * one minted for a source shows that source's grants only, so the read is made under each source's and all are given.
   */
  const sendForEverySource = async (route: RouteTemplate): Promise<readonly PdppResponse[]> => {
    const all = { ...baseValues(run), ...defaultOwnerSourceValues(run) };
    const context = routeContext(run);
    const own = (await callRoute(route, all, context)).reply;
    if (own.status !== 401) return [own];
    const replies: PdppResponse[] = [];
    for (const sourceAlias of new Set([all.sourceAlias, ...Object.values(run.parameters.sourceAliases ?? {})])) {
      const minted = mintedOwner(run, context, { ...all, sourceAlias });
      if (!minted) return [own];
      let credential: string;
      try {
        credential = await minted.reader();
      } catch (error) {
        // A source the product does not hold gives no credential, and it has no grants to list. Any other fault stops the read.
        if (!(error instanceof ProductAnswer)) throw error;
        continue;
      }
      replies.push((await callRoute(route, all, { ...context, credentials: { ...context.credentials, owner: credential } })).reply);
    }
    return replies.length > 0 ? replies : [own];
  };
  const views = ownerLifecycleViewsOf(run);
  const listOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null) : []);
  /** The grants an ending of this scope acts on, as the owner's own review lists them (`effect`: end, or record for one that already ended). */
  const grantsOf = async (scope: OwnerEndingScope): Promise<{ readonly id: string; readonly effect: unknown }[]> => {
    if ("grantId" in scope) return [{ id: scope.grantId, effect: "end" }];
    if (!ownerClientOffer) throw stop.control("ownerClientOffer", "A route by which the owner reviews ending every grant they gave one client (parameters.routes.ownerClientOffer)");
    const reply = await send(ownerClientOffer, { client: { id: scope.clientId } });
    if (reply.status !== 200) throw stop.fixture("owner-ending-scope", "The owner's own read of the grants an ending acts on (parameters.routes.ownerClientOffer)");
    return listOf((reply.json as { grants?: unknown } | null)?.grants).map((row) => ({ id: String(row.grant_id), effect: row.effect }));
  };
  const isChoice = (value: unknown): value is LifecycleDisposition => value === "keep" || value === "delete";
  const declared = run.parameters.ownerEndings;
  const driven = (use: string, endpoint?: string): OwnerEndingSurface | undefined => {
    const entry = declared?.interfaces.find((item) => item.use === use);
    if (!entry) return undefined;
    const base = { kind: entry.kind, id: entry.id, ...(endpoint !== undefined && { endpoint }) };
    switch (use) {
      case "revoke":
        // One grant per request, each with its own choice. A scope with a grant that has no valid choice sends only the requests
        // for those grants (the missing or invalid value as given): sending the others would end them, and the case asks
        // whether a missing choice is refused. With grants lacking a choice the reply handed back is a 200 if any request was accepted (the product ended a grant with no choice), else the first refusal; otherwise the first that is not a 200, else the last.
        return !(ownerRevoke && ownerRevokeNoChoice) ? undefined : {
          ...base,
          submit: async (scope, choices) => {
            const grantIds = (await grantsOf(scope)).filter(({ effect }) => effect !== "record").map(({ id }) => id);
            if (grantIds.length === 0) throw stop.fixture("owner-ending-scope", "At least one grant the owner's review lists for the ending's scope");
            const lacking = grantIds.filter((id) => !isChoice(choices[id]));
            const replies: PdppResponse[] = [];
            for (const grantId of lacking.length > 0 ? lacking : grantIds) {
              const given = choices[grantId];
              replies.push(await send(given === undefined ? ownerRevokeNoChoice : ownerRevoke, given === undefined ? { grantId } : { grantId, disposition: given }));
            }
            if (lacking.length > 0) return replies.find(({ status }) => status === 200) ?? (replies[0] as PdppResponse);
            return replies.find(({ status }) => status !== 200) ?? (replies.at(-1) as PdppResponse);
          },
        };
      case "decommission":
        // Ends every active grant of the server, so the owner must decide each one. The scope is one client; the grants of every
        // other client are kept, so what is judged is whether the scope's grants without a choice are refused.
        return !(decommissionConfirm && ownerDecommission) ? undefined : {
          ...base,
          submit: async (scope, choices) => {
            const seen = await sendForEverySource(ownerDecommission);
            if (seen.some(({ status }) => status !== 200)) throw stop.fixture("owner-ending-scope", "The owner's own read of the grants a decommission would end (parameters.routes.ownerDecommission)");
            const inScope = (row: Record<string, unknown>) => ("grantId" in scope ? row.grant_id === scope.grantId : row.client_id === scope.clientId);
            const rows = seen.flatMap(({ json }) => listOf((json as { grants?: unknown } | null)?.grants));
            const others = Object.fromEntries(rows.filter((row) => !(inScope(row) || row.disposition)).map((row) => [String(row.grant_id), "keep"]));
            const reply = await send(decommissionConfirm, { dispositions: { ...others, ...choices } });
            // The confirmation covers the whole server, and the owner's read can show less than that. A refusal that names grants
            // the read did not show is about other clients' grants, so each of those is kept and the same choices are sent once
            // more. A grant of this scope is never given a choice the case did not make.
            const named = reply.status === 200 ? undefined : (reply.json as { missing?: unknown } | null)?.missing;
            const lacking = Array.isArray(named) ? named.filter((id): id is string => typeof id === "string" && !(id in others) && !(id in choices)) : [];
            if (lacking.length === 0) return reply;
            const own = new Set([...rows.filter(inScope).map((row) => String(row.grant_id)), ...(await grantsOf(scope)).map(({ id }) => id)]);
            const unseen = lacking.filter((id) => !own.has(id));
            if (own.size === 0 || unseen.length === 0) return reply;
            return await send(decommissionConfirm, { dispositions: { ...Object.fromEntries(unseen.map((id) => [id, "keep"])), ...others, ...choices } });
          },
        };
      case "account":
        // The owner app's own ending route: the choices go to the server unchanged, and the app refuses what it cannot forward.
        return accountEnd && {
          ...base,
          submit: async (scope, choices) => {
            const earlier = "clientId" in scope ? (await grantsOf(scope)).filter(({ effect }) => effect === "record").map(({ id }) => id) : [];
            const dispositions = { ...Object.fromEntries(earlier.map((id) => [id, "keep"])), ...choices };
            const actionId = `act_${randomUUID()}`;
            return await send(accountEnd, "grantId" in scope ? { action: "revoke", grantIds: [scope.grantId], actionId, dispositions } : { action: "disconnect_client", client: { id: scope.clientId }, actionId, dispositions });
          },
        };
      default:
        return undefined;
    }
  };
  return {
    driven,
    ...(views.length > 0 && { ownerLifecycleView: views }),
    ...((ownerGrants || ownerOffer || ownerDecommission) && {
      view: async (view: Exclude<OwnerHistoryView, "ending">, grantId?: string) => {
        // The owner's grant list shows each grant's erasure stages, an ended grant, its ending and why. The offer of a
        // disposition for one grant and the decommission review are the owner's own reads, each on a route of its own.
        const [routeName, route] = view === "offer" ? (["ownerOffer", ownerOffer] as const) : view === "decommission" ? (["ownerDecommission", ownerDecommission] as const) : (["ownerGrants", ownerGrants] as const);
        if (!route) {
          throw stop.control(`tokens.openOwnerLifecycle.ownerHistory.view.${view}`, `The owner's ${view} display, which the kit's routes do not serve (parameters.routes.${routeName})`);
        }
        if (view === "offer" && grantId === undefined) {
          throw stop.control("tokens.openOwnerLifecycle.ownerHistory.view.offer", "The grant whose offer is read: a review of the choice is for one grant");
        }
        return await send(route, grantId === undefined ? {} : { grantId });
      },
    }),
    ...(ownerGrants && {
      grantIds: async () => {
        const sent = await callRoute(ownerGrants, { ...baseValues(run), ...defaultOwnerSourceValues(run) }, routeContext(run));
        if (sent.reply.status < 200 || sent.reply.status >= 300) {
          throw routeRefusal("ownerGrants", "owner grant list route", sent.reply);
        }
        const ids = sent.returned.grantIds;
        return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
      },
    }),
    ...((grantEnd || ownerClientEnd) && {
      programmatic: {
        kind: "programmatic" as const,
        submit: async (scope: OwnerEndingScope, choices: Readonly<Record<string, LifecycleDisposition>>) => {
          if (!("grantId" in scope)) {
            if (!ownerClientEnd) {
              throw stop.control("ownerClientEnd", "A route by which the owner ends every grant they gave one client (parameters.routes.ownerClientEnd)");
            }
            // The case's per-grant choices go to the route as `{dispositions}`; a route that does not name them sends none.
            return await send(ownerClientEnd, { client: { id: scope.clientId }, dispositions: await withEarlierEndingsKept(ownerClientOffer && (() => send(ownerClientOffer, { client: { id: scope.clientId } })), choices) });
          }
          if (!grantEnd) {
            throw stop.control("grantEnd", "A route by which the owner ends one grant (parameters.routes.grantEnd)");
          }
          // The choice for the grant in scope picks the route (an ending that keeps, or one that erases). A missing or invalid
          // choice has no route to go by, so the suite does not make one up: the case that sends one stays not-run.
          const choice = choices[scope.grantId];
          if (choice !== "keep" && choice !== "delete") {
            throw stop.control("grantEnd.disposition", "A way to send an ending with no keep or delete choice, which a route per choice cannot carry");
          }
          if (choice === "delete" && !grantErase) {
            throw stop.control("grantErase", "A route that ends the grant and erases what the client holds (parameters.routes.grantErase)");
          }
          return await send(choice === "delete" ? (grantErase as RouteTemplate) : grantEnd, { grantId: scope.grantId, advance: false });
        },
      } satisfies OwnerEndingSurface,
    }),
    ...(((grantsEnd && ownerOffer) || (ownerClientEnd && ownerClientOffer)) && {
      interactive: {
        kind: "interactive" as const,
        review: async (scope: OwnerEndingScope) => {
          if (!("grantId" in scope)) {
            if (!ownerClientOffer) {
              throw stop.control("ownerClientOffer", "A route by which the owner reviews ending every grant they gave one client (parameters.routes.ownerClientOffer)");
            }
            return await send(ownerClientOffer, { client: { id: scope.clientId } });
          }
          if (!ownerOffer) {
            throw stop.control("ownerOffer", "A route by which the owner reviews ending one grant (parameters.routes.ownerOffer)");
          }
          return await send(ownerOffer, { grantId: scope.grantId });
        },
        submit: async (scope: OwnerEndingScope, choices: Readonly<Record<string, LifecycleDisposition>>) => {
          if (!("grantId" in scope)) {
            if (!ownerClientEnd) {
              throw stop.control("ownerClientEnd", "A route by which the owner ends every grant they gave one client (parameters.routes.ownerClientEnd)");
            }
            return await send(ownerClientEnd, { client: { id: scope.clientId }, dispositions: await withEarlierEndingsKept(ownerClientOffer && (() => send(ownerClientOffer, { client: { id: scope.clientId } })), choices) });
          }
          if (!grantsEnd) {
            throw stop.control("grantsEnd", "A route that ends grants with one disposition (parameters.routes.grantsEnd)");
          }
          const choice = choices[scope.grantId];
          // A missing or invalid choice goes as the per-grant `{dispositions}` the case gave, so the product is asked whether it refuses it.
          if (choice !== "keep" && choice !== "delete") {
            return await send(grantsEnd, { grantId: scope.grantId, grantIds: [scope.grantId], dispositions: choices });
          }
          return await send(grantsEnd, { grantId: scope.grantId, grantIds: [scope.grantId], disposition: choice, dispositions: { [scope.grantId]: choice } });
        },
      } satisfies OwnerEndingSurface,
    }),
    ...(securityEnd && { securityEnd: (grantId: string, reason: string) => send(securityEnd, { grantId, reason }) }),
  };
}
