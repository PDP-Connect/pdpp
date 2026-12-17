// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Ask the product to end or erase a grant through its configured owner route.
// A successful route reply is not evidence that access or held data is gone:
// the conformance case still checks the product's follow-through independently.

import { stop } from "../case-stop.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";
import { routeRefusal } from "./record-writes.ts";

export function kitEndGrant(run: KitRun): ((grantId: string, disposition: "keep" | "delete") => Promise<void>) | undefined {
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
    const context = routeContext(run);
    if (context.credentials.owner === undefined) {
      throw stop.control("identities.owner", "An owner credential, to end the grant");
    }
    const values = { ...baseValues(run), grantId };
    const sent = await callRoute(route, erase ? { ...values, timing: "now", advance: false } : values, context);
    if (sent.reply.status < 200 || sent.reply.status >= 300) {
      throw routeRefusal(member, erase ? "grant erasure route" : "grant ending route", sent.reply);
    }
  };
}
