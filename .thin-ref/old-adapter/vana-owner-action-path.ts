// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which way each action the owner takes in a case was made. A result that says "measured through Vana Account" is only
// as true as the ways its owner actions went, so the kit notes each one, in one line, at the place it sends it:
//
//   screen         the owner pressed it on Account's own screen (the kit clicked the control and read what the screen then showed)
//   account-route  the kit called Account's own route for it, with the owner's session
//   server-route   the kit called the Personal Server's owner route for it
//
// A line goes to `owner-action-paths.jsonl` beside the run's page captures (PDPP_VANA_PAGE_DIR), as one line per action,
// with the number of cases the suite had finished when it was made. That is the way kit-opened-sessions.jsonl is tied to
// a case (vana-kit-session-ledger.ts): a shard runs its cases one after another and appends one line per finished case to
// PDPP_CASE_TIMES_FILE, so the case running now is the one after the lines already written. conformance/scripts/
// owner-action-paths.py joins the ledger with the shard's case times and the page's case-to-rule records, and counts the
// ways per rule.
//
// An action that is not made on the screen says why, in one of the words of WHY below, so a reader of the result can tell
// "Account has no control for this" from "the case sends a request a screen cannot send".
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { entryMode } from "./vana-ltrp1.ts";

/** The way an owner action went. */
export type OwnerActionPath = "screen" | "account-route" | "server-route";

/** What the owner did. */
export type OwnerAction =
  /** Approve (or decline) an app's request for access, or a recovery, on Account's page. */
  | "approve-grant"
  /** End one grant (the owner's "revoke"). */
  | "end-grant"
  /** End several grants of one app in one action. */
  | "end-grants"
  /** End every grant of an app (the owner's "disconnect"). */
  | "end-app"
  /** End a grant and ask for a narrower one. */
  | "narrow"
  /** Ask the app to delete the data of a grant, now or when access ends. */
  | "erase"
  /** End every grant of the server. */
  | "decommission"
  /** Record the owner's keep or delete choice for a grant that already ended. */
  | "choose-held-data"
  /** Operator and test-support routes: disable tokens, re-establish history, a client's own revocation. */
  | "operator";

/** Why an action was not made on a screen (a screen action carries none). */
export const WHY = {
  /** Account has no control for this action. */
  noControl: "account-has-no-control",
  /** The case sends a missing or invalid choice to see whether the product refuses it; a screen cannot send one. */
  choiceProbe: "case-sends-a-choice-no-screen-can-send",
  /** The case times the request, or arms a fault for it. */
  timed: "case-times-or-faults-the-request",
  /** The case probes this interface itself: the route is the thing under test. */
  interfaceUnderTest: "route-is-the-interface-under-test",
  /** The action is the product's operator or test-support route. */
  operator: "operator-or-test-support-route",
  /** The grants are set up by the kit as a tool for the case, not owner actions under test. */
  setup: "setup-for-the-case",
  /** Account's screen would end or record more than the case asked for (other active grants, an earlier ended grant that needs a choice). */
  wider: "account-screen-would-act-on-more-than-the-case-asks",
  /** The case reads the server's own reply to the ending (its body, or an exchange it cites as evidence); a screen shows only the outcome. */
  reply: "case-reads-the-servers-own-reply-to-the-ending",
  /** The server's own review does not list the grants the case names (an unknown grant, or a history that is not current). */
  unlisted: "server-does-not-list-what-the-case-names",
  /** No Account page is in front of this server in this process. */
  noPage: "no-account-page-in-front-of-this-server",
  /** The server's grant list did not answer, so when the grant ends is unknown and the screen's window cannot be judged. */
  expiryUnknown: "grant-expiry-unknown-server-grant-list-unanswered",
  /** Account, as built, does not offer this control on the screen for the state the grant is in (the ledger line's `state` names it). */
  notOffered: "account-does-not-offer-this-on-screen-for-the-grants-state",
  /** The kit has not converted this action yet. */
  notConverted: "kit-has-not-converted-this",
} as const;
export type OwnerActionWhy = (typeof WHY)[keyof typeof WHY];

export interface OwnerActionEntry {
  readonly action: OwnerAction;
  readonly path: OwnerActionPath;
  /** The route or screen control used, as `POST /pdpp/v1/owner/grants/end` or `pdpp-end-grants-confirm`. */
  readonly route: string;
  /** The kit function that made it. */
  readonly site: string;
  /** The grants the action names, when it names them. */
  readonly grants?: number;
  /** Why it was not made on the screen (required for the two route paths). */
  readonly why?: OwnerActionWhy;
  /** What the owner's review said of the grant when the action was made ("active" or "ended"), for an action whose meaning depends on it. */
  readonly grantState?: "active" | "ended" | "unlisted";
  /** How long the owner action took in the case, in milliseconds, for a screen ending (what a timed case has to wait for). */
  readonly ms?: number;
  /** For an action kept on its route because the page does not offer the control: what the page showed for the grant. */
  readonly state?: string;
  /** For a screen action: how many requests the page started that match the press (more than one is recorded, not judged). */
  readonly requests?: number;
  /** A screen attempt that did not complete: what stopped it (a refused or unconfirmed ending, a missing control, a page the kit could not read). */
  readonly failed?: string;
}

/** The ledger file, when this process writes one. */
export const LEDGER_NAME = "owner-action-paths.jsonl";

/** The number of cases the suite has finished in this shard (PDPP_CASE_TIMES_FILE lines), or null when it is not written. */
export function finishedCaseCount(env: NodeJS.ProcessEnv = process.env): number | null {
  const times = env.PDPP_CASE_TIMES_FILE;
  try {
    return times && existsSync(times) ? readFileSync(times, "utf8").split("\n").filter(Boolean).length : null;
  } catch {
    return null;
  }
}

/** Note one owner action in the run's ledger. Never throws: a ledger line is not worth a request. */
export function recordOwnerAction(entry: OwnerActionEntry, env: NodeJS.ProcessEnv = process.env): void {
  const dir = env.PDPP_VANA_PAGE_DIR;
  if (!dir) return;
  try {
    appendFileSync(
      join(dir, LEDGER_NAME),
      `${JSON.stringify({ at: new Date().toISOString(), finishedCases: finishedCaseCount(env), entry: entryMode(), ...entry })}\n`
    );
  } catch {
    // A ledger line is never worth a request.
  }
}

/** Note an action that goes to the Personal Server's owner route, then make it. */
export async function viaServerRoute<T>(entry: Omit<OwnerActionEntry, "path">, send: () => Promise<T>): Promise<T> {
  recordOwnerAction({ ...entry, path: "server-route" });
  return await send();
}

/** Note an action that goes to Account's own route, then make it. */
export async function viaAccountRoute<T>(entry: Omit<OwnerActionEntry, "path">, send: () => Promise<T>): Promise<T> {
  recordOwnerAction({ ...entry, path: "account-route" });
  return await send();
}
