// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import { isCursorExpired, isNonDecision, type PdppResponse } from "../harness/http.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  grantOf,
  matchesResourceError,
  Observation,
  servedHandle,
  object,
  settleResourceRequests,
} from "./resource-family-kit.ts";

type Read = (query: Record<string, string>) => Promise<PdppResponse>;

/** The source id the product's own answers carry for the cast's source: its alias when the kit maps one. */
export function sourceOnTheWire(fixture: { readonly sourceId: string; readonly productSourceId?: string }): string {
  return fixture.productSourceId ?? fixture.sourceId;
}

function reference(reply: PdppResponse, parent?: { id: string; instanceId: string }) {
  const record = parent
    ? dataOf(reply).find(({ id, instance_id }) => id === parent.id && instance_id === parent.instanceId)
    : object(reply.json);
  return object(object(record?.data).folder);
}

async function readRemaining(read: Read, first: string) {
  const pages: PdppResponse[] = [];
  const cursors = new Set<string>();
  let cursor = first;
  while (!cursors.has(cursor) && pages.length < 100) {
    cursors.add(cursor);
    // biome-ignore lint/performance/noAwaitInLoops: cursor follows each observed page.
    const page = await read({ changes_since: "beginning", cursor, limit: "1" });
    pages.push(page);
    const { has_more: more, next_changes_since: checkpoint, next_cursor: next } = object(page.json);
    if (!decodedListReply(page) || typeof next !== "string") {
      return { pages, complete: decodedListReply(page) && more === false && typeof checkpoint === "string" };
    }
    cursor = next;
  }
  return { pages, complete: false };
}

/**
 * Read the resumed session page by page, re-sending changes_since with each cursor (Core 2247). Core 601 lets the RS
 * answer 410 cursor_expired in place of the evaluation, so an expired page leaves the session unresolved, not failed.
 */
async function readResumed(read: Read, checkpoint: string) {
  const pages: PdppResponse[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  while (pages.length < 100) {
    // biome-ignore lint/performance/noAwaitInLoops: cursor follows each observed page.
    const page = await read({ changes_since: checkpoint, limit: "100", ...(cursor === undefined ? {} : { cursor }) });
    pages.push(page);
    if (isCursorExpired(page) || isNonDecision(page.status)) {
      return { pages, state: "unresolved" as const };
    }
    const { has_more: more, next_cursor: next } = object(page.json);
    if (!decodedListReply(page)) {
      return { pages, state: "refused" as const };
    }
    if (more !== true) {
      return { pages, state: "complete" as const };
    }
    if (typeof next !== "string" || cursors.has(next)) {
      return { pages, state: "refused" as const };
    }
    cursors.add(next);
    cursor = next;
  }
  return { pages, state: "unresolved" as const };
}

export const REFERENCE_SCOPE_CASE = defineCase(
  "client-and-owner-reference-visibility-at-sync-horizons",
  ["RS-23b"],
  async (family) => {
    const fixture = needed(
      family.fixture.ownerQuery?.crossSourceReference,
      reason.fixture(
        "owner-query-cross-source-reference",
        "The target supplies no comparable local and foreign-source reference witnesses."
      )
    );
    const write = needed(
      family.controls?.write,
      reason.control(
        "resources.controls.write",
        "The target supplies no operator control to write a reference and remove its local target."
      )
    );
    const { streams, instances, records } = family.fixture.cast;
    const local = { id: records.shared, instanceId: instances.first };
    const foreign = { id: records.blobbed, instanceId: instances.first };
    const { localTarget } = fixture;
    const edge = { source_id: fixture.source, stream: fixture.stream, record_id: fixture.id };
    established(
      fixture.source !== family.fixture.sourceId,
      reason.fixture(
        "independently-identified-different-source-second",
        "An independently identified different source for the second target."
      )
    );
    // A client names, and is shown, the handle its grant is served (Core 439, 1429, 2183); the owner uses the cast's own.
    const resolvedFor = (instanceId: string) => ({
      source_id: sourceOnTheWire(family.fixture),
      stream: localTarget.stream,
      record_id: localTarget.id,
      instance_id: instanceId,
    });
    const localRedacted = { source_id: sourceOnTheWire(family.fixture), stream: localTarget.stream, redacted: true };
    const foreignRedacted = { source_id: edge.source_id, stream: edge.stream, redacted: true };
    const parentSelection = { name: streams.primary, instanceIds: [instances.first], fields: ["id", "folder"] };
    const allowed = await grantOf(family, [
      parentSelection,
      { name: localTarget.stream, instanceIds: [instances.first], fields: ["id"] },
    ]);
    const narrow = await grantOf(family, [parentSelection]);
    const seen = new Observation("Same-source and cross-source references before and after target deletion", true);
    const detail = (token: string, stream: string, id: string, instanceId: string) =>
      seen.get(family, `/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`, {
        token,
        query: { instance_id: instanceId },
      });
    const storeForeign = { kind: "patch", stream: streams.primary, ...foreign, data: { folder: edge } } as const;
    await write(storeForeign);
    const foreignTarget = await detail(fixture.ownerToken, fixture.stream, fixture.id, fixture.instanceId);
    const narrowHandle = servedHandle(narrow, local.instanceId);
    const narrowParent = await detail(narrow.token, streams.primary, local.id, narrowHandle);
    const narrowTarget = await detail(narrow.token, localTarget.stream, localTarget.id, narrowHandle);
    established(
      decodedRecordReply(foreignTarget, fixture.id) &&
        object(foreignTarget.json).instance_id === fixture.instanceId &&
        decodedRecordReply(narrowParent, local.id) &&
        matchesResourceError(narrowTarget, "grant_stream_not_allowed"),
      reason.fixture(
        "controls-showing-foreign-target-can",
        "Controls showing the foreign target can be read directly and only the narrower client grant lacks the local target."
      )
    );

    const arms = await settleResourceRequests(
      [
        { token: allowed.token, handle: servedHandle(allowed, local.instanceId) },
        // An owner token names one source (Core 2014), so the owner reads this source's records with its own token; the
        // fixture's token reads the other source's target.
        { token: family.ownerToken ?? fixture.ownerToken, handle: local.instanceId },
      ].map(async ({ token, handle }) => {
        const read = (query: Record<string, string>) =>
          seen.get(family, `/streams/${encodeURIComponent(streams.primary)}/records`, { token, query });
        const direct = await settleResourceRequests([
          detail(token, streams.primary, local.id, handle),
          detail(token, streams.primary, foreign.id, handle),
          detail(token, localTarget.stream, localTarget.id, handle),
        ]);
        established(
          direct.every((reply, index) =>
            decodedRecordReply(reply, [local.id, foreign.id, localTarget.id][index] ?? "")
          ) && object(direct[2].json).instance_id === handle,
          reason.fixture(
            "ordinary-detail-lower-level-controls",
            "Ordinary detail lower-level controls showing both parents and the local target are readable."
          )
        );
        const before = await read({ changes_since: "beginning", limit: "100" });
        const checkpoint = object(before.json).next_changes_since;
        established(
          decodedListReply(before) && object(before.json).has_more === false && typeof checkpoint === "string",
          reason.fixture(
            "complete-pre-deletion-sync-horizon",
            "A complete pre-deletion sync horizon for each authenticated reader."
          )
        );
        const opening = await read({ changes_since: "beginning", limit: "1" });
        const cursor = object(opening.json).next_cursor;
        established(
          decodedListReply(opening) &&
            object(opening.json).has_more === true &&
            typeof cursor === "string" &&
            !dataOf(opening).some(({ id, instance_id }) => id === local.id && instance_id === handle),
          reason.fixture(
            "first-page-captured-deletion-referring",
            "A first page captured before deletion with the referring record on a later page."
          )
        );
        return { read, direct, before, checkpoint: checkpoint as string, cursor: cursor as string, handle, token };
      })
    );
    await write({ kind: "remove", stream: localTarget.stream, id: localTarget.id, instanceId: local.instanceId });
    // The Core 601 legs concern a target that is gone, so each reader first reads the target directly: only a 404 shows
    // the deletion took effect for that reader. Without it the leg is not judged.
    const gone = await settleResourceRequests(
      arms.map(({ token, handle }) => detail(token, localTarget.stream, localTarget.id, handle))
    );
    const deletionConfirmed = gone.every((reply) => matchesResourceError(reply, "not_found"));
    if (deletionConfirmed) {
      seen.expect(true, "Each reader's direct read of the deleted local target answered 404 not_found.", "", gone);
    } else {
      seen.unresolved("the Core 601 legs: no direct read confirmed the deletion of the local target with a 404");
    }
    const after = await settleResourceRequests(
      arms.map(async (arm) => ({
        ...arm,
        pages: await readRemaining(arm.read, arm.cursor),
        resumed: await readResumed(arm.read, arm.checkpoint),
      }))
    );

    const check = (
      reply: PdppResponse,
      actual: Record<string, unknown>,
      expected: Record<string, unknown>,
      label: string
    ) =>
      seen.expectResponse(
        reply,
        isDeepStrictEqual(actual, expected),
        `The ${label} reference had exactly its required form.`,
        `The ${label} reference did not have its required form.`,
        `the ${label} reference exchange`
      );
    check(narrowParent, reference(narrowParent), localRedacted, "target outside the client grant");
    for (const { direct, before, pages, resumed, handle } of after) {
      const armLocal = { id: local.id, instanceId: handle };
      const armForeign = { id: foreign.id, instanceId: handle };
      const localResolved = resolvedFor(handle);
      check(direct[0], reference(direct[0]), localResolved, "direct same-source");
      check(direct[1], reference(direct[1]), foreignRedacted, "direct foreign-source");
      check(before, reference(before, armLocal), localResolved, "pre-deletion horizon");
      check(before, reference(before, armForeign), foreignRedacted, "foreign-source sync");
      if (deletionConfirmed) {
        const later = pages.pages.find((reply) =>
          dataOf(reply).some(({ id, instance_id }) => id === armLocal.id && instance_id === handle)
        );
        if (later) {
          check(later, reference(later, armLocal), localRedacted, "later page after the mid-session target deletion");
        } else {
          const last = pages.pages.at(-1);
          // A 410 cursor_expired or a non-decision leaves the remainder unresolved (Core 601); a refusal or a complete
          // session without the referring record fails.
          if (
            last &&
            (pages.complete || !(isCursorExpired(last) || isNonDecision(last.status) || decodedListReply(last)))
          ) {
            seen.expectResponse(
              last,
              false,
              "",
              "The continuation omitted the still-visible referring record.",
              "a complete continuation after target deletion"
            );
          }
        }
        if (!pages.complete) {
          seen.unresolved("the complete remainder of the opened sync");
        }
        const resumedPage = resumed.pages.find((reply) =>
          dataOf(reply).some(({ id, instance_id }) => id === armLocal.id && instance_id === handle)
        );
        const resumedLast = resumed.pages.at(-1);
        if (resumedPage) {
          check(resumedPage, reference(resumedPage, armLocal), localRedacted, "next horizon after the deletion");
        } else if (resumedLast && resumed.state !== "unresolved") {
          seen.expectResponse(
            resumedLast,
            false,
            "",
            resumed.state === "complete"
              ? "The resumed session omitted the still-visible referring record."
              : "The resumed session was refused.",
            "the resumed session after target deletion"
          );
        } else {
          seen.unresolved(
            "the resumed session, which ended in 410 cursor_expired or a non-decision before the referring record"
          );
        }
      }
    }
    seen.expect(
      true,
      "The direct reads independently established target visibility for the reference comparisons.",
      "",
      [foreignTarget, narrowTarget, ...arms.map(({ direct }) => direct[2])]
    );
    return seen.outcome();
  }
);
