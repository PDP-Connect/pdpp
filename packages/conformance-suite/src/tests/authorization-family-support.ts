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
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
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

export function shapeCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  controls: readonly (readonly unknown[])[],
  invalid: readonly (readonly unknown[])[],
  bindings?: Readonly<Record<string, readonly number[] | string>>,
  /** The record whose duty is to accept the valid controls: a refused control fails it, and it judges entry availability. */
  entryRequirement?: string
) {
  const testCase = defineAuthorizationCase(ids, slug, async (family) => {
    const client = await oauth(family);
    const entriesSupported = [
      ...(client.pushedRequests ? [client.push] : []),
      ...(client.directRequests
        ? [(value: readonly unknown[]) => client.stage(value, {}, false).then(({ response }) => response)]
        : []),
    ];
    if (entriesSupported.length === 0) {
      throw new MissingFamilyInput("A supported OAuth authorization entry point for the selection probes", {
        owner: "target",
      });
    }
    const sendEach = (value: readonly unknown[]) => Promise.all(entriesSupported.map((send) => send(value)));
    const controlResponses = (await Promise.all(controls.map(sendEach))).flat();
    const invalidResponses = await Promise.all(invalid.map(sendEach));
    const decisions = await decideRefusals(controlResponses, invalidResponses);
    if (!bindings) {
      return withExchangeEvidence(
        refusalOutcome(
          decisions,
          invalid.map((_, index) => index),
          "OAuth authorization requests"
        ),
        await exchangeEvidence(...controlResponses, ...invalidResponses.flat())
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
            refusalOutcome(decisions, binding, "Matched authorization request decisions", id === entryRequirement),
            await exchangeEvidence(...controlResponses, ...binding.flatMap((index) => invalidResponses[index] ?? [])),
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
