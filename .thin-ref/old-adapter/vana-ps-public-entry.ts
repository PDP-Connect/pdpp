// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `selectionFixture.publicEntry` (AS-52, public capability decision before owner entry).
//
// The client's ordinary request is pushed to Account (POST /api/pdpp/par, with no owner credential) and its
// authorization page is requested with no owner session (GET /pdpp/authorize), once with the owner's one connection
// present and once with it removed, through the owner routes `controls.setEligibility` uses (vana-ps-eligibility.ts).
// In the connected state the same two requests are made a second time, a second apart: the suite reads from that
// pair which members the server varies per request. This module records what Account answered, as it answered it;
// it labels no value and names no dependency the server consulted.
//
// Removing the connection erases the owner's records for the source; the removed state is left again through the
// same control (a new connection and the fixture reseeded) when the second answer has been read.

import { createHash, randomBytes } from "node:crypto";
import type { AuthorizationControls, SelectionFixture } from "@pdpp/conformance-suite";
import { SELECTION_FIXTURE } from "@pdpp/conformance-suite";

type Fetch = typeof fetch;
type PublicEntry = NonNullable<SelectionFixture["publicEntry"]>;
type Transcript = NonNullable<Awaited<ReturnType<PublicEntry>>>["preAuthentication"] extends readonly (infer T)[] | undefined ? T : never;

export interface PublicEntryConfig {
  readonly accountOrigin: string;
  readonly baseUrl: string;
  readonly clientId: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
}

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const STATE = "synthetic-public-entry-state";

async function transcriptOf(response: Response): Promise<Transcript> {
  const raw = await response.text();
  let body: unknown = raw;
  try {
    body = JSON.parse(raw);
  } catch {
    // A page body stays text.
  }
  return {
    status: response.status,
    headers: Object.fromEntries([...response.headers].map(([name, value]) => [name.toLowerCase(), value])),
    body,
    requestState: STATE,
    transactionStates: [],
  };
}

/** The client's request, then the authorization page for it, as Account answers them with no owner credential. */
async function entry(config: PublicEntryConfig, http: Fetch): Promise<Transcript[]> {
  const verifier = randomBytes(32).toString("base64url");
  const body = {
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    state: STATE,
    requests: [
      {
        source_id: SELECTION_FIXTURE.source,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        authorization_details: [
          {
            type: "https://pdpp.dev/data-access",
            source: { id: SELECTION_FIXTURE.source },
            purpose_code: config.purposeCode,
            access_mode: "continuous",
            streams: [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.floor] }],
          },
        ],
      },
    ],
  };
  let pushed: Response | undefined;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: Account limits pushes per minute; a limited push is waited out
    pushed = await http(`${config.accountOrigin}/api/pdpp/par`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (pushed.status !== 429) {
      break;
    }
    const wait = Number(pushed.headers.get("retry-after") ?? "5");
    await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(wait, 1), 65) * 1000));
  }
  if (!pushed) {
    return [];
  }
  const first = await transcriptOf(pushed);
  const requestUri = object(first.body).request_uri;
  if (typeof requestUri !== "string") {
    return [first];
  }
  const page = await http(
    `${config.accountOrigin}/pdpp/authorize?client_id=${encodeURIComponent(config.clientId)}&request_uri=${encodeURIComponent(requestUri)}`,
    { redirect: "manual" }
  );
  return [first, await transcriptOf(page)];
}

export function vanaPublicEntry(
  config: PublicEntryConfig,
  http: Fetch,
  setEligibility: NonNullable<AuthorizationControls["setEligibility"]>,
  ownerBearer: (source: string) => Promise<string>
): PublicEntry {
  return async (eligible) => {
    await setEligibility(eligible ? "eligible" : "no-instance");
    try {
      const bearer = await ownerBearer(SELECTION_FIXTURE.source);
      const listed = await http(
        `${config.baseUrl}/pdpp/connections?source_id=${encodeURIComponent(SELECTION_FIXTURE.source)}`,
        { headers: { authorization: `Bearer ${bearer}` } }
      );
      const rows = object(await listed.json().catch(() => undefined)).connections;
      const eligibleInstances = (Array.isArray(rows) ? rows : []).flatMap((row) => {
        const id = object(row).connection_id;
        return typeof id === "string" ? [id] : [];
      });
      const preAuthentication = await entry(config, http);
      let control: Transcript[] | undefined;
      if (eligible) {
        await new Promise((resolve) => setTimeout(resolve, 1100));
        control = await entry(config, http);
      }
      return { eligibleInstances, preAuthentication, ...(control ? { control } : {}) };
    } finally {
      if (!eligible) {
        // The removed state erased the owner's connection records; put them back through the same control.
        await setEligibility("eligible");
      }
    }
  };
}
