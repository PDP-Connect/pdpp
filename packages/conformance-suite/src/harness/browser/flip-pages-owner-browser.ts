// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's own pages outside a consent: the pages where the owner reads the history of their grants and ends, erases
// or narrows one. The kit names them as page tasks of the contract's `pages` (`history`, `show-ending`, `pending-actions`,
// `end`, `erase`, `recover`, `app-show`, `app-disconnect`): where each applies and the commands that act there. The suite
// drives its own browser, starts each task at the address its `match` names, fills only the case's `{decision.*}` values,
// captures what a display task names, and keeps every write the page itself sent to the product, with the product's answer.
//
// How the owner is signed in on these pages (M2), from the run alone:
//   - `identities.owner.pageSession` { name, credential: ${NAME}, at? }: a session cookie the product's own bring-up
//     issued, set host-only on the origin of `at` (default {app}) and accepted only if the product then shows the owner a
//     page that is not its sign-in page (owner-sign-in.ts);
//   - `identities.owner.signerKey` ${NAME}: a wallet key; the page is shown a wallet through the suite's signing policy
//     (owner-signer.ts) while each task runs, for a page that asks the owner's wallet to sign (flip-pages-key-signer.ts).
// The two can be given together: a product may keep the owner's session in a cookie and still ask the wallet to sign for
// the owner's own server. The suite reads the outcome of every action from the product's answers, never from the kit.

import type { KitIdentity, KitRun } from "../kit/kit-config.ts";
import { declaredOrigins, secretOf } from "../kit/kit-config.ts";
import { kitFault } from "../kit/route-template.ts";
import { bindExchangeRecorder } from "../case-exchanges.ts";
import { publishedFailure, textClass } from "../published-failure.ts";
import { type BrowserPage, HeadlessBrowser } from "./cdp-browser.ts";
import { addressMatches, type CapturedRegion, DISPLAY_TASKS, fillSelector, PageTaskNotOffered, type PageCommand, type PageTask, type RanTask, runCommands } from "./owner-pages.ts";
import { signOwnerIn } from "./owner-sign-in.ts";
import { keySigner } from "./flip-pages-key-signer.ts";
import { installOwnerSigner, type OwnerSigner, type SignerRecord } from "./owner-signer.ts";

/** The owner's page tasks that act on a grant; each may run only with the case's own decision values. */
export const OWNER_ACTION_TASKS: ReadonlySet<string> = new Set(["end", "erase", "recover", "app-disconnect"]);

/** The owner's page inputs (pages package): read from `identities.owner`, beside the contract's own identity members. */
export interface OwnerPageIdentity extends KitIdentity {
  readonly pageSession?: { readonly name: string; readonly credential: string; readonly at?: string };
  readonly signerKey?: string;
}

/** What the page sent the product while a task ran, and what the product answered. Writes only: a page's own reads are not kept. */
export interface PageWrite {
  readonly body: unknown;
  readonly method: string;
  readonly status: number;
  /** The address without its query. */
  readonly url: string;
}

/** One task the suite ran on the owner's page. */
export interface OwnerTaskResult {
  readonly finalUrl: string;
  readonly ran: RanTask;
  /** The page as shown when the task's commands ended; never sent anywhere, kept for the case that reads it. */
  readonly html: string;
  readonly signer?: SignerRecord;
  readonly writes: readonly PageWrite[];
}

export type OwnerTaskOutcome =
  | ({ readonly kind: "ran" } & OwnerTaskResult)
  /** The page did not let the task run to its end: the reason names what the page lacked. */
  | { readonly kind: "stuck"; readonly reason: string; readonly url: string; readonly writes: readonly PageWrite[] }
  /** The kit names no such task, or the case gave no value a task's command needs: the owner acts some other way. */
  | { readonly kind: "not-offered"; readonly reason: string };

const REFERENCE = /^\$\{([A-Z][A-Z0-9_]*)\}$/u;
const SETTLE_MS = 750;
const ANSWER_MS = 60_000;

const withoutQuery = (address: string) => {
  try {
    const { origin, pathname } = new URL(address);
    return `${origin}${pathname}`;
  } catch {
    return "(not an address)";
  }
};

/** Fill `{as}`, `{rs}`, `{app}` at the start of an address with the run's bases. */
function fillBase(run: KitRun, address: string): string {
  return address.replace(/^\{(as|rs|app)\}/u, (whole, base: string) => run.bases[base] ?? whole);
}

/**
 * Where a task starts: its `match` without a trailing star, on the run's bases. A `match` with a star inside it names no one
 * address, so the task can only continue on a page the browser is already on.
 */
export function startOf(run: KitRun, match: string): string | undefined {
  const filled = fillBase(run, match.replace(/\*$/u, ""));
  return filled.includes("*") || filled.startsWith("{") ? undefined : filled;
}

/** The owner identity's page inputs, checked. A wrong input is a stop that names the kit, never a verdict. */
export function ownerPageInputs(run: KitRun):
  | { readonly kind: "inputs"; readonly session?: { readonly name: string; readonly value: string; readonly address: string }; readonly signer?: OwnerSigner }
  | { readonly kind: "fault"; readonly reason: string } {
  const owner = run.parameters.identities?.owner as OwnerPageIdentity | undefined;
  const fault = (reason: string) => ({ kind: "fault" as const, reason });
  let session: { name: string; value: string; address: string } | undefined;
  if (owner?.pageSession !== undefined) {
    const { name, credential, at = "{app}" } = owner.pageSession;
    if (!/^[\w.-]+$/u.test(name)) return fault("identities.owner.pageSession names no plain cookie name.");
    if (!REFERENCE.test(credential)) return fault("identities.owner.pageSession's credential is not a NAME reference in braces after a dollar sign.");
    const value = secretOf(credential, run.secrets);
    if (value === undefined || value === "") return fault(`the run does not supply ${credential}, the owner's page session.`);
    const address = fillBase(run, at);
    let origin: string;
    try {
      origin = new URL(address).origin;
    } catch {
      return fault("identities.owner.pageSession's address is not an address on the run's bases.");
    }
    if (!declaredOrigins(run).has(origin)) return fault("identities.owner.pageSession's address is not on an origin the product declared.");
    session = { name, value, address };
  }
  const signer = signerFrom(owner, run.secrets, run.signer);
  if (typeof signer === "string") return fault(signer);
  return { kind: "inputs", ...(session && { session }), ...(signer && { signer }) };
}

/** The launcher's own signer, else one built from `signerKey`; a string is what is wrong with the key. */
function signerFrom(owner: OwnerPageIdentity | undefined, secrets: Readonly<Record<string, string>>, given: OwnerSigner | undefined): OwnerSigner | string | undefined {
  if (given !== undefined || owner?.signerKey === undefined) return given;
  if (!REFERENCE.test(owner.signerKey)) return "identities.owner.signerKey is not a NAME reference in braces after a dollar sign.";
  const key = secretOf(owner.signerKey, secrets);
  if (key === undefined || key === "") return `the run does not supply ${owner.signerKey}, the owner's signer key.`;
  try {
    return keySigner(key);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * The owner's signer for a run the suite builds itself (the generic target), from `identities.owner.signerKey` and the
 * run's private values: `{ signer }` to spread into the run, or nothing. A wrong key is a stop naming the kit.
 */
export function ownerSignerEntry(parameters: KitRun["parameters"], secrets: Readonly<Record<string, string>>): { readonly signer?: OwnerSigner } {
  const signer = signerFrom(parameters.identities?.owner as OwnerPageIdentity | undefined, secrets, undefined);
  if (typeof signer === "string") throw kitFault("identities", signer);
  return signer === undefined ? {} : { signer };
}

/**
 * Put the owner's page session on a browser (the consent flow's browser too, before the owner is taken to a request), and
 * check that the product took it: the owner is shown a page that is not the product's sign-in page. Undefined: the run
 * gives no page session.
 */
export async function presentOwnerSession(page: BrowserPage, run: KitRun): Promise<{ readonly signedIn: true } | { readonly signedIn: false; readonly reason: string } | undefined> {
  const inputs = ownerPageInputs(run);
  if (inputs.kind === "fault") return { signedIn: false, reason: `The kit's ${inputs.reason}` };
  if (inputs.session === undefined) return;
  const owner = run.parameters.identities?.owner as OwnerPageIdentity | undefined;
  const signIn = run.parameters.addresses?.signIn;
  const result = await signOwnerIn({
    address: inputs.session.address,
    identity: { credential: (owner?.pageSession as { credential: string }).credential, presentation: { kind: "cookie", name: inputs.session.name } },
    origins: declaredOrigins(run),
    page,
    script: run.parameters.pages ?? [],
    secrets: run.secrets,
    signInAddress: signIn === undefined ? undefined : fillBase(run, signIn),
    values: { ...run.bases },
  });
  return result.kind === "signed-in" ? { signedIn: true } : { signedIn: false, reason: result.reason };
}

/**
 * One page write as both shapes its readers need: the parsed answer for the task that ran, and the exchange kept
 * whole for the case record (raw answer text and response headers, so a redirect the page followed is named).
 */
export function pageWriteExchange(
  request: { readonly method: string; readonly url: string; readonly body?: string },
  status: number,
  headers: Readonly<Record<string, string>>,
  text: string
) {
  let body: unknown = text;
  try {
    body = text === "" ? undefined : JSON.parse(text);
  } catch {
    // Not JSON: kept as the text the product sent.
  }
  return {
    write: { method: request.method, url: withoutQuery(request.url), status, body } as PageWrite,
    exchange: { method: request.method, url: request.url, status, body: text, headers, ...(request.body !== undefined && { requestBody: request.body }) },
  };
}

/** A body as the browser's protocol hands it over. */
const protocolBody = (reply: unknown): string | undefined => {
  const { body, base64Encoded } = (reply ?? {}) as { body?: string; base64Encoded?: boolean };
  return body !== undefined && base64Encoded ? Buffer.from(body, "base64").toString("utf8") : body;
};

const isWrite = (method: string | undefined): method is string =>
  method !== undefined && method !== "GET" && method !== "HEAD" && method !== "OPTIONS";

/**
 * Every write a page sends to a declared origin while the watch is on, with the product's answer kept whole. The browser
 * holds each answer until its body is read: a page that leaves for the client as soon as it has the answer takes the body
 * with it, and the case would then have no recorded answer that sent the owner back.
 */
export function watchWrites(page: BrowserPage, origins: ReadonlySet<string>) {
  const record = bindExchangeRecorder();
  const sent = new Map<string, { method: string; url: string; body?: string }>();
  const answers = new Map<string, { status: number; headers: Record<string, string> }>();
  const pending = new Set<string>();
  const done: Promise<void>[] = [];
  const writes: PageWrite[] = [];
  /** The held answers' bodies, by network request id. */
  const held = new Map<string, Promise<string | undefined>>();
  let last = Date.now();
  const hold = async (params: Record<string, unknown>) => {
    const requestId = String(params.requestId ?? "");
    const { method } = (params.request ?? {}) as { method?: string };
    const status = Number(params.responseStatusCode ?? 0);
    // A redirect answer has no body to read; its Location is kept below.
    if (isWrite(method) && typeof params.networkId === "string" && status !== 0 && (status < 300 || status > 399)) {
      const body = page.send("Fetch.getResponseBody", { requestId }).then(protocolBody, () => undefined);
      held.set(params.networkId, body);
      await body;
    }
    await page.send("Fetch.continueRequest", { requestId }).catch(() => undefined);
  };
  if (origins.size > 0) {
    const patterns = [...origins].map((origin) => ({ urlPattern: `${origin}/*`, requestStage: "Response" }));
    page.send("Fetch.enable", { patterns }).catch(() => undefined);
  }
  const finish = async (id: string) => {
    const request = sent.get(id);
    const answer = answers.get(id);
    if (request === undefined || answer === undefined) return;
    sent.delete(id);
    answers.delete(id);
    const text = (await held.get(id)) ?? (await page.send("Network.getResponseBody", { requestId: id }).then(protocolBody, () => undefined)) ?? "";
    held.delete(id);
    const { write, exchange } = pageWriteExchange(request, answer.status, answer.headers, text);
    writes.push(write);
    record(exchange);
  };
  const stopListening = page.onEvent((method, params) => {
    if (method === "Fetch.requestPaused") {
      void hold(params);
      return;
    }
    const id = String(params.requestId ?? "");
    if (method === "Network.requestWillBeSent") {
      // A redirect answer arrives as the next request's redirectResponse: keep it (its Location sent the page on)
      // before the followed request replaces the entry.
      const redirect = params.redirectResponse as { status?: number; headers?: Record<string, string> } | undefined;
      const prior = sent.get(id);
      if (redirect !== undefined && prior !== undefined) {
        const { write, exchange } = pageWriteExchange(prior, Number(redirect.status ?? 0), redirect.headers ?? {}, "");
        writes.push(write);
        record(exchange);
        sent.delete(id);
        answers.delete(id);
        pending.delete(id);
        last = Date.now();
      }
      const request = (params.request ?? {}) as { method?: string; url?: string; postData?: string };
      let origin = "";
      try {
        origin = new URL(request.url ?? "").origin;
      } catch {
        return;
      }
      if (!(isWrite(request.method) && origins.has(origin))) return;
      sent.set(id, { method: request.method, url: request.url as string, ...(request.postData !== undefined && { body: request.postData }) });
      pending.add(id);
      last = Date.now();
    } else if (method === "Network.responseReceived" && sent.has(id)) {
      const response = params.response as { status?: number; headers?: Record<string, string> } | undefined;
      answers.set(id, { status: Number(response?.status ?? 0), headers: response?.headers ?? {} });
    } else if ((method === "Network.loadingFinished" || method === "Network.loadingFailed") && sent.has(id)) {
      pending.delete(id);
      last = Date.now();
      done.push(finish(id));
    }
  });
  return {
    writes,
    /** Wait until no write is open and none started for a moment, or the answer limit passes. */
    async settle(): Promise<void> {
      const deadline = Date.now() + ANSWER_MS;
      while ((pending.size > 0 || Date.now() - last < SETTLE_MS) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await Promise.all(done);
    },
    stop(): void {
      // Ends the holding first: the browser lets every held answer go when it stops.
      if (origins.size > 0) page.send("Fetch.disable").catch(() => undefined);
      stopListening();
    },
  };
}

/** The case values a task's commands name (decision values and section 6.3 scope values) that the case did not give. */
function missingValues(commands: readonly PageCommand[], values: Readonly<Record<string, string>>): string[] {
  const named = commands.flatMap((command) =>
    [...JSON.stringify(command).matchAll(/\{(decision\.[A-Za-z][A-Za-z0-9]*|source|sourceAlias|stream|streams|instance|instanceId)\}/gu)].map((found) => found[1] as string)
  );
  return [...new Set(named)].filter((name) => values[name] === undefined);
}

/**
 * The owner's own pages, in a browser of their own: one owner, one task at a time. Opened on first use and closed by
 * `close()`. A product whose owner signs in some other way (no page session) gets its tasks run on a browser with no
 * session: its own sign-in page then shows, and the task finds nothing to act on, which is the product's page's answer.
 */
export class OwnerPages {
  readonly #run: KitRun;
  #browser: Promise<HeadlessBrowser> | undefined;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(run: KitRun) {
    this.#run = run;
  }

  /** The kit's task of this name, if it names one. */
  task(name: string): PageTask | undefined {
    return (this.#run.parameters.pages ?? []).find((task) => task.task === name);
  }

  /** The regions a display task captures, by name, or undefined when the kit names no such task. */
  regions(name: string): readonly string[] | undefined {
    return this.task(name)?.commands.flatMap((command) => (command[0] === "capture" ? [command[1]] : []));
  }

  #open(): Promise<HeadlessBrowser> {
    this.#browser ??= (async () => {
      const browser = await HeadlessBrowser.launch();
      await browser.page.send("Network.enable");
      const presented = await presentOwnerSession(browser.page, this.#run);
      if (presented !== undefined && !presented.signedIn) {
        await browser.close();
        throw new Error(`The owner's page session was not accepted: ${presented.reason}`);
      }
      return browser;
    })();
    return this.#browser;
  }

  /**
   * Run one task with the case's values, by their contract names: decision values (`decision.grantId`,
   * `decision.disposition`, ...) and scope values (`source`, `stream`, ...).
   */
  run(name: string, given: Readonly<Record<string, string>> = {}): Promise<OwnerTaskOutcome> {
    const next = this.#queue.then(() => this.#runNow(name, given));
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #runNow(name: string, given: Readonly<Record<string, string>>): Promise<OwnerTaskOutcome> {
    const task = this.task(name);
    if (task === undefined) return { kind: "not-offered", reason: `The kit names no "${name}" page task.` };
    const values: Record<string, string> = { ...this.#run.bases, ...given };
    const missing = missingValues(task.commands, values);
    if (missing.length > 0) return { kind: "not-offered", reason: `The "${name}" page task needs ${missing.join(", ")}, which the case did not give.` };
    if (!DISPLAY_TASKS.has(name) && task.commands.some((command) => command[0] === "capture")) {
      return { kind: "not-offered", reason: `The "${name}" page task carries a capture; only a display task may read a region.` };
    }
    if (task.commands.some((command) => command[0] === "text" && !/^\{decision\.[A-Za-z][A-Za-z0-9]*\}$/u.test(String(command[3])))) {
      return { kind: "not-offered", reason: `The "${name}" page task types something other than the case's own decision value.` };
    }
    const start = startOf(this.#run, task.match);
    if (start === undefined) return { kind: "not-offered", reason: `The "${name}" page task's match names no one address to start at.` };
    const origins = declaredOrigins(this.#run);
    const inputs = ownerPageInputs(this.#run);
    if (inputs.kind === "fault") throw new Error(`The kit's ${inputs.reason}`);
    const { page } = await this.#open();
    const signer = inputs.signer === undefined ? undefined : await installOwnerSigner({ origins, page, signer: inputs.signer });
    const watch = watchWrites(page, origins);
    const captured: Record<string, CapturedRegion> = {};
    let signerRecord: SignerRecord | undefined;
    try {
      await page.navigate(start);
      const here = await page.url().catch(() => "");
      if (!addressMatches(fillBase(this.#run, task.match), here)) {
        await watch.settle();
        return { kind: "stuck", reason: `The "${name}" page opened an address its declared match does not name.`, url: withoutQuery(here), writes: watch.writes };
      }
      try {
        await runCommands(page, task.commands, origins, {}, values, captured, undefined, undefined, undefined, this.#run.parameters.endingNotice);
      } catch (error) {
        await watch.settle();
        signerRecord = await signer?.stop();
        if (error instanceof PageTaskNotOffered) return { kind: "not-offered", reason: "The page did not offer the requested control." };
        return { kind: "stuck", reason: ownerTaskFailureReason(error, signer !== undefined, signerRecord, watch.writes), url: withoutQuery(await page.url().catch(() => "")), writes: watch.writes };
      }
      await page.waitForLoadAfterPress(2000);
      await watch.settle();
    } finally {
      watch.stop();
      signerRecord = await signer?.stop();
    }
    const ran: RanTask = { address: withoutQuery(start), task: name, commands: task.commands, ...(Object.keys(captured).length > 0 && { captured }) };
    return {
      kind: "ran",
      finalUrl: withoutQuery(await page.url().catch(() => "")),
      html: await page.html().catch(() => ""),
      ran,
      ...(signerRecord && { signer: signerRecord }),
      writes: watch.writes,
    };
  }

  async close(): Promise<void> {
    const browser = this.#browser;
    this.#browser = undefined;
    await (await browser?.catch(() => undefined))?.close();
  }
}

/** Public diagnostics describe the outcome, not the page's raw request labels. */
export function ownerTaskFailureReason(error: unknown, walletShown: boolean, record: SignerRecord | undefined, writes: readonly PageWrite[]): string {
  const asked = (record?.asked ?? []).map(({ method, outcome }) => {
    const label = method === "eth_requestAccounts" || method === "eth_accounts" || method === "eth_chainId" || method === "personal_sign"
      ? method
      : "unrecognized request";
    return `${label} ${outcome}`;
  });
  const wallet = !walletShown ? " No wallet was shown to the page." : asked.length === 0 ? " The wallet was never asked to sign." : ` The wallet was asked: ${asked.join("; ")}.`;
  const sent = writes.slice(0, 4).map((write) => `HTTP ${write.status}: ${textClass("the write response body", write.body)}`);
  const writesSaid = sent.length === 0 ? " The page sent no write." : ` The page sent: ${sent.join("; ")}.`;
  return `${publishedFailure(error)}${wallet}${writesSaid}`;
}
