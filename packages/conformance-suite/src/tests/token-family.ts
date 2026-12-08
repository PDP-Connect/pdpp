// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { TokenLifecycleFamily, TokenOwnerChoice, TokenRoute } from "../harness/families/tokens.ts";
import { TokenFamilyCapture } from "../harness/families/tokens.ts";
import { isNonDecision, request } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionOutcome, AssessedAssertion } from "../report/result.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { judged } from "./case-judgements.ts";

const BEARER_CHALLENGE = /^\s*Bearer\b/iu;
const BEARER_SCHEME = /^\s*Bearer\b(?<parameters>[\s\S]*?)(?=,\s*(?:Basic|Digest)\b|$)/iu;
const INVALID_TOKEN_PARAMETER = /error\s*=\s*["']invalid_token["']/iu;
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
    return observation.decodedRefusal ? "fail" : "not-verified";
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

function bearerInvalidToken(challenge: string): boolean {
  const bearer = challenge.match(BEARER_SCHEME);
  return bearer !== null && INVALID_TOKEN_PARAMETER.test(bearer.groups?.parameters ?? "");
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
    (grant.access_mode === "continuous" || grant.access_mode === "single_use") &&
    (!mode || grant.access_mode === mode) &&
    processingValid &&
    (!aiTraining || text(grant.expires_at) !== undefined) &&
    streams.length > 0 &&
    streamShape
  );
}

function normalizedDetails(value: unknown): readonly unknown[] {
  return rows(value).map((raw) => {
    const detail = object(raw);
    const grant = object(detail.grant);
    return {
      ...detail,
      grant: {
        ...grant,
        streams: rows(grant.streams).map((rawStream) => {
          const stream = object(rawStream);
          return {
            ...stream,
            ...(Array.isArray(stream.required_fields) && {
              required_fields: [...stream.required_fields].sort((a, b) => String(a).localeCompare(String(b))),
            }),
          };
        }),
      },
    };
  });
}

function sameGrantDetails(first: unknown, second: unknown): boolean {
  return isDeepStrictEqual(normalizedDetails(first), normalizedDetails(second));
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

const routes = {
  pushed_authorization_request_endpoint: "POST PAR endpoint",
  pdpp_grant_lifecycle_endpoint: "POST lifecycle endpoint",
  revocation_endpoint: "POST revocation endpoint",
  token_endpoint: "POST token endpoint (authorization code)",
} as const;

function tokenRoute(grantType: string | undefined, replay: boolean) {
  if (replay) {
    return "POST token endpoint (repeated authorization code)";
  }
  return grantType === "refresh_token" ? "POST token endpoint (refresh)" : routes.token_endpoint;
}

interface CapturingTokenFamily extends TokenLifecycleFamily {
  readonly capture: TokenFamilyCapture;
}

async function oauth(family: CapturingTokenFamily) {
  const { capture } = family;
  const metadata = capture.response(
    "GET AS metadata",
    await request(family.metadataUrl, family.metadataUrl, { redirect: "manual" })
  );
  input(metadata.status === 200, "RFC 8414 metadata");
  const document = object(metadata.json);
  const { client } = family;
  const endpoint = (name: string) => input(text(document[name]), `RFC 8414 ${name}`);
  const post = async (name: keyof typeof routes, fields: Record<string, string>, replay = false) => {
    const response = await request(family.metadataUrl, endpoint(name), {
      body: new URLSearchParams(fields).toString(),
      headers: { ...client.headers, "Content-Type": "application/x-www-form-urlencoded" },
      method: "POST",
      redirect: "manual",
    });
    const route = name === "token_endpoint" ? tokenRoute(fields.grant_type, replay) : routes[name];
    return capture.response(route, response);
  };
  let lastRedemption: Record<string, string> | undefined;
  return {
    /** Redeem the last authorization code again: a second issuance attempt against the same grant. */
    redeemAgain: () => post("token_endpoint", input(lastRedemption, "A previous authorization code redemption"), true),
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
        const approval = capture.response(
          "GET authorization endpoint",
          await request(family.metadataUrl, endpoint("authorization_endpoint"), { query, redirect: "manual" })
        );
        input(approval.status === 302, "Approved synthetic authorization");
        location = approval.headers.get("location");
      }
      input(location, "Authorization callback");
      const callback = input(URL.parse(location as string, client.redirectUri), "Decoded authorization callback URL");
      const redirect = new URL(client.redirectUri);
      const matchesRedirect = callback.origin === redirect.origin && callback.pathname === redirect.pathname;
      const hasExpectedState = callback.searchParams.get("state") === state;
      capture.approval(callback.searchParams.has("code"), matchesRedirect, hasExpectedState);
      input(matchesRedirect && hasExpectedState, "Authorization response bound to this transaction");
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
    headers: response.headers,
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
  const decodedRefusal =
    response.status >= 400 &&
    response.status < 500 &&
    !isNonDecision(response.status) &&
    !!text(object(response.json).error);
  return {
    status: response.status,
    answer: decoded ? answer : undefined,
    decoded,
    decodedRefusal,
    bound: answer.grant_id === grantId,
  };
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

// Required reply routes are tied to the duty, not to whichever setup endpoint replied first.
const PASS_ROUTES: Partial<Record<string, readonly TokenRoute[]>> = {
  "P4-5": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "S10-revocation-10": ["POST revocation endpoint"],
  "S10-revocation-13": ["POST revocation endpoint"],
  "AS-8": ["Token introspection"],
  "AS-9": ["POST token endpoint (authorization code)", "Token introspection"],
  "AS-10": ["Token introspection", "RS ordinary read", "POST token endpoint (repeated authorization code)"],
  "AS-20": ["POST token endpoint (authorization code)", "POST token endpoint (refresh)", "Token introspection"],
  "AS-25": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "AS-32": ["POST token endpoint (refresh)", "Token introspection"],
  "AS-35": ["POST token endpoint (authorization code)", "POST token endpoint (refresh)"],
  "AS-39": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "AS-40": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "AS-44c": ["POST token endpoint (refresh)", "POST lifecycle endpoint"],
  "AS-47": [
    "POST token endpoint (authorization code)",
    "POST lifecycle endpoint",
    "Token introspection",
    "RS ordinary read",
  ],
  "RS-19": ["RS ordinary read"],
};

/** The first record keys the case and its fault; `alsoObserves` are further records the case observes. */
function defineCase(
  id: string,
  slug: string,
  run: (family: CapturingTokenFamily) => ReturnType<FamilyCase<"tokens">["run"]>,
  alsoObserves: readonly string[] = [],
  verdict?: FamilyCase<"tokens">["verdict"]
): FamilyCase<"tokens"> {
  return {
    caseId: `${id}/${slug}`,
    family: "tokens",
    requirements: requirementRecords([id, ...alsoObserves]),
    async run(family) {
      const capture = new TokenFamilyCapture();
      const outcome = await run({
        ...family,
        capture,
        introspect: async (token) => capture.introspection(await family.introspect(token)),
      });
      return "byRecord" in outcome ? outcome : capture.attach(outcome, "case", PASS_ROUTES[id]);
    },
    ...(verdict && { verdict }),
  };
}

const revocationStatus = defineCase(
  "AS-8",
  "token-family-immediate-introspection-revocation",
  async (family) => {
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
  },
  ["S10-revocation-20"]
);

const binding = defineCase("AS-9", "token-family-one-grant-token-binding", async (family) => {
  const as = await oauth(family);
  const first = await issue(family, as);
  const second = await issue(family, as);
  if (first.id !== second.id && first.token === second.token) {
    return observed(
      "Two independent Core token exchanges and introspection for each token",
      false,
      "",
      "Independent grants reused one access-token identity."
    );
  }
  const [statusRaw, secondStatusRaw] = await Promise.all([
    family.introspect(first.token).catch(() => undefined),
    family.introspect(second.token).catch(() => undefined),
  ]);
  const status = tokenObservation(statusRaw);
  const secondStatus = tokenObservation(secondStatusRaw);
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
  if (
    secondStatus.active === true &&
    (secondStatus.body.client_id !== family.client.id || secondStatus.body.grant_id !== second.id)
  ) {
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
  if (
    first.id !== second.id &&
    first.token !== second.token &&
    status.active === true &&
    secondStatus.active === true &&
    status.body.pdpp_token_kind === "client" &&
    status.body.client_id === family.client.id &&
    status.body.grant_id === first.id &&
    secondStatus.body.client_id === family.client.id &&
    secondStatus.body.grant_id === second.id &&
    first.details.length === 1 &&
    completeGrantDetails(first.details) &&
    completeGrantDetails(second.details) &&
    sameGrantDetails(status.body.authorization_details, first.details) &&
    sameGrantDetails(secondStatus.body.authorization_details, second.details)
  ) {
    return unresolved(
      "Core token binding",
      "A multi-data-access-detail request refused with invalid_authorization_details when no companion binding is declared"
    );
  }
  return observed(
    "Two independent Core token exchanges and introspection for each token",
    false,
    "",
    "The introspection context did not identify exactly the grant covered by each client token."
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
  let deadline = Number.NaN;
  if (typeof status.body.exp === "number" && Number.isSafeInteger(status.body.exp)) {
    deadline = status.body.exp * 1000;
  } else if (typeof granted.body.expires_in === "number" && finitePositive(granted.body.expires_in)) {
    deadline = opened + granted.body.expires_in * 1000;
  }
  const initial = await family.read(granted.token);
  const initialBody = await family.capture.readBody(initial);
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
  const read = await family.read(granted.token).catch(() => undefined);
  // A second issuance against the consumed grant, outside the window and outside any refresh family.
  // Not observed here: atomicity of the consumption under concurrent redemption, and a later token of
  // a refresh family inside the window (a single-use grant has no refresh token, AS-20).
  const readBody = await family.capture.readBody(read);
  const again = await as.redeemAgain().catch(() => undefined);
  const readServed =
    read?.status === 200 &&
    read.headers.get("PDPP-Version") === "0.1" &&
    typeof readBody === "object" &&
    readBody !== null &&
    Array.isArray((readBody as { data?: unknown }).data) &&
    (readBody as { data: readonly unknown[] }).data.length > 0;
  const readRefused =
    read?.status === 401 &&
    BEARER_CHALLENGE.test(read.headers.get("WWW-Authenticate") ?? "") &&
    bearerInvalidToken(read.headers.get("WWW-Authenticate") ?? "") &&
    object(object(readBody).error).code === "authentication_error";
  const issuanceBody = object(again?.json);
  const replayDetails = rows(issuanceBody.authorization_details);
  const replayGrant = object(object(replayDetails[0]).grant);
  const reissued =
    !!again && again.status >= 200 && again.status < 300 && typeof issuanceBody.access_token === "string";
  const issuanceRefused =
    !!again && again.status === 400 && issuanceBody.error === "invalid_grant" && replayGrant.grant_id === granted.id;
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
  if (read && read.status === 200 && !readServed) {
    return unresolved("Post-expiry single-use Core read", "A decoded Core read decision for the issued grant");
  }
  if (after.active !== false || !(readRefused || readServed) || !issuanceRefused) {
    return unresolved(
      "Single-use token after its deadline",
      "A decoded inactive status, token refusal and grant-bound invalid_grant issuance refusal"
    );
  }
  return unresolved(
    "Single-use grant consumption",
    "An issuance decision independently bound to the consumed grant, plus atomic first-token consumption and refresh-family behavior"
  );
});

const NO_STORE_REPLY = /\bno-store\b/iu;

const noStoreReply = (headers: Headers) =>
  NO_STORE_REPLY.test(headers.get("Cache-Control") ?? "") && headers.get("Pragma")?.trim() === "no-cache";

/** Combines decisions: any observed failure wins, then an undecided part leaves the record open. */
function allDecided(parts: readonly (boolean | undefined)[]): boolean | undefined {
  if (parts.includes(false)) {
    return false;
  }
  return parts.includes(undefined) ? undefined : true;
}

/** Whether both family-linked access tokens are inactive: undefined until both are decided. */
function accessInactiveDecision(statuses: readonly { readonly active: boolean | undefined }[]): boolean | undefined {
  if (statuses.some(({ active }) => active === true)) {
    return false;
  }
  return statuses.every(({ active }) => active === false) ? true : undefined;
}

function decided(
  source: string,
  decision: boolean | undefined,
  success: string,
  failure: string,
  missingInput: string
): AssertionOutcome {
  return decision === undefined ? unresolved(source, missingInput) : observed(source, decision, success, failure);
}

/** After a superseded token's replay: is the successor refresh token refused, and are the family's access tokens inactive? */
async function familyAfterReplay(
  family: CapturingTokenFamily,
  as: OAuth,
  successorRefresh: string,
  accessTokens: readonly string[]
) {
  const successor = await as.refresh(successorRefresh).catch(() => undefined);
  const successorRefused =
    successor === undefined || isNonDecision(successor.status)
      ? undefined
      : successor.status === 400 && object(successor.json).error === "invalid_grant";
  const statuses = (
    await Promise.all(accessTokens.map((token) => family.introspect(token).catch(() => undefined)))
  ).map(tokenObservation);
  return { successorRefused, statuses, accessInactive: accessInactiveDecision(statuses) };
}

/** The AS-20 record's outcome once the superseded token's replay has been observed. */
function replayOutcome(
  replayRefused: boolean,
  accessInactive: boolean | undefined,
  reuseDecision: boolean | undefined
): AssertionOutcome {
  const source = "Continuous refresh family rotation and replay handling";
  if (!replayRefused) {
    return observed(source, false, "", "Reusing a superseded refresh token did not return invalid_grant.");
  }
  if (accessInactive === false) {
    return observed(
      source,
      false,
      "",
      "A family-linked access token remained active after superseded refresh-token replay."
    );
  }
  if (accessInactive === undefined) {
    return unresolved(
      "Continuous refresh family status",
      "Decoded inactive decisions for both family-linked access tokens"
    );
  }
  if (reuseDecision === undefined) {
    return unresolved("Continuous refresh family replay", "A decoded refusal of the successor refresh token");
  }
  return observed(
    "Single-use response plus continuous refresh rotation and replay handling",
    reuseDecision,
    "Only the continuous grant received refresh authority; rotation and reuse ended the family.",
    "The single-use response carried refresh authority or continuous-family replay was not contained."
  );
}

const refreshEligibility = defineCase(
  "AS-20",
  "token-family-no-single-use-refresh-token",
  async (family) => {
    const { capture } = family;
    const as = await oauth(family);
    const single = await issue(family, as, true);
    const continuous = await issue(family, as).catch(() => undefined);
    const candidateHasRefresh = !!text(single.body.refresh_token);
    // S10-18 needs only the single-use response: a data-access response covering only single-use grants carries no refresh credential.
    const noRefresh = completeGrantDetails(single.details, "single_use")
      ? observed(
          "Single-use token response",
          !candidateHasRefresh,
          "The response for a single-use-only grant carried no refresh credential.",
          "The response for a single-use-only grant included a refresh credential."
        )
      : unresolved("Single-use token response", "Complete decoded single-use grant details");
    const replies: Headers[] = [single.headers];
    let reuse = unresolved(
      "Superseded refresh replay and successor refresh",
      "A decoded invalid_grant reply to the superseded refresh token, and a refused successor refresh token"
    );
    let familyStatus = unresolved(
      "Family-linked access token status",
      "Decoded inactive decisions for both family-linked access tokens"
    );
    let supersededAuthenticates = unresolved(
      "Lifecycle query with the superseded refresh token",
      "A decoded lifecycle answer for the grant"
    );
    let grantAfterReplay = unresolved("Grant state after the superseded token's replay", "A decoded lifecycle answer");
    const finish = (asOutcome: AssertionOutcome) => ({
      byRecord: {
        "AS-20": capture.attach(asOutcome, "case", PASS_ROUTES["AS-20"]),
        "S10-token-security-10": capture.attach(
          decided(
            "Successful token responses",
            replies.every(noStoreReply),
            "Each successful token response carried Cache-Control no-store and Pragma no-cache.",
            "A successful token response omitted Cache-Control no-store or Pragma no-cache.",
            "Headers of the successful token responses"
          ),
          "case",
          ["POST token endpoint (authorization code)"]
        ),
        "S10-token-security-18": capture.attach(noRefresh, "case", ["POST token endpoint (authorization code)"]),
        "S10-token-security-16": capture.attach(reuse, "case", ["POST token endpoint (refresh)"]),
        "S10-token-security-17": capture.attach(familyStatus, "case", ["Token introspection"]),
        "P8-1": capture.attach(reuse, "case", ["POST token endpoint (refresh)", "Token introspection"]),
        "P8-2": capture.attach(grantAfterReplay, "case", ["POST lifecycle endpoint"]),
        "P8-3": capture.attach(supersededAuthenticates, "case", ["POST lifecycle endpoint"]),
      },
    });
    if (!continuous) {
      return finish(
        candidateHasRefresh
          ? observed(
              "Single-use token response",
              false,
              "",
              "The response for a single-use-only grant included a refresh credential."
            )
          : unresolved("Continuous token candidate", "An independently decoded continuous-grant token response")
      );
    }
    replies.push(continuous.headers);
    if (
      !(completeGrantDetails(continuous.details, "continuous") && completeGrantDetails(single.details, "single_use"))
    ) {
      return finish(
        unresolved(
          "Continuous and single-use Core token responses",
          "Complete decoded grants confirming the independent continuous and single-use candidates"
        )
      );
    }
    if (candidateHasRefresh) {
      return finish(
        observed(
          "Continuous and single-use Core token responses",
          false,
          "",
          "The response for a single-use-only grant included a refresh credential."
        )
      );
    }
    const originalRefresh = input(continuous.refresh, "Continuous grant refresh token");
    const rotated = await as.refresh(originalRefresh).catch(() => undefined);
    if (rotated?.status !== 200 || !text(object(rotated.json).access_token)) {
      return finish(
        unresolved("Continuous refresh rotation", "A decoded refresh response that issues a successor token")
      );
    }
    replies.push(rotated.headers);
    const successorRefresh = text(object(rotated.json).refresh_token);
    if (!successorRefresh) {
      return finish(unresolved("Continuous refresh rotation", "A replacement refresh token for the continuous grant"));
    }
    if (successorRefresh === originalRefresh) {
      return finish(
        observed(
          "Continuous refresh family rotation and replay handling",
          false,
          "",
          "The successful refresh reused its prior refresh credential."
        )
      );
    }
    const replay = await as.refresh(originalRefresh).catch(() => undefined);
    const replayBody = object(replay?.json);
    if (!replay) {
      return finish(unresolved("Superseded refresh replay", "A decoded replay decision for the old refresh token"));
    }
    if (isNonDecision(replay.status) || replay.status === 401 || replay.status === 403 || replay.status === 404) {
      return finish(
        unresolved("Superseded refresh replay", `A decoded invalid_grant decision; observed HTTP ${replay.status}.`)
      );
    }
    if (!(text(replayBody.error) || text(replayBody.access_token) || text(replayBody.refresh_token))) {
      return finish(unresolved("Superseded refresh replay", "A decoded issuance or OAuth error in the replay reply"));
    }
    const replayRefused = replay.status === 400 && replayBody.error === "invalid_grant";
    const accessTokens = [continuous.token, text(object(rotated.json).access_token) as string];
    const { successorRefused, accessInactive } = await familyAfterReplay(family, as, successorRefresh, accessTokens);
    const reuseDecision = allDecided([replayRefused, successorRefused, accessInactive]);
    reuse = decided(
      "Superseded refresh replay and successor refresh",
      reuseDecision,
      "Reuse returned invalid_grant, the family's access tokens were inactive, and the successor refresh token was refused.",
      replayRefused
        ? "The superseded refresh token's family was not ended: a family-linked access token or the successor refresh token stayed usable."
        : "Reusing a superseded refresh token did not return invalid_grant.",
      "Decoded replay, successor refresh and access-token decisions"
    );
    familyStatus = decided(
      "Family-linked access token status",
      accessInactive,
      "Both family-linked access tokens reported inactive after the superseded token's replay.",
      "A family-linked access token remained active after superseded refresh-token replay.",
      "Decoded inactive decisions for both family-linked access tokens"
    );
    const supersededReply = await as.lifecycle(continuous.id, originalRefresh).catch(() => undefined);
    if (supersededReply) {
      const answer = lifecycleObservation(supersededReply, continuous.id);
      supersededAuthenticates = lifecycleCheck(
        "Lifecycle query with the superseded refresh token",
        answer,
        () => true,
        "The superseded refresh token authenticated a lifecycle query for its grant.",
        "The superseded refresh token did not authenticate a valid lifecycle query for its grant."
      );
      grantAfterReplay = lifecycleCheck(
        "Grant state after the superseded token's replay",
        answer,
        stillPermitted,
        "After the replay the grant did not end, and no erasure instruction exists.",
        "The replay ended the grant or recorded an erasure instruction.",
        "P8-3"
      );
    }
    return finish(replayOutcome(replayRefused, accessInactive, reuseDecision));
  },
  [
    "S10-token-security-10",
    "S10-token-security-16",
    "S10-token-security-17",
    "S10-token-security-18",
    "P8-1",
    "P8-2",
    "P8-3",
  ],
  "per-record"
);

/**
 * A lifecycle answer checked against one duty. A decoded refusal of a query fails the duty, unless `blockedBy` names
 * the record whose failure produced the refusal: then this duty stays open, and that record carries the failure.
 */
/** An RFC 7009 reply: HTTP 200 acknowledges, a decoded refusal fails, and a reply the stand-in cannot decode stays open. */
function revocationReply(source: string, status: number, success: string, refused: string): AssertionOutcome {
  if (status === 200) {
    return observed(source, true, success, "");
  }
  if (isNonDecision(status)) {
    return unresolved(source, `A decoded HTTP 200 acknowledgment; observed ${status}.`);
  }
  return observed(source, false, "", refused);
}

function lifecycleCheck(
  source: string,
  observation: ReturnType<typeof lifecycleObservation>,
  holds: (answer: Readonly<Record<string, unknown>>) => boolean,
  success: string,
  failure: string,
  blockedBy?: string
): AssertionOutcome {
  if (!observation.decoded) {
    if (!observation.decodedRefusal) {
      return unresolved(source, `A decoded lifecycle answer; observed HTTP ${observation.status}.`);
    }
    return blockedBy === undefined
      ? observed(source, false, "", failure)
      : {
          outcome: "not-verified",
          missingInput: `${source}: the AS refused the query with HTTP ${observation.status}, a failure ${blockedBy} decides`,
          blockedBy,
        };
  }
  return observed(source, observation.bound && holds(observation.answer ?? {}), success, failure);
}

/** One outcome from several checks: any observed failure wins, then an open check leaves the record open. */
function allOutcomes(source: string, success: string, parts: readonly AssertionOutcome[]): AssertionOutcome {
  const failing = parts.find((part) => part.outcome === "fail");
  if (failing) {
    return failing;
  }
  const open = parts.find((part) => part.outcome !== "pass");
  if (open) {
    return open;
  }
  return { outcome: "pass", evidence: [{ source, observation: success }] };
}

const endedByRevocation = (answer: Readonly<Record<string, unknown>>) => answer.read_state === "revoked";
const stillPermitted = (answer: Readonly<Record<string, unknown>>) =>
  answer.read_state !== "revoked" && answer.held_data === "permitted";
const endedWithoutDisposition = (answer: Readonly<Record<string, unknown>>) =>
  endedByRevocation(answer) && answer.held_data === "permitted";
const hasInstruction = (answer: Readonly<Record<string, unknown>>) =>
  text(object(answer.erasure).instruction_id) !== undefined;

/** Stops the case at a duty only the named input can show; the run reads Not verified with that input. */
function needsInput(missingInput: string): never {
  throw new MissingFamilyInput(missingInput);
}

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
    family.capture.unacknowledgedRevocation();
    await restart();
    const after = lifecycleObservation(await as.lifecycle(first.id), first.id);
    const afterAnswer = after.answer ?? {};
    const source = "Confidential revocation and lifecycle query after restart";
    const erasedAfterRestart = lifecycleCheck(
      source,
      after,
      (answer) => endedByRevocation(answer) && answer.held_data === "erase" && hasInstruction(answer),
      "Current client authentication conveyed delete for the retired family, and the grant answers revoked with erase after restart.",
      "The AS did not record the conveyed delete for the retired family after the interrupted request."
    );
    const endingKept = lifecycleCheck(
      source,
      after,
      (answer) => endedByRevocation(answer) && epoch(answer.ended_at) === endedAt,
      "Recording the disposition left the revoked grant's read_state and ended_at unchanged.",
      "Recording the disposition changed the read_state or ended_at of an already revoked grant."
    );

    await advance(endedAt + 120_000);
    const retried = await as.revoke(refresh, { pdpp_disposition: "delete" }).catch(() => undefined);
    const retry = lifecycleObservation(await as.lifecycle(first.id), first.id);
    const retrySource = "Revocation retry and lifecycle query after the retry";
    const retryCompletes: AssertionOutcome =
      retried?.status === 200
        ? lifecycleCheck(
            retrySource,
            retry,
            (answer) =>
              endedByRevocation(answer) &&
              answer.held_data === "erase" &&
              epoch(answer.ended_at) === endedAt &&
              isDeepStrictEqual(answer.erasure, afterAnswer.erasure),
            "The retry completed the disposition without restarting the ending or instruction clocks.",
            "The retry did not complete the disposition, or it changed the ending or the instruction."
          )
        : unresolved(
            "Revocation retry response after durable lifecycle state was observed",
            `A decoded HTTP 200 retry acknowledgment; observed HTTP ${retried?.status ?? "no response"}.`
          );
    const retryKeepsInstruction: AssertionOutcome = afterAnswer.erasure
      ? lifecycleCheck(
          retrySource,
          retry,
          (answer) => isDeepStrictEqual(answer.erasure, afterAnswer.erasure) && epoch(answer.ended_at) === endedAt,
          "The retry left the existing instruction's clocks and identifier unchanged.",
          "The retry changed the clocks or identifier of an instruction that already existed."
        )
      : unresolved(
          "Revocation retry against an existing instruction",
          "An instruction recorded before the retry; none existed after the interrupted request"
        );

    return {
      byRecord: {
        "AS-25": family.capture.attach(erasedAfterRestart, "case", ["POST lifecycle endpoint"]),
        "P4-2": family.capture.attach(erasedAfterRestart, "case", ["POST lifecycle endpoint"]),
        "P4-6": family.capture.attach(erasedAfterRestart, "case", ["POST lifecycle endpoint"]),
        "P4-9": family.capture.attach(erasedAfterRestart, "case", ["POST lifecycle endpoint"]),
        "S10-revocation-12a": family.capture.attach(endingKept, "case", ["POST lifecycle endpoint"]),
        "P4-8": family.capture.attach(retryCompletes, "case", ["POST revocation endpoint", "POST lifecycle endpoint"]),
        "S10-revocation-12b": family.capture.attach(retryKeepsInstruction, "case", [
          "POST revocation endpoint",
          "POST lifecycle endpoint",
        ]),
      },
    };
  },
  [
    "P4-2",
    "P4-6",
    "P4-8",
    "P4-9",
    "S10-revocation-12a",
    "S10-revocation-12b",
    "S10-revocation-16",
    "S10-revocation-17",
    "P4-7",
  ],
  "per-record"
);

const refreshResult = defineCase("AS-32", "token-family-refresh-returns-frozen-grant", async (family) => {
  const as = await oauth(family);
  const first = await issue(family, as);
  const next = await as.refresh(input(first.refresh, "Current refresh credential"));
  const body = object(next.json);
  input(next.status === 200 && text(body.access_token) !== undefined, "Observed refresh access token issuance");
  const introspection = tokenObservation(await family.introspect(text(body.access_token) as string));
  if (
    (introspection.status !== undefined && introspection.status !== 200) ||
    !Array.isArray(introspection.body.authorization_details)
  ) {
    return unresolved("Refresh successor introspection", "The introspection authorization_details result");
  }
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
    first.details.length === 1 &&
      sameGrantDetails(body.authorization_details, first.details) &&
      sameGrantDetails(introspection.body.authorization_details, first.details),
    "The refresh response and token introspection carried the same frozen grant as the initial exchange.",
    "The refresh response omitted or changed its covered Core grant."
  );
});

const finiteExpiration = defineCase("AS-35", "token-family-continuous-token-finite-expiration", async (family) => {
  const as = await oauth(family);
  const first = await issue(family, as);
  const status = tokenObservation(await family.introspect(first.token).catch(() => undefined));
  const issuedAt = epoch(first.grant.issued_at);
  input(Number.isFinite(issuedAt), "Issuance time of the continuous grant");
  const hasExpiryEvidence = (
    response: Readonly<Record<string, unknown>>,
    introspection: ReturnType<typeof tokenObservation>
  ) => "expires_in" in response || (introspection.active === true && "exp" in introspection.body);
  const finiteDeadline = (
    response: Readonly<Record<string, unknown>>,
    introspection: ReturnType<typeof tokenObservation>,
    at: number
  ) =>
    (typeof response.expires_in === "number" && finitePositive(response.expires_in)) ||
    (introspection.active === true &&
      typeof introspection.body.exp === "number" &&
      finitePositive(introspection.body.exp) &&
      introspection.body.exp * 1000 > at);
  if (!hasExpiryEvidence(first.body, status)) {
    return unresolved("Continuous token expiry", "Token-response expires_in or introspection exp evidence");
  }
  let hasRefreshFamily = !!first.refresh;
  let successorHasExpiry = true;
  if (first.refresh) {
    const next = await as.refresh(first.refresh).catch(() => undefined);
    if (next?.status !== 200 || !text(object(next.json).access_token)) {
      return unresolved("Continuous token renewal", "A decoded refresh response that issues a successor access token");
    }
    const nextBody = object(next.json);
    const successor = await family.introspect(text(nextBody.access_token) as string).catch(() => undefined);
    const successorStatus = tokenObservation(successor);
    const successorExpiryEvidence = hasExpiryEvidence(nextBody, successorStatus);
    if (!successorExpiryEvidence) {
      return unresolved("Renewed continuous token expiry", "Expiry evidence for the refresh successor");
    }
    successorHasExpiry = finiteDeadline(nextBody, successorStatus, Date.now());
  } else {
    hasRefreshFamily = false;
  }
  const initialHasExpiry = finiteDeadline(first.body, status, issuedAt);
  if (!(initialHasExpiry && successorHasExpiry && hasRefreshFamily)) {
    return observed(
      "Continuous token and refresh observations",
      false,
      "The continuous token and its renewal showed finite expiry.",
      "The observed continuous-token result missed the Core SHOULD for finite expiry or refresh-family renewal."
    );
  }
  return observed(
    "Continuous token response and active introspection",
    true,
    "The token and its refresh successor showed finite expiry.",
    "The continuous access token showed no finite expiry."
  );
});

const historicalQuery = defineCase("AS-39", "token-family-retired-public-query-only", async (family) => {
  input(family.client.authentication === "public", "Public client for historical lifecycle query");
  const end = input(family.controls?.endGrant, "Synthetic owner revocation control");
  const as = await oauth(family);
  const first = await issue(family, as);
  await end(first.id, "keep");
  const queryResponse = await as.lifecycle(first.id, first.token).catch(() => undefined);
  const writeResponse = await as
    .lifecycle(first.id, first.token, { pdpp_disposition: "delete" })
    .catch(() => undefined);
  const query = queryResponse ? lifecycleObservation(queryResponse, first.id) : undefined;
  const write = writeResponse ? lifecycleObservation(writeResponse, first.id) : undefined;
  const writeOutcome = write ? lifecycleWriteOutcome(write) : "not-verified";
  if (writeOutcome === "fail") {
    return observed(
      "Retired-token query, disposition write and authenticated held-data query",
      false,
      "",
      "The retired public client successfully changed held-data disposition."
    );
  }
  const heldResponse = await as
    .lifecycle(first.id, input(first.refresh, "Current refresh credential"))
    .catch(() => undefined);
  const held = heldResponse ? lifecycleObservation(heldResponse, first.id) : undefined;
  const queryOutcome = query ? lifecycleFieldOutcome(query, "read_state", "revoked", "active") : "not-verified";
  const heldOutcome = held ? lifecycleFieldOutcome(held, "held_data", "permitted", "erase") : "not-verified";
  const outcome = combines([queryOutcome, writeOutcome, heldOutcome]);
  if (outcome === "not-verified") {
    return unresolved(
      "Retired-token query, disposition write and authenticated held-data query",
      "Decoded query, write and held-data decisions; a rate-limited or unavailable write remains open"
    );
  }
  if (outcome === "fail") {
    return observed(
      "Retired-token query, disposition write and authenticated held-data query",
      false,
      "",
      "The retired token was refused for its own query, its disposition write was accepted, or held data changed."
    );
  }
  return unresolved(
    "Retired-token query, disposition write and authenticated held-data query",
    "Adapter evidence that lifecycle tokens are stored as digests, can be disabled, and meet the per-client retry interval"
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
      if (!(after.decodedRefusal && after.bound)) {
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
    if (!after.bound) {
      return unresolved(
        "Lifecycle query after acknowledged erasure",
        "A lifecycle result bound to the requested grant"
      );
    }
    if (after.answer?.read_state === "active" || after.answer?.held_data === "permitted") {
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
  const readBody = await family.capture.readBody(read);
  const challenge = read?.headers.get("WWW-Authenticate") ?? "";
  if (rows(object(readBody).data).length > 0) {
    return observed(
      "Recovery exchange, lifecycle query, introspection and ordinary read",
      false,
      "",
      "The RS disclosed records on the lifecycle-only recovery token."
    );
  }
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
    bearerInvalidToken(challenge) &&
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
  const refreshed = await as.refresh(refresh).catch(() => undefined);
  const lifecycleResponse = await as.lifecycle(granted.id, refresh).catch(() => undefined);
  const lifecycle = lifecycleResponse ? lifecycleObservation(lifecycleResponse, granted.id) : undefined;
  const refreshOutcome = refreshed ? issuedCredentialOutcome(object(refreshed.json), refreshed.status) : "not-verified";
  const lifecycleOutcome = lifecycle
    ? lifecycleFieldOutcome(lifecycle, "read_state", "revoked", "active")
    : "not-verified";
  const outcome = combines([refreshOutcome, lifecycleOutcome]);
  if (outcome === "not-verified") {
    return unresolved(
      "Refresh exchange and lifecycle assessment after the owner ended the grant",
      `A credential-free invalid_grant refusal and decoded ended-grant lifecycle answer; refresh returned HTTP ${refreshed?.status ?? "no response"}.`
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
  const token = tokenObservation(await family.introspect(granted.token).catch(() => undefined));
  const refreshed = await as.refresh(refresh).catch(() => undefined);
  const lifecycleResponse = await as.lifecycle(granted.id, refresh).catch(() => undefined);
  const lifecycle = lifecycleResponse ? lifecycleObservation(lifecycleResponse, granted.id) : undefined;
  let tokenOutcome: Decision = "not-verified";
  if (token.active === true) {
    tokenOutcome = "fail";
  }
  if (token.active === false) {
    tokenOutcome = "pass";
  }
  const refreshOutcome = refreshed ? issuedCredentialOutcome(object(refreshed.json), refreshed.status) : "not-verified";
  const lifecycleOutcome = lifecycle
    ? lifecycleFieldOutcome(lifecycle, "read_state", "expired", "active")
    : "not-verified";
  const outcome = combines([tokenOutcome, refreshOutcome, lifecycleOutcome]);
  if (outcome === "not-verified") {
    return unresolved(
      "Introspection, refresh exchange and lifecycle assessment after the grant's expiry",
      `Decoded inactive, invalid_grant and expired lifecycle decisions; refresh returned HTTP ${refreshed?.status ?? "no response"}.`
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
    const { capture } = family;
    if (!after.decoded) {
      const missing = unresolved(
        "Late lifecycle query for the ended grant",
        `A decoded late terminal answer; observed HTTP ${after.status}.`
      );
      const retention = after.decodedRefusal
        ? capture.attach(
            observed(
              "Lifecycle assessments right after the ending and over a year later",
              false,
              "",
              "The AS refused a valid late lifecycle query."
            ),
            "lifecycle"
          )
        : missing;
      return { byRecord: { "AS-44i": retention, "7.23-34": missing, "7.23-35": missing } };
    }
    const answer = after.answer ?? {};
    const firstErasure = object(before.erasure);
    const lateErasure = object(answer.erasure);
    const sameInstant = epoch(answer.ended_at) === epoch(before.ended_at);
    const retentionCommon = after.bound && answer.read_state === "revoked" && sameInstant;
    const sameErasure =
      after.bound &&
      text(lateErasure.instruction_id) === text(firstErasure.instruction_id) &&
      ["accepted_at", "effective_at", "stop_use_by", "completed_at"].every((key) => {
        if (!(key in firstErasure || key in lateErasure)) {
          return true;
        }
        return epoch(firstErasure[key]) === epoch(lateErasure[key]);
      }) &&
      ["instruction_id", "accepted_at", "effective_at", "stop_use_by", "completed_at"].every(
        (key) => !(key in firstErasure) || key in lateErasure
      );
    return {
      byRecord: {
        "AS-44i": capture.attach(
          observed(
            "Lifecycle answer for the ended grant after a long interval",
            retentionCommon,
            "The AS retained the grant's terminal state and ending instant.",
            "The AS changed or lost the grant's terminal state or ending instant."
          ),
          "lifecycle"
        ),
        "7.23-34": capture.attach(
          observed(
            "Lifecycle grant binding after a long interval",
            after.bound,
            "The lifecycle answer remained bound to the requested grant.",
            "The lifecycle answer lost or changed the requested grant binding."
          ),
          "late-lifecycle"
        ),
        "7.23-35": capture.attach(
          observed(
            "Erasure instruction after a long interval",
            sameErasure,
            "The AS retained the same erasure instruction.",
            "The AS lost or changed the erasure instruction while no completion was reported."
          ),
          "lifecycle"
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
  const controlBody = await family.capture.readBody(control);
  if (
    control.status !== 200 ||
    control.headers.get("PDPP-Version") !== "0.1" ||
    !Array.isArray(object(controlBody).data)
  ) {
    return unresolved("Working Core read control", "A decoded successful Core read before the unknown-token probe");
  }
  const refused = await family.read("token-family-unknown-bearer");
  const challenge = refused.headers.get("WWW-Authenticate") ?? "";
  const refusedBody = await family.capture.readBody(refused);
  if (rows(object(refusedBody).data).length > 0) {
    return observed(
      "Ordinary Core exchange with an unknown bearer",
      false,
      "",
      "The RS disclosed records while handling an unknown bearer."
    );
  }
  if (!refusedBody || typeof refusedBody !== "object") {
    return unresolved("Unknown-token RS decision", "A decoded response body for the unknown-bearer read");
  }
  const error = object(object(refusedBody).error);
  const decodedRefusal =
    refused.status === 401 &&
    BEARER_CHALLENGE.test(challenge) &&
    bearerInvalidToken(challenge) &&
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

const refreshRevocation = defineCase(
  "S10-revocation-4",
  "token-family-refresh-revocation-ends-family-tokens",
  async (family) => {
    const { capture } = family;
    const as = await oauth(family);
    const first = await issue(family, as);
    const refresh = input(first.refresh, "First refresh credential");
    const rotated = await as.refresh(refresh);
    input(rotated.status === 200, "Successful refresh rotation");
    const successor = input(text(object(rotated.json).refresh_token), "Replacement refresh credential");
    const reissued = input(text(object(rotated.json).access_token), "Access token issued under the family");
    const revoked = await as.revoke(successor);
    // A public client's lifecycle query presents one token. The grant's access token authenticates it (D2), so the
    // answer does not depend on how the superseded refresh token is treated (P8-3).
    const after = lifecycleObservation(await as.lifecycle(first.id, first.token), first.id);
    const statuses = (
      await Promise.all([first.token, reissued].map((token) => family.introspect(token).catch(() => undefined)))
    ).map(tokenObservation);
    const inactive = decided(
      "Access tokens issued under the revoked family",
      accessInactiveDecision(statuses),
      "Both access tokens issued under the family reported inactive.",
      "An access token issued under the revoked family remained active.",
      "Decoded inactive decisions for both access tokens issued under the family"
    );
    const ended = lifecycleCheck(
      "Lifecycle answer after family revocation",
      after,
      endedByRevocation,
      "The grants the family covers answer revoked.",
      "A grant the family covers did not end.",
      "AS-39"
    );
    const acknowledged = revocationReply(
      "Refresh-family revocation reply",
      revoked.status,
      "The refresh-family revocation was acknowledged.",
      `The refresh-family revocation was refused with HTTP ${revoked.status}.`
    );
    const revocationRoutes = ["POST revocation endpoint", "POST lifecycle endpoint", "Token introspection"] as const;
    const noErasure = lifecycleCheck(
      "Lifecycle answer after family revocation without a disposition",
      after,
      (answer) => answer.held_data === "permitted" && answer.erasure === undefined,
      "The revocation without a disposition left no erasure instruction, and the grant answers permitted.",
      "The revocation without a disposition recorded an erasure instruction, or the grant answers erase.",
      "AS-39"
    );
    const revokedPermitted = lifecycleCheck(
      "Lifecycle answer after family revocation without a disposition",
      after,
      endedWithoutDisposition,
      "The grants end and answer revoked with held_data permitted.",
      "The grant did not answer revoked with held_data permitted.",
      "AS-39"
    );
    return {
      byRecord: {
        "S10-revocation-4": capture.attach(
          allOutcomes("Refresh-family revocation and tokens", "The family's grant and access tokens ended.", [
            ended,
            inactive,
          ]),
          "case",
          [...revocationRoutes]
        ),
        "S10-revocation-9": capture.attach(
          allOutcomes("Disconnect offered as RFC 7009 revocation", "The offered disconnect ended the grant.", [
            acknowledged,
            ended,
          ]),
          "case",
          ["POST revocation endpoint", "POST lifecycle endpoint"]
        ),
        "P5-1": capture.attach(revokedPermitted, "case", ["POST revocation endpoint", "POST lifecycle endpoint"]),
        "P5-2": capture.attach(noErasure, "case", ["POST revocation endpoint", "POST lifecycle endpoint"]),
      },
    };
  },
  ["S10-revocation-9", "P5-1", "P5-2"],
  "per-record"
);

const accessRevocation = defineCase(
  "S10-revocation-5",
  "token-family-access-revocation-scope",
  async (family) => {
    const { capture } = family;
    const as = await oauth(family);
    const covered = await issue(family, as);
    const single = await issue(family, as, true);
    await as.revoke(covered.token, { token_type_hint: "access_token" });
    await as.revoke(single.token, { token_type_hint: "access_token" });
    const coveredToken = tokenObservation(await family.introspect(covered.token));
    const singleToken = tokenObservation(await family.introspect(single.token));
    // A public client's lifecycle query presents one token: the covered grant's refresh token, the single-use grant's access token.
    const coveredGrant = lifecycleObservation(
      await as.lifecycle(covered.id, input(covered.refresh, "Refresh credential of the covered grant")),
      covered.id
    );
    const singleGrant = lifecycleObservation(await as.lifecycle(single.id, single.token), single.id);
    const coveredInactive = decided(
      "Access token covered by a refresh-token family, after its revocation",
      accessInactiveDecision([coveredToken]),
      "The revoked access token reported inactive.",
      "The revoked access token remained active.",
      "A decoded inactive decision for the revoked access token"
    );
    const singleInactive = decided(
      "Access token covered by no family, after its revocation",
      accessInactiveDecision([singleToken]),
      "The revoked single-use access token reported inactive.",
      "The revoked single-use access token remained active.",
      "A decoded inactive decision for the revoked single-use access token"
    );
    const coveredGrantLive = lifecycleCheck(
      "Grant covered by a refresh-token family, after its access token's revocation",
      coveredGrant,
      stillPermitted,
      "Revoking the access token left the covered grant in place, with held_data permitted.",
      "Revoking one access token ended the grant a refresh-token family covers."
    );
    const singleGrantEnded = lifecycleCheck(
      "Grant covered by no family, after its access token's revocation",
      singleGrant,
      (answer) => endedByRevocation(answer) && answer.held_data === "permitted",
      "Revoking the access token ended the grant no family covers, with revoked and permitted.",
      "The grant no family covers did not end when its access token was revoked.",
      "AS-39"
    );
    const accessRoutes = ["POST revocation endpoint", "Token introspection", "POST lifecycle endpoint"] as const;
    return {
      byRecord: {
        "S10-revocation-5": capture.attach(
          allOutcomes("Access tokens after their revocation", "Each revoked access token became inactive.", [
            coveredInactive,
            singleInactive,
          ]),
          "case",
          [...accessRoutes]
        ),
        "S10-revocation-6": capture.attach(
          allOutcomes(
            "Grants after access-token revocation, with and without a covering family",
            "The covered grant stayed live and the uncovered grant ended.",
            [coveredGrantLive, singleGrantEnded]
          ),
          "case",
          [...accessRoutes]
        ),
        "P5-3": capture.attach(
          allOutcomes(
            "Covered access token and its grant after revocation",
            "Revoking the access token ended only that token.",
            [coveredInactive, coveredGrantLive]
          ),
          "case",
          [...accessRoutes]
        ),
        "P5-4": capture.attach(singleGrantEnded, "case", [...accessRoutes]),
      },
    };
  },
  ["S10-revocation-6", "P5-3", "P5-4"],
  "per-record"
);

const publicSuperseded = defineCase(
  "P4-5",
  "token-family-public-superseded-revocation-records-no-disposition",
  async (family) => {
    input(family.client.authentication === "public", "Registered public client without token-endpoint authentication");
    const as = await oauth(family);
    const first = await issue(family, as);
    const refresh = input(first.refresh, "First refresh credential");
    const rotated = await as.refresh(refresh);
    input(rotated.status === 200, "Successful refresh rotation");
    await as.revoke(refresh, { pdpp_disposition: "delete" });
    const after = lifecycleObservation(await as.lifecycle(first.id, first.token), first.id);
    const outcome = lifecycleCheck(
      "Lifecycle answer after a public client presents only a superseded refresh token",
      after,
      (answer) => endedWithoutDisposition(answer) && answer.erasure === undefined,
      "The grant ended and no disposition was recorded for the superseded token.",
      "The superseded token conveyed a disposition, or the grant did not end as revoked.",
      "AS-39"
    );
    return outcome;
  },
  [],
  undefined
);

const dispositionValues = defineCase(
  "S10-revocation-13",
  "token-family-disposition-parameter-values",
  async (family) => {
    const as = await oauth(family);
    const granted = await issue(family, as);
    const refresh = input(granted.refresh, "Refresh credential for the disposition values");
    const refused = await as.revoke(refresh, { pdpp_disposition: "purge" });
    const accepted = await as.revoke(refresh, { pdpp_disposition: "keep" });
    const source = "Revocation requests with pdpp_disposition values purge and keep";
    if (isNonDecision(refused.status) || isNonDecision(accepted.status)) {
      return unresolved(source, "Decoded replies to a rejected value and to keep");
    }
    const refusedRight = refused.status === 400 && object(refused.json).error === "invalid_request";
    const keptRight = accepted.status === 200;
    return observed(
      source,
      refusedRight && keptRight,
      "A value other than keep or delete was refused with invalid_request, and keep was accepted.",
      refusedRight
        ? "The AS did not accept keep, which an RFC 7009 AS supporting pdpp_disposition must accept."
        : "A value other than keep or delete was not refused with invalid_request."
    );
  },
  [],
  undefined
);

const revocationAdvertised = defineCase(
  "S10-revocation-10",
  "token-family-advertised-revocation-endpoint",
  async (family) => {
    const as = await oauth(family);
    const probe = await as.revoke(`unissued-${randomBytes(12).toString("base64url")}`);
    const source = "Advertised revocation_endpoint answering an RFC 7009 request";
    return revocationReply(
      source,
      probe.status,
      "The advertised revocation_endpoint acknowledged an unissued token with HTTP 200.",
      `The advertised revocation_endpoint answered an RFC 7009 request with HTTP ${probe.status}.`
    );
  },
  [],
  undefined
);

// Duties this stand-in cannot decide: each case names the input that would decide it, and the run reads Not verified
// with that input for every record the case cites.
const sharedCredentialEnding = defineCase(
  "AS-26",
  "token-family-shared-credential-ending",
  async () =>
    needsInput(
      "Owner-approved grants that share one credential, with one ended by owner action; the token stand-in issues one grant per credential"
    ),
  ["S10-revocation-7"],
  "every-record"
);

const receiptTimeView = defineCase(
  "P4-3",
  "token-family-receipt-time-view",
  async () =>
    needsInput(
      "An owner receipt view showing the receipt time recorded for an erasure instruction and the deletion date it implies"
    ),
  ["P4-4", "S10-revocation-15"],
  "every-record"
);

const changedRetry = defineCase("S10-revocation-19", "token-family-retry-authorizes-no-new-disposition", async () =>
  needsInput(
    "A matching retry, by the client that recorded a revocation, that carries a new scope, disposition or report with the revoked credential"
  )
);

const restoredHistory = defineCase(
  "AS-44a",
  "token-family-restored-history-fails-closed",
  async () =>
    needsInput(
      "A restore fixture: the terminal-event history restored from a backup or with a lost suffix, through a declared restore path, followed by lifecycle queries, introspection and refresh"
    ),
  ["AS-44d", "AS-44e", "D4-1", "D4-3", "D4-6", "D4-7", "D4-8", "D4-9", "D4-10"],
  "every-record"
);

const unavailableHistory = defineCase(
  "AS-44g",
  "token-family-history-unavailable-owner-requests",
  async () =>
    needsInput(
      "A fixture that takes the terminal-event history out of service, sends an owner revocation, disposition or erasure request, then re-establishes the history"
    ),
  ["7.23-22b", "7.23-23b", "D4-4"],
  "every-record"
);

const restoreAcrossPaths = defineCase(
  "D1-1",
  "token-family-restore-across-issuance-paths",
  async () =>
    needsInput(
      "A restore fixture: a backup in which an acknowledged revocation's grant and tokens are live, restored, then refresh, code and device exchanges, minted-token re-delivery, a package fan-out call, a lifecycle write and introspection"
    ),
  ["D1-2", "D1-4", "D1a-1", "D1a-2", "D1a-3", "D1a-4", "D1a-6", "D1a-8"],
  "every-record"
);

const durabilityStatement = defineCase(
  "D4-2",
  "token-family-durability-statement-matches-exercise",
  async () =>
    needsInput(
      "The AS's published durability statement, to compare with the failure domains and rollback path a history-loss fixture exercises"
    ),
  ["7.23-2", "7.23-30", "7.23-31", "7.23-32"],
  "every-record"
);

const eventRecording = defineCase("AS-44b", "token-family-events-recorded-before-disclosure", async () =>
  needsInput(
    "A durable event store observed before each response that discloses or relies on a lifecycle event, and the grant and instruction identifiers issued across restarts"
  )
);

const perGrantResults = defineCase("AS-44h", "token-family-per-grant-results", async () =>
  needsInput("An owner action that ends several grants at once, with the result recorded for each grant")
);

const tokenDigests = defineCase("7-1718-0", "token-digests-at-rest", async () =>
  needsInput("Inspection of the AS's token store, to see the representation it keeps for each issued token")
);

const historyCompaction = defineCase("7.23-36b", "token-history-compaction", async () =>
  needsInput(
    "A control that compacts the AS's resolved history to terminal records, then a restore, replay or later issuance attempt against the compacted history"
  )
);

const processingStopTime = defineCase("7-1822-0", "token-family-processing-stop-time", async () =>
  needsInput(
    "A processing stop time the owner was shown, and processing authority the AS returned before or after that time"
  )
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
  endedByOwner,
  endedByExpiry,
  bindingsKept,
  inactiveBearer,
  refreshRevocation,
  accessRevocation,
  publicSuperseded,
  dispositionValues,
  revocationAdvertised,
  sharedCredentialEnding,
  receiptTimeView,
  changedRetry,
  restoredHistory,
  unavailableHistory,
  restoreAcrossPaths,
  durabilityStatement,
  eventRecording,
  perGrantResults,
  tokenDigests,
  historyCompaction,
  processingStopTime,
].map((testCase) => {
  const assessed = judged(testCase);
  return assessed.caseId === "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed"
    ? { ...assessed, verdict: "per-record" as const }
    : assessed;
});

/** Duties the token stand-in cannot express, each Not verified with the input it lacks. */
export const TOKEN_LIFECYCLE_EVIDENCE_GAPS: readonly AssessedAssertion[] = requirementRecords([
  "7.23-36",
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
