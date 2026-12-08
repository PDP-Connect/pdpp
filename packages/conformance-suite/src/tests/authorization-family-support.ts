// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import type { Detail } from "../harness/client-selection.ts";
import { DATA_ACCESS, object } from "../harness/client-selection.ts";
import type {
  AuthorizationFamily,
  AuthorizationFault,
  AuthorizationOwnerChoice,
} from "../harness/families/authorization.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { DeclarationAcceptance } from "../harness/selection-fixture.ts";
import {
  DECLARATION_ACCEPTANCE_INPUT,
  SELECTION_FIXTURE as FIXTURE,
  privacyEquivalenceGap,
} from "../harness/selection-fixture.ts";
import type { AssertionEvidence, AssertionOutcome, NotVerifiedCause } from "../report/result.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { PURPOSE_CODE } from "./selection-request-shape.ts";

export const plain = { name: FIXTURE.stream, fields: [FIXTURE.minimum] };

export function selection(changes: Detail = {}): Detail {
  return {
    type: DATA_ACCESS,
    source: { id: FIXTURE.source },
    purpose_code: PURPOSE_CODE,
    access_mode: "single_use",
    streams: [plain],
    ...changes,
  };
}

/** A case over the inventory records it observes. The first id keys the case and its fault. */
export function defineAuthorizationCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  run: FamilyCase<"authorization">["run"]
): FamilyCase<"authorization"> {
  return {
    caseId: `${ids[0]}/authorization-family-${slug}`,
    family: "authorization",
    requirements: requirementRecords(ids),
    run,
  };
}

export function observed(source: string, matches: boolean, success: string, failure: string): AssertionOutcome {
  return matches
    ? { outcome: "pass", evidence: [{ source, observation: success }] }
    : { outcome: "fail", detail: failure, evidence: [{ source, observation: failure }] };
}

type OAuthRoute = "authorization" | "pushed authorization request" | "token" | "owner decision";
export interface CapturedAuthorizationExchange extends AssertionEvidence {
  readonly decisive: boolean;
  /** For a response of a step the adapter played: the client-reachable entry the run lacks. */
  readonly playedEntry?: string;
  readonly unavailableEntry: boolean;
}

const exchanges = new WeakMap<Response, Promise<CapturedAuthorizationExchange>>();
const AUTHORIZATION_ENTRY_CASE = "AS-1/authorization-family-rar-envelope";

function redirectFacts(response: Response, client: AuthorizationFamily["client"]): string[] {
  const location = response.headers.get("location");
  if (location === null) {
    return ["Location absent"];
  }
  try {
    const expected = new URL(client.redirectUri);
    const redirect = new URL(location, expected);
    if (redirect.protocol !== "http:" && redirect.protocol !== "https:") {
      return ["non-HTTP Location"];
    }
    if (redirect.origin !== expected.origin || redirect.pathname !== expected.pathname) {
      return ["non-callback redirect"];
    }
    return [
      "registered callback",
      `callback code ${redirect.searchParams.has("code") ? "present" : "absent"}`,
      `callback error ${redirect.searchParams.has("error") ? "present" : "absent"}`,
      ...(redirect.searchParams.get("error") === "invalid_authorization_details"
        ? ["callback error classified as invalid_authorization_details"]
        : []),
    ];
  } catch {
    return ["unparseable Location"];
  }
}

async function jsonFacts(response: Response): Promise<string[]> {
  let value: unknown;
  try {
    value = await response.clone().json();
  } catch {
    return ["no decoded JSON object"];
  }
  const body = object(value);
  if (!body) {
    return ["no decoded JSON object"];
  }
  const members = ["access_token", "refresh_token", "id_token", "code", "error", "request_uri"];
  return [
    "decoded JSON object",
    ...(body.error === "invalid_authorization_details"
      ? ["body error classified as invalid_authorization_details"]
      : []),
    ...members.map((member) => `${member} ${Object.hasOwn(body, member) ? "present" : "absent"}`),
  ];
}

function observeExchange(
  response: Response,
  route: OAuthRoute,
  method: "GET" | "POST" | undefined,
  client: AuthorizationFamily["client"],
  played?: AuthorizationFamily["playedEntry"]
): Response {
  const exchange = played?.exchangeOf(response);
  const source = exchange ?? (method ? `OAuth ${route} endpoint (${method})` : "Authenticated owner decision response");
  const facts = [`HTTP ${response.status}`, ...redirectFacts(response, client)];
  const body = route === "owner decision" ? Promise.resolve([]) : jsonFacts(response);
  const unavailableEntry =
    (route === "authorization" || route === "pushed authorization request") &&
    (response.status === 404 || response.status === 405);
  exchanges.set(
    response,
    body.then((decoded) => ({
      source,
      observation: [...facts, ...decoded].join("; "),
      ...(exchange !== undefined && played ? { playedEntry: played.missing } : {}),
      unavailableEntry,
      decisive:
        response.status === 302
          ? (route === "authorization" && facts.includes("non-callback redirect")) ||
            (facts.includes("registered callback") &&
              (facts.includes("callback code present") || facts.includes("callback error present")))
          : response.status >= 200 &&
            response.status < 500 &&
            response.status !== 408 &&
            response.status !== 429 &&
            (decoded.includes("error present") ||
              (route === "pushed authorization request" && decoded.includes("request_uri present")) ||
              (route === "token" && decoded.includes("access_token present"))),
    }))
  );
  return response;
}

export function exchangeEvidence(
  ...responses: readonly (Response | undefined)[]
): Promise<CapturedAuthorizationExchange[]> {
  return Promise.all(
    responses.map(
      (response) =>
        (response && exchanges.get(response)) ?? {
          source: "Authorization exchange",
          observation: "No captured response.",
          decisive: false,
          unavailableEntry: false,
        }
    )
  );
}

export function withExchangeEvidence(
  verdict: AssertionOutcome,
  evidence: readonly CapturedAuthorizationExchange[],
  judgeEntryAvailability = false
): AssertionOutcome {
  if (verdict.outcome !== "pass" && verdict.outcome !== "fail") {
    return verdict;
  }
  // An unavailable route decides whether the entry point works. It cannot
  // establish how the server would validate the selection sent to that route.
  if (!judgeEntryAvailability && evidence.length > 0 && evidence.every(({ unavailableEntry }) => unavailableEntry)) {
    return {
      outcome: "not-verified",
      missingInput: `A selection decision from the OAuth authorization entry point. ${evidence[0]?.observation}`,
      blockedBy: AUTHORIZATION_ENTRY_CASE,
    };
  }
  // A step the adapter played is not a client's request accepted at an entry of the assessed deployment. Records
  // judged on the server's own validation keep their verdicts; the entry record is not shown by it.
  const played = evidence.find(({ playedEntry }) => playedEntry !== undefined)?.playedEntry;
  if (judgeEntryAvailability && verdict.outcome === "pass" && played !== undefined) {
    return { outcome: "not-verified", missingInput: played };
  }
  if (verdict.outcome === "pass" && (evidence.length === 0 || !evidence.every(({ decisive }) => decisive))) {
    return {
      outcome: "not-verified",
      missingInput: "Decoded authorization exchange bound to this record",
      cause: "suite",
    };
  }
  return {
    ...verdict,
    evidence: [...verdict.evidence, ...evidence.map(({ source, observation }) => ({ source, observation }))],
  };
}

export const record = (value: unknown): Detail => object(value) ?? {};

export async function discovery(family: AuthorizationFamily) {
  const response = await family.request(new Request(family.metadataUrl));
  if (response.status !== 200) {
    throw new MissingFamilyInput("Authorization Server metadata response", { owner: "target" });
  }
  return record(await response.json());
}

export async function oauth(family: AuthorizationFamily, client = family.client) {
  const metadata = await discovery(family);
  function endpoint(name: string) {
    const address = metadata[name];
    if (typeof address !== "string") {
      throw new MissingFamilyInput(`RFC 8414 ${name}`, { owner: "target" });
    }
    return new URL(address);
  }
  const verifier = randomBytes(32).toString("base64url");
  const fields = (details: readonly unknown[], changes: Readonly<Record<string, string>>) =>
    new URLSearchParams({
      client_id: client.id,
      redirect_uri: client.redirectUri,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      state: "synthetic-authorization-state",
      authorization_details: JSON.stringify(details),
      ...changes,
    });
  const advertisesPar = typeof metadata.pushed_authorization_request_endpoint === "string";
  const stagesViaPar = advertisesPar && family.authorizationEntry !== "direct";
  const post = async (name: "pushed_authorization_request_endpoint" | "token_endpoint", body: URLSearchParams) =>
    observeExchange(
      await family.request(
        new Request(endpoint(name), {
          method: "POST",
          body,
          redirect: "manual",
        })
      ),
      name === "token_endpoint" ? "token" : "pushed authorization request",
      "POST",
      client
    );
  const authorize = async (query: URLSearchParams) => {
    const location = endpoint("authorization_endpoint");
    location.search = query.toString();
    return observeExchange(
      await family.request(new Request(location, { redirect: "manual" })),
      "authorization",
      "GET",
      client,
      family.playedEntry
    );
  };
  const push = (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) =>
    post("pushed_authorization_request_endpoint", fields(details, changes));
  const direct = (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) =>
    authorize(fields(details, changes));
  const follow = (requestUri: string) =>
    authorize(new URLSearchParams({ client_id: client.id, request_uri: requestUri }));
  /**
   * Starts an ordinary selection on the chosen entry point. Core makes PAR a SHOULD
   * (Section 10, "Grant integrity"), so the selection can travel through the authorization
   * endpoint (RFC 6749 Section 3.1 with RFC 9396 `authorization_details`).
   * `response` has the pushed-request shape either way (201 with a request URI when the request
   * is accepted, 400 `{ error }` when it is refused), so one set of decision checks reads both.
   */
  const stage = async (
    details: readonly unknown[],
    changes: Readonly<Record<string, string>> = {},
    usePar = stagesViaPar
  ) => {
    if (usePar) {
      const response = await push(details, changes);
      const uri = response.status === 201 ? text(record(await response.clone().json()).request_uri) : undefined;
      return { response, open: () => follow(input(uri, "PAR request URI")) };
    }
    const response = await direct(details, changes);
    const shaped = pushedShape(response, client);
    const capture = exchanges.get(response);
    if (capture) {
      exchanges.set(shaped, capture);
    }
    return { response: shaped, open: async () => response };
  };
  return {
    pushedRequests: advertisesPar,
    directRequests: metadata.require_pushed_authorization_requests !== true,
    stagesViaPar,
    stage,
    submit: async (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) =>
      (await stage(details, changes)).response,
    refresh: (token: string) =>
      post(
        "token_endpoint",
        new URLSearchParams({
          grant_type: "refresh_token",
          client_id: client.id,
          refresh_token: token,
        })
      ),
    push,
    direct,
    follow,
    redeem: (code: string, proof = verifier) =>
      post(
        "token_endpoint",
        new URLSearchParams({
          grant_type: "authorization_code",
          client_id: client.id,
          redirect_uri: client.redirectUri,
          code,
          code_verifier: proof,
        })
      ),
  };
}

/** Express a direct authorization response in the shape of a pushed-request response. */
function pushedShape(response: Response, client: AuthorizationFamily["client"]): Response {
  const location = response.headers.get("location");
  if (response.status !== 302 || !location) {
    return response;
  }
  const url = new URL(location, client.redirectUri);
  const expected = new URL(client.redirectUri);
  const error = url.origin === expected.origin && url.pathname === expected.pathname && url.searchParams.get("error");
  if (error) {
    const description = url.searchParams.get("error_description");
    return Response.json(
      {
        error,
        ...(description === null ? {} : { error_description: description }),
        ...(url.searchParams.has("code") ? { code: url.searchParams.get("code") } : {}),
      },
      { status: 400 }
    );
  }
  return Response.json({ request_uri: "direct-authorization-request", expires_in: 1 }, { status: 201 });
}

export function input<T>(value: T | null | undefined | false, name: string): T {
  if (value === undefined || value === null || value === false) {
    throw new MissingFamilyInput(name, { owner: "target" });
  }
  return value;
}

export function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length ? value : undefined;
}

/**
 * Why a request reached no owner interaction. A refusal is named with its status and OAuth error, so a
 * reader sees that the authorization server declined the request before review, not that a hook is absent.
 */
async function interactionGap(response: Response): Promise<string> {
  if (response.status < 400 || response.status >= 500 || response.bodyUsed) {
    // Name what the authorization step answered, so a refused request is not read as a missing redirect.
    return `Owner interaction location (the authorization request answered HTTP ${response.status} without one)`;
  }
  let body: Record<string, unknown> = {};
  try {
    body = record(await response.clone().json());
  } catch {
    // An undecodable refusal still names its status below.
  }
  const error = text(body.error) ?? text(record(body.error).code);
  const description = text(body.error_description) ?? text(record(body.error).message);
  const said = description ? ` and said "${description.slice(0, 240)}"` : "";
  return `Owner review of this request: the authorization server refused it before owner interaction (HTTP ${response.status}${error ? ` ${error}` : ""})${said}.`;
}

export async function reviewFrom(family: AuthorizationFamily, response: Response, choice?: AuthorizationOwnerChoice) {
  const review = input(family.review, "Authenticated owner review control");
  const location = response.headers.get("location");
  if (!location) {
    throw new MissingFamilyInput(await interactionGap(response), { owner: "target" });
  }
  const result = input(await review(location, choice), "Authenticated owner review observation");
  return {
    ...result,
    finish: async (decision: "approve" | "decline", revision: string) =>
      observeExchange(await result.finish(decision, revision), "owner decision", undefined, family.client),
  };
}

export function callback(response: Response, client: AuthorizationFamily["client"]) {
  const location = response.headers.get("location");
  const url = location && new URL(location, client.redirectUri);
  const expected = new URL(client.redirectUri);
  return response.status === 302 &&
    url &&
    url.origin === expected.origin &&
    url.pathname === expected.pathname &&
    url.searchParams.get("state") === "synthetic-authorization-state"
    ? url.searchParams
    : undefined;
}

export async function accepted(response: Response): Promise<boolean> {
  if (response.status !== 201) {
    return false;
  }
  const { request_uri: handle, expires_in: lifetime } = record(await response.json());
  return typeof handle === "string" && handle.length > 0 && typeof lifetime === "number" && lifetime > 0;
}

/**
 * An answer that decides nothing about a request: the target's rate limit, timeout, outage, or no answer at all. It is
 * neither an acceptance nor a refusal, so it can neither contradict a refusal duty nor satisfy it.
 */
export function nonDecision(response: Response): boolean {
  const { status } = response;
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

export async function publicRefusal(response: Response): Promise<boolean> {
  if (response.status !== 400 || response.headers.has("location")) {
    return false;
  }
  const result = record(await response.json());
  return (
    result.error === "invalid_authorization_details" &&
    ["access_token", "refresh_token", "code", "authorization_details", "grant_id"].every((key) => !(key in result))
  );
}

/** What each valid control and each invalid request decided, across every entry point it was sent to. */
export interface RefusalDecisions {
  readonly controlsAccepted: readonly boolean[];
  /** An invalid request any entry point accepted. */
  readonly probesAccepted: readonly boolean[];
  /** An invalid request every entry point refused as public invalidity. */
  readonly probesRefused: readonly boolean[];
  /**
   * An invalid request some entry point answered with no decision (429, 408, 5xx or no status) while every answer that
   * was a decision refused it as public invalidity.
   */
  readonly probesUnanswered: readonly boolean[];
}

export async function decideRefusals(
  controls: readonly Response[],
  probes: readonly (readonly Response[])[]
): Promise<RefusalDecisions> {
  return {
    controlsAccepted: await Promise.all(controls.map(accepted)),
    probesAccepted: await Promise.all(
      probes.map(async (responses) => (await Promise.all(responses.map((r) => accepted(r.clone())))).some(Boolean))
    ),
    probesRefused: await Promise.all(
      probes.map(async (responses) =>
        (await Promise.all(responses.map((r) => publicRefusal(r.clone())))).every(Boolean)
      )
    ),
    probesUnanswered: await Promise.all(
      probes.map(async (responses) => {
        const answers = responses.map((response) => response.clone());
        const decided = answers.filter((answer) => !nonDecision(answer));
        return decided.length < answers.length && (await Promise.all(decided.map(publicRefusal))).every(Boolean);
      })
    ),
  };
}

const numbered = (indexes: readonly number[]) => indexes.map((index) => index + 1).join(", ");

/**
 * The verdict of one refusal duty over the invalid requests at `indexes`. An accepted invalid request contradicts
 * the duty whatever the controls did. A refused valid control means a refusal cannot be attributed to the invalid
 * request, so the duty stays Not verified until the target accepts a valid control; only a record whose own duty is
 * to accept the controls (`acceptance`) fails on it. With the controls accepted, a refusal of the wrong kind fails.
 */
export function refusalOutcome(
  decisions: RefusalDecisions,
  indexes: readonly number[],
  source: string,
  acceptance = false
): AssertionOutcome {
  const acceptedProbes = indexes.filter((index) => decisions.probesAccepted[index]);
  if (acceptedProbes.length > 0) {
    return observed(
      source,
      false,
      "",
      `The AS accepted invalid request ${numbered(acceptedProbes)} (of ${decisions.probesAccepted.length}) instead of refusing it.`
    );
  }
  const refusedControls = decisions.controlsAccepted.flatMap((ok, index) => (ok ? [] : [index]));
  if (refusedControls.length > 0) {
    return acceptance
      ? observed(
          source,
          false,
          "",
          `The AS refused valid control ${numbered(refusedControls)} (of ${decisions.controlsAccepted.length}).`
        )
      : {
          outcome: "not-verified",
          missingInput: `A valid control the target accepts: the target refused valid control ${numbered(refusedControls)} (of ${decisions.controlsAccepted.length}), so a refusal of the invalid requests cannot be attributed to what makes them invalid`,
          cause: "target",
        };
  }
  const misclassified = indexes.filter(
    (index) => !(decisions.probesRefused[index] || decisions.probesUnanswered[index])
  );
  const unanswered = indexes.filter((index) => decisions.probesUnanswered[index]);
  if (misclassified.length === 0 && unanswered.length > 0) {
    return {
      outcome: "not-verified",
      missingInput: `A decision from the AS on invalid request ${numbered(unanswered)} (of ${decisions.probesUnanswered.length}): it answered with a rate limit, a timeout, a server error or no status, which neither accepts nor refuses the request`,
      cause: "target",
    };
  }
  return observed(
    source,
    misclassified.length === 0,
    "The valid controls were accepted and the selected invalid requests were refused as invalid_authorization_details.",
    `Invalid request ${numbered(misclassified)} (of ${decisions.probesRefused.length}) was not refused as invalid_authorization_details, though the valid controls were accepted.`
  );
}

export const ACCEPTANCE_INPUT = DECLARATION_ACCEPTANCE_INPUT;

type Oauth = Awaited<ReturnType<typeof oauth>>;

/** One way a client can start an authorization request that the target supports. */
export interface EntryPoint {
  readonly name: string;
  readonly viaPar: boolean;
}

/** Every entry point the target's metadata offers a client, each observed through its own transaction. */
export function entryPointsOf(client: Oauth): readonly EntryPoint[] {
  const entries = [
    ...(client.pushedRequests ? [{ name: "pushed authorization request", viaPar: true }] : []),
    ...(client.directRequests ? [{ name: "authorization request", viaPar: false }] : []),
  ];
  if (entries.length === 0) {
    throw new MissingFamilyInput(
      "RFC 8414 metadata that offers a client a way to start an authorization request: it requires pushed authorization requests and advertises no pushed_authorization_request_endpoint",
      { owner: "target" }
    );
  }
  return entries;
}

/** A request sent on one entry point, with the step that opens its owner interaction (run once, on demand). */
export interface Sent {
  readonly entry: EntryPoint;
  readonly open: () => Promise<Response>;
  /** In the shape every entry point answers with: 201 and a handle when accepted, 400 and an error when refused. */
  readonly response: Response;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function sendOn(client: Oauth, entry: EntryPoint, details: readonly unknown[]): Promise<Sent> {
  let staged: Awaited<ReturnType<Oauth["stage"]>>;
  try {
    staged = await client.stage(details, {}, entry.viaPar);
  } catch (error) {
    // A request that got no answer says nothing about the declaration; it is the target's to answer, never a verdict.
    throw error instanceof MissingFamilyInput
      ? error
      : new MissingFamilyInput(`An answer from the ${entry.name}: the request failed (${errorText(error)})`, {
          owner: "target",
          cause: error,
        });
  }
  let opened: Promise<Response> | undefined;
  return {
    entry,
    response: staged.response,
    open: () => {
      opened ??= staged.open();
      return opened;
    },
  };
}

/** What a client was told by one answer, before the owner is authenticated. */
type Resolved = "issued" | "other" | "refused" | "review" | "unanswered";
type Hop = Resolved | "accepted";

/** A throttle, timeout, gateway failure or lost connection says nothing about the request. */
const transient = (status: number) => status === 0 || status === 408 || status === 429 || status >= 500;

async function hopOf(response: Response, client: AuthorizationFamily["client"]): Promise<Hop> {
  if (transient(response.status)) {
    return "unanswered";
  }
  const location = response.headers.get("location");
  if (response.status === 302 && location !== null) {
    const callbackUrl = new URL(client.redirectUri);
    const url = URL.parse(location, callbackUrl);
    if (url === null) {
      return "other";
    }
    if (url.origin !== callbackUrl.origin || url.pathname !== callbackUrl.pathname) {
      return "review";
    }
    // An authorization code is issued only when the callback carries one: an empty `code` is no code (RFC 6749 4.1.2).
    if (url.searchParams.get("code")) {
      return "issued";
    }
    return url.searchParams.get("error") === "invalid_authorization_details" ? "refused" : "other";
  }
  if (await accepted(response.clone()).catch(() => false)) {
    return "accepted";
  }
  return (await publicRefusal(response.clone()).catch(() => false)) ? "refused" : "other";
}

/** Every answer the client got before the owner was authenticated, read as one: where the request ended. */
interface Early {
  readonly hop: Resolved;
  readonly responses: readonly Response[];
  /** What the last answer was, or why there was none. */
  readonly said: string;
}

async function earlyOf(client: AuthorizationFamily["client"], sent: Sent): Promise<Early> {
  const first = sent.entry.viaPar ? sent.response : await sent.open();
  const hop = await hopOf(first, client);
  const answered = (response: Response, read: Hop, before: readonly Response[] = []): Early => ({
    hop: read === "accepted" ? "other" : read,
    responses: [...before, response],
    said: `HTTP ${response.status}`,
  });
  if (!(sent.entry.viaPar && hop === "accepted")) {
    return answered(first, hop);
  }
  try {
    const second = await sent.open();
    return answered(second, await hopOf(second, client), [first]);
  } catch (error) {
    if (error instanceof MissingFamilyInput) {
      throw error;
    }
    return { hop: "unanswered", responses: [first], said: `no answer (${errorText(error)})` };
  }
}

/** What one entry point showed for one declaration-dependent request, judged against its own matched valid request. */
interface PairResult {
  readonly entry: EntryPoint;
  readonly responses: readonly Response[];
  readonly state:
    | { readonly kind: "deferred" }
    | { readonly detail: string; readonly kind: "fail" }
    | { readonly cause?: NotVerifiedCause; readonly kind: "undecided"; readonly missingInput: string };
}

const pair = (probe: Sent, responses: readonly Response[], state: PairResult["state"]): PairResult => ({
  entry: probe.entry,
  responses,
  state,
});

/**
 * What a refusal could be besides a declaration-dependent one. A conformant AS may refuse, in public, a request that uses a
 * capability it does not support (Core 1218, 1222), so a refusal beside an accepted matched request that does not use the
 * capability says nothing about the declaration unless the suite also saw the target accept the capability.
 */
export interface PublicCapability {
  /** The capability the probe uses and the matched request does not: `resources` selection, say. */
  readonly name: string;
  /**
   * Valid requests that use it on a stream that supports it, each sent on an entry point. Empty when the suite has no
   * independent evidence that the target supports it.
   */
  readonly witnesses: readonly Sent[];
}

/** The pair's verdict once its matched valid request was accepted into review: whether the capability the probe uses is publicly supported. */
async function capabilityUnsettled(
  client: AuthorizationFamily["client"],
  { name: entry }: EntryPoint,
  label: string,
  capability: PublicCapability
): Promise<{ readonly responses: readonly Response[]; readonly state: PairResult["state"] } | undefined> {
  const witnesses = capability.witnesses.filter(({ entry: sent }) => sent.name === entry);
  const gap = `Independent evidence that the ${entry} publicly supports ${capability.name}, so a client-visible refusal of ${label} can be attributed to the source declaration and not to a public unsupported-capability refusal (Core 1218, 1222)`;
  const responses: Response[] = [];
  for (const witness of witnesses) {
    // biome-ignore lint/performance/noAwaitInLoops: Each witness is its own request on the same entry point.
    const seen = await earlyOf(client, witness);
    responses.push(...seen.responses);
    if (seen.hop === "review") {
      return undefined;
    }
  }
  return {
    responses,
    state: {
      kind: "undecided",
      cause: witnesses.length === 0 ? "suite" : "target",
      missingInput:
        witnesses.length === 0
          ? `${gap}: the suite sent no valid request that uses it`
          : `${gap}: no valid request that uses it was accepted into owner review`,
    },
  };
}

/** Core 1222: a refusal naming the declaration, before review, beside the same request the declaration lets through. */
async function judgeRefused(
  client: AuthorizationFamily["client"],
  probe: Sent,
  control: Sent | undefined,
  mine: Early,
  label: string,
  capability: PublicCapability | undefined
): Promise<PairResult> {
  const { name } = probe.entry;
  if (!control) {
    return pair(probe, mine.responses, {
      kind: "undecided",
      missingInput: `A matched valid request for ${label} on the ${name}: none was sent`,
    });
  }
  const theirs = await earlyOf(client, control);
  const responses = [...mine.responses, ...theirs.responses];
  if (theirs.hop === "review") {
    const unsettled = capability ? await capabilityUnsettled(client, probe.entry, label, capability) : undefined;
    if (unsettled) {
      return pair(probe, [...responses, ...unsettled.responses], unsettled.state);
    }
    return pair(probe, responses, {
      kind: "fail",
      detail: `${label} was refused on the ${name} with a client-visible invalid_authorization_details before owner review, though its matched valid request, which differs only in what the source declaration makes invalid, was accepted into review on the same entry point. Core 1222 forbids a client-visible declaration-dependent validation error, and acceptance of the declaration is private owner state (Core 1214).`,
    });
  }
  const missingInput =
    theirs.hop === "unanswered"
      ? `A decision on the matched valid request of ${label} from the ${name}: it answered ${theirs.said}, which is not a decision`
      : `A matched valid request of ${label} that the ${name} accepts into owner review, to attribute the refusal to the declaration: it was ${theirs.hop === "refused" ? "refused too" : `answered ${theirs.said}`}`;
  return pair(probe, responses, { kind: "undecided", missingInput });
}

/** Core 1228: the owner approves; a code for a selection the declaration cannot support is a violation. */
async function judgeApproved(
  family: AuthorizationFamily,
  probe: Sent,
  mine: Early,
  label: string
): Promise<PairResult> {
  const { name } = probe.entry;
  try {
    const reviewed = await reviewFrom(family, mine.responses.at(-1) as Response);
    const finished = await reviewed.finish("approve", reviewed.revision);
    const responses = [...mine.responses, finished];
    const hop = await hopOf(finished, family.client);
    if (hop === "issued") {
      return pair(probe, responses, {
        kind: "fail",
        detail: `Owner review of ${label} on the ${name} issued an authorization code for a selection the source declaration cannot support (Core 1228).`,
      });
    }
    return hop === "unanswered"
      ? pair(probe, responses, {
          kind: "undecided",
          missingInput: `The owner's decision on ${label} from the ${name}: it answered HTTP ${finished.status}, which is not a decision`,
        })
      : pair(probe, responses, { kind: "deferred" });
  } catch (error) {
    if (error instanceof MissingFamilyInput) {
      return pair(probe, mine.responses, {
        kind: "undecided",
        missingInput: `Owner review of ${label} on the ${name}: ${error.message}`,
      });
    }
    throw error;
  }
}

async function judgePair(
  family: AuthorizationFamily,
  probe: Sent,
  control: Sent | undefined,
  label: string,
  capability: PublicCapability | undefined
): Promise<PairResult> {
  const { name } = probe.entry;
  const mine = await earlyOf(family.client, probe);
  switch (mine.hop) {
    case "issued":
      return pair(probe, mine.responses, {
        kind: "fail",
        detail: `${label} was answered on the ${name} with an authorization code before any owner review, for a selection the source declaration cannot support (Core 1228).`,
      });
    case "refused":
      return judgeRefused(family.client, probe, control, mine, label, capability);
    case "review":
      return judgeApproved(family, probe, mine, label);
    default:
      return pair(probe, mine.responses, {
        kind: "undecided",
        missingInput: `A decision on ${label} from the ${name}: it answered ${mine.said}, ${
          mine.hop === "unanswered" ? "which is not a decision" : "neither a refusal nor an owner interaction"
        }`,
      });
  }
}

/** What the suite concluded for one declaration-dependent request when acceptance is per owner. */
export type Deferral =
  | { readonly detail: string; readonly outcome: "fail" }
  /** Not a Pass: `observed` names the entry points that showed no violation, `undecided` why the others showed nothing. */
  | { readonly observed: readonly string[]; readonly outcome: "not-verified"; readonly undecided: readonly Gap[] };

/** What one entry point's pair left undecided, and whose to supply. */
export interface Gap {
  readonly cause: NotVerifiedCause;
  readonly missingInput: string;
}

export interface DeferralObservation {
  readonly deferral: Deferral;
  /** The exchanges that decided it: the violation's, or every one when there was none. */
  readonly responses: readonly Response[];
}

/**
 * Observe a request that only the declaration makes invalid, against a target whose declaration acceptance is per owner,
 * on every entry point it was sent to, each beside its own matched valid request on that entry point. It is a Fail only
 * for an observed violation (Core 1222, 1228): a client-visible declaration-dependent refusal before review while the
 * matched valid request was accepted into review, or a code issued for the invalid selection. Anything else, including an
 * ordinary-looking refusal in review, is not verified: the suite does not establish the privacy equivalence Core 1216,
 * 1228 and 1232 require. A probe that uses a capability its matched request does not (`capability`) is refused in public
 * legitimately when the target does not support it, so its refusal is a Fail only beside a valid request that uses it.
 */
export async function observeDeferral(
  family: AuthorizationFamily,
  probes: readonly Sent[],
  controls: readonly Sent[],
  label: string,
  capability?: PublicCapability
): Promise<DeferralObservation> {
  const pairs: PairResult[] = [];
  for (const probe of probes) {
    const control = controls.find(({ entry }) => entry.name === probe.entry.name);
    // biome-ignore lint/performance/noAwaitInLoops: Each review is its own owner transaction on the same target.
    pairs.push(await judgePair(family, probe, control, label, capability));
  }
  const failed = pairs.flatMap((each) => (each.state.kind === "fail" ? [{ ...each, detail: each.state.detail }] : []));
  if (failed.length > 0) {
    return {
      deferral: { outcome: "fail", detail: failed.map(({ detail }) => detail).join(" ") },
      responses: failed.flatMap(({ responses }) => responses),
    };
  }
  return {
    deferral: {
      outcome: "not-verified",
      observed: pairs.filter(({ state }) => state.kind === "deferred").map(({ entry }) => entry.name),
      undecided: pairs.flatMap(({ state }) =>
        state.kind === "undecided" ? [{ missingInput: state.missingInput, cause: state.cause ?? "target" }] : []
      ),
    },
    responses: pairs.flatMap(({ responses }) => responses),
  };
}

/** The acceptance a declaration-dependent record was judged under, so an owner-scoped verdict is never read as public capability evidence. */
export function acceptanceEvidence(acceptance: DeclarationAcceptance): AssertionEvidence {
  return {
    source: "Declaration acceptance",
    observation:
      acceptance.scope === "owner"
        ? `Acceptance of the declaration is per owner (${acceptance.source}). A Fail here is an observed violation of the deferral to owner review, not a finding about public capability. The suite never passes a record on that deferral.`
        : `Acceptance of the declaration is public (${acceptance.source}). A verdict here shows whether the server refuses a declaration-dependent request in public.`,
  };
}

export function withAcceptanceScope(outcome: AssertionOutcome, acceptance: DeclarationAcceptance): AssertionOutcome {
  return outcome.outcome === "pass" || outcome.outcome === "fail"
    ? { ...outcome, evidence: [...outcome.evidence, acceptanceEvidence(acceptance)] }
    : outcome;
}

/**
 * The verdict of one refusal duty over declaration-dependent requests, once acceptance is per owner: a Fail for an
 * observed violation, otherwise Not verified with the fixed reason. Never a Pass. A pair the target left undecided makes the
 * gap the target's to close; the rest is the suite's.
 */
export function deferralOutcome(
  deferrals: readonly Deferral[],
  source: string,
  acceptance: DeclarationAcceptance
): AssertionOutcome {
  const failed = deferrals.find((deferral) => deferral.outcome === "fail");
  if (failed?.outcome === "fail") {
    return withAcceptanceScope(observed(source, false, "", failed.detail), acceptance);
  }
  const unverified = deferrals.flatMap((deferral) => (deferral.outcome === "not-verified" ? [deferral] : []));
  // An entry point counts as observed only when every request of the record was.
  const entries = unverified.reduce(
    (common, { observed: names }) => common.filter((name) => names.includes(name)),
    unverified[0]?.observed ?? []
  );
  const undecided = [
    ...new Map(unverified.flatMap((deferral) => deferral.undecided).map((each) => [each.missingInput, each])).values(),
  ];
  const gap = privacyEquivalenceGap(entries);
  return {
    outcome: "not-verified",
    missingInput:
      undecided.length > 0 ? `${gap} Undecided: ${undecided.map(({ missingInput }) => missingInput).join("; ")}.` : gap,
    // The gap is the target's to close when any pair it left undecided is; otherwise only the suite can.
    cause: undecided.some(({ cause }) => cause === "target") ? "target" : "suite",
  };
}

/** One verdict from the parts that decide a record: any Fail stands, then any Not verified, else the parts' passes together. */
function combineOutcomes(parts: readonly AssertionOutcome[]): AssertionOutcome {
  const failed = parts.find((part) => part.outcome === "fail");
  if (failed) {
    return failed;
  }
  const unverified = parts.find((part) => part.outcome === "not-verified");
  if (unverified) {
    return unverified;
  }
  const [first, ...rest] = parts.flatMap((part) => (part.outcome === "pass" ? part.evidence : []));
  return first
    ? { outcome: "pass", evidence: [first, ...rest] }
    : { outcome: "not-verified", missingInput: "A decided part of this record", cause: "suite" };
}

/**
 * What a record that takes public-validation evidence only (AS-2a, Core 2515) reads when every request it has is private
 * eligibility: those requests belong to the records about owner-dependent eligibility (AS-2c, AS-2d), not to it.
 */
const NO_PUBLIC_PROBE =
  "A public probe: every request this case sends for the record is invalid only through the source declaration, whose acceptance is private owner state (Core 1214, 2515). What those requests show about private eligibility is judged by the records about owner-dependent eligibility, not by public validation";

/**
 * The verdict of one refusal duty over invalid requests, some of which only the declaration makes invalid. Requests that
 * are invalid in their own grammar are refused in public whatever owns the acceptance. A declaration-dependent request is
 * refused in public when acceptance is public, deferred to owner review when it is per owner (a Fail only for an
 * observed violation, never a Pass), and cannot be judged when the target says nothing. A record that takes public
 * evidence only (`publicOnly`) is not decided by a declaration-dependent request once acceptance is per owner.
 */
export function judgeRefusals(
  decisions: RefusalDecisions,
  indexes: readonly number[],
  source: string,
  acceptance: AuthorizationFamily["declarationAcceptance"],
  dependent: ReadonlyMap<number, DeferralObservation | undefined>,
  acceptanceDuty = false,
  publicOnly = false
): AssertionOutcome {
  const own = indexes.filter((index) => !dependent.has(index));
  const declared = indexes.filter((index) => dependent.has(index));
  const parts: AssertionOutcome[] = [];
  if (own.length > 0 || declared.length === 0) {
    parts.push(refusalOutcome(decisions, own, source, acceptanceDuty));
  }
  if (declared.length > 0) {
    if (acceptance === undefined) {
      parts.push({ outcome: "not-verified", missingInput: ACCEPTANCE_INPUT, cause: "target" });
    } else if (acceptance.scope === "public") {
      parts.push(withAcceptanceScope(refusalOutcome(decisions, declared, source, acceptanceDuty), acceptance));
    } else if (publicOnly) {
      parts.push({ outcome: "not-verified", missingInput: NO_PUBLIC_PROBE, cause: "suite" });
    } else {
      parts.push(
        deferralOutcome(
          declared.flatMap((index) => dependent.get(index)?.deferral ?? []),
          source,
          acceptance
        )
      );
    }
  }
  return combineOutcomes(parts);
}

/** A declaration-dependent invalid request (by position) and the valid control that differs from it only by that dependence. */
export interface DeclarationProbe {
  /**
   * Set when the probe uses a capability its control does not: the valid requests (by position) that use it on a stream
   * that supports it. A client-visible refusal is a Fail only beside one of them accepted into review.
   */
  readonly capability?: { readonly name: string; readonly witnesses: readonly number[] };
  readonly control: number;
  readonly probe: number;
}

export function shapeCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  controls: readonly (readonly unknown[])[],
  invalid: readonly (readonly unknown[])[],
  bindings?: Readonly<Record<string, readonly number[] | string>>,
  /** The record whose duty is to accept the valid controls: a refused control fails it, and it judges entry availability. */
  entryRequirement?: string,
  /**
   * The invalid requests only the source declaration makes invalid: Core defers them to owner review when acceptance is per
   * owner. Each names the valid control that differs from it only in what the declaration makes invalid.
   */
  declarationDependent: readonly DeclarationProbe[] = [],
  /** The records that take public-validation evidence only: a request only the declaration makes invalid never decides them under per-owner acceptance. */
  publicEvidenceOnly: readonly string[] = []
) {
  const testCase = defineAuthorizationCase(ids, slug, async (family) => {
    const client = await oauth(family);
    const entryPoints = entryPointsOf(client);
    const sendEach = (value: readonly unknown[]) =>
      Promise.all(entryPoints.map((entry) => sendOn(client, entry, value)));
    const sentControls = await Promise.all(controls.map(sendEach));
    const sentInvalid = await Promise.all(invalid.map(sendEach));
    const controlResponses = sentControls.flat().map(({ response }) => response);
    const invalidResponses = sentInvalid.map((row) => row.map(({ response }) => response));
    // A declaration-dependent request is observed through its review before the decisions read the responses' bodies.
    const acceptance = declarationDependent.length > 0 ? family.declarationAcceptance : undefined;
    const dependent = new Map<number, DeferralObservation | undefined>();
    // A probe whose only records take public evidence is never reviewed: nothing would read what its review showed.
    const reviewed = (probe: number) =>
      publicEvidenceOnly.length === 0 ||
      bindings === undefined ||
      Object.entries(bindings).some(
        ([id, binding]) => typeof binding !== "string" && binding.includes(probe) && !publicEvidenceOnly.includes(id)
      );
    for (const { probe, control, capability } of declarationDependent) {
      dependent.set(
        probe,
        acceptance?.scope === "owner" && reviewed(probe)
          ? // biome-ignore lint/performance/noAwaitInLoops: Each review is its own owner transaction on the same target.
            await observeDeferral(
              family,
              sentInvalid[probe] ?? [],
              sentControls[control] ?? [],
              `Request ${probe + 1}`,
              capability && {
                name: capability.name,
                witnesses: capability.witnesses.flatMap((index) => sentControls[index] ?? []),
              }
            )
          : undefined
      );
    }
    const deferred = (indexes: readonly number[]) => indexes.flatMap((index) => dependent.get(index)?.responses ?? []);
    const decisions = await decideRefusals(controlResponses, invalidResponses);
    if (!bindings) {
      return withExchangeEvidence(
        judgeRefusals(
          decisions,
          invalid.map((_, index) => index),
          "OAuth authorization requests",
          acceptance,
          dependent
        ),
        await exchangeEvidence(
          ...controlResponses,
          ...invalidResponses.flat(),
          ...deferred(invalid.map((_, index) => index))
        )
      );
    }
    const entries = await Promise.all(
      Object.entries(bindings).map(async ([id, binding]): Promise<[string, AssertionOutcome]> => {
        if (typeof binding === "string") {
          return [id, { outcome: "not-verified", missingInput: binding, cause: "suite" }];
        }
        return [
          id,
          withExchangeEvidence(
            judgeRefusals(
              decisions,
              binding,
              "Matched authorization request decisions",
              acceptance,
              dependent,
              id === entryRequirement,
              publicEvidenceOnly.includes(id)
            ),
            await exchangeEvidence(
              ...controlResponses,
              ...binding.flatMap((index) => invalidResponses[index] ?? []),
              ...deferred(binding)
            ),
            id === entryRequirement
          ),
        ];
      })
    );
    const byRecord = Object.fromEntries(entries);
    return { byRecord };
  });
  return bindings
    ? {
        ...testCase,
        verdict: "per-record" as const,
        unjudged: Object.fromEntries(
          Object.entries(bindings).flatMap(([id, binding]) => (typeof binding === "string" ? [[id, binding]] : []))
        ),
      }
    : testCase;
}

const DISCLOSURE_CLAUSE_BREAK = /[.!?;,<>]+/u;
const DENIES_FOLLOWING_DISCLOSURE =
  /\b(?:false that|not true that|not the case that)\b|\b(?:not|never)(?:\s+(?:really|actually|technically))?\s*$/iu;

/** Check an observed English phrase with no negation governing it. */
export function affirmsDisclosure(wording: string, phrase: RegExp): boolean {
  return wording.split(DISCLOSURE_CLAUSE_BREAK).some((clause) => {
    const match = phrase.exec(clause);
    return match !== null && !DENIES_FOLLOWING_DISCLOSURE.test(clause.slice(0, match.index));
  });
}
