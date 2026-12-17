// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The two ways a step of the kit needs the owner's session in Account entry that are not "a client token to read with"
// (grantThroughAccount, vana-account-routes.ts): a review the owner's page shows for a request that is left undecided, and
// an approved request whose code the step redeems itself. Both are the app-pushes, Account's-page-opens-the-session route:
// the kit's own POST /pdpp/v1/authorize is never sent (vana-kit-session-ledger.ts blocks it in Account entry), and the
// answer a step reads is the one Account's page was given by the Personal Server.
import { type AuthorizationOwnerChoice, ProductAnswer, stop } from "@pdpp/conformance-suite";
import { accountGrant } from "./vana-account-grant.ts";
import { ownerPageFor } from "./vana-account-routes.ts";
import type { OwnerPage, PageReview } from "./vana-ps-page.ts";

type Json = Record<string, unknown>;
type Fetch = typeof fetch;

const originOf = (url: string): string => new URL(url).origin;

/** Account's owner page in front of the server, or the case stops as "not run" naming the step. */
export function requireOwnerPage(baseUrl: string, step: string): OwnerPage {
  const page = ownerPageFor(baseUrl);
  if (!page) {
    throw stop.control(
      "account-entry.owner-page",
      `Vana Account's owner page in front of ${originOf(baseUrl)} (${step}); the kit does not open the owner's session itself in Account entry`
    );
  }
  return page;
}

/**
 * The review Account's page shows the owner for the client's request, left undecided: nothing is granted. The request is
 * pushed to Account, the page opens the server's session for it, and the review is the one the page received. Stops the
 * case as "not run" when the page shows no review, with what the page showed instead. `choice` is the owner's pick on the
 * page's own controls (for example the instance among several the source holds).
 */
export async function reviewThroughAccount(
  baseUrl: string,
  parameters: Json,
  step: string,
  choice?: AuthorizationOwnerChoice
): Promise<PageReview> {
  const page = requireOwnerPage(baseUrl, step);
  const opened = await page.open(parameters, choice);
  if (opened.kind !== "review") {
    throw stop.control("account-entry.owner-review", `${step}: ${opened.reason}`);
  }
  return opened.review;
}

export interface AccountCode {
  /** The code Account sent the app to its callback with; the step redeems it. */
  readonly code: string;
  /** The review the owner approved on Account's page. */
  readonly review: PageReview;
}

/**
 * The code an app gets when the owner approves its request on Account's page. The code is not redeemed here, so the step
 * keeps its own token request (its own clock readings around it, and the reply as the token endpoint gave it).
 */
export async function codeThroughAccount(
  baseUrl: string,
  http: Fetch,
  parameters: Json,
  verifier: string,
  step: string
): Promise<AccountCode> {
  const page = requireOwnerPage(baseUrl, step);
  const outcome = await accountGrant(
    { page, http, tokenEndpoint: `${baseUrl.replace(/\/$/u, "")}/pdpp/v1/token` },
    { server: baseUrl, parameters, verifier, redeem: false }
  );
  switch (outcome.kind) {
    case "granted":
      return { code: outcome.code, review: outcome.review };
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
      throw stop.control("account-entry.push", `${step}: ${outcome.reason}`);
  }
}
