// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Ask the product to end or erase a grant through its configured owner route.
// A successful route reply is not evidence that access or held data is gone:
// the conformance case still checks the product's follow-through independently.

import { stop } from "../case-stop.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext, type TemplateValues } from "../kit/route-template.ts";
import { routeRefusal } from "./record-writes.ts";
import { mintSourceWideCredential } from "./source-connection.ts";

/**
 * `mintValues`: the seeded source's values (`source`, `sourceAlias`, `instance`) for the kit's `ownerTokenMint` route. A
 * product whose own owner credential is proof of the owner only refuses it on the ending routes (401); the route is then
 * sent once more under an owner credential the product minted, as the seed writes records under one.
 */
export function kitEndGrant(
  run: KitRun,
  mintValues?: () => Promise<TemplateValues>
): ((grantId: string, disposition: "keep" | "delete") => Promise<void>) | undefined {
  const { grantEnd, grantErase } = run.parameters.routes ?? {};
  if (!grantEnd && !grantErase) {
    return undefined;
  }
  return async (grantId, disposition) => {
    const erase = disposition === "delete";
    const member = erase ? "grantErase" : "grantEnd";
    const route = erase ? grantErase : grantEnd;
    if (!route) {
      throw erase
        ? stop.control("grantErase", "A route that ends the grant and erases what the client holds (parameters.routes.grantErase)")
        : stop.control("grantEnd", "A route that ends the grant without erasure (parameters.routes.grantEnd)");
    }
    // No generic 401 mint here: callRoute would mint for the default source, dropping the seeded connection, before
    // the seeded-source mint below can run. This route's replacement credential is the seeded one.
    const { mintOwnerToken: _mintOwnerToken, ...context } = routeContext(run);
    if (context.credentials.owner === undefined) {
      throw stop.control("identities.owner", "An owner credential, to end the grant");
    }
    const values = { ...baseValues(run), grantId, grantIds: [grantId] };
    const routeValues = erase ? { ...values, timing: "now", advance: false } : values;
    let sent = await callRoute(route, routeValues, context);
    const mint = run.parameters.routes?.ownerTokenMint;
    if (sent.reply.status === 401 && mint && mintValues) {
      // An ending names a grant, not a connection: the credential for the source alone serves when the one naming the seeded
      // connection is refused.
      const minted = await mintSourceWideCredential(mint, { ...baseValues(run), ...(await mintValues()) }, context);
      if ("token" in minted) {
        const { renew: _renew, ...unrenewed } = context;
        const owned: RouteContext = { ...unrenewed, credentials: { ...context.credentials, owner: minted.token } };
        sent = await callRoute(route, routeValues, owned);
      }
    }
    if (sent.reply.status < 200 || sent.reply.status >= 300) {
      throw routeRefusal(member, erase ? "grant erasure route" : "grant ending route", sent.reply);
    }
  };
}
