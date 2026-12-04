// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { TokenLifecycleFamily, TokenLifecycleFault } from "../harness/families/tokens.ts";
import { request } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";

const BEARER_CHALLENGE = /\bBearer\b/iu;
const RECOVERY = "https://pdpp.dev/grant-lifecycle";
const object = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown) => (typeof value === "string" && value.length ? value : undefined);
const epoch = (value: unknown) => Date.parse(text(value) ?? "");
const finitePositive = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0;

function input<T>(value: T | undefined | null | false, name: string): T {
  if (value === undefined || value === null || value === false) {
    throw new MissingFamilyInput(name);
  }
  return value;
}

function observed(source: string, matches: boolean, success: string, failure: string): AssertionOutcome {
  return matches
    ? { outcome: "pass", evidence: [{ source, observation: success }] }
    : { outcome: "fail", detail: failure, evidence: [{ source, observation: failure }] };
}

async function oauth(family: TokenLifecycleFamily) {
  const metadata = await request(family.metadataUrl, family.metadataUrl, { redirect: "manual" });
  input(metadata.status === 200, "RFC 8414 metadata");
  const document = object(metadata.json);
  const { client } = family;
  const endpoint = (name: string) => input(text(document[name]), `RFC 8414 ${name}`);
  const post = (name: string, fields: Record<string, string>) =>
    request(family.metadataUrl, endpoint(name), {
      body: new URLSearchParams(fields).toString(),
      headers: { ...client.headers, "Content-Type": "application/x-www-form-urlencoded" },
      method: "POST",
      redirect: "manual",
    });
  return {
    async exchange(details: readonly unknown[]) {
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const state = randomBytes(16).toString("base64url");
      const pushed = await post("pushed_authorization_request_endpoint", {
        client_id: client.id,
        redirect_uri: client.redirectUri,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        authorization_details: JSON.stringify(details),
      });
      input(pushed.status === 201, "Accepted pushed authorization request");
      const uri = input(text(object(pushed.json).request_uri), "PAR request URI");
      const approval = await request(family.metadataUrl, endpoint("authorization_endpoint"), {
        query: { client_id: client.id, request_uri: uri },
        redirect: "manual",
      });
      input(approval.status === 302, "Approved synthetic authorization");
      const location = input(approval.headers.get("location"), "Authorization callback");
      const callback = new URL(location, client.redirectUri);
      const redirect = new URL(client.redirectUri);
      input(
        callback.origin === redirect.origin &&
          callback.pathname === redirect.pathname &&
          callback.searchParams.get("state") === state,
        "Authorization response bound to this transaction"
      );
      const code = input(callback.searchParams.get("code"), "Approved authorization code");
      return post("token_endpoint", {
        grant_type: "authorization_code",
        client_id: client.id,
        redirect_uri: client.redirectUri,
        code,
        code_verifier: verifier,
      });
    },
    refresh: (token: string) =>
      post("token_endpoint", { grant_type: "refresh_token", client_id: client.id, refresh_token: token }),
    revoke: (token: string, fields: Record<string, string> = {}) =>
      post("revocation_endpoint", { client_id: client.id, token, token_type_hint: "refresh_token", ...fields }),
    lifecycle: (id: string, token?: string, fields: Record<string, string> = {}) =>
      post("pdpp_grant_lifecycle_endpoint", { grant_id: id, ...(token && { token }), ...fields }),
  };
}

type OAuth = Awaited<ReturnType<typeof oauth>>;

async function issue(family: TokenLifecycleFamily, as: OAuth, singleUse = false) {
  const response = await as.exchange([
    singleUse ? { ...family.ordinaryDetail, access_mode: "single_use" } : family.ordinaryDetail,
  ]);
  input(response.status === 200, singleUse ? "Single-use token exchange" : "Continuous token exchange");
  const body = object(response.json);
  const details = rows(body.authorization_details);
  const grant = object(object(details[0]).grant);
  return {
    token: input(text(body.access_token), "First access token"),
    refresh: text(body.refresh_token),
    grant,
    id: input(text(grant.grant_id), "Issued grant ID"),
    details,
    body,
  };
}

function assessment(response: Awaited<ReturnType<OAuth["lifecycle"]>>, grantId: string) {
  const [entry] = rows(object(response.json).grants);
  const answer = object(entry);
  return response.status === 200 && answer.grant_id === grantId ? answer : {};
}

function defineCase(
  id: TokenLifecycleFault,
  slug: string,
  record: Omit<RequirementRecord, "id" | "role">,
  run: FamilyCase<"tokens">["run"]
): FamilyCase<"tokens"> {
  return {
    caseId: `${id}/${slug}`,
    family: "tokens",
    requirement: { id, role: id === "RS-19" ? "resource-server" : "authorization-server", ...record },
    run,
  };
}

const revocationStatus = defineCase(
  "AS-8",
  "token-family-immediate-introspection-revocation",
  {
    coreLine: 2521,
    leadInLine: 2512,
    text: "Tracks grant lifecycle (active, expired, revoked). Reflects revocation immediately in introspection: the revoked grant is inactive at once, and a token is `active: false` when no grant it covers is active.",
    level: "normative-statement",
    trigger: { kind: "core-condition", coreLine: 2777, condition: "The owner revokes a grant." },
    evidenceMethod: "isolated-control",
  },
  async (family) => {
    const end = input(family.controls?.endGrant, "Synthetic owner revocation control");
    const as = await oauth(family);
    const granted = await issue(family, as);
    input(object(await family.introspect(granted.token)).active === true, "Initially active token status");
    await end(granted.id, "keep");
    return observed(
      "Local token status or RFC 7662 response after owner revocation",
      object(await family.introspect(granted.token)).active === false,
      "The previously active token became inactive as soon as its grant was revoked.",
      "Introspection did not report the revoked grant's token inactive."
    );
  }
);

const binding = defineCase(
  "AS-9",
  "token-family-one-grant-token-binding",
  {
    coreLine: 2522,
    leadInLine: 2512,
    text: "For Core `data-access` details, issues access tokens bound to specific grants. Access tokens include the PDPP introspection extension fields. Binds each Core client token to exactly one grant. Without a companion credential binding, rejects more than one Core data-access detail with `invalid_authorization_details`.",
    level: "normative-statement",
    trigger: { kind: "unconditional" },
    evidenceMethod: "exchange",
  },
  async (family) => {
    const as = await oauth(family);
    const first = await issue(family, as);
    const second = await issue(family, as);
    const status = object(await family.introspect(first.token));
    return observed(
      "Two independent Core token exchanges and introspection for the first token",
      first.id !== second.id &&
        status.active === true &&
        status.pdpp_token_kind === "client" &&
        status.client_id === family.client.id &&
        status.grant_id === first.id &&
        first.details.length === 1 &&
        isDeepStrictEqual(status.authorization_details, first.details),
      "The first Core client token resolved to exactly its own grant.",
      "The introspection context did not identify exactly the grant covered by the first client token."
    );
  }
);

const singleUseWindow = defineCase(
  "AS-10",
  "token-family-first-single-use-window",
  {
    coreLine: 2523,
    leadInLine: 2512,
    text: "For `single_use` grants, consumes the grant atomically with first client-token issuance. Gives that access token a finite expiration set by local policy and, when the grant has `expires_at`, no later than `expires_at`; that expiry ends the grant's one read window. Lets a later token in the same refresh-token family carry the grant only inside the window, reports the grant inactive for reads after it, and otherwise rejects access-token issuance against the consumed grant.",
    level: "normative-statement",
    trigger: { kind: "core-condition", coreLine: 1483, condition: "The AS issues a single_use grant." },
    evidenceMethod: "isolated-control",
  },
  async (family) => {
    const advance = input(family.controls?.advanceTo, "Controlled clock for the single-use read window");
    const granted = await issue(family, await oauth(family), true);
    const status = object(await family.introspect(granted.token));
    const opened = epoch(granted.grant.issued_at);
    const grantExpiry = epoch(granted.grant.expires_at);
    const deadline =
      typeof status.exp === "number" && Number.isSafeInteger(status.exp) ? status.exp * 1000 : Number.NaN;
    const initial = await family.read(granted.token);
    input(initial.status === 200 && initial.headers.get("PDPP-Version") === "0.1", "A working first Core read");
    const bounded = deadline > opened && (!Number.isFinite(grantExpiry) || deadline <= grantExpiry);
    if (!bounded) {
      return observed(
        "Introspection for the first working single-use access token",
        false,
        "",
        "The first single-use token lacked a finite future expiry within its grant's expiry."
      );
    }
    await advance(deadline);
    const after = object(await family.introspect(granted.token));
    const read = await family.read(granted.token);
    return observed(
      "Single-use read and introspection across the original token deadline",
      after.active === false && read.status === 401,
      "At its original deadline, the previously usable token became inactive and unreadable.",
      "The first token remained usable or reported active at the end of its read window."
    );
  }
);

const refreshEligibility = defineCase(
  "AS-20",
  "token-family-no-single-use-refresh-token",
  {
    coreLine: 2536,
    leadInLine: 2512,
    text: "For a token response that covers only Core `data-access` grants, issues a refresh token only when at least one covered grant is `continuous`. Never extends a `single_use` grant's read window through refresh. Rotates refresh tokens by family. Reuse of a superseded token revokes the family and every family-linked access token, returns `invalid_grant`, and requires fresh authorization.",
    level: "normative-statement",
    trigger: {
      kind: "core-condition",
      coreLine: 2536,
      condition: "The token response covers only single_use Core grants.",
    },
    evidenceMethod: "exchange",
  },
  async (family) => {
    const as = await oauth(family);
    input((await issue(family, as)).refresh, "Continuous refresh-capable control exchange");
    const single = await issue(family, as, true);
    return observed(
      "Continuous and single-use Core token responses",
      !("refresh_token" in single.body),
      "Only the continuous response included a refresh token.",
      "The response for a single-use-only grant included a refresh token."
    );
  }
);

const confidentialDisposition = defineCase(
  "AS-25",
  "token-family-retired-refresh-disposition-after-interruption",
  {
    coreLine: 2541,
    leadInLine: 2512,
    text: "For Core `data-access` details, if it offers client-initiated revocation, ends grants as Section 10 defines. Revoking a refresh token, current or superseded, ends every grant its family covers; revoking an access token ends its grants only when no refresh-token family covers them. In the OAuth binding, implements it as RFC 7009 token revocation and advertises `revocation_endpoint` in RFC 8414 metadata. Accepts `pdpp_disposition` on that request and records it only when the request carries current client authentication.",
    level: "normative-statement",
    trigger: {
      kind: "optional-capability",
      coreLine: 2779,
      capability: "client-initiated-revocation",
      condition: "The AS offers RFC 7009 revocation.",
    },
    evidenceMethod: "isolated-control",
  },
  async (family) => {
    input(
      family.client.authentication === "confidential",
      "Registered confidential client with token-endpoint authentication"
    );
    const crash = input(family.controls?.crashAfterNextRevocation, "Revocation interruption before response");
    const restart = input(family.controls?.restart, "Restart in the fixture's declared failure domain");
    const advance = input(family.controls?.advanceTo, "Controlled clock for revocation and retry");
    const as = await oauth(family);
    const first = await issue(family, as);
    const refresh = input(first.refresh, "First refresh credential");
    const rotated = await as.refresh(refresh);
    input(rotated.status === 200, "Successful refresh rotation");
    const successor = input(text(object(rotated.json).refresh_token), "Replacement refresh credential");
    input((await as.revoke(successor)).status === 200, "Acknowledged family ending");
    const before = assessment(await as.lifecycle(first.id), first.id);
    const endedAt = epoch(before.ended_at);
    input(
      before.read_state === "revoked" && before.held_data === "permitted" && Number.isFinite(endedAt),
      "Ended grant with no recorded disposition"
    );

    await advance(endedAt + 60_000);
    await crash();
    const interruption = await as.revoke(refresh, { pdpp_disposition: "delete" }).catch(() => undefined);
    input(interruption === undefined, "Interrupted revocation exchange without an acknowledgement");
    await restart();
    const after = assessment(await as.lifecycle(first.id), first.id);
    await advance(endedAt + 120_000);
    const retried = await as.revoke(refresh, { pdpp_disposition: "delete" });
    const retry = assessment(await as.lifecycle(first.id), first.id);
    return observed(
      "Confidential revocation and lifecycle queries before interruption, after restart, and after retry",
      after.read_state === "revoked" &&
        after.held_data === "erase" &&
        after.ended_at === before.ended_at &&
        text(object(after.erasure).instruction_id) !== undefined &&
        retried.status === 200 &&
        isDeepStrictEqual(retry.erasure, after.erasure),
      "Current client authentication conveyed delete for the retired family. Retry preserved the ending and instruction.",
      "The retired family lost the confidential client's disposition, or retry changed the original lifecycle result."
    );
  }
);

const refreshResult = defineCase(
  "AS-32",
  "token-family-refresh-returns-frozen-grant",
  {
    coreLine: 2548,
    leadInLine: 2512,
    text: "Returns one `{ type, grant }` element per covered grant in every token response that issues a client access token, including refresh responses, as [Client-visible authorization result](#authorization-result) defines. Returns the same element shape in introspection.",
    level: "normative-statement",
    trigger: {
      kind: "core-condition",
      coreLine: 2548,
      condition: "A refresh response issues a Core client access token.",
    },
    evidenceMethod: "exchange",
  },
  async (family) => {
    const as = await oauth(family);
    const first = await issue(family, as);
    const next = await as.refresh(input(first.refresh, "Current refresh credential"));
    const body = object(next.json);
    input(next.status === 200 && text(body.access_token) !== undefined, "Observed refresh access token issuance");
    return observed(
      "Initial and refreshed token response authorization details",
      first.details.length === 1 && isDeepStrictEqual(body.authorization_details, first.details),
      "The refresh response carried the same frozen grant as the initial exchange.",
      "The refresh response omitted or changed its covered Core grant."
    );
  }
);

const finiteExpiration = defineCase(
  "AS-35",
  "token-family-continuous-token-finite-expiration",
  {
    coreLine: 2551,
    text: "SHOULD give every client access token a finite expiration and SHOULD issue it from a refresh-token family for a `continuous` grant, which allows renewal without re-consent while the family remains valid.",
    level: "should",
    trigger: { kind: "core-condition", coreLine: 1484, condition: "The AS issues a token for a continuous grant." },
    evidenceMethod: "exchange",
  },
  async (family) => {
    const first = await issue(family, await oauth(family));
    const status = object(await family.introspect(first.token));
    input(status.active === true, "Active continuous access token introspection");
    return observed(
      "Continuous token response and active introspection",
      finitePositive(status.exp) || finitePositive(first.body.expires_in),
      "The continuous access token showed a finite expiry.",
      "The continuous access token showed no finite expiry."
    );
  }
);

const historicalQuery = defineCase(
  "AS-39",
  "token-family-retired-public-query-only",
  {
    coreLine: 2555,
    leadInLine: 2512,
    text: "Provides the grant lifecycle operation and advertises `pdpp_grant_lifecycle_endpoint`, as [Grant lifecycle operation](#grant-lifecycle) defines. For queries, accepts any token it issued to the client that covers the grant, whether active, expired, superseded, or revoked. Requires current client authentication for writes. Returns indistinguishable `invalid_grant` entries for unknown, foreign, and uncovered grants. Stores token digests, not tokens, and can disable any token it issued for lifecycle use. Admits at least one query per grant per retry interval from each client. Records a client-conveyed `delete` as that client's `received` report only when the request reports the client's first receipt time.",
    level: "normative-statement",
    trigger: {
      kind: "core-condition",
      coreLine: 1713,
      condition: "A public client presents an issued data token for its ended grant.",
    },
    evidenceMethod: "isolated-control",
  },
  async (family) => {
    input(family.client.authentication === "public", "Public client for historical lifecycle query");
    const end = input(family.controls?.endGrant, "Synthetic owner revocation control");
    const as = await oauth(family);
    const first = await issue(family, as);
    await end(first.id, "keep");
    const result = await as.lifecycle(first.id, first.token);
    const write = await as.lifecycle(first.id, first.token, { pdpp_disposition: "delete" });
    return observed(
      "Lifecycle query and disposition with a revoked public access token",
      assessment(result, first.id).read_state === "revoked" &&
        assessment(write, first.id).error === "current_authentication_required",
      "The retired token could query its grant and was refused when it tried to convey a disposition.",
      "The retired token was refused for its own grant query or was accepted for a disposition."
    );
  }
);

const orderedAssessment = defineCase(
  "AS-40",
  "token-family-acknowledged-erasure-blocks-positive-assessment",
  {
    coreLine: 2556,
    leadInLine: 2512,
    text: "Returns a positive assessment only when no erasure instruction applies to the grant, whatever its read state, and only from state ordered after every terminal event it has acknowledged.",
    level: "normative-statement",
    trigger: {
      kind: "core-condition",
      coreLine: 2556,
      condition: "A client queries a grant after the AS acknowledges erasure.",
    },
    evidenceMethod: "exchange",
  },
  async (family) => {
    input(family.client.authentication === "public", "Public client for a refresh-authenticated query");
    const as = await oauth(family);
    const first = await issue(family, as);
    const refresh = input(first.refresh, "Current refresh credential");
    input(
      assessment(await as.lifecycle(first.id, refresh), first.id).held_data === "permitted",
      "Initial positive assessment"
    );
    input(
      (await as.revoke(refresh, { pdpp_disposition: "delete" })).status === 200,
      "Acknowledged erasure via revocation"
    );
    const after = assessment(await as.lifecycle(first.id, refresh), first.id);
    return observed(
      "Lifecycle queries before and after acknowledged erasure",
      after.held_data === "erase" && text(object(after.erasure).instruction_id) !== undefined,
      "The first assessment after acknowledgement returned the erasure instruction.",
      "The AS did not return the recorded erasure instruction after acknowledging it."
    );
  }
);

const recovery = defineCase(
  "AS-47",
  "token-family-recovery-is-lifecycle-only",
  {
    coreLine: 2563,
    leadInLine: 2512,
    text: "Supports [lifecycle recovery](#lifecycle-recovery), and gives a recovery token no read access and no refresh token.",
    level: "normative-statement",
    trigger: { kind: "unconditional" },
    evidenceMethod: "isolated-control",
  },
  async (family) => {
    const end = input(family.controls?.endGrant, "Synthetic owner revocation control");
    const as = await oauth(family);
    const grant = await issue(family, as);
    await end(grant.id, "keep");
    const requested = [{ type: RECOVERY, grant_ids: [grant.id] }];
    const response = await as.exchange(requested);
    const body = object(response.json);
    const token = input(text(body.access_token), "Lifecycle recovery access token");
    const state = assessment(await as.lifecycle(grant.id, token), grant.id);
    const status = object(await family.introspect(token));
    const read = await family.read(token);
    return observed(
      "Recovery exchange, lifecycle query, introspection and ordinary read",
      response.status === 200 &&
        state.read_state === "revoked" &&
        status.active === false &&
        read.status === 401 &&
        !("refresh_token" in body) &&
        isDeepStrictEqual(body.authorization_details, requested),
      "Recovery restored lifecycle access for the original grant and conveyed neither read access nor a refresh token.",
      "The recovery exchange did not preserve the grant's lifecycle-only scope."
    );
  }
);

const inactiveBearer = defineCase(
  "RS-19",
  "token-family-rejects-unknown-bearer",
  {
    coreLine: 2598,
    leadInLine: 2577,
    text: "Returns 401 with `WWW-Authenticate: Bearer error=\"invalid_token\"` for every inactive access token. Uses the structured code `grant_expired` or `grant_revoked` only when authenticated context establishes that cause, otherwise `authentication_error`.",
    level: "normative-statement",
    trigger: { kind: "core-condition", coreLine: 2036, condition: "The RS receives an unrecognized bearer token." },
    evidenceMethod: "exchange",
  },
  async (family) => {
    const grant = await issue(family, await oauth(family));
    const control = await family.read(grant.token);
    input(control.status === 200 && control.headers.get("PDPP-Version") === "0.1", "Working Core read control");
    const refused = await family.read("token-family-unknown-bearer");
    const challenge = refused.headers.get("WWW-Authenticate") ?? "";
    const error = object(object(await refused.json()).error);
    return observed(
      "Ordinary Core exchange with an unknown bearer",
      refused.status === 401 &&
        BEARER_CHALLENGE.test(challenge) &&
        challenge.includes('error="invalid_token"') &&
        error.code === "authentication_error",
      "The RS refused the unrecognized token with an invalid_token Bearer challenge.",
      "The RS did not return the required 401, Bearer challenge and error code."
    );
  }
);

export const TOKEN_LIFECYCLE_CASES: readonly FamilyCase<"tokens">[] = [
  revocationStatus,
  binding,
  singleUseWindow,
  refreshEligibility,
  confidentialDisposition,
  refreshResult,
  finiteExpiration,
  historicalQuery,
  orderedAssessment,
  recovery,
  inactiveBearer,
];
