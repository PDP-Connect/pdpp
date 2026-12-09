// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2413: a page cursor or `changes_since` token that is malformed or unrecognized, or used with a different grant,
// owner scope or query context, is refused as 400 `invalid_cursor` of type `invalid_request_error`. These are ordinary
// refusals sent to the target under test with disposable grants of the suite's own fixture. Every cursor sent was issued
// by this target to this run, for a grant this run created; the suite reads nobody else's.

import { established, stop } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  grantOf,
  idsOf,
  matchesResourceErrorTable,
  Observation,
  object,
  settleResourceRequests,
} from "./resource-family-kit.ts";

const MALFORMED_CURSOR = "not-a-cursor";
const MALFORMED_CHECKPOINT = "not-a-checkpoint";
const listPath = (stream: string) => `/streams/${encodeURIComponent(stream)}/records`;

/** One read: a bearer, a stream's list, and the query that, with a cursor, makes the context. */
interface Context {
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly token: string;
}

/** A refusal the case expects: what it changed, and the request that changes it. */
interface Trial {
  readonly change: string;
  readonly context: Context;
}

type Reader = (context: Context, query: Record<string, string>) => Promise<PdppResponse>;

/** A reply of 429 or 5xx decided nothing about the cursor: the case stops and asks for a rerun. */
function decidedOrRerun(reply: PdppResponse, what: string): PdppResponse {
  if (isNonDecision(reply.status)) {
    throw stop.rerun(`The target answered ${what} with HTTP ${reply.status}, which decides nothing about its cursors.`);
  }
  return reply;
}

/**
 * A cursor issued for `context`, shown to work there. A refusal elsewhere says nothing about the cursor's context unless
 * the same cursor is honored where it was issued.
 */
async function issuedCursor(read: Reader, context: Context, what: string): Promise<string> {
  const first = decidedOrRerun(await read(context, { limit: "1" }), `${what}'s opening page`);
  const cursor = object(first.json).next_cursor;
  const value = established(
    decodedListReply(first) && typeof cursor === "string" && cursor.length > 0 && cursor,
    reason.fixture("first-page-continuation-original-query", `A first page of ${what} with a continuation.`)
  );
  const second = decidedOrRerun(await read(context, { limit: "1", cursor: value }), `${what} read with its own cursor`);
  established(
    decodedListReply(second) && dataOf(second).length === 1 && idsOf(second)[0] !== idsOf(first)[0],
    reason.fixture(
      "identical-context-continuation-reaching-next",
      `An identical-context continuation of ${what} reaching the next distinct record.`
    )
  );
  return value;
}

export const INVALID_CURSOR_CASE = defineCase("invalid-cursor-refusals", ["8.16-8"], async (family) => {
  const { cast, streams } = family.fixture;
  const seen = new Observation("A page cursor or changes_since token the target cannot honor", true);
  const read: Reader = (context, query) =>
    seen.get(family, context.path, { token: context.token, query: { ...context.query, ...query } });
  const related = streams.find(({ name }) => name === cast.streams.related);
  const selection = [
    { name: cast.streams.primary, fields: ["id", "title", "created_at"], instanceIds: [cast.instances.first] },
    ...(related?.instanceIds.includes(cast.instances.first)
      ? [
          {
            name: related.name,
            fields: [...new Set([...related.requiredFields, "id"])],
            instanceIds: [cast.instances.first],
          },
        ]
      : []),
  ];
  const [{ token }, { token: otherToken }] = [await grantOf(family, selection), await grantOf(family, selection)];
  const original: Context = { path: listPath(cast.streams.primary), query: {}, token };
  const cursor = await issuedCursor(read, original, "the granted stream");

  const sync = decidedOrRerun(await read(original, { changes_since: "beginning", limit: "100" }), "a sync session");
  const checkpoint = object(sync.json).next_changes_since;

  const trials: Trial[] = [
    { change: "a malformed page cursor", context: { ...original, query: { cursor: MALFORMED_CURSOR } } },
    {
      change: "a malformed changes_since token",
      context: { ...original, query: { changes_since: MALFORMED_CHECKPOINT } },
    },
    {
      change: "a page cursor of another grant of the same owner",
      context: { ...original, query: { cursor }, token: otherToken },
    },
  ];
  if (decodedListReply(sync) && typeof checkpoint === "string" && checkpoint.length > 0) {
    trials.push({
      change: "a changes_since token of another grant of the same owner",
      context: { ...original, query: { changes_since: checkpoint }, token: otherToken },
    });
  }
  // A changed context must itself work without the cursor, or its refusal could be about the context alone.
  const second = related?.instanceIds.includes(cast.instances.first) ? related : undefined;
  const changed: (readonly [what: string, context: Context, cursor: string])[] = [
    ["other fields", { ...original, query: { fields: "id" } }, cursor],
    ...(second ? [["another stream", { ...original, path: listPath(second.name) }, cursor] as const] : []),
  ];
  // Core 2247 binds an owner's page cursor to the owner scope and to `order`, so a cursor from the owner's
  // default order must be refused under `order=asc`. `order` is a base list parameter (Core 2215), not an
  // optional owner filter, so every owner-token server can be asked this.
  const owner = family.ownerToken;
  if (owner) {
    const ownerRead: Context = { path: original.path, query: {}, token: owner };
    const ownerCursor = await issuedCursor(read, ownerRead, "the owner's read");
    changed.push(["another owner order", { ...ownerRead, query: { order: "asc" } }, ownerCursor]);
    // Exact filters are optional owner reads (Core 2221, 2228) and no document publishes which servers offer them. The
    // filter leg therefore runs only once the owner's filtered read itself returned the independently seeded record;
    // a 400 or any other reply establishes nothing either way. The order leg above decides on its own first reply.
    const filtered: Context = { ...ownerRead, query: { "filter[title]": cast.titles.sharedFirst } };
    const served = await read(filtered, { limit: "100" });
    if (decodedListReply(served) && dataOf(served).length === 1 && dataOf(served)[0]?.id === cast.records.shared) {
      changed.push(["an owner filter", filtered, ownerCursor]);
    } else {
      seen.lacks(
        reason.fixture(
          "owner-exact-filter-served",
          "An owner exact filter read that returned the seeded matching record, so a cursor can be reused under a changed filter."
        )
      );
    }
  }
  const restarts = await settleResourceRequests(
    changed.map(async ([what, context, issued]) => ({
      what,
      context,
      issued,
      reply: decidedOrRerun(await read(context, { limit: "100" }), `a restart under ${what}`),
    }))
  );
  for (const { what, context, issued, reply } of restarts) {
    established(
      decodedListReply(reply),
      reason.fixture("successful-restart-changed", `A successful restart without the cursor under ${what}.`)
    );
    trials.push({
      change: `a page cursor under ${what}`,
      context: { ...context, query: { ...context.query, cursor: issued } },
    });
  }

  const replies = await settleResourceRequests(
    trials.map(async ({ change, context }) => ({ change, reply: await read(context, { limit: "1" }) }))
  );
  for (const { change, reply } of replies) {
    seen.expectResponse(
      reply,
      matchesResourceErrorTable(reply, "invalid_cursor"),
      `The target refused ${change} as 400 invalid_cursor of type invalid_request_error.`,
      `The target answered ${change} with HTTP ${reply.status}, not 400 invalid_cursor of type invalid_request_error.`,
      `the reply to ${change}`
    );
  }
  return seen.outcome();
});

export const INVALID_CURSOR_CASES = [INVALID_CURSOR_CASE] as const;
