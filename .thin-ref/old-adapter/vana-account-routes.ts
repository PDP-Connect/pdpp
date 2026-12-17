// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which Personal Servers have Vana Account's owner page in front of them in this process, and the one way a step of the
// kit gets a grant from such a server in Account entry: the app pushes its request to Account, the owner approves on
// Account's page, the page posts to the Personal Server, and the app redeems the code at the token endpoint
// (vana-account-grant.ts). A step that has no page for its server stops as "not run" with the reason; it never opens the
// owner's session with its own POST (vana-kit-session-ledger.ts blocks that call in Account entry).
import { appendFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ProductAnswer, stop } from "@pdpp/conformance-suite";
import { accountGrant } from "./vana-account-grant.ts";
import { entryMode } from "./vana-ltrp1.ts";
import { OwnerPage, type PageOutcome, type PageRefusal, type PageReview } from "./vana-ps-page.ts";

type Json = Record<string, unknown>;
type Fetch = typeof fetch;

/** True when this run enters through Vana Account (PDPP_VANA_ENTRY=account); the default setup is not touched. */
export const inAccountEntry = (): boolean => entryMode() === "account";

const pages = new Map<string, OwnerPage>();
const originOf = (url: string): string => new URL(url).origin;

/** The owner page of the server this process runs a case against (the measured server, or a disposable one). */
export function registerOwnerPage(page: OwnerPage): void {
  pages.set(page.personalServerOrigin, page);
}

export function unregisterOwnerPage(serverOrigin: string): void {
  pages.delete(originOf(serverOrigin));
}

export function ownerPageFor(baseUrl: string): OwnerPage | undefined {
  return pages.get(originOf(baseUrl));
}

export interface AccountIssued {
  /** The token endpoint's whole answer. */
  readonly response: Json;
  readonly status: number;
  readonly token: string;
  readonly refreshToken?: string;
  readonly grantId?: string;
  readonly review: PageReview;
}

/**
 * A grant a step of the kit needs as a tool (a client token to read with), obtained the way an app obtains it. The
 * request is the client's authorization request (client_id, redirect_uri, PKCE challenge, one authorization detail).
 * Stops the case as "not run" when Account's page cannot be used for the request, naming why; a refusal the product
 * gave is kept on the case's exchanges by the page.
 */
export async function grantThroughAccount(
  baseUrl: string,
  http: Fetch,
  parameters: Json,
  verifier: string,
  step: string,
  options: { readonly onRefusal?: (refusal: PageRefusal) => Promise<void> } = {}
): Promise<AccountIssued> {
  const page = ownerPageFor(baseUrl);
  if (!page) {
    throw stop.control(
      "account-entry.owner-page",
      `Vana Account's owner page in front of ${originOf(baseUrl)} (${step}); the kit does not open the owner's session itself in Account entry`
    );
  }
  const startedAt = Date.now();
  const outcome = await accountGrant(
    { page, http, tokenEndpoint: `${baseUrl.replace(/\/$/u, "")}/pdpp/v1/token` },
    { server: baseUrl, parameters, verifier }
  );
  const dir = process.env.PDPP_VANA_PAGE_DIR;
  if (dir) {
    try {
      appendFileSync(join(dir, "page-times.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), step: "grant", ms: Date.now() - startedAt })}\n`);
    } catch {
      // A timing line is never worth a request.
    }
  }
  if (dir) {
    try {
      const detail =
        outcome.kind === "unreachable"
          ? outcome.reason
          : outcome.kind === "answered"
            ? JSON.stringify(outcome.decision)
            : outcome.kind === "declined"
              ? outcome.callback
              : "";
      appendFileSync(join(dir, "page-times.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), step: "grant-outcome", kind: outcome.kind, detail: detail.slice(0, 1800) })}\n`);
    } catch {
      // A diagnostic line is never worth a request.
    }
  }
  switch (outcome.kind) {
    case "granted": {
      const body = outcome.token?.body ?? {};
      if (!outcome.accessToken) {
        throw new ProductAnswer("authorization.exchange", {
          status: outcome.token?.response.status ?? 0,
          request: { method: "POST", url: `${baseUrl}/pdpp/v1/token` },
        });
      }
      return {
        response: body,
        status: outcome.token?.response.status ?? 200,
        token: outcome.accessToken,
        ...(outcome.refreshToken ? { refreshToken: outcome.refreshToken } : {}),
        ...(outcome.grantId ? { grantId: outcome.grantId } : {}),
        review: outcome.review,
      };
    }
    case "declined":
      throw stop.control("account-entry.approve", `${step}: Account sent the app back with ${outcome.error ?? "no code"}`);
    case "answered": {
      const { decision } = outcome;
      if (decision.kind === "answered") {
        throw new ProductAnswer("authorization.approve", {
          status: decision.status,
          ...(decision.request ? { request: { method: decision.request.method, url: decision.request.url } } : {}),
        });
      }
      throw stop.control("account-entry.approve", `${step}: Account's page gave no decision the app could use (${decision.kind})`);
    }
    case "unreachable":
      // A refusal the product gave (the server's, as Account's page received it, or Account's own of the pushed request) is
      // its answer to the app's request, passed on as it was so the case can read it; anything else is a step that could not be made.
      // Only a caller that takes the refusal as the case's answer (`onRefusal`) gets it as a product answer; a setup step
      // (seed fixture, blob grant) that is refused stops as "not run". `onRefusal` may first ask the product itself about the
      // same refusal (and throw what it answers); when it returns, the page's own answer is thrown.
      if (outcome.refusal && options.onRefusal) {
        await options.onRefusal(outcome.refusal);
        const body = jsonOf(outcome.refusal.body);
        const answer = new ProductAnswer(outcome.refusal.member, {
          status: outcome.refusal.status,
          body,
          request: { method: outcome.refusal.method, url: outcome.refusal.url },
        });
        const description = (body as { error_description?: unknown } | null | undefined)?.error_description;
        if (typeof description === "string") refusalDescriptions.set(answer, description);
        throw answer;
      }
      if (outcome.pushRefusal) {
        throw new ProductAnswer("authorization.submit", {
          status: outcome.pushRefusal.status,
          ...(outcome.pushRefusal.body !== undefined
            ? { body: outcome.pushRefusal.body }
            : outcome.pushRefusal.errorCode
              ? { body: { error: outcome.pushRefusal.errorCode } }
              : {}),
          request: { method: "POST", url: `${page.accountOrigin}/api/pdpp/par` },
        });
      }
      throw stop.control("account-entry.push", `${step}: ${outcome.reason}`);
  }
}

/**
 * The description Account's consent route gave with a refusal it passed on. Account keeps a server's code only when it knows the
 * code and otherwise answers `invalid_request` with the server's own message as the description, so the message is all that
 * names such a refusal. A ProductAnswer keeps no prose, so it is kept here, by the answer.
 */
const refusalDescriptions = new WeakMap<object, string>();

export const accountRefusalDescription = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null ? refusalDescriptions.get(error) : undefined;

/**
 * The server's refusal of a stream that lists several instances (`unsupported_instance_fan_in`, approval.ts), as the case gets
 * it: with its own code, or through Account's consent route, which does not know that code and answers `invalid_request`
 * carrying the server's own message ("Select one connection per stream"). Only a review refusal with that message is read so.
 */
export function isFanInRefusal(error: unknown): boolean {
  if (!(error instanceof ProductAnswer)) return false;
  return (
    error.errorCode === "unsupported_instance_fan_in" ||
    (inAccountEntry() && error.member === "authorization.review" && accountRefusalDescription(error) === "Select one connection per stream")
  );
}

const jsonOf = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * A request pushed to Account and opened on Account's page for the server at `baseUrl`, with what came of it: the review the
 * page showed, or the answer the product gave instead (`refusal`, `pushRefusal`). Stops the case as "not run" when the run has
 * no owner page in front of that server.
 */
export async function openThroughAccount(baseUrl: string, parameters: Json, step: string): Promise<PageOutcome> {
  const page = ownerPageFor(baseUrl);
  if (!page) {
    throw stop.control(
      "account-entry.owner-page",
      `Vana Account's owner page in front of ${originOf(baseUrl)} (${step}); the kit does not open the owner's session itself in Account entry`
    );
  }
  return page.open(parameters);
}

/**
 * The Personal Server's own review of a request, as Account's page read it for the page's own session: the app pushes the
 * request to Account and Account's page opens the session. Nothing is decided; the page stays on the review and the session
 * expires on its own. Used by a step that needs a fact the owner's review states (the declaration's kind and revision, the
 * terms in force) and made no grant. Stops the case as "not run" naming why when the page cannot be used; a refusal the
 * product gave is passed on as its answer.
 */
export async function reviewThroughAccount(baseUrl: string, parameters: Json, step: string): Promise<{ readonly review: Json; readonly data: Json }> {
  const outcome = await openThroughAccount(baseUrl, parameters, step);
  if (outcome.kind === "review") {
    const body = outcome.review.envelope;
    const review = (typeof body.review === "object" && body.review !== null ? body.review : {}) as Json;
    const data = (typeof review.data === "object" && review.data !== null ? review.data : {}) as Json;
    return { review, data };
  }
  if (outcome.refusal) {
    throw new ProductAnswer(outcome.refusal.member, {
      status: outcome.refusal.status,
      body: jsonOf(outcome.refusal.body),
      request: { method: outcome.refusal.method, url: outcome.refusal.url },
    });
  }
  throw stop.control("account-entry.push", `${step}: ${outcome.reason}`);
}

/** The grant a token answer names (authorization_details[].grant.grant_id), or "" when it names none. */
export function grantIdOfToken(response: Json): string {
  const details = Array.isArray(response.authorization_details) ? response.authorization_details : [];
  for (const detail of details) {
    const grant = (detail as Json | null)?.grant;
    const id = typeof grant === "object" && grant !== null ? (grant as Json).grant_id : undefined;
    if (typeof id === "string" && id) return id;
  }
  return "";
}

/**
 * Make `only` the owner's Personal Server at the Gateway fake: the file's `only` lines are replaced by one for it, or
 * removed (null) so the measured server is the owner's again. Account asks the Gateway for the owner's server each time its
 * page loads, so the choice is made just before a request is opened.
 */
export async function selectGatewayServer(file: string, only: string | null): Promise<void> {
  const kept = (await readFile(file, "utf8").catch(() => ""))
    .split("\n")
    .filter((line) => line && !line.startsWith("only "));
  const lines = only === null ? kept : [...kept, `only ${only}`];
  await writeFile(file, lines.length ? `${lines.join("\n")}\n` : "");
}

/** Take `origin` out of the Gateway fake's origins file; the other lines stay. */
export async function unlistOrigin(file: string, origin: string): Promise<void> {
  const lines = (await readFile(file, "utf8").catch(() => ""))
    .split("\n")
    .filter((line) => line && line !== origin && line !== `only ${origin}`);
  await writeFile(file, lines.length ? `${lines.join("\n")}\n` : "");
}

/**
 * Account's page in front of a throwaway server the kit started itself (a lifecycle server), as for the measured one: the
 * Gateway fake lists the server alone for the owner while it runs, and an owner page for it is registered. Undefined when
 * the run has no Account to put in front of it. `release` takes both away.
 */
export async function frontServerWithAccount(
  baseUrl: string,
  label: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ readonly release: () => Promise<void> } | undefined> {
  const accountOrigin = env.PDPP_VANA_ACCOUNT_URL;
  const sessionCookie = env.PDPP_VANA_ACCOUNT_SESSION;
  const ownerKey = env.PDPP_VANA_OWNER_KEY;
  const checkout = env.PDPP_VANA_ACCOUNT_CHECKOUT;
  const origins = env.PDPP_VANA_GATEWAY_ORIGINS_FILE;
  if (!(accountOrigin && sessionCookie && ownerKey && checkout && origins)) return undefined;
  const page = new OwnerPage({
    select: () => selectGatewayServer(origins, baseUrl),
    accountOrigin,
    checkout,
    ownerKey,
    personalServerOrigin: baseUrl,
    sessionCookie,
    ...(env.PDPP_VANA_PAGE_DIR ? { artifactDir: join(env.PDPP_VANA_PAGE_DIR, label.replace(/[^A-Za-z0-9.]+/gu, "-")) } : {}),
  });
  registerOwnerPage(page);
  return {
    release: async () => {
      unregisterOwnerPage(baseUrl);
      try {
        await unlistOrigin(origins, baseUrl);
      } finally {
        await page.close();
      }
    },
  };
}

/**
 * A step that would open the owner's session with the kit's own POST /pdpp/v1/authorize stops here, before the call, in
 * Account entry: the case ends as "not run" and names the step. (The ledger blocks the call as well, but a step that wraps
 * its calls in adapterStep would read the block as a transport failure and report "answered with no response".)
 */
export function refuseKitOwnerSession(step: string): void {
  if (!inAccountEntry()) return;
  throw stop.control(
    "account-entry.owner-session",
    `${step}: this step opens the owner's session with the kit's own POST /pdpp/v1/authorize, and in Account entry the owner's session is opened by Account's page; there is no route through Account for it`
  );
}
