// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { RESOURCE_SCOPE_PROBE_LIMITS as LIMIT } from "../harness/families/resources.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  grantOf,
  grantsOf,
  Observation,
  resourceDecision,
  servedHandle,
} from "./resource-family-kit.ts";

const perStream = defineCase("instance-rights-stay-with-their-stream", ["7-1398-6"], async (family) => {
  const { primary, related } = family.fixture.cast.streams;
  const { first, second } = family.fixture.cast.instances;
  const grant = await grantOf(family, [
    { name: primary, fields: ["id", "title"], instanceIds: [first] },
    { name: related, fields: ["id", "name"], instanceIds: [second] },
  ]);
  const { token } = grant;
  // Client reads carry the grant's handles (Core 2183), which a pairwise server names apart from the cast's.
  const [firstServed, secondServed] = [servedHandle(grant, first), servedHandle(grant, second)];
  const seen = new Observation("Authorized instance handles on independently scoped streams", true);
  for (const [stream, allowed, other] of [
    [primary, firstServed, secondServed],
    [related, secondServed, firstServed],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Preserve the two stream observations in fixture order.
    const reply = await seen.get(family, `/streams/${encodeURIComponent(stream)}/records`, {
      token,
      query: { limit: LIMIT.perStream },
    });
    const instances = dataOf(reply).map((entry) => entry.instance_id);
    seen.expectDecision(
      resourceDecision(
        reply,
        () =>
          instances.includes(allowed) && !instances.includes(other) && instances.every((handle) => handle === allowed),
        "a decoded stream listing",
        decodedListReply(reply)
      ),
      "Only the separately authorized instance appeared in the stream.",
      "The stream returned an independently scoped handle, or omitted the authorized control."
    );
  }
  return seen.outcome();
});

const fanIn = defineCase("fan-in-requires-explicit-handles", ["7-1398-7"], async (family) => {
  const {
    instances: { first, second },
    streams: { primary },
    records: { shared },
  } = family.fixture.cast;
  const seen = new Observation("The same record key under two grant scopes", true);
  // The server may refuse a grant that lists two instances of one stream (unsupported_instance_fan_in): Core 1398 says
  // handles authorize fan-in only when explicitly listed, which does not oblige the AS to offer fan-in. On that named
  // refusal each handle is read under its own grant, which lists it alone, and the broad grant is not arranged.
  const grants = await Promise.all(
    [[first], [first, second]].map((requested) =>
      grantsOf(family, [{ name: primary, fields: ["id", "title"], instanceIds: requested }])
    )
  );
  for (const { fanInRefused, issued } of grants) {
    if (fanInRefused) {
      seen.cite(
        'The grant listing both instances of one stream was refused with unsupported_instance_fan_in. That leg does not apply: Core 1398 says "Multiple handles authorize fan-in only when explicitly listed", and it does not oblige the AS to offer fan-in. Each instance was read under its own grant instead.'
      );
    }
    for (const { grant, selections } of issued) {
      const { token } = grant;
      const handles = (selections[0]?.instanceIds ?? []).map((instance) => servedHandle(grant, instance));
      // biome-ignore lint/performance/noAwaitInLoops: Preserve the narrow and broad grant observations in order.
      const reply = await seen.get(family, `/streams/${encodeURIComponent(primary)}/records`, {
        token,
        query: { limit: LIMIT.fanIn },
      });
      const found = dataOf(reply)
        .filter((entry) => entry.id === shared)
        .map((entry) => entry.instance_id);
      seen.expectDecision(
        resourceDecision(
          reply,
          () => found.length === handles.length && handles.every((handle) => found.includes(handle)),
          "a decoded stream listing",
          decodedListReply(reply)
        ),
        "The shared key appeared for each explicitly listed instance, and no other.",
        "The shared key did not match the grant's explicit instance handles."
      );
    }
  }
  return seen.outcome();
});

export function matchesUnrestrictedInstanceList(
  records: readonly Readonly<Record<string, unknown>>[],
  eligible: readonly string[],
  handle: string
): boolean {
  if (!records.every((row) => row.instance_id === handle && typeof row.id === "string")) {
    return false;
  }
  const actual = new Set(records.map(({ instance_id, id }) => `${instance_id}/${id}`));
  return eligible.every((key) => actual.has(key));
}

const unrestricted = defineCase("omitting-resource-selector-serves-all-records", ["7-1403-6"], async (family) => {
  const {
    instances: { first },
    streams: { primary },
    orders,
  } = family.fixture.cast;
  const seen = new Observation("A stream selection without a record restriction", true);
  const grant = await grantOf(family, [{ name: primary, fields: ["id", "title"], instanceIds: [first] }]);
  const { token } = grant;
  // The listing carries the grant's handle for the instance (Core 2183), which a pairwise server names apart.
  const handle = servedHandle(grant, first);
  const eligible = orders.key
    .filter((key) => key.startsWith(`${first}/`))
    .map((key) => `${handle}/${key.slice(first.length + 1)}`);
  const reply = await seen.get(family, `/streams/${encodeURIComponent(primary)}/records`, {
    token,
    query: { limit: LIMIT.unrestricted },
  });
  if (eligible.length < 2) {
    seen.unresolved("at least two known records under the selected instance");
  }
  seen.expectDecision(
    resourceDecision(
      reply,
      () => matchesUnrestrictedInstanceList(dataOf(reply), eligible, handle),
      "a decoded stream listing",
      decodedListReply(reply)
    ),
    "The listing included all independently seeded records and used only the authorized instance.",
    "The listing omitted an eligible record or returned a row outside the authorized instance."
  );
  return seen.outcome();
});

export const DATA_MODEL_CASES = [perStream, fanIn, unrestricted] as const;
