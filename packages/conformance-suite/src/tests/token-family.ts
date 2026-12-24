// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import { requireProductRepair, restartStepFits } from "../harness/case-time-limit.ts";
import { LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import { restoreStage } from "../harness/restore-timeline.ts";
import type { CaseStop } from "../harness/case-stop.ts";
import { established, isStop, needed, stop } from "../harness/case-stop.ts";
import type {
  CapturedLifecycleDuties,
  CapturedTokenIntrospectionLifecycle,
  TokenLifecycleFamily,
  TokenOwnerChoice,
  TokenRoute,
} from "../harness/families/tokens.ts";
import type { CompanionAuthorization } from "../harness/families/authorization.ts";
import { ownerEndingResult, TokenFamilyCapture } from "../harness/families/tokens.ts";
import { waitForCaseWallClock } from "../harness/case-time-limit.ts";
import { REVOCATION_PROPAGATION } from "./lifecycle-case.ts";
import { unavailableMember } from "../harness/family.ts";
import { basicCredentials, type ClientProof, provenForm } from "../harness/kit/client-proof.ts";
import { grantSchemaViolations } from "../harness/grant-schema.ts";
import { isNonDecision, request } from "../harness/http.ts";
import { publishedCode } from "../harness/published-failure.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { disruptiveCase, arrange } from "../harness/runner.ts";
import type { AssertionOutcome, AssessedAssertion } from "../report/result.ts";
import type { TestedExample } from "../report/tested-example.ts";
import { SAMPLED_PASS_NOTE } from "../report/tested-example.ts";
import { INPUT, isUndecidedOutcome, reason, VERDICT_SEVERITY } from "../report/verdict.ts";
import { SEPARATED_INTROSPECTION_NEED } from "./target-inputs.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { judged } from "./case-judgements.ts";
import { lifecycleDiscoveryBlock } from "./lifecycle-case.ts";
import { answeredGrantEnding, requestedGrantEnding, waitPastEnding } from "./real-grant-expiry.ts";
import { cacheLapse } from "./resource-family-separated.ts";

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

type Decision = "pass" | "fail" | "undecided";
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
    return observation.decodedRefusal ? "fail" : "undecided";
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
  return "undecided";
}

function lifecycleWriteOutcome(observation: ReturnType<typeof lifecycleObservation>): Decision {
  if (observation.status === 429 || observation.status >= 500 || !observation.decoded) {
    return "undecided";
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
  return "undecided";
}

/** A stop built in place, as the outcome a helper returns. */
const stoppedOutcome = (stopped: CaseStop): AssertionOutcome => stopped.outcome;

/** The answer decided nothing about `source`: it lacked `absent`, so the case runs again once the server supplies it. */
function unresolved(source: string, absent: string): AssertionOutcome {
  return { outcome: "inconclusive", reason: reason.rerun(`${source}: ${absent}`) };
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

function compareCoreStrings(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/** Canonicalize only Core sets; do not sort arrays in extension/profile data. */
function normalizedSet(value: unknown): unknown {
  return Array.isArray(value) && value.every((member) => typeof member === "string")
    ? [...value].sort(compareCoreStrings)
    : value;
}

function normalizedDetails(value: unknown): readonly unknown[] {
  return rows(value).map((raw) => {
    const detail = object(raw);
    const grant = object(detail.grant);
    const streams = rows(grant.streams).map((rawStream) => {
      const stream = object(rawStream);
      return {
        ...stream,
        fields: normalizedSet(stream.fields),
        required_fields: normalizedSet(stream.required_fields),
        instance_ids: normalizedSet(stream.instance_ids),
        ...("resources" in stream && { resources: normalizedSet(stream.resources) }),
      };
    });
    return {
      ...detail,
      grant: {
        ...grant,
        ...("processing_permissions" in grant && {
          processing_permissions: normalizedSet(grant.processing_permissions),
        }),
        streams: streams.sort((left, right) =>
          compareCoreStrings(String(object(left).name ?? ""), String(object(right).name ?? ""))
        ),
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

export interface CapturingTokenFamily extends TokenLifecycleFamily {
  readonly capture: TokenFamilyCapture;
}

/** A transport that sends each request through the target's own client entry. */
function entryFetch(entry: (request: Request) => Promise<Response>): typeof fetch {
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    entry(new Request(input, init))) as typeof fetch;
}

/** A pushed authorization request the product refused, carried out of `authorize` for a caller that measures the refusal. */
export class PushedRequestRefused extends Error {
  readonly reply: { readonly status: number; readonly json: unknown };
  constructor(reply: { readonly status: number; readonly json: unknown }) {
    super(`The pushed authorization request was refused (${reply.status}).`);
    this.reply = reply;
  }
}

export async function oauth(
  family: CapturingTokenFamily,
  client: TokenLifecycleFamily["client"] = family.client,
  options: { readonly surfaceRefusedRequest?: boolean } = {}
) {
  const { capture } = family;
  const metadata = capture.response(
    "GET AS metadata",
    await request(family.metadataUrl, family.metadataUrl, { redirect: "manual" })
  );
  established(metadata.status === 200, reason.fixture("rfc-8414-metadata", "RFC 8414 metadata"));
  const document = object(metadata.json);
  const endpoint = (name: string) => {
    const label = `RFC 8414 ${name}`;
    if (name === "pdpp_grant_lifecycle_endpoint") {
      const blocked = lifecycleDiscoveryBlock(metadata, family.metadataUrl, label);
      if (blocked) throw blocked;
    }
    return needed(text(document[name]), reason.fixture(`rfc-8414-${name}`, label));
  };
  const post = async (
    name: keyof typeof routes,
    fields: FormFields,
    replay = false,
    prove: () => ClientProof = client.authenticate ?? (() => ({ headers: client.headers ?? {} }))
  ) => {
    const send = () => {
      const proof = prove();
      return request(family.metadataUrl, endpoint(name), {
        body: provenForm(new URLSearchParams(fields as Record<string, string>), proof).toString(),
        headers: { ...proof.headers, "Content-Type": "application/x-www-form-urlencoded" },
        method: "POST",
        redirect: "manual",
      });
    };
    const response = name === "revocation_endpoint" && family.aroundRevocation ? await family.aroundRevocation(send) : await send();
    const grantType = Array.isArray(fields) ? undefined : fields.grant_type;
    const route = name === "token_endpoint" ? tokenRoute(grantType, replay) : routes[name];
    return capture.response(route, response);
  };
  let lastRedemption: Record<string, string> | undefined;
  /** An owner-approved authorization code with the form that redeems it, nothing redeemed yet. */
  async function authorize(details: readonly unknown[], choice?: TokenOwnerChoice): Promise<Record<string, string>> {
    // A recovery request asks for no new grant, so the owner's decision on it has no end date to choose.
    const recovery = details.some((detail) => object(detail).type === LIFECYCLE_RECOVERY);
    const expiryChoice = client.id === family.expiryClient?.id && !recovery ? family.expiryClientChoice?.() : undefined;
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
    // Token probes can arrange grants using direct authorization. The authorization family tests PAR itself.
    let query: Record<string, string> = parameters;
    if (family.authorizationEntry !== "direct" && text(document.pushed_authorization_request_endpoint)) {
      const pushed = await post("pushed_authorization_request_endpoint", parameters);
      if (options.surfaceRefusedRequest && pushed.status !== 201) {
        throw new PushedRequestRefused(pushed);
      }
      established(
        pushed.status === 201,
        reason.fixture("accepted-pushed-authorization-request", "Accepted pushed authorization request")
      );
      const uri = needed(text(object(pushed.json).request_uri), reason.fixture("par-request-uri", "PAR request URI"));
      query = { client_id: client.id, request_uri: uri };
    }
    let location: string | null | undefined;
    if (family.approve) {
      const owner = new URL(endpoint("authorization_endpoint"));
      for (const [name, value] of Object.entries(query)) {
        owner.searchParams.set(name, value);
      }
      location = await family.approve(owner.href, choice ?? expiryChoice, { state, redirectUri: client.redirectUri });
    } else {
      established(
        !choice,
        reason.fixture("owner-approval-control-owner-chosen", "Owner approval control for an owner-chosen grant")
      );
      const approval = capture.response(
        "GET authorization endpoint",
        await request(family.metadataUrl, endpoint("authorization_endpoint"), { query, redirect: "manual" })
      );
      established(
        approval.status === 302,
        reason.fixture("approved-synthetic-authorization", "Approved synthetic authorization")
      );
      location = approval.headers.get("location");
    }
    needed(location, reason.fixture("authorization-callback", "Authorization callback"));
    const callback = needed(
      URL.parse(location as string, client.redirectUri),
      reason.fixture("decoded-authorization-callback-url", "Decoded authorization callback URL")
    );
    const redirect = new URL(client.redirectUri);
    const matchesRedirect = callback.origin === redirect.origin && callback.pathname === redirect.pathname;
    const hasExpectedState = callback.searchParams.get("state") === state;
    capture.approval(callback.searchParams.has("code"), matchesRedirect, hasExpectedState);
    established(
      matchesRedirect && hasExpectedState,
      reason.fixture("authorization-response-bound-transaction", "Authorization response bound to this transaction")
    );
    const callbackError = callback.searchParams.get("error");
    const code = needed(
      callback.searchParams.get("code"),
      reason.fixture(
        "approved-authorization-code",
        `Approved authorization code (the callback carried ${callbackError === null ? "no error" : `error ${publishedCode(callbackError)}`})`
      )
    );
    lastRedemption = {
      grant_type: "authorization_code",
      client_id: client.id,
      redirect_uri: client.redirectUri,
      code,
      code_verifier: verifier,
    };
    return lastRedemption;
  }
  /** What the AS first answers to a request, sent with no owner approval. A refusal of its details comes before any owner step. */
  async function firstAnswer(
    details: readonly unknown[]
  ): Promise<{ readonly status: number; readonly error: string | undefined }> {
    const parameters = {
      client_id: client.id,
      redirect_uri: client.redirectUri,
      response_type: "code",
      code_challenge: createHash("sha256").update(randomBytes(32).toString("base64url")).digest("base64url"),
      code_challenge_method: "S256",
      state: randomBytes(16).toString("base64url"),
      authorization_details: JSON.stringify(details),
    };
    if (family.authorizationEntry !== "direct" && text(document.pushed_authorization_request_endpoint)) {
      const pushed = await post("pushed_authorization_request_endpoint", parameters);
      return { status: pushed.status, error: text(object(pushed.json).error) };
    }
    const response = capture.response(
      "First answer to a two-detail authorization request",
      await request(family.metadataUrl, endpoint("authorization_endpoint"), {
        query: parameters,
        redirect: "manual",
        ...(family.request && { fetch: entryFetch(family.request) }),
      })
    );
    const location = response.headers.get("location");
    const redirected = location ? URL.parse(location, client.redirectUri)?.searchParams.get("error") : undefined;
    return { status: response.status, error: text(object(response.json).error) ?? redirected ?? undefined };
  }
  return {
    /** The authorization server's decoded RFC 8414 metadata, as read for this case. */
    metadata: document,
    firstAnswer,
    /** Redeem the last authorization code again: a second issuance attempt against the same grant. */
    redeemAgain: () =>
      post(
        "token_endpoint",
        needed(
          lastRedemption,
          reason.fixture("previous-authorization-code-redemption", "A previous authorization code redemption")
        ),
        true
      ),
    authorize,
    async exchange(details: readonly unknown[], choice?: TokenOwnerChoice) {
      return post("token_endpoint", await authorize(details, choice));
    },
    /** One redemption of an authorization code, as one of several sent at the same moment. */
    redeem: (form: Record<string, string>) => post("token_endpoint", form),
    refresh: (token: string) =>
      post("token_endpoint", { grant_type: "refresh_token", client_id: client.id, refresh_token: token }),
    revoke: (token: string, fields: Record<string, string> = {}) =>
      post("revocation_endpoint", { client_id: client.id, token, token_type_hint: "refresh_token", ...fields }),
    /** The same revocation with the given proof in place of the client's own authentication. */
    revokeWithProof: (proof: ClientProof, token: string, fields: Record<string, string> = {}) =>
      post(
        "revocation_endpoint",
        { client_id: client.id, token, token_type_hint: "refresh_token", ...fields },
        false,
        () => proof
      ),
    /** The same revocation with no client authentication headers: only the client_id and token are sent. */
    revokeUnauthenticated: (token: string, fields: Record<string, string> = {}) =>
      post(
        "revocation_endpoint",
        { client_id: client.id, token, token_type_hint: "refresh_token", ...fields },
        false,
        () => ({})
      ),
    lifecycle: (id: string, token?: string, fields: Record<string, string> = {}) =>
      post("pdpp_grant_lifecycle_endpoint", { grant_id: id, ...(token && { token }), ...fields }),
    /** A lifecycle form exactly as given, with an optional proof in place of the client's own. */
    lifecycleForm: (fields: FormFields, proof?: ClientProof) =>
      post("pdpp_grant_lifecycle_endpoint", fields, false, proof && (() => proof)),
  };
}

/** Client authentication the product must refuse: this client's own kind of proof made with a wrong key, else a wrong secret. */
const wrongProof = (client: TokenLifecycleFamily["client"]): ClientProof =>
  client.misauthenticate?.() ?? { headers: { Authorization: basicCredentials(client.id, randomBytes(24).toString("base64url")) } };

/** A form body: a map for single-valued fields, or ordered pairs when a field repeats (grant_id). */
type FormFields = Readonly<Record<string, string>> | [string, string][];

type OAuth = Awaited<ReturnType<typeof oauth>>;

async function issue(family: TokenLifecycleFamily, as: OAuth, singleUse = false, choice?: TokenOwnerChoice) {
  const response = await as.exchange(
    [singleUse ? { ...family.ordinaryDetail, access_mode: "single_use" } : family.ordinaryDetail],
    choice
  );
  established(
    response.status === 200,
    reason.fixture(
      singleUse ? "single-use-token-exchange" : "continuous-token-exchange",
      singleUse ? "Single-use token exchange" : "Continuous token exchange"
    )
  );
  const body = object(response.json);
  const details = rows(body.authorization_details);
  const grant = object(object(details[0]).grant);
  return {
    token: needed(text(body.access_token), reason.fixture("first-access-token", "First access token")),
    refresh: text(body.refresh_token),
    grant,
    id: needed(
      text(grant.grant_id) ?? family.legacyGrantIdForSetup?.(body),
      reason.fixture("grant-id-issued-access-token", "Grant ID issued with the access token")
    ),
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

function combines(decisions: readonly Decision[]): Decision {
  if (decisions.includes("fail")) {
    return "fail";
  }
  if (decisions.includes("undecided")) {
    return "undecided";
  }
  return "pass";
}

// Required reply routes are tied to the duty, not to whichever setup endpoint replied first.
const PASS_ROUTES: Partial<Record<string, readonly TokenRoute[]>> = {
  "AS-26": ["POST lifecycle endpoint", "Token introspection"],
  "P4-5": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "S10-revocation-10": ["POST revocation endpoint"],
  "S10-revocation-13": ["POST revocation endpoint"],
  "S10-revocation-19": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "P4-3": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "P4-4": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "S10-revocation-15": ["POST revocation endpoint", "POST lifecycle endpoint"],
  "AS-8": ["Token introspection"],
  "7.18-29": ["Owner erasure confirmation"],
  "AS-44h": ["Owner action ending grants"],
  "AS-9": ["POST token endpoint (authorization code)", "Token introspection"],
  "S10-token-security-12": [
    "POST token endpoint (authorization code)",
    "POST token endpoint (repeated authorization code)",
  ],
  "AS-19a": ["POST token endpoint (authorization code)"],
  "S10-token-security-14": ["POST token endpoint (refresh)", "POST revocation endpoint", "Token introspection"],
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
  "7-1714-0": ["POST lifecycle endpoint"],
  "7-1718-0": ["Credential store inspection"],
  "7-1717-0": ["POST token endpoint (authorization code)", "RS ordinary read"],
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

function lifecycleArms(outcomes: readonly AssertionOutcome[]): AssertionOutcome {
  const failed = outcomes.find((outcome) => outcome.outcome === "fail");
  if (failed) {
    return failed;
  }
  // A stop decides nothing and must not be passed over for the evidence of the other arms. The worst stop leads, and
  // every arm stopped the same way says what it lacked, so the reader sees each gap and not only the first.
  const stops = outcomes.filter(isUndecidedOutcome);
  const [worstStop] = [...stops].sort((a, b) => VERDICT_SEVERITY[b.outcome] - VERDICT_SEVERITY[a.outcome]);
  if (worstStop) {
    const alike = stops.filter(({ outcome }) => outcome === worstStop.outcome);
    return alike.length > 1
      ? ({
          ...worstStop,
          reason: { ...worstStop.reason, text: alike.map((part) => part.reason.text).join("; ") },
        } as typeof worstStop)
      : worstStop;
  }
  const evidence = outcomes.flatMap((outcome) => (outcome.outcome === "pass" ? outcome.evidence : []));
  const [first, ...rest] = evidence;
  return first
    ? { outcome: "pass", evidence: [first, ...rest] }
    : unresolved("Introspection and grant lifecycle", "A deciding capture from the authorized issuer");
}

async function observeLiveRevocation(family: CapturingTokenFamily): Promise<AssertionOutcome> {
  const end = needed(
    family.controls?.endGrant,
    reason.control("tokens.controls.endGrant", "Synthetic owner revocation control")
  );
  const as = await oauth(family);
  const granted = await issue(family, as);
  established(
    tokenObservation(await family.introspect(granted.token)).active === true,
    reason.fixture("initially-active-token-status", "Initially active token status")
  );
  await end(granted.id, "keep");
  const after = tokenObservation(await family.introspect(granted.token));
  if (after.active === undefined) {
    return unresolved("Access-token status after owner revocation", "A decoded post-revocation active decision");
  }
  return family.capture.attach(
    observed(
      "Local token status or RFC 7662 response after owner revocation",
      !after.active,
      "The previously active token became inactive as soon as its grant was revoked.",
      "Introspection still reported the revoked grant's token active."
    ),
    "case",
    ["Token introspection"]
  );
}

/**
 * Core 2785: revoking a grant makes its token inactive at once. The client revokes its own refresh-token family
 * (RFC 7009) and the case introspects the family's access token and refresh token itself, straight after the
 * acknowledged revocation. Each was introspected active just before; nothing the adapter captured decides.
 */
async function observeRefreshRevocation(family: CapturingTokenFamily): Promise<AssertionOutcome> {
  const as = await oauth(family);
  const granted = await issue(family, as);
  const refresh = needed(granted.refresh, reason.fixture("first-refresh-credential", "First refresh credential"));
  established(
    tokenObservation(await family.introspect(granted.token)).active === true,
    reason.fixture("initially-active-token-status", "Initially active token status")
  );
  const refreshBefore = tokenObservation(await family.introspect(refresh).catch(() => undefined));
  established(
    (await as.revoke(refresh)).status === 200,
    reason.fixture("acknowledged-family-ending", "Acknowledged family ending")
  );
  const accessAfter = tokenObservation(await family.introspect(granted.token));
  if (accessAfter.active === undefined) {
    return unresolved(
      "Access-token status after refresh-family revocation",
      "A decoded post-revocation active decision"
    );
  }
  // The refresh token is judged only when it was introspected active before: an AS that does not introspect refresh
  // tokens gives no before/after pair, and Core's duty is about the grant, which the access token shows.
  const refreshAfter =
    refreshBefore.active === true
      ? tokenObservation(await family.introspect(refresh).catch(() => undefined))
      : undefined;
  const refreshStillActive = refreshAfter?.active === true;
  return family.capture.attach(
    observed(
      "Token status after refresh-family revocation",
      !(accessAfter.active || refreshStillActive),
      "The family's access token, active before, was inactive at once after the family was revoked.",
      refreshStillActive
        ? "Introspection still reported the revoked family's refresh token active."
        : "Introspection still reported the revoked family's access token active."
    ),
    "case",
    ["POST revocation endpoint", "Token introspection"]
  );
}

const revocationStatus = defineCase(
  "AS-8",
  "token-family-immediate-introspection-revocation",
  async (family) => {
    const access = await observeLiveRevocation(family);
    const refresh = await observeRefreshRevocation(family);
    return {
      byRecord: {
        "AS-8": lifecycleArms([access, refresh]),
        "S10-revocation-20": access,
      },
    };
  },
  ["S10-revocation-20"],
  "per-record"
);

function bindingMismatch(status: ReturnType<typeof tokenObservation>, id: string, clientId: string): boolean {
  if (status.active !== true) {
    return false;
  }
  const { body } = status;
  const wrong = (actual: unknown, expected: string) => text(actual) !== undefined && actual !== expected;
  return (
    wrong(body.grant_id, id) ||
    wrong(body.client_id, clientId) ||
    wrong(body.pdpp_token_kind, "client") ||
    rows(body.authorization_details).some((value) => {
      const detail = object(value);
      const grant = object(detail.grant);
      return (
        detail.type === "https://pdpp.dev/data-access" &&
        (wrong(grant.grant_id, id) || wrong(object(grant.client).client_id, clientId))
      );
    })
  );
}

function grantDetailNames(body: Record<string, unknown>, id: string): boolean {
  return rows(body.authorization_details).some((value) => {
    const detail = object(value);
    return detail.type === "https://pdpp.dev/data-access" && text(object(detail.grant).grant_id) === id;
  });
}

const binding = defineCase("AS-9", "token-family-one-grant-token-binding", async (family) => {
  const as = await oauth(family);
  const first = await issue(family, as);
  const second = await issue(family, as);
  const source = "Two independent Core token exchanges and introspection for each token";
  if (first.id !== second.id && first.token === second.token) {
    return observed(source, false, "", "Independent grants reused one access-token identity.");
  }
  const pairs = await Promise.all(
    [first, second].map(async ({ token, id }) => ({
      id,
      status: tokenObservation(await family.introspect(token).catch(() => undefined)),
    }))
  );
  if (pairs.some(({ status, id }) => bindingMismatch(status, id, family.client.id))) {
    return observed(source, false, "", "A token positively resolved to a different client, token kind, or grant.");
  }
  // Omitted or malformed fields are decided by the specific introspection shape assertions, not as a wrong binding.
  if (
    first.id === second.id ||
    pairs.some(
      ({ status, id }) =>
        status.active !== true ||
        status.body.client_id !== family.client.id ||
        status.body.grant_id !== id ||
        status.body.pdpp_token_kind !== "client"
    )
  ) {
    return unresolved(source, "Two distinguishable grants and decoded active bindings for both issued tokens");
  }
  // Core item 9 binds each client token to one grant. Both tokens above are bound; what remains is the multi-detail
  // answer. A refusal as invalid_authorization_details is what Core requires without a companion credential binding,
  // and nothing in Core requires a target that has one to accept the request, so the refusal decides on its own. An
  // answer that is not that refusal is judged against the companion inventory.
  const boundEvidence = "Each observed token was bound to its own grant";
  // A token whose introspection names no decoded data-access grant of its own cannot be shown bound by a refusal.
  if (!pairs.every(({ status, id }) => grantDetailNames(status.body, id))) {
    return unresolved(boundEvidence, "A decoded data-access grant detail naming each issued token's own grant");
  }
  const answer = await as.firstAnswer([family.ordinaryDetail, family.ordinaryDetail]).catch(() => undefined);
  if (!answer || isNonDecision(answer.status)) {
    return unresolved(
      "A request with two Core data-access details",
      "A decoded answer to a request with more than one data-access detail"
    );
  }
  if (answer.error === "invalid_authorization_details") {
    return observed(
      "A request with two Core data-access details",
      true,
      "Both tokens were bound to their own grant, and two data-access details were refused as invalid_authorization_details.",
      ""
    );
  }
  if (answer.error === undefined && family.companionAuthorization?.statedBinding?.() !== undefined) {
    const shared = await sharedGrants(family, family.companionAuthorization);
    if (shared.length > 1) {
      return observed(
        "A request with two Core data-access details, approved by the owner",
        true,
        "Both tokens were bound to their own grant; the product's own credential for two details covered two separate grants.",
        ""
      );
    }
  }
  const companion = (await family.capturedIntrospectionLifecycle?.())?.companion;
  if (companion?.kind === "declared" && companion.coveredGrants > 1) {
    // A companion binding covers several grants, so the one-grant duty and the multi-detail refusal do not apply to it.
    return observed(
      boundEvidence,
      true,
      "Both tokens were bound to their own grant; a declared companion covers several.",
      ""
    );
  }
  if (companion?.kind !== "known-absent" || !companion.inventoryObserved) {
    const statement =
      answer.error === undefined
        ? ". A product whose own credential covers several grants states it with kit parameters.companionToken, or advertises pdpp_package_disconnect_endpoint in its authorization server metadata"
        : "";
    return unresolved(
      boundEvidence,
      `An independently observed binding inventory declaring no companion binding, so a multi-detail refusal is owed${statement}`
    );
  }
  if (answer.error === undefined) {
    // Accepted into its next step with no error named: a refusal could still come later, and is not observed here.
    return unresolved(
      "A request with two Core data-access details",
      "An answer that names a refusal; the target accepted the request into its next step"
    );
  }
  return observed(
    "A request with two Core data-access details, with no companion binding",
    false,
    "",
    `Two data-access details were answered ${answer.status} ${answer.error}, not refused as invalid_authorization_details.`
  );
});

const WHOLE_SECOND_MS = 1000;

/** The first instant strictly beyond all subsecond values represented by the reported whole second. */
function afterReportedExpiry(deadline: number): number {
  return deadline + WHOLE_SECOND_MS;
}

function capturedSingleUse(known: NonNullable<CapturedTokenIntrospectionLifecycle["singleUse"]>) {
  const { initial, reportedExp, after } = known;
  const expiration = reportedExp * WHOLE_SECOND_MS;
  const bounded = Number.isSafeInteger(reportedExp) && Number.isSafeInteger(expiration) && expiration > initial.at;
  const activeInitial =
    known.sameCredential && initial.status === 200 && initial.active === true && Number.isFinite(initial.at);
  const disclosure = activeInitial
    ? observed(
        "First working single-use token's introspection",
        bounded,
        "The positive response reported an integral expiry.",
        "The positive response had no finite future integral expiry."
      )
    : unresolved("Single-use expiry at issuance", "An initially active correlated token");
  let decision = unresolved(
    "Single-use deadline",
    "A decided post-deadline response and observations of first-token consumption, successor issuance and replay"
  );
  if (
    activeInitial &&
    bounded &&
    after?.status === 200 &&
    Number.isFinite(after.at) &&
    after.at >= afterReportedExpiry(expiration) &&
    after.active === true
  ) {
    decision = observed(
      "Single-use deadline",
      false,
      "",
      "The first token was still active after the full reported expiry second."
    );
  }
  return { disclosure, decision };
}

/** The single-use window decision. `expiry` receives the 8.L2000a observation from the positive introspection. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep the ordered clock, token and replay observations together so their precedence stays visible.
async function singleUseWindowDecision(
  family: CapturingTokenFamily,
  expiry: { exp?: AssertionOutcome }
): Promise<AssertionOutcome> {
  // A target with a controlled clock moves it. Otherwise a target that registers a client with a short real grant
  // lifetime (`expiryClient`) has the window end on the product's own clock and the case waits for it: nothing moves a
  // clock and the owner sets no expiry, so the token's expiry is bounded by the grant's own, as AS item 10 requires.
  const controlled = family.controls?.advanceTo;
  const expiryClient = controlled ? undefined : family.expiryClient;
  const realWait = async (at: number): Promise<void> => {
    await waitPastEnding(at - WHOLE_SECOND_MS);
  };
  const advance: (time: number) => Promise<void> = controlled
    ? controlled
    : needed(
        expiryClient ? realWait : undefined,
        reason.control("tokens.controls.advanceTo", "Controlled clock for the single-use read window")
      );
  if (!expiryClient) needed(family.approve, reason.control("tokens.approve", "Owner approval control that sets a grant expiry"));
  const expiresAt = new Date(Math.floor((Date.now() + DAY) / 1000) * 1000);
  const as = await oauth(family, expiryClient ?? family.client);
  const granted = await issue(
    family,
    as,
    true,
    expiryClient ? undefined : { expiresAt: expiresAt.toISOString().replace(FRACTION, "Z") }
  );
  const status = tokenObservation(await family.introspect(granted.token));
  if (status.active !== true) {
    return unresolved("Initial single-use token introspection", "A decoded active status with the token expiry");
  }
  expiry.exp = observed(
    "Positive introspection response for the first single-use token",
    typeof status.body.exp === "number" && Number.isSafeInteger(status.body.exp),
    "The positive response for the single-use token carried its expiration.",
    "The positive response for the single-use token omitted exp."
  );
  const opened = epoch(granted.grant.issued_at);
  const grantExpiry = epoch(granted.grant.expires_at);
  established(
    Number.isFinite(grantExpiry),
    reason.fixture("issued-single-use-grant-expiry", "Issued single-use grant expiry")
  );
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
  await advance(afterReportedExpiry(deadline));
  const after = tokenObservation(await family.introspect(granted.token));
  if (after.active === true) {
    return observed(
      "Single-use read, introspection and a second issuance attempt across the original token deadline",
      false,
      "",
      "The first token remained active after the full reported expiry second."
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
    // Core 2434: `authentication_error`, or `grant_expired` (type `authentication_error`) when the RS knows the cause.
    ["authentication_error", "grant_expired"].includes(String(object(object(readBody).error).code));
  // Core 1483 and 2740: the replay of a redeemed code is refused with invalid_grant and issues no token. The error
  // body names no grant (RFC 6749 5.2), so the refusal is decided by this run's own replay of the consumed code.
  const issuanceBody = object(again?.json);
  const reissued =
    !!again && again.status >= 200 && again.status < 300 && typeof issuanceBody.access_token === "string";
  const issuanceRefused =
    !!again && again.status === 400 && issuanceBody.error === "invalid_grant" && !("access_token" in issuanceBody);
  if (readServed || reissued) {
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
      "A decoded inactive status, token refusal and invalid_grant refusal of the repeated redemption"
    );
  }
  // Contrast: a fresh code for a fresh grant still redeems here, so a server that refuses every redemption is not
  // credited with the refusal above.
  const contrast = await as.exchange([family.ordinaryDetail]).catch(() => undefined);
  if (contrast?.status !== 200 || typeof object(contrast.json).access_token !== "string") {
    return unresolved(
      "Fresh authorization code redemption beside the refused replay",
      "A fresh code for a fresh grant that redeems with success in the same run"
    );
  }
  return observed(
    "Single-use read, introspection and a repeated code redemption across the original token deadline",
    true,
    "The first token had a finite expiry within its grant's, was inactive and refused for reads once it passed, and the repeated redemption issued no token.",
    ""
  );
}

/** Simultaneous redemptions of one single-use code, as the case sends them. */
const SINGLE_USE_REDEMPTIONS = 4;

/**
 * Consumption of a single-use grant (Core 1483, 2523): the grant is consumed with its first token issuance, so of
 * several redemptions of one authorization code sent together at most one issues a token, and a redemption of the same
 * code afterwards, inside that token's window, issues nothing. The first response also carries no refresh token, so no
 * refresh-token family exists whose successor the exception could allow. All of it comes from the AS's token endpoint.
 */
async function singleUseConsumption(
  family: CapturingTokenFamily
): Promise<{ readonly atomic: AssertionOutcome; readonly replay: AssertionOutcome }> {
  const as = await oauth(family);
  const redemption = await as
    .authorize([{ ...family.ordinaryDetail, access_mode: "single_use" }])
    .catch(() => undefined);
  const missing = (source: string, absent: string) => {
    const stop = unresolved(source, absent);
    return { atomic: stop, replay: stop };
  };
  if (!redemption) {
    return missing("Owner-approved single-use authorization code", "An approved single-use authorization code");
  }
  const started = Date.now();
  const replies = await Promise.all(
    Array.from({ length: SINGLE_USE_REDEMPTIONS }, () => as.redeem(redemption).catch(() => undefined))
  );
  if (replies.some((reply) => !reply || isNonDecision(reply.status))) {
    return missing(
      "Simultaneous redemption of one single-use authorization code",
      `A decoded reply to every one of ${SINGLE_USE_REDEMPTIONS} simultaneous redemptions`
    );
  }
  const winners = replies.filter(
    (reply) => reply?.status === 200 && text(object(reply.json).access_token) !== undefined
  );
  const scope = "Redemptions of one single-use authorization code";
  if (winners.length > 1) {
    const failure = `${winners.length} of ${SINGLE_USE_REDEMPTIONS} simultaneous redemptions of one single-use authorization code issued tokens.`;
    const fault = observed(scope, false, "", failure);
    return { atomic: fault, replay: fault };
  }
  const [winner] = winners;
  if (!winner) {
    return missing(scope, "One successful redemption, so that consumption with the first issuance is observed");
  }
  const body = object(winner.json);
  if (body.refresh_token !== undefined && body.refresh_token !== null) {
    return missing(scope, "A single-use grant with no refresh token, or a successor of its refresh-token family");
  }
  const lifetime = typeof body.expires_in === "number" ? body.expires_in * 1000 : Number.NaN;
  const again = await as.redeemAgain().catch(() => undefined);
  if (!again || isNonDecision(again.status)) {
    return {
      atomic: unresolved(scope, "A decoded reply to the repeated redemption"),
      replay: unresolved(scope, "A decoded reply to the repeated redemption"),
    };
  }
  if (!(Number.isFinite(lifetime) && Date.now() - started < lifetime)) {
    return missing(scope, "A repeated redemption sent before the first token's window ended");
  }
  const refused = again.status === 400 && object(again.json).error === "invalid_grant" && !("access_token" in object(again.json));
  if (again.status === 200 && text(object(again.json).access_token) !== undefined) {
    const fault = observed(scope, false, "", "A second access token was issued against the consumed single-use grant inside its window.");
    return { atomic: fault, replay: fault };
  }
  if (!refused) {
    return missing(scope, "An invalid_grant refusal of the repeated redemption");
  }
  return {
    atomic: observed(
      scope,
      true,
      `Of ${SINGLE_USE_REDEMPTIONS} simultaneous redemptions of one single-use code exactly one issued a token, with no refresh token.`,
      ""
    ),
    replay: observed(
      scope,
      true,
      "The repeated redemption inside the first token's window was refused with invalid_grant and issued no token; the first response carried no refresh token, so no successor exception applied.",
      ""
    ),
  };
}

const singleUseWindow = defineCase(
  "AS-10",
  "token-family-first-single-use-window",
  async (family) => {
    const known = (await family.capturedIntrospectionLifecycle?.())?.singleUse;
    if (known) {
      const { disclosure, decision } = capturedSingleUse(known);
      return { byRecord: { "AS-10": decision, "8.L2000a": disclosure } };
    }
    const expiry: { exp?: AssertionOutcome } = {};
    const window = await singleUseWindowDecision(family, expiry);
    const consumption = await singleUseConsumption(family);
    // Both halves of Core 2523 must hold: a failure in either stands, and the record passes only when each part passed.
    const decision = window.outcome === "pass" ? consumption.atomic : window;
    const { capture } = family;
    return {
      byRecord: {
        "7.8-4": capture.attach(consumption.replay, "case", ["POST token endpoint (repeated authorization code)"]),
        "AS-10": capture.attach(decision, "case", PASS_ROUTES["AS-10"]),
        "8.L2000a": capture.attach(
          expiry.exp ??
            unresolved(
              "Positive introspection response for the first single-use token",
              "A decoded positive introspection response"
            ),
          "first-introspection",
          ["Token introspection"]
        ),
      },
    };
  },
  ["8.L2000a", "7.8-4"],
  "per-record"
);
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
  lacks: string
): AssertionOutcome {
  return decision === undefined ? unresolved(source, lacks) : observed(source, decision, success, failure);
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

/**
 * One authorization code, redeemed, then redeemed again with the same verifier. The repeat must return invalid_grant
 * and issue no token (S10-12, S10-12-mn, AS-19b). Atomic consumption under two simultaneous redemptions is not sent here.
 */
const codeReplay = defineCase(
  "S10-token-security-12",
  "token-family-code-replay-refused",
  async (family) => {
    const as = await oauth(family);
    await issue(family, as);
    const replay = await as.redeemAgain().catch(() => undefined);
    if (!replay || isNonDecision(replay.status)) {
      return unresolved(
        "Repeated authorization code redemption",
        "A decoded invalid_grant reply to the repeated redemption"
      );
    }
    const body = object(replay.json);
    const refused =
      replay.status === 400 &&
      body.error === "invalid_grant" &&
      !("access_token" in body) &&
      !("refresh_token" in body);
    return observed(
      "Repeated authorization code redemption with the same PKCE verifier",
      refused,
      "The repeated redemption returned invalid_grant and issued no token.",
      "The repeated redemption issued a token or did not return invalid_grant."
    );
  },
  ["AS-19b", "S10-token-security-12-mn"]
);

/** Rounds of simultaneous redemption, each on a fresh owner-approved code, and the attempts sent together in a round. */
const REDEMPTION_ROUNDS = 3;
const SIMULTANEOUS_REDEMPTIONS = 4;
const CONCURRENT_CASE_ID = "AS-19a/token-family-concurrent-code-redemption";
const REDEMPTION_OPERATION = "POST token endpoint (authorization code)";

/**
 * Atomic consumption (AS-19a, S10-token-security-11) shows only when several redemptions of one code arrive together.
 * The probe sends SIMULTANEOUS_REDEMPTIONS at once, REDEMPTION_ROUNDS times, each round on a fresh code. A round with
 * two successes is a failure. A pass needs exactly one success in every round, every other attempt refused with
 * invalid_grant and no token, and a later redemption of the same code refused the same way, so the first success is
 * shown to have consumed the code.
 */
const concurrentRedemption = defineCase(
  "AS-19a",
  "token-family-concurrent-code-redemption",
  async (family) => {
    const as = await oauth(family);
    const rounds: { statuses: number[]; successes: number; losersRefused: boolean; consumed: boolean }[] = [];
    const examples: TestedExample[] = [];
    const evidence: { source: string; observation: string }[] = [];
    // biome-ignore-start lint/performance/noAwaitInLoops: Each round needs its own fresh owner-approved code.
    for (let round = 1; round <= REDEMPTION_ROUNDS; round += 1) {
      const redemption = await as.authorize([family.ordinaryDetail]).catch(() => undefined);
      if (!redemption) {
        return unresolved("Owner-approved authorization code", "An approved authorization code for each round");
      }
      const replies = await Promise.all(
        Array.from({ length: SIMULTANEOUS_REDEMPTIONS }, () => as.redeem(redemption).catch(() => undefined))
      );
      if (replies.some((reply) => !reply || isNonDecision(reply.status))) {
        return unresolved(
          "Simultaneous redemption of one authorization code",
          `A decoded reply to every one of ${SIMULTANEOUS_REDEMPTIONS} simultaneous redemptions in round ${round}`
        );
      }
      // A later, separate redemption shows whether the round's success consumed the code.
      const after = await as.redeem(redemption).catch(() => undefined);
      if (!after || isNonDecision(after.status)) {
        return unresolved(
          "Redemption after the simultaneous round",
          `A decoded reply to a redemption of round ${round}'s code after the round`
        );
      }
      const statuses = replies.map((reply) => reply?.status ?? 0);
      const issued = replies.map(
        (reply) => reply?.status === 200 && text(object(reply.json).access_token) !== undefined
      );
      const refusedUnissued = (reply: (typeof replies)[number]) => {
        const body = object(reply?.json);
        return (
          reply?.status === 400 &&
          body.error === "invalid_grant" &&
          !("access_token" in body) &&
          !("refresh_token" in body)
        );
      };
      rounds.push({
        statuses,
        successes: issued.filter(Boolean).length,
        losersRefused: replies.every((reply, index) => issued[index] || refusedUnissued(reply)),
        consumed: refusedUnissued(after),
      });
      evidence.push({
        source: `Round ${round}, redemption after the round`,
        observation: `HTTP ${after.status}; ${refusedUnissued(after) ? "invalid_grant, no token" : "not an invalid_grant refusal without a token"}.`,
      });
      const exchanges = statuses.map((status, index) => {
        evidence.push({
          source: `Round ${round}, redemption ${index + 1} of ${SIMULTANEOUS_REDEMPTIONS}`,
          observation: `HTTP ${status}; ${issued[index] ? "an access token was issued" : "no access token was issued"}.`,
        });
        return { evidenceIndex: evidence.length, operation: REDEMPTION_OPERATION, status };
      });
      const [first, ...rest] = exchanges;
      if (first) {
        examples.push({
          caseId: CONCURRENT_CASE_ID,
          assertion: `Round ${round}: ${SIMULTANEOUS_REDEMPTIONS} simultaneous redemptions of one authorization code`,
          exchanges: [first, ...rest],
        });
      }
    }
    // biome-ignore-end lint/performance/noAwaitInLoops: Each round needs its own fresh owner-approved code.
    const doubled = rounds.findIndex(({ successes }) => successes > 1);
    const [firstEvidence, ...restEvidence] = evidence;
    const [firstExample, ...restExamples] = examples;
    if (!(firstEvidence && firstExample)) {
      return unresolved("Simultaneous redemption of one authorization code", "At least one tested round");
    }
    if (doubled >= 0) {
      const detail = `${rounds[doubled]?.successes} of ${SIMULTANEOUS_REDEMPTIONS} simultaneous redemptions of one authorization code issued tokens in round ${doubled + 1}.`;
      return {
        outcome: "fail",
        detail,
        evidence: [{ source: REDEMPTION_OPERATION, observation: detail }, firstEvidence, ...restEvidence],
      };
    }
    const unconsumed = rounds.findIndex(
      ({ successes, losersRefused, consumed }) => successes === 1 && !(losersRefused && consumed)
    );
    if (unconsumed >= 0) {
      const detail = `In round ${unconsumed + 1}, after one redemption issued tokens, another redemption of the same code was not refused with invalid_grant and no token.`;
      return {
        outcome: "fail",
        detail,
        evidence: [{ source: REDEMPTION_OPERATION, observation: detail }, firstEvidence, ...restEvidence],
      };
    }
    const unsucceeded = rounds.findIndex(({ successes }) => successes === 0);
    if (unsucceeded >= 0) {
      return unresolved(
        "Simultaneous redemption of one authorization code",
        `One successful redemption in every round; round ${unsucceeded + 1} issued no token to any of ${SIMULTANEOUS_REDEMPTIONS} redemptions of a fresh approved code`
      );
    }
    return {
      outcome: "pass",
      evidence: [firstEvidence, ...restEvidence],
      testedOn: [firstExample, ...restExamples],
      sampleNote: SAMPLED_PASS_NOTE,
    };
  },
  ["S10-token-security-11"]
);

/** Rounds in which a refresh and a revocation of one family are sent together, each on a fresh continuous grant. */
const REVOCATION_RACE_ROUNDS = 6;
const REVOCATION_RACE_CASE_ID = "S10-token-security-14/token-family-refresh-races-family-revocation";
const REFRESH_OPERATION = "POST token endpoint (refresh)";
const REVOCATION_OPERATION = "POST revocation endpoint";

/** What one round of the race showed: no decision, a refused refresh, a successor that was inactive, or a violation. */
type RaceRound =
  | { readonly kind: "undecided"; readonly needs: string }
  | { readonly kind: "refused"; readonly refreshStatus: number; readonly revocationStatus: number }
  | { readonly kind: "ended"; readonly refreshStatus: number; readonly revocationStatus: number }
  | { readonly kind: "usable"; readonly refreshStatus: number; readonly revocationStatus: number; readonly what: string };

const undecidedRound = (needs: string): RaceRound => ({ kind: "undecided", needs });

/**
 * One round: a refresh and an RFC 7009 revocation of the same refresh credential, sent at the same moment (the order
 * of sending alternates by round). Core 2742 allows either order to win; what it forbids is a token that serves after
 * the family's revocation was acknowledged. After both replies, the round reads the family's first access token to
 * confirm the revocation took effect (a revocation that ended nothing is those records' failure, not this one's), then
 * the refresh's own successors: its access token must be inactive and its successor refresh credential refused.
 */
async function raceRound(family: CapturingTokenFamily, as: OAuth, round: number): Promise<RaceRound> {
  const granted = await issue(family, as);
  const refresh = needed(granted.refresh, reason.fixture("first-refresh-credential", "First refresh credential"));
  const revokeFirst = round % 2 === 0;
  const early = revokeFirst ? as.revoke(refresh).catch(() => undefined) : as.refresh(refresh).catch(() => undefined);
  const late = revokeFirst ? as.refresh(refresh).catch(() => undefined) : as.revoke(refresh).catch(() => undefined);
  const [one, two] = await Promise.all([early, late]);
  const [revoked, refreshed] = revokeFirst ? [one, two] : [two, one];
  if (!(revoked && refreshed) || isNonDecision(revoked.status) || isNonDecision(refreshed.status)) {
    return undecidedRound("A decoded reply to the refresh and to the revocation sent together");
  }
  if (revoked.status !== 200) {
    return undecidedRound(`An acknowledged revocation of the family; observed HTTP ${revoked.status}`);
  }
  const statuses = { refreshStatus: refreshed.status, revocationStatus: revoked.status };
  const first = tokenObservation(await family.introspect(granted.token).catch(() => undefined));
  if (first.active !== false) {
    return undecidedRound(
      "The acknowledged revocation ending the family's first access token, so that the refresh can be judged against it"
    );
  }
  const body = object(refreshed.json);
  const access = text(body.access_token);
  const successor = text(body.refresh_token);
  if (refreshed.status !== 200) {
    return refreshed.status === 400 && body.error === "invalid_grant" && !access && !successor
      ? { kind: "refused", ...statuses }
      : undecidedRound(`A decoded invalid_grant or issuance in the refresh reply; observed HTTP ${refreshed.status}`);
  }
  if (!access) {
    return undecidedRound("A decoded access token in the successful refresh reply");
  }
  const served = tokenObservation(await family.introspect(access).catch(() => undefined));
  if (served.active === undefined) {
    return undecidedRound("A decoded introspection of the refresh-issued access token");
  }
  if (served.active) {
    return {
      kind: "usable",
      ...statuses,
      what: "the access token the refresh issued was active after the family's revocation was acknowledged",
    };
  }
  if (successor) {
    const next = await as.refresh(successor).catch(() => undefined);
    if (!next || isNonDecision(next.status)) {
      return undecidedRound("A decoded reply to presenting the refresh-issued successor credential");
    }
    if (next.status === 200) {
      return {
        kind: "usable",
        ...statuses,
        what: "the refresh credential the refresh issued was accepted after the family's revocation was acknowledged",
      };
    }
  }
  return { kind: "ended", ...statuses };
}

/**
 * S10-token-security-14 (Core 2742): refresh issuance and family revocation are serialized or use equivalent atomic
 * checks, so that a refresh cannot issue a usable token after the family is revoked. Only a refresh and a revocation
 * that arrive together can interleave, so each round sends them together on a fresh grant. A round where a token
 * served after the acknowledged revocation is a failure; a pass means no such token in any of the rounds tested, and
 * lists each one with how the refresh was answered.
 */
const refreshRacesRevocation = defineCase(
  "S10-token-security-14",
  "token-family-refresh-races-family-revocation",
  async (family) => {
    const as = await oauth(family);
    const rounds: RaceRound[] = [];
    // biome-ignore-start lint/performance/noAwaitInLoops: Each round needs its own fresh continuous grant.
    for (let round = 1; round <= REVOCATION_RACE_ROUNDS; round += 1) {
      rounds.push(await raceRound(family, as, round));
    }
    // biome-ignore-end lint/performance/noAwaitInLoops: Each round needs its own fresh continuous grant.
    const stoppedAt = rounds.findIndex(({ kind }) => kind === "undecided");
    const stopped = rounds[stoppedAt];
    if (stopped?.kind === "undecided") {
      return unresolved("Simultaneous refresh and family revocation", `${stopped.needs} in round ${stoppedAt + 1}`);
    }
    const roundEvidence: { source: string; observation: string }[] = [];
    const examples: TestedExample[] = [];
    rounds.forEach((round, index) => {
      if (round.kind === "undecided") {
        return;
      }
      const answered =
        round.kind === "refused"
          ? `the refresh was refused (HTTP ${round.refreshStatus}) and issued no token`
          : round.kind === "ended"
            ? `the refresh was answered HTTP ${round.refreshStatus}, and its access token and successor credential were not usable after the revocation`
            : round.what;
      roundEvidence.push({
        source: `Round ${index + 1} of ${REVOCATION_RACE_ROUNDS}`,
        observation: `Refresh and revocation sent together: HTTP ${round.revocationStatus} for the revocation; ${answered}.`,
      });
      // The first evidence entry is the summary, so a round's entry sits one place later than its position here.
      const evidenceIndex = roundEvidence.length + 1;
      examples.push({
        caseId: REVOCATION_RACE_CASE_ID,
        assertion: `Round ${index + 1}: a refresh and a revocation of one family sent together`,
        exchanges: [
          { evidenceIndex, operation: REFRESH_OPERATION, status: round.refreshStatus },
          { evidenceIndex, operation: REVOCATION_OPERATION, status: round.revocationStatus },
        ],
      });
    });
    const answeredRounds = rounds.filter(({ kind }) => kind === "ended").length;
    const refusedRounds = rounds.filter(({ kind }) => kind === "refused").length;
    const summary = `${REVOCATION_RACE_ROUNDS} rounds, each a refresh and a revocation of one family sent together on a fresh grant: the refresh was answered with tokens in ${answeredRounds} and refused in ${refusedRounds}.`;
    const lead = { source: REFRESH_OPERATION, observation: summary };
    const usable = rounds.findIndex(({ kind }) => kind === "usable");
    const found = rounds[usable];
    if (found?.kind === "usable") {
      const detail = `In round ${usable + 1} of ${REVOCATION_RACE_ROUNDS}, ${found.what}.`;
      return {
        outcome: "fail",
        detail,
        evidence: [{ source: REFRESH_OPERATION, observation: detail }, lead, ...roundEvidence],
      };
    }
    const [firstExample, ...restExamples] = examples;
    if (!firstExample) {
      return unresolved("Simultaneous refresh and family revocation", "At least one tested round");
    }
    return {
      outcome: "pass",
      evidence: [lead, ...roundEvidence],
      testedOn: [firstExample, ...restExamples],
      sampleNote: SAMPLED_PASS_NOTE,
    };
  }
);

const HTTP_STATUS = /HTTP (?<status>\d{3})/u;

/**
 * A pass decided by sequential token exchanges only, marked as a sample naming what was sent. The tested example lists
 * the recorded refresh exchanges by their place in the evidence.
 */
function sequentialOnly(outcome: AssertionOutcome, caseId: string, assertion: string): AssertionOutcome {
  if (outcome.outcome !== "pass") {
    return outcome;
  }
  const exchanges = outcome.evidence.flatMap(({ source, observation }, index) => {
    const status = Number(HTTP_STATUS.exec(observation)?.groups?.status);
    return source === "POST token endpoint (refresh)" && Number.isInteger(status)
      ? [{ evidenceIndex: index + 1, operation: source, status }]
      : [];
  });
  const [first, ...rest] = exchanges;
  return first
    ? { ...outcome, testedOn: [{ caseId, assertion, exchanges: [first, ...rest] }], sampleNote: SAMPLED_PASS_NOTE }
    : outcome;
}

/** S10-token-security-13: a successful refresh rotates the credential, and the family ends when the old one is reused. */
function rotationOutcome(rotates: boolean | undefined, familyEnds: boolean | undefined): AssertionOutcome {
  if (rotates === undefined) {
    return unresolved("Continuous refresh rotation", "A decoded refresh response with a successor refresh credential");
  }
  if (!rotates) {
    return observed(
      "Continuous refresh rotation",
      false,
      "",
      "The successful refresh reused its prior refresh credential."
    );
  }
  if (familyEnds === undefined) {
    return unresolved("Refresh family membership", "Decoded reuse decision for the superseded refresh token");
  }
  return decided(
    "Continuous refresh rotation and family membership",
    familyEnds,
    "The successful refresh issued a different refresh credential, and reuse of the superseded one ended its family.",
    "The successor refresh credential was not family-linked: reuse of the superseded one left the family usable.",
    "Decoded refresh successor and superseded replay decisions"
  );
}

/**
 * Presents the successor before the superseded credential is replayed. `live` is undefined when the reply is no
 * decision; `refresh` is the credential the family holds after the probe, the successor itself when the probe failed.
 */
async function probeSuccessor(as: OAuth, successorRefresh: string) {
  const probe = await as.refresh(successorRefresh).catch(() => undefined);
  const body = object(probe?.json);
  const live =
    probe && !isNonDecision(probe.status)
      ? probe.status === 200 && !!text(body.access_token) && !!text(body.refresh_token)
      : undefined;
  return {
    live,
    access: live ? [text(body.access_token) as string] : [],
    refresh: live ? (text(body.refresh_token) as string) : successorRefresh,
  };
}

/** A refresh-issued access token has a finite lifetime that ends no later than the grant, which has no end when unset. */
function lifetimeWithinGrant(grant: Readonly<Record<string, unknown>>, rotated: Readonly<Record<string, unknown>>) {
  const declaredEnd = text(grant.expires_at);
  const grantEnd = declaredEnd === undefined ? Number.POSITIVE_INFINITY : epoch(declaredEnd);
  const lifetimeSeconds = rotated.expires_in;
  return {
    known: !Number.isNaN(grantEnd),
    within:
      typeof lifetimeSeconds === "number" &&
      finitePositive(lifetimeSeconds) &&
      Date.now() + lifetimeSeconds * 1000 <= grantEnd,
  };
}

/** Authorization already matched the redirect and state and issued an access token. This record
 * depends on the issued grant's identity and access mode, not its full resolved schema. */
function witnessedGrantMode(granted: Awaited<ReturnType<typeof issue>>, mode: "single_use" | "continuous"): boolean {
  return (
    granted.details.length === 1 &&
    object(granted.details[0]).type === DATA_ACCESS_DETAIL_TYPE &&
    granted.grant.grant_id === granted.id &&
    granted.grant.access_mode === mode
  );
}

const refreshEligibility = defineCase(
  "AS-20",
  "token-family-no-single-use-refresh-token",
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The ordered refresh steps (rotate, probe the successor, replay, read the family) must stay in one visible sequence; each early return names the input it could not decode.
  async (family) => {
    const { capture } = family;
    const as = await oauth(family);
    const single = await issue(family, as, true);
    const continuous = await issue(family, as).catch(() => undefined);
    const candidateHasRefresh = !!text(single.body.refresh_token);
    // S10-18 needs only the single-use response: a data-access response covering only single-use grants carries no refresh credential.
    const singleUseObserved = witnessedGrantMode(single, "single_use");
    const noRefresh = singleUseObserved
      ? observed(
          "Single-use token response",
          !candidateHasRefresh,
          "The response for a single-use-only grant carried no refresh credential.",
          "The response for a single-use-only grant included a refresh credential."
        )
      : unresolved("Single-use token response", "One decoded grant bound to the token and identified as single-use");
    const replies: Headers[] = [single.headers];
    let reuse = unresolved(
      "Superseded refresh replay and successor refresh",
      "A decoded invalid_grant reply to the superseded refresh token, and a refused successor refresh token"
    );
    let familyStatus = unresolved(
      "Family-linked access token status",
      "Decoded inactive decisions for both family-linked access tokens"
    );
    // Set once the successful refresh's credentials are decoded: did it rotate, and is the successor usable first?
    let rotates: boolean | undefined;
    let familyEnds: boolean | undefined;
    let linkedShortLived = unresolved(
      "Refresh-issued access token expiration and family linkage",
      "A finite expires_in no later than the grant expiration, and family-linked access tokens inactive after reuse"
    );
    let supersede = unresolved(
      "Superseded refresh token refused and successor active",
      "A decoded successor refresh and a decoded invalid_grant reply to the superseded token"
    );
    let supersededAuthenticates = unresolved(
      "Lifecycle query with the superseded refresh token",
      "A decoded lifecycle answer for the grant"
    );
    let grantAfterReplay = unresolved("Grant state after the superseded token's replay", "A decoded lifecycle answer");
    const finish = (asOutcome: AssertionOutcome) => ({
      byRecord: {
        "AS-20": capture.attach(asOutcome, "case", PASS_ROUTES["AS-20"]),
        "S10-token-security-6": capture.attach(linkedShortLived, "case", [
          "POST token endpoint (refresh)",
          "Token introspection",
        ]),
        "S10-token-security-13": capture.attach(rotationOutcome(rotates, familyEnds), "case", [
          "POST token endpoint (refresh)",
        ]),
        "S10-token-security-15": sequentialOnly(
          capture.attach(supersede, "case", ["POST token endpoint (refresh)"]),
          "AS-20/token-family-no-single-use-refresh-token",
          "One refresh, then a replay of the superseded token, sent one after the other. Core 2742's atomic supersession is not tested by concurrent refreshes of one token."
        ),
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
    if (continuous) {
      replies.push(continuous.headers);
    }
    if (singleUseObserved && candidateHasRefresh) {
      return finish(noRefresh);
    }
    if (
      !(continuous && singleUseObserved && witnessedGrantMode(continuous, "continuous") && single.id !== continuous.id)
    ) {
      return finish(
        unresolved(
          "Continuous and single-use Core token responses",
          "Independent successful token responses with grant identifiers and observed continuous and single-use modes"
        )
      );
    }
    const originalRefresh = needed(
      continuous.refresh,
      reason.fixture("continuous-grant-refresh-token", "Continuous grant refresh token")
    );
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
    rotates = successorRefresh !== originalRefresh;
    const lifetime = lifetimeWithinGrant(continuous.grant, object(rotated.json));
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
    // The successor must be active while the superseded credential is still presented, so it is probed first.
    const successor = await probeSuccessor(as, successorRefresh);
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
    const accessTokens = [continuous.token, text(object(rotated.json).access_token) as string, ...successor.access];
    const { successorRefused, accessInactive } = await familyAfterReplay(family, as, successor.refresh, accessTokens);
    // Every refresh credential the family issued is presented: the superseded original (the replay), the
    // intermediate successor the probe superseded, and the probe's successor (familyAfterReplay). Core 2674
    // revokes the family's tokens, not only its newest credential.
    const intermediate =
      successorRefresh === successor.refresh ? undefined : await as.refresh(successorRefresh).catch(() => undefined);
    const intermediateRefused =
      intermediate === undefined
        ? successorRefused
        : isNonDecision(intermediate.status)
          ? undefined
          : intermediate.status === 400 && object(intermediate.json).error === "invalid_grant";
    const reuseDecision = allDecided([replayRefused, successorRefused, intermediateRefused, accessInactive]);
    familyEnds = reuseDecision;
    if (lifetime.known) {
      linkedShortLived = decided(
        "Refresh-issued access token expiration and family linkage",
        accessInactive && lifetime.within,
        "The refresh-issued access token ended with a finite lifetime no later than the grant, and the family's access tokens were inactive after reuse.",
        lifetime.within
          ? "A family-linked access token stayed active after the superseded refresh token was replayed."
          : "The refresh-issued access token had no finite lifetime ending no later than the grant.",
        "Token-response expires_in against the grant expiration, and decoded inactive decisions for the family's access tokens"
      );
    }
    supersede =
      successor.live === undefined
        ? unresolved(
            "Superseded refresh token refused and successor active",
            "A decoded successor refresh reply before the superseded token is replayed"
          )
        : decided(
            "Superseded refresh token refused and successor active",
            successor.live && replayRefused,
            "The successor refresh credential was active before the superseded one was replayed, and the superseded one was then refused.",
            successor.live
              ? "The superseded refresh credential was not refused after its successor was issued."
              : "The successor refresh credential was refused before the superseded one was replayed.",
            "Decoded successor refresh and superseded replay decisions"
          );
    reuse = decided(
      "Superseded refresh replay and successor refresh",
      reuseDecision,
      "Reuse returned invalid_grant, the family's access tokens were inactive, and every refresh credential the family issued was refused.",
      replayRefused
        ? "The superseded refresh token's family was not ended: a family-linked access token or refresh credential stayed usable."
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
        grantNotEnded,
        "After the replay the grant stayed active with held_data permitted, no ended_at and no erasure member.",
        "The replay ended the grant or recorded an erasure instruction.",
        "P8-3"
      );
    }
    return finish(replayOutcome(replayRefused, accessInactive, reuseDecision));
  },
  [
    "S10-token-security-6",
    "S10-token-security-10",
    "S10-token-security-13",
    "S10-token-security-15",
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
      : stoppedOutcome(
          stop.blockedBy(
            {
              recordId: blockedBy,
              detail: `The AS refused the query with HTTP ${observation.status}.`,
              evidence: [{ source, observation: `The AS refused the query with HTTP ${observation.status}.` }],
            },
            `${source}: the AS refused the query with HTTP ${observation.status}, a failure ${blockedBy} decides`
          )
        );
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
/** Core 1726-1729: a grant that did not end answers active, with no ended_at; no erasure instruction means no erasure member (Core 1729). */
const grantNotEnded = (answer: Readonly<Record<string, unknown>>) =>
  answer.read_state === "active" &&
  answer.held_data === "permitted" &&
  answer.ended_at === undefined &&
  answer.erasure === undefined;
const endedWithoutDisposition = (answer: Readonly<Record<string, unknown>>) =>
  endedByRevocation(answer) && answer.held_data === "permitted";
const hasInstruction = (answer: Readonly<Record<string, unknown>>) =>
  text(object(answer.erasure).instruction_id) !== undefined;

/** Stops the case at a duty only the named input can show; the run reads Not verified with that input. */
function needsInput(lacks: string): never {
  // A known-missing prerequisite is Not run with a stable key built from what it lacks, never a suite error.
  const key = lacks
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "")
    .slice(0, 60)
    .replace(/-$/u, "");
  throw stop.input(key, lacks);
}

/** The family running as the target's confidential client, when it offers one and the family is not already that client. */
async function asConfidentialClient(family: CapturingTokenFamily): Promise<CapturingTokenFamily> {
  if (family.client.authentication === "confidential" || family.confidentialClient === undefined) return family;
  return { ...family, client: await family.confidentialClient() };
}

const confidentialDisposition = disruptiveCase(defineCase(
  "AS-25",
  "token-family-retired-refresh-disposition-after-interruption",
  async (offered) => {
    const family = await asConfidentialClient(offered);
    established(
      family.client.authentication === "confidential",
      reason.fixture(
        "confidential-client",
        unavailableMember(
          family,
          "confidentialClient",
          "Registered confidential client with token-endpoint authentication"
        )
      )
    );
    const crash = needed(
      family.controls?.crashAfterNextRevocation,
      reason.control("tokens.controls.crashAfterNextRevocation", "Revocation interruption before response")
    );
    const restart = needed(
      family.controls?.restart,
      reason.control("tokens.controls.restart", "Restart in the fixture's declared failure domain")
    );
    const advance = needed(
      family.controls?.advanceTo ?? family.controls?.advanceBriefly,
      reason.control("tokens.controls.advanceTo", "Controlled clock for revocation and retry")
    );
    const as = await restoreStage("grant-setup", () => oauth(family));
    const first = await restoreStage("grant-setup", () => issue(family, as));
    const refresh = needed(first.refresh, reason.fixture("first-refresh-credential", "First refresh credential"));
    const rotated = await as.refresh(refresh);
    established(rotated.status === 200, reason.fixture("successful-refresh-rotation", "Successful refresh rotation"));
    const successor = needed(
      text(object(rotated.json).refresh_token),
      reason.fixture("replacement-refresh-credential", "Replacement refresh credential")
    );
    established(
      (await as.revoke(successor)).status === 200,
      reason.fixture("acknowledged-family-ending", "Acknowledged family ending")
    );
    const before = assessment(await as.lifecycle(first.id), first.id);
    const endedAt = epoch(before.ended_at);
    established(
      before.read_state === "revoked" && before.held_data === "permitted" && Number.isFinite(endedAt),
      reason.fixture("ended-grant-no-recorded-disposition", "Ended grant with no recorded disposition")
    );

    // Core 2541: a conveyed disposition is recorded only with current client authentication. The same delete, sent
    // without the confidential client's authentication, must leave the ended grant without an instruction.
    const unauthenticated = await as
      .revokeUnauthenticated(refresh, { pdpp_disposition: "delete" })
      .catch(() => undefined);
    const unauthenticatedAfter = lifecycleObservation(await as.lifecycle(first.id), first.id);
    const unauthenticatedIgnored: AssertionOutcome =
      unauthenticated === undefined || isNonDecision(unauthenticated.status)
        ? unresolved(
            "Revocation with a disposition and no client authentication",
            "A decoded reply to the unauthenticated revocation"
          )
        : lifecycleCheck(
            "Revocation with a disposition and no client authentication, then a lifecycle query",
            unauthenticatedAfter,
            (answer) => endedWithoutDisposition(answer) && !hasInstruction(answer),
            "A delete conveyed without current client authentication recorded no disposition.",
            "A delete conveyed without current client authentication was recorded as an erasure instruction."
          );

    if (!restartStepFits(Math.max(0, endedAt + 120_000 - Date.now()))) {
      return unresolved("Interrupted confidential revocation", "Time for the declared clock steps, restart and a deciding reply");
    }
    await advance(endedAt + 60_000);
    if (!restartStepFits()) {
      return unresolved("Interrupted confidential revocation", "Time remaining for a restart before the case limit");
    }
    requireProductRepair();
    await crash();
    const interruption = await as.revoke(refresh, { pdpp_disposition: "delete" }).catch(() => undefined);
    established(
      interruption === undefined,
      reason.fixture(
        "interrupted-revocation-exchange-without-acknowledgement",
        "Interrupted revocation exchange without an acknowledgement"
      )
    );
    family.capture.unacknowledgedRevocation();
    await restoreStage("start", restart);
    const after = lifecycleObservation(await restoreStage("product-read", () => as.lifecycle(first.id), (value) => value.status), first.id);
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

    const canRetry = restartStepFits(Math.max(0, endedAt + 120_000 - Date.now()));
    if (canRetry) await advance(endedAt + 120_000);
    const retried = canRetry ? await as.revoke(refresh, { pdpp_disposition: "delete" }).catch(() => undefined) : undefined;
    const retry = canRetry ? lifecycleObservation(await as.lifecycle(first.id), first.id) : undefined;
    const retrySource = "Revocation retry and lifecycle query after the retry";
    const retryCompletes: AssertionOutcome =
      retried?.status === 200 && retry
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
    const retryKeepsInstruction: AssertionOutcome = afterAnswer.erasure && retry
      ? lifecycleCheck(
          retrySource,
          retry,
          (answer) => isDeepStrictEqual(answer.erasure, afterAnswer.erasure) && epoch(answer.ended_at) === endedAt,
          "The retry left the existing instruction's clocks and identifier unchanged.",
          "The retry changed the clocks or identifier of an instruction that already existed."
        )
      : unresolved(
          "Revocation retry against an existing instruction",
          canRetry
            ? "An instruction recorded before the retry; none existed after the interrupted request"
            : "Time remaining for the clock move and a deciding retry"
        );

    return {
      byRecord: {
        // AS-25's sibling arms (refresh and access revocation scope, revocation_endpoint advertisement) are judged by
        // the cases that observe them; this case judges the authenticated and unauthenticated disposition arms.
        "AS-25": family.capture.attach(
          allOutcomes(
            "Confidential revocation dispositions with and without current client authentication",
            "Only the delete conveyed with current client authentication was recorded.",
            [erasedAfterRestart, unauthenticatedIgnored]
          ),
          "case",
          ["POST revocation endpoint", "POST lifecycle endpoint"]
        ),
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
  ["P4-2", "P4-6", "P4-8", "P4-9", "S10-revocation-12a", "S10-revocation-12b"],
  "per-record"
));

const refreshResult = defineCase("AS-32", "token-family-refresh-returns-frozen-grant", async (family) => {
  const as = await oauth(family);
  const first = await issue(family, as);
  const next = await as.refresh(
    needed(first.refresh, reason.fixture("current-refresh-credential", "Current refresh credential"))
  );
  const body = object(next.json);
  established(
    next.status === 200 && text(body.access_token) !== undefined,
    reason.fixture("observed-refresh-access-token-issuance", "Observed refresh access token issuance")
  );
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

export function finiteWireDeadline(seconds: unknown, offsetMs: number, afterMs: number): boolean {
  if (typeof seconds !== "number" || !finitePositive(seconds)) {
    return false;
  }
  const deadline = offsetMs + seconds * 1000;
  return Number.isFinite(deadline) && deadline > afterMs;
}

/** Two seconds covers the whole-second rounding of expires_in and exp plus the time between the two replies. */
const EXPIRY_TOLERANCE_MS = 2000;
const EXPIRY_CONDITION = { coreLine: 2736, condition: "when the access token has no expiration" } as const;

/** A token-specific issuance observation: a measured issuer event, RFC 7662 iat, or the fresh response's Date. */
async function observedIssuanceTime(
  family: TokenLifecycleFamily,
  issued: Pick<Awaited<ReturnType<typeof issue>>, "headers" | "token">,
  introspection: ReturnType<typeof tokenObservation>
): Promise<number | undefined> {
  const observedAt = await family.observeTokenIssuedAt?.(issued.token).catch(() => undefined);
  if (typeof observedAt === "number" && Number.isFinite(observedAt)) {
    return observedAt;
  }
  const { iat } = introspection.body;
  if (introspection.active === true && typeof iat === "number" && Number.isSafeInteger(iat) && iat > 0) {
    return iat * 1000;
  }
  const sentAt = epoch(issued.headers.get("date"));
  return Number.isFinite(sentAt) ? sentAt : undefined;
}

/** S10-token-security-7 compares remaining access-token lifetime with the same token's expiration. */
function expiresInAgreesWithExp(
  response: Readonly<Record<string, unknown>>,
  introspection: ReturnType<typeof tokenObservation>,
  issuedAt: number | undefined
): AssertionOutcome {
  const source = "Token response expires_in against introspection exp";
  if (introspection.active !== true || !("exp" in introspection.body)) {
    return unresolved(source, "A decoded active introspection response with exp for the same token");
  }
  const { exp } = introspection.body;
  const { expires_in: lifetime } = response;
  if (
    !(typeof lifetime === "number" && finitePositive(lifetime) && typeof exp === "number" && Number.isSafeInteger(exp))
  ) {
    return observed(
      source,
      false,
      "",
      "The exp and expires_in values did not describe a finite positive token lifetime."
    );
  }
  if (issuedAt === undefined) {
    return unresolved(source, "An observed issuance time for the access token itself, not the grant's timestamp");
  }
  const agrees = exp * 1000 > issuedAt && Math.abs(issuedAt + lifetime * 1000 - exp * 1000) <= EXPIRY_TOLERANCE_MS;
  return observed(
    source,
    agrees,
    "The token response's expires_in matched the same token's exp and observed issuance within two seconds.",
    "The token response's expires_in did not match the same token's exp and observed issuance within two seconds."
  );
}

/** S10-token-security-8: an access token with no expiration gets no expires_in. The condition is the introspection's missing exp. */
function noExpiryOmitsExpiresIn(
  response: Readonly<Record<string, unknown>>,
  introspection: ReturnType<typeof tokenObservation>
): AssertionOutcome {
  const source = "Token response expires_in for a token whose introspection has no exp";
  if (introspection.active !== true) {
    return unresolved(source, "A decoded active introspection response for the token");
  }
  if ("exp" in introspection.body) {
    return {
      outcome: "not-applicable",
      condition: EXPIRY_CONDITION,
      evidence: [
        {
          source: "Token introspection",
          observation: "The introspection response carried exp, so the access token has an expiration.",
        },
      ],
    };
  }
  return observed(
    source,
    !("expires_in" in response),
    "The token response omitted expires_in for the token with no expiration.",
    "The token response carried expires_in for a token whose introspection has no exp."
  );
}

/** S10-token-security-9: a token response with no expires_in is a token with no expiration, so its introspection omits exp. */
function noExpiresInOmitsExp(
  response: Readonly<Record<string, unknown>>,
  introspection: ReturnType<typeof tokenObservation>,
  condition: { readonly coreLine: number; readonly condition: string } = EXPIRY_CONDITION
): AssertionOutcome {
  const source = "Introspection exp for a token response with no expires_in";
  if ("expires_in" in response) {
    return {
      outcome: "not-applicable",
      condition,
      evidence: [
        {
          source: "POST token endpoint (authorization code)",
          observation: "The token response carried expires_in, so the access token has an expiration.",
        },
      ],
    };
  }
  if (introspection.active !== true) {
    return unresolved(source, "A decoded active introspection response for the token");
  }
  return observed(
    source,
    !("exp" in introspection.body),
    "The introspection response omitted exp for the token with no expiration.",
    "The introspection response carried exp for a token whose response has no expires_in."
  );
}

function finiteExpiry(
  source: string,
  payload: Readonly<Record<string, unknown>>,
  status: ReturnType<typeof tokenObservation>,
  issuedAt: number | undefined
): AssertionOutcome {
  if (finitePositive(payload.expires_in)) {
    return observed(source, true, "An issued access token had a finite lifetime.", "");
  }
  if (status.active !== true) {
    return unresolved(source, "An observed token lifetime or decoded positive introspection");
  }
  const { exp } = status.body;
  if (typeof exp === "number" && Number.isSafeInteger(exp) && exp > 0) {
    if (issuedAt === undefined) {
      return unresolved(source, "The observed issuance time of the access token with an absolute expiration");
    }
    return observed(
      source,
      exp * 1000 > issuedAt,
      "The access token's absolute expiration was after its observed issuance.",
      "The access token's absolute expiration was not after its observed issuance."
    );
  }
  return observed(source, false, "", "An observed active access token did not show finite expiry.");
}

const INITIAL_EXPIRY_ROUTES = ["POST token endpoint (authorization code)", "Token introspection"] as const;

async function continuousRenewal(
  family: CapturingTokenFamily,
  as: OAuth,
  first: Awaited<ReturnType<typeof issue>>
): Promise<{
  renewal: AssertionOutcome;
  successorExpiry?: AssertionOutcome;
  successorStatedLifetime?: AssertionOutcome;
}> {
  const source = "Continuous token refresh-family renewal";
  const unknown = unresolved(source, "A decoded response that renews the same grant with a successor access token");
  if (!first.refresh) {
    return { renewal: unknown };
  }
  const next = await as.refresh(first.refresh).catch(() => undefined);
  const body = object(next?.json);
  const bearer = text(body.access_token);
  if (next?.status !== 200 || !bearer) {
    return {
      renewal: next
        ? unresolved(source, `A decoded successor access token; renewal replied HTTP ${next.status} without one`)
        : unknown,
    };
  }
  const status = tokenObservation(await family.introspect(bearer).catch(() => undefined));
  const grant = object(object(rows(body.authorization_details)[0]).grant);
  const id = text(grant.grant_id) ?? text(status.body.grant_id);
  const contradicted = bindingMismatch(status, first.id, family.client.id) || (id !== undefined && id !== first.id);
  const renewal =
    contradicted || id === first.id
      ? observed(
          source,
          !contradicted,
          "Refresh issued an access token for the same grant without renewed consent.",
          "Refresh issued a token bound to a different grant or client."
        )
      : unknown;
  const issuedAt = await observedIssuanceTime(family, { token: bearer, headers: next.headers }, status);
  const successorExpiry = family.capture.attach(
    finiteExpiry("Renewed continuous token expiry", body, status, issuedAt),
    "case",
    finitePositive(body.expires_in)
      ? ["POST token endpoint (refresh)"]
      : ["POST token endpoint (refresh)", "Token introspection"]
  );
  // The absence of an expiry observation is not a wrong stated lifetime.
  // When the successor actually claims expires_in, judge Core 2736 on that token.
  const successorStatedLifetime =
    "expires_in" in body
      ? family.capture.attach(expiresInAgreesWithExp(body, status, issuedAt), "case", [
          "POST token endpoint (refresh)",
          "Token introspection",
        ])
      : undefined;
  return { renewal, successorExpiry, ...(successorStatedLifetime && { successorStatedLifetime }) };
}

/** Core 2736 on the initial and the renewed token: a contradiction or a gap in either decides the record first. */
function combinedStatedLifetime(first: AssertionOutcome, successor: AssertionOutcome | undefined): AssertionOutcome {
  if (first.outcome === "fail") {
    return first;
  }
  if (successor && (successor.outcome === "fail" || isUndecidedOutcome(successor))) {
    return successor;
  }
  if (first.outcome === "pass" && successor?.outcome === "pass") {
    return { ...first, evidence: [first.evidence[0], ...first.evidence.slice(1), ...successor.evidence] };
  }
  return first;
}

export function continuousRenewalWitness(
  expiry: AssertionOutcome,
  renewal: AssertionOutcome,
  successor: AssertionOutcome | undefined
): AssertionOutcome {
  const decided = [expiry, renewal, successor].filter((value) => value !== undefined);
  return decided.find(({ outcome }) => outcome === "fail") ??
    decided.find(({ outcome }) => outcome !== "pass") ??
    (successor ?? {
      outcome: "not-run",
      reason: reason.fixture("renewal-expiry-witness", "Independently observed finite expiry of the renewed access token."),
    });
}

const finiteExpiration = defineCase(
  "AS-35",
  "token-family-continuous-token-finite-expiration",
  async (family) => {
    const { capture } = family;
    const as = await oauth(family);
    const first = await issue(family, as);
    const status = tokenObservation(await family.introspect(first.token).catch(() => undefined));
    const at = await observedIssuanceTime(family, first, status);
    const initial = finiteExpiry("Initial continuous token expiry", first.body, status, at);
    const finite = capture.attach(
      initial,
      "case",
      finitePositive(first.body.expires_in) ? ["POST token endpoint (authorization code)"] : INITIAL_EXPIRY_ROUTES
    );
    const expiryFields = {
      "S10-token-security-7": capture.attach(
        expiresInAgreesWithExp(first.body, status, at),
        "case",
        INITIAL_EXPIRY_ROUTES
      ),
      "S10-token-security-8": capture.attach(noExpiryOmitsExpiresIn(first.body, status), "case", INITIAL_EXPIRY_ROUTES),
      "S10-token-security-9": capture.attach(noExpiresInOmitsExp(first.body, status), "case", INITIAL_EXPIRY_ROUTES),
      // Core 2000 states the same omission for the introspection exp member. A token response that carries expires_in
      // shows a token with an expiration, so the duty does not apply, measured on that response.
      "8.L2000b": capture.attach(
        noExpiresInOmitsExp(first.body, status, { coreLine: 2000, condition: "when the token has no expiration" }),
        "case",
        INITIAL_EXPIRY_ROUTES
      ),
    };
    const { renewal, successorExpiry, successorStatedLifetime } = await continuousRenewal(family, as, first);
    // Evidence that the initial token expires cannot settle the lifetime of a token issued on renewal.
    const observedLifetimes = successorExpiry ? [finite, successorExpiry] : [finite];
    const observedExpiry: AssertionOutcome =
      observedLifetimes.find(({ outcome }) => outcome === "fail") ??
      observedLifetimes.find(({ outcome }) => outcome !== "pass") ??
      (finite.outcome === "pass" && successorExpiry?.outcome === "pass"
        ? { ...finite, evidence: [finite.evidence[0], ...finite.evidence.slice(1), ...successorExpiry.evidence] }
        : finite);
    // A successor whose stated lifetime contradicts its own persisted expiration (Core 2736) shows no usable expiry.
    const expiry: AssertionOutcome =
      observedExpiry.outcome === "pass" && successorStatedLifetime?.outcome === "fail"
        ? unresolved("Renewed continuous token expiry", "A successor with a lifetime consistent with its stated expiry")
        : observedExpiry;
    // A successor with no expiry fails the sentence through `expiry` above; renewal that supplies no successor (HTTP
    // 410, 429 or 503) decides nothing.
    const renewed = capture.attach(renewal, "case", ["POST token endpoint (refresh)"]);
    // Core 1484 and 2551 give the finite expiration and the refresh-family renewal in one sentence: a token with no
    // expiration fails both halves, and an unobserved renewal leaves the sentence Not verified, never Passed.
    // AS-35, AS-35b, 7-1484-4 and 7-1484-4b each state the whole sentence, so each needs the renewal too.
    const sentence =
      [expiry, renewed].find(({ outcome }) => outcome === "fail") ??
      [expiry, renewed].find(({ outcome }) => outcome !== "pass") ??
      renewed;
    const firstStatedLifetime = expiryFields["S10-token-security-7"];
    const statedLifetime = combinedStatedLifetime(firstStatedLifetime, successorStatedLifetime);
    // AS-35b: a stated expires_in is a finite expiration only if the token's own introspected exp agrees with it, on the
    // initial and the renewed token, so a lifetime that is only stated never passes.
    // A token with no expires_in rests on its introspected exp, which `sentence` already judges.
    const stated = [
      ...("expires_in" in first.body ? [firstStatedLifetime] : []),
      ...(successorStatedLifetime ? [successorStatedLifetime] : []),
    ];
    const corroborated =
      [sentence, ...stated].find(({ outcome }) => outcome === "fail") ??
      [sentence, ...stated].find(({ outcome }) => outcome !== "pass") ??
      sentence;
    return {
      byRecord: {
        // AS-35 and 7-1484-4 state the whole Core 2551 and 1484 sentence, and this case observes a continuous grant: the
        // finite expiry alone does not decide them, the observed refresh-family renewal must too.
        "AS-35": sentence,
        "7-1484-4": sentence,
        "AS-35b": corroborated,
        "7-1484-4b": sentence,
        ...expiryFields,
        "S10-token-security-7": statedLifetime,
      },
    };
  },
  [
    "AS-35b",
    "7-1484-4",
    "7-1484-4b",
    "8.L2000b",
    "S10-token-security-7",
    "S10-token-security-8",
    "S10-token-security-9",
  ],
  "per-record"
);

/** Core 1718 permits only stored digests; no token values enter the assessment. */
function capturedTokenDigestStorage(storage: CapturedLifecycleDuties["storage"]): AssertionOutcome {
  return storage &&
    Number.isSafeInteger(storage.inspected) &&
    storage.inspected > 0 &&
    (storage.representation === "digests-only" || storage.representation === "raw-token-retained")
    ? observed(
        "Authorized inspection of the lifecycle credential store",
        storage.representation === "digests-only",
        "The inspected lifecycle credentials were retained only as digests.",
        "The inspected lifecycle store retained a raw token."
      )
    : unresolved(
        "Lifecycle credential storage",
        "An independent snapshot of how issued lifecycle credentials were stored"
      );
}

/**
 * The Core 2555 summary, as far as this case observes it: the retired-token query, its state, the write refusal and the
 * held-data readback. The remaining clauses (digest-only storage, disablement, per-client retry admission,
 * advertisement, indistinguishable invalid_grant answers, first-receipt reporting) are their own records, each decided by
 * its own case; the report passes AS-39 only when each of them passes (SUMMARY_RECORD_COMPONENTS). A target's own report
 * of them (capturedLifecycleDuties) never decides. The arms are Fail when one contradicts and Not verified when one is
 * undecided.
 */
export function retiredPublicLifecycleOutcomes(
  query: AssertionOutcome,
  write: AssertionOutcome,
  held: AssertionOutcome,
  queryState: AssertionOutcome = query,
  // Further Core 1713 query arms (the expired and the superseded token) that judge AS-39 alone.
  queryArms: readonly AssertionOutcome[] = []
) {
  const writeContradiction = [write, held].find(({ outcome }) => outcome === "fail");
  const writeRecord: AssertionOutcome =
    writeContradiction ??
    (write.outcome === "pass" && held.outcome === "pass"
      ? { outcome: "pass", evidence: [...write.evidence, ...held.evidence] }
      : unresolved("Retired-token write", "Decoded current-authentication refusal and unchanged held-data readback"));
  const aggregateContradiction = [query, queryState, writeRecord, ...queryArms].find(
    ({ outcome }) => outcome === "fail"
  );
  return {
    byRecord: {
      "AS-39":
        aggregateContradiction ??
        lifecycleArms([
          ...(queryState === query ? [query, writeRecord] : [query, queryState, writeRecord]),
          ...queryArms,
        ]),
      "7.21-6": query,
      "7-1714-0": writeRecord,
      "7-1714-3": writeRecord,
    },
  };
}

function capturedHistoricalDecision(
  capture: TokenFamilyCapture,
  decision: Decision,
  source: string,
  affirmative: string,
  contradiction: string
): AssertionOutcome {
  return decision === "undecided"
    ? unresolved(source, "Decoded grant-bound reply for this observation")
    : capture.attach(observed(source, decision === "pass", affirmative, contradiction), "late-lifecycle");
}

const historicalQuery = defineCase(
  "AS-39",
  "token-family-retired-public-query-only",
  async (family) => {
    established(
      family.client.authentication === "public",
      reason.fixture("public-client-historical-lifecycle-query", "Public client for historical lifecycle query")
    );
    const end = needed(
      family.controls?.endGrant,
      reason.control("tokens.controls.endGrant", "Synthetic owner revocation control")
    );
    const short = await issueShortLived(family);
    const as = await oauth(family);
    // Core 1713: a superseded refresh token the AS issued to this public client still authenticates a query for its grant.
    const rotated = await issue(family, as);
    const rotatedRefresh = needed(
      rotated.refresh,
      reason.fixture("current-refresh-credential", "Current refresh credential")
    );
    established(
      (await as.refresh(rotatedRefresh)).status === 200,
      reason.fixture("refresh-rotation", "Refresh that supersedes the presented refresh token")
    );
    const supersededReply = await as.lifecycle(rotated.id, rotatedRefresh).catch(() => undefined);
    const superseded = supersededReply ? lifecycleObservation(supersededReply, rotated.id) : undefined;
    const supersededRecord = capturedHistoricalDecision(
      family.capture,
      superseded?.decodedRefusal ||
        (superseded?.bound && superseded.answer?.error === "invalid_grant" && [200, 400].includes(superseded.status))
        ? "fail"
        : superseded?.bound && superseded.status === 200 && superseded.answer?.read_state === "active"
          ? "pass"
          : "undecided",
      "Superseded-token own-grant query",
      "The public client's superseded refresh token was accepted for its own grant.",
      "The grant-bound query refused the public client's superseded refresh token."
    );
    const first = await issue(family, as);
    await end(first.id, "keep");
    const queryResponse = await as.lifecycle(first.id, first.token).catch(() => undefined);
    const query = queryResponse ? lifecycleObservation(queryResponse, first.id) : undefined;
    const state = query?.status === 200 ? lifecycleFieldOutcome(query, "read_state", "revoked", "active") : "undecided";
    const acceptedQuery = query?.bound && query.status === 200 && query.answer?.read_state === "active";
    let acceptance: Decision = "undecided";
    // Core 1713: a decoded refusal of a retired token the client was issued for this grant breaks the duty to accept it.
    if (
      query?.decodedRefusal ||
      (query?.bound && query.answer?.error === "invalid_grant" && (query.status === 200 || query.status === 400))
    ) {
      acceptance = "fail";
    } else if (state === "pass" || acceptedQuery) {
      acceptance = "pass";
    }
    const queryRecord = capturedHistoricalDecision(
      family.capture,
      acceptance,
      "Retired-token own-grant query",
      "The public client's covering retired token was accepted for its own grant.",
      "The grant-bound query refused the public client's covering retired token."
    );
    const queryState = capturedHistoricalDecision(
      family.capture,
      state,
      "Retired-token query state",
      "The queried grant reported revoked read state.",
      "The retired-token query did not preserve the expected grant binding and revoked state."
    );
    const writeResponse = await as
      .lifecycle(first.id, first.token, { pdpp_disposition: "delete" })
      .catch(() => undefined);
    const write = writeResponse ? lifecycleObservation(writeResponse, first.id) : undefined;
    const writeDecision = write ? lifecycleWriteOutcome(write) : "undecided";
    const acceptedWrite =
      write?.status === 200 &&
      write.bound &&
      write.answer?.error === undefined &&
      (write.answer?.held_data === "erase" || write.answer?.held_data === "permitted");
    const nonAcceptance: Decision = writeDecision === "pass" ? "pass" : "undecided";
    const writeRecord = capturedHistoricalDecision(
      family.capture,
      acceptedWrite ? "fail" : nonAcceptance,
      "Retired-token disposition write",
      "The grant-bound write required current authentication.",
      "The retired token received a successful disposition-write decision."
    );
    // The expired-token legs wait for the short grant's real ending, so they come last.
    const finish = async (write: AssertionOutcome, held: AssertionOutcome) => {
      const expired = await queryExpired(family, short);
      // AS-39 names the expired token too: a run that could not query with one leaves AS-39 open, never passed.
      const expiredArm =
        expired.acceptance ??
        unresolved(
          "Expired-token own-grant query",
          "A public client registered with a short real grant lifetime (expiryClient), queried with its expired token"
        );
      return retiredPublicLifecycleOutcomes(
        expired.acceptance ? bothHold(queryRecord, expired.acceptance) : queryRecord,
        write,
        held,
        expired.state ? bothHold(queryState, expired.state) : queryState,
        [expiredArm, supersededRecord]
      );
    };
    if (writeDecision === "fail") {
      return finish(
        writeRecord,
        unresolved("Held-data readback", "Not observed after a contradictory write decision")
      );
    }
    const heldResponse = await as
      .lifecycle(
        first.id,
        needed(first.refresh, reason.fixture("current-refresh-credential", "Current refresh credential"))
      )
      .catch(() => undefined);
    const held = heldResponse ? lifecycleObservation(heldResponse, first.id) : undefined;
    const heldState =
      held?.status === 200 && held.bound ? lifecycleFieldOutcome(held, "held_data", "permitted", "erase") : "undecided";
    const heldRecord = capturedHistoricalDecision(
      family.capture,
      heldState,
      "Authenticated held-data readback",
      "Held-data disposition stayed permitted.",
      "Authenticated readback contradicted the expected unchanged held-data disposition."
    );
    return finish(writeRecord, heldRecord);
  },
  ["7.21-6", "7-1714-0", "7-1714-3"],
  "per-record"
);

const orderedAssessment = defineCase(
  "AS-40",
  "token-family-acknowledged-erasure-blocks-positive-assessment",
  async (family) => {
    established(
      family.client.authentication === "public",
      reason.fixture("public-client-refresh-authenticated-query", "Public client for a refresh-authenticated query")
    );
    const as = await oauth(family);
    const first = await issue(family, as);
    const refresh = needed(first.refresh, reason.fixture("current-refresh-credential", "Current refresh credential"));
    established(
      assessment(await as.lifecycle(first.id, refresh), first.id).held_data === "permitted",
      reason.fixture("initial-positive-assessment", "Initial positive assessment")
    );
    established(
      (await as.revoke(refresh, { pdpp_disposition: "delete" })).status === 200,
      reason.fixture("acknowledged-erasure-via-revocation", "Acknowledged erasure via revocation")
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
  const end = needed(
    family.controls?.endGrant,
    reason.control("tokens.controls.endGrant", "Synthetic owner revocation control")
  );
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
  const assessmentOutcome = state ? lifecycleFieldOutcome(state, "read_state", "revoked", "active") : "undecided";
  const introspection = tokenObservation(status);
  let introspectionOutcome: Decision = "undecided";
  if (introspection.active === false) {
    introspectionOutcome = "pass";
  }
  if (introspection.active === true) {
    introspectionOutcome = "fail";
  }
  let readOutcome: Decision = "undecided";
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
  if (outcome === "undecided") {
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

const ownerErasureDisclaimer = defineCase("7.18-29", "token-family-owner-erasure-confirmation", async (family) => {
  const observe = needed(
    family.observeOwnerErasureConfirmation,
    reason.control("tokens.observeOwnerErasureConfirmation", "Owner-facing erasure confirmation capture")
  );
  const end = needed(
    family.controls?.endGrant,
    reason.control("tokens.controls.endGrant", "Synthetic owner erasure control")
  );
  const granted = await issue(family, await oauth(family));
  await end(granted.id, "delete");
  const confirmation = needed(
    await observe(granted.id),
    reason.fixture(
      "displayed-confirmation-synthetic-owner-delete",
      "Displayed confirmation for the synthetic owner delete"
    )
  );
  family.capture.ownerErasureConfirmation(confirmation);
  return observed(
    "Owner erasure confirmation",
    confirmation.clientDutiesShown === true && confirmation.remoteDeletionUnproven === true,
    "The displayed confirmation distinguished client duties from proof of remote deletion.",
    "The displayed confirmation did not distinguish client duties from proof of remote deletion."
  );
});

const DEVICE_CODE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** What the first exchange of a device code after its grant ended showed, or why that exchange could not be judged. */
interface DevicePath {
  readonly decision: Decision;
  readonly why?: string;
}

/** RFC 8628 3.5: these ask the client to poll again, so they refuse nothing. */
const DEVICE_CODE_WAITING = new Set(["authorization_pending", "slow_down"]);

/**
 * A device code first exchanged after its grant ended: a token contradicts the ending, a decoded OAuth error refuses it.
 * `unproven` says why a token's own reply does not show an ended grant, where the case could not know the end itself.
 */
async function endedDeviceCodeDecision(
  redeem: () => Promise<{ readonly status: number; readonly body: unknown }>,
  unproven: (body: Readonly<Record<string, unknown>>) => string | undefined = () => undefined
): Promise<DevicePath> {
  const reply = await redeem().catch(() => undefined);
  const body = object(reply?.body);
  if (text(body.access_token) || text(body.refresh_token)) {
    const why = unproven(body);
    return why ? { decision: "undecided", why } : { decision: "fail" };
  }
  const refused = reply?.status === 400 && typeof body.error === "string" && !DEVICE_CODE_WAITING.has(body.error);
  return { decision: refused ? "pass" : "undecided" };
}

/** With no end chosen by the owner, only the reply's own `expires_at` shows that the token's grant has ended. */
function grantNotShownEnded(body: Readonly<Record<string, unknown>>): string | undefined {
  const ends = (Array.isArray(body.authorization_details) ? body.authorization_details : [])
    .map((detail) => Date.parse(String(object(object(detail).grant).expires_at)))
    .filter(Number.isFinite);
  if (ends.length === 0) return "the token reply names no expires_at, and the owner chose no end, so its grant may still run";
  return ends.some((at) => at > Date.now()) ? "the token reply shows a grant that has not ended yet" : undefined;
}

/**
 * The AS-44c paths (Core 2560, 1818) beyond the refresh exchange and the lifecycle answer, probed after the grant ended:
 * the grant's own authorization code presented again (the code exchange and re-delivery of a token already minted), a
 * device-code exchange, package fan-out, and a lifecycle write authenticated only by the ended grant's token. A token or
 * an accepted write on any path contradicts the ending. A path the AS does not offer is shown absent by its metadata and,
 * for the device-code grant, by a refused exchange; a path it offers but this case cannot drive leaves the record open.
 */
async function endedGrantPathDecisions(
  family: TokenLifecycleFamily,
  as: OAuth,
  clientId: string,
  granted: { readonly id: string },
  endedToken: string,
  deviceEnded?: DevicePath
): Promise<{ readonly decision: Decision; readonly failed: readonly string[]; readonly open: readonly string[] }> {
  const paths: [string, Decision][] = [];
  const redelivery = await as.redeemAgain().catch(() => undefined);
  paths.push([
    "authorization code presented again",
    redelivery ? issuedCredentialOutcome(object(redelivery.json), redelivery.status) : "undecided",
  ]);
  const metadata = await request(family.metadataUrl, family.metadataUrl).catch(() => undefined);
  const document = metadata?.status === 200 ? object(metadata.json) : undefined;
  const grantTypes = Array.isArray(document?.grant_types_supported) ? document.grant_types_supported : undefined;
  let device: Decision = "undecided";
  if (grantTypes && !grantTypes.includes(DEVICE_CODE_GRANT)) {
    const reply = await as
      .redeem({
        grant_type: DEVICE_CODE_GRANT,
        client_id: clientId,
        device_code: randomBytes(16).toString("base64url"),
      })
      .catch(() => undefined);
    const body = object(reply?.json);
    if (text(body.access_token) || text(body.refresh_token)) {
      device = "fail";
    } else if (reply?.status === 400 && typeof body.error === "string") {
      device = "pass";
    }
  }
  paths.push([
    deviceEnded?.why ? `device-code exchange (${deviceEnded.why})` : "device-code exchange",
    deviceEnded?.decision ?? device,
  ]);
  let fanOut: Decision = "undecided";
  if (document) {
    fanOut = document.pdpp_package_disconnect_endpoint === undefined ? "pass" : "undecided";
  }
  paths.push(["package fan-out", fanOut]);
  const writeReply = await as
    .lifecycleForm({ grant_id: granted.id, token: endedToken, pdpp_disposition: "delete" }, {})
    .catch(() => undefined);
  const write = writeReply ? lifecycleObservation(writeReply, granted.id) : undefined;
  let writeDecision: Decision = "undecided";
  if (write?.status === 200 && write.bound && write.answer?.error === undefined) {
    writeDecision = "fail";
  } else if (write && (write.decodedRefusal || (write.bound && typeof write.answer?.error === "string"))) {
    writeDecision = "pass";
  }
  paths.push(["lifecycle write authenticated by the ended grant's token", writeDecision]);
  return {
    decision: combines(paths.map(([, decision]) => decision)),
    failed: paths.filter(([, decision]) => decision === "fail").map(([name]) => name),
    open: paths.filter(([, decision]) => decision === "undecided").map(([name]) => name),
  };
}

const endedByOwner = defineCase("AS-44c", "token-family-owner-ending-yields-no-token", async (family) => {
  const end = needed(
    family.controls?.endGrant,
    reason.control("tokens.controls.endGrant", "Synthetic owner revocation control")
  );
  const as = await oauth(family);
  const granted = await issue(family, as);
  const refresh = needed(
    granted.refresh,
    reason.fixture("refresh-credential-continuous-grant", "Refresh credential of a continuous grant")
  );
  await end(granted.id, "keep");
  const refreshed = await as.refresh(refresh).catch(() => undefined);
  const lifecycleResponse = await as.lifecycle(granted.id, refresh).catch(() => undefined);
  const lifecycle = lifecycleResponse ? lifecycleObservation(lifecycleResponse, granted.id) : undefined;
  const refreshOutcome = refreshed ? issuedCredentialOutcome(object(refreshed.json), refreshed.status) : "undecided";
  const lifecycleOutcome = lifecycle
    ? lifecycleFieldOutcome(lifecycle, "read_state", "revoked", "active")
    : "undecided";
  const token = tokenObservation(await family.introspect(granted.token).catch(() => undefined));
  const tokenOutcome: Decision = token.active === true ? "fail" : token.active === false ? "pass" : "undecided";
  // The device flow issues its own grant: it is ended first, and only then is its device code exchanged.
  const device = await family.deviceGrant?.([family.ordinaryDetail], family.client.id).catch(() => undefined);
  let deviceEnded: DevicePath | undefined;
  if (device?.grantId) {
    await end(device.grantId, "keep");
    deviceEnded = await endedDeviceCodeDecision(device.redeem);
  } else if (device) {
    deviceEnded = {
      decision: "undecided",
      why: device.unnamed ?? "nothing names the grant of a device code before its first exchange: the flow does not, and the owner's grant list showed no single new grant",
    };
  }
  const others = await endedGrantPathDecisions(family, as, family.client.id, granted, refresh, deviceEnded);
  const outcome = combines([refreshOutcome, lifecycleOutcome, tokenOutcome, others.decision]);
  const source = "Issuance, introspection and assessment paths after the owner ended the grant";
  if (outcome === "undecided") {
    return unresolved(
      source,
      `A credential-free invalid_grant refusal, an inactive token, a decoded ended-grant lifecycle answer and a decided answer on every other path; refresh returned HTTP ${refreshed?.status ?? "no response"}${others.open.length > 0 ? `; open: ${others.open.join(", ")}` : ""}.`
    );
  }
  return observed(
    source,
    outcome === "pass",
    "No path issued a token for the ended grant or accepted a write authenticated by its token: refresh, the authorization code presented again, device-code, package fan-out and the lifecycle write all refused, introspection reported the token inactive, and the assessment reported the grant revoked.",
    `The AS contradicted the owner's ending: ${[
      ...(refreshOutcome === "fail" ? ["a token on the refresh path"] : []),
      ...(lifecycleOutcome === "fail" ? ["an active lifecycle assessment"] : []),
      ...(tokenOutcome === "fail" ? ["an active introspection result"] : []),
      ...others.failed,
    ].join(", ")}.`
  );
});

const endedByExpiryBase = defineCase("AS-44c", "token-family-expiry-yields-no-token", async (family) => {
  // A target that registers a client with a short real grant lifetime has the owner approve an ordinary request on it
  // and the case waits for the ending the product answers; no expiry is requested, so no owner control for one is needed.
  const expiryClient = family.expiryClient;
  if (!expiryClient) needed(family.approve, reason.control("tokens.approve", "Owner approval control that sets a grant expiry"));
  const as = await oauth(family, expiryClient ?? family.client);
  const askedAt = Date.now();
  const granted = await issue(family, as, false, expiryClient ? undefined : { expiresAt: requestedGrantEnding() });
  const refresh = needed(
    granted.refresh,
    reason.fixture("refresh-credential-continuous-grant", "Refresh credential of a continuous grant")
  );
  const ending = answeredGrantEnding(granted.grant.expires_at);
  established(
    tokenObservation(await family.introspect(granted.token)).active === true,
    reason.fixture("initially-active-token-status", "Initially active token status")
  );
  await waitPastEnding(ending);
  const token = tokenObservation(await family.introspect(granted.token).catch(() => undefined));
  const refreshed = await as.refresh(refresh).catch(() => undefined);
  const lifecycleResponse = await as.lifecycle(granted.id, refresh).catch(() => undefined);
  const lifecycle = lifecycleResponse ? lifecycleObservation(lifecycleResponse, granted.id) : undefined;
  let tokenOutcome: Decision = "undecided";
  if (token.active === true) {
    tokenOutcome = "fail";
  }
  if (token.active === false) {
    tokenOutcome = "pass";
  }
  const refreshOutcome = refreshed ? issuedCredentialOutcome(object(refreshed.json), refreshed.status) : "undecided";
  const lifecycleOutcome = lifecycle
    ? lifecycleFieldOutcome(lifecycle, "read_state", "expired", "active")
    : "undecided";
  // The owner's chosen end is known exactly. Otherwise every grant of the short-lived client lasts no longer than the
  // one above did from the moment it was asked for.
  const choice = family.expiryClientChoice?.();
  const device = expiryClient ? await family.deviceGrant?.([family.ordinaryDetail], expiryClient.id, choice).catch(() => undefined) : undefined;
  let deviceEnded: DevicePath | undefined;
  if (device) {
    const endsAt = choice?.expiresAt === undefined ? Date.now() + (ending - askedAt) : Date.parse(choice.expiresAt);
    if (endsAt - Date.now() <= 90_000) {
      await waitPastEnding(endsAt + 1000);
      deviceEnded = await endedDeviceCodeDecision(device.redeem, choice?.expiresAt === undefined ? grantNotShownEnded : undefined);
    } else {
      deviceEnded = { decision: "undecided", why: "the grant of the device code ends more than 90 seconds from now" };
    }
  }
  const others = await endedGrantPathDecisions(family, as, (expiryClient ?? family.client).id, granted, refresh, deviceEnded);
  const outcome = combines([tokenOutcome, refreshOutcome, lifecycleOutcome, others.decision]);
  const source = "Issuance, introspection and assessment paths after the grant's expiry";
  if (outcome === "undecided") {
    return unresolved(
      source,
      `Decoded inactive, invalid_grant and expired lifecycle decisions and a decided answer on every other path; refresh returned HTTP ${refreshed?.status ?? "no response"}${others.open.length > 0 ? `; open: ${others.open.join(", ")}` : ""}.`
    );
  }
  return observed(
    source,
    outcome === "pass",
    "After the expiry the token was inactive, the assessment reported the grant expired, and no path issued a token or accepted a write: refresh, the authorization code presented again, device-code, package fan-out and the lifecycle write all refused.",
    `An expired grant still produced ${[
      ...(tokenOutcome === "fail" ? ["an active token"] : []),
      ...(refreshOutcome === "fail" ? ["a refreshed token"] : []),
      ...(lifecycleOutcome === "fail" ? ["a positive assessment"] : []),
      ...others.failed,
    ].join(", ")}.`
  );
});
const endedByExpiry: FamilyCase<"tokens"> = { ...endedByExpiryBase, realTime: true };

/**
 * Cases that authenticate as a client with a secret, named by their first record. Every other case reads a public client,
 * the one a target that registers a single client registers by default.
 */
const CONFIDENTIAL_CLIENT_RECORDS = new Set(["AS-25", "AS-44i", "7-1739-0", "D3-2", "7-1720-0", "7-1746-3"]);

const bindingsKept = defineCase(
  "AS-44i",
  "token-family-ended-grant-bindings-kept-while-erasure-is-owed",
  async (family) => {
    const end = needed(
      family.controls?.endGrant,
      reason.control("tokens.controls.endGrant", "Synthetic owner revocation control")
    );
    // Core 2560 asks the AS to keep an ended grant's bindings while erasure is owed. The 400-day horizon is the upper
    // limit of that duty, not what is observed: without a controlled clock the bindings are read again after a further
    // action of the same client, and the records 7.23-34 and 7.23-35 rest on what is observed at the duty's own
    // conditions, as a sample that says elapsed retention is not observed (driver ruling 12-11: no clock is moved).
    const advance = family.controls?.advanceTo;
    const as = await oauth(family);
    const granted = await issue(family, as);
    // Core 1713: a public client authenticates its lifecycle query with a token the AS issued for the grant, even one
    // that has since expired or been revoked. A confidential client authenticates itself and sends none.
    const queryToken = family.client.authentication === "confidential" ? undefined : granted.token;
    // While the grant can still authorize reads, its lifecycle and authentication bindings are answered (Core 1739).
    const live = lifecycleObservation(await as.lifecycle(granted.id, queryToken), granted.id);
    await end(granted.id, "delete");
    const before = assessment(await as.lifecycle(granted.id, queryToken), granted.id);
    const endedAt = epoch(before.ended_at);
    established(
      before.read_state === "revoked" && text(object(before.erasure).instruction_id) !== undefined,
      reason.fixture("ended-grant-recorded-erasure-instruction", "An ended grant with a recorded erasure instruction")
    );
    if (advance) {
      await advance(endedAt + 400 * DAY);
    } else {
      // A second action of the same client, then the same query: the ended grant's bindings must not depend on it.
      await issue(family, as);
    }
    const after = lifecycleObservation(await as.lifecycle(granted.id, queryToken), granted.id);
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
    // Without a controlled clock the retention interval itself is not observed. What is observed is the duty's own
    // condition: the bindings answered while the grant could still authorize reads, and the bindings and the erasure
    // instruction (with any reported exception) still answered after the owner ended the grant, while that instruction
    // is unresolved and again after a further action. A purge that comes too early fails; retention across elapsed time
    // stays unobserved, which is why the matrix records these two as a sample of the duty.
    const elapsedNote = " Retention across elapsed time is not observed.";
    const answer = after.answer ?? {};
    const firstErasure = object(before.erasure);
    const lateErasure = object(answer.erasure);
    const sameExceptions =
      JSON.stringify(firstErasure.exceptions ?? null) === JSON.stringify(lateErasure.exceptions ?? null);
    const sameInstant = epoch(answer.ended_at) === epoch(before.ended_at);
    const retentionCommon = after.bound && answer.read_state === "revoked" && sameInstant;
    const sameErasure =
      after.bound &&
      sameExceptions &&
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
            advance
              ? "Lifecycle answer for the ended grant after a long interval"
              : "Lifecycle answer for the ended grant after a further action of the same client",
            retentionCommon && (advance !== undefined || sameErasure),
            "The AS retained the grant's terminal state and ending instant.",
            "The AS changed or lost the grant's terminal state or ending instant."
          ),
          "lifecycle"
        ),
        "7.23-34": live.decoded
          ? capture.attach(
              observed(
                advance === undefined
                  ? "Lifecycle grant binding while the grant could authorize reads, right after its ending with the erasure unresolved, and after a further action of the same client"
                  : "Lifecycle grant binding while the grant could authorize reads, and after a long interval",
                live.bound && before.grant_id === granted.id && after.bound,
                `The lifecycle answer stayed bound to the requested grant while the grant was live and after it ended with its erasure unresolved.${advance === undefined ? elapsedNote : ""}`,
                "The lifecycle answer lost or changed the requested grant binding."
              ),
              "lifecycle"
            )
          : unresolved(
              "Lifecycle query for the grant while it could authorize reads",
              `A decoded lifecycle answer for the live grant; observed HTTP ${live.status}.`
            ),
        "7.23-35": capture.attach(
          observed(
            advance === undefined
              ? "Erasure instruction right after the ending and after a further action of the same client"
              : "Erasure instruction after a long interval",
            sameErasure,
            `The AS still returned the same erasure instruction, with its reported exceptions and bindings, while no completion was reported.${advance === undefined ? elapsedNote : ""}`,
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
  const as = await oauth(family);
  const grant = await issue(family, as);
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
  if (!decodedRefusal) {
    return observed(
      "Ordinary Core exchange with an unknown bearer",
      false,
      "",
      "The RS did not return the required 401, Bearer challenge and error code for an unknown bearer."
    );
  }
  // Core 2598 covers every inactive access token, not only unknown ones. The control token is revoked
  // (its family covers the grant, so only that token ends) and read again: the same 401 invalid_token
  // challenge is required, and the structured code may name the revocation only as grant_revoked, never
  // grant_expired. An expired-token arm needs a short-lived grant on the product's clock (expiryClient).
  const revoked = await as.revoke(grant.token, { token_type_hint: "access_token" }).catch(() => undefined);
  if (revoked?.status !== 200) {
    return unresolved(
      "Revoked-token RS decision",
      `An acknowledged access-token revocation before the revoked-token read; observed HTTP ${revoked?.status}.`
    );
  }
  const afterRevoke = await family.read(grant.token);
  const afterChallenge = afterRevoke.headers.get("WWW-Authenticate") ?? "";
  const afterBody = await family.capture.readBody(afterRevoke);
  if (rows(object(afterBody).data).length > 0) {
    return observed(
      "Ordinary Core exchange with a revoked bearer",
      false,
      "",
      "The RS disclosed records while handling a revoked bearer."
    );
  }
  if (!afterBody || typeof afterBody !== "object") {
    return unresolved("Revoked-token RS decision", "A decoded response body for the revoked-bearer read");
  }
  if (
    afterRevoke.status === 429 ||
    afterRevoke.status >= 500 ||
    afterRevoke.status < 200 ||
    (afterRevoke.status >= 300 && afterRevoke.status < 400) ||
    afterRevoke.status === 404
  ) {
    return unresolved(
      "Revoked-token RS decision",
      `A decoded 401 Bearer challenge; observed HTTP ${afterRevoke.status}.`
    );
  }
  const afterCode = object(object(afterBody).error).code;
  return observed(
    "Ordinary Core exchanges with unknown and revoked bearers",
    afterRevoke.status === 401 &&
      BEARER_CHALLENGE.test(afterChallenge) &&
      bearerInvalidToken(afterChallenge) &&
      (afterCode === "authentication_error" || afterCode === "grant_revoked"),
    "The RS refused both the unrecognized token and the revoked token with an invalid_token Bearer challenge and a code that does not misname the cause.",
    "The RS did not refuse the revoked token with the required 401, Bearer challenge and error code."
  );
});

/** Two decisions agree only when both do: an observed failure wins, then an undecided part leaves the record open. */
function decide(...parts: readonly Decision[]): Decision {
  if (parts.includes("fail")) {
    return "fail";
  }
  return parts.includes("undecided") ? "undecided" : "pass";
}

/** A reply the target could not answer is not verified; otherwise the held condition decides pass or fail. */
function replyDecision(reply: { readonly status: number }, holds: boolean): Decision {
  if (reply.status >= 500 || reply.status === 429) {
    return "undecided";
  }
  return holds ? "pass" : "fail";
}

/** An introspection that reports the token inactive passes; an undecoded answer is not verified. */
function activeDecision(active: boolean | undefined): Decision {
  if (active === undefined) {
    return "undecided";
  }
  return active ? "fail" : "pass";
}

/** The RS refuses a recovery token with a bearer invalid_token challenge; rows still returned fail. */
function recoveryReadDecision(read: Response, readBody: unknown): Decision {
  if (rows(object(readBody).data).length > 0) {
    return "fail";
  }
  const challenge = read.headers.get("WWW-Authenticate") ?? "";
  const refused =
    read.status === 401 &&
    BEARER_CHALLENGE.test(challenge) &&
    bearerInvalidToken(challenge) &&
    object(object(readBody).error).code === "authentication_error";
  return refused ? "pass" : "undecided";
}

/** Judges one decoded lifecycle answer for the requested grant; a refusal or a contrary answer fails. */
function answerDecision(
  observation: ReturnType<typeof lifecycleObservation>,
  holds: (answer: Readonly<Record<string, unknown>>) => boolean
): Decision {
  if (!observation.decoded) {
    return observation.decodedRefusal ? "fail" : "undecided";
  }
  if (!observation.bound) {
    return "fail";
  }
  return holds(observation.answer ?? {}) ? "pass" : "fail";
}

/** Shape-only outcome for one record's decision; a reply body never enters the outcome. */
function judgement(
  source: string,
  decision: Decision,
  success: string,
  failure: string,
  lacks: string
): AssertionOutcome {
  return decision === "undecided" ? unresolved(source, lacks) : observed(source, decision === "pass", success, failure);
}

const instructionIdOf = (observation: ReturnType<typeof lifecycleObservation>) =>
  text(object(observation.answer?.erasure).instruction_id);

const JSON_CONTENT = /^\s*application\/json\b/iu;

/**
 * RFC 6749 Section 5.2 error response (Core 1739): the expected status, a JSON body whose
 * `error` member is exactly the expected code, and `error_description` / `error_uri`, when
 * present, as non-empty strings. Optional members may be absent; a present non-string fails.
 */
export function rfc6749ErrorMatches(
  reply: {
    readonly status: number;
    readonly json: unknown;
    readonly headers: { get(name: string): string | null };
  },
  status: number,
  code: string
): boolean {
  const body = object(reply.json);
  const optionalText = (value: unknown) => value === undefined || text(value) !== undefined;
  return (
    reply.status === status &&
    JSON_CONTENT.test(reply.headers.get("Content-Type") ?? "") &&
    body.error === code &&
    optionalText(body.error_description) &&
    optionalText(body.error_uri)
  );
}
const DATA_ACCESS_DETAIL_TYPE = "https://pdpp.dev/data-access";

/** The first failing record, else a pass carrying both records' evidence, else the first record unchanged. */
function bothHold(first: AssertionOutcome, second: AssertionOutcome): AssertionOutcome {
  const failing = [first, second].find(({ outcome }) => outcome === "fail");
  if (failing) {
    return failing;
  }
  return first.outcome === "pass" && second.outcome === "pass"
    ? { outcome: "pass", evidence: [...first.evidence, ...second.evidence] }
    : first;
}

/**
 * A grant on the client the target registers with a short real grant lifetime, left to end on the product's own clock.
 * After the wait the public client queries with its expired token (Core 1713 accepts it) and the answer must read
 * expired. Nothing moves a clock. The result is absent when the target registers no such client or issues nothing.
 */
async function issueShortLived(family: CapturingTokenFamily) {
  const client = family.expiryClient;
  if (!client) {
    return undefined;
  }
  try {
    const as = await oauth(family, client);
    const granted = await issue(family, as);
    return { as, granted, endsAt: answeredGrantEnding(granted.grant.expires_at) };
  } catch (error) {
    if (!isStop(error)) {
      throw error;
    }
    return undefined;
  }
}

async function queryExpired(
  family: CapturingTokenFamily,
  short: NonNullable<Awaited<ReturnType<typeof issueShortLived>>> | undefined
): Promise<{ readonly acceptance?: AssertionOutcome; readonly state?: AssertionOutcome }> {
  if (!short) {
    return {};
  }
  await waitPastEnding(short.endsAt);
  const { as, granted } = short;
  const response = await as.lifecycle(granted.id, granted.token).catch(() => undefined);
  if (!response) {
    return {};
  }
  const query = lifecycleObservation(response, granted.id);
  const refused =
    query.decodedRefusal || (query.bound && query.answer?.error === "invalid_grant" && query.status === 200);
  const state = query.status === 200 ? lifecycleFieldOutcome(query, "read_state", "expired", "active") : "undecided";
  const acceptance: Decision = refused ? "fail" : state === "pass" || state === "fail" ? "pass" : "undecided";
  return {
    acceptance: capturedHistoricalDecision(
      family.capture,
      acceptance,
      "Expired-token own-grant query",
      "The public client's expired token was accepted for its own grant.",
      "The grant-bound query refused the public client's own expired token."
    ),
    state: capturedHistoricalDecision(
      family.capture,
      state,
      "Expired-token query state",
      "The grant whose lifetime had run out reported expired read state.",
      "The grant whose lifetime had run out did not report expired read state."
    ),
  };
}

/**
 * A write or report made with a token whose grant has ended. The erasure instruction comes from a disposition write made
 * while the token still authenticates, so no query in this case depends on the query-path faults of AS-39 and AS-40.
 */
const endedTokenCannotWrite = defineCase(
  "7-1714-3",
  "token-family-ended-token-cannot-write-or-report",
  async (family) => {
    // Core Section 7 (Authentication, Writes): a confidential client's write is authenticated by its client credentials,
    // so a server that accepts a write sent with an ended token has not let the token authenticate it. Only a public
    // client's write is authenticated by its token.
    established(
      family.client.authentication === "public",
      reason.fixture(
        "registered-public-client-whose-token",
        "Registered public client whose token authenticates a write"
      )
    );
    const as = await oauth(family);
    const granted = await issue(family, as);
    const { capture } = family;
    const written = lifecycleObservation(
      await as.lifecycle(granted.id, granted.token, { pdpp_disposition: "delete" }),
      granted.id
    );
    // The write's reply is the usual source; when it omits the erasure, the same token's query reads it.
    const current =
      instructionIdOf(written) === undefined
        ? lifecycleObservation(await as.lifecycle(granted.id, granted.token), granted.id)
        : written;
    const instructionId = needed(
      instructionIdOf(current),
      reason.fixture(
        "erasure-instruction-disposition-write-current",
        "Erasure instruction from a disposition write with a current token"
      )
    );
    const acceptedAt = needed(
      text(object(current.answer?.erasure).accepted_at),
      reason.fixture("erasure-acceptance-time", "Erasure acceptance time")
    );
    const write = lifecycleObservation(
      await as.lifecycle(granted.id, granted.token, { pdpp_disposition: "delete" }),
      granted.id
    );
    const reportWith = async (kind: "received" | "completed") =>
      lifecycleObservation(
        await as.lifecycle(granted.id, granted.token, {
          report: kind,
          instruction_id: instructionId,
          reported_at: acceptedAt,
        }),
        granted.id
      );
    const received = await reportWith("received");
    const completed = await reportWith("completed");
    const reportDecision = decide(lifecycleWriteOutcome(received), lifecycleWriteOutcome(completed));
    return {
      byRecord: {
        "7-1714-3": capture.attach(
          judgement(
            "Disposition write with the ended access token",
            lifecycleWriteOutcome(write),
            "The ended access token was refused for a disposition write.",
            "The ended access token authenticated a disposition write.",
            "A decoded refusal of the disposition write"
          ),
          "lifecycle"
        ),
        "D5-2": capture.attach(
          judgement(
            "Received and completed reports with the ended access token",
            reportDecision,
            "Both reports with the ended access token were refused.",
            "A report with the ended access token was accepted.",
            "Decoded refusals of the received and completed reports"
          ),
          "lifecycle"
        ),
        "7-1808-11": capture.attach(
          judgement(
            "Data-access reports with the ended access token",
            reportDecision,
            "The ended data-access token did not authenticate a report.",
            "The ended data-access token authenticated a report.",
            "Decoded refusals of the reports"
          ),
          "lifecycle"
        ),
      },
    };
  },
  ["D5-2", "7-1808-11"],
  "per-record"
);

const currentWriteAuthentication = defineCase(
  "7-1714-0",
  "lifecycle-write-needs-current-authentication",
  async (family) => {
    const as = await oauth(family);
    const target = await issue(family, as);
    const control = await issue(family, as);
    const source = "Lifecycle disposition write with and without current client authentication";
    const isPublic = family.client.authentication === "public";
    if (isPublic) {
      const end = needed(
        family.controls?.endGrant,
        reason.control("tokens.controls.endGrant", "Owner ending control for the public client token")
      );
      await end(target.id, "keep");
    }
    const queryCredential = isPublic
      ? needed(
          target.refresh,
          reason.fixture("query-authority-token", "Token with query authority for the ended grant")
        )
      : undefined;
    const before = lifecycleObservation(await as.lifecycle(target.id, queryCredential), target.id);
    if (
      !(
        before.decoded &&
        before.bound &&
        before.answer &&
        before.answer.held_data === "permitted" &&
        before.answer.erasure === undefined
      )
    ) {
      return unresolved(source, "A bound before-write query showing the target's data was permitted with no erasure");
    }
    if (isPublic && before.answer.read_state !== "revoked") {
      return unresolved(source, "A captured revoked grant before the public client's write");
    }
    const write = isPublic
      ? await as.lifecycle(target.id, target.token, { pdpp_disposition: "delete" })
      : await as.lifecycleForm(
          [
            ["grant_id", target.id],
            ["pdpp_disposition", "delete"],
          ],
          wrongProof(family.client)
        );
    const refusal = isPublic
      ? lifecycleWriteOutcome(lifecycleObservation(write, target.id))
      : replyDecision(write, write.status === 401 && object(write.json).error === "invalid_client");
    if (refusal === "fail") {
      return observed(
        source,
        false,
        "",
        "The disposition write was accepted or not refused for lack of current authentication."
      );
    }
    const after = lifecycleObservation(await as.lifecycle(target.id, queryCredential), target.id);
    if (
      after.decoded &&
      after.bound &&
      (after.answer?.held_data !== before.answer.held_data || after.answer?.erasure !== undefined)
    ) {
      return observed(source, false, "", "The unauthenticated write changed held data despite its reply.");
    }
    const accepted = lifecycleObservation(
      await as.lifecycle(control.id, isPublic ? control.token : undefined, { pdpp_disposition: "delete" }),
      control.id
    );
    if (
      refusal !== "pass" ||
      !(after.decoded && after.bound && after.answer?.held_data === "permitted") ||
      !(accepted.decoded && accepted.bound && instructionIdOf(accepted))
    ) {
      return unresolved(source, "Decoded refusal, unchanged target and a positive authenticated disposition control");
    }
    return observed(
      source,
      true,
      isPublic
        ? "A revoked public access token could not write; a current token wrote on its own grant."
        : "A confidential request with wrong client authentication could not write; registered client authentication could.",
      ""
    );
  }
);

/** Request-level failures use the RFC 6749 Section 5.2 error response; a disabled token is refused as invalid_token. */
const requestErrors = defineCase(
  "7-1739-0",
  "token-family-request-level-error-responses",
  async (family) => {
    const disable = needed(
      family.controls?.disableLifecycleToken,
      reason.control("tokens.controls.disableLifecycleToken", "Synthetic disable control for a lifecycle token")
    );
    const as = await oauth(family);
    const { capture } = family;
    const granted = await issue(family, as);
    const malformed = await as.lifecycleForm([]);
    // A public client has no secret to get wrong. The failed-authentication leg then asks with a client id the AS does not
    // know; it is judged only when the AS answers that as failed client authentication (401 invalid_client).
    const confidential = family.client.authentication === "confidential";
    const probeClientId = confidential ? family.client.id : "conformance-unknown-client";
    const asked = await as.lifecycleForm([["grant_id", granted.id]], wrongProof({ ...family.client, id: probeClientId }));
    const failedAuthentication = confidential || (asked.status === 401 && object(asked.json).error === "invalid_client");
    // An AS that takes no client secret does not read that as a failed authentication. The target's confidential client then
    // presents a wrong proof of its own kind.
    const confidentialClient = failedAuthentication ? undefined : await family.confidentialClient?.();
    const wrongSecret = confidentialClient ? await as.lifecycleForm([["grant_id", granted.id]], wrongProof(confidentialClient)) : asked;
    const authLegApplies = failedAuthentication || confidentialClient !== undefined;
    await disable(granted.token);
    const disabled = await as.lifecycleForm([
      ["grant_id", granted.id],
      ["token", granted.token],
    ]);
    const errorCode = (reply: { readonly status: number; readonly json: unknown }, status: number, code: string) =>
      replyDecision(reply, reply.status === status && object(reply.json).error === code);
    // Without a failed client authentication to observe, an offence on the malformed half still decides 7-1739-1.
    const withoutAuthenticationLeg = (): AssertionOutcome =>
      errorCode(malformed, 400, "invalid_request") === "fail"
        ? judgement(
            "Malformed request",
            "fail",
            "",
            "A malformed request did not get 400 invalid_request.",
            "A decoded error response to a malformed request"
          )
        : {
            outcome: "not-run",
            reason: reason.fixture(
              "client-authentication-failure",
              `A failed client authentication answered as invalid_client; this public-client fixture has no secret to get wrong, and the AS answered HTTP ${wrongSecret.status} to an unknown client id`
            ),
          };
    // 7-1739-0 judges every request-level failure this case already provokes, not only the
    // malformed leg: malformed (400 invalid_request), disabled token (401 invalid_token) and,
    // when it applies, failed client authentication (401 invalid_client), each in full
    // RFC 6749 Section 5.2 shape. The auth leg is omitted, not failed, when it does not apply.
    const errorShape = decide(
      replyDecision(malformed, rfc6749ErrorMatches(malformed, 400, "invalid_request")),
      replyDecision(disabled, rfc6749ErrorMatches(disabled, 401, "invalid_token")),
      ...(authLegApplies
        ? [replyDecision(wrongSecret, rfc6749ErrorMatches(wrongSecret, 401, "invalid_client"))]
        : [])
    );
    return {
      byRecord: {
        "7-1739-0": capture.attach(
          judgement(
            "Request-level lifecycle error responses",
            errorShape,
            "Each request-level failure got its RFC 6749 Section 5.2 JSON error response with the expected status and error code.",
            "A request-level failure did not get its RFC 6749 Section 5.2 JSON error response with the expected status and error code.",
            "Decoded error responses to the request-level failures"
          ),
          "lifecycle"
        ),
        "7-1739-1": capture.attach(
          authLegApplies
            ? judgement(
                "Malformed request and failed client authentication",
                decide(errorCode(malformed, 400, "invalid_request"), errorCode(wrongSecret, 401, "invalid_client")),
                "A malformed request got 400 invalid_request, and failed client authentication got 401 invalid_client.",
                "A malformed request or failed client authentication got a different status or error code.",
                "Decoded error responses to a malformed request and a wrong client secret"
              )
            : withoutAuthenticationLeg(),
          "lifecycle"
        ),
        "D3-1": capture.attach(
          judgement(
            "Lifecycle query with a token disabled for lifecycle use",
            errorCode(disabled, 401, "invalid_token"),
            "The disabled token got 401 invalid_token.",
            "The disabled token did not get 401 invalid_token.",
            "A decoded error response to the disabled token"
          ),
          "lifecycle"
        ),
      },
    };
  },
  ["7-1739-1", "D3-1"],
  "per-record"
);

/** Core 1709: the lifecycle endpoint answers each malformed shape with HTTP 400 invalid_request. */
const malformedLifecycleRequests = defineCase("7.21-5", "lifecycle-malformed-requests-get-invalid-request", async (family) => {
  const as = await oauth(family);
  const { capture } = family;
  const granted = await issue(family, as);
  const missingGrant = await as.lifecycleForm([]);
  const unknownValue = await as.lifecycle(granted.id, granted.token, { report: "not-a-report-kind" });
  const bothWrites = await as.lifecycle(granted.id, granted.token, {
    report: "received",
    instruction_id: "conformance-no-such-instruction",
    reported_at: "2000-01-01T00:00:00Z",
    pdpp_disposition: "delete",
  });
  const refused = (reply: { readonly status: number; readonly json: unknown }) =>
    replyDecision(reply, reply.status === 400 && object(reply.json).error === "invalid_request");
  return {
    byRecord: {
      "7.21-5": capture.attach(
        judgement(
          "Malformed lifecycle requests",
          decide(refused(missingGrant), refused(unknownValue), refused(bothWrites)),
          "A request without grant_id, one with an unknown report value, and one carrying both report and pdpp_disposition each got 400 invalid_request.",
          "A malformed lifecycle request did not get HTTP 400 invalid_request.",
          "Decoded answers to the malformed lifecycle requests"
        ),
        "lifecycle"
      ),
    },
  };
});

/**
 * Core 1716 (7.21-15, 7.21-16): a token disabled before it was ever presented to the lifecycle operation is refused
 * there as invalid_token (Core 1739), while a token of another grant that was not disabled is still accepted.
 */
const disabledNeverPresented = defineCase(
  "7.21-15",
  "token-family-disabled-never-presented-token-is-refused",
  async (family) => {
    const disable = needed(
      family.controls?.disableLifecycleToken,
      reason.control("tokens.controls.disableLifecycleToken", "Synthetic disable control for a lifecycle token")
    );
    const as = await oauth(family);
    const { capture } = family;
    const disabledGrant = await issue(family, as);
    const control = await issue(family, as);
    await disable(disabledGrant.token);
    const refused = await as.lifecycle(disabledGrant.id, disabledGrant.token);
    const accepted = lifecycleObservation(await as.lifecycle(control.id, control.token), control.id);
    if (!(accepted.decoded && accepted.bound && accepted.answer?.error === undefined && accepted.answer?.read_state === "active")) {
      const record = unresolved(
        "Lifecycle query with a token disabled before first use",
        "A decoded lifecycle answer for a second, undisabled token of another grant"
      );
      return { byRecord: { "7.21-15": capture.attach(record, "lifecycle"), "7.21-16": capture.attach(record, "lifecycle") } };
    }
    const decision = replyDecision(refused, refused.status === 401 && object(refused.json).error === "invalid_token");
    const outcome = () =>
      capture.attach(
        judgement(
          "Lifecycle query with a token disabled before its first use",
          decision,
          "The token disabled before its first presentation got 401 invalid_token, and an undisabled token of another grant was accepted.",
          "The token disabled before its first presentation did not get 401 invalid_token.",
          "A decoded answer to the disabled token"
        ),
        "lifecycle"
      );
    return { byRecord: { "7.21-15": outcome(), "7.21-16": outcome() } };
  },
  ["7.21-16"],
  "per-record"
);

/** Recovery stays open to a client whose lifecycle token was disabled: the exchange succeeds and the recovery token reads nothing. */
const recoveryOpenAfterDisable = defineCase(
  "7-1717-0",
  "token-family-recovery-open-after-token-disable",
  async (family) => {
    const end = needed(
      family.controls?.endGrant,
      reason.control("tokens.controls.endGrant", "Synthetic owner revocation control")
    );
    const disable = needed(
      family.controls?.disableLifecycleToken,
      reason.control("tokens.controls.disableLifecycleToken", "Synthetic disable control for a lifecycle token")
    );
    const as = await oauth(family);
    const granted = await issue(family, as);
    // Disable while the grant is live: a target resolves the token's grant and client by introspecting it, and an ended
    // grant introspects as inactive.
    await disable(granted.token);
    // Confirm the arrangement from the product: the disabled token is refused on a lifecycle query. Otherwise this is not
    // a recovery for a client whose token was disabled.
    const refused = await as.lifecycleForm([
      ["grant_id", granted.id],
      ["token", granted.token],
    ]);
    if (refused.status >= 500 || refused.status === 429) {
      return unresolved(
        "Lifecycle query with the disabled token",
        `A decoded lifecycle answer; observed HTTP ${refused.status}.`
      );
    }
    if (!(refused.status === 401 && object(refused.json).error === "invalid_token")) {
      return {
        outcome: "not-run",
        reason: reason.control(
          "tokens.controls.disableLifecycleToken",
          `A disable that makes the old token refuse a lifecycle query with 401 invalid_token; the product answered HTTP ${refused.status}`
        ),
      };
    }
    await end(granted.id, "keep");
    const recoveryReply = await as.exchange([{ type: RECOVERY, grant_ids: [granted.id] }]);
    const recovered = text(object(recoveryReply.json).access_token);
    if (recoveryReply.status >= 500 || recoveryReply.status === 429) {
      return unresolved(
        "Recovery token exchange after the client's token was disabled",
        `A decoded recovery token response; observed HTTP ${recoveryReply.status}.`
      );
    }
    if (recoveryReply.status !== 200 || recovered === undefined) {
      return observed(
        "Recovery token exchange after the client's token was disabled",
        false,
        "",
        "The AS refused lifecycle recovery for a client whose lifecycle token was disabled."
      );
    }
    // Core 1717: the recovery token must give lifecycle access, so it has to authenticate a query that is bound to the grant.
    const recoveredQuery = lifecycleObservation(await as.lifecycle(granted.id, recovered), granted.id);
    if (recoveredQuery.status >= 500 || recoveredQuery.status === 429) {
      return unresolved(
        "Lifecycle query with the recovery token",
        `A decoded lifecycle answer; observed HTTP ${recoveredQuery.status}.`
      );
    }
    if (!(recoveredQuery.decoded && recoveredQuery.bound && recoveredQuery.answer?.error === undefined)) {
      return observed(
        "Lifecycle query with the recovery token after the client's token was disabled",
        false,
        "",
        "The recovery token did not authenticate a lifecycle query that answered for the client's grant."
      );
    }
    const read = await family.read(recovered);
    const body = await family.capture.readBody(read);
    const challenge = read.headers.get("WWW-Authenticate") ?? "";
    if (rows(object(body).data).length > 0) {
      return observed(
        "Recovery token exchange and ordinary read after the client's token was disabled",
        false,
        "",
        "The recovery token read records."
      );
    }
    return observed(
      "Recovery token exchange and ordinary read after the client's token was disabled",
      read.status === 401 &&
        BEARER_CHALLENGE.test(challenge) &&
        bearerInvalidToken(challenge) &&
        object(object(body).error).code === "authentication_error",
      "The recovery exchange succeeded for the disabled client, and the recovery token got no read access.",
      "The recovery token was not refused by the resource server for an ordinary read."
    );
  }
);

/** A recovery token answers for approved grants only, is refused for other grants, and its response is not a positive assessment. */
const recoveryTokenScope = defineCase(
  "D3-2",
  "token-family-recovery-token-approved-grants-only",
  async (family) => {
    const end = needed(
      family.controls?.endGrant,
      reason.control("tokens.controls.endGrant", "Synthetic owner revocation control")
    );
    const as = await oauth(family);
    const approved = await issue(family, as);
    const foreign = await issue(family, as);
    await end(approved.id, "keep");
    const { capture } = family;
    const recoveryReply = await as.exchange([{ type: RECOVERY, grant_ids: [approved.id] }]);
    const recovered = text(object(recoveryReply.json).access_token);
    if (
      recoveryReply.status >= 500 ||
      recoveryReply.status === 429 ||
      recoveryReply.status !== 200 ||
      recovered === undefined
    ) {
      const missing = `A decoded recovery token response; observed HTTP ${recoveryReply.status}.`;
      const open = (source: string) => unresolved(source, missing);
      return {
        byRecord: {
          "D3-2": open("Recovery token queries, write, introspection and read"),
          "D3-3": open("Recovery token response's authorization details"),
        },
      };
    }
    // Core 1698: a public client MUST send grant_id once, and Core 1709 has the AS refuse anything else with 400
    // invalid_request. A public client therefore asks about each grant in its own query; only a confidential client
    // may repeat the parameter to ask about both at once.
    const asked =
      family.client.authentication === "public"
        ? [await as.lifecycle(approved.id, recovered), await as.lifecycle(foreign.id, recovered)]
        : [
            await as.lifecycleForm([
              ["grant_id", approved.id],
              ["grant_id", foreign.id],
              ["token", recovered],
            ]),
          ];
    // Entries are matched by grant id: the response order is a separate record (7-1720-1).
    const entries = asked.flatMap((reply) => rows(object(reply.json).grants).map(object));
    const ownEntry = entries.find((entry) => entry.grant_id === approved.id);
    const otherEntry = entries.find((entry) => entry.grant_id === foreign.id);
    const replied = decide(...asked.map((reply) => replyDecision(reply, reply.status === 200)));
    const bound =
      ownEntry?.grant_id === approved.id &&
      text(ownEntry.read_state) !== undefined &&
      otherEntry?.grant_id === foreign.id &&
      otherEntry?.error === "invalid_grant";
    const queryDecision = replied === "pass" ? replyDecision({ status: 200 }, bound) : replied;
    // A refused query names its HTTP status and error value in the verdict text.
    const refusedQueries = asked
      .filter((reply) => reply.status >= 400 && reply.status < 500)
      .map((reply) => `HTTP ${reply.status} error=${text(object(reply.json).error) ?? "absent"}`);
    // The foreign grant is written first: a product that accepted this write would be changing a grant outside the approval.
    const foreignWrite = lifecycleObservation(
      await as.lifecycle(foreign.id, recovered, { pdpp_disposition: "delete" }),
      foreign.id
    );
    const foreignWriteDecision = isNonDecision(foreignWrite.status)
      ? "undecided"
      : replyDecision(
          foreignWrite,
          foreignWrite.decodedRefusal ||
            (foreignWrite.decoded && foreignWrite.bound && foreignWrite.answer?.error === "invalid_grant")
        );
    const write = lifecycleObservation(
      await as.lifecycle(approved.id, recovered, { pdpp_disposition: "delete" }),
      approved.id
    );
    const writeDecision = replyDecision(write, write.decoded && write.bound && write.answer?.error === undefined);
    const status = tokenObservation(await family.introspect(recovered));
    const introspectionDecision = activeDecision(status.active);
    const read = await family.read(recovered);
    const readBody = await capture.readBody(read);
    const readDecision = recoveryReadDecision(read, readBody);
    const positive = recoveryResponseIsPositive(object(recoveryReply.json));
    const scopeDecision = decide(
      queryDecision,
      foreignWriteDecision,
      writeDecision,
      introspectionDecision,
      readDecision
    );
    return {
      byRecord: {
        "D3-2": capture.attach(
          judgement(
            "Recovery token queries, write, introspection and ordinary read",
            scopeDecision,
            "The recovery token answered for the approved grant, was refused for the other grant in a query and a write, was inactive for introspection, and was refused by the RS.",
            `The recovery token answered or wrote for a grant outside the approval, refused the approved grant's write, or was not refused by the RS${
              refusedQueries.length > 0 ? ` (refused queries: ${refusedQueries.join("; ")})` : ""
            }.`,
            "Decoded lifecycle answers, a write reply, an introspection result and an RS refusal"
          ),
          "case",
          ["POST lifecycle endpoint", "Token introspection", "RS ordinary read"]
        ),
        "D3-3": capture.attach(
          judgement(
            "Recovery token response's authorization details",
            positive ? "fail" : "pass",
            "The recovery token response returned no grant in its authorization details and no permitted held_data, so it is not a positive assessment.",
            "The recovery token response returned a grant in its authorization details or a permitted held_data, which is a positive assessment.",
            "The recovery token response's authorization details"
          ),
          "case",
          ["POST token endpoint (authorization code)"]
        ),
      },
    };
  },
  ["D3-3"],
  "per-record"
);

/**
 * Core 1586-1589 name exactly two positive assessments: a token response that returns a grant in its authorization
 * result, and a lifecycle answer whose held_data is permitted. A recovery token response (Core 1808) may carry neither:
 * no data-access element, no element that returns a grant, whether the details are an array or a single object, and no
 * permitted held_data in any lifecycle-shaped part of the body.
 */
export function recoveryResponseIsPositive(body: Readonly<Record<string, unknown>>): boolean {
  const raw = body.authorization_details;
  const details = Array.isArray(raw) ? raw.map(object) : raw === undefined ? [] : [object(raw)];
  const returnsGrant = details.some(
    (detail) => detail.type === DATA_ACCESS_DETAIL_TYPE || (detail.grant !== undefined && detail.grant !== null)
  );
  const permitted = (entry: Readonly<Record<string, unknown>>) => entry.held_data === "permitted";
  return returnsGrant || permitted(body) || rows(body.grants).map(object).some(permitted);
}

/** Core 1720's `Content-Type: application/json`: the media type itself, whatever parameters follow it. */
function mediaTypeIs(header: string | null, type: string): boolean {
  return (header ?? "").split(";")[0]?.trim().toLowerCase() === type;
}

/** Core 1720's `Cache-Control: no-store`: a directive of that name in the comma-separated list, not a substring. */
function hasCacheDirective(header: string | null, name: string): boolean {
  return (header ?? "").split(",").some((directive) => directive.split("=")[0]?.trim().toLowerCase() === name);
}

/**
 * The later attempts need the owner's revocation and a real pause after it, so that "later" is a later instant on the
 * product's own clock; the case never moves a clock. Answer shape and order need neither.
 */
async function observeLaterEnding(
  family: CapturingTokenFamily,
  as: OAuth,
  first: Awaited<ReturnType<typeof issue>>,
  second: Awaited<ReturnType<typeof issue>>
) {
  const { capture } = family;
  const end = family.controls?.endGrant;
  // A public client's lifecycle query names its own token (Core 1712), which stays acceptable after the grant ended
  // (Core 1713); a confidential client authenticates itself instead.
  const isPublic = family.client.authentication === "public";
  const missing = (absent: string) => ({
    "7-1731-0": unresolved("First ending time", absent),
    "7-1731-3": unresolved("Later revocation and disposition", absent),
  });
  let endedAndRead = false;
  const ending = async () => {
    if (!end) {
      return missing("Owner revocation for the later ending attempts");
    }
    await arrange("Owner revocation control", () => end(first.id, "keep"));
    const credential = isPublic ? first.token : undefined;
    const before = lifecycleObservation(await as.lifecycle(first.id, credential), first.id);
    const endedAt = epoch(before.answer?.ended_at);
    if (!(before.decoded && before.bound && before.answer?.read_state === "revoked" && Number.isFinite(endedAt))) {
      return missing("A grant-matched first revoked answer with a decoded ending time");
    }
    endedAndRead = true;
    await new Promise<void>((resolve) => setTimeout(resolve, repeatPause.ms));
    await as.revoke(first.token, { token_type_hint: "access_token" });
    const write = lifecycleObservation(
      await as.lifecycle(first.id, credential, { pdpp_disposition: "delete" }),
      first.id
    );
    const after = lifecycleObservation(await as.lifecycle(first.id, credential), first.id);
    const laterAttempts = (observation: ReturnType<typeof lifecycleObservation>) =>
      answerDecision(
        observation,
        (answer) => answer.read_state === before.answer?.read_state && epoch(answer.ended_at) === endedAt
      );
    // A write the AS refuses for lack of current authentication (Core 1714) changed nothing; the query after it decides.
    const writeRefused =
      write.decodedRefusal || (write.bound && write.answer?.error === "current_authentication_required");
    return {
      "7-1731-0": capture.attach(
        judgement(
          "Ended grant's first ending after later attempts",
          answerDecision(after, (answer) => epoch(answer.ended_at) === endedAt),
          "The grant kept the ending time recorded first.",
          "A later attempt changed the grant's first ending time.",
          "A decoded lifecycle answer after the later attempts"
        ),
        "lifecycle"
      ),
      "7-1731-3": capture.attach(
        judgement(
          "Later revocation, disposition and lifecycle attempts",
          writeRefused ? laterAttempts(after) : decide(laterAttempts(write), laterAttempts(after)),
          "The later revocation, disposition write and query left read_state and ended_at unchanged.",
          "A later revocation or disposition write changed read_state or ended_at.",
          "Decoded lifecycle answers after the later attempts"
        ),
        "lifecycle"
      ),
    };
  };
  // The write's own entry is compared with the answer after it. A confidential client writes on the ended grant; a
  // public client's token no longer authenticates a write there (Core 1714), so it writes on a second grant while its
  // token is still current.
  const writeEntry = async () => {
    if (!isPublic && !endedAndRead) {
      return {
        "7-1748-6": unresolved(
          "Disposition write's returned answer",
          end ? "A grant-matched first revoked answer with a decoded ending time" : "Owner revocation for the write"
        ),
      };
    }
    const holder = isPublic ? second : first;
    const credential = isPublic ? second.token : undefined;
    const write = lifecycleObservation(
      await as.lifecycle(holder.id, credential, { pdpp_disposition: "delete" }),
      holder.id
    );
    const after = lifecycleObservation(await as.lifecycle(holder.id, credential), holder.id);
    const instructionAfter = instructionIdOf(after);
    return {
      "7-1748-6": capture.attach(
        judgement(
          "Entry returned for the disposition write",
          answerDecision(
            write,
            (answer) =>
              answer.held_data === "erase" &&
              instructionAfter !== undefined &&
              instructionIdOf(write) === instructionAfter
          ),
          "The write's entry was the lifecycle answer after the write: it held the erasure instruction.",
          "The write's entry did not reflect the erasure the write recorded.",
          "A decoded entry for the disposition write"
        ),
        "lifecycle"
      ),
    };
  };
  try {
    return { ...(await ending()), ...(await writeEntry()) };
  } catch (error) {
    if (!isStop(error)) {
      throw error;
    }
    return {
      ...missing("Completed, independently decoded responses to the first and later ending attempts"),
      "7-1748-6": unresolved(
        "Disposition write's returned answer",
        "Completed, independently decoded responses to the first and later ending attempts"
      ),
    };
  }
}

/** An ordinary query decides the successful answer's JSON/cache shape and requested ordering. */
const lifecycleAnswerAndFirstEnding = defineCase(
  "7-1720-0",
  "token-family-lifecycle-answer-shape-and-first-ending",
  async (offered) => {
    // Several grants in one query are asked only by a confidential client (Core 1698): run as the kit's when it offers one and holds it.
    const family = await asConfidentialClient(offered).catch((error: unknown) => {
      if (isStop(error)) return offered;
      throw error;
    });
    const { capture } = family;
    const as = await oauth(family);
    const first = await issue(family, as);
    const second = await issue(family, as);
    established(
      first.id !== second.id,
      reason.fixture("two-independently-issued-grant-identifiers", "Two independently issued grant identifiers")
    );
    // A public client authenticates a query with `token` (Core 1712) and MUST send grant_id once (Core 1698): only a
    // confidential client may ask about several grants in one query. A public client is therefore asked about the first
    // grant alone; the multi-grant order duty is then left to a confidential client.
    const isPublic = family.client.authentication === "public";
    const ordered = await as.lifecycleForm(
      isPublic
        ? [
            ["grant_id", first.id],
            ["token", first.token],
          ]
        : [
            ["grant_id", second.id],
            ["grant_id", first.id],
          ]
    );
    const body = object(ordered.json);
    const entries = rows(body.grants).map(object);
    const onSuccess = (holds: boolean): Decision => {
      if (ordered.status !== 200) {
        return "undecided";
      }
      return holds ? "pass" : "fail";
    };
    const shape = capture.attach(
      judgement(
        "Lifecycle answer response headers and JSON",
        onSuccess(
          ordered.json !== undefined &&
            mediaTypeIs(ordered.headers.get("Content-Type"), "application/json") &&
            hasCacheDirective(ordered.headers.get("Cache-Control"), "no-store") &&
            ordered.headers.get("Pragma")?.trim().toLowerCase() === "no-cache"
        ),
        "The answer was JSON and carried application/json, Cache-Control no-store and Pragma no-cache.",
        "The successful answer was not JSON or omitted its required no-cache headers.",
        "A successful lifecycle answer and its headers"
      ),
      "lifecycle"
    );
    const order = isPublic
      ? unresolved(
          "Lifecycle answer body for two requested grants",
          "A confidential client, the only kind Core 1698 lets ask about several grants in one query"
        )
      : capture.attach(
          judgement(
            "Lifecycle answer body for two requested grants",
            onSuccess(
              Object.keys(body).join(",") === "grants" &&
                entries.length === 2 &&
                entries[0]?.grant_id === second.id &&
                entries[1]?.grant_id === first.id
            ),
            "The body had one grants member with one entry per requested grant, in request order.",
            "The successful body's grants entries did not follow the request order or its member set.",
            "A successful lifecycle answer for two grants"
          ),
          "lifecycle"
        );
    return { byRecord: { "7-1720-0": shape, "7-1720-1": order, ...(await observeLaterEnding(family, as, first, second)) } };
  },
  ["7-1720-1", "7-1731-0", "7-1731-3", "7-1748-6"],
  "per-record"
);

// AS-47 already observes the complete recovery exchange; keep its original oracle.
const exactRecoveryResponse: FamilyCase<"tokens"> = {
  caseId: "7-1808-0/token-family-exact-recovery-response",
  family: "tokens",
  requirements: requirementRecords(["7-1808-0"]),
  run: recovery.run,
};

/** Real pause between the first delete and its repeat. Unit tests that already run on a frozen stand-in clock set 0. */
export const repeatPause = { ms: 1100 };

const existingErasureClocks = defineCase(
  "7-1746-3",
  "token-family-repeated-delete-keeps-erasure-clocks",
  async (family) => {
    const confidential = family.client.authentication === "confidential";
    const end = confidential
      ? needed(
          family.controls?.endGrant,
          reason.control("tokens.controls.endGrant", "Owner control to issue an effective erasure instruction")
        )
      : undefined;
    const as = await oauth(family);
    const granted = await issue(family, as);
    // A public client's write is authenticated by its token, which must still be current (Core Section 7, Writes). The
    // public client therefore issues the first delete itself, so it still holds a current credential for the repeat.
    const credential = confidential ? undefined : granted.token;
    if (end) {
      await end(granted.id, "delete");
    }
    const written = end
      ? undefined
      : lifecycleObservation(await as.lifecycle(granted.id, credential, { pdpp_disposition: "delete" }), granted.id);
    const first =
      written && instructionIdOf(written) !== undefined
        ? written
        : lifecycleObservation(await as.lifecycle(granted.id, credential), granted.id);
    const before = object(first.answer?.erasure);
    const id = text(before.instruction_id);
    const accepted = epoch(before.accepted_at);
    const effective = epoch(before.effective_at);
    const stopUseBy = epoch(before.stop_use_by);
    if (!(first.decoded && first.bound && id && [accepted, effective, stopUseBy].every(Number.isFinite))) {
      return {
        byRecord: {
          "7-1746-3": unresolved("Prior erasure instruction", "A bound effective instruction with all three clocks"),
        },
      };
    }
    // A short real pause, so an instruction recorded again by the repeat would carry a later time than the first.
    await new Promise<void>((resolve) => setTimeout(resolve, repeatPause.ms));
    // The client's first delete ended the grant, and Core 1714 never lets a revoked token authenticate a write, so a
    // public client repeats the delete with a lifecycle recovery token (Core lifecycle recovery, AS item 47) that the
    // owner approves and that covers the ended grant.
    let repeatCredential = credential;
    if (!confidential) {
      const recoveryReply = await as.exchange([{ type: RECOVERY, grant_ids: [granted.id] }]);
      const recovered = text(object(recoveryReply.json).access_token);
      if (recoveryReply.status !== 200 || recovered === undefined) {
        return {
          byRecord: {
            "7-1746-3": family.capture.attach(
              {
                outcome: "not-run",
                reason: reason.control(
                  "recovery-not-drivable",
                  `Lifecycle recovery for the ended grant, to carry the repeated delete; the token endpoint answered HTTP ${recoveryReply.status}`
                ),
              },
              "lifecycle"
            ),
          },
        };
      }
      repeatCredential = recovered;
    }
    const second = lifecycleObservation(
      await as.lifecycle(granted.id, repeatCredential, { pdpp_disposition: "delete" }),
      granted.id
    );
    const decision = answerDecision(second, (answer) => {
      const next = object(answer.erasure);
      return (
        text(next.instruction_id) === id &&
        epoch(next.accepted_at) === accepted &&
        epoch(next.effective_at) === effective &&
        epoch(next.stop_use_by) === stopUseBy
      );
    });
    return {
      byRecord: {
        "7-1746-3": family.capture.attach(
          judgement(
            "Repeated delete after an effective instruction",
            decision,
            "The repeated request returned the same instruction and all original clocks.",
            "The repeated request lost or changed the instruction or one of its original clocks.",
            "A decoded response to the repeated delete"
          ),
          "lifecycle"
        ),
      },
    };
  }
);

const SELF_CONTAINED_SHAPE = /^[\w-]+\.[\w-]+\.[\w-]+$/u;
const SELF_CONTAINED_CONDITION = {
  coreLine: 2730,
  condition: "Self-contained JWTs are allowed as an optimization",
} as const;

/**
 * S10-token-security-3: an opaque token is not a self-contained JWT, so the clause does not apply. A self-contained
 * token must stop reading active when its grant is revoked, because introspection cannot be the sole mechanism.
 */
async function selfContainedRevocation(
  family: CapturingTokenFamily,
  granted: { readonly token: string; readonly id: string }
): Promise<AssertionOutcome> {
  if (!SELF_CONTAINED_SHAPE.test(granted.token)) {
    return {
      outcome: "not-applicable",
      condition: SELF_CONTAINED_CONDITION,
      evidence: [
        {
          source: "Issued access token",
          observation: "The access token is opaque: it is not in the three-part shape of a self-contained token.",
        },
      ],
    };
  }
  const end = family.controls?.endGrant;
  if (!end) {
    return unresolved("Revocation of the self-contained access token", "Synthetic owner revocation control");
  }
  await end(granted.id, "keep");
  const after = tokenObservation(await family.introspect(granted.token).catch(() => undefined));
  const source = "Introspection after owner revocation of the self-contained token";
  if (after.active === true) {
    return observed(
      source,
      false,
      "",
      "The self-contained access token stayed active after its grant was revoked, so introspection is not the revocation mechanism."
    );
  }
  if (after.active !== false) {
    return unresolved(source, "A decoded post-revocation active decision");
  }
  return observed(
    source,
    true,
    "The self-contained access token was inactive after its grant was revoked.",
    "Introspection did not report the revoked self-contained token inactive."
  );
}

/** Search actual JSON member names, not prose, partial names or their string values. */
export function containsProtocolMember(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((item) => containsProtocolMember(item, key));
  if (value === null || typeof value !== "object") return false;
  return Object.entries(value).some(([name, item]) => name === key || containsProtocolMember(item, key));
}

const BINDINGS_MEMBER = "pdpp_instance_bindings";

/** A protocol member name in an expose-header list is not the member's data. */
export function clientBindingHeaderEvidence(headers: Headers): "present" | "unresolved" | "absent" {
  let unresolved = false;
  for (const [name, value] of headers) {
    if (name === BINDINGS_MEMBER) return "present";
    if (!name.includes(BINDINGS_MEMBER) && !value.includes(BINDINGS_MEMBER)) continue;
    if (name === "access-control-expose-headers" && value.split(",").every((field) =>
      /^[A-Za-z0-9_-]+$/u.test(field.trim()) &&
      (!field.trim().includes(BINDINGS_MEMBER) || field.trim() === BINDINGS_MEMBER)
    )) continue;
    const structured: unknown = (() => {
      try { return JSON.parse(value); } catch { return undefined; }
    })();
    if (containsProtocolMember(structured, BINDINGS_MEMBER)) return "present";
    unresolved = true;
  }
  return unresolved ? "unresolved" : "absent";
}

function clientRecordsBinding(source: string, body: unknown, headers: Headers, success: string, failure: string) {
  const header = clientBindingHeaderEvidence(headers);
  if (containsProtocolMember(body, BINDINGS_MEMBER) || header === "present") {
    return observed(source, false, "", failure);
  }
  if (header === "unresolved") {
    return unresolved(source, "A structured observation of whether the record response header carries binding data, rather than a mention of the member name.");
  }
  return observed(source, true, success, "");
}

/**
 * AS-18b: what the AS returns to the client itself. The client-facing answers are the token response, the
 * introspection answer to the client's own credential (a refusal is an answer) and the client's records response.
 * `family.introspect` is the resource server's channel, where Core 2002 puts the bindings, so it never decides this
 * record by what it returns; it only shows, when the client's own call is refused, that the member exists for the
 * token and is withheld.
 */
async function bindingsToClient(
  family: TokenLifecycleFamily,
  granted: Awaited<ReturnType<typeof issue>>
): Promise<AssertionOutcome> {
  const source = "Token response and the client's own introspection call";
  const inTokenResponse = containsProtocolMember(granted.body, BINDINGS_MEMBER);
  if (inTokenResponse) {
    return observed(source, false, "", "The token response carried pdpp_instance_bindings to the client.");
  }
  if (!family.introspectAsClient) {
    return unresolved(source, "An introspection answer to the client's own credential");
  }
  const answer = await family.introspectAsClient(granted.token).catch(() => undefined);
  if (answer === undefined) {
    return unresolved(source, "An introspection answer to the client's own credential");
  }
  // Positive control: the product answered the client's own credential with a decoded introspection response (HTTP 200
  // and a boolean active). An unavailable, unauthorised or undecodable answer lacks the member only because nothing was read.
  const answered = object(answer.body);
  if (containsProtocolMember(answer.body, BINDINGS_MEMBER)) {
    return observed(source, false, "", "The client's own introspection answer carried pdpp_instance_bindings.");
  }
  if (answer.status === 200 && typeof answered.active === "boolean") {
    const read = await family.read(granted.token).catch(() => undefined);
    if (!read || read.status !== 200) return unresolved(source, "A decoded records response to the client's own token");
    const readBody: unknown = await read.json().catch(() => undefined);
    if (readBody === undefined) return unresolved(source, "A decoded records response to the client's own token");
    return clientRecordsBinding(source, readBody, read.headers,
      "The token, client introspection and client records responses carried no pdpp_instance_bindings.",
      "A client-facing response carried pdpp_instance_bindings."
    );
  }
  // A deployment may refuse the client's own introspection call (HTTP 401 or 403 with an error object): the AS then
  // returns the client nothing there. The duty is "never to a client", so it is decided on every output the client
  // receives, and only when the member demonstrably exists for this token on the resource server's channel (a control
  // that it is withheld, not absent). A 5xx or an undecodable body is no refusal and decides nothing.
  const refused = (answer.status === 401 || answer.status === 403) && typeof answered.error !== "undefined";
  if (!refused) {
    return unresolved(
      source,
      `A decoded introspection answer (HTTP 200 with a boolean active) or a decoded refusal (HTTP 401 or 403 with an error member) to the client's own credential, not HTTP ${answer.status}`
    );
  }
  const resourceServer = object(tokenObservation(await family.introspect(granted.token).catch(() => undefined)).body);
  if (!("pdpp_instance_bindings" in resourceServer)) {
    return unresolved(
      source,
      "The resource server's introspection answer for this token carrying pdpp_instance_bindings, to show the member exists and is withheld from the client"
    );
  }
  const read = await family.read(granted.token).catch(() => undefined);
  if (read === undefined || read.status !== 200) {
    return unresolved(source, "A decoded records response to the client's own token");
  }
  const readBody: unknown = await read.json().catch(() => undefined);
  if (readBody === undefined) {
    return unresolved(source, "A decoded records response to the client's own token");
  }
  return clientRecordsBinding(source, readBody, read.headers,
    `The resource server's introspection of this token carries pdpp_instance_bindings. The client's own introspection call was refused with HTTP ${answer.status}, and neither that refusal, the token response nor the client's records response (HTTP ${read.status}) carried pdpp_instance_bindings.`,
    "A client-facing output (token response, introspection refusal or records response) carried pdpp_instance_bindings."
  );
}

const CLIENT_BINDING_KEYS = ["instance_id", "rs_instance", "source_id", "stream"];

/**
 * Core 2002 (8.L2002a): to the resource server, a client token's introspection carries one
 * `{ source_id, stream, instance_id, rs_instance }` entry for each stream and handle in the grant. The handles come
 * from the grant the AS issued to the client, and the answer is the resource server's own channel, never the client's.
 */
export function clientBindingEntries(
  source: string,
  decoded: boolean,
  body: Record<string, unknown>,
  grant: Record<string, unknown>
): AssertionOutcome {
  if (!decoded) {
    return unresolved(source, "A decoded introspection response for the issued token");
  }
  const sourceId = text(object(grant.source).id);
  if (!sourceId) return unresolved(source, "The source identity frozen in the issued grant.");
  const granted = rows(grant.streams).map(object);
  const expected = granted.flatMap((stream) => {
    const handles: unknown[] = Array.isArray(stream.instance_ids) ? stream.instance_ids : [];
    return handles.map((handle) => ({ stream: stream.name, handle }));
  });
  if (
    granted.length === 0 ||
    expected.length === 0 ||
    granted.some((stream) => !Array.isArray(stream.instance_ids) || stream.instance_ids.length === 0) ||
    expected.some(({ stream, handle }) => typeof stream !== "string" || typeof handle !== "string")
  ) {
    return unresolved(source, "The stream names and instance handles the AS froze into the issued grant");
  }
  const bindings = body.pdpp_instance_bindings;
  if (!Array.isArray(bindings)) {
    return observed(source, false, "", "The resource server's introspection response carried no pdpp_instance_bindings.");
  }
  const entries = bindings.map(object);
  const shaped = entries.every(
    (entry) =>
      Object.keys(entry).sort().join(",") === CLIENT_BINDING_KEYS.join(",") &&
      CLIENT_BINDING_KEYS.every((key) => typeof entry[key] === "string" && entry[key] !== "")
  );
  const exact =
    entries.length === expected.length &&
    expected.every(
      ({ stream, handle }) =>
        entries.filter((entry) => entry.stream === stream && entry.instance_id === handle && entry.source_id === sourceId).length === 1
    ) && entries.every((entry) => entries.every((other) =>
      other.source_id !== entry.source_id || other.instance_id !== entry.instance_id || other.rs_instance === entry.rs_instance));
  return observed(
    source,
    shaped && exact,
    "The introspection response carried exactly one complete binding for each stream and handle in the grant.",
    "The introspection response's pdpp_instance_bindings were not exactly one {source_id, stream, instance_id, rs_instance} entry for each stream and handle in the grant."
  );
}

/** Match the Core single-grant answer to the actual grant issued by the AS. */
export function issuedIntrospectionGrantMatches(
  issued: Readonly<Record<string, unknown>>,
  details: readonly unknown[]
): boolean | undefined {
  if (!text(issued.grant_id)) return undefined;
  const detail = object(details[0]);
  return details.length === 1 && detail.type === "https://pdpp.dev/data-access" &&
    isDeepStrictEqual(detail.grant, issued);
}

const OWNER_BINDING_KEYS = ["instance_id", "rs_instance", "source_id"] as const;

/**
 * The suite's own request for the owner connection list for `sourceId`, made with the owner token, and the connection
 * ids decoded from the product's answer. Undefined unless the answer is 200 and its body is a `connections` array of
 * objects each with a string `connection_id`, non-empty and distinct.
 */
export async function ownerListedConnections(
  capture: TokenFamilyCapture,
  baseUrl: string,
  token: string,
  sourceId: string
): Promise<string[] | undefined> {
  let url: URL;
  try {
    url = new URL(`pdpp/connections?${new URLSearchParams({ source_id: sourceId })}`, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  } catch {
    return undefined;
  }
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } }).catch(() => undefined);
  const body: unknown = response ? await response.json().catch(() => undefined) : undefined;
  const connections = typeof body === "object" && body !== null ? (body as Record<string, unknown>).connections : undefined;
  const ids = Array.isArray(connections)
    ? connections.map((entry) =>
        typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>).connection_id : undefined
      )
    : undefined;
  const valid =
    response?.status === 200 &&
    ids !== undefined &&
    ids.length > 0 &&
    ids.every((id): id is string => typeof id === "string" && id !== "") &&
    new Set(ids).size === ids.length;
  capture.ownerConnectionList(response?.status, valid, ids);
  return valid ? (ids as string[]) : undefined;
}

/**
 * Core 2002 for an owner token: the RS-channel introspection of an owner token carries one
 * `{ source_id, instance_id, rs_instance }` entry for each instance in the owner's connection scope, named by the
 * owner's own handle. The comparison list comes from an owner route other than introspection.
 */
async function ownerScopeObservation(family: TokenLifecycleFamily, capture: TokenFamilyCapture): Promise<{
  readonly bindings: AssertionOutcome;
  readonly context: AssertionOutcome;
}> {
  const source = "Token introspection for an owner token";
  const scope = await family.ownerIntrospectionScope?.().catch(() => undefined);
  if (!scope) {
    const need: AssertionOutcome = {
      outcome: "not-run",
      reason: reason.control(
        "tokens.ownerIntrospectionScope",
        "An owner token to introspect on the resource server's channel, with the owner's own connection list read by a route other than introspection."
      ),
    };
    return { bindings: need, context: need };
  }
  const status = tokenObservation(await family.introspect(scope.token).catch(() => undefined));
  const { body } = status;
  const decoded = Object.keys(body).length > 0 && (status.status === undefined || status.status === 200);
  if (!decoded || body.active !== true) {
    const absent = unresolved(source, "An active, decoded introspection response for the owner token");
    return { bindings: absent, context: absent };
  }
  const listed = await ownerListedConnections(capture, scope.baseUrl, scope.token, scope.sourceId);
  if (listed === undefined) {
    const need: AssertionOutcome = {
      outcome: "not-run",
      reason: reason.control(
        "tokens.ownerIntrospectionScope.connectionList",
        "The product's own 200 answer to GET /pdpp/connections?source_id= for the owner token's source, whose body decodes to a non-empty list of distinct connection ids."
      ),
    };
    return { bindings: need, context: need };
  }
  const entries = Array.isArray(body.pdpp_instance_bindings) ? body.pdpp_instance_bindings.map(object) : undefined;
  const shaped =
    entries !== undefined &&
    entries.every(
      (entry) =>
        Object.keys(entry).sort().join(",") === OWNER_BINDING_KEYS.join(",") &&
        OWNER_BINDING_KEYS.every((key) => typeof entry[key] === "string" && entry[key] !== "")
    );
  const exact =
    entries !== undefined &&
    entries.length === listed.length &&
    listed.every((id) => entries.filter((entry) => entry.instance_id === id && entry.source_id === scope.sourceId).length === 1);
  const bindings = observed(
    source,
    body.pdpp_token_kind === "owner" && shaped && exact,
    "The owner token's introspection carried exactly one complete binding, under the owner's own handle, for each connection the owner lists in its scope.",
    "The owner token's introspection did not carry exactly one {source_id, instance_id, rs_instance} entry, under the owner's own handle, for each connection the owner lists in its scope."
  );
  const context = observed(
    source,
    bindings.outcome === "pass" && text(body.subject_id) !== undefined,
    "The owner token's introspection carried its subject and one binding for each connection in its scope.",
    "The owner token's introspection lacked its subject or the bindings for its connection scope."
  );
  return { bindings, context };
}

/**
 * 8.L1995a and its siblings: the members an introspection response carries, each judged on one positive
 * response. The RS-facing bindings are judged on this same RS-channel answer for 8.L2002a only; AS-18b is
 * judged on the client's own channels, not on this response.
 */
const introspectionMembers = defineCase(
  "8.L1995a",
  "token-family-introspection-response-members",
  async (family) => {
    const { capture } = family;
    const as = await oauth(family);
    const granted = await issue(family, as);
    const status = tokenObservation(await family.introspect(granted.token).catch(() => undefined));
    const { body } = status;
    // A decoded answer is a successful one: an error body (429, 503, 401) is not the response whose members are judged.
    const decoded = Object.keys(body).length > 0 && (status.status === undefined || status.status === 200);
    const details = rows(body.authorization_details);
    const source = "Token introspection for the issued client token";
    const member = (matches: boolean, success: string, failure: string) =>
      decoded
        ? observed(source, matches, success, failure)
        : unresolved(source, "A decoded introspection response for the issued token");
    const ROUTE = ["Token introspection"] as const;
    // The owner records rest on the suite's own request for the owner connection list; the report shows it.
    const OWNER_LIST_ROUTE = ["Token introspection", "Owner connection list"] as const;
    const ownerScope = await ownerScopeObservation(family, capture);
    // These two Core records describe the same client-facing duty (lines 2014 and 2534).
    const clientBindings = capture.attach(await bindingsToClient(family, granted), "case", ROUTE);
    return {
      byRecord: {
        "8.L1995a": capture.attach(
          member(
            body.active === true,
            "The introspection response reported the issued token active as a boolean.",
            "The introspection response for the issued token lacked a boolean active member set to true."
          ),
          "case",
          ROUTE
        ),
        "8.L1996a": capture.attach(
          member(
            body.pdpp_token_kind === "client",
            "The introspection response named the token kind client.",
            "The introspection response did not name the issued client token's kind as client."
          ),
          "case",
          ROUTE
        ),
        "8.L1998a": capture.attach(
          member(
            text(body.client_id) !== undefined,
            "The introspection response carried client_id for the client token.",
            "The introspection response omitted client_id for the client token."
          ),
          "case",
          ROUTE
        ),
        "8.L1999a": capture.attach(
          member(
            text(body.grant_id) !== undefined,
            "The introspection response carried grant_id for the client token.",
            "The introspection response omitted grant_id for the client token."
          ),
          "case",
          ROUTE
        ),
        "8.L2001a": capture.attach(
          issuedIntrospectionGrantMatches(granted.grant, details) === undefined
            ? {
                outcome: "not-run",
                reason: reason.fixture("issued-client-grant-identity", "The issued Core grant to compare with its introspection detail."),
              }
            : member(
                issuedIntrospectionGrantMatches(granted.grant, details) === true &&
                  grantSchemaViolations(object(details[0]).grant).length === 0,
                "The one Core authorization detail carried the exact client-visible grant that was issued.",
                "The authorization detail was missing, repeated, malformed, or differed from the issued Core grant."
              ),
          "case",
          ROUTE
        ),
        "8.L2028a": capture.attach(
          member(
            details.length === 1 && body.grant_id === granted.id,
            "The client token was bound to exactly one grant, the one issued.",
            "The client token was not bound to exactly the issued grant."
          ),
          "case",
          ROUTE
        ),
        "8.L2002a": capture.attach(clientBindingEntries(source, decoded, body, granted.grant), "case", ROUTE),
        "8.L2002b": capture.attach(ownerScope.bindings, "case", OWNER_LIST_ROUTE),
        // The context the RS enforces a request from: expiry, subject, the grant's constraints and the instance
        // bindings, each judged against what the AS issued (the grant and handles it froze) or the owner's own list.
        "8.L2006a": capture.attach(allOutcomes("Token introspection context", "The introspection responses for a client token and an owner token each carried the context the resource server enforces a request from.", [
          member(
            Number.isSafeInteger(body.exp) && Number(body.exp) > 0 && text(body.subject_id) !== undefined,
            "The client token's introspection carried its expiry and its subject.",
            "The client token's introspection lacked its expiry or its subject."
          ),
          // With no decoded introspection response there is no detail to judge (as for 8.L2001a): that is unresolved, not a failure.
          member(
            issuedIntrospectionGrantMatches(granted.grant, details) === true &&
              grantSchemaViolations(object(details[0]).grant).length === 0,
            "The authorization detail carried the exact issued grant.",
            "The authorization detail did not carry the exact issued grant."
          ),
          clientBindingEntries(source, decoded, body, granted.grant),
          ownerScope.context,
        ]), "case", OWNER_LIST_ROUTE),
        "AS-18b": clientBindings,
        "8.3-18": clientBindings,
        "S10-token-security-3": capture.attach(await selfContainedRevocation(family, granted), "case", ROUTE),
      },
    };
  },
  [
    "8.L1996a",
    "8.L1998a",
    "8.L1999a",
    "8.L2001a",
    "8.L2028a",
    "AS-18b",
    "8.3-18",
    "8.L2002a",
    "8.L2002b",
    "8.L2006a",
    "S10-token-security-3",
  ],
  "per-record"
);

/**
 * AS-18a is Core's duty of a separated AS (2534): it authenticates the RS at the introspection endpoint and returns the
 * whole grant context in one response. It is its own case so that the target's `separated-topology` declaration can close
 * exactly it (the signing check refuses a test that also cites a record every deployment owes). The suite has no
 * authenticated resource-server introspection call of its own, so the record is left to the target's fixture.
 */
const separatedIntrospection = defineCase("AS-18a", "token-family-separated-introspection-authenticates-the-rs", () =>
  Promise.resolve({ outcome: "not-run", reason: SEPARATED_INTROSPECTION_NEED } as const)
);

const refreshRevocation = defineCase(
  "S10-revocation-4",
  "token-family-refresh-revocation-ends-family-tokens",
  async (family) => {
    const { capture } = family;
    const as = await oauth(family);
    const first = await issue(family, as);
    const refresh = needed(first.refresh, reason.fixture("first-refresh-credential", "First refresh credential"));
    const rotated = await as.refresh(refresh);
    established(rotated.status === 200, reason.fixture("successful-refresh-rotation", "Successful refresh rotation"));
    const successor = needed(
      text(object(rotated.json).refresh_token),
      reason.fixture("replacement-refresh-credential", "Replacement refresh credential")
    );
    const reissued = needed(
      text(object(rotated.json).access_token),
      reason.fixture("access-token-issued-family", "Access token issued under the family")
    );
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
    // Core 2671: no erasure instruction exists. One sampled answer is read twice, with a different family
    // token, and against the owner's receipt view when the adapter supplies one: a non-null view is an
    // instruction the owner is shown, whatever the lifecycle answer sampled.
    const again = lifecycleObservation(await as.lifecycle(first.id, reissued), first.id);
    const ownerView = family.observeOwnerReceiptView
      ? await family.observeOwnerReceiptView(first.id).catch(() => undefined)
      : undefined;
    const noInstruction = (answer: Readonly<Record<string, unknown>>) =>
      answer.held_data === "permitted" && answer.erasure === undefined;
    const noErasure = allOutcomes(
      "Lifecycle answers after family revocation without a disposition",
      "Repeat lifecycle answers and the owner's view show no erasure instruction, and the grant answers permitted.",
      [
        lifecycleCheck(
          "Lifecycle answer after family revocation without a disposition",
          after,
          noInstruction,
          "The revocation without a disposition left no erasure instruction, and the grant answers permitted.",
          "The revocation without a disposition recorded an erasure instruction, or the grant answers erase.",
          "AS-39"
        ),
        lifecycleCheck(
          "Repeat lifecycle answer after family revocation without a disposition",
          again,
          noInstruction,
          "A repeat lifecycle answer still showed no erasure instruction.",
          "A repeat lifecycle answer recorded an erasure instruction, or the grant answers erase.",
          "AS-39"
        ),
        ...(ownerView === undefined
          ? []
          : [
              observed(
                "Owner receipt view after family revocation without a disposition",
                ownerView === null,
                "The owner's view carries no erasure instruction for the grant.",
                "The owner's view shows an erasure instruction for a revocation that carried no disposition."
              ),
            ]),
      ]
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
        // AS-25 (Core 2541) carries the same refresh-revocation duty.
        "AS-25": capture.attach(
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
  ["S10-revocation-9", "P5-1", "P5-2", "AS-25"],
  "per-record"
);

const accessRevocation = defineCase(
  "S10-revocation-5",
  "token-family-access-revocation-scope",
  async (family) => {
    const { capture } = family;
    const as = await oauth(family);
    const covered = await issue(family, as);
    // A sibling access token and the family's current refresh credential, issued before the revocation:
    // Core 2671 ends only the revoked token, so both must stay usable afterwards.
    const coveredRefresh = needed(
      covered.refresh,
      reason.fixture("refresh-credential-covered-grant", "Refresh credential of the covered grant")
    );
    const rotated = await as.refresh(coveredRefresh).catch(() => undefined);
    const siblingAccess = rotated?.status === 200 ? text(object(rotated.json).access_token) : undefined;
    const siblingRefresh = rotated?.status === 200 ? text(object(rotated.json).refresh_token) : undefined;
    const single = await issue(family, as, true);
    await as.revoke(covered.token, { token_type_hint: "access_token" });
    await as.revoke(single.token, { token_type_hint: "access_token" });
    const coveredToken = tokenObservation(await family.introspect(covered.token));
    const singleToken = tokenObservation(await family.introspect(single.token));
    const siblingToken = siblingAccess
      ? tokenObservation(await family.introspect(siblingAccess).catch(() => undefined))
      : undefined;
    const siblingRead = siblingAccess ? await family.read(siblingAccess).catch(() => undefined) : undefined;
    const siblingReadBody = siblingRead ? await family.capture.readBody(siblingRead) : undefined;
    const siblingRefreshed = siblingRefresh ? await as.refresh(siblingRefresh).catch(() => undefined) : undefined;
    const siblingUsable = decided(
      "Sibling family tokens after one access token's revocation",
      siblingAccess === undefined || siblingRefresh === undefined
        ? undefined
        : allDecided([
            siblingToken?.active,
            siblingRead === undefined || isNonDecision(siblingRead.status)
              ? undefined
              : siblingRead.status === 200 && Array.isArray(object(siblingReadBody).data),
            siblingRefreshed === undefined || isNonDecision(siblingRefreshed.status)
              ? undefined
              : siblingRefreshed.status === 200 && !!text(object(siblingRefreshed.json).access_token),
          ]),
      "The sibling access token stayed active and readable, and the family's refresh credential still refreshed.",
      "Revoking one access token ended a sibling family token or the family's refresh credential.",
      "A decoded sibling access-token status, read and refresh after the revocation"
    );
    // A public client's lifecycle query presents one token: the covered grant's current refresh token, the single-use grant's access token.
    const coveredGrant = lifecycleObservation(
      await as.lifecycle(
        covered.id,
        (siblingRefreshed?.status === 200 ? text(object(siblingRefreshed.json).refresh_token) : undefined) ??
          siblingRefresh ??
          coveredRefresh
      ),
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
      grantNotEnded,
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
        // AS-25 (Core 2541): revoking an access token ends its grants only when no refresh-token family covers them.
        "AS-25": capture.attach(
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
            "Covered access token, its grant and its sibling family tokens after revocation",
            "Revoking the access token ended only that token.",
            [coveredInactive, coveredGrantLive, siblingUsable]
          ),
          "case",
          [...accessRoutes, "POST token endpoint (refresh)", "RS ordinary read"]
        ),
        // Core 2671's variant is about a token no family covers: that premise is observed from the issued
        // grant itself (single_use, one detail, no refresh credential), not assumed from the request. An
        // unobserved premise leaves the record open; it never passes on the ending alone.
        "P5-4": capture.attach(
          allOutcomes(
            "Uncovered access token, its issued grant and its ending after revocation",
            "The issued grant was single-use with no refresh credential, and revoking its access token ended it revoked with permitted.",
            [
              witnessedGrantMode(single, "single_use") && !text(single.body.refresh_token)
                ? observed(
                    "Issued single-use grant",
                    true,
                    "The issued grant was single-use and its token response carried no refresh credential.",
                    ""
                  )
                : unresolved(
                    "Issued single-use grant",
                    "One decoded grant bound to the token, identified as single-use, with no refresh credential in its token response"
                  ),
              singleInactive,
              singleGrantEnded,
            ]
          ),
          "case",
          [...accessRoutes]
        ),
      },
    };
  },
  ["S10-revocation-6", "P5-3", "P5-4", "AS-25"],
  "per-record"
);

const publicSuperseded = defineCase(
  "P4-5",
  "token-family-public-superseded-revocation-records-no-disposition",
  async (family) => {
    established(
      family.client.authentication === "public",
      reason.fixture(
        "registered-public-client-without-token",
        "Registered public client without token-endpoint authentication"
      )
    );
    const as = await oauth(family);
    const first = await issue(family, as);
    const refresh = needed(first.refresh, reason.fixture("first-refresh-credential", "First refresh credential"));
    const rotated = await as.refresh(refresh);
    const successorAccess = needed(
      text(object(rotated.json).access_token),
      reason.fixture("access-token-issued-family", "Access token issued under the family")
    );
    const successorRefresh = needed(
      text(object(rotated.json).refresh_token),
      reason.fixture("replacement-refresh-credential", "Replacement refresh credential")
    );
    established(rotated.status === 200, reason.fixture("successful-refresh-rotation", "Successful refresh rotation"));
    // Core 2670: the grants end and no disposition is recorded. The ending is read twice, with each family
    // access token, and the family's own tokens must be dead: both access tokens inactive and the successor
    // refresh credential refused. Grants sharing this family need a shared-credential adapter input (the
    // AS-26 fixture); this case issues one grant per credential.
    await as.revoke(refresh, { pdpp_disposition: "delete" });
    const after = lifecycleObservation(await as.lifecycle(first.id, first.token), first.id);
    const again = lifecycleObservation(await as.lifecycle(first.id, successorAccess), first.id);
    const statuses = (
      await Promise.all([first.token, successorAccess].map((token) => family.introspect(token).catch(() => undefined)))
    ).map(tokenObservation);
    const successorReply = await as.refresh(successorRefresh).catch(() => undefined);
    const noDisposition = (answer: Readonly<Record<string, unknown>>) =>
      endedWithoutDisposition(answer) && answer.erasure === undefined;
    return allOutcomes(
      "Lifecycle answers and family tokens after a public client presents only a superseded refresh token",
      "The grant ended revoked with permitted and no erasure member on repeat answers, and the family's tokens are dead.",
      [
        lifecycleCheck(
          "Lifecycle answer after a public client presents only a superseded refresh token",
          after,
          noDisposition,
          "The grant ended and no disposition was recorded for the superseded token.",
          "The superseded token conveyed a disposition, or the grant did not end as revoked.",
          "AS-39"
        ),
        lifecycleCheck(
          "Repeat lifecycle answer after a public client presents only a superseded refresh token",
          again,
          noDisposition,
          "A repeat lifecycle answer still showed the grant ended with no disposition recorded.",
          "A repeat lifecycle answer showed a recorded disposition, or the grant did not stay ended as revoked.",
          "AS-39"
        ),
        decided(
          "Family access tokens after the superseded revocation",
          accessInactiveDecision(statuses),
          "Both family access tokens reported inactive.",
          "A family access token stayed active after the superseded revocation ended the grants.",
          "Decoded inactive decisions for both family access tokens"
        ),
        decided(
          "Successor refresh credential after the superseded revocation",
          successorReply === undefined || isNonDecision(successorReply.status)
            ? undefined
            : successorReply.status === 400 && object(successorReply.json).error === "invalid_grant",
          "The successor refresh credential was refused with invalid_grant.",
          "The successor refresh credential stayed usable after the superseded revocation ended the grants.",
          "A decoded invalid_grant reply to the successor refresh credential"
        ),
      ]
    );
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
    const refresh = needed(
      granted.refresh,
      reason.fixture("refresh-credential-disposition-values", "Refresh credential for the disposition values")
    );
    const refused = await as.revoke(refresh, { pdpp_disposition: "purge" });
    const accepted = await as.revoke(refresh, { pdpp_disposition: "keep" });
    const source = "Revocation requests with pdpp_disposition values purge and keep";
    if (refused.status === 401 && accepted.status === 401) {
      return stoppedOutcome(
        stop.blockedBy(
          {
            recordId: "S10-revocation-10",
            detail: "The revocation endpoint answered HTTP 401 to the synthetic client's authenticated requests.",
            evidence: [
              { source, observation: "Both revocation requests returned HTTP 401, though the client authenticated." },
            ],
          },
          "A revocation endpoint that authenticates the synthetic client. Both requests returned HTTP 401."
        )
      );
    }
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

/** Statuses that say no route serves the URL, as opposed to a route that refused or could not answer this request. */
const ABSENT_ROUTE_STATUSES: ReadonlySet<number> = new Set([404, 405, 410, 501]);

const revocationAdvertised = defineCase(
  "S10-revocation-10",
  "token-family-advertised-revocation-endpoint",
  async (family) => {
    const source = "GET AS metadata";
    const reply = await request(family.metadataUrl, family.metadataUrl, { redirect: "manual" });
    const document = object(reply.json);
    if (reply.status !== 200 || !text(document.issuer)) {
      return unresolved(source, "A decoded RFC 8414 metadata response from the assessed issuer.");
    }
    const candidate = text(document.revocation_endpoint);
    const endpoint = candidate && candidate === candidate.trim() ? URL.parse(candidate) : null;
    if (
      endpoint &&
      (endpoint.protocol === "https:" || endpoint.protocol === "http:") &&
      !endpoint.username &&
      !endpoint.password &&
      !endpoint.hash
    ) {
      // Core 2779: an AS that supports revocation MUST advertise its `revocation_endpoint`. A URL where no revocation route
      // exists is not that endpoint. Only an absent route decides this; an authentication refusal or a validation error
      // from the route proves it exists, and an interruption proves nothing.
      const as = await oauth(family);
      const probe = await as.revoke(`unissued-${randomBytes(12).toString("base64url")}`);
      if (ABSENT_ROUTE_STATUSES.has(probe.status)) {
        return observed(
          source,
          false,
          "",
          `The advertised revocation_endpoint answered an RFC 7009 request with HTTP ${probe.status}, so no revocation route exists at the advertised URL.`
        );
      }
      if (isNonDecision(probe.status) || probe.status >= 500) {
        return unresolved(
          source,
          `A decided answer from the advertised revocation_endpoint; observed ${probe.status}.`
        );
      }
      return observed(
        source,
        true,
        "HTTP 200 metadata advertised a revocation_endpoint URL, and a revocation route answers there.",
        ""
      );
    }
    // Endpoint-specific auth metadata is the issuer's own affirmative advertisement, not a fixture capability claim.
    if (
      candidate?.trim() ||
      stringList(document.revocation_endpoint_auth_methods_supported) ||
      stringList(document.revocation_endpoint_auth_signing_alg_values_supported)
    ) {
      return observed(
        source,
        false,
        "",
        "HTTP 200 metadata indicated client revocation support but did not advertise a valid revocation_endpoint URL."
      );
    }
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "observed-rfc7009-support",
        "Evidence that the assessed issuer offers client revocation; metadata silence alone proves neither support nor absence."
      ),
    };
  },
  [],
  undefined
);

/** The two separate grants one credential covers after the owner approved two details of one request; none when any part of that is not shown. */
async function sharedGrants(family: TokenLifecycleFamily, companion: CompanionAuthorization): Promise<readonly string[]> {
  const approved = { detail: object(family.ordinaryDetail), approve: true };
  const outcomes = await companion.authorize([approved, approved]);
  const approvals = (outcomes ?? []).filter(({ decision, codeIssued, grantIds }) => decision === "approved" && codeIssued && grantIds.length === 1);
  const [first, second] = approvals.flatMap(({ grantIds }) => grantIds);
  return approvals.length === 2 && outcomes?.length === 2 && first !== undefined && second !== undefined && first !== second && companion.sharesCredential?.(first, second) === true
    ? [first, second]
    : [];
}

// Duties this stand-in cannot decide: each case names the input that would decide it, and the run reads Not verified
// with that input for every record the case cites.
const sharedCredentialEnding = defineCase(
  "AS-26",
  "token-family-shared-credential-ending",
  async (family) => {
    const companion = family.companionAuthorization;
    if (companion?.credential === undefined) {
      return needsInput(
        "Owner-approved grants that share one credential, with one ended by owner action; the token stand-in issues one grant per credential"
      );
    }
    const source = "One of two grants that share a credential, ended by its owner";
    const [first, second] = await sharedGrants(family, companion);
    if (first === undefined || second === undefined) {
      return unresolved(source, "Two approved details that yielded two grants under one credential");
    }
    const { capture } = family;
    const states = () =>
      Promise.all([
        companion.read(first, (reply) => capture.response("POST lifecycle endpoint", reply)),
        companion.read(second, (reply) => capture.response("POST lifecycle endpoint", reply)),
        companion.credential?.(second, (answer) => capture.introspection(answer)),
      ]);
    const before = await states();
    if (before.some((state) => state !== "active") || !(await companion.end(first))) {
      return unresolved(source, "Two active grants, an active credential that covers both, and the owner's ending of one");
    }
    // The ending may take the bounded time Core gives it; the other grant and the credential must hold throughout.
    let [ended, kept, credential] = await states();
    if (ended !== "ended" && kept !== "ended" && credential !== "ended") {
      await waitForCaseWallClock(REVOCATION_PROPAGATION.waitMs);
      [ended, kept, credential] = await states();
    }
    if (ended === "active" || kept === "ended" || credential === "ended") {
      return observed(source, false, "", "The chosen grant did not end, or ending it also ended the other grant or the shared credential.");
    }
    return ended === "ended" && kept === "active" && credential === "active"
      ? observed(source, true, "The chosen grant ended; the other grant and the shared credential stayed active.", "")
      : unresolved(source, "A decided lifecycle answer for both grants and a decided introspection of the credential");
  },
  ["S10-revocation-7"],
  "every-record"
);

/** Core 1556: the longest time from a client's first authenticated receipt of an instruction to the end of deletion. */
const DELETION_BOUND_MS = 30 * 24 * 60 * 60 * 1000;
/** How long before the request the owner's choice was made in the client, so delivery is delayed by this much. */
const CHOICE_LEAD_MS = 30_000;

/**
 * One grant ended by a client revocation that conveys `delete`, then the grant's own lifecycle answer and the owner's view
 * of the instruction's receipt stage. `reportedAt` is the owner's choice time the client reports, or absent.
 */
async function conveyedDelete(family: CapturingTokenFamily, as: OAuth, reportedAt?: number) {
  const first = await issue(family, as);
  const refresh = needed(first.refresh, reason.fixture("current-refresh-credential", "Current refresh credential"));
  // The revocation, the grant's own lifecycle answer and the owner's view are the exchanges the verdicts rest on.
  return decidingRun(async () => {
    const revoked = await as.revoke(refresh, {
      pdpp_disposition: "delete",
      ...(reportedAt !== undefined && { reported_at: new Date(reportedAt).toISOString() }),
    });
    const lifecycle = lifecycleObservation(await as.lifecycle(first.id, first.token), first.id);
    const view = revoked.status === 200 ? await family.observeOwnerReceiptView?.(first.id) : undefined;
    return { first, revoked, lifecycle, view };
  });
}

/** A conveyed delete the AS acknowledged and the answers read about it; anything else decides the record here. */
function conveyedDeleteReadable(
  source: string,
  run: Awaited<ReturnType<typeof conveyedDelete>>
): AssertionOutcome | undefined {
  const { revoked, lifecycle, view } = run;
  if (revoked.status !== 200) {
    // Core 2781: an AS that supports revocation records a delete conveyed with current client authentication, and
    // answers 200 only when it is durable. A decoded refusal is the product's answer; an interruption proves nothing.
    return isNonDecision(revoked.status) || revoked.status >= 500
      ? unresolved(source, `A decided revocation answer; observed HTTP ${revoked.status}.`)
      : observed(
          source,
          false,
          "",
          `The revocation that conveyed delete with current client authentication was refused with HTTP ${revoked.status}.`
        );
  }
  if (!lifecycle.decoded || !lifecycle.bound) {
    return unresolved(source, `A decoded lifecycle answer for the grant; observed HTTP ${lifecycle.status}.`);
  }
  if (lifecycle.answer?.held_data !== "erase" || !text(object(lifecycle.answer.erasure).accepted_at)) {
    return observed(
      source,
      false,
      "",
      "The revocation that conveyed delete was acknowledged with HTTP 200, but the grant's lifecycle answer shows no erasure instruction."
    );
  }
  if (!view) {
    return unresolved(source, "The owner's view of the grant's erasure instruction with its receipt stage");
  }
  return undefined;
}

const receiptTimeView = defineCase(
  "P4-3",
  "token-family-receipt-time-view",
  async (family) => {
    const { capture } = family;
    needed(
      family.observeOwnerReceiptView,
      reason.control(
        "tokens.observeOwnerReceiptView",
        "The owner's view of an erasure instruction: its latest stage, receipt time and deletion date"
      )
    );
    const as = await oauth(family);
    // Reported: the client says the owner chose delete a little before the request, so the request arrives later.
    const chosenAt = Date.now() - CHOICE_LEAD_MS;
    const reported = await conveyedDelete(family, as, chosenAt);
    // Omitted: the same request without a reported time.
    const omitted = await conveyedDelete(family, as);

    const receiptSource = "Owner view after a client delete that reports the owner's choice time";
    const reportedStop = conveyedDeleteReadable(receiptSource, reported);
    const shown = reported.view;
    const accepted = epoch(object(reported.lifecycle.answer?.erasure).accepted_at);
    const receiptRecord =
      reportedStop ??
      observed(
        receiptSource,
        shown?.receiptAt === chosenAt &&
          shown.stage === "receipt-reported" &&
          (shown.deletionDate === undefined || shown.deletionDate === chosenAt + DELETION_BOUND_MS),
        `HTTP 200 on the revocation and the lifecycle answer; the owner view shows the reported choice time as the receipt (stage ${shown?.stage}, instruction accepted later at ${accepted}), with ${
          shown?.deletionDate === undefined ? "no deletion date" : "a deletion date 30 days after it"
        }.`,
        `The owner view of the grant whose revocation reported the choice time ${chosenAt} shows stage ${shown?.stage}, receipt ${shown?.receiptAt}, deletion date ${shown?.deletionDate}; the receipt is not the reported time, or the date is not measured from it.`
      );

    const omittedSource = "Owner view after a client delete that reports no choice time";
    const omittedStop = conveyedDeleteReadable(omittedSource, omitted);
    const none = omitted.view;
    const noReceipt = none?.receiptAt === undefined && none?.stage !== "receipt-reported";
    const noDate = none?.deletionDate === undefined;
    const noDateObserved =
      omittedStop ??
      observed(
        omittedSource,
        noReceipt && noDate,
        `HTTP 200 on the revocation and the lifecycle answer; the owner view records no receipt (stage ${none?.stage}) and shows no deletion date.`,
        `The owner view of the grant whose revocation reported no choice time shows stage ${none?.stage}, receipt ${none?.receiptAt}, deletion date ${none?.deletionDate}; the AS derived a receipt or a deletion date from the request's arrival.`
      );
    const noDateRecord = noDateObserved.outcome === "pass" && receiptRecord.outcome !== "pass"
      ? unresolved(omittedSource, "A matched owner view that can display the reported receipt and deletion date")
      : noDateObserved;
    // "No receipt shown" decides nothing from a view that never shows one: the reported arm, read through the same
    // view, is the positive control, and without it the omitted arm rests on an absence the view cannot display.
    const arrivalObserved =
      omittedStop ??
      observed(
        omittedSource,
        noReceipt,
        `HTTP 200 on the revocation and the lifecycle answer; the instruction was accepted on arrival, and the owner view records no first receipt from it (stage ${none?.stage}).`,
        `The owner view of the grant whose revocation reported no choice time records a first receipt (stage ${none?.stage}, receipt ${none?.receiptAt}) that only the request's arrival could supply.`
      );
    const arrivalRecord =
      arrivalObserved.outcome === "pass" && receiptRecord.outcome !== "pass"
        ? unresolved(
            omittedSource,
            "The same owner view showing the reported choice time as a receipt, the control that shows it can display one"
          )
        : arrivalObserved;
    return {
      byRecord: {
        "P4-3": capture.attach(receiptRecord, "case", PASS_ROUTES["P4-3"]),
        "P4-4": capture.attach(noDateRecord, "case", PASS_ROUTES["P4-4"]),
        "S10-revocation-15": capture.attach(arrivalRecord, "case", PASS_ROUTES["S10-revocation-15"]),
      },
    };
  },
  ["P4-4", "S10-revocation-15"],
  "per-record"
);

/**
 * Whether the product declares a client authentication method other than "none" at its revocation endpoint (RFC 8414
 * `revocation_endpoint_auth_methods_supported`, else the token endpoint's list; RFC 8414's default when both are absent
 * is `client_secret_basic`). A product that declares one supports confidential clients.
 */
function declaresConfidentialClients(metadata: Readonly<Record<string, unknown>>): boolean {
  const declared = metadata.revocation_endpoint_auth_methods_supported ?? metadata.token_endpoint_auth_methods_supported;
  const methods: readonly unknown[] = Array.isArray(declared) ? declared : ["client_secret_basic"];
  return methods.some((method) => method !== "none");
}

/**
 * The members of a lifecycle answer that carry a grant's state (Core "Grant lifecycle"): whether and when it ended,
 * whether held data is permitted, and the erasure instruction with its effective and stop-use times. A change in one
 * of these after a refused retry means the retry took effect. `assessed_at` is the time the AS computed the answer and
 * differs on every read; it is never compared.
 */
const LIFECYCLE_STATE_MEMBERS: ReadonlySet<string> = new Set(["read_state", "ended_at", "held_data", "erasure", "error"]);

/**
 * What changed between two whole lifecycle replies: every grant the reply lists and every top-level member, not only the
 * first entry. Members that carry state are listed apart from the others; a different number of grants, or a grant that
 * is no longer where it was, is a change of state.
 */
function lifecycleChanges(before: unknown, after: unknown): { readonly state: string[]; readonly other: string[] } {
  const state: string[] = [];
  const other: string[] = [];
  const earlier = object(before);
  const later = object(after);
  for (const name of new Set([...Object.keys(earlier), ...Object.keys(later)])) {
    if (name !== "grants" && !isDeepStrictEqual(earlier[name], later[name])) {
      other.push(name);
    }
  }
  const was = rows(earlier.grants).map(object);
  const now = rows(later.grants).map(object);
  if (was.length !== now.length) {
    state.push("grants");
  }
  for (const [index, entry] of was.entries()) {
    const current = now[index] ?? {};
    for (const name of new Set([...Object.keys(entry), ...Object.keys(current)])) {
      if (name !== "assessed_at" && !isDeepStrictEqual(entry[name], current[name])) {
        (LIFECYCLE_STATE_MEMBERS.has(name) ? state : other).push(`grants[${index}].${name}`);
      }
    }
  }
  return { state, other };
}

/**
 * What a delete retry that carries a wrong secret, or none, may be answered, from the text that governs this endpoint.
 *
 * RFC 7009 Section 2.1: "The client also includes its authentication credentials as described in Section 2.3. of
 * [RFC6749]." Section 2.2.1: "The error presentation conforms to the definition in Section 5.2 of [RFC6749]."
 * RFC 6749 Section 5.2: "invalid_client: Client authentication failed (e.g., unknown client, no client authentication
 * included, or unsupported authentication method). The authorization server MAY return an HTTP 401 (Unauthorized)
 * status code to indicate which HTTP authentication schemes are supported. If the client attempted to authenticate via
 * the "Authorization" request header field, the authorization server MUST respond with an HTTP 401 (Unauthorized)
 * status code ..." and "The parameters are included in the entity-body of the HTTP response using the
 * "application/json" media type"; the status is otherwise "HTTP 400 (Bad Request) (unless specified otherwise)".
 * Core 2781: "The AS records the disposition only when the request carries current client authentication ... Without
 * it, the AS still ends the grants but records no disposition."
 *
 * Core does not say whether the AS checks client authentication before it looks at the already-ended token. So a reply
 * is classed three ways, the same for both arms:
 *  - "refused": failed client authentication as RFC 6749 Section 5.2 gives it (401 `invalid_client`; for a retry that
 *    sent no authentication also 400 `invalid_client`);
 *  - "wrong-status": 400 `invalid_client` for a secret sent in the Authorization header, which Section 5.2 requires to be
 *    401: a failure whatever the order of checks;
 *  - "unpinned": any other answer (a 200, `invalid_grant`, another error). It shows no refusal, and Core gives no rule
 *    that makes it wrong, so it decides nothing unless the lifecycle record changed.
 */
function retryAnswerClass(
  reply: { readonly status: number; readonly json: unknown; readonly headers: { get(name: string): string | null } },
  attemptedInAuthorizationHeader: boolean
): "refused" | "wrong-status" | "unpinned" {
  if (rfc6749ErrorMatches(reply, 401, "invalid_client")) {
    return "refused";
  }
  if (rfc6749ErrorMatches(reply, 400, "invalid_client")) {
    return attemptedInAuthorizationHeader ? "wrong-status" : "refused";
  }
  return "unpinned";
}

const changedRetry = defineCase(
  "S10-revocation-19",
  "token-family-retry-authorizes-no-new-disposition",
  async (offered) => {
    // Core 2781-2783: a disposition is recorded only under current client authentication (for a public client, its
    // current refresh token), and a retry with that now-revoked credential MUST NOT authorize a new disposition.
    // A public client's credential is the refresh token the retry presents. A confidential client authenticates with
    // its own secret, which a revoked refresh token does not revoke: Core 2670 has such a client record `delete` even
    // when the target token is superseded, so a retry that carries valid authentication is a new, authenticated
    // request and no violation. What such a client's retry may not do is authorize `delete` with a wrong secret or
    // with none, so the confidential arm sends exactly those.
    // A product that declares confidential client authentication is judged as its confidential client, when the target offers one.
    const family = declaresConfidentialClients((await oauth(offered)).metadata) ? await asConfidentialClient(offered) : offered;
    const as = await oauth(family);
    const confidential = family.client.authentication === "confidential";
    // The arm follows what the product declares, not what the kit presents: a product that declares confidential client
    // authentication is judged on a confidential client, and a public client alone never stands in for it.
    established(
      confidential || !declaresConfidentialClients(as.metadata),
      reason.fixture(
        "confidential-client",
        unavailableMember(
          family,
          "confidentialClient",
          "A registered confidential client: the authorization server declares client authentication methods other than none, so the public arm alone does not judge it"
        )
      )
    );
    const first = await issue(family, as);
    const refresh = needed(first.refresh, reason.fixture("first-refresh-credential", "First refresh credential"));
    const recorded = await as.revoke(refresh, { pdpp_disposition: "keep" });
    established(
      recorded.status === 200,
      reason.fixture("acknowledged-keep-revocation", "Acknowledged revocation that recorded keep")
    );
    const baseline = await as.lifecycle(first.id, first.token);
    const before = lifecycleObservation(baseline, first.id);
    const retry = { pdpp_disposition: "delete" };
    // Both arms compare against what the keep left, so a read that cannot be decoded, or that does not show the grant
    // revoked, is no baseline and the case reads inconclusive instead of skipping the compare.
    const keptBefore =
      before.bound &&
      before.answer?.read_state === "revoked" &&
      typeof before.answer.held_data === "string" &&
      before.answer.held_data !== "erase" &&
      before.answer.erasure === undefined;
    // On the public arm an answer that shows the grant not ended, or a refusal of a query Core 1713 requires the AS to
    // answer, is not a missing baseline: the reads below report it (a revocation that did nothing fails them). Only a reply
    // that cannot be read as a lifecycle answer for this grant leaves nothing to compare against.
    if (!(keptBefore || (!confidential && ((before.decoded && before.bound) || before.decodedRefusal)))) {
      return unresolved(
        "Lifecycle answer after the keep revocation",
        `A bound answer showing the grant revoked, its data not erased and no erasure instruction, to compare the retry against; observed HTTP ${before.status}.`
      );
    }
    // The retry presents the same credential with a different disposition; whatever the answer, the lifecycle state decides.
    const unpinned: string[] = [];
    if (confidential) {
      // A confidential client's retry is judged only when the AS answered it. A reply that was not received, or that is
      // a server fault, shows no refusal; the valid-credential keep revocation above is the control that this endpoint
      // answers at all.
      const wrongSecret = wrongProof(family.client);
      const attempts = [
        ["a wrong client secret", wrongSecret, wrongSecret.headers !== undefined],
        ["no client authentication", {}, false],
      ] as const;
      for (const [label, proof, attempted] of attempts) {
        // biome-ignore lint/performance/noAwaitInLoops: the second retry follows the first so the order is the one reported.
        const reply = await as.revokeWithProof(proof, refresh, retry).then(
          (answered) => answered,
          () => undefined
        );
        const source = `Revocation endpoint reply to the delete retry carrying ${label}`;
        if (!reply || isNonDecision(reply.status) || reply.status >= 500) {
          return unresolved(
            source,
            `An answer to the retry; ${reply ? `observed HTTP ${reply.status}` : "no reply was received"}, which shows no refusal.`
          );
        }
        const answered = retryAnswerClass(reply, attempted);
        if (answered === "wrong-status") {
          return observed(
            source,
            false,
            "",
            `A retry carrying ${label} in the Authorization header was answered HTTP 400 invalid_client; RFC 6749 Section 5.2 requires HTTP 401 when client authentication was attempted in that header.`
          );
        }
        if (answered === "unpinned") {
          unpinned.push(
            `${label}: HTTP ${reply.status}${text(object(reply.json).error) ? ` ${text(object(reply.json).error)}` : ""}`
          );
        }
      }
    } else {
      await as.revoke(refresh, retry).catch(() => undefined);
    }
    // Every member of the reply but the time it was computed must be as the keep left it, for every grant the reply lists,
    // and a product that applies the delete asynchronously shows it only after the suite's wait for a product to reflect a
    // change. A change applied and reverted inside that wait cannot be seen from outside.
    const read = async (when: string) => {
      const response = await as.lifecycle(first.id, first.token);
      const changes = lifecycleChanges(baseline.json, response.json);
      const source = confidential
        ? `Lifecycle answer ${when} retries of a keep revocation that carry delete with a wrong secret and with none`
        : `Lifecycle answer ${when} a retry of a keep revocation that carries delete`;
      const checked = lifecycleCheck(
        source,
        lifecycleObservation(response, first.id),
        (answer) =>
          endedByRevocation(answer) &&
          answer.erasure === undefined &&
          (confidential ? true : answer.held_data !== "erase") &&
          changes.state.length === 0,
        confidential
          ? "The retries were answered as RFC 6749 Section 5.2 gives them, and every grant the reply lists still answers as the keep left it."
          : "The retry with the same credential created no erasure instruction and left every member of the reply unchanged.",
        confidential
          ? `A retry that carried a wrong client secret, or none, changed the recorded disposition after keep was recorded${changes.state.length ? ` (${changes.state.join(", ")})` : ""}.`
          : `The retry with the same credential authorized a new delete disposition after keep was recorded${changes.state.length ? ` (${changes.state.join(", ")})` : ""}.`
      );
      return checked.outcome === "pass" && changes.other.length > 0
        ? unresolved(
            source,
            `A reply whose members other than assessed_at match the keep's; ${changes.other.join(", ")} differ, and they are not members that carry state`
          )
        : checked;
    };
    const immediately = await read("immediately after");
    if (immediately.outcome === "fail") {
      return immediately;
    }
    if (!restartStepFits(cacheLapse.seconds * 1000)) {
      return unresolved(
        "Lifecycle answer after the wait for a change to show",
        "Time remaining for the wait before the case limit"
      );
    }
    await sleep(cacheLapse.seconds * 1000);
    const lapsed = await read("after the wait for a change to show, following");
    const settled = allOutcomes(
      "Lifecycle answer immediately after the retries and after the wait for a change to show",
      "Every member of every grant the reply lists, but assessed_at, stayed as the keep left it, at both reads.",
      [immediately, lapsed]
    );
    if (settled.outcome === "pass" && unpinned.length > 0) {
      // The record did not change, but the retry was not answered as a refusal. Core 2781-2783 does not say whether the AS
      // checks client authentication before it examines the already-ended token, so no verdict follows from the answer.
      return unresolved(
        "Revocation endpoint reply to a delete retry that carried a wrong secret or none",
        `A refusal of the retry as failed client authentication (HTTP 401 invalid_client, RFC 6749 Section 5.2); observed ${unpinned.join("; ")} with the lifecycle record unchanged, and Core does not pin whether the AS checks client authentication before the already-ended token`
      );
    }
    return settled;
  },
  [],
  undefined
);

const perGrantResults = defineCase("AS-44h", "token-family-per-grant-results", async (family) => {
  const endMany = needed(
    family.controls?.endGrants,
    reason.control("tokens.controls.endGrants", "Owner action that ends several grants of one client")
  );
  const as = await oauth(family);
  const first = await issue(family, as);
  const second = await issue(family, as);
  const wanted = [first.id, second.id];
  const answer = await arrange("Owner action ending two grants of one client", () => endMany(wanted, "keep"));
  family.capture.ownerEnding(answer.status, answer.body);
  const result = object(ownerEndingResult(answer.body));
  const listed = rows(result.grants).map(object);
  if (!(Array.isArray(result.grants) && typeof result.complete === "boolean")) {
    return unresolved("Owner action answer", "A decoded result with a complete flag and a result for each grant");
  }
  const states = wanted.map((id) => listed.find((row) => row.grant_id === id)?.state);
  const everyIdentified = states.every((state) => state === "recorded" || state === "pending");
  const allRecorded = states.every((state) => state === "recorded");
  // A partial result names each grant as recorded or pending and is never complete while one is pending (Core 1827).
  const holds = everyIdentified && result.complete === allRecorded && (answer.status !== 200 || allRecorded);
  if (!holds) {
    return observed(
      "Owner action ending several grants",
      false,
      "",
      "The owner action's result left a requested grant unidentified, or reported the action complete while a grant was not recorded."
    );
  }
  // The action's own report never decides alone: each grant it reports recorded must read back as ended through the
  // client's lifecycle query, the AS's own assessment of that grant.
  const issued = [first, second];
  const readbacks = await Promise.all(
    issued.map(async (grant, index) => {
      if (states[index] !== "recorded") {
        return "pass" as const;
      }
      // A confidential client queries with its own authentication; a public client presents the grant's retired refresh
      // token, which keeps query authority (Core 1713).
      const credential = family.client.authentication === "public" ? (grant.refresh ?? grant.token) : undefined;
      const reply = await as.lifecycle(grant.id, credential).catch(() => undefined);
      return reply
        ? lifecycleFieldOutcome(lifecycleObservation(reply, grant.id), "read_state", "revoked", "active")
        : "undecided";
    })
  );
  const readback = combines(readbacks);
  if (readback === "undecided") {
    return unresolved(
      "Lifecycle readback of each grant the owner action reported recorded",
      "A decoded lifecycle answer with read_state revoked for every grant reported recorded"
    );
  }
  return observed(
    "Owner action ending several grants, read back through the lifecycle query",
    readback === "pass",
    "The owner action's result identified each requested grant as recorded or pending, reported complete only when every grant was recorded, and each grant reported recorded read back as revoked.",
    "A grant the owner action reported recorded still read back as active through the lifecycle query."
  );
});

/** The suite issues two grants' credentials itself and has the run search the product's stored state for them (token-storage.ts). */
async function inspectIssuedCredentials(family: CapturingTokenFamily) {
  if (!family.inspectCredentialStorage) return undefined;
  const as = await oauth(family);
  const issued = [await issue(family, as), await issue(family, as)];
  return family.inspectCredentialStorage(issued.flatMap(({ token, refresh }) => (refresh === undefined ? [token] : [token, refresh])));
}

const tokenDigests = defineCase("7-1718-0", "token-digests-at-rest", async (family) => {
  const storage = (await family.capturedLifecycleDuties?.())?.storage ?? (await inspectIssuedCredentials(family));
  if (storage) family.capture.storageInspection(storage);
  return capturedTokenDigestStorage(storage);
});

const historyCompaction: FamilyCase<"tokens"> = {
  caseId: "7.23-36b/token-history-compaction",
  disruptive: true,
  family: "tokens",
  requirements: requirementRecords(["7.23-36b"]),
  async run(_family, context) {
    const { observeCompactionRecord } = await import("./lifecycle-erasure-evidence.ts");
    return observeCompactionRecord(context?.lifecycleDeployment);
  },
};

export const TOKEN_LIFECYCLE_CASES: readonly FamilyCase<"tokens">[] = [
  historyCompaction,
  revocationStatus,
  binding,
  singleUseWindow,
  codeReplay,
  concurrentRedemption,
  refreshRacesRevocation,
  refreshEligibility,
  confidentialDisposition,
  refreshResult,
  finiteExpiration,
  historicalQuery,
  orderedAssessment,
  recovery,
  ownerErasureDisclaimer,
  endedByOwner,
  endedByExpiry,
  bindingsKept,
  inactiveBearer,
  endedTokenCannotWrite,
  currentWriteAuthentication,
  requestErrors,
  malformedLifecycleRequests,
  recoveryOpenAfterDisable,
  disabledNeverPresented,
  recoveryTokenScope,
  lifecycleAnswerAndFirstEnding,
  exactRecoveryResponse,
  existingErasureClocks,
  introspectionMembers,
  separatedIntrospection,
  refreshRevocation,
  accessRevocation,
  publicSuperseded,
  dispositionValues,
  revocationAdvertised,
  sharedCredentialEnding,
  receiptTimeView,
  changedRetry,
  perGrantResults,
  tokenDigests,
].map((testCase) => {
  const assessed = judged(testCase);
  const flagged = CONFIDENTIAL_CLIENT_RECORDS.has(assessed.requirements[0].id)
    ? { ...assessed, confidentialClient: true as const }
    : assessed;
  return assessed.caseId === "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed"
    ? { ...flagged, verdict: "per-record" as const }
    : flagged;
});

/** Duties the token stand-in cannot express, each Not run with the control it lacks. */
export const TOKEN_LIFECYCLE_EVIDENCE_GAPS: readonly AssessedAssertion[] = requirementRecords([
  "7.23-36",
  "7.23-37",
]).map(
  (requirement): AssessedAssertion => ({
    caseId: `${requirement.id}/token-family-history-compaction`,
    requirement,
    outcome: "not-run",
    reason: reason.control(
      "tokens.compactHistory",
      "A control that makes the AS compact its resolved history to terminal records, a restore, replay or later issuance attempt against the compacted history, and a read of the compacted records."
    ),
  })
);
