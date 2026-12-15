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
  | readonly ["wait", string, string, ...(string | number)[]];

/** One page task of the contract's `pages`: a task name, the address it applies to, and its commands. */
export interface PageTask {
  readonly commands: readonly PageCommand[];
  readonly match: string;
  readonly task: string;
}

export type BrowserScript = readonly PageTask[];

/** The decisions an owner can take on a pending request. Other task names are not decisions. */
export type OwnerDecision = "approve" | "deny";

/** What the suite saw of the owner's pages: each page as shown just before a task ran on it. */
export interface PageCapture {
  readonly html: string;
  readonly task: string;
  readonly url: string;
}

export type OwnerOutcome =
  /** The product sent the owner back to the address the client registered. */
  | { readonly kind: "returned"; readonly captures: readonly PageCapture[] }
  /** Only with `decision: "none"`: the owner is on the page that asks for the decision, and nothing was decided. */
  | { readonly kind: "awaiting-decision"; readonly captures: readonly PageCapture[]; readonly url: string }
  /** No page in the script matched, or the page stayed put after its tasks: the product's page did not take the decision. */
  | { readonly kind: "stuck"; readonly captures: readonly PageCapture[]; readonly url: string; readonly reason: string };

const WAIT_MS = 10_000;
const MAX_TASKS = 12;

// Address patterns such as "<star>/consent?<star>": a star matches any run of characters.
export function addressMatches(pattern: string, url: string): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/gu, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`, "u").test(url);
}

function fill(
  value: string,
  secrets: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>
): string {
  return value
    .replace(/\$\{([A-Z][A-Z0-9_]*)\}/gu, (_whole, name: string) => {
      const secret = secrets[name];
      if (secret === undefined) {
        throw new Error(`The page task names \${${name}}, which the run does not supply.`);
      }
      return secret;
    })
    .replace(/\{([A-Za-z][A-Za-z0-9_.]*)\}/gu, (whole, name: string) => values[name] ?? whole);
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

async function runCommand(
  page: BrowserPage,
  command: PageCommand,
  secrets: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>
): Promise<void> {
  const [action, by, selector] = command;
  const find = finder(by, selector);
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

/** The first words the page shows, so a stop can say what the product put in front of the owner. */
async function said(page: BrowserPage): Promise<string> {
  const text = await page.evaluate<string>("document.body ? document.body.innerText : ''").catch(() => "");
  const words = text.replace(/\s+/gu, " ").trim().slice(0, 200);
  return words ? ` The page said: "${words}"` : "";
}

/**
 * Take the owner through the product's pages, starting at `startUrl`, until the product sends the owner to the
 * client's address (`returned()` becomes true) or the pages stop making progress.
 */
export async function playOwner(options: {
  /** `none`: sign in and open the review, then stop before the decision. */
  readonly decision: OwnerDecision | "none";
  readonly page: BrowserPage;
  readonly returned: () => boolean;
  readonly script: BrowserScript;
  readonly secrets: Readonly<Record<string, string>>;
  /** Where the owner starts; absent: carry on from the page the browser is on. */
  readonly startUrl?: string;
  /** Case values a task may name: `actor.login`, `actor.secret`, and the addresses the task `match` patterns use. */
  readonly values: Readonly<Record<string, string>>;
}): Promise<OwnerOutcome> {
  const { decision, page, returned, script, secrets, startUrl, values } = options;
  const captures: PageCapture[] = [];
  const ran = new Map<string, number>();
  if (startUrl !== undefined) {
    await page.navigate(startUrl);
  }
  for (let step = 0; step < MAX_TASKS; step++) {
    if (returned()) {
      return { kind: "returned", captures };
    }
    const url = await page.url();
    const here = script.filter(({ match }) => addressMatches(fill(match, secrets, values), url));
    if (here.length === 0) {
      return {
        kind: "stuck",
        captures,
        url,
        reason: `No page of the browser script matches the page the owner is on.${await said(page)}`,
      };
    }
    const task = (decision === "none" ? ["sign-in", "show"] : ["sign-in", "show", decision])
      .map((name) => here.find((candidate) => candidate.task === name))
      .find((candidate) => candidate !== undefined && (ran.get(`${url}\n${candidate.task}`) ?? 0) === 0);
    if (!task) {
      if (decision === "none") {
        return { kind: "awaiting-decision", captures, url };
      }
      return { kind: "stuck", captures, url, reason: "Every task for this page ran and the page did not move on." };
    }
    ran.set(`${url}\n${task.task}`, 1);
    // biome-ignore lint/performance/noAwaitInLoops: the owner's steps are sequential by nature.
    const html = await page.html().catch(() => "");
    if (task.task !== "sign-in") {
      captures.push({ url, task: task.task, html });
    }
    try {
      for (const command of task.commands) {
        // biome-ignore lint/performance/noAwaitInLoops: one command after another on one page.
        await runCommand(page, command, secrets, values);
      }
    } catch (error) {
      return {
        kind: "stuck",
        captures,
        url,
        reason: `${error instanceof Error ? error.message : String(error)}${await said(page)}`,
      };
    }
    await page.waitForLoad();
    const deadline = Date.now() + 2000;
    while (!returned() && (await page.url().catch(() => url)) === url && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  return { kind: returned() ? "returned" : "stuck", captures, url: await page.url(), reason: "The pages used up the task limit." } as OwnerOutcome;
}

/**
 * Sign the owner in on the product's own sign-in page and stop there. A product whose owner routes need the owner's
 * signed-in session as well as a bearer is then reached with that session (see `AuthorizationJourney.ownerSession`).
 */
export async function signInOwner(options: {
  readonly page: BrowserPage;
  readonly script: BrowserScript;
  readonly secrets: Readonly<Record<string, string>>;
  readonly startUrl: string;
  readonly values: Readonly<Record<string, string>>;
}): Promise<{ readonly signedIn: boolean; readonly reason?: string }> {
  const { page, script, secrets, startUrl, values } = options;
  await page.navigate(startUrl);
  const url = await page.url();
  const task = script.find(({ task: name, match }) => name === "sign-in" && addressMatches(fill(match, secrets, values), url));
  if (!task) {
    return { signedIn: false, reason: "No sign-in page task matches the page the owner is on." };
  }
  try {
    for (const command of task.commands) {
      // biome-ignore lint/performance/noAwaitInLoops: one command after another on one page.
      await runCommand(page, command, secrets, values);
    }
  } catch (error) {
    return { signedIn: false, reason: error instanceof Error ? error.message : String(error) };
  }
  await page.waitForLoad();
  // Signed in when the page no longer offers the control the sign-in task started with.
  const [, by, selector] = task.commands[0] as PageCommand;
  const stillAsking = await page.evaluate<boolean>(`${finder(by, selector)} !== null`).catch(() => false);
  return stillAsking ? { signedIn: false, reason: "The sign-in page still asks for the owner's sign-in." } : { signedIn: true };
}
