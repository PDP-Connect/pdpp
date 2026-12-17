// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { DECLARATION_SELECTION_FIXTURE as SEEDS, SELECTION_FIXTURE as FIXTURE, stop } from "@pdpp/conformance-suite";
import { mintOwnerToken } from "./vana-ps-owner.ts";
import { inAccountEntry, refuseKitOwnerSession, reviewThroughAccount } from "./vana-account-routes.ts";

type Json = Record<string, unknown>;

export interface DeclarationReaderConfig {
  readonly baseUrl: string;
  readonly http: typeof fetch;
  readonly ownerBootstrapToken: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly purposeCode: string;
}

const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;

const VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";

async function challenge(): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER));
  return Buffer.from(digest).toString("base64url");
}

async function ownerRead(config: DeclarationReaderConfig, source: string) {
  const owner = await mintOwnerToken(config.baseUrl, config.ownerBootstrapToken, source, config.http);
  if (!owner) {
    throw stop.control("declarations.read", "An owner token for the fixture source");
  }
  const headers = { authorization: `Bearer ${owner}` };
  const metadata = async (name: string): Promise<Json> => {
    const response = await config.http(`${config.baseUrl}/v1/streams/${encodeURIComponent(name)}`, { headers });
    const body = response.status === 200 ? object(await response.json().catch(() => undefined)) : undefined;
    if (body?.object !== "stream_metadata" || body.name !== name) {
      throw stop.control("declarations.read", `Owner stream metadata for ${name} (GET /v1/streams/${name} answered ${response.status})`);
    }
    return body;
  };
  /** The source kind and revision of the declaration the Authorization Server holds, from an owner review that is never approved. */
  const review = async (): Promise<{ kind?: string; version?: string; answered?: string }> => {
    const request = async (): Promise<Json> => ({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      code_challenge: await challenge(),
      code_challenge_method: "S256",
      authorization_details: [
        {
          type: "https://pdpp.dev/data-access",
          source: { id: source },
          purpose_code: config.purposeCode,
          access_mode: "continuous",
          streams: [{ name: FIXTURE.stream, fields: [FIXTURE.floor] }],
        },
      ],
    });
    if (inAccountEntry()) {
      // Account entry: the request is pushed to Account and the review is the one Account's page reads from the server.
      const { data } = await reviewThroughAccount(config.baseUrl, await request(), "an owner review read to learn the declaration's kind");
      const kind = object(data.source)?.kind;
      const version = data.source_declaration_version;
      return {
        answered: "Account's page review",
        ...(typeof kind === "string" ? { kind } : {}),
        ...(typeof version === "string" ? { version } : {}),
      };
    }
    refuseKitOwnerSession("an owner review read to learn the declaration's kind");
    const opened = await config.http(`${config.baseUrl}/pdpp/v1/authorize`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        code_challenge: await challenge(),
        code_challenge_method: "S256",
        authorization_details: [
          {
            type: "https://pdpp.dev/data-access",
            source: { id: source },
            purpose_code: config.purposeCode,
            access_mode: "continuous",
            streams: [{ name: FIXTURE.stream, fields: [FIXTURE.floor] }],
          },
        ],
      }),
    });
    const openedBody = object(await opened.json().catch(() => undefined));
    const session = openedBody?.session_id;
    if (opened.status !== 201 || typeof session !== "string") {
      return { answered: `authorize ${opened.status} ${JSON.stringify(object(openedBody?.error)?.code ?? openedBody?.error)}` };
    }
    const reviewed = await config.http(`${config.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`, { headers });
    const data = object(object(object(await reviewed.json().catch(() => undefined))?.review)?.data);
    const kind = object(data?.source)?.kind;
    const version = data?.source_declaration_version;
    return {
      answered: `authorize ${opened.status}, review ${reviewed.status}`,
      ...(typeof kind === "string" ? { kind } : {}),
      ...(typeof version === "string" ? { version } : {}),
    };
  };
  return { metadata, review };
}

/**
 * What the product serves for a declaration of the fixture source, from its own owner routes: the stream metadata
 * (GET /v1/streams/:stream) for views, and the owner review of a session opened and never approved for the source
 * kind and the revision the Authorization Server holds. Nothing here is the launcher's own copy.
 *
 * The Resource Server builds its stream metadata once at boot, so after a republish the metadata can still show an
 * earlier revision's views, and a source it did not boot with has none. The reader reports exactly what was served;
 * the case compares it with what it submitted. `declaration_version` comes only from the review.
 */
export function vanaDeclarationReader(config: DeclarationReaderConfig) {
  return async (source: string, _revision: string): Promise<unknown> => {
    if (source !== FIXTURE.source) {
      // The Resource Server builds its stream declarations once, from the declarations it booted with
      // (packages/server/src/pdpp/records-bootstrap.ts: `sources` is built from options.declarations at boot). A
      // declaration admitted later for another source is accepted (200) but has no served streams until restart, and
      // the launcher has no restart control. Report that as served: no streams for this source, no views. The case
      // compares this with what it submitted, so the admitted view is not retained on readback.
      return { source: { id: source }, streams: [] };
    }
    const read = await ownerRead(config, source);
    const metadata = await read.metadata(FIXTURE.stream);
    const { kind, version, answered } = await read.review();
    if (kind === undefined || version === undefined) {
      throw stop.control("declarations.read", `An owner review of the fixture source that names its source kind and declaration revision (${answered})`);
    }
    return {
      source: { id: source, kind },
      declaration_version: version,
      streams: [{ name: FIXTURE.stream, views: metadata.views ?? [] }],
    };
  };
}

/**
 * The retained declaration of the fixture source for the two streams AS-51 binds, read from owner stream metadata
 * (primary key, schema.required) and the review's revision. Null when a stream is not served.
 */
export function vanaTwoStreamFloorReader(config: DeclarationReaderConfig) {
  return async () => {
    const read = await ownerRead(config, FIXTURE.source);
    const strings = (value: unknown): string[] =>
      Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
    const streams = [];
    for (const name of [FIXTURE.stream, SEEDS.fieldFloor.stream]) {
      // biome-ignore lint/performance/noAwaitInLoops: two ordered reads
      const metadata = await read.metadata(name);
      streams.push({
        name,
        primaryKey: strings(metadata.primary_key),
        required: strings(object(metadata.schema)?.required),
      });
    }
    const { version, answered } = await read.review();
    if (version === undefined) {
      throw stop.control("declarations.read", `An owner review of the fixture source that names its declaration revision (${answered})`);
    }
    return { source: FIXTURE.source, revision: version, streams };
  };
}
