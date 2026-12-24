// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One authorization request with several data-access details, for a product whose own credential covers several grants
// (Core 1333). The suite is the client: it sends the request, the owner approves or declines each detail on the product's
// own review page, and the token reply says which grants the credential covers (Core 1421: one element for each).

import { createHash, randomBytes } from "node:crypto";
import { DATA_ACCESS } from "../client-selection.ts";
import { stop } from "../case-stop.ts";
import { type PdppResponse, request } from "../http.ts";
import type { KitRun } from "../kit/kit-config.ts";
import { productSourceId } from "../journey/api-approval.ts";
import type { AuthorizationJourney } from "../journey/authorization-journey.ts";
import { pushedStartUrl } from "../journey/pushed-request.ts";
import { OwnerPageRefusal } from "../owner-page-notice.ts";
import { ProductAnswer } from "../product-answer.ts";
import type { CompanionAuthorization, CompanionDetailOutcome } from "./authorization.ts";
import type { TokenLifecycleFamily } from "./tokens.ts";

const FORM = "application/x-www-form-urlencoded";
/** The list an `approve` page task repeats over to decline a detail: one item per declined detail, `{ index }` from 0. */
export const DECLINED_DETAILS = "decision.declineDetails";

type Detail = Readonly<Record<string, unknown>>;
const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const rows = (value: unknown): readonly Record<string, unknown>[] => (Array.isArray(value) ? value.map(object) : []);
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);
const streamsOf = (value: unknown): string => JSON.stringify(rows(object(value).streams).map(({ name }) => name).sort());

/** The kit's approve task declines single details: the product reviews several details together. */
export const reviewsSeveralDetails = (run: KitRun): boolean =>
  (run.parameters.pages ?? []).some(({ task, commands }) => task === "approve" && commands.some((command) => command[0] === "each" && command[1] === DECLINED_DETAILS));

/**
 * What became of each requested detail, from the elements of the token reply. An element belongs to the detail that asks
 * for the same streams. Null when that does not settle it: an element no detail asked for, or details that ask for the
 * same streams and were not all decided alike.
 */
export function detailOutcomes(
  choices: readonly { readonly detail: Detail; readonly approve: boolean }[],
  elements: readonly Record<string, unknown>[]
): readonly CompanionDetailOutcome[] | null {
  const alike = choices.some(({ detail, approve }) => choices.some((other) => other.approve !== approve && streamsOf(other.detail) === streamsOf(detail)));
  if (alike) return null;
  const found = choices.map((): string[] => []);
  for (const element of elements) {
    const grant = object(element.grant);
    const id = text(grant.grant_id);
    const asked = choices.flatMap(({ detail }, index) => (streamsOf(detail) === streamsOf(grant) ? [index] : []));
    const index = asked.find((at) => found[at]?.length === 0) ?? asked[0];
    if (id === undefined || index === undefined) return null;
    found[index]?.push(id);
  }
  return choices.map(({ approve }, detailIndex) => {
    const grantIds = found[detailIndex] ?? [];
    return { detailIndex, decision: approve ? "approved" : "declined", grantIds, codeIssued: grantIds.length > 0 };
  });
}

export function severalGrantsFromKit(parts: {
  readonly run: KitRun;
  readonly journey: AuthorizationJourney;
  readonly endGrant?: (grantId: string, disposition: "keep" | "delete") => Promise<void>;
  readonly introspect?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
}): CompanionAuthorization | undefined {
  const { run, journey, endGrant, introspect } = parts;
  if (!reviewsSeveralDetails(run)) return undefined;
  /** The credential the product issued for each grant, to ask about the grant and the credential later. */
  const credentialOf = new Map<string, string>();
  const post = (url: string, form: Record<string, string>) =>
    request(url, "", { method: "POST", headers: { "content-type": FORM }, body: new URLSearchParams(form).toString() });

  return {
    async authorize(choices, seen) {
      const { id: clientId, redirectUri } = journey.client();
      const state = randomBytes(12).toString("base64url");
      const verifier = randomBytes(32).toString("base64url");
      const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
      const details = choices.map(({ detail }) => ({
        ...detail,
        type: DATA_ACCESS,
        source: { ...object(detail.source), id: productSourceId(run, String(object(detail.source).id)) },
      }));
      const authorizeUrl = journey.authorizationEndpoint();
      const startUrl =
        run.parameters.authorizationEntry?.flow === "pushed-authorization-request"
          ? await pushedStartUrl({ authorizeUrl, authorizationDetails: details, clientId, codeChallenge, redirectUri, run, state })
          : `${authorizeUrl}?${new URLSearchParams({
              ...run.parameters.authorizationEntry?.parameters,
              client_id: clientId,
              redirect_uri: redirectUri,
              response_type: "code",
              code_challenge: codeChallenge,
              code_challenge_method: "S256",
              state,
              authorization_details: JSON.stringify(details),
            })}`;
      const opened = await journey.openReview(startUrl, undefined, { state, redirectUri });
      const decided =
        opened.outcome.kind === "awaiting-decision"
          ? await journey.decideOpenReview("approve", opened, {
              values: {},
              lists: { [DECLINED_DETAILS]: choices.flatMap(({ approve }, index) => (approve ? [] : [{ index: String(index) }])) },
            })
          : opened;
      const { arrival } = decided;
      if (arrival === undefined) {
        const refusal = await journey.shownRefusal();
        if (refusal !== undefined) throw new OwnerPageRefusal("authorization.review", refusal);
        const said = decided.outcome.kind === "stuck" ? decided.outcome.reason : "The owner was never sent back to the client";
        throw stop.control("owner-review", `The product's own pages did not take the owner's decision on several details: ${said}`);
      }
      const code = arrival.get("code");
      if (code === null || arrival.has("error")) {
        throw new ProductAnswer("authorization.review", { status: 302, body: Object.fromEntries(arrival) });
      }
      const issued = await post(journey.discoveredTokenAddress(), {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
      });
      const body = object(issued.json);
      const token = text(body.access_token);
      if (issued.status !== 200 || token === undefined) {
        throw new ProductAnswer("issueGrant", { status: issued.status, body: issued.json, ...(issued.evidence && { exchange: issued.evidence }) });
      }
      seen?.(issued);
      const outcomes = detailOutcomes(choices, rows(body.authorization_details));
      for (const { grantIds } of outcomes ?? []) {
        for (const grantId of grantIds) credentialOf.set(grantId, token);
      }
      return outcomes;
    },
    sharesCredential: (first, second) => credentialOf.has(first) && credentialOf.get(first) === credentialOf.get(second),
    statedBinding() {
      if (run.parameters.companionToken) return "kit parameters.companionToken";
      // The access extension, section 5: how an authorization server signals that it issues grant packages.
      return text(object(journey.metadataObservation().json).pdpp_package_disconnect_endpoint) === undefined
        ? undefined
        : "authorization server metadata: pdpp_package_disconnect_endpoint";
    },
    async end(grantId) {
      if (endGrant === undefined) return null;
      await endGrant(grantId, "keep");
      return true;
    },
    async read(grantId, seen) {
      const token = credentialOf.get(grantId);
      const endpoint = text(object(journey.metadataObservation().json).pdpp_grant_lifecycle_endpoint);
      if (token === undefined || endpoint === undefined) return null;
      const answer = await post(endpoint, { client_id: journey.client().id, grant_id: grantId, token });
      seen?.(answer);
      const entry = rows(object(answer.json).grants).find(({ grant_id: named }) => named === grantId);
      if (answer.status !== 200 || entry === undefined) return null;
      if (entry.read_state === "active") return "active";
      return entry.read_state === "revoked" || entry.read_state === "expired" ? "ended" : null;
    },
    ...(introspect && {
      credential: async (grantId, seen) => {
        const token = credentialOf.get(grantId);
        const answer = token === undefined ? undefined : await introspect(token);
        if (answer) seen?.(answer);
        const active = answer?.status === 200 ? object(answer.body).active : undefined;
        if (typeof active !== "boolean") return null;
        return active ? "active" : "ended";
      },
    }),
  };
}

/** The token reply for one approval of two details, apart in scope where the source allows it, when the product gave the two grants one credential. */
export async function sharedGrantsReply(
  family: Pick<TokenLifecycleFamily, "companionAuthorization" | "detailsApart" | "ordinaryDetail">
): Promise<PdppResponse | null> {
  const companion = family.companionAuthorization;
  const details = family.detailsApart ?? [family.ordinaryDetail, family.ordinaryDetail];
  let reply: PdppResponse | null = null;
  const outcomes = await companion?.authorize(details.map((detail) => ({ detail, approve: true })), (answer) => {
    reply = answer;
  });
  const [first, second] = (outcomes ?? []).flatMap(({ grantIds }) => grantIds);
  return first !== undefined && second !== undefined && first !== second && companion?.sharesCredential?.(first, second) === true ? reply : null;
}
