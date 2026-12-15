// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A signer for the owner's sign-in, shown to the product's page as a wallet (an EIP-1193 provider named `ethereum`).
// The kit injects only `OwnerSigner`: an account and a function that signs one message. It never sees the browser, the
// page or the product's words. The suite decides what that function may be asked to sign, and nothing else reaches it:
//
//   - only `personal_sign` signs; a transaction, a typed-data request or any other method is refused;
//   - the message must be text a person could read, within a size limit, never bytes that look like a hash;
//   - the account the page names must be the signer's own;
//   - the request must come from a page (or frame) on an origin the product declared, as the browser reports it;
//   - at most `maxSignatures` signatures are made in one sign-in;
//   - what the signer returns must be shaped like a signature before the page is given it.
//
// The suite keeps a record of what was asked (method, origin, a digest of the message, the outcome) and never the message
// text, a signature or a key. Whether the owner is then signed in is not read here: the caller checks the product's own
// session (see `owner-sign-in.ts`).

import { createHash } from "node:crypto";
import type { BrowserPage } from "./cdp-browser.ts";

/** What a kit injects. `sign` receives one message the suite has approved and returns a 65-byte signature as 0x-hex. */
export interface OwnerSigner {
  readonly account: string;
  sign(message: string): Promise<string>;
}

/** What the suite allows the signer to be asked. A kit cannot widen it; the caller may only narrow it. */
export interface SigningPolicy {
  /** A further question the suite asks of a message before the signer sees it (for example, that it names the suite's own nonce). */
  readonly asks?: (message: string, origin: string) => boolean;
  readonly maxMessageBytes: number;
  readonly maxSignatures: number;
}

export const DEFAULT_SIGNING_POLICY: SigningPolicy = { maxMessageBytes: 2048, maxSignatures: 2 };

/** One request the page made of the wallet, and what the suite did with it. */
export interface AskedOfSigner {
  readonly bytes?: number;
  readonly digest?: string;
  readonly method: string;
  readonly origin: string;
  readonly outcome: "answered" | "refused" | "signed";
  readonly reason?: string;
}

export interface SignerRecord {
  readonly asked: readonly AskedOfSigner[];
  readonly signatures: number;
}

interface PageRequest {
  readonly id: number;
  readonly method: unknown;
  readonly origin: string;
  readonly params: unknown;
}

const SIGNATURE = /^0x[0-9a-fA-F]{130}$/u;
const READABLE = /^[^\p{Cc}]*$/u;

/**
 * The wallet the page sees, installed in the top page and in every frame. A frame hands its request to the top page by
 * `postMessage`, whose `event.origin` the browser sets, so a frame cannot claim another origin than its own.
 */
const PROVIDER_SOURCE = `(() => {
  if (window.ethereum) return;
  const isTop = window.top === window;
  const waiting = new Map();
  let counter = 0;
  const remember = (request) => new Promise((resolve, reject) => { waiting.set(request.id, { resolve, reject }); });
  const fail = (reply) => Object.assign(new Error(reply.message), { code: reply.code });
  if (isTop) {
    const queue = [];
    const frames = new Map();
    window.__pdppOwnerSigner = {
      take: () => queue.splice(0),
      settle: (id, reply) => {
        const frame = frames.get(id);
        if (frame) { frames.delete(id); frame.source.postMessage({ __pdppSignerReply: true, id: frame.id, reply }, frame.origin); return; }
        const pending = waiting.get(id);
        waiting.delete(id);
        if (pending) reply.ok ? pending.resolve(reply.value) : pending.reject(fail(reply));
      },
      close: () => { for (const id of [...waiting.keys()]) window.__pdppOwnerSigner.settle(id, { ok: false, code: 4900, message: "The sign-in ended." }); },
    };
    window.addEventListener("message", (event) => {
      const data = event.data;
      if (!data || data.__pdppSignerAsk !== true || event.source === null) return;
      const id = ++counter;
      frames.set(id, { source: event.source, origin: event.origin, id: data.id });
      queue.push({ id, method: data.method, params: data.params, origin: event.origin });
    });
    window.ethereum = Object.freeze({
      request: ({ method, params } = {}) => { const id = ++counter; queue.push({ id, method, params, origin: location.origin }); return remember({ id }); },
      on() {}, removeListener() {},
    });
  } else {
    window.addEventListener("message", (event) => {
      const data = event.data;
      if (!data || data.__pdppSignerReply !== true) return;
      const pending = waiting.get(data.id);
      waiting.delete(data.id);
      if (pending) data.reply.ok ? pending.resolve(data.reply.value) : pending.reject(fail(data.reply));
    });
    window.ethereum = Object.freeze({
      request: ({ method, params } = {}) => {
        const id = ++counter;
        const answer = remember({ id });
        window.top.postMessage({ __pdppSignerAsk: true, id, method, params }, "*");
        return answer;
      },
      on() {}, removeListener() {},
    });
  }
})();`;

const digestOf = (message: string) => createHash("sha256").update(message).digest("hex").slice(0, 16);

function textOf(hex: unknown, policy: SigningPolicy): { readonly text: string } | { readonly refusal: string } {
  if (typeof hex !== "string" || !/^0x(?:[0-9a-fA-F]{2})*$/u.test(hex)) {
    return { refusal: "the message is not 0x-hex" };
  }
  const bytes = Buffer.from(hex.slice(2), "hex");
  if (bytes.length === 0 || bytes.length > policy.maxMessageBytes) {
    return { refusal: `the message is ${bytes.length} bytes; the limit is ${policy.maxMessageBytes}` };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { refusal: "the message is not text (bytes that are not UTF-8, such as a hash, are never signed)" };
  }
  return READABLE.test(text.replace(/[\n\r\t]/gu, " ")) ? { text } : { refusal: "the message holds control characters" };
}

/**
 * Show the page a wallet that signs through `signer`, under the suite's policy, until `stop()`. `stop()` returns what was
 * asked. Install it before the page loads the sign-in address.
 */
export async function installOwnerSigner(options: {
  readonly origins: ReadonlySet<string>;
  readonly page: BrowserPage;
  readonly policy?: Partial<SigningPolicy>;
  readonly signer: OwnerSigner;
}): Promise<{ stop(): Promise<SignerRecord> }> {
  const { origins, page, signer } = options;
  const policy: SigningPolicy = { ...DEFAULT_SIGNING_POLICY, ...options.policy };
  const asked: AskedOfSigner[] = [];
  let signatures = 0;
  const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: PROVIDER_SOURCE })) as { identifier: string };
  await page.evaluate(PROVIDER_SOURCE);

  const settle = (id: number, reply: { ok: true; value: unknown } | { ok: false; code: number; message: string }) =>
    page.evaluate(`window.__pdppOwnerSigner?.settle(${id}, ${JSON.stringify(reply)})`).catch(() => undefined);

  const refuse = async (request: PageRequest, method: string, reason: string, extra: Partial<AskedOfSigner> = {}) => {
    asked.push({ method, origin: request.origin, outcome: "refused", reason, ...extra });
    await settle(request.id, { ok: false, code: 4200, message: `The suite refused: ${reason}.` });
  };

  const serve = async (request: PageRequest): Promise<void> => {
    const method = typeof request.method === "string" ? request.method.slice(0, 64) : "(not a method)";
    if (!origins.has(request.origin)) {
      return refuse(request, method, `${request.origin} is not one of the origins the product declared`);
    }
    if (method === "eth_requestAccounts" || method === "eth_accounts") {
      asked.push({ method, origin: request.origin, outcome: "answered" });
      return void (await settle(request.id, { ok: true, value: [signer.account] }));
    }
    if (method === "eth_chainId") {
      asked.push({ method, origin: request.origin, outcome: "answered" });
      return void (await settle(request.id, { ok: true, value: "0x1" }));
    }
    if (method !== "personal_sign") {
      return refuse(request, method, `${method} is not a request the suite lets the signer answer; only personal_sign is`);
    }
    const params = Array.isArray(request.params) ? request.params : [];
    const message = textOf(params[0], policy);
    if ("refusal" in message) {
      return refuse(request, method, message.refusal);
    }
    const detail = { bytes: Buffer.byteLength(message.text), digest: digestOf(message.text) };
    if (typeof params[1] !== "string" || params[1].toLowerCase() !== signer.account.toLowerCase()) {
      return refuse(request, method, "the page asked for an account that is not the signer's", detail);
    }
    if (signatures >= policy.maxSignatures) {
      return refuse(request, method, `the sign-in has made its limit of ${policy.maxSignatures} signatures`, detail);
    }
    if (policy.asks !== undefined && !policy.asks(message.text, request.origin)) {
      return refuse(request, method, "the message is not one the suite asked for", detail);
    }
    signatures += 1;
    let signature: string;
    try {
      signature = await signer.sign(message.text);
    } catch {
      return refuse(request, method, "the signer did not sign", detail);
    }
    if (!SIGNATURE.test(signature)) {
      return refuse(request, method, "what the signer returned is not shaped like a signature", detail);
    }
    asked.push({ method, origin: request.origin, outcome: "signed", ...detail });
    await settle(request.id, { ok: true, value: signature });
  };

  const take = async (): Promise<void> => {
    const requests = await page.evaluate<PageRequest[]>("window.__pdppOwnerSigner?.take() ?? []").catch(() => [] as PageRequest[]);
    // One request at a time, so the signature limit is exact.
    for (const request of requests) {
      await serve(request);
    }
  };
  let draining: Promise<void> = Promise.resolve();
  // One pass at a time.
  const drain = () => {
    draining = draining.then(take);
    return draining;
  };
  const timer = setInterval(() => void drain(), 25);

  return {
    async stop() {
      clearInterval(timer);
      await drain();
      await page.evaluate("window.__pdppOwnerSigner?.close()").catch(() => undefined);
      await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }).catch(() => undefined);
      return { asked, signatures };
    },
  };
}
