// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An ending the owner presses on Vana Account's own screen: open the end-access choice, pick keep or delete for each
// grant, press confirm, and read the state the screen then shows. The server and the app are observed after it as
// before; only the owner's action moves from the server's owner route to the screen a person uses.
//
// What goes through the screen, and what stays on its route, is decided here, in one place, from what the owner's review
// of the ending lists (GET .../owner/grants/affected) and what the screen offers:
//
//   - the grants the case ends are every active grant of one app (and the earlier-ended grants of that app have the
//     case's own choice): the app's "End access";
//   - the grant the case ends or decides is one that already ended and still holds data: that grant's own button;
//   - one active grant of an app with other active grants: the grant's own "End this access" when the screen shows it,
//     else the screen would end more than the case asks, and the case stays on the route.
//
// A case that sends a missing or invalid choice, arms a fault, or names a grant the server does not list stays on the
// route: a screen cannot send those. A screen that does not do what the server says it will (other grants, an effect
// the review does not list), or an ending that the screen reports as refused or unconfirmed, ends the case as a
// finding naming the difference. It never falls back to the route in silence.
import type { PdppResponse } from "@pdpp/conformance-suite";
import { pdppRequest, recordProductExchange, stop } from "@pdpp/conformance-suite";
import { SCREEN, type EndDialogRow } from "./vana-account-owner-screens.ts";
import { inAccountEntry, ownerPageFor } from "./vana-account-routes.ts";
import { openGrantsList } from "./vana-account-screens.ts";
import { recordOwnerAction, WHY, type OwnerAction, type OwnerActionWhy } from "./vana-owner-action-path.ts";
import type { ObservedExchange, ObservedFilter, ScreenPage } from "./vana-ps-page.ts";

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);

/** The ids of the end-access choice's confirm control and of the states the screen shows after it (Account's pdpp-end-grants-dialog.tsx). */
export const ENDING_SCREEN = {
  confirm: "pdpp-end-grants-confirm",
  /** In order of the owner's answer: 200, 202, 503, a refusal, an answer Account could not read. */
  outcome: [
    ["pdpp-end-grants-complete", "complete"],
    ["pdpp-end-grants-pending", "pending"],
    ["pdpp-end-grants-partial", "partial"],
    ["pdpp-end-grants-error", "refused"],
    ["pdpp-end-grants-unconfirmed", "unconfirmed"],
  ] as readonly (readonly [string, ScreenOutcome])[],
  /** The wait for the owner's answer to show. */
  answerMs: 60_000,
} as const;

export type ScreenOutcome = "complete" | "pending" | "partial" | "refused" | "unconfirmed";

/**
 * Thrown, before anything is sent, when the case's own window opened between the kit's check and the press of confirm: the
 * ending goes on its route with this reason instead.
 */
export class RouteInstead extends Error {
  readonly why: OwnerActionWhy;
  constructor(why: OwnerActionWhy) {
    super(`the ending goes on its route: ${why}`);
    this.why = why;
  }
}

/** What the owner's own review lists for one grant of an ending. */
export interface AffectedGrant {
  readonly grantId: string;
  readonly clientId: string;
  /** The source whose grants list the grant is on. */
  readonly sourceId: string;
  /** "end" for an active grant; "record" for one that already ended. */
  readonly effect: string;
  /** The choice the server has locked for the grant, if any. */
  readonly locked: "keep" | "delete" | null;
  /** The statements the review gives for deleting, in the server's order. */
  readonly deleteStatements?: readonly string[];
}

/** An owner's review of an ending, as the kit reads it from the server: null when the server did not list it (not a 200). */
export type AffectedReader = (query: Readonly<Record<string, string | readonly string[]>>) => Promise<readonly AffectedGrant[] | null>;

const statementsOf = (grant: Json): string[] => {
  const statements = object(object(grant.options).delete).statements;
  return Array.isArray(statements) ? statements.filter((line): line is string => typeof line === "string" && line.trim() !== "") : [];
};

export function affectedGrantsOf(body: unknown): AffectedGrant[] {
  return list(object(body).grants).map((grant) => {
    const locked = grant.disposition_locked;
    return {
      grantId: String(grant.grant_id),
      clientId: String(grant.client_id),
      sourceId: typeof grant.source_id === "string" ? grant.source_id : "",
      effect: String(grant.effect),
      locked: locked === "keep" || locked === "delete" ? locked : null,
      deleteStatements: statementsOf(grant),
    };
  });
}

/** What the case asks to end: grants by id, or every grant of an app. */
export type EndingAsk = { readonly grantIds: readonly string[] } | { readonly clientId: string };

export type Choices = Readonly<Record<string, string>>;

/** Which control the screen is pressed through. */
export type ScreenControl =
  | { readonly kind: "app"; readonly clientId: string }
  | { readonly kind: "ended-grant"; readonly grantId: string }
  | { readonly kind: "active-grant"; readonly grantId: string };

export type EndingPlan =
  | {
      readonly screen: true;
      readonly control: ScreenControl;
      /** The grants the screen's choice must list, with the effect the review gave each. */
      readonly rows: ReadonlyMap<string, AffectedGrant>;
      readonly choices: Readonly<Record<string, "keep" | "delete">>;
      readonly action: OwnerAction;
    }
  | { readonly screen: false; readonly why: OwnerActionWhy };

const route = (why: OwnerActionWhy): EndingPlan => ({ screen: false, why });
const isChoice = (value: unknown): value is "keep" | "delete" => value === "keep" || value === "delete";

/**
 * Decide how the owner ends this on the screen, or why it stays on the route. A pure function of the ask, the choices
 * the case sends and what the server's own review lists.
 */
export async function planEnding(input: {
  readonly ask: EndingAsk;
  readonly choices: Choices;
  readonly affected: AffectedReader;
  /** A fault or a timing is armed for the request just before it is sent. */
  readonly timed: boolean;
  /** Plan as if the case chose this for every grant (to find the control a choice would be pressed through). */
  readonly assume?: "keep";
}): Promise<EndingPlan> {
  if (input.timed) return route(WHY.timed);
  const asked = "grantIds" in input.ask ? input.ask.grantIds : [];
  if ("grantIds" in input.ask && asked.length === 0) return route(WHY.choiceProbe);
  const named = "grantIds" in input.ask ? await input.affected({ action: "revoke", grant_id: asked }) : await input.affected({ action: "disconnect_client", client_id: input.ask.clientId });
  if (named === null || named.length === 0) return route(WHY.unlisted);
  const clients = new Set(named.map((grant) => grant.clientId));
  if (clients.size !== 1) return route(WHY.wider);
  // One list on the screen belongs to one source: grants of two sources are not one screen's action.
  const sources = new Set(named.map((grant) => grant.sourceId).filter((id) => id !== ""));
  if (sources.size > 1) return route(WHY.wider);
  const [clientId] = [...clients] as [string];
  const given: Choices = input.assume === undefined ? input.choices : Object.fromEntries(named.map((grant) => [grant.grantId, input.assume as string]));
  const sent = Object.keys(given);
  // The grants the server will end or record are each given a valid choice, and the case sends no choice for any other grant.
  const caseGrants = new Set(named.map((grant) => grant.grantId));
  if (sent.some((id) => !caseGrants.has(id))) return route(WHY.choiceProbe);
  const choices: Record<string, "keep" | "delete"> = {};
  for (const grant of named) {
    const choice = given[grant.grantId];
    if (grant.locked !== null) {
      // A locked choice is the screen's, not the case's; a different one cannot be pressed.
      if (choice !== undefined && choice !== grant.locked) return route(WHY.choiceProbe);
      continue;
    }
    if (!isChoice(choice)) return route(WHY.choiceProbe);
    choices[grant.grantId] = choice;
  }
  const active = named.filter((grant) => grant.effect === "end");
  const ended = named.filter((grant) => grant.effect === "record");
  const rowsOf = (grants: readonly AffectedGrant[]) => new Map(grants.map((grant) => [grant.grantId, grant] as const));
  if ("clientId" in input.ask) {
    return { screen: true, control: { kind: "app", clientId }, rows: rowsOf(named), choices, action: "end-app" };
  }
  // The grants the case names: what the app's "End access" would act on is every active grant of the app and each ended
  // grant that still needs a choice.
  const whole = await input.affected({ action: "disconnect_client", client_id: clientId });
  if (whole === null) return route(WHY.unlisted);
  const wholeActive = whole.filter((grant) => grant.effect === "end").map((grant) => grant.grantId);
  const caseActive = active.map((grant) => grant.grantId);
  if (active.length > 0) {
    const sameActive = wholeActive.length === caseActive.length && wholeActive.every((id) => caseActive.includes(id));
    if (sameActive) {
      // The app's "End access" also lists the app's ended grants that still need a choice: the case must have chosen for each.
      const needed = whole.filter((grant) => grant.effect === "record" && grant.locked === null);
      if (needed.some((grant) => !isChoice(input.assume ?? input.choices[grant.grantId]))) return route(WHY.wider);
      const chosen = { ...choices };
      for (const grant of needed) chosen[grant.grantId] = (input.assume ?? input.choices[grant.grantId]) as "keep" | "delete";
      return { screen: true, control: { kind: "app", clientId }, rows: rowsOf(whole), choices: chosen, action: caseActive.length === 1 && ended.length === 0 ? "end-grant" : "end-grants" };
    }
    if (active.length === 1 && ended.length === 0) {
      const only = active[0] as AffectedGrant;
      return { screen: true, control: { kind: "active-grant", grantId: only.grantId }, rows: rowsOf([only]), choices, action: "end-grant" };
    }
    return route(WHY.wider);
  }
  if (ended.length === 1) {
    const only = ended[0] as AffectedGrant;
    return { screen: true, control: { kind: "ended-grant", grantId: only.grantId }, rows: rowsOf([only]), choices, action: "choose-held-data" };
  }
  return route(WHY.wider);
}

/** What the screen showed for an ending that was pressed. */
export interface ScreenEnding {
  readonly outcome: ScreenOutcome;
  /** The owner's answer the screen's state stands for: 200, 202, 503. */
  readonly status: number;
  readonly acknowledged: boolean;
  /** The dialog's text before confirm, and the state's text after it, for the case's evidence. */
  readonly text: string;
  /** What the page itself sent to Account's ending route when confirm was pressed, and the answer it got. */
  readonly sent: ObservedExchange | null;
}

/** Account's route for an ending, which the screen's confirm sends to. */
export const ACCOUNT_ENDING_PATH = "/api/pdpp-grants/end";

const STATUS: Readonly<Record<"complete" | "pending" | "partial", number>> = { complete: 200, pending: 202, partial: 503 };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The button the plan's control names, when the screen shows one. */
async function controlButton(screen: ScreenPage, control: ScreenControl): Promise<string | null> {
  for (const id of controlIds(control)) if ((await screen.count(id)) > 0) return id;
  return null;
}

/** Open the choice on a screen already showing the source's grants; null when the screen has no such control. */
async function openChoice(screen: ScreenPage, sourceId: string, control: ScreenControl): Promise<boolean> {
  await openGrantsList(screen, sourceId);
  const button = await controlButton(screen, control);
  if (button === null) return false;
  await screen.click(button);
  if (!(await screen.waitFor(SCREEN.id.choiceList, 30_000))) {
    throw stop.control("account-screen.end-access", `Account's ${button} did not open the end-access choice`);
  }
  return true;
}

/** The grants the open choice lists, each as the screen shows it. A grant listed twice is a finding: a map would hide it. */
async function shownRows(screen: ScreenPage): Promise<Map<string, Pick<EndDialogRow, "locked" | "keepChecked" | "deleteChecked">>> {
  const rows = new Map<string, Pick<EndDialogRow, "locked" | "keepChecked" | "deleteChecked">>();
  for (const { id } of await screen.prefixed(SCREEN.id.grantPrefix)) {
    const grantId = id.slice(SCREEN.id.grantPrefix.length);
    if (rows.has(grantId)) throw stop.control("account-screen.end-access", `Account's end-access choice lists grant ${grantId} more than once`);
    rows.set(grantId, {
      locked: (await screen.count(SCREEN.id.locked(grantId))) > 0,
      keepChecked: await screen.checked(SCREEN.id.option("keep", grantId)),
      deleteChecked: await screen.checked(SCREEN.id.option("delete", grantId)),
    });
  }
  return rows;
}

/** The test ids a plan's control may be pressed through. */
export function controlIds(control: ScreenControl): readonly string[] {
  return control.kind === "app"
    ? [SCREEN.id.clientEnd(control.clientId)]
    : control.kind === "ended-grant"
      ? [SCREEN.id.grantChoose(control.grantId), SCREEN.id.grantEnd(control.grantId)]
      : [SCREEN.id.grantEnd(control.grantId)];
}

/** The kit's pressing of the plan on a screen. Returns null, having changed nothing, when the screen has no such control. */
export async function pressEnding(screen: ScreenPage, sourceId: string, plan: Extract<EndingPlan, { screen: true }>, guard?: () => boolean): Promise<ScreenEnding | null> {
  if (!(await openChoice(screen, sourceId, plan.control))) return null;
  const shown = await shownRows(screen);
  const expected = [...plan.rows.keys()].sort();
  const found = [...shown.keys()].sort();
  if (expected.join(",") !== found.join(",")) {
    throw stop.control("account-screen.end-access", `Account's end-access choice lists ${found.join(", ") || "no grants"} where the server's review lists ${expected.join(", ")}`);
  }
  for (const [grantId, row] of plan.rows) {
    const shownRow = shown.get(grantId);
    if (row.locked !== null) {
      if (!shownRow?.locked) throw stop.control("account-screen.end-access", `Account's end-access choice does not show the choice the server locked for ${grantId}`);
      // The locked row must show the value the server locked, not only a marker that a choice is locked.
      if ((row.locked === "delete" ? shownRow.deleteChecked : shownRow.keepChecked) !== true) {
        throw stop.control("account-screen.end-access", `Account's end-access choice locks grant ${grantId} but does not show "${row.locked}" chosen, the value the server locked`);
      }
      continue;
    }
    if (shownRow?.locked) throw stop.control("account-screen.end-access", `Account's end-access choice locks grant ${grantId} where the server's review locks nothing`);
    const choice = plan.choices[grantId] as "keep" | "delete";
    await screen.click(SCREEN.id.option(choice, grantId));
    if ((await screen.checked(SCREEN.id.option(choice, grantId))) !== true) {
      throw stop.control("account-screen.end-access", `Account's end-access choice did not show "${choice}" chosen for ${grantId} after it was pressed`);
    }
  }
  if ((await screen.attr(ENDING_SCREEN.confirm, "disabled")) !== null) {
    throw stop.control("account-screen.end-access", "Account's end-access choice kept its confirm control disabled with a choice made for every grant");
  }
  const target: PressTarget = plan.control.kind === "app" ? { kind: "app", clientId: plan.control.clientId } : { kind: "grants", grantIds: [...plan.rows.keys()] };
  return await confirmAndRead(screen, ACCOUNT_ENDING_PATH, guard, target);
}

/** How long the kit waits, after the press, for the product's answer to it and for the page to show it (a test shortens it). */
export const ANSWER_WAIT: { ms: number } = { ms: ENDING_SCREEN.answerMs };

/** The outcome states of the dialog that are shown now (a hidden element is not a state the page is in). */
async function shownOutcomes(screen: ScreenPage): Promise<ScreenOutcome[]> {
  const shown: ScreenOutcome[] = [];
  for (const [id, kind] of ENDING_SCREEN.outcome) {
    // biome-ignore lint/performance/noAwaitInLoops: one element at a time
    const here = screen.visible ? await screen.visible(id) : (await screen.count(id)) > 0;
    if (here) shown.push(kind);
  }
  return shown;
}

/** The outcome that stands for the product's answer to the press, among those shown; refusals stand for any non-answer. */
function agreeing(shown: readonly ScreenOutcome[], status: number): ScreenOutcome | undefined {
  const answered = (Object.entries(STATUS) as [ScreenOutcome, number][]).find(([, code]) => code === status)?.[0];
  return answered !== undefined ? shown.find((kind) => kind === answered) : shown.find((kind) => kind === "refused" || kind === "unconfirmed");
}

/**
 * What the press is for, in the member Account's control puts it in (apps/account lib/pdpp-consent/browser-grant-ending.ts):
 * the app-level "End access" sends `client_id` and no `grant_ids`; a grant's own control sends `grant_ids` (its grants);
 * "Ask the app to delete it" and "Delete when access ends" send `grant_id`.
 */
export type PressTarget =
  | { readonly kind: "app"; readonly clientId: string }
  | { readonly kind: "grants"; readonly grantIds: readonly string[] }
  | { readonly kind: "erasure"; readonly grantId: string };

/** The filter that picks the press's own request among the page's, from where the control puts its target. */
export function filterFor(target: PressTarget, since: number): ObservedFilter {
  return {
    since,
    method: "POST",
    ...(target.kind === "app" && { bodyIs: { client_id: target.clientId }, bodyLacks: ["grant_ids"] }),
    ...(target.kind === "grants" && { bodyIs: { grant_ids: target.grantIds } }),
    ...(target.kind === "erasure" && { bodyIs: { grant_id: target.grantId } }),
  };
}

/**
 * Press the open dialog's confirm control and read what it did. The proof that the press did something is the product's
 * reply to the request THAT press caused: the first request the page started after the press, a POST to this path (and no
 * longer one) on the page's own server, whose JSON body names the press's target in the member the control puts it in. Its reply
 * is waited for; a later request that is answered sooner never replaces it. The dialog's outcome element is the page's own statement and must be
 * shown now and agree with that reply; an element that was already there, hidden or shown, proves nothing by itself. A
 * refusal, an unconfirmed answer, a reply the screen contradicts, or no reply in time is a finding naming what the page
 * showed; it never falls back to the route.
 */
export async function confirmAndRead(screen: ScreenPage, path: string = ACCOUNT_ENDING_PATH, guard?: () => boolean, target?: PressTarget): Promise<ScreenEnding> {
  const before = (await screen.text(SCREEN.id.dialog)) ?? "";
  // The case's window may have opened while the page was being read: nothing has been sent, so the route takes it.
  if (guard?.()) throw new RouteInstead(WHY.timed);
  // The control is waited for first and the position taken at the press, so a request the page makes by itself while the kit
  // waits for the control is before it.
  let mark = 0;
  if (screen.pressMarked) mark = await screen.pressMarked(ENDING_SCREEN.confirm);
  else {
    mark = screen.mark?.() ?? 0;
    await screen.click(ENDING_SCREEN.confirm);
  }
  const filter = target === undefined ? { since: mark, method: "POST" } : filterFor(target, mark);
  const deadline = Date.now() + ANSWER_WAIT.ms;
  let sent: ObservedExchange | null = null;
  let shown: ScreenOutcome[] = [];
  let outcome: ScreenOutcome | undefined;
  for (;;) {
    sent ??= (await screen.observed?.(path, filter)) ?? null;
    shown = await shownOutcomes(screen);
    outcome = sent === null ? undefined : agreeing(shown, sent.status);
    if (outcome !== undefined || Date.now() >= deadline) break;
    await sleep(250);
  }
  const after = (await screen.text(SCREEN.id.dialog)) ?? "";
  const text = `Before confirm:\n${before}\nAfter confirm:\n${after}`;
  const showing = shown.length > 0 ? shown.map((kind) => `"${kind}"`).join(", ") : "no outcome";
  if (sent === null) {
    throw stop.control("account-screen.end-access", `Account's end-access choice showed ${showing} after confirm was pressed, but the page sent no POST to ${path} for it with an answer within ${Math.round(ANSWER_WAIT.ms / 1000)} seconds, so the screen's state is not proof of the product's answer`);
  }
  if (outcome === undefined) {
    throw stop.control("account-screen.end-access", `Account's end-access choice showed ${showing}, but the page's request to ${path} for this press was answered ${sent.status}${shown.length === 0 ? " and the page showed nothing for it" : ""}: ${after}`);
  }
  if (outcome === "refused" || outcome === "unconfirmed") {
    throw stop.control("account-screen.end-access", `Account's end-access choice showed "${outcome}" after confirm was pressed with a choice made (the page's request was answered ${sent.status}): ${after}`);
  }
  return { outcome, status: sent.status, acknowledged: outcome === "complete", text, sent };
}

/** What a case's ending needs from the process: the page, the review reader and the armed-fault test. */
export interface EndingDeps {
  readonly baseUrl: string;
  readonly sourceId: string;
  readonly affected: AffectedReader;
  readonly timed: () => boolean;
  /** The artifact name the screen's text and picture are kept under. */
  readonly artifact?: string;
  /** The reason to stay on the route when any of these grants ends within what pressing the screen takes, or when that is unknown (see `endingSoonReader`); null otherwise. Absent: not asked. */
  readonly endsSoon?: (grantIds: readonly string[]) => Promise<OwnerActionWhy | null>;
}

/** How long opening Account's page and pressing a control takes at most; a grant that ends sooner is ended on its route. */
export const SCREEN_WINDOW_MS = 180_000;

/**
 * Why an ending stays on its route because of when its grants end, from the owner's grant list (GET /pdpp/v1/grants, each
 * grant's `expires_at`): "timed" when a grant ends within the screen's window; "expiry unknown" when the list does not answer
 * 200, does not list a grant, or gives an end time that cannot be read (nothing is known about when it ends); null when every
 * grant is listed and either has no end or ends later than the window. A grant with no `expires_at` has no end.
 */
export function endingSoonReader(read: (path: string) => Promise<{ readonly status: number; readonly json: unknown }>, now: () => number = Date.now): (grantIds: readonly string[]) => Promise<OwnerActionWhy | null> {
  return async (grantIds) => {
    const reply = await read("/pdpp/v1/grants");
    if (reply.status !== 200) return WHY.expiryUnknown;
    const listed = new Map(list(object(reply.json).grants).map((grant) => [String(grant.grant_id), grant] as const));
    let unknown = false;
    for (const id of grantIds) {
      const grant = listed.get(id);
      if (grant === undefined) {
        unknown = true;
        continue;
      }
      const expiry = grant.expires_at;
      if (expiry === undefined || expiry === null) continue;
      const at = typeof expiry === "string" ? Date.parse(expiry) : Number.NaN;
      if (!Number.isFinite(at)) unknown = true;
      else if (at - now() < SCREEN_WINDOW_MS) return WHY.timed;
    }
    return unknown ? WHY.expiryUnknown : null;
  };
}

/** The screen ending the owner's action became, or why it stays on its route. */
export type EndingResult = { readonly screen: ScreenEnding } | { readonly route: OwnerActionWhy };

/** True once a process has seen the end-access choice refuse to confirm with no choice made. */
let seenNoChoice = false;

/** Make the no-choice observation again (a test's own process state). */
export function forgetNoChoiceObservation(): void {
  seenNoChoice = false;
}

/**
 * With no choice made, Account's end-access choice cannot be confirmed, so no request is sent: read the confirm control
 * disabled on the page, and the server's own review unchanged (every grant still has the effect it had). Made once, the
 * first time a case sends a missing choice, because a screen cannot send one.
 */
export async function observeNoChoice(deps: EndingDeps, ask: EndingAsk): Promise<void> {
  if (seenNoChoice || !inAccountEntry() || deps.timed()) return;
  const page = ownerPageFor(deps.baseUrl);
  if (!page) return;
  const plan = await planEnding({ ask, choices: {}, affected: deps.affected, timed: deps.timed(), assume: "keep" });
  // A choice with every row locked would be confirmable; only one with something to choose is the observation.
  if (!plan.screen || Object.keys(plan.choices).length === 0) return;
  const sourceId = [...plan.rows.values()][0]?.sourceId || deps.sourceId;
  const seen = await page.readScreen(
    "/apps",
    async (screen) => {
      if (!(await openChoice(screen, sourceId, plan.control))) return null;
      const shown = await shownRows(screen);
      const chosen = [...plan.rows.keys()].filter((id) => plan.choices[id] !== undefined && (shown.get(id)?.keepChecked || shown.get(id)?.deleteChecked));
      const disabled = (await screen.attr(ENDING_SCREEN.confirm, "disabled")) !== null;
      await screen.click(SCREEN.id.cancel);
      return { chosen, disabled };
    },
    "end-access-no-choice"
  );
  if (seen === null) return;
  if (seen.chosen.length > 0) throw stop.control("account-screen.end-access", `Account's end-access choice had a choice made for ${seen.chosen.join(", ")} before the owner chose`);
  if (!seen.disabled) throw stop.control("account-screen.end-access", "Account's end-access choice left its confirm control enabled with no choice made");
  const again = await planEnding({ ask, choices: {}, affected: deps.affected, timed: false, assume: "keep" });
  const unchanged = again.screen && [...plan.rows].every(([id, row]) => again.rows.get(id)?.effect === row.effect);
  if (!unchanged) throw stop.control("account-screen.end-access", "The server's review of the ending changed while the owner had chosen nothing on Account's end-access choice");
  seenNoChoice = true;
  recordProductExchange({
    method: "GET",
    url: `${(globalThis.process.env.PDPP_VANA_ACCOUNT_URL ?? "").replace(/\/$/u, "")}/apps#${ENDING_SCREEN.confirm}`,
    requestHeaderNames: [],
    status: 200,
    headers: { "content-type": "text/plain" },
    body: `With no choice made for ${[...plan.rows.keys()].join(", ")}, Account's end-access choice showed ${ENDING_SCREEN.confirm} disabled and the owner pressed cancel; the server's review still lists each grant with the effect it had before (${[...plan.rows].map(([id, row]) => `${id}: ${row.effect}`).join(", ")}).`,
  });
}

/**
 * End on Account's screen when the screen has the control and the case asks what that control does. The ledger line for
 * a screen ending is written here; the line for an ending that stays on its route is the caller's, with the reason this
 * returns.
 */
export async function endThroughAccount(deps: EndingDeps, ask: EndingAsk, choices: Choices, site: string): Promise<EndingResult> {
  // A server with no Account page in front of it (a throwaway server a case opened for itself) has no screen to press. The
  // case's own window is checked first, so a timed ending is never labelled with the absence of a page.
  const page = inAccountEntry() ? ownerPageFor(deps.baseUrl) : undefined;
  if (!page) return { route: deps.timed() ? WHY.timed : WHY.noPage };
  const plan = await planEnding({ ask, choices, affected: deps.affected, timed: deps.timed() });
  if (!plan.screen) {
    if (plan.why === WHY.choiceProbe) await observeNoChoice(deps, ask);
    return { route: plan.why };
  }
  // Only a grant that is still active can end by itself within the screen's window.
  const active = [...plan.rows.values()].filter((row) => row.effect === "end").map((row) => row.grantId);
  const unsure = deps.endsSoon && active.length > 0 ? await deps.endsSoon(active) : null;
  if (unsure !== null) return { route: unsure };
  const startedAt = Date.now();
  const sourceId = [...plan.rows.values()][0]?.sourceId || deps.sourceId;
  let done: { pressed: ScreenEnding | null };
  try {
    done = await page.readScreen(
      "/apps",
      async (screen) => {
        const pressed = await pressEnding(screen, sourceId, plan, deps.timed);
        return { pressed };
      },
      deps.artifact ?? "end-access-pressed"
    );
  } catch (error) {
    // Nothing was sent: the case's window opened before the press, so the ending goes on its route and says why.
    if (error instanceof RouteInstead) return { route: error.why };
    recordOwnerAction({ action: plan.action, path: "screen", route: ENDING_SCREEN.confirm, site, grants: plan.rows.size, ms: Date.now() - startedAt, failed: failureOf(error) });
    throw error;
  }
  if (done.pressed === null) {
    // The page is built to have this control for this ending (the server's review lists the grants it acts on): its absence is a finding, never a reason to use the route.
    const missing = `Account's grants screen shows none of ${controlIds(plan.control).join(" or ")} for the ending the server's review lists (grants ${[...plan.rows.keys()].join(", ")})`;
    recordOwnerAction({ action: plan.action, path: "screen", route: ENDING_SCREEN.confirm, site, grants: plan.rows.size, ms: Date.now() - startedAt, failed: missing });
    throw stop.control("account-screen.end-access", missing);
  }
  recordOwnerAction({ action: plan.action, path: "screen", route: ENDING_SCREEN.confirm, site, grants: plan.rows.size, ms: Date.now() - startedAt, ...(done.pressed.sent?.matching !== undefined && { requests: done.pressed.sent.matching }) });
  recordProductExchange({
    method: "POST",
    url: `${(globalThis.process.env.PDPP_VANA_ACCOUNT_URL ?? "").replace(/\/$/u, "")}/apps#${ENDING_SCREEN.confirm}`,
    requestHeaderNames: [],
    status: done.pressed.status,
    headers: { "content-type": "text/plain" },
    body: `The owner pressed ${ENDING_SCREEN.confirm} on Account's end-access choice (${[...plan.rows.keys()].map((id) => `${id}: ${plan.rows.get(id)?.locked ?? plan.choices[id]}`).join(", ")}); the screen then showed "${done.pressed.outcome}":\n${done.pressed.text}`,
  });
  return { screen: done.pressed };
}

/** What stopped a screen attempt, in a line for the ledger. */
export function failureOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/gu, " ").slice(0, 300);
}

/** The server's own review of an ending, read through the owner's token, as the planner wants it. */
export function affectedReader(read: (path: string) => Promise<{ readonly status: number; readonly json: unknown }>): AffectedReader {
  return async (query) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) for (const one of Array.isArray(value) ? value : [value]) params.append(key, String(one));
    const reply = await read(`/pdpp/v1/owner/grants/affected?${params.toString()}`);
    return reply.status === 200 ? affectedGrantsOf(reply.json) : null;
  };
}

/**
 * The answer the page itself got from Account's ending route, as a captured exchange: the request is the one the page sent
 * (its method and body; the cookie and the owner's credential are not copied) and the reply is the one it was given. Used
 * where a case reads the route's own reply and the screen is how a person reaches the route.
 */
export async function answerObserved(origin: string, path: string, sent: ObservedExchange): Promise<PdppResponse> {
  const unusable = new Set(["content-encoding", "content-length", "transfer-encoding"]);
  const headers = Object.fromEntries(Object.entries(sent.headers).filter(([name]) => !unusable.has(name.toLowerCase())));
  return await pdppRequest(origin, path, {
    method: sent.method,
    headers: { "content-type": "application/json" },
    ...(sent.requestBody !== null && { body: sent.requestBody }),
    fetch: async () => new Response(sent.body, { status: sent.status, headers }),
  });
}
