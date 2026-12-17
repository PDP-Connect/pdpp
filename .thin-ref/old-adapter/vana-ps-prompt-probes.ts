// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// prompt=none sent to every real authorization entry point, with no owner session. For each entry point the kit sends the
// same request three ways: ordinary (twice, so the suite can see which members the server varies per transaction),
// with prompt=none, and with prompt=none plus a login_hint. Nothing is labelled: the suite compares the answers.
//
// Entry points: the Personal Server's own POST /pdpp/v1/authorize and GET /mcp/oauth/authorize, and, when the run has an
// Account, Account's pushed-request route and its front-channel page. No owner signs in: the page is requested with
// no cookie, and the pushed request and the Personal Server's session request are the client's own.

import type { TargetAdapter } from "@pdpp/conformance-suite";
import { SELECTION_FIXTURE } from "@pdpp/conformance-suite";
import { inAccountEntry } from "./vana-account-routes.ts";
import { AccountFlow } from "./vana-ltrp1.ts";
import { Flow, type PrivacyFixture, type VanaPrivacyConfig } from "./vana-ps-privacy.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;
type Probes = NonNullable<PrivacyFixture["promptProbes"]>;
type Probe = Probes[number];
type Transcript = Probe["promptNone"];
type Variant = "ordinary" | "none" | "hint";

const STATE = "synthetic-prompt-state";
const HINT = "synthetic-owner@example.invalid";

const headersOf = (response: Response): Record<string, string> =>
  Object.fromEntries([...response.headers].map(([name, value]) => [name.toLowerCase(), value]));

async function bodyOf(response: Response): Promise<unknown> {
  const raw = await response.clone().text().catch(() => "");
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

/**
 * The answer as the client saw it, naming the request the suite's recorder kept for it (method and the URL the answer
 * came from), so the suite reads the recorded exchange and not this account. A response with no URL names none.
 */
async function transcriptOf(response: Response, method: "GET" | "POST"): Promise<Transcript> {
  return {
    status: response.status,
    headers: headersOf(response),
    body: await bodyOf(response),
    requestState: STATE,
    transactionStates: [],
    ...(response.url ? { recorded: { method, url: response.url } } : {}),
  };
}

const parameters = (variant: Variant): Record<string, string> =>
  variant === "ordinary" ? {} : variant === "none" ? { prompt: "none" } : { prompt: "none", login_hint: HINT };

/** Two ordinary requests a second apart (a time header can then differ), then prompt=none, then prompt=none with a hint. */
async function entry(entryPoint: string, send: (variant: Variant) => Promise<Transcript | undefined>): Promise<Probe | undefined> {
  const first = await send("ordinary");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const second = await send("ordinary");
  const promptNone = await send("none");
  const promptNoneWithHint = await send("hint");
  return first && second && promptNone && promptNoneWithHint
    ? { entryPoint, control: [first, second], promptNone, promptNoneWithHint }
    : undefined;
}

function psAuthorize(config: VanaPrivacyConfig, http: Fetch) {
  // In Account entry the server's own POST /pdpp/v1/authorize is the route Account's page uses to open the owner's session,
  // not an entry point an app uses, and the kit sends no owner-session request of its own there: the probe is left out.
  if (inAccountEntry()) return Promise.resolve(undefined);
  return entry("Personal Server POST /pdpp/v1/authorize", async (variant) => {
    const opened = await new Flow(config, http).open(SELECTION_FIXTURE.stream, config.redirectUri, parameters(variant));
    return await transcriptOf(opened.response, "POST");
  });
}

/** The Personal Server's MCP OAuth front channel; absent where the deployment does not configure MCP OAuth. */
async function mcpAuthorize(config: VanaPrivacyConfig, http: Fetch): Promise<Probe | undefined> {
  const registered = await http(`${config.baseUrl}/mcp/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "prompt-probe", redirect_uris: [config.redirectUri] }),
  });
  const clientId = (await bodyOf(registered) as Json | null)?.client_id;
  if (registered.status !== 201 || typeof clientId !== "string") {
    return;
  }
  return await entry("Personal Server GET /mcp/oauth/authorize", async (variant) => {
    const query = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: config.redirectUri,
      state: STATE,
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      ...parameters(variant),
    });
    return await transcriptOf(
      await http(`${config.baseUrl}/mcp/oauth/authorize?${query.toString()}`, { redirect: "manual" }),
      "GET"
    );
  });
}

async function accountProbes(config: VanaPrivacyConfig, http: Fetch): Promise<Probe[]> {
  // No owner session is used, so the run's Account origin is enough; the owner's cookie is never sent.
  const origin = process.env.PDPP_VANA_ACCOUNT_URL;
  if (!origin) {
    return [];
  }
  const flow = new AccountFlow(new Flow(config, http), config, http, { origin, sessionCookie: "" }, { state: STATE });
  const par = await entry("Account POST /api/pdpp/par", async (variant) => {
    const pushed = await flow.push(SELECTION_FIXTURE.stream, config.redirectUri, parameters(variant));
    return await transcriptOf(pushed.response, "POST");
  });
  // The page is requested for a request pushed without any prompt member: only the page's query varies.
  const page = await entry("Account GET /pdpp/authorize", async (variant) => {
    const pushed = await flow.push(SELECTION_FIXTURE.stream);
    const requestUri = pushed.body.request_uri;
    return pushed.response.status === 201 && typeof requestUri === "string"
      ? await transcriptOf(await flow.authorizePage(requestUri, parameters(variant)), "GET")
      : undefined;
  });
  return [par, page].filter((probe): probe is Probe => probe !== undefined);
}

/** The probes the suite reads, or undefined when none could be taken. A failed entry point is left out, never labelled. */
export function vanaPromptProbes(config: VanaPrivacyConfig, http: Fetch = fetch): () => Promise<Probes | undefined> {
  const take = async (): Promise<Probes | undefined> => {
    const attempt = async (run: () => Promise<Probe | Probe[] | undefined>): Promise<Probe[]> => {
      try {
        const result = await run();
        return result === undefined ? [] : Array.isArray(result) ? result : [result];
      } catch {
        return [];
      }
    };
    const probes = [
      ...(await attempt(() => psAuthorize(config, http))),
      ...(await attempt(() => mcpAuthorize(config, http))),
      ...(await attempt(() => accountProbes(config, http))),
    ];
    return probes.length > 0 ? probes : undefined;
  };
  // Taken again for each case, like the rest of the privacy fixture: the answers a verdict rests on are recorded with the
  // case that reads them, not with whichever case asked first.
  return take;
}
