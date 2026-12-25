// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's side of an authorization, played on the product's own pages. A product supplies a small script in the
// shape of the OpenID conformance suite's browser tasks and the adapter contract's `pages`: each task names the
// address it applies to and lists commands (`text`, `click`, `wait`) on an element found by id, CSS selector or XPath.
// Secrets appear in a command as `${NAME}` and are filled from the run's private parameters; case values such as
// `{actor.login}` come from the suite. Neither is ever logged or kept in a capture. The suite owns everything else: the browser, the loop that reads where the owner is, what is
// captured, and when the owner has been sent back to the client.

import { publishedFailure, SuiteStepError, textClass } from "../published-failure.ts";
import type { BrowserPage } from "./cdp-browser.ts";
import { containsFinalReviewMarker, finalReviewMarkerError, withoutFinalReviewMarker } from "./final-review-marker.ts";
import { type PageRender, type RenderReadConfig, renderReaderScript } from "../consent-render.ts";

export type PageCommand =
  | readonly ["final-review"]
  | readonly ["text", string, string, string]
  /** `if-offered` as a fourth member leaves the click out when the page has no such control (a "show" button the page has already pressed for the owner). */
  | readonly ["click", string, string, ...string[]]
  /**
   * Put a checkbox in the stated state and check that it took: `check` ticks it, `uncheck` clears it, and neither presses a
   * control that already is. A control the page has disabled cannot be changed, which stops the task. `if-offered` as a
   * fourth member leaves the command out when the page has no such control (a field the page never lets the owner share).
   */
  | readonly ["check" | "uncheck", string, string, ...string[]]
  /**
   * Repeat `commands` once for each item of a list the case supplies (`decision.dropFields`, ...). In the commands
   * `{<name>.<key>}` is the item's own value: `["each", "decision.dropFields", "f", [["uncheck", "css", "#{f.stream}-{f.field}"]]]`.
   * The repeat is written out before the task runs; it nests no repeat.
   */
  | readonly ["each", string, string, readonly PageCommand[]]
  /**
   * `["open", by, controlSelector, targetSelector]`: press a control until its target shows. Nothing is pressed when the
   * target already shows. A press made before the page's script took over does nothing, so the press is repeated until the
   * target appears or the wait runs out.
   */
  | readonly ["open", string, string, string]
  /**
   * `["offered", by, selector]`: the task goes on only when the page offers this control. A page that does not offer it
   * (an action the product gives the owner elsewhere for this grant's state) ends the task as not offered, and the owner
   * acts by the kit's route for the same action.
   */
  | readonly ["offered", string, string]
  | readonly ["wait", string, string, ...(string | number)[]]
  /** Read a region of the page by CSS selector, under `name`. Allowed only in a display task; it never edits the page. */
  | readonly ["capture", string, string, "text" | "render" | "content" | "lines"]
  /** Read the whole consent page as authored values render in it: the kit declares where each sink, the images and the monogram are (`consent-render.ts`); the suite reads them from the page's own DOM. Display tasks only, like `capture`. */
  | readonly ["capture-render", string, RenderReadConfig];

/** What the suite read from one named region. `found: false` means the page had no such region. */
export interface CapturedRegion {
  readonly found: boolean;
  /** Observed on the rendered page; absent when the browser supplied no layout evidence. */
  readonly visible?: boolean;
  /** How many elements the region contains: markup written as text has none, markup the page interpreted has some. */
  readonly childElements?: number;
  /** Element names inside the region, in document order: markup written as text has none. */
  readonly elements?: readonly string[];
  /** The region's parsed structure: each element's tag and attribute names, nested; text and attribute values omitted. */
  readonly structure?: string;
  /** An image's own state: it loaded, and its natural size. */
  readonly loaded?: boolean;
  readonly naturalHeight?: number;
  readonly naturalWidth?: number;
  readonly src?: string;
  /** A link's own target, as the page wrote it. */
  readonly href?: string;
  readonly tag?: string;
  readonly text?: string;
  /** A `render` capture also reads the element's own `data-*` attributes (the page's own markers, such as an unverified flag) and the language the page marks it with. */
  readonly data?: Readonly<Record<string, string>>;
  readonly lang?: string;
  /** The language the document as a whole is marked with (`<html lang>`), read with any render capture. */
  readonly pageLang?: string;
  /** The page's own labelled category of the region (the nearest enclosing `data-category`), which says what kind of content the page files it under. */
  readonly category?: string;
  /** The text of each list item inside the region, in order. */
  readonly items?: readonly string[];
  /** A `capture-render` read: every declared sink, image and attribute of the page as rendered. */
  readonly pageRender?: PageRender;
}

/** The tasks that only show the owner something; only they may carry a `capture`. */
export const DISPLAY_TASKS: ReadonlySet<string> = new Set(["show", "capture-render", "history", "pending-actions", "show-ending", "app-show"]);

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

/** A stream label may be interpolated as CSS string data, never as selector syntax. */
function selectorValue(value: string, template: string, offset: number, length: number, stream: boolean): string | undefined {
  if (SELECTOR_VALUE.test(value)) return value;
  if (!stream || value.length === 0 || value.length > 200 || /\p{Cc}/u.test(value)) return undefined;
  const quote = /\[[A-Za-z_][A-Za-z0-9_-]*\s*=\s*(["'])([^"'[\]\\]*)$/u.exec(template.slice(0, offset))?.[1];
  const rest = template.slice(offset + length);
  if (!quote) return undefined;
  const end = rest.indexOf(quote);
  if (end < 0 || /["'[\]\\]/u.test(rest.slice(0, end)) || !/^\s*\]/u.test(rest.slice(end + 1))) return undefined;
  // Hex escaping every code point also keeps a value from becoming a template placeholder in a later expansion.
  return Array.from(value, (character) => `\\${character.codePointAt(0)?.toString(16)} `).join("");
}

/**
 * Fill a case value in a selector, so a task can point at one grant's, one source's or one stream's control: a
 * `{decision.name}` value, or a scope value of section 6.3 (`{source}`, `{stream}`, `{instance}`, ...). Only values that
 * cannot change the selector's shape are filled; any other placeholder is left as written.
 */
export function fillSelector(selector: string, values: Readonly<Record<string, string>>): string {
  return selector.replace(/\{(decision\.[A-Za-z][A-Za-z0-9]*|source|sourceAlias|sourceName|stream|streams|instance|instanceId)\}/gu, (whole, name: string, offset: number) => {
    const value = values[name];
    if (value === undefined) return whole;
    const encoded = selectorValue(value, selector, offset, whole.length, name === "stream");
    if (encoded === undefined) {
      throw new SuiteStepError(`The case value for {${name}} cannot go in a selector: it holds characters that would change the selector.`);
    }
    return encoded;
  });
}

export interface FinalDecisionPage {
  readonly html: string;
  readonly visible: string;
  /** If the kit binds per-stream rows, these are the requested streams whose row's own label is visible. */
  readonly boundLabels?: readonly string[];
}

async function readFinalDecisionPage(
  page: BrowserPage, script: BrowserScript, url: string, streams: readonly string[], values: Readonly<Record<string, string>>,
): Promise<FinalDecisionPage> {
  const displayTasks = script.filter(({ task, match }) => task === "show" && addressMatches(fill(match, undefined, values), url));
  const namesBoundRows = displayTasks.some(({ commands }) => commands.some((command) =>
    command[0] === "capture" && command[1] === "stream.{stream}.label" && isStreamRegion(command[2])
  ));
  const templates = displayTasks.flatMap(({ commands }) =>
    commands.flatMap((command) => command[0] === "capture" && command[1] === "stream.{stream}.label" &&
      isStreamRegion(command[2]) && !command[2].includes(",") ? [command[2]] : []));
  const bindings = streams.map((stream) => ({
    stream,
    selectors: templates.map((template) => fillSelector(template, { ...values, stream })),
  }));
  return page.evaluate<FinalDecisionPage>(`(() => {
    const bindings = ${JSON.stringify(bindings)};
    const shown = (el) => el instanceof HTMLElement && el.getClientRects().length > 0 &&
      (!el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) &&
      el.innerText.trim() !== "";
    return {
      html: document.documentElement.outerHTML,
      visible: document.body?.innerText ?? "",
      ...(${namesBoundRows} ? { boundLabels: bindings.filter(({selectors}) => selectors
        .some(selector => Array.from(document.querySelectorAll(selector)).some(shown))).map(({stream}) => stream) } : {}),
    };
  })()`);
}

/** Why the owner stops when every task for the page ran and the page stayed: the page offered no way to take the decision. */
/** The end of a stuck reason: the owner pressed the final approval and the product kept them on a page of its own. */
export const FINAL_APPROVAL_KEPT = "the final approval did not return to the registered client";
export const PAGE_DID_NOT_MOVE = "Every task for this page ran and the page did not move on.";

/** A selector that still names `{stream}`: it points at one stream's row, and is read for each stream the review lists. */
export const isStreamRegion = (selector: string): boolean => selector.includes("{stream}");

/** A text command a decision task may carry: it types the owner's own choice, a `{decision.*}` value, and nothing else. */
const typesChoice = (command: PageCommand) => command[0] === "text" && /^\{decision\.[A-Za-z][A-Za-z0-9]*\}$/u.test(String(command[3]));

/** The lists a case supplies to a repeat: each item is a set of plain values the repeat's commands name as `{<as>.<key>}`. */
export type PageLists = Readonly<Record<string, readonly Readonly<Record<string, string>>[]>>;

/** Whether `command` types something other than the owner's own choice (a `{decision.*}` value, or the item of a repeat over one). */
function typesMore(command: PageCommand): boolean {
  if (command[0] === "each") {
    const own = (text: string) => text.startsWith(`{${command[2]}.`) && /^\{[A-Za-z][A-Za-z0-9]*\.[A-Za-z][A-Za-z0-9]*\}$/u.test(text);
    return command[3].some((inner) => inner[0] === "text" && !own(String(inner[3])) && !typesChoice(inner));
  }
  return command[0] === "text" && !typesChoice(command);
}

/** The lists a task's repeats run over. A task may ask which accounts the owner picks, or which details the owner declines; a case that names none gets empty lists, so those repeats run zero times. */
export const ownerLists = (supplied?: PageLists): PageLists => ({ "decision.pickInstances": [], "decision.afterPicks": [], "decision.declineDetails": [], ...supplied });

/** Write the repeats of a task out: one copy of the repeat's commands per item, with the item's values in place. */
export function expandCommands(commands: readonly PageCommand[], lists: PageLists): PageCommand[] {
  const out: PageCommand[] = [];
  for (const command of commands) {
    if (command[0] !== "each") {
      out.push(command);
      continue;
    }
    const [, listName, name, inner] = command;
    const items = lists[listName];
    if (items === undefined) {
      throw new SuiteStepError(`The page task repeats over ${listName}, which this case does not supply.`);
    }
    for (const item of items) {
      const put = (text: string, selector: boolean) =>
        text.replace(/\{([A-Za-z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)\}/gu, (whole, owner: string, key: string, offset: number) => {
          if (owner !== name) return whole;
          const value = item[key];
          if (value === undefined) throw new SuiteStepError(`The item of ${listName} has no value named ${key}.`);
          if (!selector) return value;
          const encoded = selectorValue(value, text, offset, whole.length, key === "stream");
          if (encoded === undefined) {
            throw new SuiteStepError(`The value ${key} of ${listName} cannot go in a selector: it holds characters that would change the selector.`);
          }
          return encoded;
        });
      for (const one of inner) {
        if (one[0] === "each") throw new SuiteStepError("A repeat in a page task nests no repeat.");
        if (one[0] === "text") out.push(["text", one[1], put(one[2], true), put(one[3], false)]);
        else if (one[0] === "capture" || one[0] === "capture-render") out.push(one);
        else out.push([...one.slice(0, 2), put(one[2] as string, true), ...one.slice(3)] as unknown as PageCommand);
      }
    }
  }
  return out;
}

const two = (value: number) => String(value).padStart(2, "0");

/**
 * What a date or date-time control holds for an instant the case names, or null when the control cannot hold that instant
 * as it is (a date control cannot keep a time of day; the control shows no more than three decimal digits of a second).
 * A value that is no instant, or a control of another kind, is left as written.
 */
export function controlValue(value: string, type: string): string | null {
  if (type !== "date" && type !== "datetime-local") return value;
  const fraction = /[Tt]\d{2}:\d{2}:\d{2}\.(\d+)/u.exec(value)?.[1];
  if (fraction !== undefined && /[^0]/u.test(fraction.slice(3))) return null;
  const at = new Date(/^\d{4}-\d{2}-\d{2}$/u.test(value) ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(at.getTime())) return null;
  const date = `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())}`;
  if (type === "date") return at.getTime() % 86_400_000 === 0 ? date : null;
  // The shortest form the control itself keeps: no seconds when they are zero, no fraction when it is zero.
  const head = `${date}T${two(at.getUTCHours())}:${two(at.getUTCMinutes())}`;
  const seconds = at.getUTCSeconds();
  const millis = at.getUTCMilliseconds();
  if (millis !== 0) return `${head}:${two(seconds)}.${String(millis).padStart(3, "0")}`;
  return seconds === 0 ? head : `${head}:${two(seconds)}`;
}

/** The instant a control's own bound (`min`, `max`) names; the control reads it as UTC. */
const boundAt = (value: string) => new Date(/[zZ]|[+-]\d{2}:?\d{2}$/u.test(value) ? value : /^\d{4}-\d{2}-\d{2}$/u.test(value) ? `${value}T00:00:00Z` : `${value}Z`).getTime();

/** What the suite saw of the owner's pages: each page as shown just before a task ran on it, and after a decision. */
export interface PageCapture {
  readonly html: string;
  /** Actual visible words from the same browser snapshot, if the browser could read them. */
  readonly visible?: string;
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
  /** The path of the page the owner ended on, never its query: the consent session a failed request is read back by. */
  readonly finalPath?: string;
  readonly ran: readonly RanTask[];
}

export type OwnerOutcome =
  /** The product sent the owner back to the address the client registered. */
  | ({ readonly kind: "returned" } & OwnerRecord)
  /** Only with `decision: "none"`: the owner is on the page that asks for the decision, and nothing was decided. */
  | ({ readonly kind: "awaiting-decision"; readonly url: string } & OwnerRecord)
  /** No page in the script matched, or the page stayed put after its tasks: the product's page did not take the decision. */
  | ({ readonly kind: "stuck"; readonly url: string; readonly reason: string; readonly documentStatus?: number } & OwnerRecord);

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

/** Which kind of place an undeclared address is, without quoting it: the product chose it, and it can carry a private name. */
const placeOf = (url: string): string => {
  if (originOf(url) === "null" || originOf(url) === "(not an address)") return "a blank page or the browser's own error page";
  const parsed = new URL(url);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
  return loopback && parsed.pathname === "/callback" ? "a callback of the suite's own app" : loopback ? "another address of this machine" : "another site";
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
/** How long the control a task presses is given to show: a server that compiles or loads the page late is slow, not silent. */
const CONTROL_WAIT_MS = 30_000;
/** How long a refusal the page shows is left for the control still to come before the page is read as final. */
const REFUSED_MS = 1_500;
/** How long a control pressed until its target shows is given: the page may not have taken over yet. */
const OPEN_MS = 90_000;
/** How many times the page's own "Try again" is pressed in its failed state. */
const OPEN_RETRIES = 3;
/** How long a pressed control gets to do something before it is pressed once more. */
const OPEN_QUIET_MS = 12_000;
/**
 * How long a control the kit marks `if-offered` is given to appear before it counts as not offered. It counts from when the
 * page last changed as far as the owner can tell, not for each control: a page that lacks four of them costs this once.
 */
export const OPTIONAL_MS = 1_500;
/**
 * How long a region is looked for once the page has been waited for (an earlier region of the same task was read, or the task's
 * own `wait` found the page). A grant with a short lifetime ends 20 seconds after the request: a review with sixteen regions
 * it does not draw must not spend those seconds looking for them.
 */
export const SETTLED_WAIT_MS = 0;
const MAX_TASKS = 12;
/**
 * How long the owner's decision gets to send the owner on (a wallet signature and the product's answer can take
 * seconds under load). The signed adapter waited 30 s for a decision to end; giving up after two seconds read a
 * slow approval as a page that offered no decision.
 */
export const DECISION_WAIT_MS = 30_000;
/** How long a browser that has left the product's origins is given for its return to reach the suite's own callback. */
const RETURN_WAIT_MS = 2000;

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
        throw new SuiteStepError(`The page task names \${${secretName}}, which it may not use here or the run does not supply.`);
      }
      return secret;
    }
    return values[valueName as string] ?? whole;
  });
}

/**
 * The test ids the page does show that begin like the ones a missing selector names, so a stop says what the
 * page offered in place of the control. The declared ending region is also read, even for a selector without a test-id prefix.
 */
async function nearbyControls(page: BrowserPage, selector: string, endingNotice?: string): Promise<string> {
  const named = /data-testid\^?="([A-Za-z0-9_]+-[A-Za-z0-9_]+-)/u.exec(selector)?.[1];
  const shown = named === undefined ? [] : await page
    .evaluate<string[]>(`Array.from(document.querySelectorAll('[data-testid^="${named}"]')).slice(0, 12).map((el) => el.getAttribute("data-testid"))`)
    .catch(() => []);
  const states = endingNotice === undefined ? [] : await page
    .evaluate<string[]>(
      `Array.from(document.querySelectorAll(${JSON.stringify(endingNotice)})).map((el) => el.getAttribute("data-testid") + ": " + (el.textContent ?? "").trim().slice(0, 200))`
    )
    .catch(() => []);
  const stateText = states.length === 0 ? "" : ` The page states: ${states.join(" | ")}.`;
  return (named === undefined ? "" : shown.length === 0 ? ` The page shows no control whose test id begins ${named}.` : ` The page shows: ${shown.join(", ")}.`) + stateText;
}

/** The element a command points at, as a script that evaluates to the element or null. */
/** How long a page that has shown its list is given to draw a control before the control counts as not offered. */
const OFFERED_MS = 2_000;

/** A page task the page does not offer for this case: the owner acts some other way. */
export class PageTaskNotOffered extends SuiteStepError {}

function finder(by: string, selector: string): string {
  if (by === "id") return `document.getElementById(${JSON.stringify(selector)})`;
  if (by === "xpath") {
    return `document.evaluate(${JSON.stringify(selector)}, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue`;
  }
  return `document.querySelector(${JSON.stringify(selector)})`;
}

const literal = (value: string) => JSON.stringify(value);

/**
 * `text` is the region as a person sees it; `content` is its text in the markup, including a part the page keeps closed
 * (a collapsed explanation), each text node of the markup set apart by a space; `render` also says what the region is made of.
 * A closed disclosure (`<details>`) gives its content no `innerText`, so in `text` mode its words come from the element's
 * text content: a page that keeps a detail one click away still has it read.
 */
export const REGION_READER = (selector: string, mode: string) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (el === null) return { found: false };
  const owner = typeof el.closest === "function" ? el.closest("[lang]") : null;
  const ownLang = owner !== null && owner !== document.documentElement ? owner.getAttribute("lang") : null;
  const pageLang = document.documentElement.getAttribute("lang");
  const visible = typeof el.checkVisibility === "function" && typeof el.getClientRects === "function"
    ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true }) &&
      el.getClientRects().length > 0
    : undefined;
  const mark = { ...(visible !== undefined && { visible }), ...(ownLang && { lang: ownLang }), ...(pageLang && { pageLang }) };
  if (${JSON.stringify(mode)} === "lines") {
    const text = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).map((match) => (match.innerText || match.textContent || "").replace(/\\s+/g, " ").trim()).filter(Boolean).join("\\n");
    // The element can appear before its text; keep polling rather than sealing an empty observation.
    if (text === "") return { found: false };
    return { found: true, text, ...(document.documentElement.getAttribute("lang") && { pageLang: document.documentElement.getAttribute("lang") }) };
  }
  const parts = [];
  if (${JSON.stringify(mode)} === "content") {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node !== null; node = walk.nextNode()) parts.push(node.textContent ?? "");
  }
  const inner = el.innerText ?? el.textContent ?? "";
  const closed = inner === "" && typeof el.closest === "function" && el.closest("details:not([open])") !== null;
  const text = (${JSON.stringify(mode)} === "content" ? parts.join(" ") : closed ? el.textContent ?? "" : inner).replace(/\\s+/g, " ").trim();
  if (${JSON.stringify(mode)} !== "render") return { found: true, text, ...mark };
  const data = {};
  for (const attribute of Array.from(el.attributes)) if (attribute.name.startsWith("data-") && attribute.name !== "data-testid") data[attribute.name.slice(5)] = attribute.value;
  const shape = (node) => node.tagName.toLowerCase() + "[" + Array.from(node.attributes).map((a) => a.name).sort().join(" ") + "](" + Array.from(node.children).map(shape).join("") + ")";
  const region = { found: true, tag: el.tagName.toLowerCase(), text, childElements: el.querySelectorAll("*").length, elements: Array.from(el.querySelectorAll("*")).map((child) => child.tagName.toLowerCase()), structure: shape(el), ...(Object.keys(data).length > 0 && { data }), ...mark };
  const category = el.closest("[data-category]");
  if (category !== null) region.category = category.getAttribute("data-category");
  const items = Array.from(el.querySelectorAll("li")).map((item) => (item.innerText || item.textContent || "").replace(/\\s+/g, " ").trim());
  if (items.length > 0) region.items = items;
  if (el instanceof HTMLAnchorElement) region.href = el.getAttribute("href") ?? "";
  if (el instanceof HTMLImageElement) {
    return { ...region, src: el.currentSrc || el.src, loaded: el.complete && el.naturalWidth > 0, naturalWidth: el.naturalWidth, naturalHeight: el.naturalHeight };
  }
  return region;
})()`;

/** Read one named region, waiting for it only as long as the page needs to show it. A region that never appears is `found: false`. */
export async function captureRegion(page: BrowserPage, selector: string, mode: string, waitMs = WAIT_MS): Promise<CapturedRegion> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const region = await page.evaluate<CapturedRegion>(REGION_READER(selector, mode));
    if (region.found || Date.now() >= deadline) return region;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** What a page that offers one choice of several says to an owner who wants two. The product's own limit, not a failed step. */
export const PAGE_TAKES_ONE_CHOICE = "The page lets the owner choose only one of the controls the case chose.";

/** When the page last changed as far as a task's commands can tell: the task began, a control appeared or one was pressed. */
interface PageChange { at: number; /** A control was typed into or clicked, so a page load may follow. */ acted?: true; /** The radio buttons this task chose. A page keeps one of a group. */ readonly chosen?: string[] }

type DecisionWitness = string | { readonly url: string; readonly documentEpoch: number };

async function runCommand(
  page: BrowserPage,
  command: PageCommand,
  secrets: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>,
  captured: Record<string, CapturedRegion>,
  settled = false,
  beforeClick?: () => Promise<DecisionWitness>,
  refusalNotice?: string,
  change: PageChange = { at: Date.now() },
  endingNotice?: string
): Promise<void> {
  if (command[0] === "capture-render") {
    captured[command[1]] = { found: true, pageRender: await page.evaluate<PageRender>(renderReaderScript(command[2])) };
    return;
  }
  if (command[0] === "final-review") throw new SuiteStepError("An unsplit final-review marker cannot run as a page command.");
  if (command[0] === "capture") {
    const selector = fillSelector(command[2], values);
    // A region of one stream's row is read once the review names its streams, not on the task's first pass.
    // Once a region of this task has been read the page has been waited for: the next ones are looked for briefly, so a
    // review with many optional regions does not cost the full wait for each one it does not draw.
    if (!isStreamRegion(selector)) captured[command[1]] = await captureRegion(page, selector, command[3], settled || Object.keys(captured).length > 0 ? SETTLED_WAIT_MS : WAIT_MS);
    return;
  }
  if (command[0] === "each") {
    throw new SuiteStepError("A repeat was not written out before the task ran.");
  }
  if (command[0] === "offered") {
    const [, by, control] = command;
    const found = finder(by, fillSelector(control, values));
    const deadline = Date.now() + OFFERED_MS;
    while (!(await page.evaluate<boolean>(`${found} !== null`))) {
      if (Date.now() > deadline) throw new PageTaskNotOffered("The page does not offer the declared control.", ` Selector: ${control}`);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return;
  }
  if (command[0] === "open") {
    if (endingNotice === undefined) throw new SuiteStepError("Missing kit input: endingNotice is required for an open page command.");
    const [, by, control, target] = command;
    const targetFound = finder(by, fillSelector(target, values));
    const controlFound = finder(by, fillSelector(control, values));
    const deadline = Date.now() + OPEN_MS;
    const failedFound = finder("css", endingNotice);
    let retries = 0;
    let lastPress = 0;
    while (!(await page.evaluate<boolean>(`${targetFound} !== null`))) {
      if (Date.now() > deadline) throw new SuiteStepError("The page did not show the declared target after the owner pressed the declared control.", ` Selectors: ${target}; ${control}.${await nearbyControls(page, target, endingNotice)}`);
      const failed = await page.evaluate<boolean>(`${failedFound} !== null`);
      if (failed) {
        // The page's own failed state: wait, then press the "Try again" button inside it, at most three times.
        if (retries >= OPEN_RETRIES) throw new SuiteStepError(`The page stayed in its failed state after ${OPEN_RETRIES} tries.`, await nearbyControls(page, target, endingNotice));
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        retries += 1;
        await page.evaluate(`(() => { const box = ${failedFound}; const button = box?.querySelector("button") ?? box?.closest("[role=alert], div")?.querySelector("button"); button?.click(); })()`);
        lastPress = Date.now();
      } else if (Date.now() - lastPress > OPEN_QUIET_MS && (await page.evaluate<boolean>(`${controlFound} !== null`))) {
        // Pressed before the page took over, nothing happens: press once more only after a quiet spell with no failed state.
        page.pressing();
        await page.evaluate(`${controlFound}.click()`);
        change.at = Date.now();
        lastPress = Date.now();
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return;
  }
  const [action, by, selector] = command;
  const find = finder(by, fillSelector(selector, values));
  const optional = (action === "check" || action === "uncheck" || action === "click") && command[3] === "if-offered";
  const limit = action === "wait" && typeof command[3] === "number" ? command[3] * 1000 : optional ? change.at + OPTIONAL_MS - Date.now() : CONTROL_WAIT_MS;
  const deadline = Date.now() + limit;
  const exists = () => page.evaluate<boolean>(`${find} !== null`);
  let refusedAt: number | undefined;
  let waited = false;
  while (!(await exists())) {
    const refused = refusalNotice !== undefined && (await page.evaluate<boolean>(`${finder("css", refusalNotice)} !== null`));
    refusedAt = refused ? (refusedAt ?? Date.now()) : undefined;
    if (refusedAt !== undefined && !optional && Date.now() - refusedAt > REFUSED_MS) {
      throw new SuiteStepError("The page shows a refusal in place of the declared control.", ` Selector: ${selector}.`);
    }
    if (Date.now() >= deadline) {
      if (optional) return;
      throw new SuiteStepError("The page offers nothing matching the declared control.", ` Selector: ${selector}.${await nearbyControls(page, selector, endingNotice)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    waited = true;
  }
  // The control was not there at first, so the page has only just drawn it: what it draws next gets the time again.
  if (waited) change.at = Date.now();
  if (action === "text") {
    const control = await page.evaluate<{ type: string; min: string; max: string }>(
      `(() => { const el = ${find}; return { type: el instanceof HTMLInputElement ? el.type : "", min: el.min ?? "", max: el.max ?? "" }; })()`
    );
    const typed = fill(command[3] as string, secrets, values);
    // The public result describes the attempted input; it never renders a typed value or DOM attribute.
    const value = controlValue(typed, control.type);
    if (value === null) {
      throw new SuiteStepError("The page control cannot hold the requested value as it is, so the owner's choice would change.");
    }
    if (control.type === "date" || control.type === "datetime-local") {
      const at = boundAt(value);
      if ((control.min && at < boundAt(control.min)) || (control.max && at > boundAt(control.max))) {
        throw new SuiteStepError(
          "The page's control bounds do not take the requested date or time.",
          ` Control bounds: ${control.min || "any"} to ${control.max || "any"}; requested: ${value}.`
        );
      }
    }
    // The element's own setter, so a control the page keeps in its own state (a React input) sees the owner's value.
    await page.evaluate(
      `(() => { const el = ${find}; el.focus();
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
        if (setter) setter.call(el, ${JSON.stringify(value)}); else el.value = ${JSON.stringify(value)};
        el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); })()`
    );
    change.at = Date.now();
    change.acted = true;
  } else if (action === "check" || action === "uncheck") {
    const wanted = action === "check";
    const state = await page.evaluate<{ checked: boolean; disabled: boolean }>(`(() => { const el = ${find}; return { checked: el.checked === true, disabled: el.disabled === true }; })()`);
    if (state.checked !== wanted) {
      // A control the page does not let the owner change is not one it offers to change: an optional command leaves it, and the
      // approval then carries what the page keeps (a required field stays ticked).
      if (state.disabled && optional) return;
      if (state.disabled) {
        throw new SuiteStepError(`The page keeps the declared control ${state.checked ? "ticked" : "unticked"} and does not let the owner change it.`, ` Selector: ${selector}.`);
      }
      await page.evaluate(`${find}.click()`);
      change.at = Date.now();
      const after = await page.evaluate<boolean>(`${find}.checked === true`);
      if (after && (await page.evaluate<boolean>(`${find}.type === "radio"`))) change.chosen?.push(find);
      if (after !== wanted) throw new SuiteStepError(`The page did not keep the declared control ${wanted ? "ticked" : "unticked"} after the owner pressed it.`, ` Selector: ${selector}.`);
    }
  } else if (action === "click") {
    // Radio buttons of one group: choosing the second lets go of the first, so going on would submit another choice than the owner's.
    for (const earlier of change.chosen ?? []) {
      // biome-ignore lint/performance/noAwaitInLoops: one page, read in order.
      if (await page.evaluate<boolean>(`${earlier} !== null && ${earlier}.checked === false`)) throw new SuiteStepError(PAGE_TAKES_ONE_CHOICE);
    }
    change.acted = true;
    if (!beforeClick) {
      page.pressing();
      await page.evaluate(`${find}.click()`);
      change.at = Date.now();
      return;
    }
    const witnessed = await beforeClick();
    const witnessedUrl = typeof witnessed === "string" ? witnessed : witnessed.url;
    const sameDocument = typeof witnessed === "string" ? "true" : `performance.timeOrigin === ${JSON.stringify(witnessed.documentEpoch)}`;
    page.pressing();
    const clicked = await page.evaluate<boolean>(`(() => {
      if (window.location.href !== ${JSON.stringify(witnessedUrl)} || !(${sameDocument}) || !(${find})) return false;
      ${find}.click();
      return true;
    })()`);
    if (!clicked) throw new SuiteStepError("The decision page changed before the final approval control.");
  }
}

/**
 * True for a page command after which no page load is waited for: it waits for, reads or ticks a control, or (`open`)
 * has already waited for what its press shows.
 */
export const startsNoNavigation = (command: PageCommand): boolean => ["wait", "capture", "capture-render", "offered", "check", "uncheck", "open"].includes(command[0]);

/**
 * Run a task's commands in order, checking before each one that the browser is still on an origin the product
 * declared. A click may take the owner to another origin; the next command, a typed secret above all, is not run there.
 * The answer says whether any command typed or clicked: when none did, no page load is on its way.
 */
export async function runCommands(
  page: BrowserPage,
  commands: readonly PageCommand[],
  origins: ReadonlySet<string>,
  secrets: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>,
  captured: Record<string, CapturedRegion> = {},
  beforeFinalClick?: () => Promise<DecisionWitness>,
  decisionReturned?: () => boolean,
  refusalNotice?: string,
  endingNotice?: string,
): Promise<boolean> {
  // An unsplit script must never play any part of a choice marked for a separate final review.
  if (containsFinalReviewMarker(commands)) {
    throw new SuiteStepError("A final-review marker requires a separate final review before running this task.");
  }
  let settled = false;
  // A task whose commands press nothing the page notes (`open`) is measured from its own start.
  page.pressing();
  const change: PageChange = { at: Date.now(), chosen: [] };
  const final = beforeFinalClick ? commands.findLastIndex(([action]) => action === "click") : -1;
  if (beforeFinalClick && (final < 0 || commands[final]?.[3] === "if-offered")) {
    throw new SuiteStepError("No required final approval click is declared for this decision task.");
  }
  const assertPending = () => {
    if (decisionReturned?.()) throw new SuiteStepError("The product returned before the final approval control was observed.");
  };
  for (const [index, command] of commands.entries()) {
    if (decisionReturned && (final < 0 || index <= final)) assertPending();
    const url = await page.url().catch(() => "");
    if (!onDeclared(url, origins)) {
      const origin = originOf(url);
      throw new SuiteStepError(
        `The browser is not on an origin the product declared. The ${command[0]} command did not run and no secret was typed there.`,
        origin === "null" ? " No usable origin was observed." : " A different origin was observed."
      );
    }
    const startedAt = Date.now();
    await runCommand(page, command, secrets, values, captured, settled, index === final ? beforeFinalClick : undefined, refusalNotice, change, endingNotice);
    if (final >= 0 && index < final) assertPending();
    // A page command that held the owner a second or more: what a grant with a short lifetime is lost to.
    const took = Date.now() - startedAt;
    if (took >= 1000) console.error(`[owner-pages] ${command[0]} took ${took} ms`);
    if (command[0] === "wait") settled = true;
  }
  return change.acted === true;
}

/** Only the count of cookies is public, never their names or values. */
async function heldCookies(page: BrowserPage, url: string): Promise<string> {
  const header = await page.cookieHeader(url).catch(() => "");
  const names = header
    .split(";")
    .map((pair) => pair.split("=")[0]?.trim() ?? "")
    .filter((name) => name !== "");
  return names.length === 0 ? " The browser sends no cookie to that address." : ` The browser sends ${names.length} cookie(s) to that address.`;
}

/** The presence of page text is public; only private evidence retains the page. */
async function said(page: BrowserPage): Promise<string> {
  const text = await page.evaluate<string>("document.body ? document.body.innerText : ''").catch(() => "");
  return text.trim() ? ` The page showed ${textClass("page text", text)}.` : "";
}

/**
 * Take the owner through the product's pages, starting at `startUrl`, until the product sends the owner to the
 * client's address (`returned()` becomes true) or the pages stop making progress. The suite runs a task only on a page
 * of a declared origin, and records which tasks ran, with which commands, and where the browser ended.
 */
export async function playOwner(options: Parameters<typeof playOwnerInner>[0]): Promise<OwnerOutcome> {
  // Loaded here, not at the top: that module imports this one. The watch keeps every write the page sends to a
  // declared origin whole, settled before returning so the answer that sent the browser on is recorded first.
  const { watchWrites } = await import("./flip-pages-owner-browser.ts");
  const watch = watchWrites(options.page, options.origins);
  try {
    return await playOwnerInner(options);
  } finally {
    await watch.settle().catch(() => undefined);
    watch.stop();
  }
}

async function playOwnerInner(options: {
  /** `none`: sign in and open the review, then stop before the decision. */
  readonly decision: PageDecision | "none";
  readonly decisionEvidence?: { readonly streams: readonly string[]; readonly check: (page: FinalDecisionPage) => void };
  /** The origins the product declared. A page on any other origin gets no command and no secret. */
  readonly origins: ReadonlySet<string>;
  readonly page: BrowserPage;
  /** Where the product's pages state a refusal, when the kit says: a control the page then lacks is not waited for. */
  readonly refusalNotice?: string;
  /** Declared failed or declined ending region for an open command. */
  readonly endingNotice?: string;
  /** Only the independent owner-entry observation opts into terminal document status. */
  readonly documentRefusalOrigin?: string;
  readonly returned: () => boolean;
  readonly script: BrowserScript;
  readonly secrets: Readonly<Record<string, string>>;
  /** Where the owner starts; absent: carry on from the page the browser is on. */
  readonly startUrl?: string;
  /** The lists a task's repeats run over, for a decision that names several controls (the fields to clear, the streams to drop). */
  readonly lists?: PageLists;
  /** Case values a task may name: `actor.login`, `actor.secret`, and the addresses the task `match` patterns use. */
  readonly values: Readonly<Record<string, string>>;
}): Promise<OwnerOutcome> {
  const { decision, decisionEvidence, origins, page, returned, script, secrets, startUrl, values } = options;
  const lists = ownerLists(options.lists);
  const captures: PageCapture[] = [];
  const ran = new Map<string, number>();
  const tasksRun: RanTask[] = [];
  const pathOf = (url: string) => {
    try {
      return new URL(url).pathname;
    } catch {
      return undefined;
    }
  };
  const record = async (): Promise<OwnerRecord> => {
    const url = await page.url().catch(() => "");
    const finalPath = pathOf(url);
    return { captures, finalOrigin: originOf(url), ...(finalPath !== undefined && { finalPath }), ran: tasksRun };
  };
  const stuck = async (url: string, reason: string): Promise<OwnerOutcome> => ({ kind: "stuck", url, reason, ...(await record()) });
  if (startUrl !== undefined) {
    await page.navigate(startUrl);
    // The first load event can be the blank page's own, so navigate may return before the declared address
    // commits and the origin check below would read "null". Wait once and navigate again from a blank page;
    // the declared-origin check itself is unchanged.
    const landed = await page.url().catch(() => "");
    if (landed === "about:blank" || originOf(landed) === "null") {
      await page.waitForLoad();
      if ((await page.url().catch(() => "")) === "about:blank") await page.navigate(startUrl);
    }
  }
  for (let step = 0; step < MAX_TASKS; step++) {
    if (returned()) {
      return { kind: "returned", ...(await record()) };
    }
    const url = await page.url();
    if (!onDeclared(url, origins)) {
      // The app's own callback is never a declared product origin, so a correct return passes through here. The browser can
      // name the callback before the suite's listener has noted the arrival: wait briefly for it before calling the page stuck.
      const deadline = Date.now() + RETURN_WAIT_MS;
      while (originOf(url) !== "null" && !returned() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (returned()) return { kind: "returned", ...(await record()) };
      return stuck(
        addressOf(url),
        `The browser is not on an origin the product declared. No command ran and no secret was typed there. It was on ${placeOf(url)}.`
      );
    }
    const here = script.filter(({ match }) => addressMatches(fill(match, undefined, values), url));
    if (options.documentRefusalOrigin === originOf(url) &&
        !here.some(({ task }) => task === "sign-in")) {
      const origin = JSON.stringify(options.documentRefusalOrigin);
      const status = await page.evaluate<number | undefined>(`(() => {
        const entry = performance.getEntriesByType("navigation")[0];
        const href = value => new URL(value).href.split("#")[0];
        if (location.origin !== ${origin} || document.readyState === "loading" ||
            !entry || href(entry.name) !== href(location.href)) return undefined;
        return entry.responseStatus;
      })()`).catch(() => undefined);
      if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 600 &&
          !returned() && await page.url().catch(() => "") === url) {
        return { kind: "stuck", url, reason: "The owner was shown an error document.", documentStatus: status, ...(await record()) };
      }
    }
    if (here.length === 0) {
      return stuck(url, `No page of the browser script matches the page the owner is on.${await said(page)}${await heldCookies(page, url)}`);
    }
    const task = (decision === "none" ? ["sign-in", "choose-accounts", "show"] : ["sign-in", "choose-accounts", "show", decision])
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
    if (task.task !== "sign-in" && task.commands.some(typesMore)) {
      return stuck(url, `The "${task.task}" task types into a page. Only the sign-in task may; a page the owner decides on is clicked, or given the owner's own choice, never edited.`);
    }
    if (!DISPLAY_TASKS.has(task.task) && task.commands.some((command) => (command[0] === "capture" || command[0] === "capture-render") || (command[0] === "each" && command[3].some((inner) => inner[0] === "capture" || inner[0] === "capture-render")))) {
      return stuck(url, `The "${task.task}" task carries a capture. Only a display task (${[...DISPLAY_TASKS].join(", ")}) may read a region; a task that decides or signs in does not.`);
    }
    let commands: PageCommand[];
    try {
      commands = expandCommands(task.task === "approve" ? withoutFinalReviewMarker(task.commands) : task.commands, lists);
    } catch (error) {
      return stuck(url, publishedFailure(error));
    }
    ran.set(`${url}\n${task.task}`, 1);
    // A request that picks no account needs no choice: the task has nothing to do and the owner stays where they are.
    if (task.task === "choose-accounts" && commands.length === 0) continue;
    const captured: Record<string, CapturedRegion> = {};
    const ranTask: RanTask = { address: addressOf(url), task: task.task, commands };
    tasksRun.push(ranTask);
    const html = await page.html().catch(() => "");
    if (task.task !== "sign-in") {
      captures.push({ url, task: task.task, phase: "before", html });
    }
    let acted: boolean;
    try {
      acted = await runCommands(page, commands, origins, secrets, values, captured,
        task.task === decision && decisionEvidence
          ? async () => {
              const requirePending = () => {
                if (returned()) throw new SuiteStepError("The product returned before the final approval control was observed.");
              };
              requirePending();
              const finalUrl = await page.url().catch(() => "");
              if (!onDeclared(finalUrl, origins)) {
                throw new SuiteStepError("The browser left a declared origin before the final approval control.");
              }
              requirePending();
              const displayed = await readFinalDecisionPage(page, script, finalUrl, decisionEvidence.streams, values);
              const stillAt = await page.url().catch(() => "");
              requirePending();
              if (stillAt !== finalUrl) throw new SuiteStepError("The browser moved before the final approval control.");
              decisionEvidence.check(displayed);
              requirePending();
              return finalUrl;
            }
          : undefined,
        task.task === decision && decisionEvidence ? returned : undefined,
        options.refusalNotice,
        options.endingNotice,
      );
    } catch (error) {
      return stuck(url, `${publishedFailure(error)}${await said(page)}`);
    }
    if (Object.keys(captured).length > 0) tasksRun[tasksRun.length - 1] = { ...ranTask, captured };
    // A task that only waits for, reads, opens or ticks controls starts no navigation, nor does one whose optional controls
    // were all absent, so there is no load to wait for.
    if (acted && !commands.every(startsNoNavigation)) {
      await page.waitForLoadAfterPress();
      const deadline = Date.now() + (task.task === decision ? DECISION_WAIT_MS : 2000);
      // A form can answer at its own address: once that answer has loaded, the page has moved although its address has not.
      const moved = async () => (task.task !== decision && page.loadedSincePress()) || (await page.url().catch(() => url)) !== url;
      while (!returned() && !(await moved()) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    if (DISPLAY_TASKS.has(task.task)) {
      // A display task waits for the page to show what it shows; the page as shown then is what the owner reviews.
      const address = await page.url().catch(() => url);
      const snapshot = task.task === "show" ? await page.evaluate<{ readonly html: string; readonly visible: string }>(
        "({ html: document.documentElement.outerHTML, visible: document.body?.innerText ?? '' })"
      ).catch(() => undefined) : undefined;
      const complete = snapshot && typeof snapshot.html === "string" && typeof snapshot.visible === "string" &&
        await page.url().catch(() => "") === address;
      captures.push({ url: address, task: task.task, phase: "after", ...(complete
        ? { html: snapshot.html, visible: snapshot.visible }
        : { html: await page.html().catch(() => "") }) });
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

/** Stage a declared choice without approving it, keeping a one-use continuation on the page that was shown. */
export async function stageOwnerFinalReview(
  options: Omit<Parameters<typeof playOwnerInner>[0], "decision" | "startUrl" | "decisionEvidence">,
  choiceTask: PageDecision,
  /** The cookie the kit names as the owner's signed-in session. Without a name, any changed cookie counts. */
  sessionCookie?: string,
): Promise<{ readonly outcome: OwnerOutcome; readonly assertCurrent?: () => Promise<void>; readonly resume?: () => Promise<OwnerOutcome> } | undefined> {
  const { page, origins, returned, script, secrets, values } = options;
  const url = await page.url();
  const task = script.find(({ task, commands }) => task === choiceTask && containsFinalReviewMarker(commands));
  if (!task) return undefined;
  const mark = task.commands.findIndex(([action]) => action === "final-review");
  const message = (why: string) => `The "${choiceTask}" task did not complete its final-review command: ${why}`;
  const record = async () => {
    const here = await page.url().catch(() => "");
    return { captures: [], finalOrigin: originOf(here), ran: [] };
  };
  const stuck = async (why: string): Promise<OwnerOutcome> =>
    ({ kind: "stuck", url: await page.url().catch(() => url), reason: message(why), ...(await record()) });
  const returnedOutcome = async (): Promise<OwnerOutcome> => ({ kind: "returned", ...(await record()) });
  const problem = finalReviewMarkerError(task.task, task.commands);
  if (problem !== undefined) return { outcome: await stuck(problem) };
  if (!addressMatches(fill(task.match, undefined, values), url)) {
    return { outcome: await stuck("its marked task did not match the current owner page") };
  }
  if (!onDeclared(url, origins)) return { outcome: await stuck("the review was not on a declared origin") };
  if (returned()) return { outcome: await returnedOutcome() };

  const watched = async (commands: readonly PageCommand[], beforeLastClick?: () => Promise<DecisionWitness>) => {
    const { watchWrites } = await import("./flip-pages-owner-browser.ts");
    const watch = watchWrites(page, origins);
    try {
      await runCommands(page, commands, origins, secrets, values, {}, beforeLastClick, returned, options.refusalNotice, options.endingNotice);
    } finally {
      await watch.settle().catch(() => undefined);
      watch.stop();
    }
  };

  try {
    const lists = ownerLists(options.lists);
    const beforePart = task.commands.slice(0, mark);
    const before = expandCommands(beforePart, lists);
    const after = expandCommands(task.commands.slice(mark + 1), lists);
    const allow = after.at(-1);
    if (allow?.[0] !== "click" || allow[3] === "if-offered" ||
        after.slice(0, -1).some(([action]) => action !== "wait" && action !== "offered")) {
      return { outcome: await stuck("a final required approval click, with no further edits, must follow the marker") };
    }
    if (beforePart.some((command) => typesMore(command) || command[0] === "capture" || command[0] === "capture-render" ||
        (command[0] === "each" && command[3].some(([action]) => action === "capture" || action === "capture-render")))) {
      return { outcome: await stuck("the choice prefix may carry only the owner's declared choice, not display captures") };
    }
    await watched(before);
    if (!before.every(startsNoNavigation) && !returned()) await page.waitForLoadAfterPress();
    if (returned()) return { outcome: await returnedOutcome() };
    const displayEpoch = await page.evaluate<number>("performance.timeOrigin");
    const shown = await playOwner({ ...options, decision: "none", script: script.filter(({ task }) => task === "show") });
    if (shown.kind === "returned") return { outcome: shown };
    if (shown.kind !== "awaiting-decision" || shown.ran.at(-1)?.task !== "show") {
      return { outcome: await stuck(shown.kind === "stuck" ? shown.reason : "the final page did not run the show task") };
    }
    const showCaptures = shown.captures.slice(-2);
    if (showCaptures.length !== 2 || showCaptures.some((capture) => capture.task !== "show" || capture.url !== shown.url)) {
      return { outcome: await stuck("the final page moved while its terms were shown") };
    }
    const finalUrl = shown.url;
    // A product may replace another cookie of its own (a form's anti-forgery value) while the same person stays signed in.
    const ownerSession = async (): Promise<string> => {
      const cookies = (await page.cookieHeader(finalUrl)).split("; ");
      const named = sessionCookie === undefined ? [] : cookies.filter((cookie) => cookie.startsWith(`${sessionCookie}=`));
      return (named.length > 0 ? named : cookies).sort().join("; ");
    };
    const session = await ownerSession();
    const documentEpoch = await page.evaluate<number>("performance.timeOrigin");
    if (!Number.isFinite(documentEpoch) || documentEpoch !== displayEpoch) return { outcome: await stuck("the final document changed or its identity was unavailable") };
    let used = false;
    const assertCurrent = async (): Promise<void> => {
      const changed = used ? "its approval was already used"
        : returned() ? "the product already answered the client"
        : await page.url() !== finalUrl ? "the browser is at another address"
        : await ownerSession() !== session ? "the owner's session cookie changed"
        : await page.evaluate<number>("performance.timeOrigin") !== documentEpoch ? "the page was loaded again"
        : await page.url() !== finalUrl || returned() ? "the browser moved while it was checked"
        : undefined;
      if (changed !== undefined) {
        throw new SuiteStepError(`The final review is no longer open on the owner's original page and session: ${changed}.`);
      }
    };
    return {
      outcome: {
        ...shown,
        ran: [{ address: addressOf(url), task: choiceTask, commands: before }, ...shown.ran],
      },
      assertCurrent,
      resume: async () => {
        try {
          await assertCurrent();
          await watched(after, async () => {
            await assertCurrent();
            used = true;
            return { url: finalUrl, documentEpoch };
          });
          const deadline = Date.now() + DECISION_WAIT_MS;
          while (!returned() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
          return returned() ? returnedOutcome() : stuck(FINAL_APPROVAL_KEPT);
        } catch (error) {
          return stuck(publishedFailure(error));
        } finally {
          used = true;
        }
      },
    };
  } catch (error) {
    return { outcome: returned() ? await returnedOutcome() : await stuck(publishedFailure(error)) };
  }
}

/**
 * Sign the owner in on the product's own sign-in page and stop there. A product whose owner routes need the owner's
 * signed-in session as well as a bearer is then reached with that session (see `AuthorizationJourney.ownerSession`).
 * The owner is signed in only when the product put a new session on the browser; a page that merely lost its sign-in
 * control (an error page, a redirect to somewhere else) is not a sign-in.
 */
export async function signInOwner(options: {
  readonly origins: ReadonlySet<string>;
  readonly endingNotice?: string;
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
    return result(false, "The browser is not on an origin the product declared. No command ran and no secret was typed there.");
  }
  const task = script.find(({ task: name, match }) => name === "sign-in" && addressMatches(fill(match, undefined, values), url));
  if (!task) {
    return result(false, "No sign-in page task matches the page the owner is on.");
  }
  const before = await page.cookieHeader(url).catch(() => "");
  ran.push({ address: addressOf(url), task: task.task, commands: task.commands });
  try {
    await runCommands(page, task.commands, origins, secrets, values, {}, undefined, undefined, undefined, options.endingNotice);
  } catch (error) {
    return result(false, publishedFailure(error));
  }
  await page.waitForLoadAfterPress();
  // A session cookie is not enough: a tracking cookie and an error page would pass. The owner must also be left on a
  // page of a declared origin. The address is not compared with the sign-in page's: a product returns an owner who
  // signed in at its sign-in address to that same address, so the field the first command typed into is the proof.
  const ended = await page.url().catch(() => "");
  if (!onDeclared(ended, origins)) {
    return result(false, "The sign-in ended outside the origins the product declared.");
  }
  const first = task.commands[0];
  if (first === undefined || first[1] === undefined || typeof first[2] !== "string") {
    return result(false, "The sign-in task does not name a usable sign-in field.");
  }
  const stillAsking = await page.evaluate<boolean>(`${finder(first[1], first[2])} !== null`).catch(() => false);
  if (stillAsking) {
    return result(false, "The sign-in page still asks for the owner's sign-in.");
  }
  const after = await page.cookieHeader(url).catch(() => "");
  return after !== "" && after !== before
    ? result(true)
    : result(false, "The page moved on, but the product set no session on the browser, so nothing shows the owner signed in.");
}
