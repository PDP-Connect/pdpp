// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Account entry: an owner's decision made on Account's consent route (the route the page's own script calls) does not end
// the client's pushed request by itself. On the page, the script then asks Account's completion route for the redirect to
// the app (it carries the app's state, the issuer and Account's handoff). This asks for the same redirect, so the client's
// answer is Account's, not the server's raw approval.

import { keepOwnerDecisionReply, type OwnerDecisionReply } from "@pdpp/conformance-suite";

type Fetch = typeof fetch;

export interface AccountCompletion {
  /** Account's origin as the owner's browser reaches it (the host the page's own requests are made to). */
  readonly accountOrigin: string;
  readonly sessionCookie: string;
  /** The Personal Server's origin: the resource the app asked for. */
  readonly resource: string;
  readonly clientId: string;
  readonly requestUri: string;
  readonly sourceId: string;
}

/** Account names itself `localhost` to its own browser, and its completion route accepts only a request that says so. */
const browserOrigin = (origin: string): string => {
  const url = new URL(origin);
  url.hostname = "localhost";
  return url.origin;
};

/** Account's completion reply as it was sent, and the redirect it names (undefined when it names none). */
export interface AccountCompletionReply {
  readonly redirect: string | undefined;
  readonly reply: OwnerDecisionReply;
}

/** The reply Account's completion route gives for the owner's decision, and the redirect it names. */
export async function completeAtAccount(
  http: Fetch,
  completion: AccountCompletion,
  result: { readonly code: string } | { readonly error: "access_denied" }
): Promise<AccountCompletionReply> {
  const origin = browserOrigin(completion.accountOrigin);
  const response = await http(`${origin}/api/pdpp/par/complete`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      cookie: `vana_account_session=${completion.sessionCookie}`,
    },
    body: JSON.stringify({
      client_id: completion.clientId,
      request_uri: completion.requestUri,
      resource: completion.resource,
      results: [{ source_id: completion.sourceId, ...result }],
    }),
  });
  const raw = await response.clone().text().catch(() => "");
  const body = (() => {
    try {
      return JSON.parse(raw) as { redirect_to?: unknown };
    } catch {
      return undefined;
    }
  })();
  return {
    redirect: typeof body?.redirect_to === "string" ? body.redirect_to : undefined,
    reply: {
      source: "Account owner completion (POST /api/pdpp/par/complete)",
      status: response.status,
      body: raw,
      redirectMember: "redirect_to",
      ...(response.headers.get("content-type") === null ? {} : { contentType: response.headers.get("content-type") as string }),
    },
  };
}

/**
 * The client's answer to an owner decision made on Account's consent route: the 302 the route's answer became
 * (`redirect_uri`), carried through Account's completion. Any other answer (a refusal) is returned as it was.
 */
export async function throughAccountCompletion(
  http: Fetch,
  completion: AccountCompletion,
  decision: "approve" | "deny",
  answer: Response
): Promise<Response> {
  const location = answer.status === 302 ? answer.headers.get("location") : null;
  if (location === null) return answer;
  const code = new URL(location, completion.accountOrigin).searchParams.get("code");
  const result = decision === "approve" ? (code === null ? undefined : { code }) : { error: "access_denied" as const };
  if (result === undefined) return answer;
  const { redirect, reply } = await completeAtAccount(http, completion, result);
  // The redirect is the kit's hand-off to the case; what Account said is the reply it rests on.
  return redirect === undefined
    ? answer
    : keepOwnerDecisionReply(new Response(null, { status: 302, headers: { location: redirect } }), reply);
}
