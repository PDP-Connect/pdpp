// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client's entry for a product that takes the client's request by push at its app and shows the owner a page for it:
// the suite, as the client, pushes the request through the kit's `pushedRequest` route, opens the consent entry the
// kit's `consentEntry` address names with no credential and without following a redirect, and reads what the product
// answered. The suite builds both requests and reads the reply itself, so the observation cannot be the product's or the
// kit's own report. The kit declares routes and addresses; it supplies no code.
//
// What is read is the authorization family's `clientEntry` (send the client's request, return the exact GET and its
// answer) and `realClientEntry` (a redacted capture of that answer: its surface, whether it repeats a value only the
// pushed request held, and the parameters of the next hop). `judgeRealClientEntry` decides, not this file.

import { createHash } from "node:crypto";
import { baseValues, type KitRun, validateKit } from "../kit/kit-config.ts";
import { type RealClientEntryCapture, entryParametersSha256 } from "../real-client-entry.ts";
import { expandAddress, kitFault } from "../kit/route-template.ts";
import { pushedStartUrl } from "./pushed-request.ts";

const MAX_ENTRY_BYTES = 256 * 1024;
/** Shortest value worth looking for: shorter strings occur in any page by chance. */
const MIN_SENTINEL = 6;
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

export interface SignedOutEntry {
  /** The client's request goes to the product's pushed-request route; the owner's entry is then opened as a signed-out GET. */
  readonly clientEntry: (request: Request) => Promise<{ readonly request: Request; readonly response: Response } | null>;
  /** The redacted capture of a reply `clientEntry` returned; null for any other response. */
  readonly realClientEntry: (response: Response) => Promise<readonly RealClientEntryCapture[] | null>;
}

interface Binding {
  readonly data: readonly string[];
  readonly parameters: readonly string[];
  readonly requestSha256: string;
}

function stringLeaves(value: unknown, into: string[] = [], depth = 0): string[] {
  if (depth > 8) return into;
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) stringLeaves(item, into, depth + 1);
  else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) stringLeaves(item, into, depth + 1);
  return into;
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/gu, " "));
  } catch {
    return text;
  }
}

/** Whether any of the values appears in the text as sent or percent-decoded. */
function repeats(text: string, values: readonly string[]): boolean {
  const both = `${text}\n${decoded(text)}`;
  return values.some((value) => both.includes(value));
}

/** The reply's body, read from a bounded clone: its digest and text, or null when it is longer than the bound. */
async function boundedBody(response: Response): Promise<{ sha: string; text: string } | null> {
  const digest = createHash("sha256");
  const decoder = new TextDecoder("utf-8");
  let text = "";
  let bytes = 0;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let ended = false;
  try {
    reader = response.clone().body?.getReader();
    if (reader) {
      for (;;) {
        // biome-ignore lint/performance/noAwaitInLoops: one sequential read of a bounded clone of a received reply.
        const read = await reader.read();
        if (read.done) {
          ended = true;
          break;
        }
        bytes += read.value.byteLength;
        if (bytes > MAX_ENTRY_BYTES) return null;
        digest.update(read.value);
        text += decoder.decode(read.value, { stream: true });
      }
    }
    return { sha: digest.digest("hex"), text: text + decoder.decode() };
  } catch {
    return null;
  } finally {
    if (reader && !ended) void reader.cancel().catch(() => undefined);
  }
}

/**
 * The kit's own sign-in redirect: the declared `ownerSignIn` address with one parameter, `next`, naming the declared
 * `consentEntry` page with a query. Anything else is not recognised as a sign-in.
 */
function signInContinuation(location: string | null, base: string, signIn: URL, entry: URL): { nextParameters: URLSearchParams; leftover: string } | null {
  const hop = location === null ? null : URL.parse(location, base);
  if (!hop || hop.origin !== signIn.origin || hop.pathname !== signIn.pathname || hop.hash) return null;
  const names = [...hop.searchParams.keys()];
  const nexts = hop.searchParams.getAll("next");
  if (nexts.length !== 1 || names.length !== 1) return null;
  const next = URL.parse(nexts[0] ?? "", entry.origin);
  if (!next || next.origin !== entry.origin || next.pathname !== entry.pathname || next.hash || next.search.length <= 1) return null;
  return { nextParameters: next.searchParams, leftover: `${hop.origin}${hop.pathname}` };
}

const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Build the client entry from the kit's declared routes and addresses. A kit that cannot be used is refused before anything is sent. */
export function signedOutEntry(run: KitRun, send: typeof fetch = fetch, wait: (milliseconds: number) => Promise<void> = sleep): SignedOutEntry {
  validateKit(run);
  const { addresses = {}, routes = {} } = run.parameters;
  const entryAddress = addresses.consentEntry;
  const signInAddress = addresses.ownerSignIn;
  if (!routes.pushedRequest || entryAddress === undefined || signInAddress === undefined) {
    throw kitFault("addresses", 'a signed-out client entry needs the "pushedRequest" route and the "consentEntry" and "ownerSignIn" addresses.');
  }
  const bindings = new WeakMap<Response, Binding>();
  const signIn = new URL(expandAddress(signInAddress, baseValues(run), run.secrets));

  return {
    async clientEntry(input) {
      // The client's own request: a GET at the advertised endpoint carrying the request in its query.
      const query = new URL(input.url).searchParams;
      const one = (name: string): string | null => {
        const values = query.getAll(name);
        return values.length === 1 && values[0] ? (values[0] as string) : null;
      };
      let details: unknown;
      try {
        details = JSON.parse(one("authorization_details") ?? "null");
      } catch {
        return null;
      }
      const clientId = one("client_id");
      const redirectUri = one("redirect_uri");
      const state = one("state");
      const challenge = one("code_challenge");
      if (!(clientId && redirectUri && state && challenge && one("response_type") === "code" && one("code_challenge_method") === "S256" && Array.isArray(details) && details.length)) {
        return null;
      }
      const start = await pushedStartUrl({
        authorizationDetails: details,
        authorizeUrl: input.url.split("?")[0] as string,
        clientId,
        codeChallenge: challenge,
        redirectUri,
        run,
        state,
        wait,
      });
      const request = new Request(start, { credentials: "omit", redirect: "manual" });
      const response = await send(request);
      const long = (values: readonly string[]) => [...new Set(values.filter((value) => value.length >= MIN_SENTINEL))];
      const data: string[] = [];
      for (const detail of details) {
        if (typeof detail !== "object" || detail === null) return null;
        // A detail's top-level type names the protocol, not the owner's data selection.
        for (const [name, value] of Object.entries(detail)) if (name !== "type") stringLeaves(value, data);
      }
      bindings.set(response, { data: long(data), parameters: long([redirectUri, state, challenge]), requestSha256: sha256(request.url) });
      return { request, response };
    },

    async realClientEntry(response) {
      const binding = bindings.get(response);
      if (!binding || response.status < 100 || response.status > 599) return null;
      const body = await boundedBody(response);
      if (!body) return null;
      const entry = new URL(expandAddress(entryAddress, { ...baseValues(run), clientId: "x", requestUri: "x" }, run.secrets));
      const location = response.headers.get("location");
      const redirect = response.status >= 300 && response.status < 400;
      const found = redirect ? signInContinuation(location, response.url, signIn, entry) : null;
      // What the signed-out reply may repeat is the continuation inside `next`; everything else of it is scanned.
      const outside = `${body.text}\n${found === null ? (location ?? "") : found.leftover}`;
      const exposure = (values: readonly string[]) => (repeats(outside, values) ? ("present" as const) : ("none" as const));
      return [
        {
          provenance: "independent-signed-out-client-entry",
          method: "GET",
          requestSha256: binding.requestSha256,
          status: response.status,
          responseSha256: body.sha,
          locationSha256: location === null ? null : sha256(location),
          // Only the declared sign-in redirect is named; a page or other markup cannot establish more by itself.
          surface: found !== null ? "sign-in-redirect" : response.status >= 400 ? "error-page" : "unrecognized",
          parametersExposure: exposure(binding.parameters),
          dataExposure: exposure(binding.data),
          continuation: found === null ? null : { mode: "next-hop", parametersSha256: entryParametersSha256(found.nextParameters) },
        },
      ];
    },
  };
}
