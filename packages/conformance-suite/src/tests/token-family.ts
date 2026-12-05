// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { TokenLifecycleFamily, TokenLifecycleFault, TokenOwnerChoice } from "../harness/families/tokens.ts";
import { request } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionOutcome, AssessedAssertion } from "../report/result.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { judged } from "./case-judgements.ts";

const BEARER_CHALLENGE = /\bBearer\b/iu;
const INVALID_TOKEN_CHALLENGE = /error\s*=\s*["']invalid_token["']/iu;
const DAY = 24 * 60 * 60 * 1000;
const FRACTION = /\.\d+Z$/u;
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
  let lastRedemption: Record<string, string> | undefined;
  return {
    /** Redeem the last authorization code again: a second issuance attempt against the same grant. */
    redeemAgain: () => post("token_endpoint", input(lastRedemption, "A previous authorization code redemption")),
    async exchange(details: readonly unknown[], choice?: TokenOwnerChoice) {
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const state = randomBytes(16).toString("base64url");
      const parameters = {
        client_id: client.id,
        redirect_uri: client.redirectUri,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state,
        authorization_details: JSON.stringify(details),
      };
      // Core makes PAR a SHOULD: start the request the way the server advertises.
      let query: Record<string, string> = parameters;
      if (text(document.pushed_authorization_request_endpoint)) {
        const pushed = await post("pushed_authorization_request_endpoint", parameters);
        input(pushed.status === 201, "Accepted pushed authorization request");
        const uri = input(text(object(pushed.json).request_uri), "PAR request URI");
        query = { client_id: client.id, request_uri: uri };
      }
      let location: string | null | undefined;
      if (family.approve) {
        const owner = new URL(endpoint("authorization_endpoint"));
        for (const [name, value] of Object.entries(query)) {
          owner.searchParams.set(name, value);
        }
        location = await family.approve(owner.href, choice);
      } else {
        input(!choice, "Owner approval control for an owner-chosen grant");
        const approval = await request(family.metadataUrl, endpoint("authorization_endpoint"), {
          query,
          redirect: "manual",
        });
        input(approval.status === 302, "Approved synthetic authorization");
        location = approval.headers.get("location");
      }
      input(location, "Authorization callback");
      const callback = new URL(location as string, client.redirectUri);
      const redirect = new URL(client.redirectUri);
      input(
        callback.origin === redirect.origin &&
          callback.pathname === redirect.pathname &&
          callback.searchParams.get("state") === state,
        "Authorization response bound to this transaction"
      );
      const code = input(callback.searchParams.get("code"), "Approved authorization code");
      lastRedemption = {
        grant_type: "authorization_code",
        client_id: client.id,
        redirect_uri: client.redirectUri,
        code,
        code_verifier: verifier,
      };
      return post("token_endpoint", lastRedemption);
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

async function issue(family: TokenLifecycleFamily, as: OAuth, singleUse = false, choice?: TokenOwnerChoice) {
  const response = await as.exchange(
    [singleUse ? { ...family.ordinaryDetail, access_mode: "single_use" } : family.ordinaryDetail],
    choice
  );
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

/** The first record keys the case and its fault; `alsoObserves` are further records the case observes. */
function defineCase(
  id: TokenLifecycleFault,
  slug: string,
  run: FamilyCase<"tokens">["run"],
  alsoObserves: readonly string[] = []
): FamilyCase<"tokens"> {
  return { caseId: `${id}/${slug}`, family: "tokens", requirements: requirementRecords([id, ...alsoObserves]), run };
}

const revocationStatus = defineCase("AS-8", "token-family-immediate-introspection-revocation", async (family) => {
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
});

const binding = defineCase("AS-9", "token-family-one-grant-token-binding", async (family) => {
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
});

const singleUseWindow = defineCase("AS-10", "token-family-first-single-use-window", async (family) => {
  const advance = input(family.controls?.advanceTo, "Controlled clock for the single-use read window");
  input(family.approve, "Owner approval control that sets a grant expiry");
  const expiresAt = new Date(Math.floor((Date.now() + DAY) / 1000) * 1000);
  const as = await oauth(family);
  const granted = await issue(family, as, true, {
    expiresAt: expiresAt.toISOString().replace(FRACTION, "Z"),
  });
  const status = object(await family.introspect(granted.token));
  const opened = epoch(granted.grant.issued_at);
  const grantExpiry = epoch(granted.grant.expires_at);
  input(Number.isFinite(grantExpiry), "Issued single-use grant expiry");
  const deadline = typeof status.exp === "number" && Number.isSafeInteger(status.exp) ? status.exp * 1000 : Number.NaN;
  const initial = await family.read(granted.token);
  input(initial.status === 200 && initial.headers.get("PDPP-Version") === "0.1", "A working first Core read");
  const bounded = deadline > opened && deadline <= grantExpiry;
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
  // A second issuance against the consumed grant, outside the window and outside any refresh family.
  // Not observed here: atomicity of the consumption under concurrent redemption, and a later token of
  // a refresh family inside the window (a single-use grant has no refresh token, AS-20).
  const again = await as.redeemAgain();
  const readBody = await read
    .clone()
    .json()
    .catch(() => undefined);
  const readServed =
    read.status === 200 &&
    typeof readBody === "object" &&
    readBody !== null &&
    Array.isArray((readBody as { data?: unknown }).data) &&
    (readBody as { data: readonly unknown[] }).data.length > 0;
  const readRefused =
    read.status === 401 &&
    BEARER_CHALLENGE.test(read.headers.get("WWW-Authenticate") ?? "") &&
    INVALID_TOKEN_CHALLENGE.test(read.headers.get("WWW-Authenticate") ?? "");
  const issuanceBody = object(again.json);
  const reissued = again.status >= 200 && again.status < 300 && typeof issuanceBody.access_token === "string";
  const issuanceRefused = again.status === 400 && issuanceBody.error === "invalid_grant";
  if (after.active === true || readServed || reissued) {
    return observed(
      "Single-use read, introspection and a second issuance attempt across the original token deadline",
      false,
      "",
      reissued
        ? "A second access token was issued against the consumed single-use grant."
        : "The first token remained usable or reported active at the end of its read window."
    );
  }
  if (after.active !== false || !(readRefused || readServed) || !issuanceRefused) {
    return {
      outcome: "not-verified",
      missingInput:
        "A decoded inactive status, token refusal and invalid_grant issuance refusal after the single-use deadline",
    };
  }
  return observed(
    "Single-use read, introspection and a second issuance attempt across the original token deadline",
    true,
    "At its original deadline, the previously usable token became inactive and unreadable, and a second issuance against the consumed grant was refused.",
    "The single-use token did not meet the required expiry behavior."
  );
});

const refreshEligibility = defineCase("AS-20", "token-family-no-single-use-refresh-token", async (family) => {
  const as = await oauth(family);
  input((await issue(family, as)).refresh, "Continuous refresh-capable control exchange");
  const single = await issue(family, as, true);
  return observed(
    "Continuous and single-use Core token responses",
    !("refresh_token" in single.body),
    "Only the continuous response included a refresh token.",
    "The response for a single-use-only grant included a refresh token."
  );
});

const confidentialDisposition = defineCase(
  "AS-25",
  "token-family-retired-refresh-disposition-after-interruption",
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

const refreshResult = defineCase("AS-32", "token-family-refresh-returns-frozen-grant", async (family) => {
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
});

const finiteExpiration = defineCase("AS-35", "token-family-continuous-token-finite-expiration", async (family) => {
  const first = await issue(family, await oauth(family));
  const status = object(await family.introspect(first.token));
  input(status.active === true, "Active continuous access token introspection");
  const issuedAt = epoch(first.grant.issued_at);
  input(Number.isFinite(issuedAt), "Issuance time of the continuous grant");
  // `expires_in` is relative to issuance. An `exp` must lie after it: a past or equal instant is no expiry to rely on.
  const expiresLater = typeof status.exp === "number" && finitePositive(status.exp) && status.exp * 1000 > issuedAt;
  return observed(
    "Continuous token response and active introspection",
    expiresLater || finitePositive(first.body.expires_in),
    "The continuous access token showed a finite expiry.",
    "The continuous access token showed no finite expiry."
  );
});

const historicalQuery = defineCase("AS-39", "token-family-retired-public-query-only", async (family) => {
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
});

const orderedAssessment = defineCase(
  "AS-40",
  "token-family-acknowledged-erasure-blocks-positive-assessment",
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

const recovery = defineCase("AS-47", "token-family-recovery-is-lifecycle-only", async (family) => {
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
});

/**
 * True when the refresh exchange of an ended grant issued nothing and was refused as RFC 6749 Section
 * 5.2 refuses a dead grant: HTTP 400 `invalid_grant`. A token issued is false. Any other reply, such as
 * a 5xx, shows no refusal, so the case reads Not verified and names the reply.
 */
const refusedRefresh = async (as: OAuth, refresh: string) => {
  const response = await as.refresh(refresh);
  const body = object(response.json);
  if (response.status === 200 || "access_token" in body) {
    return false;
  }
  const error = text(body.error);
  input(
    response.status === 400 && error === "invalid_grant",
    `Refresh refusal of an ended grant: HTTP 400 invalid_grant, not the observed HTTP ${response.status}${error ? ` ${error}` : ""}`
  );
  return true;
};

const endedByOwner = defineCase("AS-44c", "token-family-owner-ending-yields-no-token", async (family) => {
  const end = input(family.controls?.endGrant, "Synthetic owner revocation control");
  const as = await oauth(family);
  const granted = await issue(family, as);
  const refresh = input(granted.refresh, "Refresh credential of a continuous grant");
  await end(granted.id, "keep");
  return observed(
    "Refresh exchange and lifecycle assessment after the owner ended the grant",
    (await refusedRefresh(as, refresh)) &&
      assessment(await as.lifecycle(granted.id, refresh), granted.id).read_state === "revoked",
    "The refresh exchange issued no token for the ended grant, and its assessment reported it revoked.",
    "The AS issued a token on the refresh path, or assessed the ended grant as not revoked."
  );
});

const endedByExpiry = defineCase("AS-44c", "token-family-expiry-yields-no-token", async (family) => {
  const advance = input(family.controls?.advanceTo, "Controlled clock for the grant expiry");
  input(family.approve, "Owner approval control that sets a grant expiry");
  const expiresAt = new Date(Math.floor((Date.now() + DAY) / 1000) * 1000);
  const as = await oauth(family);
  const granted = await issue(family, as, false, { expiresAt: expiresAt.toISOString().replace(FRACTION, "Z") });
  const refresh = input(granted.refresh, "Refresh credential of a continuous grant");
  input(object(await family.introspect(granted.token)).active === true, "Initially active token status");
  await advance(expiresAt.getTime() + 1000);
  return observed(
    "Introspection, refresh exchange and lifecycle assessment after the grant's expiry",
    object(await family.introspect(granted.token)).active === false &&
      (await refusedRefresh(as, refresh)) &&
      assessment(await as.lifecycle(granted.id, refresh), granted.id).read_state === "expired",
    "After the owner-set expiry the token was inactive, refresh issued nothing, and the assessment reported the grant expired.",
    "An expired grant still produced an active token, a refreshed token, or a positive assessment."
  );
});

const bindingsKept = defineCase(
  "AS-44i",
  "token-family-ended-grant-bindings-kept-while-erasure-is-owed",
  async (family) => {
    input(family.client.authentication === "confidential", "Registered confidential client for a tokenless query");
    const end = input(family.controls?.endGrant, "Synthetic owner revocation control");
    const advance = input(family.controls?.advanceTo, "Controlled clock for a long interval");
    const as = await oauth(family);
    const granted = await issue(family, as);
    await end(granted.id, "delete");
    const before = assessment(await as.lifecycle(granted.id), granted.id);
    const endedAt = epoch(before.ended_at);
    input(
      before.read_state === "revoked" && text(object(before.erasure).instruction_id) !== undefined,
      "An ended grant with a recorded erasure instruction"
    );
    await advance(endedAt + 400 * DAY);
    const after = assessment(await as.lifecycle(granted.id), granted.id);
    return observed(
      "Lifecycle assessments right after the ending and over a year later",
      after.read_state === "revoked" &&
        after.ended_at === before.ended_at &&
        isDeepStrictEqual(after.erasure, before.erasure),
      "A year after the ending the AS still answered for the grant, with its ending and the same erasure instruction.",
      "The AS lost the ended grant's lifecycle binding or its erasure instruction while no completion was reported."
    );
  },
  ["7.23-34", "7.23-35"]
);

const inactiveBearer = defineCase("RS-19", "token-family-rejects-unknown-bearer", async (family) => {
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
});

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
  endedByOwner,
  endedByExpiry,
  bindingsKept,
  inactiveBearer,
].map(judged);

/** Duties the token stand-in cannot express, each Not verified with the input it lacks. */
export const TOKEN_LIFECYCLE_EVIDENCE_GAPS: readonly AssessedAssertion[] = requirementRecords([
  "7.23-36",
  "7.23-36b",
  "7.23-37",
]).map(
  (requirement): AssessedAssertion => ({
    caseId: `${requirement.id}/token-family-history-compaction`,
    requirement,
    outcome: "not-verified",
    missingInput:
      "A control that makes the AS compact its resolved history to terminal records, a restore, replay or later issuance attempt against the compacted history, and a read of the compacted records.",
  })
);
