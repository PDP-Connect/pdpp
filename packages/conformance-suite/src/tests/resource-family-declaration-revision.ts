// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual as equal } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import type { ResourceGrant } from "../harness/families/resources.ts";
import { judgeMetadataRevision, withReviewReceipt } from "../harness/resource-review-receipts.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { producerKept } from "./resource-family-producer.ts";
import {
  dataOf,
  decodedListReply,
  decodedStreamListReply,
  defineCase,
  errorOf,
  grantOf,
  joinOutcomes,
  Observation,
  object,
  resourceDecision,
  rows,
  servedHandle,
} from "./resource-family-kit.ts";

const REVISION = { version: "2", field: "body" } as const;
const WINDOW = { since: "2026-03-01T00:00:00Z", until: "2026-04-01T00:00:00Z" };
const IN = "2026-03-09T00:00:00Z";
const OUT = "2026-06-09T00:00:00Z";

function grantTerms(issued: ResourceGrant, name: string) {
  const grant = object(issued.issuedGrant);
  const stream = rows(grant.streams)
    .map(object)
    .find((candidate) => candidate.name === name);
  return {
    bound: grant.grant_id === issued.grantId,
    source: object(grant.source).id,
    version: object(grant.source_declaration).version,
    time: object(stream?.time_constraint).field,
  };
}

function metadataProjection(reply: Parameters<typeof decodedListReply>[0], stream: string) {
  const { freshness: _freshness, availability: _availability, ...body } = object(reply.json);
  return reply.status === 200 &&
    body.object === "stream_metadata" &&
    body.name === stream &&
    Object.keys(object(object(body.schema).properties)).length > 0
    ? body
    : undefined;
}

function completeList(reply: Parameters<typeof decodedListReply>[0]) {
  return decodedListReply(reply) && object(reply.json).has_more === false;
}

/** Membership is only one leg of the old grant's frozen authority. */
export function frozenRevisionOutcome(
  roster: AssertionOutcome,
  recordRead: AssertionOutcome,
  frozenProjection: AssertionOutcome,
  listRead: AssertionOutcome
): AssertionOutcome {
  return joinOutcomes([roster, recordRead, frozenProjection, listRead]);
}

export const DECLARATION_REVISION_CASE = {
  ...defineCase(
    "issued-grant-outlives-source-declaration-update",
    ["7-1381-5", "8.L1969a", "8.L1969c", "5.10-9-rs", "8.L2110g", "RS-15b", "RS-15c"],
    async (family) => {
      const publish = needed(
        family.publishTimeRevision,
        reason.control(
          "resources.publishTimeRevision",
          "A fixture that can republish a source while its grants stay live"
        )
      );
      const submit = needed(
        family.submitRecord,
        reason.control("resources.submitRecord", "A fixture producer that can seed rows across two time fields")
      );
      const { streams, instances } = family.fixture.cast;
      const stream = streams.primary;
      const instance = instances.first;
      const original = "revision-grant-first";
      const later = "revision-grant-second";
      const ungranted = "revision-grant-outside";
      for (const row of [
        { instance, id: original, created_at: IN, body: OUT },
        { instance, id: later, created_at: OUT, body: IN },
        { instance, id: ungranted, created_at: IN, body: IN },
        { instance: instances.second, id: original, created_at: IN, body: IN },
      ]) {
        // biome-ignore lint/performance/noAwaitInLoops: seed each explicit witness through the producer.
        const data = { id: row.id, title: row.id, body: row.body, created_at: row.created_at };
        const result = await submit(row.instance, { stream, key: row.id, emitted_at: IN, data });
        established(
          await producerKept(family, stream, row.instance, result, { key: row.id, data }),
          reason.fixture("producer-accepted-revision-witness", "The producer accepted each revision witness")
        );
      }
      const path = `/streams/${encodeURIComponent(stream)}/records`;
      const selection = { name: stream, instanceIds: [instance], resources: [original, later], timeRange: WINDOW };
      const old = await grantOf(family, [{ ...selection, fields: ["id", "title", "created_at"] }]);
      const oldHandle = servedHandle(old, instance);
      const listing = new Observation("Old grant after publishing a different declaration", true);
      const detail = new Observation("Old grant detail after a new consent-time declaration", true);
      const roster = new Observation("Resource stream discovery under the old declaration stamp", true);
      const expansion = new Observation("Newly selectable field outside the old grant", true);
      const frozenMetadata = new Observation(
        "The same grant's stream metadata before and after a declaration change",
        true
      );
      const metadataPath = `/streams/${encodeURIComponent(stream)}`;
      const oldMetadata = await frozenMetadata.get(family, metadataPath, { token: old.token });
      const listOptions = { limit: "100" };
      const before = await listing.get(family, path, { token: old.token, query: listOptions });
      established(
        completeList(before) && dataOf(before).length === 1 && dataOf(before)[0]?.id === original,
        reason.fixture(
          "old-grant-initially-yields-only",
          "The old grant initially yields only its time-, instance-, and resource-bounded witness"
        )
      );
      await publish(REVISION);
      const current = await grantOf(family, [{ ...selection, fields: ["id", "body"] }]);
      const newList = await expansion.get(family, path, {
        token: current.token,
        query: { fields: "body", ...listOptions },
      });
      const oldTerms = grantTerms(old, stream);
      const currentTerms = grantTerms(current, stream);
      established(
        oldTerms.bound &&
          currentTerms.bound &&
          typeof oldTerms.source === "string" &&
          oldTerms.source === currentTerms.source &&
          oldTerms.version !== currentTerms.version &&
          currentTerms.version === REVISION.version &&
          oldTerms.time === "created_at" &&
          currentTerms.time === REVISION.field &&
          current.grantId !== old.grantId,
        reason.fixture(
          "two-actual-grants-stamped-different",
          "Two actual grants stamped at different revisions of the same source, with different frozen time fields"
        )
      );
      established(
        completeList(newList) &&
          dataOf(newList).length === 1 &&
          dataOf(newList)[0]?.id === later &&
          dataOf(newList)[0]?.instance_id === servedHandle(current, instance) &&
          object(dataOf(newList)[0]?.data).body === IN,
        reason.fixture(
          "changed-date-newly-selected-field",
          "A changed-date and newly selected field witness under the new grant"
        )
      );
      const currentMetadata = await frozenMetadata.get(family, metadataPath, { token: current.token });
      const repeatedMetadata = await frozenMetadata.get(family, metadataPath, { token: old.token });
      const prior = metadataProjection(oldMetadata, stream);
      const now = metadataProjection(currentMetadata, stream);
      const again = metadataProjection(repeatedMetadata, stream);
      if (prior && now && again && !equal(prior, now)) {
        frozenMetadata.expect(
          equal(prior, again),
          "The old grant's metadata projection stayed stable beside the new grant's different projection.",
          "The old grant's metadata projection changed after the source declaration changed.",
          [oldMetadata, currentMetadata, repeatedMetadata]
        );
      } else {
        frozenMetadata.unresolved(
          "Comparable old metadata before and after revision, beside a different new-grant projection"
        );
      }
      const oldList = await listing.get(family, path, { token: old.token, query: listOptions });
      const metadata = await roster.get(family, "/streams", { token: old.token });
      const oldDetail = await detail.get(family, `${path}/${encodeURIComponent(original)}`, {
        token: old.token,
        query: { instance_id: oldHandle },
      });
      const requested = await expansion.get(family, path, {
        token: old.token,
        query: { fields: "body", ...listOptions },
      });

      roster.expectDecision(
        resourceDecision(
          metadata,
          () => decodedStreamListReply(metadata) && dataOf(metadata).some(({ name }) => name === stream),
          "A decoded stream roster under the old issued grant",
          decodedStreamListReply(metadata)
        ),
        "The prior declaration stamp did not remove the stream the grant still names.",
        "The RS lost the granted stream when its old declaration stamp stopped being current."
      );
      const record = object(oldDetail.json);
      detail.expectDecision(
        resourceDecision(
          oldDetail,
          () => record.id === original && record.instance_id === oldHandle && object(record.data).created_at === IN,
          "A decoded detail reply under the old grant",
          record.object === "record"
        ),
        "The RS still read the record under the old grant's reviewed time criterion.",
        "The RS rejected an old-grant record admitted before the new declaration."
      );
      const [disclosed] = dataOf(oldList);
      const fields = object(disclosed?.data);
      listing.expectDecision(
        resourceDecision(
          oldList,
          () =>
            completeList(oldList) &&
            dataOf(oldList).length === 1 &&
            disclosed?.id === original &&
            disclosed.instance_id === oldHandle &&
            fields.title === original &&
            fields.created_at === IN &&
            Object.keys(fields).length === 3,
          "A decoded resource list under the old grant",
          decodedListReply(oldList)
        ),
        "The renewed declaration left the old grant's stream, instance, key, fields and time constraint intact.",
        "The old grant used changed declaration capabilities or returned data outside its frozen scope."
      );
      expansion.expectDecision(
        resourceDecision(
          requested,
          () =>
            requested.status === 403 &&
            errorOf(requested).code === "field_not_granted" &&
            errorOf(requested).param === "fields",
          "A decoded reply for the newly selectable field under the old grant",
          decodedListReply(requested)
        ),
        "The old grant could not read a field that only the newer grant allows.",
        "Current declaration capabilities widened what the old grant could read."
      );
      return {
        byRecord: {
          "7-1381-5": frozenRevisionOutcome(
            roster.outcome(), detail.outcome(), frozenMetadata.outcome(), listing.outcome()
          ),
          "8.L1969a": detail.outcome(),
          "8.L1969c": listing.outcome(),
          "5.10-9-rs": expansion.outcome(),
          // Core 2594: the client stream metadata does not surface a declaration change made after grant issuance.
          "RS-15b": frozenMetadata.outcome(),
          "RS-15c": frozenMetadata.outcome(),
          "8.L2110g": withReviewReceipt(
            frozenMetadata.sampledOutcome(
              "7-1381-5/issued-grant-outlives-source-declaration-update",
              "The same old grant's metadata projection before and after a changed consent-time declaration, alongside a distinct current-grant projection."
            ),
            judgeMetadataRevision(family.reviewReceipts?.metadataRevision)
          ),
        },
      };
    }
  ),
  verdict: "per-record",
} as const;
