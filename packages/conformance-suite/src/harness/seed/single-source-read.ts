// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An owner with exactly one instance of a stream, for a product whose owner credential covers every source: the kit's
// other source, which the suite holds one connection of (`sourceAliases`, `connectionAliases`, `seed.foreign`). The
// suite writes the record through the kit's ingest route and reads it with the owner's own credential. The member is
// offered only when the product's freshness array for the stream, which lists every instance in scope, names one.

import type { TargetAdapter } from "../adapter.ts";
import { request } from "../http.ts";
import { baseValues, connectionOf, type KitRun, ownerReadScopeOf, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import { FOREIGN_SOURCE } from "./flip-res-foreign-source.ts";

type Fixture = Awaited<ReturnType<NonNullable<TargetAdapter["singleInstanceOwnerReadFixture"]>>>;

const object = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export async function otherSourceSingleRead(options: {
  readonly run: KitRun;
  readonly queryBase: string;
  readonly session?: () => Promise<RouteContext["session"]>;
}): Promise<Fixture> {
  const { run, queryBase, session } = options;
  const ingest = run.parameters.routes?.ingest;
  const record = (run.parameters.seed as { readonly foreign?: { readonly stream: string; readonly id: string; readonly data: Record<string, unknown> } } | undefined)?.foreign;
  const alias = run.parameters.sourceAliases?.[FOREIGN_SOURCE];
  const handle = connectionOf(run, FOREIGN_SOURCE, "suite-alternate-source-connection");
  if (!(ingest && record && alias && handle)) return null;
  const context = routeContext(run, await session?.());
  const token = context.credentials.owner;
  if (!token) return null;
  const values = { ...baseValues(run), source: FOREIGN_SOURCE, sourceAlias: alias, instance: handle, instanceId: handle };
  const sent = await callRoute(
    ingest,
    { ...values, stream: record.stream, records: [{ id: record.id, key: record.id, emittedAt: "2026-03-01T00:00:00Z", data: record.data }] },
    context
  );
  if (sent.reply.status < 200 || sent.reply.status >= 300) return null;
  const scope = ownerReadScopeOf(run, FOREIGN_SOURCE, alias);
  const streamUrl = `${queryBase}/streams/${encodeURIComponent(record.stream)}`;
  const metadata = await request(queryBase, streamUrl, { token, query: scope });
  const freshness = object(metadata.json).freshness;
  if (metadata.status !== 200 || !Array.isArray(freshness) || freshness.length !== 1) return null;
  const instanceId = object(freshness[0]).instance_id;
  if (typeof instanceId !== "string") return null;
  return { expectedData: record.data, id: record.id, instanceId, query: scope, stream: record.stream, token };
}
