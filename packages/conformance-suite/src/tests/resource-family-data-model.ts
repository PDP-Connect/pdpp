// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { RESOURCE_SCOPE_PROBE_LIMITS as LIMIT } from "../harness/families/resources.ts";
import { dataOf, decodedListReply, defineCase, grantOf, Observation, resourceDecision } from "./resource-family-kit.ts";

const perStream = defineCase("instance-rights-stay-with-their-stream", ["7-1398-6"], async (family) => {
  const { primary, related } = family.fixture.cast.streams;
  const { first, second } = family.fixture.cast.instances;
  const { token } = await grantOf(family, [
    { name: primary, fields: ["id", "title"], instanceIds: [first] },
    { name: related, fields: ["id", "name"], instanceIds: [second] },
  ]);
  const seen = new Observation("Authorized instance handles on independently scoped streams", true);
  for (const [stream, allowed, other] of [
    [primary, first, second],
    [related, second, first],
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
  const grants = await Promise.all(
    [[first], [first, second]].map(async (handles) => ({
      handles,
      ...(await grantOf(family, [{ name: primary, fields: ["id", "title"], instanceIds: handles }])),
    }))
  );
  for (const { token, handles } of grants) {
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
  return seen.outcome();
});

const unrestricted = defineCase("omitting-resource-selector-serves-all-records", ["7-1403-6"], async (family) => {
  const {
    instances: { first },
    streams: { primary },
    orders,
  } = family.fixture.cast;
  const eligible = orders.key.filter((key) => key.startsWith(`${first}/`));
  const seen = new Observation("A stream selection without a record restriction", true);
  const { token } = await grantOf(family, [{ name: primary, fields: ["id", "title"], instanceIds: [first] }]);
  const reply = await seen.get(family, `/streams/${encodeURIComponent(primary)}/records`, {
    token,
    query: { limit: LIMIT.unrestricted },
  });
  const actual = new Set(dataOf(reply).map(({ instance_id, id }) => `${instance_id}/${id}`));
  if (eligible.length < 2) {
    seen.unresolved("at least two known records under the selected instance");
  }
  seen.expectDecision(
    resourceDecision(
      reply,
      () => eligible.every((key) => actual.has(key)),
      "a decoded stream listing",
      decodedListReply(reply)
    ),
    "The listing included all independently seeded records in the authorized instance.",
    "Without a record restriction, the listing nevertheless omitted an eligible record."
  );
  return seen.outcome();
});

export const DATA_MODEL_CASES = [perStream, fanIn, unrestricted] as const;
