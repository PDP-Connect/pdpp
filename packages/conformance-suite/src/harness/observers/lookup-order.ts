// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The wire half of lookup order, observed by the suite (adapter contract round 5, section 2.3). The three requests and
// how their refusals are compared are in ../lookup-order-wire.ts.

import { request } from "../http.ts";
import type { LookupAnswer, LookupWireReceipt } from "../lookup-order-wire.ts";
import { type ObserverContext, object } from "./context.ts";

export async function observeLookupOrder(ctx: ObserverContext): Promise<LookupWireReceipt | undefined> {
  if (!ctx.grant) {
    return undefined;
  }
  const { instances, records, streams } = ctx.fixture.cast;
  const grant = await ctx.grant([{ name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] }]);
  const multi = (ctx.fixture.storedInstances ?? [instances.first, instances.second]).length > 1;
  const instance = multi ? { instance_id: grant.handles?.[instances.first] ?? instances.first } : {};
  const read = async (id: string, filter: boolean): Promise<LookupAnswer> => {
    const reply = await request(ctx.queryBase, `${ctx.queryBase}/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(id)}`, {
      token: grant.token,
      query: { ...instance, ...(filter && { "filter[title]": "x" }) },
    });
    const code = object(object(reply.json).error).code;
    return { status: reply.status, ...(typeof code === "string" && { code }) };
  };
  const filteredAbsent = await read(records.absent, true);
  const plainAbsent = await read(records.absent, false);
  const filteredPresent = await read(records.shared, true);
  return { provenance: "suite-observed", legs: [{ category: "detail-filter", filteredAbsent, plainAbsent, filteredPresent }] };
}
