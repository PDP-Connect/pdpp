// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Slice w5-intro: the separated-context captures the suite judges, read from the product's own introspection route.
//
// A separated resource server asks the authorization server what a bearer is by POSTing it to the RFC 7662 endpoint
// (POST /pdpp/v1/introspect, authenticated with an owner bearer; pdpp-auth.ts "/introspect"). Every capture here is that
// answer for a token this run obtained through the ordinary consent journey (authorize, review, approve, PKCE exchange).
// Nothing is built by the adapter in place of the product: the context is the product's body, the consent facts are what
// the owner's own review page and the launcher's declaration state, and the reads are the client's ordinary reads.
//
// Each optional capture (repeated consent, another client, another source, the frozen read) is taken on its own. A capture
// the product refuses is left out, so the case that needs it stays not run and names it; the first capture is required.

import type { SeparatedIntrospectionFixture } from "@pdpp/conformance-suite";
import { adapterStep, ProductAnswer } from "@pdpp/conformance-suite";
import { VANA_OPERATOR_CONNECTOR, VANA_OPERATOR_SOURCE_ID } from "./vana-ps-operator.ts";
import { mintOwnerToken } from "./vana-ps-owner.ts";
import type { VanaSeedKit } from "./vana-ps-seed-fixtures.ts";
import { VANA_SEED_SOURCE_ID, VANA_SEED_STREAM } from "./vana-ps-seed-fixtures.ts";
import { codeThroughAccount } from "./vana-account-owner-review.ts";
import { inAccountEntry } from "./vana-account-routes.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;
type Fixture = SeparatedIntrospectionFixture;
type Issuance = NonNullable<Fixture["client"]>;
type FrozenRead = NonNullable<Fixture["frozenRead"]>;
type Capture = Issuance["introspection"] & { readonly headers?: readonly (readonly [string, string])[] };

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const PKCE_VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";
const CONTRACT = "0.1";
/** What the launcher's boot declarations require of each stream (vanaSeedDeclaration, vanaOperatorDeclaration). */
const SEED_REQUIRED = ["id"] as const;
const OPERATOR_STREAM = "operator_mutable";
const OPERATOR_REQUIRED = ["id", "label"] as const;

export interface VanaW5IntroConfig {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly otherClientId?: string;
  readonly ownerBootstrapToken: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
  /** The deployment's own source, whose owner token gives a second source's subject. */
  readonly sourceId: string;
}

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

/** Where one owner connection of a declared source lives, and the facts its declaration states. */
interface Target {
  readonly fields: readonly string[];
  readonly instance: string;
  readonly owner: string;
  readonly required: readonly string[];
  readonly source: string;
  readonly stream: string;
}

/** One client grant as the journey gave it, with the exchanges it rests on. */
interface Issued {
  readonly capture: Issuance;
  readonly handle: string;
  readonly token: string;
  /**
   * The Unix expiry the token response states. The product stamps an expiry at the instant it issues, which no route
   * states back to a client; the client can only bound that instant by the server's own `Date` before and after the
   * exchange. The expiry is known only when both bounds name the same second; otherwise undefined, never a guess.
   */
  readonly expiry: number | undefined;
}

export function vanaW5IntroFixture(config: VanaW5IntroConfig, seed: VanaSeedKit, http: Fetch = fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");

  /** One request and the answer, as a recorded exchange. Header values are kept only for the headers a case reads. */
  const exchange = async (method: string, url: string, init: RequestInit): Promise<Capture & { readonly raw: Response }> => {
    const headerNames = Object.keys((init.headers ?? {}) as Record<string, string>);
    const response = await http(url, { ...init, method });
    const body = await response
      .clone()
      .json()
      .catch(() => undefined);
    return {
      body,
      headers: [...response.headers.entries()],
      raw: response,
      request: { method, url, headerNames },
      status: response.status,
    };
  };

  /** The product's introspection of `token`, asked by the owner bearer `asking`. */
  const introspect = async (asking: string, token: string): Promise<Capture> => {
    const { raw: _raw, ...answer } = await exchange("POST", `${base}/pdpp/v1/introspect`, {
      body: new URLSearchParams({ token }).toString(),
      headers: { authorization: `Bearer ${asking}`, "content-type": "application/x-www-form-urlencoded" },
    });
    return answer;
  };

  /** A fresh connection of a declared source, with the owner token that may introspect grants over it. */
  const open = async (source: string, connector: string, label: string): Promise<Target["instance"] | null> => {
    const owner = await mintOwnerToken(base, config.ownerBootstrapToken, source, http);
    if (!owner) {
      return null;
    }
    const id = `conn_${crypto.randomUUID()}`;
    const registered = await http(`${base}/pdpp/connections/${id}`, {
      body: JSON.stringify({ source_id: source, method_id: connector, label }),
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
      method: "PUT",
    });
    return registered.ok ? id : null;
  };

  /**
   * One client grant through the real journey. The facts a case compares the context with come from the owner's own
   * surfaces: the declaration version from the review page the owner approved, the floor from the launcher's declaration,
   * the stored instance from the connection the owner registered. The handle is the one the client's token response lists.
   */
  const issue = async (target: Target, clientId: string, internalSubject: string | undefined): Promise<Issued> => {
    const authorizeBody = {
      client_id: clientId,
      redirect_uri: config.redirectUri,
      code_challenge: await s256(PKCE_VERIFIER),
      code_challenge_method: "S256",
      client_display: { name: "pdpp-conformance-suite" },
      authorization_details: [
        {
          type: DATA_ACCESS_TYPE,
          source: { id: target.source },
          purpose_code: config.purposeCode,
          access_mode: "continuous",
          streams: [{ name: target.stream, fields: [...target.fields], instance_ids: [target.instance] }],
        },
      ],
    };
    let code: string | null;
    let revision: unknown;
    if (inAccountEntry()) {
      // The app pushes the request to Account, the owner approves on Account's page, and the app redeems the code below.
      const byAccount = await codeThroughAccount(base, http, authorizeBody, PKCE_VERIFIER, "a client grant for the introspection fixture");
      code = byAccount.code;
      const approved = byAccount.review.approvedEnvelope ?? byAccount.review.envelope;
      revision = object(object(approved.review).data).source_declaration_version;
      if (typeof revision !== "string") {
        throw new ProductAnswer("authorization.review", { request: { method: "GET", url: `${base}/pdpp/v1/authorize/{session}/review` } });
      }
    } else {
      const authorizeRequest = { method: "POST", url: `${base}/pdpp/v1/authorize` };
      const submitted = await adapterStep(
        "authorization.submit",
        async () =>
          http(authorizeRequest.url, {
            method: "POST",
            headers: { authorization: `Bearer ${target.owner}`, "content-type": "application/json" },
            body: JSON.stringify(authorizeBody),
          }),
        { request: authorizeRequest, accept: (status) => status === 201 }
      );
      const session = object(await submitted.json().catch(() => undefined)).session_id;
      if (typeof session !== "string") {
        throw new ProductAnswer("authorization.submit", { status: submitted.status, request: authorizeRequest });
      }
      const reviewRequest = { method: "GET", url: `${base}/pdpp/v1/authorize/{session}/review` };
      const reviewed = await adapterStep(
        "authorization.review",
        () =>
          http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`, {
            headers: { authorization: `Bearer ${target.owner}` },
          }),
        { request: reviewRequest }
      );
      const artifact = object(object(await reviewed.json().catch(() => undefined)).review);
      revision = object(artifact.data).source_declaration_version;
      if (typeof revision !== "string") {
        throw new ProductAnswer("authorization.review", { status: reviewed.status, request: reviewRequest });
      }
      const approveRequest = { method: "POST", url: `${base}/pdpp/v1/authorize/{session}/approve` };
      const approved = await adapterStep(
        "authorization.approve",
        () =>
          http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/approve`, {
            method: "POST",
            headers: { authorization: `Bearer ${target.owner}`, "content-type": "application/json" },
            body: JSON.stringify(typeof artifact.review_digest === "string" ? { review_digest: artifact.review_digest } : {}),
          }),
        { request: approveRequest }
      );
      const approval = object(await approved.json().catch(() => undefined));
      code = typeof approval.redirect_uri === "string" ? new URL(approval.redirect_uri).searchParams.get("code") : null;
      if (!code) {
        throw new ProductAnswer("authorization.approve", { status: approved.status, request: approveRequest });
      }
    }
    const tokenUrl = `${base}/pdpp/v1/token`;
    // The server's clock, read just before the exchange: the product issues the token no earlier than this second.
    const before = Date.parse(
      (await optional(() => http(`${base}/.well-known/oauth-authorization-server/pdpp/v1`)))?.headers.get("date") ?? ""
    );
    const exchanged = await exchange("POST", tokenUrl, {
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: config.redirectUri,
        code_verifier: PKCE_VERIFIER,
      }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    const { raw, ...tokenResult } = exchanged;
    const response = object(tokenResult.body);
    if (tokenResult.status !== 200 || typeof response.access_token !== "string") {
      throw new ProductAnswer("authorization.exchange", {
        status: tokenResult.status,
        body: tokenResult.body,
        request: { method: "POST", url: tokenUrl },
      });
    }
    const delivered = object(
      object(
        (Array.isArray(response.authorization_details) ? response.authorization_details : [])
          .map(object)
          .find(({ type }) => type === DATA_ACCESS_TYPE)
      ).grant
    );
    const [handle] = strings(
      (Array.isArray(delivered.streams) ? delivered.streams : []).map(object).find(({ name }) => name === target.stream)
        ?.instance_ids
    );
    if (!handle) {
      throw new ProductAnswer("authorization.exchange", { status: tokenResult.status, request: { method: "POST", url: tokenUrl } });
    }
    const introspection = await introspect(target.owner, response.access_token);
    const issuedAt = Date.parse(raw.headers.get("date") ?? "");
    return {
      capture: {
        approved: {
          clientId,
          ...(internalSubject ? { internalSubject } : {}),
          revision,
          sourceId: target.source,
          streams: [
            {
              instances: [{ handle, stored: target.instance }],
              name: target.stream,
              requiredFields: [...target.required],
            },
          ],
        },
        introspection,
        tokenResult,
      },
      expiry:
        Number.isFinite(issuedAt) &&
        Number.isFinite(before) &&
        Math.floor(before / 1000) === Math.floor(issuedAt / 1000) &&
        typeof response.expires_in === "number"
          ? Math.floor(issuedAt / 1000) + response.expires_in
          : undefined,
      handle,
      token: response.access_token,
    };
  };

  /** An optional capture: the product's refusal leaves it out, and the case that needs it names it. */
  const optional = async <T>(take: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await take();
    } catch {
      return;
    }
  };

  /** The client's own reads of the seeded records: the list, the detail, and a continuation. */
  const clientReads = async (
    client: Issued,
    control: Capture,
    rows: readonly { readonly id: string; readonly data: Json }[],
    internalSubject: string | undefined
  ): Promise<FrozenRead> => {
    const ids = rows.map(({ id }) => id);
    const headers = { authorization: `Bearer ${client.token}`, "pdpp-version": CONTRACT };
    const list = `${base}/v1/streams/${VANA_SEED_STREAM}/records`;
    const read = async (url: string) => {
      const { raw: _raw, ...answer } = await exchange("GET", url, { headers });
      return answer;
    };
    const first = await read(`${list}?limit=1`);
    const next = object(first.body).next_cursor;
    const detail = await read(`${list}/${encodeURIComponent(ids[0] ?? "")}?${new URLSearchParams({ instance_id: client.handle })}`);
    const later = typeof next === "string" ? await read(`${list}?${new URLSearchParams({ limit: "1", cursor: next })}`) : undefined;
    const full = await read(list);
    return {
      clientResults: [
        { surface: "record detail", result: detail },
        { surface: "page continuation", result: first },
        ...(later ? [{ surface: "page continuation" as const, result: later }] : []),
      ],
      control: { contract: CONTRACT, introspection: control, result: full, selection: { stream: VANA_SEED_STREAM } },
      ...(internalSubject ? { internalSubject } : {}),
      record: { data: rows[0]?.data ?? {}, id: ids[0] ?? "", instance: client.handle },
    };
  };

  const build = async (): Promise<Fixture | null> => {
    const seedOwner = await seed.sourceOwner();
    const instance = seedOwner ? await seed.openInstance(seedOwner, "Separated introspection fixture") : null;
    if (!(seedOwner && instance)) {
      return null;
    }
    // The owner's internal subject, as the deployment's own source owner token reports it when that token is introspected
    // by itself: a different token and exchange from the client grants it is compared with.
    const otherOwner = await mintOwnerToken(base, config.ownerBootstrapToken, config.sourceId, http);
    const ownerSubject = otherOwner ? object((await introspect(otherOwner, otherOwner)).body).subject_id : undefined;
    const internal = typeof ownerSubject === "string" && ownerSubject ? ownerSubject : undefined;
    const ids = ["sep-1", "sep-2"] as const;
    const rows = ids.map((id) => ({ id, data: { id, label: `Separated ${id}` } }));
    const stored = await seed.ingest(seedOwner, instance.id, rows);
    const seedTarget: Target = {
      fields: ["id", "label"],
      instance: instance.id,
      owner: seedOwner,
      required: SEED_REQUIRED,
      source: VANA_SEED_SOURCE_ID,
      stream: VANA_SEED_STREAM,
    };
    const client = await issue(seedTarget, config.clientId, internal);
    const repeatedClient = await optional(() => issue(seedTarget, config.clientId, internal));
    const otherClient = config.otherClientId ? await optional(() => issue(seedTarget, config.otherClientId as string, internal)) : undefined;
    let operatorOwner: string | undefined;
    const otherSource = await optional(async () => {
      const operator = await mintOwnerToken(base, config.ownerBootstrapToken, VANA_OPERATOR_SOURCE_ID, http);
      const connection = await open(VANA_OPERATOR_SOURCE_ID, VANA_OPERATOR_CONNECTOR, "Separated introspection other source");
      if (!(operator && connection)) {
        throw new ProductAnswer("authorization.submit", {});
      }
      operatorOwner = operator;
      return issue(
        {
          fields: [...OPERATOR_REQUIRED],
          instance: connection,
          owner: operator,
          required: OPERATOR_REQUIRED,
          source: VANA_OPERATOR_SOURCE_ID,
          stream: OPERATOR_STREAM,
        },
        config.clientId,
        internal
      );
    });
    const ownerContext = await introspect(seedOwner, seedOwner);
    // Owner tokens are issued per source, so the owner's connections in a second source are read through that source's own
    // owner token, after its connection exists. Both answers are the product's own; the case compares them.
    const otherSourceOwner = operatorOwner ? await optional(() => introspect(operatorOwner as string, operatorOwner as string)) : undefined;
    const frozenRead = stored ? await optional(async () => clientReads(client, await introspect(seedOwner, client.token), rows, internal)) : undefined;
    return {
      client: client.capture,
      ...(frozenRead ? { frozenRead } : {}),
      ...(otherClient ? { otherClient: otherClient.capture } : {}),
      ...(otherSource ? { otherSource: otherSource.capture } : {}),
      ...(typeof ownerSubject === "string" && ownerSubject
        ? {
            owner: {
              bindings: [],
              introspection: ownerContext,
              ...(otherSourceOwner ? { otherSourceOwner } : {}),
              subject: ownerSubject,
            },
          }
        : {}),
      ...(repeatedClient ? { repeatedClient: repeatedClient.capture } : {}),
      ...(client.expiry === undefined ? {} : { tokenExpiry: client.expiry }),
    };
  };

  let taken: Promise<Fixture | null> | undefined;
  return (): Promise<Fixture | null> => {
    taken ??= build();
    return taken;
  };
}
