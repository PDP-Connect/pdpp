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
import { baseValues, type KitRun } from "../kit/kit-config.ts";
import { expandAddress, type RouteTemplate } from "../kit/route-template.ts";
import type { LifecycleFixture } from "../lifecycle-deployment.ts";
import type { OwnerHistoryView, OwnerLifecycleFixture, OwnerLifecycleHistory } from "../owner-lifecycle.ts";
import { ownerEndingsFromKit } from "../seed/owner-ending-routes.ts";
import { DEFAULT_NAMES } from "../standins/resources-data.ts";
import { clientRevocation } from "./flip-life-members.ts";

export interface OwnerLifecycleParts {
  readonly metadataUrl: string;
  /** The resource server's records base (`.../v1`), where an ordinary read goes. */
  readonly queryBase: string;
  readonly run: KitRun;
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
    requestCore(parts.queryBase, `/streams/${encodeURIComponent(stream)}/records`, { token: grant.accessToken, query: { limit: "1" } });
  const listing = endpointOf(run, routes.ownerGrants);
  const endpoints: Partial<Record<keyof NonNullable<OwnerLifecycleHistory["captures"]>["endpoints"], string | undefined>> = {
    read: `${parts.queryBase}/streams/${encodeURIComponent(stream)}/records`,
    // The owner's grant list shows each grant's erasure stages, an ended grant, its ending and why.
    erasure: listing,
    security: listing,
    unrequested: listing,
    decommission: endpointOf(run, routes.decommission),
    securityEnd: endpointOf(run, routes.securityEnd),
  };
  const views = endings.ownerLifecycleView;
  return {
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
    unrequestedEnd: (grant) => clientRevocation(run, parts.metadataUrl, grant.refreshToken ?? grant.accessToken, grant.refreshToken ? "refresh_token" : "access_token"),
    ...(fixture.disableToken && { disableLifecycle: fixture.disableToken }),
  };
}

/** The run's lifecycle fixture with the owner's history the kit's routes serve. */
export function ownerLifecycleFromKit(fixture: LifecycleFixture & { readonly now: () => number }, parts: OwnerLifecycleParts): OwnerLifecycleFixture {
  return { ...fixture, ownerHistory: ownerHistoryFromKit(parts, fixture) };
}
