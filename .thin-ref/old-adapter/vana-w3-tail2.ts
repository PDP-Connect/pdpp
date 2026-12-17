// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Wave-3 tail 2: the erasure instruction record, read from the owner's own grant list.
//
// `erasureEvidence.instruction(grantId)` is the persisted record of one erasure instruction: when it was accepted,
// first returned, receipted, completed, and which exceptions were reported. The Personal Server serves that record
// on the owner's ordinary list (`GET /pdpp/v1/grants`, grant `lifecycle.erasure.stages`; built by `erasureView` in
// packages/core/src/pdpp/lifecycle.ts). Nothing here is answered by the kit: each value is read from that reply.
//
// The other members of the tail-2 list stay unsupplied on purpose (see the report): each needs a fault, a crash, a
// frozen replica, a lost history or a compaction step that no ordinary route of the server performs.

import type { LifecycleFixture, PdppResponse } from "@pdpp/conformance-suite";
import { decidingRun, ProductAnswer } from "@pdpp/conformance-suite";

type ErasureEvidence = NonNullable<LifecycleFixture["erasureEvidence"]>;
type Instruction = NonNullable<Awaited<ReturnType<ErasureEvidence["instruction"]>>>;
type DurabilityNotice = NonNullable<Awaited<ReturnType<NonNullable<ErasureEvidence["durabilityNotice"]>>>>;

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

const list = (value: unknown): readonly Record<string, unknown>[] => (Array.isArray(value) ? value.map(object) : []);

const ms = (value: unknown): number | undefined => {
  const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : undefined;
};

/** The `retained_until` text the owner is shown: a date, `event:<text>` or `unknown`. */
function retainedUntilText(value: unknown): string | undefined {
  const { kind, value: text } = object(value);
  if (kind === "unknown") return "unknown";
  if (kind === "event" && typeof text === "string") return `event:${text}`;
  return kind === "date" && typeof text === "string" ? text : undefined;
}

/**
 * The instruction record of a grant, as the owner's grant list reports it. `ownerGet` is the owner-authenticated
 * GET of the disposable server. A non-200 list is the product's answer and is returned as such; a grant with no
 * erasure instruction reads as no record.
 */
export function vanaErasureEvidence(
  ownerGet: (path: string) => Promise<PdppResponse>,
  readSourceSentinel?: ErasureEvidence["readSourceSentinel"],
): ErasureEvidence {
  return {
    ...(readSourceSentinel && { readSourceSentinel }),
    // The terminal record the owner is shown for one grant, whole: the grant's row of the owner's grant list (its ending,
    // its instruction and every stage the product recorded) and the owner's history route. Nothing is projected away: a
    // deleted source value anywhere in either reply would be in what is returned. `grantId`, `endedAt` and
    // `instruction.completedAt` are copies of the values those same replies carry, so the case can tell this grant's
    // record from another's.
    readTerminalRecord: async (grantId) => {
      const [listing, history] = await decidingRun(() =>
        Promise.all([ownerGet("/pdpp/v1/grants"), ownerGet("/pdpp/v1/owner/lifecycle/history")]),
      );
      if (listing.status !== 200 || history.status !== 200) return null;
      const row = list(object(listing.json).grants).find((grant) => grant.grant_id === grantId);
      if (!row) return null;
      const lifecycle = object(row.lifecycle);
      const stages = object(object(lifecycle.erasure).stages);
      const completedAt = ms(object(stages.completion_reported).reported_at);
      const endedAt = ms(lifecycle.ended_at);
      return {
        grantId,
        ...(endedAt !== undefined && { endedAt }),
        instruction: { ...(completedAt !== undefined && { completedAt }) },
        grant: row,
        ownerHistory: history.json,
      };
    },
    // The owner surfaces the durability statement would be shown on. Vana's description lives only in its repo docs
    // (docs/pdpp-durability-statement.md); no route serves it. Both reads are ordinary owner GETs, so the case records them.
    // A reply that names durability is not declared absent: the kit cannot normalize it, so the case stays not run.
    durabilityNotice: async (): Promise<DurabilityNotice | null> => {
      const surfaces = ["/pdpp/v1/grants", "/pdpp/v1/owner/lifecycle/history"] as const;
      // The verdict rests on both reads showing no durability text, so both exchanges are the ones it rests on.
      const replies = await decidingRun(() => Promise.all(surfaces.map((path) => ownerGet(path))));
      const answered = replies.find((reply) => reply.status !== 200);
      if (answered) {
        throw new ProductAnswer("erasureEvidence.durabilityNotice", {
          status: answered.status,
          body: answered.json,
          headers: answered.headers,
          request: { method: answered.evidence.request.method, url: answered.evidence.request.url },
        });
      }
      // The history route serves the product's own durability words (`durability_statement`, an array of strings) and,
      // while history is not current, `statement`. They are returned as served, for a reader to judge.
      const history = object(replies[surfaces.indexOf("/pdpp/v1/owner/lifecycle/history")]?.json);
      const words = (value: unknown): readonly string[] | undefined =>
        Array.isArray(value) && value.length > 0 && value.every((line) => typeof line === "string")
          ? (value as string[])
          : typeof value === "string" && value !== ""
            ? [value]
            : undefined;
      const prose = words(history.durability_statement);
      if (prose) {
        const pending = words(history.statement);
        return { ownerSurfacesRead: surfaces, prose, ...(pending && { pending }) };
      }
      return replies.some((reply) => /durab/iu.test(JSON.stringify(reply.json)))
        ? null
        : { absent: true, ownerSurfacesRead: surfaces };
    },
    // The owner's delete review for one grant (GET /pdpp/v1/owner/grants/affected, built by `affectedEntry` in
    // packages/core/src/pdpp/lifecycle.ts). Its `options.delete.statements` are prose; they are returned as served.
    ownerDeleteProse: async (grantId) => {
      const query = new URLSearchParams({ action: "revoke", grant_id: grantId });
      const reply = await ownerGet(`/pdpp/v1/owner/grants/affected?${query.toString()}`);
      if (reply.status !== 200) {
        throw new ProductAnswer("erasureEvidence.ownerDeleteProse", {
          status: reply.status,
          body: reply.json,
          headers: reply.headers,
          request: { method: reply.evidence.request.method, url: reply.evidence.request.url },
        });
      }
      const row = list(object(reply.json).grants).find((entry) => entry.grant_id === grantId);
      const statements = object(object(row?.options).delete).statements;
      return Array.isArray(statements) && statements.every((line) => typeof line === "string")
        ? { grantId, statements: statements as string[] }
        : null;
    },
    instruction: async (grantId): Promise<Instruction | null> => {
      const listing = await ownerGet("/pdpp/v1/grants");
      if (listing.status !== 200) {
        throw new ProductAnswer("erasureEvidence.instruction", {
          status: listing.status,
          body: listing.json,
          headers: listing.headers,
          request: { method: listing.evidence.request.method, url: listing.evidence.request.url },
        });
      }
      const grant = list(object(listing.json).grants).find((row) => row.grant_id === grantId);
      const stages = object(object(object(grant?.lifecycle).erasure).stages);
      const acceptedAt = ms(stages.requested_at);
      if (acceptedAt === undefined) return null;
      const firstReturnedAt = ms(stages.sent_at);
      const receiptAt = ms(object(stages.receipt_reported).reported_at);
      const completedAt = ms(object(stages.completion_reported).reported_at);
      const exceptions = list(stages.exceptions).flatMap((exception) => {
        const retainedUntil = retainedUntilText(exception.retained_until);
        const reportedAt = ms(exception.reported_at);
        return retainedUntil === undefined || reportedAt === undefined
          ? []
          : [
              {
                retainedUntil,
                reportedAt,
                ...(typeof exception.retention_basis === "string" && { basis: exception.retention_basis }),
                ...(typeof exception.retention_scope === "string" && { scope: exception.retention_scope }),
              },
            ];
      });
      return {
        acceptedAt,
        exceptions,
        ...(firstReturnedAt !== undefined && { firstReturnedAt }),
        ...(receiptAt !== undefined && { receiptAt }),
        ...(completedAt !== undefined && { completedAt }),
      };
    },
  };
}
