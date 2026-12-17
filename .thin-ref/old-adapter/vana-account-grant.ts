/**
 * One grant the way a deployed Vana client gets it: the client pushes its request to Vana Account, the owner's step
 * happens on Account's own page (headless browser, Account's test signer with the server's owner wallet, the Account
 * session scripts/vana-account.sh wrote), Account completes the pushed request and sends the browser to the client's
 * callback, and the client redeems the code at the Personal Server's token endpoint.
 *
 * Nothing here plays the owner's POST /pdpp/v1/authorize at the server. When Account cannot be used for a request,
 * the outcome is `unreachable` and the caller reports the record as not run (a harness input), never as a pass and
 * never by falling back to the server's owner-session route.
 *
 * Which server issues the grant: Account's page sends x-personal-server-origin for the server Account resolves for the
 * owner through the Gateway, so the issuing server is fixed by the OwnerPage the caller passes (its
 * personalServerOrigin). A disposable server gets its own OwnerPage from its nested adapter when the case is in
 * DISPOSABLE_HOSTED_ACCOUNT_CASES (vana-ps-disposable.ts), which lists that server alone at the Gateway fake while the
 * case runs. `input.server` names the server the caller means; a page fronting another server is `unreachable`.
 *
 * Shared by the token family (n-lifekit), the fixture grant issuer (n-separated) and the authorization family.
 */
import type { AuthorizationOwnerChoice } from "@pdpp/conformance-suite";
import { recordOwnerAction } from "./vana-owner-action-path.ts";
import type { OwnerPage, PageDecision, PageOutcome, PageRefusal, PageReview } from "./vana-ps-page.ts";

type Json = Record<string, unknown>;
type Fetch = typeof fetch;

export interface AccountGrantDeps {
  /** The OwnerPage fronting the issuing server (config.page of that server's adapter). It serialises pushes. */
  readonly page: OwnerPage;
  readonly http: Fetch;
  /** The issuing server's token endpoint, as its metadata names it. */
  readonly tokenEndpoint: string;
}

export interface AccountGrantInput {
  /** The issuing Personal Server's origin. Must be the origin deps.page fronts. */
  readonly server: string;
  /**
   * The authorization request as a client sends it: client_id, redirect_uri, state, code_challenge (S256), one
   * authorization_details entry naming source.id, optional client_display and ui_locales. Same shape as
   * OwnerPage.open / pushedRequestFrom (vana-ps-page.ts:394); Account's PAR takes one detail per source.
   * With `requestUri`, only client_id and redirect_uri are read.
   */
  readonly parameters: Json;
  /**
   * A request the client already pushed to Account (Account's request_uri). Given: no second push; the owner's step
   * starts at Account's /pdpp/authorize for it. Absent: the helper pushes `parameters` to Account first.
   */
  readonly requestUri?: string;
  /** The PKCE verifier behind the request's code_challenge; used only when the code is redeemed. */
  readonly verifier: string;
  /** The owner's choice on Account's page (narrowing, instance picks). Omitted: approve what the page shows. */
  readonly choice?: AuthorizationOwnerChoice;
  /** The owner's decision on the page. Default "approve". */
  readonly decision?: "approve" | "decline";
  /** Redeem the code at the token endpoint. Default true. */
  readonly redeem?: boolean;
}

export type AccountGrantOutcome =
  /** Approved on Account's page; Account sent the browser to the callback with a code; redeemed when asked. */
  | {
      readonly kind: "granted";
      readonly callback: string;
      readonly code: string;
      readonly review: PageReview;
      /** The token endpoint's answer, as given (absent when redeem is false). */
      readonly token?: { readonly response: Response; readonly body: Json };
      readonly accessToken?: string;
      readonly refreshToken?: string;
      /** The grant named by the approval, when the page's completion matched the callback (PageReview.completedGrantId). */
      readonly grantId?: string;
    }
  /** Declined on Account's page, or approved and sent back with an error: the callback Account built. */
  | { readonly kind: "declined"; readonly callback: string; readonly error: string | null; readonly review: PageReview }
  /** The product answered and no grant resulted: the page or the server refused. This is the product's answer. */
  | { readonly kind: "answered"; readonly decision: PageDecision; readonly review: PageReview }
  /** Account could not be used for this request (push refused, page not reachable, choice not offered, wrong server). */
  | {
      readonly kind: "unreachable";
      readonly reason: string;
      readonly pushRefusal?: { readonly status: number; readonly errorCode?: string; readonly body?: Json };
      /** What the page showed instead of a review: the product's answer as the page received it (the server's refusal). */
      readonly refusal?: PageRefusal;
    };

/** Push to Account (or start from the client's own push), complete the owner's step in Account, return the grant. */
export async function accountGrant(deps: AccountGrantDeps, input: AccountGrantInput): Promise<AccountGrantOutcome> {
  const fronted = deps.page.personalServerOrigin;
  if (originOf(input.server) !== fronted) {
    return {
      kind: "unreachable",
      reason: `the Account page fronts ${fronted}, not ${input.server}: pass the OwnerPage of that server's own adapter`,
    };
  }
  recordOwnerAction({ action: "approve-grant", path: "screen", route: "Account's authorize page", site: "vana-account-grant.accountGrant" });
  const opened: PageOutcome =
    input.requestUri === undefined
      ? await deps.page.open(input.parameters, input.choice)
      : await deps.page.openPushed(input.requestUri, input.parameters, input.choice);
  if (opened.kind === "unreachable") {
    return {
      kind: "unreachable",
      reason: opened.reason,
      ...(opened.pushRefusal ? { pushRefusal: opened.pushRefusal } : {}),
      ...(opened.refusal ? { refusal: opened.refusal } : {}),
    };
  }
  const { review } = opened;
  const decision = await review.decide(input.decision ?? "approve");
  if (decision.kind !== "redirect") {
    return { kind: "answered", decision, review };
  }
  const callback = decision.location;
  const code = new URL(callback).searchParams.get("code");
  if (!code) {
    return { kind: "declined", callback, error: new URL(callback).searchParams.get("error"), review };
  }
  const grantId = review.completedGrantId;
  if (input.redeem === false) {
    return { kind: "granted", callback, code, review, ...(grantId ? { grantId } : {}) };
  }
  const response = await deps.http(deps.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: String(input.parameters.client_id),
      redirect_uri: String(input.parameters.redirect_uri),
      code_verifier: input.verifier,
    }).toString(),
  });
  const body = ((await response
    .clone()
    .json()
    .catch(() => ({}))) ?? {}) as Json;
  return {
    kind: "granted",
    callback,
    code,
    review,
    token: { response, body },
    ...(typeof body.access_token === "string" ? { accessToken: body.access_token } : {}),
    ...(typeof body.refresh_token === "string" ? { refreshToken: body.refresh_token } : {}),
    ...(grantId ? { grantId } : {}),
  };
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}
