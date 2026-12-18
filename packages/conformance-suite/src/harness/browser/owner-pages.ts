// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's side of an authorization, played on the product's own pages. A product supplies a small script in the
// shape of the OpenID conformance suite's browser tasks and the adapter contract's `pages`: each task names the
// address it applies to and lists commands (`text`, `click`, `wait`) on an element found by id, CSS selector or XPath.
// Secrets appear in a command as `${NAME}` and are filled from the run's private parameters; case values such as
// `{actor.login}` come from the suite. Neither is ever logged or kept in a capture. The suite owns everything else: the browser, the loop that reads where the owner is, what is
// captured, and when the owner has been sent back to the client.

import type { BrowserPage } from "./cdp-browser.ts";

export type PageCommand =
  | readonly ["text", string, string, string]
  | readonly ["click", string, string]
  | readonly ["wait", string, string, ...(string | number)[]]
  /** Read a region of the page by CSS selector, under `name`. Allowed only in a display task; it never edits the page. */
  | readonly ["capture", string, string, "text" | "render"];

/** What the suite read from one named region. `found: false` means the page had no such region. */
export interface CapturedRegion {
  readonly found: boolean;
  /** How many elements the region contains: markup written as text has none, markup the page interpreted has some. */
  readonly childElements?: number;
  /** An image's own state: it loaded, and its natural size. */
  readonly loaded?: boolean;
  readonly naturalHeight?: number;
  readonly naturalWidth?: number;
  readonly src?: string;
  readonly tag?: string;
  readonly text?: string;
}

/** The tasks that only show the owner something; only they may carry a `capture`. */
export const DISPLAY_TASKS: ReadonlySet<string> = new Set(["show", "history", "pending-actions", "show-ending", "app-show"]);

/** One page task of the contract's `pages`: a task name, the address it applies to, and its commands. */
export interface PageTask {
  readonly commands: readonly PageCommand[];
  readonly match: string;
  readonly task: string;
}

export type BrowserScript = readonly PageTask[];

/** The decisions an owner can take on a pending request. Other task names are not decisions. */
export type OwnerDecision = "approve" | "deny";

/**
 * The decision tasks a page may run for a pending request: approve or deny, or approve with a choice taken from the
 * case's `decision.*` values (the stream to drop, the expiry, the language, the identifier, the grantor).
 */
export type PageDecision = OwnerDecision | "narrow" | "set-expiry" | "set-language" | "elect-identifier" | "approve-as-grantor";

/** A case value a selector may carry: an id or word the product gave, never quotes, brackets or spaces that change the selector. */
const SELECTOR_VALUE = /^[A-Za-z0-9_.:@/+-]{1,200}$/u;

/**
 * Fill a case value in a selector, so a task can point at one grant's, one source's or one stream's control: a
 * `{decision.name}` value, or a scope value of section 6.3 (`{source}`, `{stream}`, `{instance}`, ...). Only values that
 * cannot change the selector's shape are filled; any other placeholder is left as written.
 */
export function fillSelector(selector: string, values: Readonly<Record<string, string>>): string {
  return selector.replace(/\{(decision\.[A-Za-z][A-Za-z0-9]*|source|sourceAlias|stream|streams|instance|instanceId)\}/gu, (whole, name: string) => {
    const value = values[name];
    if (value === undefined) return whole;
    if (!SELECTOR_VALUE.test(value)) {
      throw new Error(`The case value for {${name}} cannot go in a selector: it holds characters that would change the selector.`);
    }
    return value;
  });
}

/** Why the owner stops when every task for the page ran and the page stayed: the page offered no way to take the decision. */
export const PAGE_DID_NOT_MOVE = "Every task for this page ran and the page did not move on.";

/** A selector that still names `{stream}`: it points at one stream's row, and is read for each stream the review lists. */
export const isStreamRegion = (selector: string): boolean => selector.includes("{stream}");

/** A text command a decision task may carry: it types the owner's own choice, a `{decision.*}` value, and nothing else. */
const typesChoice = (command: PageCommand) => command[0] === "text" && /^\{decision\.[A-Za-z][A-Za-z0-9]*\}$/u.test(String(command[3]));

/** What the suite saw of the owner's pages: each page as shown just before a task ran on it, and after a decision. */
export interface PageCapture {
  readonly html: string;
  readonly phase: "before" | "after";
  readonly task: string;
  readonly url: string;
}

/** One task the suite ran: where (address without its query), which task, and the commands as the kit wrote them. */
export interface RanTask {
  readonly address: string;
  /** Regions the task's `capture` commands read, by name. */
  readonly captured?: Readonly<Record<string, CapturedRegion>>;
  readonly commands: readonly PageCommand[];
  readonly task: string;
}

interface OwnerRecord {
  readonly captures: readonly PageCapture[];
  /** The origin the browser ended on. */
  readonly finalOrigin: string;
  readonly ran: readonly RanTask[];
}

export type OwnerOutcome =
  /** The product sent the owner back to the address the client registered. */
  | ({ readonly kind: "returned" } & OwnerRecord)
  /** Only with `decision: "none"`: the owner is on the page that asks for the decision, and nothing was decided. */
  | ({ readonly kind: "awaiting-decision"; readonly url: string } & OwnerRecord)
  /** No page in the script matched, or the page stayed put after its tasks: the product's page did not take the decision. */
  | ({ readonly kind: "stuck"; readonly url: string; readonly reason: string } & OwnerRecord);

/** An address without its query: where the browser was, with nothing in it that the product put in the query. */
const addressOf = (url: string) => {
  try {
    const { origin, pathname } = new URL(url);
    return `${origin}${pathname}`;
  } catch {
    return "(not an address)";
  }
};

const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return "(not an address)";
  }
};

/** Whether the browser is on an origin the product declared. The suite types and clicks nowhere else. */
function onDeclared(url: string, origins: ReadonlySet<string>): boolean {
  try {
    return origins.has(new URL(url).origin);
  } catch {
    return false;
  }
}

const WAIT_MS = 10_000;
/** How long a region is looked for once an earlier region of the same task has been read. */
export const SETTLED_WAIT_MS = 1_000;
const MAX_TASKS = 12;

// Address patterns such as "<star>/consent?<star>": a star matches any run of characters.
export function addressMatches(pattern: string, url: string): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/gu, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`, "u").test(url);
}

/**
 * Fill `${NAME}` (a secret of the run) and `{name}` (a case value) in one pass, so a value that itself looks like a
 * placeholder is never filled again. A secret is filled only where `secrets` is given: an address pattern takes none.
 */
function fill(
  value: string,
  secrets: Readonly<Record<string, string>> | undefined,
  values: Readonly<Record<string, string>>
): string {
  return value.replace(/\$\{([A-Z][A-Z0-9_]*)\}|\{([A-Za-z][A-Za-z0-9_.]*)\}/gu, (whole, secretName?: string, valueName?: string) => {
    if (secretName !== undefined) {
      const secret = secrets?.[secretName];
      if (secret === undefined) {
        throw new Error(`The page task names \${${secretName}}, which it may not use here or the run does not supply.`);
      }
      return secret;
    }
    return values[valueName as string] ?? whole;
  });
}

/** The element a command points at, as a script that evaluates to the element or null. */
function finder(by: string, selector: string): string {
  if (by === "id") return `document.getElementById(${JSON.stringify(selector)})`;
  if (by === "xpath") {
    return `document.evaluate(${JSON.stringify(selector)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue`;
  }
  return `document.querySelector(${JSON.stringify(selector)})`;
}

const literal = (value: string) => JSON.stringify(value);

/**
 * The script that reads one region. A closed disclosure (`<details>`) is part of the page the owner is shown and can open,
 * but a browser gives its content no `innerText`; its words are read from the element's text content instead, so a page
 * that keeps a detail one click away still has it read.
 */
export const REGION_READER = (selector: string, mode: string) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (el === null) return { found: false };
  const inner = el.innerText ?? el.textContent ?? "";
  const closed = inner === "" && typeof el.closest === "function" && el.closest("details:not([open])") !== null;
  const text = (closed ? el.textContent ?? "" : inner).replace(/\\s+/g, " ").trim();
  if (${JSON.stringify(mode)} === "text") return { found: true, text };
  const region = { found: true, tag: el.tagName.toLowerCase(), text, childElements: el.querySelectorAll("*").length };
  if (el instanceof HTMLImageElement) {
    return { ...region, src: el.currentSrc || el.src, loaded: el.complete && el.naturalWidth > 0, naturalWidth: el.naturalWidth, naturalHeight: el.naturalHeight };
  }
  return region;
})()`;

/** Read one named region, waiting for it only as long as the page needs to show it. A region that never appears is `found: false`. */
export async function captureRegion(page: BrowserPage, selector: string, mode: string, waitMs = WAIT_MS): Promise<CapturedRegion> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    // biome-ignore lint/performance/noAwaitInLoops: polling the page until the region appears.
    const region = await page.evaluate<CapturedRegion>(REGION_READER(selector, mode));
    if (region.found || Date.now() > deadline) return region;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function runCommand(
  page: BrowserPage,
  command: PageCommand,
  secrets: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>,
  captured: Record<string, CapturedRegion>
): Promise<void> {
  if (command[0] === "capture") {
    const selector = fillSelector(command[2], values);
    // A region of one stream's row is read once the review names its streams, not on the task's first pass.
    // Once a region of this task has been read the page has been waited for: the next ones are looked for briefly, so a
    // review with many optional regions does not cost the full wait for each one it does not draw.
    if (!isStreamRegion(selector)) captured[command[1]] = await captureRegion(page, selector, command[3], Object.keys(captured).length > 0 ? SETTLED_WAIT_MS : WAIT_MS);
    return;
  }
  const [action, by, selector] = command;
  const find = finder(by, fillSelector(selector, values));
  const limit = action === "wait" && typeof command[3] === "number" ? command[3] * 1000 : WAIT_MS;
  const deadline = Date.now() + limit;
  const exists = () => page.evaluate<boolean>(`${find} !== null`);
  while (!(await exists())) {
    if (Date.now() > deadline) {
      throw new Error(`The page offers nothing matching ${selector}.`);
    }
    // biome-ignore lint/performance/noAwaitInLoops: polling the page until its control appears.
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (action === "text") {
    const value = fill(command[3] as string, secrets, values);
    await page.evaluate(
      `(() => { const el = ${find}; el.focus(); el.value = ${JSON.stringify(value)};
        el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`
    );
  } else if (action === "click") {
    await page.evaluate(`${find}.click()`);
  }
}

/**
 * Run a task's commands in order, checking before each one that the browser is still on an origin the product
 * declared. A click may take the owner to another origin; the next command, a typed secret above all, is not run there.
 */
export async function runCommands(
  page: BrowserPage,
  commands: readonly PageCommand[],
  origins: ReadonlySet<string>,
  secrets: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>,
  captured: Record<string, CapturedRegion> = {}
): Promise<void> {
  for (const command of commands) {
    const url = await page.url().catch(() => "");
    if (!onDeclared(url, origins)) {
      throw new Error(
        `The browser is on ${originOf(url)}, which is not one of the origins the product declared. The ${command[0]} command did not run and no secret was typed there.`
      );
    }
    // biome-ignore lint/performance/noAwaitInLoops: one command after another on one page.
    await runCommand(page, command, secrets, values, captured);
  }
}

/** The names (never the values) of the cookies the browser sends to `url`, so a stop shows whether a page session was held. */
async function heldCookies(page: BrowserPage, url: string): Promise<string> {
  const header = await page.cookieHeader(url).catch(() => "");
  const names = header
    .split(";")
    .map((pair) => pair.split("=")[0]?.trim() ?? "")
    .filter((name) => name !== "");
  return names.length === 0 ? " The browser sends no cookie to that address." : ` The browser sends cookies named ${names.join(", ")} to that address.`;
}

/** The first words the page shows, so a stop can say what the product put in front of the owner. */
async function said(page: BrowserPage): Promise<string> {
  const text = await page.evaluate<string>("document.body ? document.body.innerText : ''").catch(() => "");
  const words = text.replace(/\s+/gu, " ").trim().slice(0, 200);
  return words ? ` The page said: "${words}"` : "";
}

/**
 * Take the owner through the product's pages, starting at `startUrl`, until the product sends the owner to the
 * client's address (`returned()` becomes true) or the pages stop making progress. The suite runs a task only on a page
 * of a declared origin, and records which tasks ran, with which commands, and where the browser ended.
 */
export async function playOwner(options: {
  /** `none`: sign in and open the review, then stop before the decision. */
  readonly decision: PageDecision | "none";
  /** The origins the product declared. A page on any other origin gets no command and no secret. */
  readonly origins: ReadonlySet<string>;
  readonly page: BrowserPage;
  readonly returned: () => boolean;
  readonly script: BrowserScript;
  readonly secrets: Readonly<Record<string, string>>;
  /** Where the owner starts; absent: carry on from the page the browser is on. */
  readonly startUrl?: string;
  /** Case values a task may name: `actor.login`, `actor.secret`, and the addresses the task `match` patterns use. */
  readonly values: Readonly<Record<string, string>>;
}): Promise<OwnerOutcome> {
  const { decision, origins, page, returned, script, secrets, startUrl, values } = options;
  const captures: PageCapture[] = [];
  const ran = new Map<string, number>();
  const tasksRun: RanTask[] = [];
  const record = async (): Promise<OwnerRecord> => ({
    captures,
    finalOrigin: originOf(await page.url().catch(() => "")),
    ran: tasksRun,
  });
  const stuck = async (url: string, reason: string): Promise<OwnerOutcome> => ({ kind: "stuck", url, reason, ...(await record()) });
  if (startUrl !== undefined) {
    await page.navigate(startUrl);
  }
  for (let step = 0; step < MAX_TASKS; step++) {
    if (returned()) {
      return { kind: "returned", ...(await record()) };
    }
    const url = await page.url();
    if (!onDeclared(url, origins)) {
      return stuck(
        addressOf(url),
        `The browser is on ${originOf(url)}, which is not one of the origins the product declared. No command ran and no secret was typed there.`
      );
    }
    const here = script.filter(({ match }) => addressMatches(fill(match, undefined, values), url));
    if (here.length === 0) {
      return stuck(url, `No page of the browser script matches the page the owner is on, ${addressOf(url)}.${await said(page)}${await heldCookies(page, url)}`);
    }
    const task = (decision === "none" ? ["sign-in", "show"] : ["sign-in", "show", decision])
      .map((name) => here.find((candidate) => candidate.task === name))
      .find((candidate) => candidate !== undefined && (ran.get(`${url}\n${candidate.task}`) ?? 0) === 0);
    if (!task) {
      if (decision === "none") {
        return { kind: "awaiting-decision", url, ...(await record()) };
      }
      return stuck(url, PAGE_DID_NOT_MOVE);
    }
    // The consent page is captured before the task runs. A task that types into it could change what is approved
    // after the capture, so only the sign-in task may type a value of its own; a decision task may type only the
    // owner's choice the case asked for (`{decision.*}`), which is the decision itself.
    if (task.task !== "sign-in" && task.commands.some((command) => command[0] === "text" && !typesChoice(command))) {
      return stuck(url, `The "${task.task}" task types into a page. Only the sign-in task may; a page the owner decides on is clicked, or given the owner's own choice, never edited.`);
    }
    if (!DISPLAY_TASKS.has(task.task) && task.commands.some(([action]) => action === "capture")) {
      return stuck(url, `The "${task.task}" task carries a capture. Only a display task (${[...DISPLAY_TASKS].join(", ")}) may read a region; a task that decides or signs in does not.`);
    }
    ran.set(`${url}\n${task.task}`, 1);
    const captured: Record<string, CapturedRegion> = {};
    const ranTask: RanTask = { address: addressOf(url), task: task.task, commands: task.commands };
    tasksRun.push(ranTask);
    // biome-ignore lint/performance/noAwaitInLoops: the owner's steps are sequential by nature.
    const html = await page.html().catch(() => "");
    if (task.task !== "sign-in") {
      captures.push({ url, task: task.task, phase: "before", html });
    }
    try {
      await runCommands(page, task.commands, origins, secrets, values, captured);
    } catch (error) {
      return stuck(url, `${error instanceof Error ? error.message : String(error)}${await said(page)}`);
    }
    if (Object.keys(captured).length > 0) tasksRun[tasksRun.length - 1] = { ...ranTask, captured };
    await page.waitForLoad();
    const deadline = Date.now() + 2000;
    while (!returned() && (await page.url().catch(() => url)) === url && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (DISPLAY_TASKS.has(task.task)) {
      // A display task waits for the page to show what it shows; the page as shown then is what the owner reviews.
      captures.push({ url: await page.url().catch(() => url), task: task.task, phase: "after", html: await page.html().catch(() => "") });
    }
    if (task.task === decision) {
      // The page the owner is left on after the decision, so a later reader sees what the product showed in answer.
      captures.push({ url: await page.url().catch(() => url), task: task.task, phase: "after", html: await page.html().catch(() => "") });
    }
  }
  return returned()
    ? { kind: "returned", ...(await record()) }
    : stuck(await page.url().catch(() => ""), "The pages used up the task limit.");
}

/**
 * Sign the owner in on the product's own sign-in page and stop there. A product whose owner routes need the owner's
 * signed-in session as well as a bearer is then reached with that session (see `AuthorizationJourney.ownerSession`).
 * The owner is signed in only when the product put a new session on the browser; a page that merely lost its sign-in
 * control (an error page, a redirect to somewhere else) is not a sign-in.
 */
export async function signInOwner(options: {
  readonly origins: ReadonlySet<string>;
  readonly page: BrowserPage;
  readonly script: BrowserScript;
  readonly secrets: Readonly<Record<string, string>>;
  readonly startUrl: string;
  readonly values: Readonly<Record<string, string>>;
}): Promise<{ readonly signedIn: boolean; readonly reason?: string; readonly ran: readonly RanTask[]; readonly finalOrigin: string }> {
  const { origins, page, script, secrets, startUrl, values } = options;
  const ran: RanTask[] = [];
  const result = async (signedIn: boolean, reason?: string) => ({
    signedIn,
    ...(reason !== undefined && { reason }),
    ran,
    finalOrigin: originOf(await page.url().catch(() => "")),
  });
  await page.navigate(startUrl);
  const url = await page.url();
  if (!onDeclared(url, origins)) {
    return result(false, `The browser is on ${originOf(url)}, which is not one of the origins the product declared. No command ran and no secret was typed there.`);
  }
  const task = script.find(({ task: name, match }) => name === "sign-in" && addressMatches(fill(match, undefined, values), url));
  if (!task) {
    return result(false, "No sign-in page task matches the page the owner is on.");
  }
  const before = await page.cookieHeader(url).catch(() => "");
  ran.push({ address: addressOf(url), task: task.task, commands: task.commands });
  try {
    await runCommands(page, task.commands, origins, secrets, values);
  } catch (error) {
    return result(false, error instanceof Error ? error.message : String(error));
  }
  await page.waitForLoad();
  // A session cookie is not enough: a tracking cookie and an error page would pass. The owner must also be left on a
  // page of a declared origin. The address is not compared with the sign-in page's: a product returns an owner who
  // signed in at its sign-in address to that same address, so the field the first command typed into is the proof.
  const ended = await page.url().catch(() => "");
  if (!onDeclared(ended, origins)) {
    return result(false, `The sign-in ended on ${originOf(ended)}, which is not one of the origins the product declared.`);
  }
  const [, by, selector] = task.commands[0] as PageCommand;
  const stillAsking = await page.evaluate<boolean>(`${finder(by, selector)} !== null`).catch(() => false);
  if (stillAsking) {
    return result(false, "The sign-in page still asks for the owner's sign-in.");
  }
  const after = await page.cookieHeader(url).catch(() => "");
  return after !== "" && after !== before
    ? result(true)
    : result(false, "The page moved on, but the product set no session on the browser, so nothing shows the owner signed in.");
}
