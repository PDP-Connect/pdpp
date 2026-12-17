// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The recipient terms that apply to the selection fixture client's next request (Core 1274), read before consent.
//
// The Personal Server keeps no standing recipient terms: `standingTermsFor` is declared in
// packages/core/src/pdpp-http/pdpp-auth.ts but no server wires it. Core 1274 then resolves purpose and retention from the
// current request, and the server names that authority with a fixed id and the source declaration revision in force
// (packages/core/src/pdpp/commitments.ts, REQUEST_TERMS_ID and resolveCommitments). The revision is read here from the
// owner's own review of a fresh, undecided session, never from retained consent evidence, so the case compares two
// independent answers. The probe session grants nothing and expires on its own, as the seed probe does
// (vana-ps-selection.ts).

import { SELECTION_FIXTURE as FIXTURE } from "@pdpp/conformance-suite";
import { inAccountEntry, refuseKitOwnerSession, reviewThroughAccount } from "./vana-account-routes.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

/** The Personal Server's id for terms that come from the request itself (packages/core/src/pdpp/commitments.ts). */
export const VANA_REQUEST_TERMS_ID = "urn:pdpp:recipient-terms:selection-request";

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const PKCE_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

function object(value: unknown): Json {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

export function vanaRecipientAuthority(input: {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly purposeCode: string;
  readonly ownerBearer: (sourceId: string) => Promise<string>;
  readonly http?: Fetch;
}): () => Promise<{ readonly id: string; readonly version: string } | null> {
  const http = input.http ?? fetch;
  return async () => {
    if (inAccountEntry()) {
      // Account entry: the revision in force is read from the review Account's page reads from the server for this request.
      const { data } = await reviewThroughAccount(
        input.baseUrl,
        {
          client_id: input.clientId,
          redirect_uri: input.redirectUri,
          code_challenge: PKCE_CHALLENGE,
          code_challenge_method: "S256",
          authorization_details: [
            {
              type: DATA_ACCESS_TYPE,
              source: { id: FIXTURE.source },
              purpose_code: input.purposeCode,
              access_mode: "continuous",
              streams: [{ name: FIXTURE.stream, fields: [FIXTURE.floor] }],
            },
          ],
        },
        "an owner review read for the recipient terms"
      );
      const version = data.source_declaration_version;
      return typeof version === "string" && version.length > 0 ? { id: VANA_REQUEST_TERMS_ID, version } : null;
    }
    refuseKitOwnerSession("an owner review read for the recipient terms");
    try {
      const owner = await input.ownerBearer(FIXTURE.source);
      const headers = { authorization: `Bearer ${owner}`, "content-type": "application/json" };
      const opened = await http(`${input.baseUrl}/pdpp/v1/authorize`, {
        method: "POST",
        headers,
        redirect: "manual",
        body: JSON.stringify({
          client_id: input.clientId,
          redirect_uri: input.redirectUri,
          code_challenge: PKCE_CHALLENGE,
          code_challenge_method: "S256",
          authorization_details: [
            {
              type: DATA_ACCESS_TYPE,
              source: { id: FIXTURE.source },
              purpose_code: input.purposeCode,
              access_mode: "continuous",
              streams: [{ name: FIXTURE.stream, fields: [FIXTURE.floor] }],
            },
          ],
        }),
      });
      const session = object(await opened.json().catch(() => undefined)).session_id;
      if (!(opened.status === 201 && typeof session === "string")) return null;
      const reviewed = await http(`${input.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`, {
        headers,
        redirect: "manual",
      });
      const version = object(object(object(await reviewed.json().catch(() => undefined)).review).data)
        .source_declaration_version;
      return reviewed.status === 200 && typeof version === "string" && version.length > 0
        ? { id: VANA_REQUEST_TERMS_ID, version }
        : null;
    } catch {
      // Setup evidence only: a failed read leaves the case Not run naming the input.
      return null;
    }
  };
}
