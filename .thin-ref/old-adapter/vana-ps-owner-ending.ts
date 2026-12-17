// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the owner is shown when ending or narrowing a grant, read from the routes the owner's own app reads.
//
// Two members use it: the authorization family's `narrowing(grantId)` (the review before the owner's final choice)
// and the token family's `observeOwnerErasureConfirmation` (what the owner sees after choosing delete). Both only
// read what the server answers; the choice itself is the kit's existing owner ending (POST /pdpp/v1/revoke).
// Nothing here writes the text the owner sees, and a reply the server does not give leaves the member returning null.
//
// In the Account entry (the owner reads Account's screens, not the server's JSON) the choice and the receipt view are read
// on Account's screen (vana-account-owner-screens.ts); the server's reply is read beside it to say which grant, which app
// and which source the screen is read for, and for the statements the signed readings are bound to.

import { ProductAnswer, stop } from "@pdpp/conformance-suite";
import { compareNarrowing, narrowingOnAccount } from "./vana-account-owner-controls.ts";
import { erasureOnAccount, instantOf } from "./vana-account-owner-screens.ts";
import { inAccountEntry } from "./vana-account-routes.ts";
import type { OwnerActionWhy } from "./vana-owner-action-path.ts";

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0) : [];

/** What the owner's ending routes need from the kit's wiring: the server, an owner token per source, and the ending itself. */
export interface OwnerEndingRoutes {
  readonly baseUrl: string;
  /** End the grant on the server's route; `why` is the reason it is not on the screen, for the ledger line. */
  readonly end: (grantId: string, disposition: "keep" | "delete", servedBy?: string, why?: OwnerActionWhy) => Promise<void>;
  /** Narrow the grant on Account's screen: true when it was pressed there, otherwise the reason nothing was sent (the ending then goes on its route with that reason). */
  readonly narrow?: (grantId: string, disposition: "keep" | "delete", servedBy?: string) => Promise<true | { readonly route: OwnerActionWhy }>;
  readonly http: typeof fetch;
  /** The owner's bearer for one source; the server scopes an owner token to one source. */
  readonly ownerFor: (sourceId: string) => Promise<string>;
  /** The sources to try, the deployment's own first. */
  readonly sources: () => readonly string[];
}

/** One GET with the owner's token for each source until the server serves the grant (it answers another source's grant 403 or 404). */
async function ownerRead(routes: OwnerEndingRoutes, path: string, name: string, only?: string) {
  let last: { status: number; body: unknown } = { status: 0, body: undefined };
  for (const sourceId of only === undefined ? routes.sources() : [only]) {
    // biome-ignore lint/performance/noAwaitInLoops: the next source is tried only when this one's token is not served
    const owner = await routes.ownerFor(sourceId);
    const response = await routes.http(`${routes.baseUrl}${path}`, { headers: { authorization: `Bearer ${owner}` } });
    const body = (await response.json().catch(() => undefined)) as unknown;
    if (response.ok) {
      return { status: response.status, body, source: sourceId };
    }
    last = { status: response.status, body };
    if (response.status !== 403 && response.status !== 404) {
      break;
    }
  }
  // The server's own refusal, passed through unchanged.
  throw new ProductAnswer(name, { status: last.status, body: last.body, request: { method: "GET", url: `${routes.baseUrl}${path}` } });
}

/**
 * The owner's review for narrowing one grant, before the final choice (GET /pdpp/v1/owner/grants/affected?action=narrowing).
 * `keep` and `delete` are the statements the server gives for each option, in the order it gives them; `preselected` is
 * what the server preselects (Core says neither). Returns null when the reply carries no entry for the grant or no text
 * for an option, so a review the owner was not shown is never filled in by the kit.
 */
export function vanaNarrowing(routes: OwnerEndingRoutes) {
  return async (grantId: string) => {
    const query = new URLSearchParams({ action: "narrowing", grant_id: grantId });
    const answer = await ownerRead(routes, `/pdpp/v1/owner/grants/affected?${query.toString()}`, "ownerReview");
    const entry = object(
      (Array.isArray(object(answer.body).grants) ? (object(answer.body).grants as unknown[]) : []).find(
        (grant) => object(grant).grant_id === grantId
      )
    );
    const options = object(entry.options);
    const keepOption = object(options.keep);
    const keep = [keepOption.surviving_use, keepOption.retention_limit]
      .filter((line): line is string => typeof line === "string" && line.trim().length > 0)
      .join("\n");
    const remove = strings(object(options.delete).statements).join("\n");
    if (keep.length === 0 || remove.length === 0) {
      return null;
    }
    const onScreen = inAccountEntry() ? await narrowingOnScreen(routes, answer, grantId) : undefined;
    return {
      // On Account's screen the statements are the ones the screen states (checked against the server's above).
      keep: onScreen ? onScreen.keep : keep,
      delete: onScreen ? onScreen.delete : remove,
      // The read state this view states for the grant (the server's `read_state`), so the case need not observe it twice.
      readState: typeof entry.read_state === "string" ? entry.read_state : null,
      // What the owner is shown is what is checked on the screen; the server's own `preselected` is not the owner's view.
      preselected: (onScreen
        ? onScreen.preselected
        : entry.preselected === "keep" || entry.preselected === "delete"
          ? entry.preselected
          : null) as "keep" | "delete" | null,
      // The ending uses the token of the source whose owner route served this grant's review (a 200 on this read).
      finish: (disposition: "keep" | "delete") => finishNarrowing(routes, grantId, disposition, answer.source, onScreen !== undefined),
    };
  };
}

/**
 * The ending after a narrowing review: the owner presses "End and ask for less" the dialog just read when the screen path
 * takes it (Account entry); otherwise the ending goes on its route, and the route's ledger line carries the reason the
 * screen path decided on, unchanged.
 */
export async function finishNarrowing(routes: OwnerEndingRoutes, grantId: string, disposition: "keep" | "delete", source: string, reviewedOnScreen: boolean): Promise<void> {
  const pressed = reviewedOnScreen && routes.narrow ? await routes.narrow(grantId, disposition, source) : undefined;
  if (pressed === true) return;
  await routes.end(grantId, disposition, source, pressed?.route);
}

/**
 * Account's "End and ask for less" for the grant: the two steps the owner is shown, read as text. The keep and delete
 * statements are what the screen states (the readings of the narrowing sentences are made from them, not from the server's
 * reply); the screen is also compared, word for word, with the server's own narrowing review of the same grant, and a
 * screen that differs, or has no such control, ends the case naming the difference.
 */
async function narrowingOnScreen(
  routes: OwnerEndingRoutes,
  answer: { readonly body: unknown; readonly source: string },
  grantId: string
): Promise<{ keep: string; delete: string; preselected: "keep" | "delete" | null }> {
  const shown = await narrowingOnAccount(routes.baseUrl, answer.source, grantId);
  if (!shown.opened || !shown.row) throw stop.control("account-screen.narrowing", `Account's grants screen shows no "End and ask for less" for grant ${grantId}`);
  const found = compareNarrowing(shown, answer.body, grantId);
  if (found.length > 0) throw stop.control("account-screen.narrowing", `Account's reduce-access choice differs from the server's narrowing review for grant ${grantId}: ${found.join("; ")}`);
  return {
    keep: (shown.row.keepLines ?? []).join("\n"),
    delete: (shown.row.deleteLines ?? []).join("\n"),
    preselected: shown.row.keepChecked ? "keep" : shown.row.deleteChecked ? "delete" : null,
  };
}

/**
 * The delete statements the owner's grant view carries once the owner has chosen delete (GET /pdpp/v1/grants,
 * the grant's lifecycle.erasure.statements), read for the two things Core asks the confirmation to separate: the
 * duties the app takes on, and that they are not proof the app deleted anything. Each boolean is read from the
 * reply's own sentences; a reply with no statements for the grant is not read (null).
 */
export function vanaErasureConfirmation(routes: OwnerEndingRoutes) {
  return async (grantId: string) => {
    const answer = await ownerRead(routes, "/pdpp/v1/grants", "ownerReview");
    const grants = Array.isArray(object(answer.body).grants) ? (object(answer.body).grants as unknown[]) : [];
    const entry = object(grants.find((grant) => object(grant).grant_id === grantId));
    const statements = strings(object(object(entry.lifecycle).erasure).statements);
    if (statements.length === 0) {
      return null;
    }
    return {
      clientDutiesShown: statements.some((line) => /\b(?:the app|it) must (?:stop using|delete)\b/iu.test(line)),
      remoteDeletionUnproven: statements.some((line) => /\bnot proof of remote deletion\b/iu.test(line)),
    };
  };
}

/**
 * The receipt stage the owner's grant view shows for a grant's erasure instruction (GET /pdpp/v1/grants, the grant's
 * lifecycle.erasure): its latest stage, the receipt time the client reported, and the deletion date. Only what the
 * server's own reply carries is read; a reply with no erasure entry for the grant is not read (null). The case wraps
 * this read in `decidingRun`, so it is kept as an exchange the verdict rests on.
 */
export function vanaOwnerReceiptView(routes: OwnerEndingRoutes) {
  return async (grantId: string) => {
    if (inAccountEntry()) return await receiptOnScreen(routes, grantId);
    const answer = await ownerRead(routes, "/pdpp/v1/grants", "ownerReview");
    const grants = Array.isArray(object(answer.body).grants) ? (object(answer.body).grants as unknown[]) : [];
    const erasure = object(object(object(grants.find((grant) => object(grant).grant_id === grantId)).lifecycle).erasure);
    const stage = typeof erasure.latest_stage === "string" ? erasure.latest_stage.replaceAll("_", "-") : undefined;
    if (stage === undefined) {
      return null;
    }
    const time = (value: unknown): number | undefined => {
      const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
      return Number.isFinite(at) ? at : undefined;
    };
    const receiptAt = time(object(object(erasure.stages).receipt_reported).reported_at);
    const deletionDate = time(erasure.deletion_due_by);
    return {
      stage,
      ...(receiptAt !== undefined && { receiptAt }),
      ...(deletionDate !== undefined && { deletionDate }),
    };
  };
}

/**
 * The receipt stage on Account's grants screen: the stage the screen lists deepest for the grant's erasure request, a
 * receipt time only when the screen lists "receipt reported", a deletion date only when the screen states one. The screen
 * gives days; a case that compares an instant is given the server's instant when it falls on the day the screen states
 * (the server's grant list is read for that instant alone, never for whether a receipt or a date is shown).
 */
async function receiptOnScreen(routes: OwnerEndingRoutes, grantId: string) {
  const seen = await erasureOnAccount(routes.baseUrl, routes.sources(), grantId);
  if (!seen.row || seen.stage === null) return null;
  const served = await servedInstants(routes, grantId);
  const receiptDay = seen.stageDays.get("receipt-reported");
  return {
    stage: seen.stage,
    ...(receiptDay !== undefined && { receiptAt: instantOf(receiptDay, served.receiptAt) }),
    ...(seen.deletionDay !== null && { deletionDate: instantOf(seen.deletionDay, served.deletionDate) }),
  };
}

/** The server's instants for a grant's receipt and deletion date, when it states them; used only to refine a day the screen states. */
async function servedInstants(routes: OwnerEndingRoutes, grantId: string): Promise<{ receiptAt?: number; deletionDate?: number }> {
  try {
    const answer = await ownerRead(routes, "/pdpp/v1/grants", "ownerReview");
    const grants = Array.isArray(object(answer.body).grants) ? (object(answer.body).grants as unknown[]) : [];
    const erasure = object(object(object(grants.find((grant) => object(grant).grant_id === grantId)).lifecycle).erasure);
    const time = (value: unknown): number | undefined => {
      const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
      return Number.isFinite(at) ? at : undefined;
    };
    const receiptAt = time(object(object(erasure.stages).receipt_reported).reported_at);
    const deletionDate = time(erasure.deletion_due_by);
    return { ...(receiptAt !== undefined && { receiptAt }), ...(deletionDate !== undefined && { deletionDate }) };
  } catch {
    return {};
  }
}
