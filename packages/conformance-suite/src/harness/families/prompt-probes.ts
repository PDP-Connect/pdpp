// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `authorizationPrivacyFixture.promptProbes` for a product that takes the client's request by push: what each entry point
// answers to `prompt=none` with no owner signed in, beside two identical ordinary requests. The suite is an ordinary OAuth
// client here: it posts the standard form (RFC 9126) to the endpoint the server's metadata publishes, and opens the consent
// address the kit names. It needs no product route and records what came back; the case (AS-52) decides.

import { createHash, randomBytes } from "node:crypto";
import type { AuthorizationPrivacyFixture, AuthorizationPrivacyTranscript } from "../adapter.ts";
import { pushedEndpointOf } from "../authorization-origins.ts";

type Probes = NonNullable<AuthorizationPrivacyFixture["promptProbes"]>;
type Extra = Readonly<Record<string, string>>;

/** What each probe adds to the ordinary request. The hint is an address no account has: it names an owner, it never proves one. */
export const PROBE_ADDS = {
  promptNone: { prompt: "none" },
  promptNoneWithHint: { prompt: "none", login_hint: "owner@conformance.invalid" },
} as const;
/** Between the two ordinary requests, so a header that counts seconds shows that it varies. */
const SECOND_APART_MS = 1_100;

export interface PromptProbeParts {
  readonly bases: Readonly<Record<string, string>>;
  readonly client: { readonly id: string; readonly redirectUri: string };
  readonly details: readonly unknown[];
  /** The address the owner opens a pushed request at. */
  readonly entryOf: (requestUri: string) => string;
  readonly send?: typeof fetch;
  readonly wait?: (milliseconds: number) => Promise<void>;
}

/** Ask one entry point in the case's order: two ordinary requests, `prompt=none`, and `prompt=none` with a hint. */
async function probe(
  entryPoint: string,
  ask: (extra: Extra) => Promise<AuthorizationPrivacyTranscript | undefined>,
  wait: (milliseconds: number) => Promise<void>
): Promise<Probes[number] | undefined> {
  const first = await ask({});
  await wait(SECOND_APART_MS);
  const second = await ask({});
  const promptNone = await ask(PROBE_ADDS.promptNone);
  const promptNoneWithHint = await ask(PROBE_ADDS.promptNoneWithHint);
  return first && second && promptNone && promptNoneWithHint ? { control: [first, second], entryPoint, promptNone, promptNoneWithHint } : undefined;
}

/** The probes, or undefined when the server publishes no pushed endpoint or does not accept the ordinary request there. */
export async function promptProbesOf(parts: PromptProbeParts): Promise<Probes | undefined> {
  const endpoint = await pushedEndpointOf(parts.bases);
  if (endpoint === undefined) return undefined;
  const send = parts.send ?? fetch;
  const wait = parts.wait ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const state = randomBytes(12).toString("base64url");
  const read = async (url: string, init: RequestInit): Promise<AuthorizationPrivacyTranscript> => {
    const reply = await send(url, { ...init, credentials: "omit", redirect: "manual" });
    const text = await reply.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // A page stays text, as the product sent it.
    }
    return {
      body,
      headers: Object.fromEntries([...reply.headers].map(([name, value]) => [name.toLowerCase(), value])),
      recorded: { method: init.method ?? "GET", url },
      requestState: state,
      status: reply.status,
      transactionStates: [],
    };
  };
  const push = (extra: Extra) =>
    read(endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        authorization_details: JSON.stringify(parts.details),
        client_id: parts.client.id,
        code_challenge: createHash("sha256").update(randomBytes(32).toString("base64url")).digest("base64url"),
        code_challenge_method: "S256",
        redirect_uri: parts.client.redirectUri,
        response_type: "code",
        state,
        ...extra,
      }).toString(),
    });
  const requestUriOf = (answer: AuthorizationPrivacyTranscript): string | undefined => {
    const uri = answer.status === 201 && typeof answer.body === "object" && answer.body !== null ? (answer.body as Record<string, unknown>).request_uri : undefined;
    return typeof uri === "string" ? uri : undefined;
  };
  // Each page is opened on its own ordinary push, so one opening cannot use up another's request.
  const open = async (extra: Extra) => {
    const requestUri = requestUriOf(await push({}));
    if (requestUri === undefined) return undefined;
    const url = new URL(parts.entryOf(requestUri));
    for (const [name, value] of Object.entries(extra)) url.searchParams.set(name, value);
    return await read(url.href, { method: "GET" });
  };
  const pushed = await probe("pushed authorization request endpoint", push, wait);
  if (pushed === undefined || !pushed.control.every((answer) => requestUriOf(answer) !== undefined)) return undefined;
  const opened = await probe("authorization page", open, wait);
  return opened && [pushed, opened];
}
