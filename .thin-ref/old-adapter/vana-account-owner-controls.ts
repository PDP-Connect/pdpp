// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's three other controls on Vana Account's grants screen, pressed the way a person presses them:
//
//   - "End and ask for less" (narrowing): the dialog's first step says what Account does and that the app has no access
//     until it asks again; Continue moves to keep-or-delete; confirm ends the one grant;
//   - "Ask the app to delete it" (erasure later): the grant already ended and the app may still hold data; the dialog
//     lists the server's delete statements and confirm is enabled at once;
//   - "Delete when access ends" (erasure in advance): the same dialog for a grant still active; it ends nothing now.
//
// What the dialog shows is captured as text (the kit's own readings of the narrowing sentences are made from it, not from the
// server's reply) and is compared with what the server's own review of the same action lists. A screen that differs, or that
// shows after confirm anything but the state the server's answer stands for, ends the case as a finding that names the
// difference; the kit never presses the server's route in its place when the control is there.
import { recordProductExchange, stop } from "@pdpp/conformance-suite";
import { confirmAndRead, ENDING_SCREEN, failureOf, RouteInstead, type AffectedGrant, type AffectedReader, type EndingDeps, type ScreenEnding } from "./vana-account-end-on-screen.ts";
import { onAccount, SCREEN, type EndDialogRow } from "./vana-account-owner-screens.ts";
import { inAccountEntry, ownerPageFor } from "./vana-account-routes.ts";
import { openGrantsList } from "./vana-account-screens.ts";
import { recordOwnerAction, WHY, type OwnerActionWhy } from "./vana-owner-action-path.ts";
import type { ScreenPage } from "./vana-ps-page.ts";

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {});

/** Account's test ids for the three controls (apps/account pdpp-grants-screen.tsx, pdpp-end-grants-dialog.tsx). */
export const CONTROL = {
  id: {
    narrow: (grantId: string) => `pdpp-grant-narrow-${grantId}`,
    erase: (grantId: string) => `pdpp-grant-erase-${grantId}`,
    advance: (grantId: string) => `pdpp-grant-advance-${grantId}`,
    narrowExplain: "pdpp-narrow-explain",
    narrowContinue: "pdpp-narrow-continue",
    narrowNotice: "pdpp-narrow-notice",
    narrowDone: "pdpp-narrow-done-no-access",
    narrowNext: "pdpp-narrow-next-step",
    eraseStatements: (grantId: string) => `pdpp-erase-statements-${grantId}`,
    eraseNotice: (grantId: string) => `pdpp-erase-notice-${grantId}`,
  },
  /** The dialog's `data-mode` for each control. */
  mode: { narrow: "narrowing", erase: "erasure", advance: "advance" },
  /** Account's route the erasure dialogs send to. */
  erasurePath: "/api/pdpp-grants/erasure",
  openMs: 30_000,
} as const;

/** What the "End and ask for less" dialog shows, step by step. */
export interface NarrowingScreen {
  /** False when the screen shows no such control for the grant. */
  readonly opened: boolean;
  readonly mode: string | null;
  /** Step 1: what Account does and that the app has no access until it asks again. */
  readonly explain: string | null;
  readonly row: EndDialogRow | null;
  /** The reminder above the final button. */
  readonly notice: string | null;
  /** Everything the dialog showed, for the case's evidence and the readings made from it. */
  readonly text: string;
}

const closed = (): NarrowingScreen => ({ opened: false, mode: null, explain: null, row: null, notice: null, text: "" });

/** Open the dialog from a grant's own button. False when the screen has no such button. */
async function openFrom(screen: ScreenPage, sourceId: string, button: string, mode: string): Promise<boolean> {
  await openGrantsList(screen, sourceId);
  if ((await screen.count(button)) === 0) return false;
  await screen.click(button);
  if (!(await screen.waitFor(SCREEN.id.dialog, CONTROL.openMs))) throw stop.control("account-screen.owner-controls", `Account's ${button} did not open a dialog`);
  const shown = await screen.attr(SCREEN.id.dialog, "data-mode");
  if (shown !== mode) throw stop.control("account-screen.owner-controls", `Account's ${button} opened a dialog in mode ${JSON.stringify(shown)}, not ${JSON.stringify(mode)}`);
  return true;
}

async function rowOf(screen: ScreenPage, grantId: string): Promise<EndDialogRow> {
  return {
    grantLine: await screen.text(SCREEN.id.grant(grantId)),
    effect: await screen.text(SCREEN.id.effect(grantId)),
    keepChecked: await screen.checked(SCREEN.id.option("keep", grantId)),
    deleteChecked: await screen.checked(SCREEN.id.option("delete", grantId)),
    keepLines: await screen.lines(SCREEN.id.optionStatements("keep", grantId)),
    deleteLines: await screen.lines(SCREEN.id.optionStatements("delete", grantId)),
    locked: (await screen.count(SCREEN.id.locked(grantId))) > 0,
  };
}

/** The grants an open dialog lists: only the one the owner pressed the control for may be there, once. */
async function onlyThisGrant(screen: ScreenPage, grantId: string, what: string): Promise<void> {
  const listed = (await screen.prefixed(SCREEN.id.grantPrefix)).map(({ id }) => id.slice(SCREEN.id.grantPrefix.length));
  const others = listed.filter((id) => id !== grantId);
  if (others.length > 0 || listed.filter((id) => id === grantId).length !== 1) {
    throw stop.control("account-screen.owner-controls", `Account's ${what} lists ${listed.length === 0 ? "no grant" : listed.join(", ")} where only grant ${grantId} was asked for`);
  }
}

/**
 * What the grants screen shows for a grant's row when the control the kit looked for is not there: the facts of the row that
 * decide which actions Account offers (an ending or choice still pending, a deletion request or election already on record,
 * the keep-or-delete choice still offered, the grant still active), named in words. Read from the page, never from the server.
 */
export async function rowStateOf(screen: ScreenPage, grantId: string): Promise<string> {
  const shown = async (id: string) => (screen.visible ? await screen.visible(id) : (await screen.count(id)) > 0);
  if (!(await shown(SCREEN.id.grantRow(grantId)))) return "the grant's row is not on the screen";
  const facts: string[] = [];
  if (await shown(SCREEN.id.pendingMark(grantId))) facts.push("its ending or choice is pending, and a pending row offers no action");
  const row = (await screen.text(SCREEN.id.grantRow(grantId))) ?? "";
  // Account writes a recorded request in the row's own words too ("Deletion request: ..."), not only in its own block.
  if ((await shown(SCREEN.id.erasure(grantId))) || /Deletion request:/u.test(row)) facts.push("a deletion request or election is already on record");
  if (await shown(SCREEN.id.grantChoose(grantId))) facts.push("the keep-or-delete choice for the held data is still offered");
  if (await shown(SCREEN.id.grantEnd(grantId))) facts.push("the grant is still active");
  if (facts.length > 0) return facts.join("; ");
  return `the row shows no further action: ${row.replace(/\s+/gu, " ").slice(0, 160)}`;
}

/** Open "End and ask for less" for a grant, read both steps, and cancel. */
export async function readNarrowing(screen: ScreenPage, sourceId: string, grantId: string): Promise<NarrowingScreen> {
  if (!(await openFrom(screen, sourceId, CONTROL.id.narrow(grantId), CONTROL.mode.narrow))) return closed();
  const explain = await screen.text(CONTROL.id.narrowExplain);
  if (explain === null) throw stop.control("account-screen.owner-controls", "Account's reduce-access dialog showed no first step (pdpp-narrow-explain)");
  await screen.click(CONTROL.id.narrowContinue);
  if (!(await screen.waitFor(SCREEN.id.choiceList, CONTROL.openMs))) throw stop.control("account-screen.owner-controls", "Account's reduce-access dialog showed no keep-or-delete step after Continue");
  await onlyThisGrant(screen, grantId, "reduce-access dialog");
  const row = await rowOf(screen, grantId);
  const notice = await screen.text(CONTROL.id.narrowNotice);
  const text = (await screen.text(SCREEN.id.dialog)) ?? "";
  await screen.click(SCREEN.id.cancel);
  await screen.waitFor(SCREEN.id.list(sourceId), CONTROL.openMs);
  return { opened: true, mode: CONTROL.mode.narrow, explain, row, notice, text: `First step:\n${explain}\nSecond step:\n${text}` };
}

const squash = (line: string) => line.replace(/\s+/gu, " ").trim();

/** Where the narrowing dialog differs from the server's own review of the same action ("narrowing", one grant). Empty when it matches. */
export function compareNarrowing(shown: NarrowingScreen, served: unknown, grantId: string): string[] {
  const entry = object((Array.isArray(object(served).grants) ? (object(served).grants as unknown[]) : []).map(object).find((one) => one.grant_id === grantId));
  const options = object(entry.options);
  const keep = [object(options.keep).surviving_use, object(options.keep).retention_limit].filter((line): line is string => typeof line === "string" && line.trim() !== "");
  const remove = Array.isArray(object(options.delete).statements) ? (object(options.delete).statements as unknown[]).filter((line): line is string => typeof line === "string" && line.trim() !== "") : [];
  const row = shown.row;
  if (!row) return ["the screen showed no keep-or-delete step"];
  const differences: string[] = [];
  if (row.keepChecked === null || row.deleteChecked === null) differences.push("the screen does not offer both keep and delete");
  if (row.keepChecked || row.deleteChecked) differences.push("the screen opens with a choice already made");
  for (const [key, shownLines, servedLines] of [
    ["keep", row.keepLines ?? [], keep],
    ["delete", row.deleteLines ?? [], remove],
  ] as const) {
    if (shownLines.map(squash).join("\n") !== servedLines.map(squash).join("\n")) {
      differences.push(`the ${key} statements shown are ${JSON.stringify(shownLines)}, the server's are ${JSON.stringify(servedLines)}`);
    }
  }
  return differences;
}

/** The dialog's text for a grant's narrowing, read once and kept on the case as what Account's page shows. */
export async function narrowingOnAccount(baseUrl: string, sourceId: string, grantId: string): Promise<NarrowingScreen> {
  return await onAccount(baseUrl, "the reduce-access choice for the grant", "narrowing-choice", async (screen) => {
    const read = await readNarrowing(screen, sourceId, grantId);
    return { value: read, text: read.text };
  });
}

/** Press "End and ask for less" for one grant through to its result. Null, having changed nothing, when the control is not there. */
export async function pressNarrowing(screen: ScreenPage, sourceId: string, grantId: string, choice: "keep" | "delete", guard?: () => boolean): Promise<ScreenEnding | null> {
  if (!(await openFrom(screen, sourceId, CONTROL.id.narrow(grantId), CONTROL.mode.narrow))) return null;
  await screen.click(CONTROL.id.narrowContinue);
  if (!(await screen.waitFor(SCREEN.id.choiceList, CONTROL.openMs))) throw stop.control("account-screen.owner-controls", "Account's reduce-access dialog showed no keep-or-delete step after Continue");
  await onlyThisGrant(screen, grantId, "reduce-access dialog");
  await screen.click(SCREEN.id.option(choice, grantId));
  if ((await screen.checked(SCREEN.id.option(choice, grantId))) !== true) throw stop.control("account-screen.owner-controls", `Account's reduce-access dialog did not show "${choice}" chosen for ${grantId} after it was pressed`);
  if ((await screen.attr(ENDING_SCREEN.confirm, "disabled")) !== null) throw stop.control("account-screen.owner-controls", "Account's reduce-access dialog kept its confirm control disabled with a choice made");
  const done = await confirmAndRead(screen, undefined, guard, { kind: "grants", grantIds: [grantId] });
  if (done.outcome === "complete") {
    for (const id of [CONTROL.id.narrowDone, CONTROL.id.narrowNext]) {
      if ((await screen.count(id)) === 0) throw stop.control("account-screen.owner-controls", `Account's reduce-access dialog showed a completed ending without ${id}`);
    }
  }
  return done;
}

/** The two erasure dialogs: which control, and the mode it must open in. */
export type ErasureControl = "erase" | "advance";

/** Open an erasure dialog for a grant, check what it shows against the server's delete statements, and press confirm. Null when the control is absent. */
export async function pressErasure(screen: ScreenPage, sourceId: string, grantId: string, control: ErasureControl, served: readonly string[], guard?: () => boolean): Promise<ScreenEnding | null> {
  const button = control === "erase" ? CONTROL.id.erase(grantId) : CONTROL.id.advance(grantId);
  if (!(await openFrom(screen, sourceId, button, CONTROL.mode[control]))) return null;
  await onlyThisGrant(screen, grantId, "erasure dialog");
  const statements = await screen.lines(CONTROL.id.eraseStatements(grantId));
  const notice = await screen.text(CONTROL.id.eraseNotice(grantId));
  if (notice === null) throw stop.control("account-screen.owner-controls", `Account's ${control === "erase" ? "later-deletion" : "in-advance"} dialog showed no notice line (${CONTROL.id.eraseNotice(grantId)})`);
  if ((statements ?? []).map(squash).join("\n") !== served.map(squash).join("\n")) {
    throw stop.control("account-screen.owner-controls", `Account's erasure dialog states ${JSON.stringify(statements)}, the server's delete statements are ${JSON.stringify(served)}`);
  }
  if ((await screen.attr(ENDING_SCREEN.confirm, "disabled")) !== null) throw stop.control("account-screen.owner-controls", "Account's erasure dialog kept its confirm control disabled although opening it is the owner's choice");
  return await confirmAndRead(screen, CONTROL.erasurePath, guard, { kind: "erasure", grantId });
}

/** What a case's narrowing or erasure needs from the process. */
export type ControlDeps = EndingDeps;

/** The screen result of a control, or why the case's action stays on its route. */
export type ControlResult = { readonly screen: ScreenEnding } | { readonly route: OwnerActionWhy; readonly state?: string };

const sourceOf = (grant: AffectedGrant | undefined, deps: ControlDeps) => grant?.sourceId || deps.sourceId;

/**
 * Narrow one grant on the screen ("End and ask for less"). Stays on its route, labelled, when no Account page is in front of
 * the server, a fault is armed, or the screen shows no such control for the grant.
 */
export async function narrowThroughAccount(deps: ControlDeps, grantId: string, disposition: string, site: string): Promise<ControlResult> {
  const page = inAccountEntry() ? ownerPageFor(deps.baseUrl) : undefined;
  // The case's own window is checked before the absence of a page, so a timed ending is never labelled with it.
  if (!page) return { route: deps.timed() ? WHY.timed : WHY.noPage };
  if (deps.timed()) return { route: WHY.timed };
  if (disposition !== "keep" && disposition !== "delete") return { route: WHY.choiceProbe };
  const listed = await deps.affected({ action: "narrowing", grant_id: grantId });
  const grant = listed?.find((one) => one.grantId === grantId);
  if (!grant) return { route: WHY.unlisted };
  const unsure = deps.endsSoon ? await deps.endsSoon([grantId]) : null;
  if (unsure !== null) return { route: unsure };
  const startedAt = Date.now();
  let done: { pressed: ScreenEnding | null; state?: string };
  try {
    done = await page.readScreen("/apps", async (screen) => {
      const pressed = await pressNarrowing(screen, sourceOf(grant, deps), grantId, disposition, deps.timed);
      return pressed === null ? { pressed, state: await rowStateOf(screen, grantId) } : { pressed };
    }, "narrowing-pressed");
  } catch (error) {
    if (error instanceof RouteInstead) return { route: error.why };
    recordOwnerAction({ action: "narrow", path: "screen", route: ENDING_SCREEN.confirm, site, grants: 1, ms: Date.now() - startedAt, failed: failureOf(error) });
    throw error;
  }
  // The page does not offer the control: nothing was tried, so this is a route with its reason, not a failed press.
  if (done.pressed === null) return { route: WHY.notOffered, ...(done.state !== undefined && { state: done.state }) };
  recordOwnerAction({ action: "narrow", path: "screen", route: ENDING_SCREEN.confirm, site, grants: 1, ms: Date.now() - startedAt, ...(done.pressed.sent?.matching !== undefined && { requests: done.pressed.sent.matching }) });
  recordProductExchange({
    method: "POST",
    url: `${(globalThis.process.env.PDPP_VANA_ACCOUNT_URL ?? "").replace(/\/$/u, "")}/apps#${CONTROL.id.narrow(grantId)}`,
    requestHeaderNames: [],
    status: done.pressed.status,
    headers: { "content-type": "text/plain" },
    body: `The owner pressed "End and ask for less" for ${grantId} and chose ${disposition}; the screen then showed "${done.pressed.outcome}":\n${done.pressed.text}`,
  });
  return { screen: done.pressed };
}

/**
 * Ask for the deletion of what an app still holds, on the screen. "now" for a grant that has ended is "Ask the app to
 * delete it"; "at-end" for a grant still active is "Delete when access ends". "now" for an active grant ends it with a
 * different reason (an erasure request), which no Account control does: it stays on its route, labelled.
 */
export async function eraseThroughAccount(deps: ControlDeps, grantId: string, timing: "now" | "at-end", site: string): Promise<ControlResult & { readonly grantState?: "active" | "ended" | "unlisted" }> {
  const page = inAccountEntry() ? ownerPageFor(deps.baseUrl) : undefined;
  // With no Account page in front of the server nothing is read on its behalf: the ask goes to the route as it always did
  // (the case's own window, when open, is the reason that decided).
  if (!page) return { route: deps.timed() ? WHY.timed : WHY.noPage };
  const listed = await deps.affected({ action: "revoke", grant_id: [grantId] });
  const grant = listed?.find((one) => one.grantId === grantId);
  const grantState = grant === undefined ? "unlisted" : grant.effect === "end" ? "active" : "ended";
  if (deps.timed()) return { route: WHY.timed, grantState };
  if (!grant) return { route: WHY.unlisted, grantState };
  const control: ErasureControl | null = grantState === "ended" && timing === "now" ? "erase" : grantState === "active" && timing === "at-end" ? "advance" : null;
  if (control === null) return { route: WHY.noControl, grantState };
  // A grant that ends by itself within what the screen takes (or whose end is unknown) is not asked on the screen: it would be an ended grant by then.
  const unsure = grantState === "active" && deps.endsSoon ? await deps.endsSoon([grantId]) : null;
  if (unsure !== null) return { route: unsure, grantState };
  const statements = grant.deleteStatements ?? [];
  const startedAt = Date.now();
  let done: { pressed: ScreenEnding | null; state?: string };
  try {
    done = await page.readScreen("/apps", async (screen) => {
      const pressed = await pressErasure(screen, sourceOf(grant, deps), grantId, control, statements, deps.timed);
      return pressed === null ? { pressed, state: await rowStateOf(screen, grantId) } : { pressed };
    }, control === "erase" ? "erasure-pressed" : "advance-pressed");
  } catch (error) {
    if (error instanceof RouteInstead) return { route: error.why, grantState };
    recordOwnerAction({ action: "erase", path: "screen", route: ENDING_SCREEN.confirm, site, grants: 1, grantState, ms: Date.now() - startedAt, failed: failureOf(error) });
    throw error;
  }
  // The page, as built, does not offer the control for the state the grant is in: nothing was tried, so this is a route with the
  // state named, not a failed press.
  if (done.pressed === null) return { route: WHY.notOffered, grantState, ...(done.state !== undefined && { state: done.state }) };
  recordOwnerAction({ action: "erase", path: "screen", route: ENDING_SCREEN.confirm, site, grants: 1, grantState, ms: Date.now() - startedAt, ...(done.pressed.sent?.matching !== undefined && { requests: done.pressed.sent.matching }) });
  recordProductExchange({
    method: "POST",
    url: `${(globalThis.process.env.PDPP_VANA_ACCOUNT_URL ?? "").replace(/\/$/u, "")}/apps#${control === "erase" ? CONTROL.id.erase(grantId) : CONTROL.id.advance(grantId)}`,
    requestHeaderNames: [],
    status: done.pressed.status,
    headers: { "content-type": "text/plain" },
    body: `The owner pressed "${control === "erase" ? "Ask the app to delete it" : "Delete when access ends"}" for ${grantId}; the screen then showed "${done.pressed.outcome}":\n${done.pressed.text}`,
  });
  return { screen: done.pressed, grantState };
}

export type { AffectedReader };
