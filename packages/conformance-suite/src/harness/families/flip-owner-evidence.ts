// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the owner's grant list says about one erasure instruction, read through the kit's `ownerGrants` route and the kit's
// own `ownerLifecycleView` decoder. The suite names the facts it judges (acceptedAt, firstReturnedAt, receipt, completionReportedAt,
// exceptions, stage, deletionDate, statements); the kit says where the product keeps each. A fact the decoder does not
// name is not read, so the member answers null (no record) and the case stays not run or inconclusive, never passed.

import type { LifecycleErasureEvidence } from "../lifecycle-deployment.ts";
import { requestUrlOnWire } from "../http.ts";
import { type KitRun, ownerLifecycleViewsOf } from "../kit/kit-config.ts";
import { declarationFor, decodeOwnerView } from "../owner-view-decoder.ts";
import { ProductAnswer } from "../product-answer.ts";
import { ownerEndingsFromKit } from "../seed/owner-ending-routes.ts";
import type { AuthorizationFamily } from "./authorization.ts";
import type { OwnerErasureConfirmation, OwnerReceiptView } from "./tokens.ts";
import { instantOf, ownerRowsFromKit, retainedHistoryOf, stageOf } from "./flip-owner-lifecycle.ts";

type Row = Readonly<Record<string, unknown>>;
type Exceptions = Awaited<ReturnType<LifecycleErasureEvidence["instruction"]>> extends infer R ? (R extends { exceptions: infer E } ? E : never) : never;

const rowOf = async (run: KitRun, grantId: string): Promise<Row | undefined | null> => {
  const read = ownerRowsFromKit(run);
  if (!read) return null;
  return (await read("erasure")).find((row) => row.grantId === grantId);
};

/** The persisted instruction of one grant, as the owner's grant list reports it. Undefined when the kit has no grant list. */
export function erasureEvidenceFromKit(run: KitRun): LifecycleErasureEvidence | undefined {
  if (!ownerRowsFromKit(run)) return undefined;
  const offer = ownerEndingsFromKit(run).view;
  return {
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
const UNPROVEN = /\bnot proof (?:of )?(?:remote )?deletion\b/iu;

/** The statements the owner is shown after choosing delete, read for the two things Core asks the confirmation to separate. */
export function ownerErasureConfirmationFromKit(run: KitRun): ((grantId: string) => Promise<OwnerErasureConfirmation | null>) | undefined {
  if (!ownerRowsFromKit(run)) return undefined;
  return async (grantId) => {
    const row = await rowOf(run, grantId);
    const statements = Array.isArray(row?.statements) ? row.statements.filter((line): line is string => typeof line === "string" && line.trim() !== "") : [];
    if (statements.length === 0) return null;
    return { clientDutiesShown: statements.some((line) => DUTIES.test(line)), remoteDeletionUnproven: statements.some((line) => UNPROVEN.test(line)) };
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
 * The owner's narrowing review of one grant on the kit path (7.12-1, 7.15-10): the `ownerOffer` route's row for the
 * grant, read through the kit's decoder, with `finish` sending the chosen disposition on the ending route the kit
 * declares (`grantsEnd`, else `grantEnd`/`grantErase`). No offer route or no ending route: no member, so the case
 * stops naming `family.narrowing` instead of judging a review the suite made up.
 */
export function narrowingFromKit(run: KitRun): AuthorizationFamily["narrowing"] {
  const routes = run.parameters.routes;
  const endings = ownerEndingsFromKit(run);
  const submit = endings.interactive?.submit ?? endings.programmatic?.submit;
  if (!routes?.ownerOffer || !endings.view || !submit) return undefined;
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
