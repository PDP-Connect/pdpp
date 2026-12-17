// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What Vana's owner is shown when ending access, while the server cannot confirm its history, and about an erasure
// request, read from Account's own screens (apps/account in unity-surfaces) instead of the Personal Server's JSON.
//
// A case reads the screen by structure and by facts: which element exists, which apps and grants it lists, which choice
// is checked, which dates and numbers it states. It never matches a sentence of Account's copy. The few places where a
// word must be matched (the effect of the action on a grant, the access mode, the stage a line names, the word
// "pending") are in SCREEN below, one table, so a change of Account's words is a change to this table and nothing else.
//
// Where a screen differs from what the server holds, the case is "not run" naming the difference (the precedent is
// vana-account-screens.ts, the decommission review). Where the screen does not show what a rule requires, the case's own
// check fails on what the screen shows.

import { recordProductExchange, stop } from "@pdpp/conformance-suite";
import { inAccountEntry, ownerPageFor } from "./vana-account-routes.ts";
import { daysNamed, openGrantsList } from "./vana-account-screens.ts";
import type { ScreenPage } from "./vana-ps-page.ts";

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);

/**
 * Everything about Account's screens that a case matches by name or by word, in one place.
 *
 * Test ids are Account's (apps/account/src/components/account-flows: pdpp-grants-screen.tsx, pdpp-end-grants-dialog.tsx,
 * disposition-choice.tsx). The patterns say which of two effects, two access modes and four stages a line names; none of
 * them matches a whole sentence.
 */
export const SCREEN = {
  id: {
    cancel: "pdpp-end-grants-cancel",
    choiceList: "pdpp-end-grants-list",
    clientEnd: (clientId: string) => `pdpp-grants-end-${clientId}`,
    dialog: "pdpp-end-grants-dialog",
    durability: (source: string) => `pdpp-grants-durability-${source}`,
    effect: (grantId: string) => `pdpp-end-effect-${grantId}`,
    erasure: (grantId: string) => `pdpp-grant-erasure-${grantId}`,
    erasureStages: (grantId: string) => `pdpp-grant-erasure-stages-${grantId}`,
    grant: (grantId: string) => `pdpp-end-grant-${grantId}`,
    grantEnd: (grantId: string) => `pdpp-grant-end-${grantId}`,
    grantChoose: (grantId: string) => `pdpp-grant-choose-${grantId}`,
    grantEnding: (grantId: string) => `pdpp-grant-ending-${grantId}`,
    grantState: (grantId: string) => `pdpp-grant-state-${grantId}`,
    grantPrefix: "pdpp-end-grant-",
    grantRow: (grantId: string) => `pdpp-grant-${grantId}`,
    history: (source: string) => `pdpp-grants-history-${source}`,
    list: (source: string) => `pdpp-grants-list-${source}`,
    locked: (grantId: string) => `disposition-locked-${grantId}`,
    option: (key: "keep" | "delete", grantId: string) => `disposition-${key}-${grantId}`,
    optionStatements: (key: "keep" | "delete", grantId: string) => `disposition-${key}-statements-${grantId}`,
    pendingMark: (grantId: string) => `pdpp-grant-pending-${grantId}`,
  },
  /** What the line for a grant says its effect is: the access ends now, or it ended already and the choice is recorded. */
  effect: { end: /\bends?\b[^.]*\bnow\b/iu, record: /\balready\b[^.]*\bended\b/iu },
  /** The access mode named on a grant's line. */
  accessMode: { single_use: /\bone[- ]time\b|\bsingle\b/iu, other: /\bongoing\b|\bcontinuous\b/iu },
  /** An Appendix A purpose in words; any other code is shown as the code (purposeText in pdpp-end-grants-dialog.tsx). */
  purposeLabels: {
    "https://pdpp.dev/purpose/personalization": "Tailoring the application experience to the user.",
    "https://pdpp.dev/purpose/analytics": "Analyzing user data to produce insights for the user.",
    "https://pdpp.dev/purpose/export": "Exporting data for the user's own use.",
    "https://pdpp.dev/purpose/agent_context": "Providing context to a personal AI agent.",
    "https://pdpp.dev/purpose/research": "Academic or market research.",
  } as Readonly<Record<string, string>>,
  /** The word the history statement uses for a request the server has recorded and not yet applied. */
  pending: /\bpending\b/iu,
  /** The stage a recorded erasure line names, deepest last (ErasureStages in pdpp-grants-screen.tsx): the words of Account's two designs. */
  stages: [
    [/^(?:requested|asked)\b/iu, "requested"],
    [/^sent\b/iu, "sent"],
    [/^(?:receipt reported|app confirmed it got the request)\b/iu, "receipt-reported"],
    [/^(?:completion reported|app reported it finished)\b/iu, "completion-reported"],
  ] as readonly (readonly [RegExp, string])[],
} as const;

/** One grant's entry in the end-access choice, as the screen shows it. */
export interface EndDialogRow {
  readonly deleteChecked: boolean | null;
  readonly deleteLines: readonly string[] | null;
  readonly effect: string | null;
  readonly grantLine: string | null;
  readonly keepChecked: boolean | null;
  readonly keepLines: readonly string[] | null;
  readonly locked: boolean;
}

/** What the end-access choice shows. */
export interface EndDialog {
  readonly opened: boolean;
  readonly rows: ReadonlyMap<string, EndDialogRow>;
  readonly text: string;
}

/** How the owner reaches the choice: the app's "End access", or a grant's own button. */
export interface EndDialogOpen {
  readonly clientId: string;
  /** A grant to open the choice from when the app has no "End access" (every grant of the app finished). */
  readonly grantId?: string;
}

/** Open the end-access choice for an app, read what it shows, and close it. */
export async function readEndDialog(screen: ScreenPage, sourceId: string, open: EndDialogOpen): Promise<EndDialog> {
  await openGrantsList(screen, sourceId);
  const button = (await screen.count(SCREEN.id.clientEnd(open.clientId))) > 0
    ? SCREEN.id.clientEnd(open.clientId)
    : open.grantId !== undefined && (await screen.count(SCREEN.id.grantChoose(open.grantId))) > 0
      ? SCREEN.id.grantChoose(open.grantId)
      : open.grantId !== undefined && (await screen.count(SCREEN.id.grantEnd(open.grantId))) > 0
        ? SCREEN.id.grantEnd(open.grantId)
        : null;
  if (button === null) return { opened: false, rows: new Map(), text: "" };
  await screen.click(button);
  if (!(await screen.waitFor(SCREEN.id.choiceList, 30_000))) return { opened: false, rows: new Map(), text: "" };
  const rows = new Map<string, EndDialogRow>();
  const ids = (await screen.prefixed(SCREEN.id.grantPrefix)).map(({ id }) => id.slice(SCREEN.id.grantPrefix.length));
  for (const id of ids) {
    rows.set(id, {
      grantLine: await screen.text(SCREEN.id.grant(id)),
      effect: await screen.text(SCREEN.id.effect(id)),
      keepChecked: await screen.checked(SCREEN.id.option("keep", id)),
      deleteChecked: await screen.checked(SCREEN.id.option("delete", id)),
      keepLines: await screen.lines(SCREEN.id.optionStatements("keep", id)),
      deleteLines: await screen.lines(SCREEN.id.optionStatements("delete", id)),
      locked: (await screen.count(SCREEN.id.locked(id))) > 0,
    });
  }
  const text = (await screen.text(SCREEN.id.dialog)) ?? (await screen.text(SCREEN.id.choiceList)) ?? "";
  await screen.click(SCREEN.id.cancel);
  // Closing reloads the list; the grants are shown again once it has.
  await screen.waitFor(SCREEN.id.list(sourceId), 30_000);
  return { opened: true, rows, text };
}

/** The numbers a statement states (a retention limit in days, a count), as values. */
const numbers = (lines: readonly string[]): string[] => lines.join(" ").match(/\d+/gu) ?? [];

const servedKeep = (entry: Json): string[] => {
  const keep = object(object(entry.options).keep);
  return [keep.surviving_use, keep.retention_limit].filter((line): line is string => typeof line === "string" && line.trim() !== "");
};
const servedDelete = (entry: Json): string[] => {
  const statements = object(object(entry.options).delete).statements;
  return Array.isArray(statements) ? statements.filter((line): line is string => typeof line === "string" && line.trim() !== "") : [];
};

/** Which of the choice's two effects the screen's line for a grant names. */
export function effectShown(line: string | null): "end" | "record" | null {
  if (line === null) return null;
  const ends = SCREEN.effect.end.test(line);
  const recorded = SCREEN.effect.record.test(line);
  return ends && !recorded ? "end" : recorded && !ends ? "record" : null;
}

/**
 * Where the end-access choice differs from what the server served for the same grants. Empty when the screen shows each
 * served grant, with both choices, with each choice's statements (as many as served, stating the same numbers), the same
 * effect, the same purpose, access mode and approval day, and neither choice checked (a grant the server locks to delete
 * may show delete).
 */
export function compareEndDialog(dialog: EndDialog, served: unknown, only?: readonly string[], judgeChoice = true): string[] {
  const entries = list(object(served).grants).filter((entry) => only === undefined || only.includes(String(entry.grant_id)));
  const differences: string[] = [];
  if (!dialog.opened) return ["the screen offers no way to end access for this app"];
  const held = new Set(entries.map((entry) => String(entry.grant_id)));
  for (const id of held) if (!dialog.rows.has(id)) differences.push(`the screen lists no grant ${id}`);
  if (only === undefined) {
    for (const id of dialog.rows.keys()) if (!held.has(id)) differences.push(`the screen lists grant ${id}, which the server does not list`);
  }
  for (const entry of entries) {
    const id = String(entry.grant_id);
    const row = dialog.rows.get(id);
    if (!row) continue;
    const lockedDelete = entry.disposition_locked === "delete";
    if (judgeChoice) {
      if (row.keepChecked === null || row.deleteChecked === null) differences.push(`grant ${id}: the screen does not offer both keep and delete`);
      else {
        if (row.keepChecked) differences.push(`grant ${id}: the screen opens with keep chosen`);
        if (row.deleteChecked && !lockedDelete) differences.push(`grant ${id}: the screen opens with delete chosen`);
      }
    }
    if (row.locked !== lockedDelete) differences.push(`grant ${id}: the screen ${row.locked ? "locks" : "does not lock"} the choice, the server ${lockedDelete ? "locks" : "does not lock"} it to delete`);
    const effect = effectShown(row.effect);
    if (effect !== entry.effect) differences.push(`grant ${id}: the screen says the action's effect is ${JSON.stringify(effect)}, the server says ${JSON.stringify(entry.effect)}`);
    for (const [key, shown, served] of [
      ["keep", row.keepLines, servedKeep(entry)],
      ["delete", row.deleteLines, servedDelete(entry)],
    ] as const) {
      if (shown === null || shown.length === 0) differences.push(`grant ${id}: the screen states nothing for ${key}`);
      else {
        if (shown.length !== served.length) differences.push(`grant ${id}: the screen gives ${shown.length} statements for ${key}, the server gives ${served.length}`);
        const want = numbers(served).sort().join(",");
        const have = numbers(shown).sort().join(",");
        if (want !== have) differences.push(`grant ${id}: the ${key} statements state the numbers [${have}], the server's state [${want}]`);
      }
    }
    differences.push(...compareGrantLine(id, row.grantLine, entry));
  }
  return differences;
}

/** The purpose, access mode and approval day the screen's line for a grant states, against the grant's own facts. */
function compareGrantLine(id: string, line: string | null, entry: Json): string[] {
  if (line === null) return [`grant ${id}: the screen's line for the grant is missing`];
  const differences: string[] = [];
  const purpose = typeof entry.purpose_code === "string" ? entry.purpose_code : null;
  if (purpose !== null && !line.includes(purpose) && !(SCREEN.purposeLabels[purpose] && line.includes(SCREEN.purposeLabels[purpose]))) {
    differences.push(`grant ${id}: the screen's line does not name the purpose ${purpose}`);
  }
  const mode = entry.access_mode === "single_use" ? SCREEN.accessMode.single_use : SCREEN.accessMode.other;
  if (!mode.test(line)) differences.push(`grant ${id}: the screen's line does not name the access mode ${String(entry.access_mode)}`);
  const issued = typeof entry.issued_at === "string" ? new Date(entry.issued_at) : null;
  if (issued && !Number.isNaN(issued.getTime())) {
    const year = String(issued.getUTCFullYear());
    const day = String(issued.getUTCDate());
    if (!new RegExp(`\\b${year}\\b`, "u").test(line) || !new RegExp(`(?<!\\d)${day}(?!\\d)`, "u").test(line.replace(year, ""))) {
      differences.push(`grant ${id}: the screen's line does not state the approval day ${issued.toISOString().slice(0, 10)}`);
    }
  }
  return differences;
}

/** What one source's grants screen shows about the owner's accepted requests while the server's history is not current. */
export interface PendingScreen {
  /** The history statement the screen shows, or null. */
  readonly statement: string | null;
  readonly grants: ReadonlyMap<string, { readonly mark: boolean; readonly row: boolean }>;
}

export async function readPendingScreen(screen: ScreenPage, sourceId: string, grantIds: readonly string[]): Promise<PendingScreen> {
  await openGrantsList(screen, sourceId);
  const grants = new Map<string, { mark: boolean; row: boolean }>();
  for (const id of grantIds) {
    grants.set(id, {
      row: (await screen.count(SCREEN.id.grantRow(id))) > 0,
      mark: (await screen.count(SCREEN.id.pendingMark(id))) > 0,
    });
  }
  return { statement: await screen.text(SCREEN.id.history(sourceId)), grants };
}

/**
 * Whether the screen shows the owner's request for a grant as pending: the grant's own mark; or, when the screen lists no
 * row for the grant (the server lists none while its history is not current), the history statement it shows in its place.
 */
export function shownAsPending(screen: PendingScreen, grantId: string): boolean {
  const seen = screen.grants.get(grantId);
  if (seen?.mark) return true;
  return seen !== undefined && !seen.row && screen.statement !== null && SCREEN.pending.test(screen.statement);
}

/** The durability notice the grants screen shows: the server's statements of what it keeps, and the history statement. */
export interface NoticeScreen {
  readonly durability: readonly string[];
  readonly pending: readonly string[];
}

export async function readNoticeScreen(screen: ScreenPage, sourceId: string): Promise<NoticeScreen> {
  await openGrantsList(screen, sourceId);
  const statement = await screen.text(SCREEN.id.history(sourceId));
  return {
    durability: ((await screen.lines(SCREEN.id.durability(sourceId))) ?? []).filter((line) => line !== ""),
    pending: statement === null || statement === "" ? [] : [statement],
  };
}

/** What the grants screen shows of one grant's erasure request. */
export interface ErasureScreen {
  /** The deletion deadline day, when the screen states one. */
  readonly deletionDay: string | null;
  /** True when the screen has a row for the grant. */
  readonly row: boolean;
  /** The day each stage line states, by stage. */
  readonly stageDays: ReadonlyMap<string, string>;
  /** The deepest stage the screen lists, or null when the grant shows no erasure request. */
  readonly stage: string | null;
}

export async function readErasureScreen(screen: ScreenPage, sourceId: string, grantId: string): Promise<ErasureScreen> {
  await openGrantsList(screen, sourceId);
  const row = (await screen.count(SCREEN.id.grantRow(grantId))) > 0;
  const lines = (await screen.lines(SCREEN.id.erasureStages(grantId))) ?? [];
  return parseErasure(row, lines, await screen.text(SCREEN.id.erasure(grantId)));
}

/**
 * The stage lines and the whole erasure block, as the screen shows them. A deletion date is a day the block states that
 * no stage line states: the server's summary names the same days as the stage lines, so any other day is a deadline.
 */
export function parseErasure(row: boolean, stageLines: readonly string[], block: string | null): ErasureScreen {
  const stageDays = new Map<string, string>();
  let stage: string | null = null;
  for (const line of stageLines) {
    const named = SCREEN.stages.find(([pattern]) => pattern.test(line));
    if (!named) continue;
    stage = named[1];
    const day = daysNamed(line)[0];
    if (day) stageDays.set(named[1], day);
  }
  const recorded = new Set(stageDays.values());
  const deletionDay = block === null ? null : (daysNamed(block).find((day) => !recorded.has(day)) ?? null);
  return { row, stage, stageDays, deletionDay };
}

/** The instant the screen's day names (the start of that UTC day), refined to the server's own instant when it is on that day. */
export function instantOf(day: string, served: number | undefined): number {
  const start = Date.parse(`${day}T00:00:00.000Z`);
  return served !== undefined && new Date(served).toISOString().slice(0, 10) === day ? served : start;
}

// ---- Reading the screens in a run -------------------------------------------------------------------------------------

/** Run one read on Account's "Apps with access to your data" screen in front of this server, and keep its text on the case. */
export async function onAccount<T>(baseUrl: string, what: string, artifact: string, read: (screen: ScreenPage) => Promise<{ value: T; text: string }>): Promise<T> {
  const page = ownerPageFor(baseUrl);
  if (!page) throw stop.control("account-entry.owner-page", `Vana Account's owner page in front of ${new URL(baseUrl).origin} to read ${what}`);
  const { value, text } = await page.readScreen("/apps", read, artifact);
  recordProductExchange({
    method: "GET",
    url: `${(globalThis.process.env.PDPP_VANA_ACCOUNT_URL ?? "").replace(/\/$/u, "")}/apps`,
    requestHeaderNames: [],
    status: 200,
    headers: { "content-type": "text/plain" },
    body: `${what}, as Account's page shows it:\n${text}`,
  });
  return value;
}

/** The ending review a case asks for: an app's (`clientId`) or one grant's. */
export type EndingScope = { readonly clientId: string } | { readonly grantId: string };

/**
 * The interactive ending review, read on Account's end-access choice for an app. The server's own reply is what the
 * suite binds to; in the Account entry it is returned only when the screen shows the same grants with both choices,
 * neither chosen, with the statements and the effect the server gave. A screen that differs ends the case as "not run"
 * naming the difference. A reply that is not the server's 200 is passed through unchanged.
 */
export function endingReviewThroughAccount<R extends { readonly status: number; readonly json: unknown }>(
  deps: { readonly baseUrl: string; readonly sourceId: string },
  review: (scope: EndingScope) => Promise<R>
): (scope: EndingScope) => Promise<R> {
  return async (scope) => {
    const response = await review(scope);
    if (!inAccountEntry() || !("clientId" in scope) || response.status !== 200) return response;
    const dialog = await onAccount(deps.baseUrl, "the end-access choice for the app", "end-access-choice", async (screen) => {
      const read = await readEndDialog(screen, deps.sourceId, { clientId: scope.clientId });
      return { value: read, text: read.text };
    });
    const found = compareEndDialog(dialog, response.json);
    if (found.length > 0) throw stop.control("account-screen.end-access", `Account's end-access choice differs from what the server lists: ${found.join("; ")}`);
    return response;
  };
}

/** The grants of this source the screen shows as pending while the server's history is not current. */
export async function pendingShownOnAccount(baseUrl: string, sourceId: string, grantIds: readonly string[]): Promise<ReadonlySet<string>> {
  const seen = await onAccount(baseUrl, "the owner's requests while the server's history is not current", "pending-requests", async (screen) => {
    const read = await readPendingScreen(screen, sourceId, grantIds);
    return { value: read, text: `${read.statement ?? "(no history statement)"}\n${[...read.grants].map(([id, g]) => `${id}: row ${g.row}, pending mark ${g.mark}`).join("\n")}` };
  });
  return new Set(grantIds.filter((id) => shownAsPending(seen, id)));
}

/** The durability and history statements Account's grants screen shows for this source. */
export async function noticeOnAccount(baseUrl: string, sourceId: string): Promise<NoticeScreen> {
  return await onAccount(baseUrl, "the durability and history statements", "owner-notice", async (screen) => {
    const read = await readNoticeScreen(screen, sourceId);
    return { value: read, text: [...read.durability, ...read.pending].join("\n") };
  });
}

/** One grant's erasure request on Account's grants screen, looked for under each source until a screen lists the grant. */
export async function erasureOnAccount(baseUrl: string, sources: readonly string[], grantId: string): Promise<ErasureScreen> {
  return await onAccount(baseUrl, "the erasure request for the grant", "erasure-request", async (screen) => {
    let last: ErasureScreen = { deletionDay: null, row: false, stage: null, stageDays: new Map() };
    for (const sourceId of sources) {
      // biome-ignore lint/performance/noAwaitInLoops: the next source is read only when this one's screen does not list the grant
      last = await readErasureScreen(screen, sourceId, grantId);
      if (last.row) break;
    }
    return { value: last, text: `stage ${last.stage ?? "(none)"}; stage days ${[...last.stageDays].map(([k, v]) => `${k} ${v}`).join(", ") || "(none)"}; deletion deadline ${last.deletionDay ?? "(none)"}` };
  });
}

/** The end-access choice an app's "End access" (or a grant's own button) opens, as the screen shows it. */
export async function endDialogOnAccount(baseUrl: string, sourceId: string, open: EndDialogOpen): Promise<EndDialog> {
  return await onAccount(baseUrl, "the end-access choice", "end-access-choice", async (screen) => {
    const read = await readEndDialog(screen, sourceId, open);
    return { value: read, text: read.text };
  });
}

// ---- A security ending, as the owner reads it -------------------------------------------------------------------------

/** One security-ended grant on Account's grants screen: its row, the text it gives for the ending, and the choice it offers. */
export interface SecurityEndingScreen {
  readonly dialog: EndDialog;
  /** The text the row gives for the ending (the operator's reason), or null when the row shows none. */
  readonly ending: string | null;
  readonly row: boolean;
  readonly state: string | null;
}

/** Read one ended grant's row and open the choice from the row's own button, as the owner would. */
export async function readSecurityEndingScreen(screen: ScreenPage, sourceId: string, grantId: string): Promise<SecurityEndingScreen> {
  // The choice is opened from the grant's own "Choose": no app is named, so the app's "End access" is not used in its place.
  const dialog = await readEndDialog(screen, sourceId, { clientId: "", grantId });
  return {
    dialog,
    row: (await screen.count(SCREEN.id.grantRow(grantId))) > 0,
    state: await screen.text(SCREEN.id.grantState(grantId)),
    ending: await screen.text(SCREEN.id.grantEnding(grantId)),
  };
}

/**
 * Where the screen differs from what the server holds for a security-ended grant: no row, the operator's reason not shown
 * on it, or a choice that is not offered with keep and delete both unchosen. `detail` is the text the server keeps for the
 * ending (`lifecycle.ending.detail`); `affected` is the server's review of the grant (GET /owner/grants/affected).
 */
export function compareSecurityEndingScreen(read: SecurityEndingScreen, grantId: string, detail: string, affected: unknown): string[] {
  const differences: string[] = [];
  if (!read.row) return [`the screen lists no row for grant ${grantId}`];
  if (read.state === null) differences.push(`grant ${grantId}: the screen shows no state for the row`);
  if (read.ending === null) differences.push(`grant ${grantId}: the screen shows no reason for the ending`);
  else if (!read.ending.includes(detail)) differences.push(`grant ${grantId}: the screen's reason for the ending, ${JSON.stringify(read.ending)}, does not give the operator's text ${JSON.stringify(detail)}`);
  differences.push(...compareEndDialog(read.dialog, affected, [grantId]));
  return differences;
}

/** One security-ended grant as Account's grants screen shows it, with the server's own text for it. */
export async function securityEndingOnAccount(
  baseUrl: string,
  sourceId: string,
  grantId: string
): Promise<SecurityEndingScreen> {
  return await onAccount(baseUrl, "the security ending", "security-ending", async (screen) => {
    const read = await readSecurityEndingScreen(screen, sourceId, grantId);
    return {
      value: read,
      text: `state: ${read.state ?? "(none)"}\nreason: ${read.ending ?? "(none)"}\nchoice opened: ${read.dialog.opened}\n${read.dialog.text}`,
    };
  });
}
