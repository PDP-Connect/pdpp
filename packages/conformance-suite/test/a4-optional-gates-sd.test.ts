// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: an optional owner feature decides, or blocks, a verdict it should not.
//  - RS-14 (Core 795): an independently seeded EMPTY capability set that the product reports empty decides the
//    whole-document comparison; a reply that adds capabilities to it fails.
//  - 8.16-8 (Core 2215, 2247, 2221): the owner exact-filter leg runs only when the owner's filtered read returned the
//    seeded record. A 400 on it never settles applicability, and the order leg still decides on its own first reply.

// biome-ignore-all lint/suspicious/useAwait: The scripted fronts implement async request handlers.
// biome-ignore-all lint/performance/useTopLevelRegex: Each literal sits beside its assertion and runs once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { collapsedFamilyCase } from "./family-collapse.ts";
import { through } from "./fixtures/resource-fault-matrix.ts";

const find = (caseId: string) => {
  const found = RESOURCE_CASES.find((each) => each.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};

type Edit = Parameters<typeof through>[1];

async function run(caseId: string, edit: Edit, emptySeed = false) {
  const peer = await startResourceStandIn();
  const front = await through(peer, edit);
  const seeded = emptySeed
    ? {
        ...front.family,
        fixture: {
          ...front.family.fixture,
          streams: front.family.fixture.streams.map((stream) => ({
            ...stream,
            expectedOwnerMetadata: { query: {}, views: [], relationships: [] },
          })),
        },
      }
    : front.family;
  try {
    return await collapsedFamilyCase(find(caseId), { families: { resources: seeded } });
  } finally {
    await front.close();
    await peer.close();
  }
}

const emptied = (body: string) => {
  const parsed = JSON.parse(body) as Record<string, unknown>;
  return parsed.object === "stream_metadata"
    ? JSON.stringify({ ...parsed, query: {}, views: [], relationships: [] })
    : body;
};

const RS14 = "RS-14/owner-stream-metadata-is-whole";

test("RS-14: an empty independent seed and an empty reported capability set decide the comparison", async () => {
  const result = await run(RS14, { reply: emptied }, true);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("RS-14: an empty independent seed fails a reply that reports capabilities the seed lacks", async () => {
  const result = await run(RS14, {}, true);
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

const CURSOR = "8.16-8/invalid-cursor-refusals";
const refusesFilter: Edit["request"] = (url) =>
  [...url.searchParams.keys()].some((key) => key.startsWith("filter["))
    ? new Response(
        JSON.stringify({ error: { code: "invalid_request", type: "invalid_request_error", message: "no" } }),
        {
          status: 400,
        }
      )
    : undefined;

test("8.16-8: a 400 on the owner filter leaves that leg not run and never passes the case", async () => {
  const result = await run(CURSOR, { request: refusesFilter });
  assert.equal(result.outcome, "not-run", JSON.stringify(result));
  assert.match(JSON.stringify(result), /owner-exact-filter-served/u);
});

test("8.16-8: with the filter leg not run, the order leg still fails a server that honors a cursor under another order", async () => {
  const result = await run(CURSOR, {
    request: refusesFilter,
    url: (url) => {
      if (url.searchParams.has("cursor") && url.searchParams.get("order") === "asc") {
        url.searchParams.delete("order");
      }
      return url;
    },
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
  assert.match(JSON.stringify(result), /another owner order/u);
});
