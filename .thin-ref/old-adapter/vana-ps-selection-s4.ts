// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two members the legacy cases ask for that the selection and seed fixtures did not supply:
//
//   selectionFixture.minimumRefusal   (AS-30)  the refusal an owner's choice gets when it cannot meet the
//                                              client's minimum, read as the client sees it.
//   projectionMeaningFixture          (RS-26b) one record whose `amount` means something only with its `unit`,
//                                              and a whole and a restricted grant over it.
//
// Both go through the server's ordinary routes. Neither answers for the product: a refusal that carries a
// private identifier, or a read that returns the amount without its unit, is the product's answer.

import {
  adapterStep,
  SELECTION_FIXTURE as FIXTURE,
  ProductAnswer,
} from "@pdpp/conformance-suite";
import type {
  OwnerSelection,
  OwnerSelectionResult,
  ProjectionMeaningFixture,
  SelectionFixture,
  SelectionSubmission,
} from "@pdpp/conformance-suite";
import { grantThroughAccount, inAccountEntry } from "./vana-account-routes.ts";
import { connectorOf, mintOwnerToken, writeQuery } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;
/** The submission the kit returns: the suite's members plus `chooseRouted` (vana-ps-families.ts), which the suite type does not name. */
type RoutedSubmission = SelectionSubmission & {
  readonly chooseRouted?: (choice?: OwnerSelection) => Promise<OwnerSelectionResult | null>;
};

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const PURPOSE_CODE = "https://pdpp.dev/purpose/personalization";

// ---------------------------------------------------------------------------------------------------------------
// AS-30: a refused minimum

/**
 * The request the suite's own `both` selection sends: the main stream required with a minimum (field `title`,
 * 2026-01-10 up to 2026-01-21), and the optional stream beside it.
 *
 * The page cannot decline a required stream, and it locks the minimum field. What it does offer is the owner's
 * time-bound control on the required stream. The owner narrows that stream to 2026-01-01 up to 2026-01-05, which
 * holds none of the minimum window, so the minimum cannot be met and the server refuses the approval.
 */
const MINIMUM_NARROWED_WINDOW = { since: "2026-01-01", until: "2026-01-05" } as const;
const MINIMUM_REQUEST = {
  type: DATA_ACCESS_TYPE,
  source: { id: FIXTURE.source },
  access_mode: "continuous",
  purpose_code: PURPOSE_CODE,
  purpose_description: "Organize the selected synthetic records into a reading list.",
  retention: { max_duration: "P30D", on_expiry: "delete" },
  streams: [
    {
      name: FIXTURE.stream,
      fields: [FIXTURE.minimum, FIXTURE.removable],
      time_range: { since: "2026-01-01", until: "2026-02-01" },
      minimum: { fields: [FIXTURE.minimum], time_range: { since: "2026-01-10", until: "2026-01-21" } },
      necessity: "required",
    },
    { name: FIXTURE.optional, fields: [FIXTURE.floor] },
  ],
} as const;

/**
 * Add `minimumRefusal` to the selection fixture. The four identifiers are held by the server and are in neither
 * the request nor the approved terms: the deployment's own source (the request names the fixture source), the
 * fixture's one instance handle (the request names no instance), the seeded record's key (the request names no
 * record) and the declared field the request does not name.
 */
export function withMinimumRefusal(
  fixture: () => Promise<SelectionFixture | null>,
  deployment: { readonly sourceId: string }
): () => Promise<SelectionFixture | null> {
  return async () => {
    const base = await fixture();
    if (!base) {
      return null;
    }
    return {
      ...base,
      minimumRefusal: {
        unapproved: {
          source: deployment.sourceId,
          instance: base.instanceId,
          record: "r1",
          field: FIXTURE.outside,
        },
        capture: async () => {
          const staged = await base.submit([MINIMUM_REQUEST]);
          // The page's own min/max bounds keep the owner from narrowing below the minimum, so this choice is one the page
          // cannot offer. It goes to the server's JSON owner route (chooseRouted), and the server's answer decides it.
          const routed = (staged as RoutedSubmission | null)?.chooseRouted;
          if (!routed) {
            return null;
          }
          const chosen = await routed({
            streams: [
              { name: FIXTURE.optional, fields: [FIXTURE.floor] },
              { name: FIXTURE.stream, timeRange: MINIMUM_NARROWED_WINDOW },
            ],
          });
          if (!chosen) {
            return null;
          }
          const decision = "refusal" in chosen ? chosen.refusal : await chosen.review.approve();
          const body = decision?.outcome.body;
          // The descriptions are read from the refusal's own body. A refusal that arrives only as a redirect carries
          // none this hook can read, so the case reads Not run rather than an empty list standing for "none".
          if (!decision || typeof body !== "object" || body === null) {
            return null;
          }
          const description = (body as { error_description?: unknown }).error_description;
          return {
            outcome: decision.outcome,
            descriptions: typeof description === "string" ? [description] : [],
          };
        },
      },
    };
  };
}

// ---------------------------------------------------------------------------------------------------------------
// RS-26b: an amount whose meaning needs its unit

/** The stream of the seed source whose `amount` is meaningful only with `unit`. */
export const VANA_PROJECTION_MEANING_STREAM = "seed_priced";

/** The stream declaration the seed source adds. `display.fields.amount.meaning` is the declared dependency. */
export function vanaProjectionMeaningStream(): Json {
  return {
    name: VANA_PROJECTION_MEANING_STREAM,
    description: "Priced records: an amount that has meaning only together with its unit.",
    display: {
      label: VANA_PROJECTION_MEANING_STREAM,
      fields: {
        amount: { label: "Amount", meaning: "A monetary amount. It has meaning only together with its unit field." },
        unit: { label: "Unit", meaning: "The currency the amount is expressed in." },
      },
    },
    semantics: "mutable_state",
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: { id: { type: "string" }, amount: { type: "number" }, unit: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    primary_key: ["id"],
    selection: { fields: true, resources: false },
  };
}

export interface ProjectionMeaningConfig {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly ownerBootstrapToken: string;
  readonly redirectUri: string;
  /** The source that declares `VANA_PROJECTION_MEANING_STREAM`. */
  readonly sourceId: string;
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

/**
 * One disposable connection holding one priced record, read by two client grants: the whole grant (id, amount,
 * unit) and the restricted one (id, amount; the unit is withheld). Both are issued through the real journey and
 * the client's handle is the one the grant lists. Null when the server will not take a step.
 */
export function vanaProjectionMeaningFixture(config: ProjectionMeaningConfig, http: Fetch = fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");
  const verifier = "pdpp-conformance-verifier-0000000000000000000000000000";
  return async (): Promise<ProjectionMeaningFixture | null> => {
    const stream = VANA_PROJECTION_MEANING_STREAM;
    const owner = await mintOwnerToken(base, config.ownerBootstrapToken, config.sourceId, http);
    if (!owner) {
      return null;
    }
    const authorization = { authorization: `Bearer ${owner}`, "content-type": "application/json" };
    const instance = `conn_${crypto.randomUUID()}`;
    const registered = await http(`${base}/pdpp/connections/${instance}`, {
      method: "PUT",
      headers: authorization,
      body: JSON.stringify({
        source_id: config.sourceId,
        method_id: connectorOf(config.sourceId),
        label: "Projection meaning fixture",
      }),
    });
    if (!registered.ok) {
      return null;
    }
    const recordId = "priced-1";
    const ingested = await http(`${base}/v1/streams/${stream}/records/ingest?${writeQuery(config.sourceId)}`, {
      method: "POST",
      headers: authorization,
      body: JSON.stringify([
        {
          instance,
          key: recordId,
          emitted_at: new Date().toISOString(),
          data: { id: recordId, amount: 12.5, unit: "USD" },
        },
      ]),
    });
    const stored = object(await ingested.json().catch(() => undefined));
    if (!ingested.ok || !Array.isArray(stored.rejected) || stored.rejected.length !== 0) {
      return null;
    }
    const challenge = await s256(verifier);
    const tokenRequest = { method: "POST", url: `${base}/pdpp/v1/token` };
    /** The kit's own owner session: submit, review, approve, exchange. Not available in Account entry. */
    const grantByOwnerSession = async (authorizeBody: Json): Promise<{ token: Json; status: number }> => {
      const submit = { method: "POST", url: `${base}/pdpp/v1/authorize` };
      const opened = await adapterStep(
        "authorization.submit",
        () =>
          http(submit.url, {
            method: "POST",
            headers: authorization,
            body: JSON.stringify(authorizeBody),
          }),
        { request: submit, accept: (status) => status === 201 }
      );
      const session = object(await opened.json().catch(() => undefined)).session_id;
      if (typeof session !== "string") {
        throw new ProductAnswer("authorization.submit", { status: opened.status, request: submit });
      }
      const sessionUrl = `${base}/pdpp/v1/authorize/${encodeURIComponent(session)}`;
      const reviewRequest = { method: "GET", url: `${base}/pdpp/v1/authorize/{session}/review` };
      const reviewed = await adapterStep(
        "authorization.review",
        () => http(`${sessionUrl}/review`, { headers: { authorization: `Bearer ${owner}` } }),
        { request: reviewRequest }
      );
      const digest = object(object(await reviewed.json().catch(() => undefined)).review).review_digest;
      const approveRequest = { method: "POST", url: `${base}/pdpp/v1/authorize/{session}/approve` };
      const approved = await adapterStep(
        "authorization.approve",
        () =>
          http(`${sessionUrl}/approve`, {
            method: "POST",
            headers: authorization,
            body: JSON.stringify(typeof digest === "string" ? { review_digest: digest } : {}),
          }),
        { request: approveRequest }
      );
      const redirect = object(await approved.json().catch(() => undefined)).redirect_uri;
      const code = typeof redirect === "string" ? new URL(redirect).searchParams.get("code") : null;
      if (!code) {
        throw new ProductAnswer("authorization.approve", { status: approved.status, request: approveRequest });
      }
      const exchanged = await adapterStep(
        "authorization.exchange",
        () =>
          http(tokenRequest.url, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code,
              client_id: config.clientId,
              redirect_uri: config.redirectUri,
              code_verifier: verifier,
            }).toString(),
          }),
        { request: tokenRequest }
      );
      return { token: object(await exchanged.json().catch(() => undefined)), status: exchanged.status };
    };
    const grantOver = async (fields: readonly string[]) => {
      const authorizeBody = {
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        code_challenge: challenge,
        code_challenge_method: "S256",
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: [
          {
            type: DATA_ACCESS_TYPE,
            source: { id: config.sourceId },
            purpose_code: PURPOSE_CODE,
            access_mode: "continuous",
            streams: [{ name: stream, fields: [...fields], instance_ids: [instance] }],
          },
        ],
      };
      let token: Json;
      let tokenStatus: number;
      if (inAccountEntry()) {
        // Account entry: the app pushes the request to Account, the owner approves on its page, the app redeems the code.
        const byAccount = await grantThroughAccount(base, http, authorizeBody, verifier, "projection meaning grant");
        token = byAccount.response;
        tokenStatus = byAccount.status;
      } else {
        ({ token, status: tokenStatus } = await grantByOwnerSession(authorizeBody));
      }
      const detail = (Array.isArray(token.authorization_details) ? token.authorization_details : [])
        .map(object)
        .find(({ type }) => type === DATA_ACCESS_TYPE);
      const granted = (Array.isArray(object(detail?.grant).streams) ? (object(detail?.grant).streams as unknown[]) : [])
        .map(object)
        .find(({ name }) => name === stream);
      const handles = Array.isArray(granted?.instance_ids) ? granted.instance_ids : [];
      const [handle] = handles;
      if (typeof token.access_token !== "string" || handles.length !== 1 || typeof handle !== "string") {
        throw new ProductAnswer("authorization.exchange", { status: tokenStatus, request: tokenRequest });
      }
      return { accessToken: token.access_token, instanceId: handle };
    };
    const whole = await grantOver(["id", "amount", "unit"]);
    const restricted = await grantOver(["id", "amount"]);
    return { recordId, restricted, stream, whole };
  };
}
