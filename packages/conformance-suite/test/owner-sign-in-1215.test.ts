// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite signs the owner in to a product's pages in the suite's own browser, by one of two inputs the kit may supply:
// a session cookie to present (the suite sets it, the kit never touches the browser), or a signer the kit injects (a
// function that signs one message; the suite shows it to the page as a wallet, decides what it may be asked to sign, and
// checks the outcome itself). The kit's word is never the result: the owner is signed in only when the product put a
// session on the browser and stopped asking for sign-in.
//
// Protected risk: a kit's signer asked to sign something the suite did not ask for (a transaction, a bare hash, an
// account that is not the signer's, a request from a frame on another origin, a third signature); a cookie set on an
// origin the product did not declare; a "signed in" verdict that rests on the kit's say-so.
//
// The signer here is a stand-in that returns a fixed-shape string; no key is opened and nothing real is signed.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { HeadlessBrowser } from "../src/harness/browser/cdp-browser.ts";
import type { PageTask } from "../src/harness/browser/owner-pages.ts";
import { type OwnerSigner, type SigningPolicy } from "../src/harness/browser/owner-signer.ts";
import { signOwnerIn } from "../src/harness/browser/owner-sign-in.ts";
import { browserInstalled } from "./fixtures/kit-stand-in.ts";

const ACCOUNT = "0x00000000000000000000000000000000000000aa";
const shape = (message: string) => `0x${createHash("sha256").update(message).digest("hex").repeat(3).slice(0, 130)}`;

interface Product {
  readonly origin: string;
  readonly other: string;
  readonly sessions: Set<string>;
  readonly flags: { method?: string; account?: string; messageHex?: string; twice?: boolean; frame?: boolean; rejectSignatures?: boolean; keepCookie?: boolean };
  close(): Promise<void>;
}

const hex = (text: string) => `0x${Buffer.from(text, "utf8").toString("hex")}`;

/** A product with a sign-in page that asks a wallet to sign a challenge, a home page that needs the session, and a second origin. */
async function product(): Promise<Product> {
  const sessions = new Set<string>();
  const nonces = new Set<string>();
  const flags: Product["flags"] = {};
  const servers: Server[] = [];
  const listen = (handler: (request: IncomingMessage, response: ServerResponse) => void) =>
    new Promise<Server>((resolve) => {
      const server = createServer(handler);
      servers.push(server);
      server.listen(0, "127.0.0.1", () => resolve(server));
    });
  const other = await listen((_request, response) => {
    // A page on an origin the product did not declare, which asks the wallet to sign.
    response.setHeader("content-type", "text/html");
    response.end(`<script>window.ethereum.request({ method: "personal_sign", params: ["${hex("hello from elsewhere")}", "${ACCOUNT}"] }).catch(() => {});</script>`);
  });
  const otherOrigin = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
  const main = await listen((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const cookie = /(?:^|; )sid=([^;]+)/u.exec(request.headers.cookie ?? "")?.[1];
    if (url.pathname === "/challenge") {
      const nonce = randomBytes(8).toString("hex");
      nonces.add(nonce);
      response.end(`example.test wants you to sign in. Nonce: ${nonce}`);
      return;
    }
    if (url.pathname === "/verify" && request.method === "POST") {
      let body = "";
      request.on("data", (chunk) => {
        body += String(chunk);
      });
      request.on("end", () => {
        const { message, signature } = JSON.parse(body) as { message: string; signature: string };
        const nonce = /Nonce: (\w+)$/u.exec(message)?.[1] ?? "";
        if (flags.rejectSignatures || !nonces.delete(nonce) || signature !== shape(message)) {
          response.statusCode = 401;
          response.end("no");
          return;
        }
        const sid = randomBytes(12).toString("hex");
        sessions.add(sid);
        response.setHeader("set-cookie", `sid=${sid}; Path=/; HttpOnly`);
        response.end("ok");
      });
      return;
    }
    if (url.pathname === "/home") {
      if (cookie !== undefined && sessions.has(cookie)) {
        response.setHeader("content-type", "text/html");
        response.end("<h1 id=welcome>Welcome</h1>");
        return;
      }
      if (cookie !== undefined && !flags.keepCookie) {
        response.setHeader("set-cookie", "sid=; Path=/; Max-Age=0");
      }
      response.statusCode = 302;
      response.setHeader("location", "/signin");
      response.end();
      return;
    }
    // /signin
    response.setHeader("content-type", "text/html");
    const method = flags.method ?? "personal_sign";
    response.end(`<button id=connect>Connect</button>${flags.frame ? `<iframe src="${otherOrigin}/frame"></iframe>` : ""}
<script>
document.getElementById("connect").addEventListener("click", async () => {
  try {
    const challenge = await (await fetch("/challenge")).text();
    const [account] = await window.ethereum.request({ method: "eth_requestAccounts" });
    const asked = ${JSON.stringify(flags.messageHex ?? null)} ?? ${JSON.stringify(hex("CHALLENGE"))}.replace("${hex("CHALLENGE")}", "0x" + Array.from(new TextEncoder().encode(challenge), (b) => b.toString(16).padStart(2, "0")).join(""));
    const signature = await window.ethereum.request({ method: ${JSON.stringify(method)}, params: [asked, ${JSON.stringify(flags.account ?? null)} ?? account] });
    ${flags.twice ? `await window.ethereum.request({ method: "personal_sign", params: [asked, account] }).catch(() => {});` : ""}
    const reply = await fetch("/verify", { method: "POST", body: JSON.stringify({ message: challenge, signature }) });
    if (reply.ok) location.href = "/home"; else document.title = "refused";
  } catch (error) { document.title = "error: " + error.message; }
});
</script>`);
  });
  const origin = `http://127.0.0.1:${(main.address() as AddressInfo).port}`;
  return {
    origin,
    other: otherOrigin,
    sessions,
    flags,
    close: () => Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))).then(() => undefined),
  };
}

// A credential reference as the kit writes it (a name in braces after a dollar sign), built so the linter does not read it as a template.
const COOKIE_REFERENCE = ["$", "{OWNER_COOKIE}"].join("");

const SIGN_IN_TASK: PageTask = { task: "sign-in", match: "{as}/signin*", commands: [["click", "id", "connect"]] };

function counting(account = ACCOUNT, answer: (message: string) => string = shape): { signer: OwnerSigner; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    signer: {
      account,
      async sign(message) {
        asked.push(message);
        return answer(message);
      },
    },
  };
}

async function run<T>(use: (browser: HeadlessBrowser) => Promise<T>): Promise<T> {
  const browser = await HeadlessBrowser.launch();
  try {
    return await use(browser);
  } finally {
    await browser.close();
  }
}

const base = (product: Product, browser: HeadlessBrowser) => ({
  address: `${product.origin}/home`,
  origins: new Set([product.origin]),
  page: browser.page,
  script: [SIGN_IN_TASK] as readonly PageTask[],
  secrets: {} as Record<string, string>,
  signInAddress: `${product.origin}/signin`,
  values: { as: product.origin },
});

describe("owner sign-in by a cookie the suite presents", { skip: !browserInstalled }, () => {
  it("sets the cookie in the suite's browser and finds the owner signed in", async () => {
    const p = await product();
    p.sessions.add("known-session-value");
    try {
      const result = await run((browser) =>
        signOwnerIn({ ...base(p, browser), identity: { credential: COOKIE_REFERENCE, presentation: { kind: "cookie", name: "sid" } }, secrets: { OWNER_COOKIE: "known-session-value" } })
      );
      assert.equal(result.kind, "signed-in", JSON.stringify(result));
      assert.equal(result.kind === "signed-in" && result.method, "cookie");
      assert.equal(result.kind === "signed-in" && result.session.origin, p.origin);
      assert.match(result.kind === "signed-in" ? result.session.cookie : "", /sid=known-session-value/u);
      assert.equal(JSON.stringify(result.kind === "signed-in" ? result.record : result).includes("known-session-value"), false, "the record never holds the cookie value");
    } finally {
      await p.close();
    }
  });

  it("broken twin: a cookie the product does not know leaves the owner at its sign-in page, so the suite refuses", async () => {
    const p = await product();
    try {
      const result = await run((browser) =>
        signOwnerIn({ ...base(p, browser), identity: { credential: COOKIE_REFERENCE, presentation: { kind: "cookie", name: "sid" } }, secrets: { OWNER_COOKIE: "made-up" } })
      );
      assert.equal(result.kind, "refused");
      assert.match(result.kind === "refused" ? result.reason : "", /sign-in/u);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a product that keeps the unknown cookie and shows a page that is not its sign-in is still refused when it sends the owner to sign in", async () => {
    const p = await product();
    p.flags.keepCookie = true;
    try {
      const result = await run((browser) =>
        signOwnerIn({ ...base(p, browser), identity: { credential: COOKIE_REFERENCE, presentation: { kind: "cookie", name: "sid" } }, secrets: { OWNER_COOKIE: "made-up" } })
      );
      assert.equal(result.kind, "refused");
    } finally {
      await p.close();
    }
  });

  it("broken twin: an address on an origin the product did not declare gets no cookie", async () => {
    const p = await product();
    p.sessions.add("known-session-value");
    try {
      const result = await run(async (browser) => {
        const outcome = await signOwnerIn({
          ...base(p, browser),
          address: `${p.other}/home`,
          identity: { credential: COOKIE_REFERENCE, presentation: { kind: "cookie", name: "sid" } },
          secrets: { OWNER_COOKIE: "known-session-value" },
        });
        assert.equal(await browser.page.cookieHeader(`${p.other}/home`), "", "nothing was set on the undeclared origin");
        return outcome;
      });
      assert.equal(result.kind, "refused");
      assert.match(result.kind === "refused" ? result.reason : "", /declared/u);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a credential reference the run does not supply is refused, never sent as text", async () => {
    const p = await product();
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity: { credential: COOKIE_REFERENCE, presentation: { kind: "cookie", name: "sid" } } }));
      assert.equal(result.kind, "refused");
      assert.match(result.kind === "refused" ? result.reason : "", /OWNER_COOKIE/u);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a cookie presentation without a name is refused", async () => {
    const p = await product();
    try {
      const result = await run((browser) =>
        signOwnerIn({ ...base(p, browser), identity: { credential: COOKIE_REFERENCE, presentation: { kind: "cookie" } }, secrets: { OWNER_COOKIE: "x" } })
      );
      assert.equal(result.kind, "refused");
      assert.match(result.kind === "refused" ? result.reason : "", /name/u);
    } finally {
      await p.close();
    }
  });
});

describe("owner sign-in by a signer the kit injects", { skip: !browserInstalled }, () => {
  const identity = { signIn: "page" as const };

  it("shows the page a wallet, signs the one challenge it asks about, and finds the owner signed in because the product set a session", async () => {
    const p = await product();
    const { signer, asked } = counting();
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity, signer }));
      assert.equal(result.kind, "signed-in", JSON.stringify(result));
      assert.equal(result.kind === "signed-in" && result.method, "signer");
      assert.equal(asked.length, 1);
      assert.match(asked[0] ?? "", /^example\.test wants you to sign in\. Nonce: \w+$/u);
      assert.equal(p.sessions.size, 1);
      if (result.kind === "signed-in") {
        assert.equal(result.record.signer?.signatures, 1);
        assert.equal(JSON.stringify(result.record).includes(shape(asked[0] ?? "")), false, "the record never holds a signature");
        assert.equal(JSON.stringify(result.record).includes("Nonce"), false, "the record holds a digest of the message, not the message");
      }
    } finally {
      await p.close();
    }
  });

  it("broken twin: a page that asks for a transaction is refused and the signer is never called", async () => {
    const p = await product();
    p.flags.method = "eth_sendTransaction";
    const { signer, asked } = counting();
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity, signer }));
      assert.equal(result.kind, "refused");
      assert.deepEqual(asked, []);
      assert.match(JSON.stringify(result.kind === "refused" ? result.signer : {}), /eth_sendTransaction/u);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a bare hash (bytes that are not text) is not signed", async () => {
    const p = await product();
    p.flags.messageHex = `0x${"ab".repeat(32)}`;
    const { signer, asked } = counting();
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity, signer }));
      assert.equal(result.kind, "refused");
      assert.deepEqual(asked, []);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a request for an account that is not the signer's is not signed", async () => {
    const p = await product();
    p.flags.account = "0x00000000000000000000000000000000000000bb";
    const { signer, asked } = counting();
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity, signer }));
      assert.equal(result.kind, "refused");
      assert.deepEqual(asked, []);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a second signature over the limit is refused; the signer signs once", async () => {
    const p = await product();
    p.flags.twice = true;
    const { signer, asked } = counting();
    const policy: Partial<SigningPolicy> = { maxSignatures: 1 };
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity, signer, policy }));
      assert.equal(asked.length, 1);
      assert.match(JSON.stringify(result.kind === "signed-in" ? result.record.signer : result.kind === "refused" ? result.signer : {}), /limit/u);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a frame on an origin the product did not declare cannot ask the signer", async () => {
    const p = await product();
    p.flags.frame = true;
    const { signer, asked } = counting();
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity, signer }));
      assert.equal(result.kind, "signed-in", "the real page still signs in");
      assert.equal(asked.length, 1, "only the page's own request reached the signer");
      assert.match(JSON.stringify(result.kind === "signed-in" ? result.record.signer : {}), /not one of the origins/u);
    } finally {
      await p.close();
    }
  });

  it("broken twin: a signer that returns something that is not a signature is not passed to the page", async () => {
    const p = await product();
    const { signer } = counting(ACCOUNT, () => "not a signature");
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity, signer }));
      assert.equal(result.kind, "refused");
      assert.match(JSON.stringify(result.kind === "refused" ? result.signer : {}), /not shaped like a signature/u);
      assert.equal(p.sessions.size, 0);
    } finally {
      await p.close();
    }
  });

  it("broken twin: the signer signs, the product rejects it and sets no session, so the suite does not call the owner signed in", async () => {
    const p = await product();
    p.flags.rejectSignatures = true;
    const { signer } = counting();
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity, signer }));
      assert.equal(result.kind, "refused");
      assert.match(result.kind === "refused" ? result.reason : "", /still asks|no session/u);
    } finally {
      await p.close();
    }
  });
});

describe("owner sign-in with no input of either kind", { skip: !browserInstalled }, () => {
  it("is not run for the reason it has today, and touches nothing", async () => {
    const p = await product();
    try {
      const result = await run((browser) => signOwnerIn({ ...base(p, browser), identity: undefined, signInAddress: undefined }));
      assert.deepEqual(result, { kind: "not-run", reason: "The run declares no owner sign-in address, cookie presentation or signer." });
    } finally {
      await p.close();
    }
  });
});
