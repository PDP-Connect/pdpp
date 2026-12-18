// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner lifecycle fixture of the token family, for a kit: the run's lifecycle fixture (a disposable instance the run
// crashes, restarts and moves the clock of) plus the owner's history members the kit's routes serve. Each member is the
// product's own answer to a request the suite sent; the suite never rebuilds one reply from another. A member the kit's
// routes cannot serve stops the case that needs it, naming the member, so the case stays `not-run` with that reason.

import { randomBytes } from "node:crypto";
import { stop } from "../case-stop.ts";
import { requestCore } from "../http.ts";
import { baseValues, type KitRun, ownerLifecycleViewsOf } from "../kit/kit-config.ts";
import { expandAddress, type RouteTemplate } from "../kit/route-template.ts";
import { requestUrlOnWire } from "../http.ts";
import type { LifecycleFixture, LifecycleOwnerView } from "../lifecycle-deployment.ts";
import { declarationFor, decodeOwnerView } from "../owner-view-decoder.ts";
import type { OwnerHistoryView, OwnerLifecycleFixture, OwnerLifecycleHistory } from "../owner-lifecycle.ts";
import { ownerEndingsFromKit } from "../seed/owner-ending-routes.ts";
import { DEFAULT_NAMES } from "../standins/resources-data.ts";
import { clientRevocation } from "./flip-life-members.ts";

export interface OwnerLifecycleParts {
  readonly metadataUrl: string;
  /** The resource server's records base (`.../v1`), where an ordinary read goes. */
  readonly queryBase: string;
  /** A client's recovery with its token endpoint reply captured, when the token family can run one (flip-life-recovery.ts). */
  readonly recoverWithCapture?: OwnerLifecycleFixture["recoverWithCapture"];
  readonly run: KitRun;
  /** The ids of the run's two client apps, as the journey presents them (a client registered by metadata document has no id in the kit). */
  readonly clients?: readonly [string, string];
}

const control = (member: string, text: string) => stop.control(`tokens.openOwnerLifecycle.ownerHistory.${member}`, text);

/** A route's address on the product's bases, with no query: the exact URL a capture of that route is bound to. */
function endpointOf(run: KitRun, route: RouteTemplate | undefined): string | undefined {
  if (!route) {
    return undefined;
  }
  try {
    const url = new URL(expandAddress(route.url, baseValues(run), run.secrets));
    return `${url.origin}${url.pathname}`;
  } catch {
    return undefined;
  }
}

/**
 * The owner's history members that the kit's routes and the ordinary protocol can serve. What no route serves (the stored
 * instruction and report ledger, history currency, an introspection with the resource server's credential) is left to stop
 * the case that asks for it, naming the member.
 */
export function ownerHistoryFromKit(parts: OwnerLifecycleParts, fixture: Pick<LifecycleFixture, "disableToken">): OwnerLifecycleHistory {
  const { run } = parts;
  const endings = ownerEndingsFromKit(run);
  const routes = run.parameters.routes ?? {};
  const stream = DEFAULT_NAMES.streams.primary;
  const read: OwnerLifecycleHistory["read"] = (grant) =>
    requestCore(parts.queryBase, `${parts.queryBase}/streams/${encodeURIComponent(stream)}/records`, { token: grant.accessToken, query: { limit: "1" } });
  const listing = endpointOf(run, routes.ownerGrants);
  const endpoints: Partial<Record<keyof NonNullable<OwnerLifecycleHistory["captures"]>["endpoints"], string | undefined>> = {
    read: `${parts.queryBase}/streams/${encodeURIComponent(stream)}/records`,
    // The owner's grant list shows each grant's erasure stages, an ended grant, its ending and why.
    erasure: listing,
    security: listing,
    unrequested: listing,
    decommission: endpointOf(run, routes.ownerDecommission) ?? endpointOf(run, routes.decommission),
    offer: endpointOf(run, routes.ownerOffer),
    securityEnd: endpointOf(run, routes.securityEnd),
  };
  const views = endings.ownerLifecycleView;
  const clients = registeredClients(run) ?? (parts.clients && parts.clients[0] !== parts.clients[1] ? parts.clients : undefined);
  return {
    ...(clients && { clients }),
    captures: {
      endpoints: Object.fromEntries(Object.entries(endpoints).filter(([, url]) => url !== undefined)) as Record<string, string>,
      ...(views && { ownerLifecycleView: views }),
    },
    endingSurfaces: endings.programmatic ? [endings.programmatic] : [],
    instruction: () => {
      throw control("instruction", "The stored instruction and report ledger as { grantId, instruction, firstReturnedAt, reports } from one configured route: the kit declares none");
    },
    read,
    securityEnd: (grantId, reason) => {
      if (!endings.securityEnd) {
        throw control("securityEnd", "A route by which the operator ends a grant for a security reason (parameters.routes.securityEnd)");
      }
      return endings.securityEnd(grantId, reason);
    },
    view: (view: Exclude<OwnerHistoryView, "ending">, grantId?: string) => {
      if (!endings.view) {
        throw control(`view.${view}`, `The owner's ${view} display, which the kit's routes do not serve (parameters.routes.ownerGrants)`);
      }
      return endings.view(view, grantId);
    },
    unknownToken: () => Promise.resolve(randomBytes(32).toString("base64url")),
    unrequestedEnd: (grant) => clientRevocation(run, parts.metadataUrl, grant.refreshToken ?? grant.accessToken, grant.refreshToken ? "refresh_token" : "access_token", grant.clientId),
    ...(fixture.disableToken && { disableLifecycle: fixture.disableToken }),
  };
}

/** The ids of the kit's two preregistered public clients (`client`, `client2`): the two separate clients one issuer holds. */
function registeredClients(run: KitRun): readonly [string, string] | undefined {
  const idOf = (name: string) => run.parameters.clients?.find((client) => client.name === name && client.registration === "preregistered")?.clientId;
  const [first, second] = [idOf("client"), idOf("client2")];
  return first !== undefined && second !== undefined && first !== second ? [first, second] : undefined;
}

type ReviewRow = LifecycleOwnerView["grants"][number];

export const textOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
export const instantOf = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? undefined : parsed;
};

/** Core names the stages, not their spelling: the same words joined by "_" or "-". Any other word is no stage. */
export function stageOf(value: unknown): ReviewRow["stage"] | undefined {
  switch (typeof value === "string" ? value.replaceAll("_", "-") : value) {
    case "requested":
    case "recorded":
      return "recorded";
    case "receipt reported":
    case "receipt-reported":
      return "receipt-reported";
    case "completion reported":
    case "completion-reported":
    case "completed":
      return "completed";
    case "exception reported":
    case "exception-reported":
    case "retained":
      return "retained";
    case "offered":
    case "sent":
    case "pending":
      return value as ReviewRow["stage"];
    default:
      return undefined;
  }
}

/** One decoded owner row in the lifecycle fixture's own words. Only what the product's answer carried is set. */
function reviewRowOf(raw: Readonly<Record<string, unknown>>): ReviewRow | undefined {
  const grantId = textOf(raw.grantId);
  if (grantId === undefined) {
    return undefined;
  }
  const stage = stageOf(raw.stage);
  const effect = raw.effect === "end-grant" ? "end" : raw.effect === "record-disposition" ? "record" : undefined;
  const receipt = instantOf(raw.receipt);
  const deletionDate = instantOf(raw.deletionDate);
  const selected = textOf(raw.selected);
  const reason = textOf(raw.reason);
  const retainedUntil = textOf(raw.retainedUntil);
  const deliveryWarning = textOf(raw.deliveryWarning);
  return {
    grantId,
    choices: Array.isArray(raw.choices) ? raw.choices.filter((choice): choice is string => typeof choice === "string") : [],
    ...(selected !== undefined && { selected }),
    ...(reason !== undefined && { reason }),
    ...(effect && { effect }),
    ...(stage && { stage }),
    ...(receipt !== undefined && { receipt }),
    ...(retainedUntil !== undefined && { retainedUntil }),
    ...(deletionDate !== undefined && { deletionDate }),
    ...(deliveryWarning !== undefined && { deliveryWarning }),
  };
}

/**
 * The owner's review of grants as the product's grant list shows it, read through the kit's `ownerGrants` route and the
 * kit's own decoder for that answer (data, never code). An answer with no declared decoder and not the built-in shape, or
 * with a declared fact missing, stops the case naming the decoder: the suite reads no fact the kit did not say where to find.
 * The review a person reaches on a page (a disconnect or narrowing choice) has no route form and is not built here.
 */
export function ownerReviewFromKit(parts: Pick<OwnerLifecycleParts, "run">): NonNullable<LifecycleFixture["ownerReview"]> | undefined {
  const { run } = parts;
  const read = ownerRowsFromKit(run);
  if (!read) {
    return undefined;
  }
  return async (action, grantIds) => {
    if (action !== "erasure" && action !== "security" && action !== "ending" && action !== "decommission") {
      throw stop.control("lifecycleDeployment.open.ownerReview", `The owner's ${action} review, which is a page the kit's routes do not serve`);
    }
    const rows = (await read(action === "security" ? "security" : action === "decommission" ? "decommission" : "erasure"))
      .map((row) => reviewRowOf(row))
      .filter((row): row is ReviewRow => row !== undefined && grantIds.includes(row.grantId));
    return { grants: rows };
  };
}

/**
 * The owner's grant rows as the kit's own decoder reads them, every declared fact kept under its own name. The decoder is
 * data the kit declares; a fact it does not name is not read. Undefined when the kit has no route for the owner's grant list.
 */
export function ownerRowsFromKit(run: KitRun): ((view: "erasure" | "security" | "decommission") => Promise<readonly Readonly<Record<string, unknown>>[]>) | undefined {
  const view = ownerEndingsFromKit(run).view;
  if (!view) {
    return undefined;
  }
  return async (which) => {
    const reply = await view(which);
    if (reply.status !== 200) {
      throw stop.control("lifecycleDeployment.open.ownerReview", `The owner's grant list answered ${reply.status}, so there is nothing to read the review from`);
    }
    const declaration = declarationFor(ownerLifecycleViewsOf(run), requestUrlOnWire(reply.evidence));
    const decoded = declaration ? decodeOwnerView(declaration, reply.json) : undefined;
    if (decoded && (decoded.invalidBinding || decoded.missing.length > 0)) {
      throw stop.control("ownerLifecycleView", `The kit's decoder for the owner's grant list found no ${decoded.invalidBinding ? "usable binding" : decoded.missing.join(", ")} in the answer`);
    }
    const body = decoded?.json ?? (typeof reply.json === "object" && reply.json !== null ? (reply.json as Record<string, unknown>) : {});
    if (!decoded && !Array.isArray(body.grants)) {
      throw stop.control("ownerLifecycleView", "A declared decoder (parameters.ownerLifecycleView) for the owner's grant list, whose answer is not the built-in { grants: [{ grantId, … }] } shape");
    }
    return (body.grants as readonly unknown[]).map((row) => (typeof row === "object" && row !== null ? (row as Record<string, unknown>) : {}));
  };
}

/** The run's lifecycle fixture with the owner's history the kit's routes serve. */
export function ownerLifecycleFromKit(fixture: LifecycleFixture & { readonly now: () => number }, parts: OwnerLifecycleParts): OwnerLifecycleFixture {
  const ownerReview = fixture.ownerReview ?? ownerReviewFromKit(parts);
  return { ...fixture, ...(ownerReview && { ownerReview }), ...(parts.recoverWithCapture && { recoverWithCapture: parts.recoverWithCapture }), ownerHistory: ownerHistoryFromKit(parts, fixture) };
}
