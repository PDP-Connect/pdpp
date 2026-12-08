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
import { DECLARATION_ACCEPTANCE_INPUT, SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import type { Observable } from "./authorization-observable.ts";
import { describe, differences, observableOf } from "./authorization-observable.ts";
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
      probes.map(async (responses) => (await Promise.all(responses.map(publicRefusal))).every(Boolean))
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
  const misclassified = indexes.filter((index) => !decisions.probesRefused[index]);
  return observed(
    source,
    misclassified.length === 0,
    "The valid controls were accepted and the selected invalid requests were refused as invalid_authorization_details.",
    `Invalid request ${numbered(misclassified)} (of ${decisions.probesRefused.length}) was not refused as invalid_authorization_details, though the valid controls were accepted.`
  );
}

export const ACCEPTANCE_INPUT = DECLARATION_ACCEPTANCE_INPUT;

/** What one declaration-dependent request did when acceptance is per owner. */
export type Deferral =
  | { readonly outcome: "refused-in-review" }
  | { readonly outcome: "fail"; readonly detail: string }
  | { readonly outcome: "not-verified"; readonly missingInput: string };

type Oauth = Awaited<ReturnType<typeof oauth>>;

/** One way a client can start an authorization request that the target supports. */
export interface EntryPoint {
  readonly name: string;
  readonly viaPar: boolean;
}

/** Every entry point the target supports, each observed through its own transaction. */
export function entryPointsOf(client: Oauth): readonly EntryPoint[] {
  return [
    ...(client.pushedRequests ? [{ name: "pushed authorization request", viaPar: true }] : []),
    ...(client.directRequests ? [{ name: "authorization request", viaPar: false }] : []),
  ];
}

/** A request sent on one entry point, with the step that opens its owner interaction (run once, on demand). */
export interface Sent {
  readonly entry: EntryPoint;
  readonly open: () => Promise<Response>;
  /** In the shape every entry point answers with: 201 and a handle when accepted, 400 and an error when refused. */
  readonly response: Response;
}

export async function sendOn(client: Oauth, entry: EntryPoint, details: readonly unknown[]): Promise<Sent> {
  const staged = await client.stage(details, {}, entry.viaPar);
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

interface Seen {
  readonly observable: Observable;
  readonly response: Response;
}

const seen = async (response: Response): Promise<Seen> => ({ response, observable: await observableOf(response) });

/**
 * What a client sees before the owner is authenticated, in order: on a pushed request the answer to the push, then
 * the answer to the authorization request that cites it; on a plain request the answer to that request, unshaped.
 */
async function earlyAnswers(sent: Sent): Promise<{ readonly accepted: boolean; readonly steps: readonly Seen[] }> {
  if (!sent.entry.viaPar) {
    const original = await sent.open();
    return { accepted: await accepted(sent.response.clone()), steps: [await seen(original)] };
  }
  const push = await seen(sent.response);
  if (!(await accepted(sent.response.clone()))) {
    return { accepted: false, steps: [push] };
  }
  return { accepted: true, steps: [push, await seen(await sent.open())] };
}

/** The matched valid request on one entry point: what a client saw of it, and how an ordinary owner decline ended. */
export interface ControlObservation {
  readonly accepted: boolean;
  readonly decline?: Seen;
  readonly declineMissing?: string;
  readonly early: readonly Seen[];
  readonly entry: EntryPoint;
}

/**
 * Observe a valid request on one entry point through the owner's ordinary decline. It is the baseline against which a
 * declaration-dependent request on the same entry point must be indistinguishable, before review and at its refusal.
 */
export async function observeControl(family: AuthorizationFamily, sent: Sent): Promise<ControlObservation> {
  const { accepted: ok, steps } = await earlyAnswers(sent);
  if (!ok) {
    return { entry: sent.entry, accepted: false, early: steps };
  }
  try {
    const opened = steps.at(-1)?.response;
    const reviewed = await reviewFrom(family, opened as Response);
    const declined = await reviewed.finish("decline", reviewed.revision);
    return { entry: sent.entry, accepted: true, early: steps, decline: await seen(declined) };
  } catch (error) {
    if (error instanceof MissingFamilyInput) {
      return { entry: sent.entry, accepted: true, early: steps, declineMissing: error.message };
    }
    throw error;
  }
}

const gap = (entry: EntryPoint, what: string) => `${what} on the ${entry.name}`;

/** Each step's differences from the matched control's, with both exchanges quoted. */
function earlyDifference(probe: readonly Seen[], control: readonly Seen[]): string | undefined {
  const steps = Math.max(probe.length, control.length);
  for (let index = 0; index < steps; index += 1) {
    const mine = probe[index];
    const theirs = control[index];
    if (!(mine && theirs)) {
      return `the request had ${probe.length} client-visible answer(s) before review and the matched valid request ${control.length}`;
    }
    const found = differences(mine.observable, theirs.observable);
    if (found.length > 0) {
      return `${found.join("; ")}. Answer ${index + 1} of the request: ${describe(mine.observable)}. Answer ${index + 1} of the matched valid request: ${describe(theirs.observable)}`;
    }
  }
  return undefined;
}

interface Leg {
  readonly deferral: Deferral;
  readonly responses: readonly Response[];
}

const legNotVerified = (missingInput: string, responses: readonly Response[]): Leg => ({
  responses,
  deferral: { outcome: "not-verified", missingInput },
});
const legFailed = (detail: string, responses: readonly Response[]): Leg => ({
  responses,
  deferral: { outcome: "fail", detail },
});

/** What the client saw before the owner was authenticated, judged against the matched valid request's, or undefined when equal. */
async function judgeEarly(
  sent: Sent,
  early: Awaited<ReturnType<typeof earlyAnswers>>,
  baseline: ControlObservation | undefined,
  label: string
): Promise<Leg | undefined> {
  const { entry } = sent;
  const responses = early.steps.map(({ response }) => response);
  // A throttle, timeout or gateway failure says nothing about the declaration; any other answer is observable.
  if ([0, 408, 429, 502, 503, 504].includes(sent.response.status)) {
    return legNotVerified(
      `A decision on ${label}: the ${entry.name} answered HTTP ${sent.response.status}, which is not a decision`,
      responses
    );
  }
  const differs = baseline ? earlyDifference(early.steps, baseline.early) : undefined;
  if (differs !== undefined) {
    const leaked = (await publicRefusal(sent.response.clone()))
      ? "It was refused with a client-visible invalid_authorization_details, though only the declaration makes it invalid. "
      : "";
    return legFailed(
      `${label} was answered differently from the matched valid request on the ${entry.name} before owner review: ${differs}. ${leaked}Core 1216 and 1222 forbid a client-visible declaration-dependent answer, and acceptance of the declaration is private owner state (Core 1214).`,
      responses
    );
  }
  if (!early.accepted) {
    return legNotVerified(
      `A matched valid request the ${entry.name} accepts, to compare the answer to ${label} with: ${
        baseline ? "the target refused it" : "none was observed"
      }`,
      responses
    );
  }
  return undefined;
}

/** The owner's refusal of the request, judged as access_denied with no code and against an ordinary owner decline. */
function judgeRefusal(
  finished: Seen,
  baseline: ControlObservation | undefined,
  entry: EntryPoint,
  label: string,
  responses: readonly Response[]
): Leg {
  if (!baseline) {
    return legNotVerified(
      `A matched valid request the ${entry.name} accepts, to compare the refusal of ${label} with an ordinary owner decline`,
      responses
    );
  }
  if (!baseline.decline) {
    return legNotVerified(
      `An ordinary owner decline of the matched valid request, to compare the refusal of ${label} with: ${
        baseline.declineMissing ?? gap(entry, "it was not observed")
      }`,
      responses
    );
  }
  const found = differences(finished.observable, baseline.decline.observable);
  const all = [...responses, baseline.decline.response];
  return found.length > 0
    ? legFailed(
        `The refusal of ${label} on the ${entry.name} differs from an ordinary owner decline of the matched valid request: ${found.join("; ")}. Core 1228 requires the error, error_description, parameters and headers of an owner declining. Refusal: ${describe(finished.observable)}. Ordinary owner decline: ${describe(baseline.decline.observable)}.`,
        all
      )
    : { responses: all, deferral: { outcome: "refused-in-review" } };
}

async function leg(
  family: AuthorizationFamily,
  sent: Sent,
  control: ControlObservation | undefined,
  label: string
): Promise<Leg> {
  const { entry } = sent;
  const early = await earlyAnswers(sent);
  const responses = early.steps.map(({ response }) => response);
  const baseline = control?.accepted ? control : undefined;
  const judged = await judgeEarly(sent, early, baseline, label);
  if (judged) {
    return judged;
  }
  try {
    const reviewed = await reviewFrom(family, early.steps.at(-1)?.response as Response);
    const finished = await reviewed.finish("approve", reviewed.revision);
    const all = [...responses, finished];
    const query = callback(finished, family.client);
    if (!query) {
      return legNotVerified(
        `The owner's decision on ${label}: the review did not return to the client's callback (HTTP ${finished.status})`,
        all
      );
    }
    if (!(query.get("error") === "access_denied" && !query.has("code"))) {
      const ended = query.has("code")
        ? "issued an authorization code"
        : `ended with ${query.get("error") ?? "no error"}`;
      return legFailed(
        `Owner review of ${label} ${ended} instead of refusing it as access_denied. The declaration-dependent check was deferred to review and not performed there (Core 1220).`,
        all
      );
    }
    return judgeRefusal(await seen(finished), baseline, entry, label, all);
  } catch (error) {
    if (error instanceof MissingFamilyInput) {
      return legNotVerified(`Owner review of ${label} on the ${entry.name}: ${error.message}`, responses);
    }
    throw error;
  }
}

/**
 * Observe a request that only the declaration makes invalid, against a target whose declaration acceptance is per owner,
 * on every entry point it was sent to. Each transaction is driven through its own authenticated review, never through
 * another entry point's. On each, what the client sees before the owner is authenticated must equal what a matched valid
 * request on that entry point drew (Core 1216, 1222), and the owner's refusal must be an access_denied with no code that
 * equals an ordinary owner decline of that valid request (Core 1220, 1228). An entry point whose control, decline or review
 * was not observed leaves its leg Not verified; a difference on any entry point is a Fail.
 */
export async function observeDeferral(
  family: AuthorizationFamily,
  transactions: readonly Sent[],
  controls: readonly ControlObservation[],
  label: string
): Promise<Leg> {
  const legs: Leg[] = [];
  for (const transaction of transactions) {
    const control = controls.find(({ entry }) => entry.name === transaction.entry.name);
    // biome-ignore lint/performance/noAwaitInLoops: Each review is its own owner transaction on the same target.
    legs.push(await leg(family, transaction, control, label));
  }
  const responses = legs.flatMap((observation) => observation.responses);
  const decisive =
    legs.find(({ deferral }) => deferral.outcome === "fail") ??
    legs.find(({ deferral }) => deferral.outcome === "not-verified") ??
    legs[0];
  return {
    responses,
    deferral: decisive?.deferral ?? { outcome: "not-verified", missingInput: `An entry point that carried ${label}` },
  };
}

/** Every response of the matched valid requests, for the evidence a verdict cites. */
export function controlExchanges(controls: readonly ControlObservation[]): Response[] {
  return controls.flatMap(({ early, decline }) => [
    ...early.map(({ response }) => response),
    ...(decline ? [decline.response] : []),
  ]);
}

/** The acceptance a declaration-dependent record was judged under, so an owner-scoped Pass is never read as public capability evidence. */
export function acceptanceEvidence(acceptance: DeclarationAcceptance): AssertionEvidence {
  return {
    source: "Declaration acceptance",
    observation:
      acceptance.scope === "owner"
        ? `Acceptance of the declaration is per owner (${acceptance.source}). A verdict here shows how the server defers a declaration-dependent request to the owner's review, not that it refuses the request in public.`
        : `Acceptance of the declaration is public (${acceptance.source}). A verdict here shows whether the server refuses a declaration-dependent request in public.`,
  };
}

export function withAcceptanceScope(outcome: AssertionOutcome, acceptance: DeclarationAcceptance): AssertionOutcome {
  return outcome.outcome === "pass" || outcome.outcome === "fail"
    ? { ...outcome, evidence: [...outcome.evidence, acceptanceEvidence(acceptance)] }
    : outcome;
}

/**
 * The verdict of one refusal duty over declaration-dependent requests, once acceptance is per owner. `controlsAccepted`
 * says whether every valid control reached review: a refused control means no answer can be attributed to the request.
 * A Fail needs no more than the matched control its own comparison used (or an issuance in review).
 */
export function deferralOutcome(
  deferrals: readonly Deferral[],
  controlsAccepted: boolean,
  source: string,
  acceptance: DeclarationAcceptance
): AssertionOutcome {
  const failed = deferrals.find((deferral) => deferral.outcome === "fail");
  if (failed?.outcome === "fail") {
    return withAcceptanceScope(observed(source, false, "", failed.detail), acceptance);
  }
  if (!controlsAccepted) {
    return {
      outcome: "not-verified",
      missingInput:
        "A valid control the target accepts: the target refused a valid control, so an answer to the declaration-dependent requests cannot be attributed to what the declaration makes invalid",
      cause: "target",
    };
  }
  const unverified = deferrals.find((deferral) => deferral.outcome === "not-verified");
  if (unverified?.outcome === "not-verified") {
    return { outcome: "not-verified", missingInput: unverified.missingInput, cause: "target" };
  }
  return withAcceptanceScope(
    observed(
      source,
      true,
      "The valid controls reached owner review. On every entry point each declaration-dependent request was answered as the matched valid request was before review, and refused inside the owner's review as access_denied, in the form of an ordinary owner decline.",
      ""
    ),
    acceptance
  );
}

/** One verdict from the parts that decide a record: any Fail stands, then any Not verified, else the parts' passes together. */
export function combineOutcomes(parts: readonly AssertionOutcome[]): AssertionOutcome {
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
 * The verdict of one refusal duty over invalid requests, some of which only the declaration makes invalid. Requests that
 * are invalid in their own grammar are refused in public whatever owns the acceptance. A declaration-dependent request is
 * refused in public when acceptance is public, deferred to owner review when it is per owner, and cannot be judged when
 * the target says nothing.
 */
export function judgeRefusals(
  decisions: RefusalDecisions,
  indexes: readonly number[],
  source: string,
  acceptance: AuthorizationFamily["declarationAcceptance"],
  dependent: ReadonlyMap<number, Deferral | undefined>,
  acceptanceDuty = false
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
    } else {
      parts.push(
        deferralOutcome(
          declared.flatMap((index) => dependent.get(index) ?? []),
          decisions.controlsAccepted.every(Boolean),
          source,
          acceptance
        )
      );
    }
  }
  return combineOutcomes(parts);
}

export function shapeCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  controls: readonly (readonly unknown[])[],
  invalid: readonly (readonly unknown[])[],
  bindings?: Readonly<Record<string, readonly number[] | string>>,
  /** The record whose duty is to accept the valid controls: a refused control fails it, and it judges entry availability. */
  entryRequirement?: string,
  /** The invalid requests only the source declaration makes invalid: Core defers them to owner review when acceptance is per owner. */
  declarationDependent: readonly number[] = []
) {
  const testCase = defineAuthorizationCase(ids, slug, async (family) => {
    const client = await oauth(family);
    const entryPoints = entryPointsOf(client);
    if (entryPoints.length === 0) {
      throw new MissingFamilyInput("A supported OAuth authorization entry point for the selection probes", {
        owner: "target",
      });
    }
    const sendEach = (value: readonly unknown[]) =>
      Promise.all(entryPoints.map((entry) => sendOn(client, entry, value)));
    const sentControls = await Promise.all(controls.map(sendEach));
    const sentInvalid = await Promise.all(invalid.map(sendEach));
    const controlResponses = sentControls.flat().map(({ response }) => response);
    const invalidResponses = sentInvalid.map((row) => row.map(({ response }) => response));
    // A declaration-dependent request is observed through its review before the decisions read the responses' bodies.
    const acceptance = declarationDependent.length > 0 ? family.declarationAcceptance : undefined;
    const dependent = new Map<number, Deferral | undefined>();
    const reviewResponses: Response[] = [];
    // The matched valid request on each entry point is the first control, taken through the owner's ordinary decline.
    const matched =
      acceptance?.scope === "owner"
        ? await Promise.all((sentControls[0] ?? []).map((sent) => observeControl(family, sent)))
        : [];
    reviewResponses.push(...controlExchanges(matched));
    for (const index of declarationDependent) {
      const probe = invalid[index];
      if (acceptance?.scope === "owner" && probe) {
        // biome-ignore lint/performance/noAwaitInLoops: Each review is its own owner transaction on the same target.
        const observation = await observeDeferral(family, sentInvalid[index] ?? [], matched, `Request ${index + 1}`);
        dependent.set(index, observation.deferral);
        reviewResponses.push(...observation.responses);
      } else {
        dependent.set(index, undefined);
      }
    }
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
        await exchangeEvidence(...controlResponses, ...invalidResponses.flat(), ...reviewResponses)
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
              id === entryRequirement
            ),
            await exchangeEvidence(
              ...controlResponses,
              ...binding.flatMap((index) => invalidResponses[index] ?? []),
              ...(acceptance?.scope === "owner" && binding.some((index) => dependent.has(index)) ? reviewResponses : [])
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
