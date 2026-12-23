// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A headless browser the suite drives itself, with no browser-automation package: Chrome's DevTools protocol over the
// WebSocket that Node ships. The suite needs a browser only to play the owner on a product's own pages (sign in,
// approve, deny), so this offers a page, navigation, one script evaluation, a screenshot and nothing else.
//
// The browser program is a test arrangement (OpenID's browser control, WPT's testdriver): the tester names it with
// PDPP_CONFORMANCE_BROWSER, or the first of the usual names found on PATH is used. Each launch gets a fresh profile
// directory, so no sign-in, cookie or cache outlives a run.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { delimiter, join } from "node:path";
import { scratchRoot } from "../scratch.ts";

const CANDIDATES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome"];
// A cold start on a loaded machine (a CI runner running many test files at once) has taken over 15 seconds; the wait
// ends as soon as the browser writes its port file, so a longer limit costs nothing when the browser starts quickly.
const START_MS = 60_000;
const COMMAND_MS = 30_000;

/**
 * The owner's browser states no language. A page that asks the browser for its language list when the request names none
 * would otherwise read the machine's own (en-US) as the owner's wish, and hide the declaration's default language.
 */
export const NO_LANGUAGE_SCRIPT = "Object.defineProperty(Navigator.prototype, 'languages', { configurable: true, get: () => [] });";

export class BrowserUnavailable extends Error {}

/** The browser program to run: the tester's choice, else the first usual name found on PATH. */
export function findBrowser(env: NodeJS.ProcessEnv = process.env): string {
  const named = env.PDPP_CONFORMANCE_BROWSER;
  if (named) {
    if (!existsSync(named)) {
      throw new BrowserUnavailable(`PDPP_CONFORMANCE_BROWSER names ${named}, which does not exist.`);
    }
    return named;
  }
  for (const directory of (env.PATH ?? "").split(delimiter)) {
    for (const name of CANDIDATES) {
      const candidate = join(directory, name);
      if (directory && existsSync(candidate)) {
        return candidate;
      }
    }
  }
  throw new BrowserUnavailable("No browser found. Install Chrome or Chromium, or set PDPP_CONFORMANCE_BROWSER.");
}

interface Pending {
  readonly reject: (error: Error) => void;
  readonly resolve: (value: unknown) => void;
}

/** A DevTools connection to one page. */
import { clockShimScript, productClockOffsetMs } from "./product-clock.ts";
import { RequestLog } from "./request-log.ts";

export class BrowserPage {
  private readonly connection: WebSocket;
  private readonly pending = new Map<number, Pending>();
  private readonly waiters = new Set<(method: string, params: Record<string, unknown>) => void>();
  private nextId = 1;
  // biome-ignore lint/style/useReadonlyClassProperties: the factory sets it once the page target is attached.
  private session = "";

  private constructor(connection: WebSocket) {
    this.connection = connection;
    connection.addEventListener("message", (event) => this.receive(String(event.data)));
    connection.addEventListener("close", () => {
      for (const { reject } of this.pending.values()) {
        reject(new Error("The browser closed the connection."));
      }
      this.pending.clear();
    });
  }

  static async attach(endpoint: string): Promise<BrowserPage> {
    const connection = new WebSocket(endpoint);
    await new Promise<void>((resolve, reject) => {
      connection.addEventListener("open", () => resolve(), { once: true });
      connection.addEventListener("error", () => reject(new Error("The browser refused the connection.")), {
        once: true,
      });
    });
    const page = new BrowserPage(connection);
    const { targetId } = (await page.send("Target.createTarget", { url: "about:blank" }, false)) as {
      targetId: string;
    };
    const { sessionId } = (await page.send("Target.attachToTarget", { targetId, flatten: true }, false)) as {
      sessionId: string;
    };
    page.session = sessionId;
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    page.onEvent((method, params) => page.requests.handle(method, params));
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: NO_LANGUAGE_SCRIPT });
    return page;
  }

  private receive(text: string): void {
    const message = JSON.parse(text) as {
      id?: number;
      error?: { message: string };
      method?: string;
      params?: Record<string, unknown>;
      result?: unknown;
    };
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        pending?.reject(new Error(message.error.message));
      } else {
        pending?.resolve(message.result);
      }
      return;
    }
    if (message.method) {
      if (message.method === "Page.domContentEventFired") this.documents += 1;
      for (const waiter of this.waiters) {
        waiter(message.method, message.params ?? {});
      }
    }
  }

  send(method: string, params: Record<string, unknown> = {}, inSession = true): Promise<unknown> {
    const id = this.nextId++;
    const result = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The browser did not answer ${method} in ${COMMAND_MS / 1000} seconds.`));
      }, COMMAND_MS);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
    this.connection.send(JSON.stringify({ id, method, params, ...(inSession && this.session ? { sessionId: this.session } : {}) }));
    return result;
  }

  /** Resolve when the page next stops loading, or after `ms`. A page that never navigates is not an error. */
  private settled(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        this.waiters.delete(waiter);
        clearTimeout(timer);
        resolve();
      };
      const waiter = (method: string) => {
        // The document is parsed and its scripts have run: every task that follows polls for the control it needs, so a page that
        // keeps a slow resource loading (a client's logo from another host) does not hold the owner for the full wait.
        if (method === "Page.loadEventFired" || method === "Page.domContentEventFired") {
          done();
        }
      };
      const timer = setTimeout(done, ms);
      this.waiters.add(waiter);
    });
  }

  private shimmedFor = 0;
  private shimId: string | undefined;

  /** Make the page's `Date` agree with the product's clock when the run has moved it (product-clock.ts). */
  private async followProductClock(): Promise<void> {
    const offset = productClockOffsetMs();
    if (offset === this.shimmedFor) return;
    if (this.shimId !== undefined) await this.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: this.shimId });
    this.shimId = undefined;
    const source = clockShimScript(offset);
    if (source !== "") {
      this.shimId = ((await this.send("Page.addScriptToEvaluateOnNewDocument", { source })) as { identifier: string }).identifier;
    }
    this.shimmedFor = offset;
  }

  async navigate(url: string): Promise<void> {
    await this.followProductClock();
    const loaded = this.settled(10_000);
    const reply = (await this.send("Page.navigate", { url })) as { errorText?: string };
    // A refused navigation (for example an unreachable declared origin) must not read as a page that merely
    // has not moved: surface the browser's own reason instead of waiting for a load that will never commit.
    if (reply.errorText) throw new Error(`The browser could not navigate to the declared address: ${reply.errorText}`);
    await loaded;
  }

  /** Wait for a page load that a click or a submit started, if one does start. */
  waitForLoad(ms = 4000): Promise<void> {
    return this.settled(ms);
  }

  /** How many documents this page has loaded, and how many it had when the owner last pressed a control. */
  private documents = 0;
  private documentsAtPress = 0;

  /** Note that the owner is about to press a control, so a load that ends before anyone waits for it is not missed. */
  pressing(): void {
    this.documentsAtPress = this.documents;
  }

  /** Whether a new document has loaded since the last press, also one at the same address. */
  loadedSincePress(): boolean {
    return this.documents > this.documentsAtPress;
  }

  /** Wait for the page load the last press started, if one does start. A load that has already ended is not waited for. */
  async waitForLoadAfterPress(ms = 4000): Promise<void> {
    if (!this.loadedSincePress()) await this.settled(ms);
  }

  /** The addresses this page requested, from the browser's network events (not bounded as resource timing is). */
  readonly requests = new RequestLog();

  /** Evaluate an expression in the page and return its JSON value. */
  async evaluate<T = unknown>(expression: string): Promise<T> {
    const reply = (await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })) as { exceptionDetails?: { text: string; exception?: { description?: string } }; result: { value: T } };
    if (reply.exceptionDetails) {
      throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    }
    return reply.result.value;
  }

  url(): Promise<string> {
    return this.evaluate<string>("location.href");
  }

  html(): Promise<string> {
    return this.evaluate<string>("document.documentElement.outerHTML");
  }

  /** The `Cookie` header the browser would send to `url`, including HttpOnly cookies. */
  async cookieHeader(url: string): Promise<string> {
    const { cookies } = (await this.send("Network.getCookies", { urls: [url] })) as {
      cookies: { name: string; value: string }[];
    };
    return cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
  }

  async screenshot(): Promise<Buffer> {
    const { data } = (await this.send("Page.captureScreenshot", { format: "png" })) as { data: string };
    return Buffer.from(data, "base64");
  }

  /** Hear every protocol event of this page (a `Network.*` event once `Network.enable` was sent) until the returned stop is called. */
  onEvent(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    this.waiters.add(listener);
    return () => {
      this.waiters.delete(listener);
    };
  }
}

/**
 * The browser's socket address from its DevTools address file, or undefined while the file is not whole yet: the
 * browser creates the file before it writes the port and its browser id (a UUID), so a read can see a part of it.
 */
export function devToolsEndpoint(text: string): string | undefined {
  const [port = "", path = ""] = text.trim().split("\n");
  return /^\d{1,5}$/u.test(port) && /^\/devtools\/browser\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(path)
    ? `ws://127.0.0.1:${port}${path}`
    : undefined;
}

/** One headless browser process with its own throwaway profile. */
export class HeadlessBrowser {
  private readonly child: ChildProcess;
  private readonly profile: string;
  readonly page: BrowserPage;

  private constructor(child: ChildProcess, profile: string, page: BrowserPage) {
    this.child = child;
    this.profile = profile;
    this.page = page;
  }

  static async launch(env: NodeJS.ProcessEnv = process.env): Promise<HeadlessBrowser> {
    const program = findBrowser(env);
    const profile = mkdtempSync(join(scratchRoot(env), "pdpp-browser-"));
    const child = spawn(
      program,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-background-networking",
        // A runner that forbids unprivileged user namespaces cannot start the browser sandbox. Set by the operator, never by default.
        ...(env.PDPP_CONFORMANCE_BROWSER_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
        `--user-data-dir=${profile}`,
        "--remote-debugging-port=0",
        "about:blank",
      ],
      { stdio: "ignore" }
    );
    const portFile = join(profile, "DevToolsActivePort");
    const deadline = Date.now() + START_MS;
    let endpoint: string | undefined;
    while (!(endpoint = existsSync(portFile) ? devToolsEndpoint(readFileSync(portFile, "utf8")) : undefined)) {
      if (Date.now() > deadline || child.exitCode !== null) {
        await stopAndRemove(child, profile);
        throw new BrowserUnavailable(`${program} did not start in ${START_MS / 1000} seconds.`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    try {
      const page = await BrowserPage.attach(endpoint);
      return new HeadlessBrowser(child, profile, page);
    } catch (error) {
      // The browser's own failure is the one to report; a profile it is still writing must not replace it.
      await stopAndRemove(child, profile);
      throw error;
    }
  }

  async close(): Promise<void> {
    await stopAndRemove(this.child, this.profile);
  }
}

/** Stop the browser and remove its profile. Never throws: a profile left under the scratch folder is harmless. */
async function stopAndRemove(child: ChildProcess, profile: string): Promise<void> {
  const exited = new Promise<void>((resolve) => (child.exitCode !== null ? resolve() : child.once("exit", () => resolve())));
  child.kill();
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
  // The browser's helper processes may still be writing for a moment after the main process is gone.
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    // Left in place; the scratch folder is removed with the run.
  }
}
