// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's ending of one grant, as the product's own route does it (adapter contract: route `grantEnd`). The suite
// sends the owner's credential and the grant id and nothing else; whether the token then stops working is read by the
// case from the product, never from this route's answer. A product that offers no erasure with the ending has no
// `grantErase` route, so an ending that asks for deletion is a missing input, not a verdict.

import { stop } from "../case-stop.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";
import { routeRefusal } from "./record-writes.ts";

export function kitEndGrant(run: KitRun): ((grantId: string, disposition: "keep" | "delete") => Promise<void>) | undefined {
  const { grantEnd } = run.parameters.routes ?? {};
  if (!grantEnd) {
    return undefined;
  }
  return async (grantId, disposition) => {
    if (disposition === "delete") {
      throw stop.control("grantErase", "A route that ends the grant and erases what the client holds (parameters.routes.grantErase)");
    }
    const context = routeContext(run);
    if (context.credentials.owner === undefined) {
      throw stop.control("identities.owner", "An owner credential, to end the grant");
    }
    const sent = await callRoute(grantEnd, { ...baseValues(run), grantId }, context);
    if (sent.reply.status < 200 || sent.reply.status >= 300) {
      throw routeRefusal("grantEnd", "grant ending route", sent.reply);
    }
  };
}
