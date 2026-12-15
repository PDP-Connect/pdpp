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

import { stop } from "../case-stop.ts";
import type { PdppResponse } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteTemplate } from "../kit/route-template.ts";
import type { LifecycleDisposition } from "../lifecycle-deployment.ts";
import type { OwnerEndingScope, OwnerEndingSurface } from "../owner-lifecycle.ts";
import { routeRefusal } from "./record-writes.ts";

export interface KitOwnerEndings {
  /** The grants the owner has, as ids the product's own list route returned. */
  readonly grantIds?: () => Promise<readonly string[]>;
  /** An owner's ending of named grants, by route, as a programmatic surface. */
  readonly programmatic?: OwnerEndingSurface;
  /** The operator's security ending of one grant, with the reason the case supplies. */
  readonly securityEnd?: (grantId: string, reason: string) => Promise<PdppResponse>;
}

/** Members that need the owner to be listed or reviewed on a page have no route form; they are not built here. */
export function ownerEndingsFromKit(run: KitRun): KitOwnerEndings {
  const { ownerGrants, grantEnd, grantErase, securityEnd } = run.parameters.routes ?? {};
  const send = async (route: RouteTemplate, values: Readonly<Record<string, unknown>>) =>
    (await callRoute(route, { ...baseValues(run), ...values }, routeContext(run))).reply;
  return {
    ...(ownerGrants && {
      grantIds: async () => {
        const sent = await callRoute(ownerGrants, baseValues(run), routeContext(run));
        if (sent.reply.status < 200 || sent.reply.status >= 300) {
          throw routeRefusal("ownerGrants", "owner grant list route", sent.reply);
        }
        const ids = sent.returned.grantIds;
        return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
      },
    }),
    ...(grantEnd && {
      programmatic: {
        kind: "programmatic" as const,
        submit: async (scope: OwnerEndingScope, choices: Readonly<Record<string, LifecycleDisposition>>) => {
          if (!("grantId" in scope)) {
            throw stop.control("clientEnd", "An owner's ending of every grant of one client: the route table gives that to the operator only, so the suite lists the owner's grants (route ownerGrants) and ends each");
          }
          // The choice for the grant in scope is sent as given; a grant with no choice is sent as keep, the plain ending.
          const choice = choices[scope.grantId] ?? "keep";
          if (choice === "delete" && !grantErase) {
            throw stop.control("grantErase", "A route that ends the grant and erases what the client holds (parameters.routes.grantErase)");
          }
          return await send(choice === "delete" ? (grantErase as RouteTemplate) : grantEnd, { grantId: scope.grantId });
        },
      } satisfies OwnerEndingSurface,
    }),
    ...(securityEnd && { securityEnd: (grantId: string, reason: string) => send(securityEnd, { grantId, reason }) }),
  };
}
