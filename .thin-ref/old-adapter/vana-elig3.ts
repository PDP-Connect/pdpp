// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A real instance handle of a second source the owner holds, for the records about ineligible instances (AS-53).
//
// The seed source is a second source the kit already declares and uses for its record fixtures. The handle is the one the
// owner's review publishes to the fixture client for a seed_records request: well formed, issued by the server, and the
// name of a live instance that is not an instance of any stream of the selection fixture's source. It is read from an
// ordinary owner authorize session that is left undecided (it grants nothing), like the selection fixture's own handle.

import { adapterStep, ProductAnswer } from "@pdpp/conformance-suite";
import { connectorOf } from "./vana-ps-owner.ts";
import { VANA_SEED_SOURCE_ID, VANA_SEED_STREAM } from "./vana-ps-seed-fixtures.ts";
import { reviewThroughAccount } from "./vana-account-owner-review.ts";
import { inAccountEntry } from "./vana-account-routes.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const PKCE_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

export interface OtherSourceInstanceInput {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly purposeCode: string;
  readonly ownerBearer: (sourceId: string) => Promise<string>;
  readonly http?: Fetch;
}

/** The client's handle for an instance of the seed source, or null when the owner holds none and none can be registered. */
export async function vanaOtherSourceInstance(input: OtherSourceInstanceInput): Promise<string | null> {
  const http = input.http ?? fetch;
  const base = input.baseUrl.replace(/\/$/u, "");
  const owner = await input.ownerBearer(VANA_SEED_SOURCE_ID);
  const headers = { authorization: `Bearer ${owner}`, "content-type": "application/json" };
  const listUrl = `${base}/pdpp/connections?source_id=${encodeURIComponent(VANA_SEED_SOURCE_ID)}`;
  const listed = await adapterStep("other-source.list", () => http(listUrl, { headers }), {
    request: { method: "GET", url: `${base}/pdpp/connections` },
  });
  const held = object(await listed.json().catch(() => undefined)).connections;
  // The connection the owner picks on Account's page when the source holds several (its choice step lists them by id).
  let picked: string | undefined = Array.isArray(held) ? text(object(held[0]).connection_id) : undefined;
  if (!(Array.isArray(held) && held.length > 0)) {
    // The owner holds no instance of the seed source yet: register one through the ordinary owner route.
    const id = `conn_${crypto.randomUUID()}`;
    picked = id;
    await adapterStep(
      "other-source.register",
      () =>
        http(`${base}/pdpp/connections/${id}`, {
          method: "PUT",
          headers,
          body: JSON.stringify({ source_id: VANA_SEED_SOURCE_ID, method_id: connectorOf(VANA_SEED_SOURCE_ID), label: "" }),
        }),
      { request: { method: "PUT", url: `${base}/pdpp/connections/{connection}` } }
    );
  }
  const request = {
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    code_challenge: PKCE_CHALLENGE,
    code_challenge_method: "S256",
    authorization_details: [
      {
        type: DATA_ACCESS_TYPE,
        source: { id: VANA_SEED_SOURCE_ID },
        purpose_code: input.purposeCode,
        access_mode: "continuous",
        streams: [{ name: VANA_SEED_STREAM, fields: ["id"] }],
      },
    ],
  };
  const body = inAccountEntry()
    ? // The app pushes the request to Account and Account's page opens the session; the review is the one the page was given.
      object(
        (
          await reviewThroughAccount(
            input.baseUrl,
            request,
            "a session for another source",
            picked ? { streams: { [VANA_SEED_STREAM]: { instanceIds: [picked] } } } : undefined
          )
        ).envelope
      )
    : await reviewOnServer(http, base, headers, request);
  // With one eligible instance the review names it (review.data.streams[].instance_ids). With several and none named in
  // the request, the server answers with the owner's choice step instead (`instance_choice_required[].candidates`, the
  // same handles the review would name), because omission is not fan-in (spec-core 6).
  const data = object(object(body.review).data);
  const [stream] = Array.isArray(data.streams) ? data.streams : [];
  const [reviewHandle] = Array.isArray(object(stream).instance_ids) ? (object(stream).instance_ids as unknown[]) : [];
  const [choice] = Array.isArray(body.instance_choice_required) ? body.instance_choice_required : [];
  const [candidate] = Array.isArray(object(choice).candidates) ? (object(choice).candidates as unknown[]) : [];
  const handle = reviewHandle ?? candidate;
  return typeof handle === "string" ? handle : null;
}

/** The owner's review of a request on the server's own routes (the default setup): open the session, read its review. */
async function reviewOnServer(http: Fetch, base: string, headers: Record<string, string>, request: Json): Promise<Json> {
  const authorizeUrl = `${base}/pdpp/v1/authorize`;
  const opened = await adapterStep(
    "other-source.authorize",
    () => http(authorizeUrl, { method: "POST", headers, body: JSON.stringify(request) }),
    { request: { method: "POST", url: authorizeUrl } }
  );
  const session = object(await opened.json().catch(() => undefined)).session_id;
  if (!(opened.status === 201 && typeof session === "string")) {
    throw new ProductAnswer("other-source.authorize", { status: opened.status, request: { method: "POST", url: authorizeUrl } });
  }
  const reviewUrl = `${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`;
  const reviewed = await adapterStep("other-source.review", () => http(reviewUrl, { headers }), {
    request: { method: "GET", url: `${base}/pdpp/v1/authorize/{session}/review` },
  });
  return object(await reviewed.json().catch(() => undefined));
}
