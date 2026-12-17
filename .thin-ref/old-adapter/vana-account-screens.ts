// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What Vana's owner is shown, and where. In Vana the owner reads Account's screens, not the Personal Server's JSON. A
// rule that says what the owner must be shown (endings, erasure, review of a request) is judged on a display the owner
// can reach.
//
// Where Account shows the server's text unchanged, a case may judge on the server's JSON. Those displays and the
// Account tests that pin them (apps/account in unity-surfaces):
//   affected set (keep/delete, neither preselected, statements, durability)
//       src/components/account-flows/pdpp-end-grants-dialog.tsx; tests pdpp-end-grants-dialog.test.tsx (AS-41)
//   erasure stage summary, statements, deletion date only from a reported receipt, each recorded stage and each
//   retained report's end in the form the app gave
//       src/components/account-flows/pdpp-grants-screen.tsx (GrantRow, ErasureStages); tests
//       pdpp-grants-screen.test.tsx, pdpp-grants-screen-erasure.test.tsx
//   history statement while the history is not current, pending marks
//       same file (GrantList)
//   recovery review (client, source, purpose, issue date, the server's statement)
//       src/app/pdpp/authorize/pdpp-recovery-review.tsx. It shows a source by name and a date in a long form, not the
//       server's source_id and instant, so a case reads the page's marked elements: the app's name
//       (pdpp-recovery-app-name) and each access row (pdpp-recovery-row-<grant id>, its date a <time datetime>);
//       see recoveryReadingInPage in vana-ps-page.ts.
//
// The decommission review is read through Account: the case reads Account's own reply to the page's data request
// (GET /api/pdpp-grants/decommission) and the page itself, and requires that the page shows what the server holds
// (compareDecommissionScreen). A page that differs ends the case as "not run" naming the difference.

import { pdppRequest, type PdppResponse, recordProductExchange, stop } from "@pdpp/conformance-suite";
import type { OwnerPage, ScreenPage } from "./vana-ps-page.ts";

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);
const squash = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** One decommission row as the page shows it. */
export interface DecommissionPageRow {
  readonly chooseOffered: boolean;
  /** The row's own `data-disposition`: the server's disposition, or null when it has none. */
  readonly disposition: string | null;
  /** The text of the row's details, which lists the keep and delete statements the row offers. */
  readonly options: string | null;
  /** The row's own `data-stage`: the server's stage. */
  readonly stage: string | null;
  /** The server's warning as the page shows it whole (its verbatim element when it has one), or null. */
  readonly warning: string | null;
  /** True when the row shows any warning for the grant. */
  readonly warningShown: boolean;
}

/** What the decommission review shows. */
export interface DecommissionPage {
  /** The text of the review's confirmation line, or null when it has none. */
  readonly confirmed: string | null;
  readonly rows: ReadonlyMap<string, DecommissionPageRow>;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The days a text names, as YYYY-MM-DD: a day written that way, or as "Nov 10, 2026". */
export function daysNamed(text: string): string[] {
  const days = [...text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/gu)].map((m) => `${m[1]}-${m[2]}-${m[3]}`);
  for (const m of text.matchAll(/\b([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})\b/gu)) {
    const month = MONTHS.indexOf((m[1] ?? "").toLowerCase());
    if (month >= 0) days.push(`${m[3]}-${String(month + 1).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`);
  }
  return days;
}

/** Where the page differs from what the server holds; empty when it shows all of it. */
export function compareDecommissionScreen(page: DecommissionPage, served: unknown): string[] {
  const view = object(served);
  const grants = list(view.grants);
  const differences: string[] = [];
  const held = new Set(grants.map(({ grant_id }) => String(grant_id)));
  for (const id of held) if (!page.rows.has(id)) differences.push(`the page shows no row for grant ${id}`);
  for (const id of page.rows.keys()) if (!held.has(id)) differences.push(`the page shows grant ${id}, which the server does not hold`);
  const confirmedDay = typeof view.confirmed_at === "string" ? view.confirmed_at.slice(0, 10) : null;
  if (confirmedDay === null && page.confirmed !== null) differences.push(`the page says ${JSON.stringify(page.confirmed)} for the confirmation, the server holds none`);
  if (confirmedDay !== null && !(page.confirmed !== null && daysNamed(page.confirmed).includes(confirmedDay))) {
    differences.push(`the page says ${JSON.stringify(page.confirmed)} for the confirmation, the server holds ${confirmedDay}`);
  }
  for (const grant of grants) {
    const id = String(grant.grant_id);
    const row = page.rows.get(id);
    if (!row) continue;
    const stage = typeof grant.stage === "string" ? grant.stage : null;
    if (row.stage !== stage) differences.push(`grant ${id}: the page says ${JSON.stringify(row.stage)}, the server holds ${JSON.stringify(stage)} for the stage`);
    const disposition = typeof grant.disposition === "string" ? grant.disposition : null;
    if (row.disposition !== disposition) differences.push(`grant ${id}: the page says ${JSON.stringify(row.disposition)} for the choice, the server holds ${JSON.stringify(disposition)}`);
    const warning = typeof grant.warning === "string" ? squash(grant.warning) : null;
    if (warning === null && row.warningShown) differences.push(`grant ${id}: the page warns ${JSON.stringify(row.warning)}, the server holds no warning`);
    if (warning !== null && !row.warningShown) differences.push(`grant ${id}: the page shows no warning, the server holds ${JSON.stringify(warning)}`);
    if (warning !== null && row.warningShown && row.warning !== warning) differences.push(`grant ${id}: the page warns ${JSON.stringify(row.warning)}, the server holds ${JSON.stringify(warning)}`);
    if (grant.stage === "offered") {
      const options = object(grant.options);
      const keep = object(options.keep);
      const statements = Array.isArray(object(options.delete).statements) ? (object(options.delete).statements as unknown[]) : [];
      const listed = squash(row.options ?? "");
      for (const statement of [keep.surviving_use, keep.retention_limit, ...statements]) {
        if (typeof statement === "string" && !listed.includes(squash(statement))) {
          differences.push(`grant ${id}: the page does not list the statement ${JSON.stringify(squash(statement))} among the choices`);
        }
      }
      if (!row.chooseOffered) differences.push(`grant ${id}: the page offers no way to choose keep or delete`);
    }
  }
  return differences;
}

const REVIEW = (source: string) => `pdpp-decommission-review-${source}`;
const GRANT_PREFIX = "pdpp-decommission-grant-";

/** How long the grants screen is given to show a source's row and list: the same answer limit as the screen endings' other waits. */
export const GRANTS_PAGE_WAIT_MS = 60_000;

/** How long the page is given to take over (its script to attach) across all presses on Add, reloads included. */
export const GRANTS_PAGE_INTERACTIVE_MS = 120_000;

/**
 * Open the owner's grants for one source on Account's "Apps with access to your data" screen (adding the source if it is not
 * listed). Account renders the configured sources and the add-source field in the same first page, so the field showing means
 * the list is complete: a source not in it is added at once, and not waited for.
 *
 * The Add form's handler only updates the page's own state (no request). A press before the page's script has taken over is a
 * native form submit: the page reloads, no row appears, and the script has to start over, so pressing again at once keeps a
 * slow page from ever finishing. So each press waits until the page is interactive (`screen.interactive`), and each press
 * checks its own effect: the row is there (done), or the page reloaded (a request for the page itself was made after the
 * press: wait for it to be interactive again, then press again), or neither (an interactive page that did not list the source:
 * a finding). The two ways to stop are told apart in their reasons: a page that did not become interactive within
 * `interactiveMs` is setup (the measurement machine was too slow; a press reloaded it N times); an interactive page that did
 * not list the source within `limitMs` can be a product fault. A screen that cannot say whether the page is interactive keeps
 * the older way: press, wait longer after each press.
 */
export async function openGrantsList(screen: ScreenPage, sourceId: string, limitMs = GRANTS_PAGE_WAIT_MS, interactiveMs = GRANTS_PAGE_INTERACTIVE_MS): Promise<void> {
  const row = `pdpp-grants-source-${sourceId}`;
  const addField = "pdpp-grants-add-source";
  const field = await screen.waitFor(addField, limitMs);
  if ((await screen.count(row)) === 0) {
    if (!field) throw stop.control("account-screen.grants", `Account's grants screen showed neither ${sourceId} nor a field to add it`);
    const interactive = screen.interactive;
    const deadline = Date.now() + limitMs;
    const interactiveDeadline = Date.now() + interactiveMs;
    const secondsOf = (ms: number) => Math.round(ms / 1000);
    let reloads = 0;
    let pressWaitMs = 2_000;
    for (;;) {
      // biome-ignore lint/performance/noAwaitInLoops: each press is made only after the row was counted again
      if ((await screen.count(row)) > 0) break;
      if (interactive !== undefined) {
        // Wait for the page's script, in slices so that a page that reloads in the meantime is waited for again.
        while (!(await interactive.call(screen, addField, Math.max(1, Math.min(10_000, interactiveDeadline - Date.now()))))) {
          if (Date.now() >= interactiveDeadline) {
            throw stop.control(
              "account-screen.grants",
              `Account's grants page did not become interactive in ${secondsOf(interactiveMs)} seconds${reloads > 0 ? ` (a press on Add reloaded the page ${reloads} time${reloads === 1 ? "" : "s"})` : ""}`
            );
          }
        }
      }
      const mark = screen.mark?.();
      await screen.fill(addField, sourceId);
      await screen.click("pdpp-grants-add-source-submit");
      if (await screen.waitFor(row, pressWaitMs)) break;
      if (interactive !== undefined) {
        // The press had no effect. If the page itself was requested again, it reloaded: a native submit, not a press the page
        // handled. Then it is waited for again above, and the clock that counts is the interactive one.
        const loaded = mark === undefined ? null : await screen.observed?.(new URL(screen.url).pathname, { since: mark, method: "GET" });
        if (loaded) {
          reloads += 1;
          if (Date.now() >= interactiveDeadline) {
            throw stop.control("account-screen.grants", `Account's grants page did not become interactive in ${secondsOf(interactiveMs)} seconds (a press on Add reloaded the page ${reloads} time${reloads === 1 ? "" : "s"})`);
          }
          continue;
        }
      }
      pressWaitMs = Math.min(pressWaitMs * 2, 10_000);
      if (Date.now() >= deadline) throw stop.control("account-screen.grants", `Account's grants screen did not list ${sourceId} within ${secondsOf(limitMs)} seconds of adding it`);
    }
  }
  await showList(screen, sourceId, limitMs);
}

/**
 * Get the source's list on the page. Account offers "Show apps" only while the source is locked: a source whose list the page
 * already loaded (or is loading) has no such button, and one whose list failed or was declined shows a state of its own. So
 * the kit waits for what the page is actually in (its list, its button, or a failed or declined state) and presses the
 * button only when it is there, never a press that waits for a button the page's state does not have.
 */
async function showList(screen: ScreenPage, sourceId: string, limitMs: number): Promise<void> {
  const list = `pdpp-grants-list-${sourceId}`;
  const show = `pdpp-grants-show-${sourceId}`;
  const states = [`pdpp-grants-failed-${sourceId}`, `pdpp-grants-declined-${sourceId}`];
  // An element counts only when it is shown, so a hidden or left-over one is neither a list nor a button.
  const shown = async (id: string) => (screen.visible ? await screen.visible(id) : (await screen.count(id)) > 0);
  const deadline = Date.now() + limitMs;
  for (;;) {
    // A failed or declined state that is shown wins over a list that is also on the page.
    for (const state of states) {
      // biome-ignore lint/performance/noAwaitInLoops: the page's state is read again until it is one the kit can act on
      if (await shown(state)) {
        throw stop.control("account-screen.grants", `Account's grants screen for ${sourceId} is in its ${state.includes("failed") ? "failed" : "declined"} state, not showing the owner's grants: ${(await screen.text(state)) ?? ""}`);
      }
    }
    if (await shown(list)) return;
    if (await shown(show)) break;
    if (Date.now() >= deadline) {
      const row = (await screen.text(`pdpp-grants-source-${sourceId}`)) ?? "no row for this source";
      throw stop.control("account-screen.grants", `Account's grants screen for ${sourceId} showed neither its list nor "Show apps" within ${Math.round(limitMs / 1000)} seconds; the source's row says: ${row.slice(0, 200)}`);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 250));
  }
  await screen.click(show);
  if (!(await screen.waitFor(list, limitMs))) throw stop.control("account-screen.grants", `Account's grants screen for ${sourceId} did not list the owner's grants within ${Math.round(limitMs / 1000)} seconds`);
}

/** Read the decommission review on Account's "Apps with access to your data" screen. */
export async function readDecommissionPage(screen: ScreenPage, sourceId: string): Promise<{ page: DecommissionPage; text: string; differences: string[] }> {
  const differences: string[] = [];
  await openGrantsList(screen, sourceId);
  await screen.click(`pdpp-decommission-show-${sourceId}`);
  if (!(await screen.waitFor(REVIEW(sourceId), 30_000))) {
    throw stop.control("account-screen.decommission", `Account's decommission review for ${sourceId} did not appear (${(await screen.text(`pdpp-decommission-failed-${sourceId}`)) ?? "no message"})`);
  }
  const rows = new Map<string, DecommissionPageRow>();
  const ids = (await screen.prefixed(GRANT_PREFIX)).map(({ id }) => id.slice(GRANT_PREFIX.length));
  for (const id of ids) {
    const full = await screen.text(`pdpp-decommission-warning-full-${id}`);
    const short = await screen.text(`pdpp-decommission-warning-${id}`);
    rows.set(id, {
      stage: await screen.attr(`${GRANT_PREFIX}${id}`, "data-stage"),
      disposition: await screen.attr(`${GRANT_PREFIX}${id}`, "data-disposition"),
      warning: full ?? short,
      warningShown: full !== null || short !== null,
      options: await screen.text(`pdpp-decommission-options-${id}`),
      chooseOffered: (await screen.count(`pdpp-decommission-choose-${id}`)) > 0,
    });
  }
  const page: DecommissionPage = { confirmed: await screen.text(`pdpp-decommission-confirmed-${sourceId}`), rows };
  const text = (await screen.text(REVIEW(sourceId))) ?? "";
  // A choice the page offers is a choice the owner can make: open each one, see keep and delete with neither selected, close it.
  for (const [id, row] of rows) {
    if (!row.chooseOffered) continue;
    await screen.click(`pdpp-decommission-choose-${id}`);
    if (!(await screen.waitFor("pdpp-end-grants-list", 30_000))) {
      differences.push(`grant ${id}: the choice did not open`);
      continue;
    }
    const keep = await screen.checked(`disposition-keep-${id}`);
    const del = await screen.checked(`disposition-delete-${id}`);
    if (keep === null || del === null) differences.push(`grant ${id}: the choice does not offer both keep and delete`);
    else if (keep || del) differences.push(`grant ${id}: the choice opens with ${keep ? "keep" : "delete"} selected`);
    await screen.click("pdpp-end-grants-cancel");
    // Closing reloads the list; the review is shown again once it has.
    await screen.waitFor(REVIEW(sourceId), 30_000);
  }
  return { page, text, differences };
}

export interface AccountDecommissionDeps {
  /** Account's origin and the owner's session cookie value. */
  readonly accountOrigin: string;
  readonly sessionCookie: string;
  readonly page: OwnerPage | undefined;
  readonly sourceId: string;
  readonly personalServerOrigin: string;
  /** The server's own answer, the one the page's data comes from. */
  readonly served: () => Promise<PdppResponse>;
  readonly ownerToken: () => Promise<string | null>;
}

export const ACCOUNT_DECOMMISSION_PATH = "/api/pdpp-grants/decommission";

/**
 * Account's reply to the page's decommission request, after the page was read and found to show what the server holds.
 * The reply is Account's own (the suite records it); the page's text is kept on the case as a recorded exchange.
 */
export async function accountDecommissionReply(deps: AccountDecommissionDeps): Promise<PdppResponse> {
  if (!deps.page) throw stop.control("account-entry.owner-page", `Vana Account's owner page in front of ${deps.personalServerOrigin} to read its decommission review`);
  const token = await deps.ownerToken();
  if (!token) throw stop.fixture("disposable-lifecycle-owner", "An owner token for the synthetic source of the separate server");
  const served = await deps.served();
  const { page, text, differences } = await deps.page.readScreen(
    "/apps",
    (screen) => readDecommissionPage(screen, deps.sourceId),
    "decommission-review"
  );
  const found = [...differences, ...compareDecommissionScreen(page, served.json)];
  recordProductExchange({
    method: "GET",
    url: `${deps.accountOrigin}/apps`,
    requestHeaderNames: [],
    status: 200,
    headers: { "content-type": "text/plain" },
    body: `The decommission review as Account's page shows it:\n${text}`,
  });
  if (found.length > 0) {
    throw stop.control("account-screen.decommission", `Account's decommission review differs from what the server holds: ${found.join("; ")}`);
  }
  await deps.page.select();
  return await pdppRequest(deps.accountOrigin, ACCOUNT_DECOMMISSION_PATH, {
    headers: {
      cookie: `vana_account_session=${deps.sessionCookie}`,
      "x-pdpp-owner-token": token,
      "x-personal-server-origin": deps.personalServerOrigin,
    },
  });
}
