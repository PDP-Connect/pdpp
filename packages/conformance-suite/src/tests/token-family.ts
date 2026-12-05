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

const BEARER_CHALLENGE = /^\s*Bearer\b/iu;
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

function tokenObservation(value: unknown) {
  const envelope = object(value);
  const hasEnvelope = typeof envelope.status === "number" && "body" in envelope;
  const body = object(hasEnvelope ? envelope.body : value);
  const active = typeof body.active === "boolean" ? body.active : undefined;
  return {
    status: hasEnvelope ? (envelope.status as number) : undefined,
    body,
    active: hasEnvelope && envelope.status !== 200 ? undefined : active,
  };
}

type Decision = "pass" | "fail" | "not-verified";
function lifecycleFieldOutcome(
  observation: ReturnType<typeof lifecycleObservation>,
  field: "held_data" | "read_state",
  expected: string,
  contradictory: string
): Decision;
function lifecycleFieldOutcome(
  observation: ReturnType<typeof lifecycleObservation>,
  field: "read_state" | "held_data",
  expected: string,
  contradictory: string
): Decision {
  if (!observation.decoded) {
    return nonDecision(observation.status) || observation.status === 200 ? "not-verified" : "fail";
  }
  if (!observation.bound) {
    return "fail";
  }
  const value = observation.answer?.[field];
  if (value === expected) {
    return "pass";
  }
  if (value === contradictory) {
    return "fail";
  }
  return "not-verified";
}

function lifecycleWriteOutcome(observation: ReturnType<typeof lifecycleObservation>): Decision {
  if (observation.status === 429 || observation.status >= 500 || !observation.decoded) {
    return "not-verified";
  }
  return observation.bound && observation.answer?.error === "current_authentication_required" ? "pass" : "fail";
}

function issuedCredentialOutcome(body: Readonly<Record<string, unknown>>, status: number): Decision {
  if (text(body.access_token) || text(body.refresh_token)) {
    return "fail";
  }
  if (status === 400 && body.error === "invalid_grant") {
    return "pass";
  }
  return "not-verified";
}

function unresolved(source: string, missingInput: string): AssertionOutcome {
  return { outcome: "not-verified", missingInput: `${source}: ${missingInput}` };
}

function completeGrantDetails(value: unknown, mode?: "continuous" | "single_use"): boolean {
  const details = rows(value);
  const detail = object(details[0]);
  const grant = object(detail.grant);
  const subject = object(grant.subject);
  const client = object(grant.client);
  const source = object(grant.source);
  const streams = rows(grant.streams);
  const streamShape = streams.every((row) => {
    const stream = object(row);
    const fields = stringList(stream.fields);
    const required = stringList(stream.required_fields, true);
    const instances = stringList(stream.instance_ids);
    const resources = "resources" in stream ? stringList(stream.resources) : undefined;
    const time = object(stream.time_constraint);
    const hasTimeConstraint = "time_constraint" in stream;
    return (
      typeof stream.name === "string" &&
      instances !== undefined &&
      instances.length > 0 &&
      fields !== undefined &&
      fields.length > 0 &&
      required?.every((field) => fields.includes(field)) &&
      (resources === undefined || resources.length > 0) &&
      (!hasTimeConstraint ||
        (text(time.field) !== undefined &&
          (time.type === "date" || time.type === "date-time") &&
          (text(time.since) !== undefined || text(time.until) !== undefined)))
    );
  });
  const hasProcessing = "processing_permissions" in grant;
  const processing = hasProcessing ? stringList(grant.processing_permissions) : undefined;
  const processingValid = !hasProcessing || processing !== undefined;
  const aiTraining = processing?.includes("https://pdpp.dev/processing/ai_training") ?? false;
  return (
    details.length === 1 &&
    detail.type === "https://pdpp.dev/data-access" &&
    grant.version === "0.1.0" &&
    text(grant.grant_id) !== undefined &&
    text(grant.issued_at) !== undefined &&
    text(subject.id) !== undefined &&
    text(client.client_id) !== undefined &&
    text(source.kind) !== undefined &&
    text(source.id) !== undefined &&
    text(object(grant.source_declaration).version) !== undefined &&
    text(grant.purpose_code) !== undefined &&
    text(grant.access_mode) !== undefined &&
    (!mode || grant.access_mode === mode) &&
    processingValid &&
    (!aiTraining || text(grant.expires_at) !== undefined) &&
    streams.length > 0 &&
    streamShape
  );
}

function stringList(value: unknown, allowEmpty = false): string[] | undefined {
  if (
    !(Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0)) ||
    new Set(value).size !== value.length
  ) {
    return undefined;
  }
  if (!allowEmpty && value.length === 0) {
    return undefined;
  }
  return value as string[];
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

function lifecycleObservation(response: Awaited<ReturnType<OAuth["lifecycle"]>>, grantId: string) {
  const [entry] = rows(object(response.json).grants);
  const answer = object(entry);
  const decoded =
    response.status === 200 &&
    typeof answer.grant_id === "string" &&
    (typeof answer.read_state === "string" || typeof answer.error === "string");
  return { status: response.status, answer: decoded ? answer : undefined, decoded, bound: answer.grant_id === grantId };
}

function combines(decisions: readonly ("pass" | "fail" | "not-verified")[]): AssertionOutcome["outcome"] {
  if (decisions.includes("fail")) {
    return "fail";
  }
  if (decisions.includes("not-verified")) {
    return "not-verified";
  }
  return "pass";
}

function nonDecision(status: number): boolean {
  return status === 408 || status === 429 || (status >= 300 && status < 400) || status >= 500;
}

/** The first record keys the case and its fault; `alsoObserves` are further records the case observes. */
function defineCase(
  id: TokenLifecycleFault,
  slug: string,
  run: FamilyCase<"tokens">["run"],
  alsoObserves: readonly string[] = [],
  verdict?: FamilyCase<"tokens">["verdict"]
): FamilyCase<"tokens"> {
  return {
    caseId: `${id}/${slug}`,
    family: "tokens",
    requirements: requirementRecords([id, ...alsoObserves]),
    run,
    ...(verdict && { verdict }),
  };
}

const revocationStatus = defineCase("AS-8", "token-family-immediate-introspection-revocation", async (family) => {
  const end = input(family.controls?.endGrant, "Synthetic owner revocation control");
  const as = await oauth(family);
  const granted = await issue(family, as);
  input(tokenObservation(await family.introspect(granted.token)).active === true, "Initially active token status");
  await end(granted.id, "keep");
  const after = tokenObservation(await family.introspect(granted.token));
  if (after.active === true) {
    return observed(
      "Local token status or RFC 7662 response after owner revocation",
      false,
      "",
      "Introspection still reported the revoked grant's token active."
    );
  }
  if (after.active !== false) {
    return unresolved("Token status after owner revocation", "A decoded post-revocation active decision");
  }
  return observed(
    "Local token status or RFC 7662 response after owner revocation",
    true,
    "The previously active token became inactive as soon as its grant was revoked.",
    "Introspection did not report the revoked grant's token inactive."
  );
});

const binding = defineCase("AS-9", "token-family-one-grant-token-binding", async (family) => {
  const as = await oauth(family);
  const first = await issue(family, as);
  const second = await issue(family, as);
  const status = tokenObservation(await family.introspect(first.token));
  const secondStatus = tokenObservation(await family.introspect(second.token));
  if (first.id !== second.id && first.token === second.token) {
    return observed(
      "Two independent Core token exchanges and introspection for each token",
      false,
      "",
      "Independent grants reused one access-token identity."
    );
  }
  if (
    status.active === true &&
    (status.body.pdpp_token_kind !== "client" ||
      status.body.client_id !== family.client.id ||
      status.body.grant_id !== first.id)
  ) {
    return observed(
      "Two independent Core token exchanges and introspection for each token",
      false,
      "",
      "The first token resolved to a different client or grant."
    );
  }
  if (secondStatus.active === true && secondStatus.body.grant_id !== second.id) {
    return observed(
      "Two independent Core token exchanges and introspection for each token",
      false,
      "",
      "The second token resolved to a different grant."
    );
  }
  if (status.active === undefined || secondStatus.active === undefined) {
    return unresolved(
      "Token introspection for both independent exchanges",
      "Decoded token decisions for both issued tokens"
    );
  }
  return observed(
    "Two independent Core token exchanges and introspection for each token",
    first.id !== second.id &&
      first.token !== second.token &&
      status.active === true &&
      secondStatus.active === true &&
      status.body.pdpp_token_kind === "client" &&
      status.body.client_id === family.client.id &&
      status.body.grant_id === first.id &&
      secondStatus.body.grant_id === second.id &&
      first.details.length === 1 &&
      isDeepStrictEqual(status.body.authorization_details, first.details) &&
      isDeepStrictEqual(secondStatus.body.authorization_details, second.details),
    "The first Core client token resolved to exactly its own grant.",
    "The introspection context did not identify exactly the grant covered by the first client token."
  );
});

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep the ordered clock, token and replay observations together so their precedence stays visible.
const singleUseWindow = defineCase("AS-10", "token-family-first-single-use-window", async (family) => {
  const advance = input(family.controls?.advanceTo, "Controlled clock for the single-use read window");
  input(family.approve, "Owner approval control that sets a grant expiry");
  const expiresAt = new Date(Math.floor((Date.now() + DAY) / 1000) * 1000);
  const as = await oauth(family);
  const granted = await issue(family, as, true, {
    expiresAt: expiresAt.toISOString().replace(FRACTION, "Z"),
  });
  const status = tokenObservation(await family.introspect(granted.token));
  if (status.active !== true) {
    return unresolved("Initial single-use token introspection", "A decoded active status with the token expiry");
  }
  const opened = epoch(granted.grant.issued_at);
  const grantExpiry = epoch(granted.grant.expires_at);
  input(Number.isFinite(grantExpiry), "Issued single-use grant expiry");
  const deadline =
    typeof status.body.exp === "number" && Number.isSafeInteger(status.body.exp) ? status.body.exp * 1000 : Number.NaN;
  const initial = await family.read(granted.token);
  const initialBody = await initial
    .clone()
    .json()
    .catch(() => undefined);
  if (
    initial.status !== 200 ||
    initial.headers.get("PDPP-Version") !== "0.1" ||
    !Array.isArray(object(initialBody).data)
  ) {
    return unresolved("Initial single-use Core read", "A decoded working read before the single-use deadline");
  }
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
  const after = tokenObservation(await family.introspect(granted.token));
  if (after.active === true) {
    return observed(
      "Single-use read, introspection and a second issuance attempt across the original token deadline",
      false,
      "",
      "The first token remained active at the end of its read window."
    );
  }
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
    read.headers.get("PDPP-Version") === "0.1" &&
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
  const replayDetails = rows(issuanceBody.authorization_details);
  const replayGrant = object(object(replayDetails[0]).grant);
  if (readServed || (reissued && replayGrant.grant_id === granted.id)) {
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
    return unresolved(
      "Single-use token after its deadline",
      "A decoded inactive status, token refusal and grant-bound invalid_grant issuance refusal"
    );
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
  const continuous = await issue(family, as);
  const single = await issue(family, as, true);
  if (text(single.body.refresh_token)) {
    return observed(
      "Continuous and single-use Core token responses",
      false,
      "",
      "The response for a single-use-only grant included a refresh credential."
    );
  }
  if (!(completeGrantDetails(continuous.details, "continuous") && completeGrantDetails(single.details, "single_use"))) {
    return unresolved(
      "Continuous and single-use Core token responses",
      "Complete decoded grants confirming the independent continuous and single-use candidates"
    );
  }
  return observed(
    "Continuous and single-use Core token responses",
    true,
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
    const after = lifecycleObservation(await as.lifecycle(first.id), first.id);
    await advance(endedAt + 120_000);
    const retried = await as.revoke(refresh, { pdpp_disposition: "delete" });
    if (!after.decoded) {
      if (nonDecision(after.status) || after.status === 200) {
        return unresolved(
          "Lifecycle assessment after restart",
          `A decoded terminal answer; observed HTTP ${after.status}.`
        );
      }
      return observed(
        "Confidential revocation and lifecycle queries before interruption, after restart, and after retry",
        false,
        "",
        "The AS refused a valid lifecycle query after restart or retry."
      );
    }
    const afterAnswer = after.answer ?? {};
    const terminal = (answer: Record<string, unknown>) =>
      answer.read_state === "revoked" &&
      answer.held_data === "erase" &&
      Number.isFinite(epoch(answer.ended_at)) &&
      text(object(answer.erasure).instruction_id) !== undefined;
    if (!(after.bound && terminal(afterAnswer)) || epoch(afterAnswer.ended_at) !== epoch(before.ended_at)) {
      return observed(
        "Confidential revocation and lifecycle queries before interruption, after restart, and after retry",
        false,
        "",
        "Retry changed the original ending time or erasure instruction."
      );
    }
    if (retried.status !== 200) {
      return unresolved(
        "Revocation retry response after durable lifecycle state was observed",
        `A decoded HTTP 200 retry acknowledgment; observed HTTP ${retried.status}.`
      );
    }
    const retry = lifecycleObservation(await as.lifecycle(first.id), first.id);
    if (!retry.decoded) {
      return unresolved(
        "Lifecycle assessment after revocation retry",
        `A decoded terminal answer; observed HTTP ${retry.status}.`
      );
    }
    const retryAnswer = retry.answer ?? {};
    if (
      !(retry.bound && terminal(retryAnswer)) ||
      epoch(retryAnswer.ended_at) !== epoch(before.ended_at) ||
      !isDeepStrictEqual(retryAnswer.erasure, afterAnswer.erasure)
    ) {
      return observed(
        "Confidential revocation and lifecycle queries before interruption, after restart, and after retry",
        false,
        "",
        "Retry changed the original ending time or erasure instruction."
      );
    }
    return observed(
      "Confidential revocation and lifecycle queries before interruption, after restart, and after retry",
      afterAnswer.read_state === "revoked" &&
        afterAnswer.held_data === "erase" &&
        epoch(afterAnswer.ended_at) === epoch(before.ended_at) &&
        text(object(afterAnswer.erasure).instruction_id) !== undefined &&
        epoch(retryAnswer.ended_at) === epoch(before.ended_at) &&
        isDeepStrictEqual(retryAnswer.erasure, afterAnswer.erasure),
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
  if (!(completeGrantDetails(first.details) && completeGrantDetails(body.authorization_details))) {
    return observed(
      "Initial and refreshed token response authorization details",
      false,
      "",
      "The successful refresh response omitted the required data-access detail type or complete grant fields."
    );
  }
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
  const query = lifecycleObservation(await as.lifecycle(first.id, first.token), first.id);
  const write = lifecycleObservation(
    await as.lifecycle(first.id, first.token, { pdpp_disposition: "delete" }),
    first.id
  );
  const held = lifecycleObservation(
    await as.lifecycle(first.id, input(first.refresh, "Current refresh credential")),
    first.id
  );
  const queryOutcome = lifecycleFieldOutcome(query, "read_state", "revoked", "active");
  const writeOutcome = lifecycleWriteOutcome(write);
  const heldOutcome = lifecycleFieldOutcome(held, "held_data", "permitted", "erase");
  const outcome = combines([queryOutcome, writeOutcome, heldOutcome]);
  if (outcome === "not-verified") {
    return unresolved(
      "Retired-token query, disposition write and authenticated held-data query",
      "Decoded query, write and held-data decisions; a rate-limited or unavailable write remains open"
    );
  }
  return observed(
    "Retired-token query, disposition write and authenticated held-data query",
    outcome === "pass",
    "The retired token queried its grant, its disposition write was refused, and held data remained permitted.",
    "The retired token was refused for its own query, its disposition was accepted, or the held-data state changed."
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
    const after = lifecycleObservation(await as.lifecycle(first.id, refresh), first.id);
    if (!after.decoded) {
      if (nonDecision(after.status) || after.status === 200) {
        return unresolved(
          "Lifecycle query after acknowledged erasure",
          `A decoded effective erasure instruction; observed HTTP ${after.status}.`
        );
      }
      return observed(
        "Lifecycle queries before and after acknowledged erasure",
        false,
        "",
        "The AS refused a valid lifecycle query after acknowledging erasure."
      );
    }
    if (!after.bound || after.answer?.read_state === "active" || after.answer?.held_data === "permitted") {
      return observed(
        "Lifecycle queries before and after acknowledged erasure",
        false,
        "",
        "The AS returned a positive held-data assessment after acknowledging erasure."
      );
    }
    const instruction = object(after.answer?.erasure);
    const effective = text(instruction.effective_at);
    const accepted = text(instruction.accepted_at);
    const stopUseBy = text(instruction.stop_use_by);
    if (
      after.answer?.held_data !== "erase" ||
      !text(instruction.instruction_id) ||
      !effective ||
      !accepted ||
      !stopUseBy ||
      !Number.isFinite(epoch(effective)) ||
      !Number.isFinite(epoch(accepted)) ||
      !Number.isFinite(epoch(stopUseBy))
    ) {
      return unresolved("Lifecycle query after acknowledged erasure", "A decoded effective erasure instruction");
    }
    return observed(
      "Lifecycle queries before and after acknowledged erasure",
      true,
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
  const token = text(body.access_token);
  if (text(body.refresh_token) || (token && response.status !== 200)) {
    return observed(
      "Recovery exchange, lifecycle query, introspection and ordinary read",
      false,
      "",
      "The recovery exchange issued an unauthorized refresh credential or token in a non-success reply."
    );
  }
  if (!token || response.status !== 200) {
    return unresolved("Lifecycle recovery token exchange", "A decoded successful recovery token response");
  }
  const stateResponse = await as.lifecycle(grant.id, token).catch(() => undefined);
  const status = await family.introspect(token).catch(() => undefined);
  const read = await family.read(token).catch(() => undefined);
  const state = stateResponse ? lifecycleObservation(stateResponse, grant.id) : undefined;
  const readBody = await read
    ?.clone()
    .json()
    .catch(() => undefined);
  const challenge = read?.headers.get("WWW-Authenticate") ?? "";
  const assessmentOutcome = state ? lifecycleFieldOutcome(state, "read_state", "revoked", "active") : "not-verified";
  const introspection = tokenObservation(status);
  let introspectionOutcome: Decision = "not-verified";
  if (introspection.active === false) {
    introspectionOutcome = "pass";
  }
  if (introspection.active === true) {
    introspectionOutcome = "fail";
  }
  let readOutcome: Decision = "not-verified";
  if (read?.status === 200 && Array.isArray(object(readBody).data) && (object(readBody).data as unknown[]).length > 0) {
    readOutcome = "fail";
  } else if (
    read?.status === 401 &&
    BEARER_CHALLENGE.test(challenge) &&
    INVALID_TOKEN_CHALLENGE.test(challenge) &&
    object(object(readBody).error).code === "authentication_error"
  ) {
    readOutcome = "pass";
  }
  let exchangeOutcome: Decision = "fail";
  if (
    !text(body.refresh_token) &&
    response.status === 200 &&
    isDeepStrictEqual(body.authorization_details, requested)
  ) {
    exchangeOutcome = "pass";
  }
  const outcome = combines([assessmentOutcome, introspectionOutcome, readOutcome, exchangeOutcome]);
  if (outcome === "not-verified") {
    return unresolved(
      "Recovery exchange, lifecycle query, introspection and ordinary read",
      "Decoded lifecycle-only exchange, inactive-token decision and RS refusal"
    );
  }
  return observed(
    "Recovery exchange, lifecycle query, introspection and ordinary read",
    outcome === "pass",
    "Recovery restored lifecycle access for the original grant and conveyed neither read access nor a refresh token.",
    "The recovery exchange did not preserve the grant's lifecycle-only scope."
  );
});

const endedByOwner = defineCase("AS-44c", "token-family-owner-ending-yields-no-token", async (family) => {
  const end = input(family.controls?.endGrant, "Synthetic owner revocation control");
  const as = await oauth(family);
  const granted = await issue(family, as);
  const refresh = input(granted.refresh, "Refresh credential of a continuous grant");
  await end(granted.id, "keep");
  const refreshed = await as.refresh(refresh);
  const refreshBody = object(refreshed.json);
  const lifecycle = lifecycleObservation(await as.lifecycle(granted.id, refresh), granted.id);
  const refreshOutcome = issuedCredentialOutcome(refreshBody, refreshed.status);
  const lifecycleOutcome = lifecycleFieldOutcome(lifecycle, "read_state", "revoked", "active");
  const outcome = combines([refreshOutcome, lifecycleOutcome]);
  if (outcome === "not-verified") {
    return unresolved(
      "Refresh exchange and lifecycle assessment after the owner ended the grant",
      `A credential-free invalid_grant refusal and decoded ended-grant lifecycle answer; refresh returned HTTP ${refreshed.status}.`
    );
  }
  return observed(
    "Refresh exchange and lifecycle assessment after the owner ended the grant",
    outcome === "pass",
    "The refresh exchange issued no token for the ended grant, and its assessment reported it revoked.",
    "The AS issued a token on the refresh path, or assessed the ended grant as active."
  );
});

const endedByExpiry = defineCase("AS-44c", "token-family-expiry-yields-no-token", async (family) => {
  const advance = input(family.controls?.advanceTo, "Controlled clock for the grant expiry");
  input(family.approve, "Owner approval control that sets a grant expiry");
  const expiresAt = new Date(Math.floor((Date.now() + DAY) / 1000) * 1000);
  const as = await oauth(family);
  const granted = await issue(family, as, false, { expiresAt: expiresAt.toISOString().replace(FRACTION, "Z") });
  const refresh = input(granted.refresh, "Refresh credential of a continuous grant");
  input(tokenObservation(await family.introspect(granted.token)).active === true, "Initially active token status");
  await advance(expiresAt.getTime() + 1000);
  const token = tokenObservation(await family.introspect(granted.token));
  const refreshed = await as.refresh(refresh);
  const refreshBody = object(refreshed.json);
  const lifecycle = lifecycleObservation(await as.lifecycle(granted.id, refresh), granted.id);
  let tokenOutcome: Decision = "not-verified";
  if (token.active === true) {
    tokenOutcome = "fail";
  }
  if (token.active === false) {
    tokenOutcome = "pass";
  }
  const refreshOutcome = issuedCredentialOutcome(refreshBody, refreshed.status);
  const lifecycleOutcome = lifecycleFieldOutcome(lifecycle, "read_state", "expired", "active");
  const outcome = combines([tokenOutcome, refreshOutcome, lifecycleOutcome]);
  if (outcome === "not-verified") {
    return unresolved(
      "Introspection, refresh exchange and lifecycle assessment after the grant's expiry",
      `Decoded inactive, invalid_grant and expired lifecycle decisions; refresh returned HTTP ${refreshed.status}.`
    );
  }
  return observed(
    "Introspection, refresh exchange and lifecycle assessment after the grant's expiry",
    outcome === "pass",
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
    const after = lifecycleObservation(await as.lifecycle(granted.id), granted.id);
    if (!after.decoded) {
      if (nonDecision(after.status) || after.status === 200) {
        return unresolved(
          "Late lifecycle query for the ended grant",
          `A decoded late terminal answer; observed HTTP ${after.status}.`
        );
      }
      return observed(
        "Lifecycle assessments right after the ending and over a year later",
        false,
        "",
        "The AS refused a valid late lifecycle query."
      );
    }
    const answer = after.answer ?? {};
    const firstErasure = object(before.erasure);
    const lateErasure = object(answer.erasure);
    const sameInstant = epoch(answer.ended_at) === epoch(before.ended_at);
    const retentionCommon = answer.read_state === "revoked" && sameInstant;
    return {
      byRecord: {
        "AS-44i": observed(
          "Lifecycle answer for the ended grant after a long interval",
          retentionCommon,
          "The AS retained the grant's terminal state and ending instant.",
          "The AS changed or lost the grant's terminal state or ending instant."
        ),
        "7.23-34": observed(
          "Lifecycle grant binding after a long interval",
          after.bound,
          "The lifecycle answer remained bound to the requested grant.",
          "The lifecycle answer lost or changed the requested grant binding."
        ),
        "7.23-35": observed(
          "Erasure instruction after a long interval",
          isDeepStrictEqual(lateErasure, firstErasure),
          "The AS retained the same erasure instruction.",
          "The AS lost or changed the erasure instruction while no completion was reported."
        ),
      },
    };
  },
  ["7.23-34", "7.23-35"],
  "per-record"
);

const inactiveBearer = defineCase("RS-19", "token-family-rejects-unknown-bearer", async (family) => {
  const grant = await issue(family, await oauth(family));
  const control = await family.read(grant.token);
  const controlBody = await control
    .clone()
    .json()
    .catch(() => undefined);
  if (
    control.status !== 200 ||
    control.headers.get("PDPP-Version") !== "0.1" ||
    !Array.isArray(object(controlBody).data)
  ) {
    return unresolved("Working Core read control", "A decoded successful Core read before the unknown-token probe");
  }
  const refused = await family.read("token-family-unknown-bearer");
  const challenge = refused.headers.get("WWW-Authenticate") ?? "";
  const error = object(
    object(
      await refused
        .clone()
        .json()
        .catch(() => undefined)
    ).error
  );
  const decodedRefusal =
    refused.status === 401 &&
    BEARER_CHALLENGE.test(challenge) &&
    INVALID_TOKEN_CHALLENGE.test(challenge) &&
    error.code === "authentication_error";
  if (
    refused.status === 429 ||
    refused.status >= 500 ||
    refused.status < 200 ||
    (refused.status >= 300 && refused.status < 400) ||
    refused.status === 404
  ) {
    return unresolved("Unknown-token RS decision", `A decoded 401 Bearer refusal; observed HTTP ${refused.status}.`);
  }
  if (refused.status !== 401 && refused.status >= 200 && refused.status < 300) {
    return observed(
      "Ordinary Core exchange with an unknown bearer",
      false,
      "",
      "The RS served an ordinary read with an unknown bearer."
    );
  }
  return observed(
    "Ordinary Core exchange with an unknown bearer",
    decodedRefusal,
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
].map((testCase) => {
  const assessed = judged(testCase);
  return assessed.caseId === "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed"
    ? { ...assessed, verdict: "per-record" as const }
    : assessed;
});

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
