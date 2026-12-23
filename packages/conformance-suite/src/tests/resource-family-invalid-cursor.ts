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

/** Only an attributable refusal of the optional filter makes a restart unnecessary (Core 2228 and 2257). */
export function isOptionalOwnerFilterDecline(
  reply: Pick<PdppResponse, "status" | "json">,
  optionalOwnerFilter = false
): boolean {
  if (!optionalOwnerFilter || reply.status !== 400) {
    return false;
  }
  const error = object(object(reply.json).error);
  return error.type === "invalid_request_error" && (error.code === "invalid_request" || error.code === "unknown_field");
}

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

export function completedCheckpoint(reply: PdppResponse): string | undefined {
  const { has_more: more, next_changes_since: next } = object(reply.json);
  return decodedListReply(reply) && more === false && typeof next === "string" && next.length > 0 ? next : undefined;
}

/** Follow an ordinary granted sync to its terminal page without changing its opening request. */
export async function readCompletedCheckpoint(
  request: (cursor?: string) => Promise<PdppResponse>
): Promise<string | undefined> {
  const visited = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 32; page++) {
    // biome-ignore lint/performance/noAwaitInLoops: the server issues the next cursor one page at a time.
    const response = await request(cursor);
    if (!decodedListReply(response)) return undefined;
    const { has_more: more, next_cursor: next } = object(response.json);
    if (more === false) return completedCheckpoint(response);
    if (more !== true || typeof next !== "string" || next.length === 0 || visited.has(next)) return undefined;
    visited.add(next);
    cursor = next;
  }
  return undefined;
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

  const sync = (changesSince: string) =>
    readCompletedCheckpoint(async (cursor) =>
      decidedOrRerun(
        await read(original, { changes_since: changesSince, limit: "100", ...(cursor !== undefined && { cursor }) }),
        "a sync session"
      )
    );
  const checkpoint = await sync("beginning");
  const ownCheckpointWorks = checkpoint !== undefined && await sync(checkpoint) !== undefined;
  if (!ownCheckpointWorks) seen.unresolved("A complete sync checkpoint accepted under its original grant before judging other contexts.");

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
  if (checkpoint !== undefined && ownCheckpointWorks) {
    trials.push({
      change: "a changes_since token of another grant of the same owner",
      context: { ...original, query: { changes_since: checkpoint }, token: otherToken },
    });
  }
  // A changed context must itself work without the cursor, or its refusal could be about the context alone.
  const second = related?.instanceIds.includes(cast.instances.first) ? related : undefined;
  type ChangedContext = readonly [what: string, context: Context, cursor: string, optionalOwnerFilter?: true];
  const changed: ChangedContext[] = [
    ["other fields", { ...original, query: { fields: "id" } }, cursor],
    ...(second ? [["another stream", { ...original, path: listPath(second.name) }, cursor] as const] : []),
  ];
  // Exact filters are owner-token reads (Core 2221): a client grant cannot carry one, so the filter leg needs the owner.
  // An owner exact filter is optional for a target (record-context.ts "owner-exact-filter-opening"): a target that
  // answers it with a 4xx refusal offers none, so this leg has no filtered context to bind a cursor to and is left out.
  // Any other answer keeps the leg, and an undecodable one stops the case below.
  const owner = family.ownerToken;
  if (owner) {
    const ownerRead: Context = { path: original.path, query: {}, token: owner };
    const filtered: Context = { ...ownerRead, query: { "filter[title]": cast.titles.sharedFirst } };
    const offered = decidedOrRerun(await read(filtered, { limit: "1" }), "an owner exact filter");
    if (!(offered.status >= 400 && offered.status < 500)) {
      changed.push(["an owner filter", filtered, await issuedCursor(read, ownerRead, "the owner's read"), true]);
    } else {
      // A 4xx declines an optional filter only when the owner's plain read works; otherwise the refusal is about the
      // owner's read itself, and this leg is not run for want of it rather than left out.
      const plain = decidedOrRerun(await read(ownerRead, { limit: "1" }), "the owner's read");
      established(
        decodedListReply(plain),
        reason.fixture("first-page-continuation-original-query", "A first page of the owner's read with a continuation.")
      );
    }
  }
  const restarts = await settleResourceRequests(
    changed.map(async ([what, context, issued, optionalOwnerFilter]) => ({
      what,
      context,
      issued,
      optionalOwnerFilter,
      reply: decidedOrRerun(await read(context, { limit: "100" }), `a restart under ${what}`),
    }))
  );
  for (const { what, context, issued, optionalOwnerFilter, reply } of restarts) {
    if (isOptionalOwnerFilterDecline(reply, optionalOwnerFilter)) {
      continue;
    }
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
