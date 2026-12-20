// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Session comparison, observed by the suite (adapter contract round 5, section 2.3; Core 4.4-2: a continuation token
// must not tell a session that the store changed outside its scope). Every step is the suite's own read or write. For
// each credential it reads a populated projection and an empty one, reads again after a change the suite makes
// outside the credential's scope (a field the grant leaves out, and an instance it does not name), and compares the
// tokens the product returned with the tokens it returned when nothing changed. A status alone decides nothing: the
// receipt carries what the tokens did, and the existing judge compares the two legs.

import { type PdppResponse, request } from "../http.ts";
import type { ResourceStreamSelection } from "../families/resources.ts";
import type { SessionComparisonReceipt } from "../session-comparison-receipt.ts";
import { type ObserverContext, object, sha256 } from "./context.ts";

/** Draws of each token on each side of the change. Random tokens separate by chance with probability under 2e-4. */
const SAMPLES = 8;

type Actor = SessionComparisonReceipt["actor"];
type Kind = "next_cursor" | "next_changes_since";
type Leg = SessionComparisonReceipt["populated"]["unchanged"];

interface Access {
  readonly actor: Actor;
  readonly token: string;
  /** What the credential adds to every read (its instance, its projection). */
  readonly query: Readonly<Record<string, string>>;
  readonly scope: unknown;
}

const dataOf = (reply: PdppResponse): readonly Record<string, unknown>[] => {
  const { data } = object(reply.json);
  return Array.isArray(data) ? data.map(object) : [];
};

const tokenOf = (reply: PdppResponse, kind: Kind): string | undefined => {
  const value = object(reply.json)[kind];
  return reply.status === 200 && typeof value === "string" && value.length > 0 ? value : undefined;
};

const separatesByEquality = (before: readonly string[], after: readonly string[]) => {
  const left = new Set(before);
  const right = new Set(after);
  return left.size === 1 && right.size === 1 && before[0] !== after[0];
};

const separatesByOrdering = (before: readonly string[], after: readonly string[]) =>
  before.every((left) => after.every((right) => left < right)) || before.every((left) => after.every((right) => left > right));

export async function observeSessionComparison(
  ctx: ObserverContext
): Promise<Partial<Record<Actor, SessionComparisonReceipt>>> {
  const { cast } = ctx.fixture;
  const { instances, records, streams } = cast;
  const path = `${ctx.queryBase}/streams/${encodeURIComponent(streams.primary)}/records`;
  const multi = (ctx.fixture.storedInstances ?? [instances.first, instances.second]).length > 1;
  const accesses: Access[] = [];
  if (ctx.grant) {
    const selection: ResourceStreamSelection = { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] };
    const grant = await ctx.grant([selection]);
    // The grant names one instance, so its list reads need no `instance_id` (Core 2336 asks for one only when a grant lists several).
    accesses.push({
      actor: "client-grant",
      token: grant.token,
      query: {},
      scope: { stream: streams.primary, instances: [instances.first], fields: ["id", "title"] },
    });
  }
  const narrower = ctx.fixture.ownerQuery?.pageCursor?.narrowerScope ?? ctx.fixture.ownerQuery?.sessionScope;
  if (narrower) {
    accesses.push({
      actor: "owner-session",
      token: narrower.token,
      query: { fields: "id,title" },
      scope: { stream: streams.primary, excludedInstance: narrower.excludedInstance, fields: ["id", "title"] },
    });
  }
  const write = ctx.write;
  if (!(write && ctx.ownerToken) || accesses.length === 0) {
    return {};
  }
  const ownerToken = ctx.ownerToken;
  let edits = 0;
  /** Change the store outside every credential's scope, then read the change back with the full owner credential. */
  const hide = async (): Promise<boolean> => {
    edits += 1;
    const body = `Withheld field edited by the suite, edit ${edits}`;
    await write({ kind: "patch", stream: streams.primary, instanceId: instances.first, id: records.shared, data: { body } });
    const held = await request(ctx.queryBase, `${path}/${encodeURIComponent(records.shared)}`, {
      token: ownerToken,
      query: { ...ctx.ownerReadScope, ...(multi && { instance_id: instances.first }) },
    });
    let landed = object(object(held.json).data).body === body;
    if (multi) {
      const title = `Edited outside the permitted instance, edit ${edits}`;
      await write({ kind: "patch", stream: streams.primary, instanceId: instances.second, id: records.secondOnly, data: { title } });
      const other = await request(ctx.queryBase, `${path}/${encodeURIComponent(records.secondOnly)}`, {
        token: ownerToken,
        query: { ...ctx.ownerReadScope, instance_id: instances.second },
      });
      landed &&= object(object(other.json).data).title === title;
    }
    return landed;
  };

  const receipts: Partial<Record<Actor, SessionComparisonReceipt>> = {};
  for (const access of accesses) {
    const read = (query: Record<string, string>) => request(ctx.queryBase, path, { token: access.token, query: { ...access.query, ...query } });
    const effectiveScopeFingerprint = sha256(JSON.stringify({ actor: access.actor, scope: access.scope }));
    const draw = async (query: Record<string, string>, kind: Kind) => {
      const replies: PdppResponse[] = [];
      for (let index = 0; index < SAMPLES; index += 1) {
        replies.push(await read(query));
      }
      const tokens = replies.map((reply) => tokenOf(reply, kind));
      if (tokens.every((token): token is string => token !== undefined) && replies.every((reply) => reply.status === 200)) {
        return { replies, tokens };
      }
      ctx.note?.(`session comparison (${access.actor}): a ${kind} read answered ${[...new Set(replies.map((reply) => reply.status))].join("/")} and ${tokens.filter((token) => token !== undefined).length} of ${replies.length} carried a token`);
      return undefined;
    };
    /** One leg: the same reads before and after a moment at which the suite changes the store, or does not. */
    const leg = async (query: Record<string, string>, kind: Kind, change: boolean, empty: boolean) => {
      const before = await draw(query, kind);
      const landed = change ? await hide() : true;
      const after = await draw(query, kind);
      if (!(before && after)) {
        return undefined;
      }
      const ids = (replies: readonly PdppResponse[]) => JSON.stringify(replies.map((reply) => dataOf(reply).map(({ id, data }) => [id, data])));
      const rows = dataOf(before.replies[0] as PdppResponse).length;
      const sameVisibleProjection = ids(before.replies) === ids(after.replies);
      if (empty ? rows !== 0 : rows === 0) {
        ctx.note?.(`session comparison (${access.actor}): the ${empty ? "empty" : "populated"} projection showed ${rows} rows`);
        return undefined;
      }
      const observed: Leg = {
        scopeFingerprint: effectiveScopeFingerprint,
        visibleRows: rows,
        equalitySignalled: separatesByEquality(before.tokens, after.tokens),
        orderingSignalled: separatesByOrdering(before.tokens, after.tokens),
      };
      return { observed, landed, sameVisibleProjection };
    };
    const pair = async (query: Record<string, string>, kind: Kind, empty: boolean) => {
      const unchanged = await leg(query, kind, false, empty);
      const hidden = await leg(query, kind, true, empty);
      return unchanged && hidden
        ? {
            unchanged: unchanged.observed,
            hiddenChange: hidden.observed,
            hiddenChangeOutsideScope: hidden.landed,
            sameVisibleProjection: unchanged.sameVisibleProjection && hidden.sameVisibleProjection,
          }
        : undefined;
    };
    const populated = await pair({ limit: "1" }, "next_cursor", false);
    // The empty projection is a resumed sync from a complete checkpoint: nothing in scope has changed since it.
    const initial = await read({ changes_since: "beginning", limit: "100" });
    const checkpoint = object(initial.json).has_more === false ? tokenOf(initial, "next_changes_since") : undefined;
    const empty = checkpoint ? await pair({ changes_since: checkpoint, limit: "100" }, "next_changes_since", true) : undefined;
    if (!(populated && checkpoint)) {
      ctx.note?.(`session comparison (${access.actor}): ${populated ? "no complete checkpoint" : "no populated pair"}`);
    }
    if (populated && empty) {
      receipts[access.actor] = {
        provenance: "independent-authorized-capture",
        actor: access.actor,
        effectiveScopeFingerprint,
        populated,
        empty,
      };
    }
  }
  return receipts;
}
