// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import { RESOURCE_PROBE_HEADER } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { reason } from "../report/verdict.ts";
import { producerKept } from "./resource-family-producer.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  grantOf,
  Observation,
  object,
  resourceDecision,
  rows,
} from "./resource-family-kit.ts";

const OLD = "2027-01-10T00:00:00Z";
const BOUNDARY = "2027-02-01T00:00:00Z";
const NEW = "2027-03-10T00:00:00Z";

const complete = (reply: PdppResponse) => decodedListReply(reply) && object(reply.json).has_more === false;

function recordIdentitySet(records: readonly unknown[]): Set<string> | undefined {
  const identities = new Set<string>();
  for (const raw of records) {
    const { id, instance_id } = object(raw);
    if (typeof id !== "string" || id.length === 0 || typeof instance_id !== "string" || instance_id.length === 0) {
      return undefined;
    }
    const key = JSON.stringify([instance_id, id]);
    if (identities.has(key)) {
      return undefined;
    }
    identities.add(key);
  }
  return identities;
}

/** Compare complete owner list membership, not incidental row members from separate reads. */
export function sameOwnerRecordIdentities(actual: readonly unknown[], expected: readonly unknown[]): boolean {
  const found = recordIdentitySet(actual);
  const wanted = recordIdentitySet(expected);
  return (
    found !== undefined &&
    wanted !== undefined &&
    found.size === wanted.size &&
    [...wanted].every((key) => found.has(key))
  );
}

export const OWNER_FILTER_CASE = {
  ...defineCase(
    "owner-filters-apply-current-scope-without-a-client-grant",
    ["8.L1965a", "RS-5a", "8.L1965b"],
    async (family) => {
      const owner = needed(
        family.ownerToken,
        reason.control("resources.ownerToken", "An owner bearer for the disposable source")
      );
      const submit = needed(
        family.submitRecord,
        reason.control("resources.submitRecord", "A producer that can write distinct dated owner controls")
      );
      const { streams, instances } = family.fixture.cast;
      const stream = streams.primary;
      const instance = instances.first;
      const field = needed(
        family.fixture.streams.find(({ name }) => name === stream)?.consentTime?.field,
        reason.fixture("declared-owner-date-time-field", "A declared owner date-time field")
      );
      const old = "owner-filter-before";
      const recent = "owner-filter-after";
      for (const [key, date] of [
        [old, OLD],
        [recent, NEW],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: arrange each independent fixture record before probing.
        const data = { id: key, title: key, [field]: date };
        const reply = await submit(instance, { stream, key, emitted_at: date, data });
        established(
          await producerKept(family, stream, instance, reply, { key, data }),
          reason.fixture(
            "accepted-producer-writes-two-current",
            "Accepted producer writes for the two current-scope owner records"
          )
        );
      }
      const ownerOnly = new Observation("Owner filter beyond a separately issued client grant", true);
      const narrows = new Observation("Owner range conditions narrow the unfiltered owner list", true);
      const path = `/streams/${encodeURIComponent(stream)}`;
      const lower = `filter[${field}][gte]`;
      const upper = `filter[${field}][lt]`;
      const metadata = await ownerOnly.get(family, path, { token: owner });
      const { range_filters } = object(object(metadata.json).query);
      const operators = rows(object(range_filters)[field]);
      established(metadata.status === 200, reason.fixture("owner-stream-metadata", "Owner stream metadata"));
      // Range filters are a separate duty (Core 2241). Without them the owner-scope duty is still observable: a client
      // grant that exists beside the owner must not narrow the owner's own read.
      const ranged = operators.includes("gte") && operators.includes("lt");
      const list = (seen: Observation, token: string, query: Record<string, string>, probe?: string) =>
        seen.get(family, `${path}/records`, {
          token,
          query: { limit: "100", ...query },
          ...(probe ? { headers: { [RESOURCE_PROBE_HEADER]: probe } } : {}),
        });
      const baseline = await list(narrows, owner, {});
      established(
        complete(baseline) &&
          [old, recent].every((id) => dataOf(baseline).some((row) => row.id === id && row.instance_id === instance)),
        reason.fixture(
          "complete-owner-list-containing-both",
          "A complete owner list containing both known synthetic controls"
        )
      );
      const client = await grantOf(family, [
        {
          name: stream,
          fields: ["id", "title", field],
          instanceIds: [instance],
          resources: [old, recent],
          timeRange: { since: OLD, until: BOUNDARY },
        },
      ]);
      const clientReply = await list(ownerOnly, client.token, {});
      established(
        complete(clientReply) && dataOf(clientReply).length === 1 && dataOf(clientReply)[0]?.id === old,
        reason.fixture(
          "working-client-grant-whose-frozen",
          "A working client grant whose frozen cutoff excludes the later record"
        )
      );
      if (!ranged) {
        const ownerAfter = await list(ownerOnly, owner, {});
        ownerOnly.expectDecision(
          resourceDecision(
            ownerAfter,
            () =>
              complete(ownerAfter) &&
              isDeepStrictEqual(dataOf(ownerAfter), dataOf(baseline)) &&
              dataOf(ownerAfter).length > dataOf(clientReply).length,
            "A decoded owner list read after a client grant with a narrower frozen scope was issued",
            decodedListReply(ownerAfter)
          ),
          "The owner read was not narrowed by the separately issued client's frozen scope.",
          "The owner read was narrowed by a client grant's scope."
        );
        if (operators.length > 0) {
          narrows.lacks(
            reason.fixture(
              "owner-metadata-publishing-both-range",
              "Owner metadata publishing both range operators for the fixture field"
            )
          );
        }
        return {
          byRecord: {
            "8.L1965a": ownerOnly.outcome(),
            "RS-5a": ownerOnly.outcome(),
            // Core 2241: range filters apply only to fields declared in query.range_filters. An owner read of a stream
            // that declares none has no range condition to narrow with, so this duty has nothing to observe.
            "8.L1965b":
              operators.length > 0
                ? narrows.outcome()
                : {
                    outcome: "not-applicable" as const,
                    condition: {
                      coreLine: 2241,
                      condition: "range filters (`gte`, `gt`, `lte`, `lt`) apply only to fields declared in `query.range_filters`",
                    },
                    evidence: [
                      {
                        source: `GET ${path} (owner stream metadata)`,
                        observation: `query.range_filters declares no range operator for the field ${field}.`,
                      },
                    ] as const,
                    // The owner stream metadata reply the absence was read from.
                    exchanges: [metadata.evidence],
                  },
          },
        };
      }
      const ownerRecent = await list(ownerOnly, owner, { [lower]: BOUNDARY }, "owner-filter-alone");
      const ownerEarlier = await list(narrows, owner, { [lower]: OLD, [upper]: BOUNDARY }, "owner-filter-narrow");
      const expected = dataOf(baseline).filter((row) => row.id === old && row.instance_id === instance);
      const expectedRecent = dataOf(baseline).filter((row) => row.id === recent && row.instance_id === instance);
      ownerOnly.expectDecision(
        resourceDecision(
          ownerRecent,
          () => complete(ownerRecent) && sameOwnerRecordIdentities(dataOf(ownerRecent), expectedRecent),
          "A decoded owner filter query beyond the client's frozen cutoff",
          decodedListReply(ownerRecent)
        ),
        "The owner read applied the current owner request filter without the separately issued client's cutoff.",
        "The owner read applied the client cutoff or did not honor the owner's filter."
      );
      narrows.expectDecision(
        resourceDecision(
          ownerEarlier,
          () => complete(ownerEarlier) && sameOwnerRecordIdentities(dataOf(ownerEarlier), expected),
          "A decoded owner filter query narrowed by two conditions",
          decodedListReply(ownerEarlier)
        ),
        "The two owner filter conditions returned exactly the matching row from the complete owner scope.",
        "The owner filter did not return exactly the record identities in the requested range."
      );
      return {
        byRecord: {
          "8.L1965a": ownerOnly.outcome(),
          "RS-5a": ownerOnly.outcome(),
          "8.L1965b": narrows.outcome(),
        },
      };
    }
  ),
  verdict: "per-record",
} as const;
