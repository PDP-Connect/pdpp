// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the owner's grant list says about one erasure instruction, read through the kit's `ownerGrants` route and the kit's
// own `ownerLifecycleView` decoder. The suite names the facts it judges (acceptedAt, firstReturnedAt, receipt, completionReportedAt,
// exceptions, stage, deletionDate, statements); the kit says where the product keeps each. A fact the decoder does not
// name is not read, so the member answers null (no record) and the case stays not run or inconclusive, never passed.

import { randomUUID } from "node:crypto";
import type { LifecycleErasureEvidence } from "../lifecycle-deployment.ts";
import { requestCore, requestUrlOnWire } from "../http.ts";
import { DEFAULT_SOURCE } from "../client-selection.ts";
import { baseValues, connectionOf, defaultOwnerSourceValues, type KitRun, ownerLifecycleViewsOf, routeContext } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";
import { UNPROVEN_DELETION } from "../unproven-deletion.ts";
import { mintedOwner } from "../seed/minted-owner.ts";
import { DEFAULT_NAMES } from "../standins/resources-data.ts";
import { declarationFor, decodeOwnerView } from "../owner-view-decoder.ts";
import { ProductAnswer } from "../product-answer.ts";
import { ownerEndingsFromKit } from "../seed/owner-ending-routes.ts";
import type { AuthorizationFamily } from "./authorization.ts";
import type { OwnerErasureConfirmation, OwnerReceiptView } from "./tokens.ts";
import { instantOf, ownerRowsFromKit, retainedHistoryOf, stageOf } from "./flip-owner-lifecycle.ts";

type Row = Readonly<Record<string, unknown>>;

/** The record `readSourceSentinel` adds to the primary stream. The store control removes it before the next case. */
export const SOURCE_SENTINEL_RECORD = "art_sentinel";
type Exceptions = Awaited<ReturnType<LifecycleErasureEvidence["instruction"]>> extends infer R ? (R extends { exceptions: infer E } ? E : never) : never;

const rowOf = async (run: KitRun, grantId: string): Promise<Row | undefined | null> => {
  const read = ownerRowsFromKit(run);
  if (!read) return null;
  return (await read("erasure")).find((row) => row.grantId === grantId);
};

/** The persisted instruction of one grant, as the owner's grant list reports it. Undefined when the kit has no grant list. */
export function erasureEvidenceFromKit(run: KitRun, queryBase?: string): LifecycleErasureEvidence | undefined {
  if (!ownerRowsFromKit(run)) return undefined;
  const offer = ownerEndingsFromKit(run).view;
  const routes = run.parameters.routes;
  const obj = (value: unknown): Row => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Row) : {});
  // AS-44: a source value only the suite knows, seeded through the kit's `ingest` route into the cast's primary
  // stream on the first connection, so the terminal record can be judged for omitting it after erasure. Seeded
  // lazily once; a kit with no ingest route, no query base or no first connection offers no sentinel member.
  const sentinel = `Lifecycle sentinel ${randomUUID()}`;
  let seeded: Promise<boolean> | undefined;
  return {
    ...(routes?.lifecycleHistory && routes?.ownerGrants && offer && {
      // The terminal record whole: the grant's row of the owner's grant list and the owner's lifecycle history,
      // exactly as served (nothing projected away); grantId/endedAt/completedAt copy values those replies carry.
      readTerminalRecord: async (grantId: string) => {
        const historyRoute = routes.lifecycleHistory;
        if (!historyRoute) return null;
        const [listing, sent] = await Promise.all([
          offer("erasure"),
          callRoute(historyRoute, { ...baseValues(run), ...defaultOwnerSourceValues(run) }, routeContext(run)),
        ]);
        const history = sent.reply;
        if (listing.status !== 200 || history.status !== 200) return null;
        const rows = Array.isArray(obj(listing.json).grants) ? (obj(listing.json).grants as readonly unknown[]) : [];
        const row = rows.map(obj).find((entry) => (entry.grantId ?? entry.grant_id) === grantId);
        if (!row) return null;
        const lifecycle = obj(row.lifecycle);
        const stages = obj(obj(lifecycle.erasure).stages);
        const endedAt = instantOf(lifecycle.ended_at);
        const completedAt = instantOf(obj(stages.completion_reported).reported_at);
        return {
          grantId,
          ...(endedAt !== undefined && { endedAt }),
          instruction: { ...(completedAt !== undefined && { completedAt }) },
          grant: row,
          ownerHistory: history.json,
        };
      },
    }),
    ...(queryBase && routes?.ingest && {
      readSourceSentinel: async (accessToken: string) => {
        const ingest = routes.ingest;
        const instance = connectionOf(run, DEFAULT_SOURCE, DEFAULT_NAMES.instances.first);
        if (!ingest || instance === undefined) return null;
        const stream = DEFAULT_NAMES.streams.primary;
        seeded ??= (async () => {
          const values = { ...baseValues(run), ...defaultOwnerSourceValues(run) };
          const context = routeContext(run);
          const minted = mintedOwner(run, context, values);
          const writer = minted ? await minted.writer(instance) : context;
          const sent = await callRoute(
            ingest,
            {
              ...values,
              stream,
              instance,
              instanceId: instance,
              records: [{ id: SOURCE_SENTINEL_RECORD, key: SOURCE_SENTINEL_RECORD, emittedAt: new Date().toISOString(), data: { id: SOURCE_SENTINEL_RECORD, title: sentinel } }],
            },
            writer
          );
          return sent.reply.status >= 200 && sent.reply.status < 300;
        })().catch(() => false);
        if (!(await seeded)) return null;
        const reply = await requestCore(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}/records`, {
          token: accessToken,
          query: { limit: "100" },
        });
        return reply.status === 200 && reply.text.includes(sentinel) ? sentinel : null;
      },
    }),
    // The owner's delete review for one grant (the kit's `ownerOffer` route and its decoder): the statements of its `delete` option, as served.
    ...(run.parameters.routes?.ownerOffer && offer && {
      ownerDeleteProse: async (grantId: string) => {
        const reply = await offer("offer", grantId);
        if (reply.status !== 200) {
          throw new ProductAnswer("erasureEvidence.ownerDeleteProse", { status: reply.status, body: reply.json, request: reply.evidence.request });
        }
        const declaration = declarationFor(ownerLifecycleViewsOf(run), requestUrlOnWire(reply.evidence));
        const decoded = declaration ? decodeOwnerView(declaration, reply.json) : undefined;
        const body = decoded?.json ?? (typeof reply.json === "object" && reply.json !== null ? (reply.json as Record<string, unknown>) : {});
        const rows = Array.isArray(body.grants) ? (body.grants as readonly unknown[]) : [];
        const row = rows.map((entry) => (typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>) : {})).find((entry) => (entry.grantId ?? entry.grant_id) === grantId);
        const deleting = (typeof row?.delete === "object" && row.delete !== null ? row.delete : (row?.options as { delete?: unknown } | undefined)?.delete) as { statements?: unknown } | undefined;
        const statements = deleting?.statements;
        return Array.isArray(statements) && statements.every((line) => typeof line === "string") ? { grantId, statements: statements as string[] } : null;
      },
    }),
    instruction: async (grantId) => {
      const row = await rowOf(run, grantId);
      const acceptedAt = instantOf(row?.acceptedAt);
      if (!row || acceptedAt === undefined) return null;
      const firstReturnedAt = instantOf(row.firstReturnedAt);
      const receiptAt = instantOf(row.receipt);
      const completedAt = instantOf(row.completionReportedAt);
      return { acceptedAt, exceptions: retainedHistoryOf(row.exceptions) as Exceptions, ...(firstReturnedAt !== undefined && { firstReturnedAt }), ...(receiptAt !== undefined && { receiptAt }), ...(completedAt !== undefined && { completedAt }) };
    },
  };
}

/** The owner's receipt stage, receipt time and deletion date for one grant's erasure instruction; null with no stage shown. */
export function ownerReceiptViewFromKit(run: KitRun): ((grantId: string) => Promise<OwnerReceiptView | null>) | undefined {
  if (!ownerRowsFromKit(run)) return undefined;
  return async (grantId) => {
    const row = await rowOf(run, grantId);
    const stage = stageOf(row?.stage);
    if (!row || stage === undefined) return null;
    const receiptAt = instantOf(row.receipt);
    const deletionDate = instantOf(row.deletionDate);
    return { stage, ...(receiptAt !== undefined && { receiptAt }), ...(deletionDate !== undefined && { deletionDate }) };
  };
}

const DUTIES = /\b(?:must|should|are to|is to) (?:stop using|delete)\b/iu;

/** The statements the owner is shown after choosing delete, read for the two things Core asks the confirmation to separate. */
export function ownerErasureConfirmationFromKit(run: KitRun): ((grantId: string) => Promise<OwnerErasureConfirmation | null>) | undefined {
  if (!ownerRowsFromKit(run)) return undefined;
  const declared = (run.parameters.clientDutyWords ?? []).map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  const statesDuty = (line: string): boolean => DUTIES.test(line) || declared.some((entry) => line.toLowerCase().includes(entry));
  return async (grantId) => {
    const row = await rowOf(run, grantId);
    const statements = Array.isArray(row?.statements) ? row.statements.filter((line): line is string => typeof line === "string" && line.trim() !== "") : [];
    if (statements.length === 0) return null;
    return { clientDutiesShown: statements.some(statesDuty), remoteDeletionUnproven: statements.some((line) => UNPROVEN_DELETION.test(line)) };
  };
}

const asRow = (value: unknown): Row => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Row) : {});

/** The owner's words for one disposition: its statements, else the text fields the row carries. Nothing is invented. */
function dispositionText(value: unknown): string {
  if (typeof value === "string") return value;
  const row = asRow(value);
  if (Array.isArray(row.statements)) return row.statements.filter((line): line is string => typeof line === "string").join("\n");
  return Object.values(row)
    .flatMap((field) => (typeof field === "string" ? [field] : Array.isArray(field) ? field.filter((line): line is string => typeof line === "string") : []))
    .join("\n");
}

/**
 * The owner's narrowing review of one grant on the kit path (7.12-1, 7.15-10): the row for the grant on the
 * `ownerNarrowOffer` route, else `ownerOffer`, read through the kit's decoder, with `finish` sending the chosen disposition on the ending route the kit
 * declares (`grantsEnd`, else `grantEnd`/`grantErase`). No offer route or no ending route: no member, so the case
 * stops naming `family.narrowing` instead of judging a review the suite made up.
 */
export function narrowingFromKit(run: KitRun): AuthorizationFamily["narrowing"] {
  const routes = run.parameters.routes;
  const offered = routes?.ownerNarrowOffer ?? routes?.ownerOffer;
  const endings = ownerEndingsFromKit(offered ? { ...run, parameters: { ...run.parameters, routes: { ...routes, ownerOffer: offered } } } : run);
  const submit = endings.interactive?.submit ?? endings.programmatic?.submit;
  if (!offered || !endings.view || !submit) return undefined;
  const offer = endings.view;
  return async (grantId: string) => {
    const reply = await offer("offer", grantId);
    if (reply.status !== 200) {
      throw new ProductAnswer("narrowing", { status: reply.status, body: reply.json, request: reply.evidence.request });
    }
    const declaration = declarationFor(ownerLifecycleViewsOf(run), requestUrlOnWire(reply.evidence));
    const decoded = declaration ? decodeOwnerView(declaration, reply.json) : undefined;
    const body = asRow(decoded?.json ?? reply.json);
    const rows = Array.isArray(body.grants) ? body.grants : [];
    const row = rows.map(asRow).find((entry) => (entry.grantId ?? entry.grant_id) === grantId);
    if (!row) return null;
    const options = asRow(row.options);
    const selected = row.selected ?? options.selected;
    return {
      keep: dispositionText(row.keep ?? options.keep),
      delete: dispositionText(row.delete ?? options.delete),
      preselected: selected === "keep" || selected === "delete" ? selected : null,
      readState: typeof row.readState === "string" ? row.readState : null,
      finish: async (disposition: "keep" | "delete") => {
        const sent = await submit({ grantId }, { [grantId]: disposition });
        if (sent.status < 200 || sent.status >= 300) {
          throw new ProductAnswer("narrowing.finish", { status: sent.status, body: sent.json, request: sent.evidence.request });
        }
      },
    };
  };
}
