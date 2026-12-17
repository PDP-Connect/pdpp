// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { stop } from "../case-stop.ts";
import { request } from "../http.ts";
import { baseValues, type KitRun, ownerReadScopeOf, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import type { FixtureSemantics, RecordOperatorFixture } from "../record-operator-fixture.ts";
import { mintedOwner } from "./minted-owner.ts";
import { recordReceipt, routeRefusal } from "./record-writes.ts";

export interface RecordOperatorBinding {
  readonly source: string;
  readonly streams: Readonly<Record<FixtureSemantics, string>>;
  /** The producer's flag on an unchanged append-only write that conflicts with a stored record. */
  readonly conflictFlag: string;
}

/** Open one new instance of a boot-declared producer stream. The cases confirm that it begins empty through Core. */
export async function openRecordOperator(options: {
  readonly queryBase: string;
  readonly run: KitRun;
  readonly semantics: FixtureSemantics;
  readonly session?: RouteContext["session"];
}): Promise<RecordOperatorFixture | null> {
  const { queryBase, run, semantics, session } = options;
  const binding = run.parameters.seed?.recordOperator;
  const ingest = run.parameters.routes?.ingest;
  if (!(binding && ingest)) return null;
  const source = binding.source;
  const sourceAlias = run.parameters.sourceAliases?.[source] ?? source;
  const values = { ...baseValues(run), source, sourceAlias };
  const owner = mintedOwner(run, routeContext(run, session), values);
  if (!owner) return null;
  const instance = `${run.parameters.passive?.instanceIdPrefix ?? ""}${randomUUID()}`;
  const ownerToken = await owner.instanceReader(instance);
  const stream = binding.streams[semantics];
  const ownerQuery = ownerReadScopeOf(run, source, sourceAlias);
  const metadataUrl = `${queryBase}/streams/${encodeURIComponent(stream)}`;
  const published = await request(queryBase, metadataUrl, { token: ownerToken, query: ownerQuery });
  if (published.status !== 200) throw routeRefusal("ownerRead", "owner read of the disposable stream", published);
  const metadata = published.json as { readonly semantics?: unknown } | undefined;
  if (metadata?.semantics !== semantics) {
    throw stop.fixture("record-operator-semantics", "The owner's stream metadata did not confirm the requested producer semantics");
  }

  return {
    instanceId: instance,
    ownerQuery,
    ownerToken,
    stream,
    write: async (record) => {
      const row = { key: record.key, emittedAt: record.emitted_at, op: record.op, data: record.data };
      const sent = await callRoute(
        ingest,
        { ...values, instance, instanceId: instance, stream: record.stream, record: row, records: [row] },
        await owner.writer(instance)
      );
      if (sent.reply.status < 200 || sent.reply.status >= 300) {
        throw routeRefusal("ingest", "disposable record ingest route", sent.reply);
      }
      const counts = recordReceipt(sent.returned);
      if (counts.accepted === 1 && counts.rejected === 0 && counts.unchanged === 0) return "accepted";
      if (counts.accepted === 0 && counts.rejected === 1 && counts.unchanged === 0) return "rejected";
      if (counts.accepted === 0 && counts.rejected === 0 && counts.unchanged === 1) {
        const flag = sent.returned.recordFlag;
        if (flag === binding.conflictFlag) return "conflict";
        if (flag === undefined) return "duplicate";
      }
      throw stop.fixture("producer-receipt", "The product did not supply one recognized outcome for the submitted record");
    },
  };
}
