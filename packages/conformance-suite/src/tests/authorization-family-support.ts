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
interface CapturedAuthorizationExchange extends AssertionEvidence {
  readonly decisive: boolean;
}

const exchanges = new WeakMap<Response, Promise<CapturedAuthorizationExchange>>();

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
  client: AuthorizationFamily["client"]
): Response {
  const source = method ? `OAuth ${route} endpoint (${method})` : "Authenticated owner decision response";
  const facts = [`HTTP ${response.status}`, ...redirectFacts(response, client)];
  const body = route === "owner decision" ? Promise.resolve([]) : jsonFacts(response);
  exchanges.set(
    response,
    body.then((decoded) => ({
      source,
      observation: [...facts, ...decoded].join("; "),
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
        }
    )
  );
}

export function withExchangeEvidence(
  verdict: AssertionOutcome,
  evidence: readonly CapturedAuthorizationExchange[]
): AssertionOutcome {
  if (verdict.outcome !== "pass" && verdict.outcome !== "fail") {
    return verdict;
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
    throw new MissingFamilyInput("Authorization Server metadata response");
  }
  return record(await response.json());
}

/** Core §§6.9 and 9 (lines 1144, 1146, 1166 and 2660): an empty observed inventory
 * cannot supply a registered processing permission. An adapter's claim alone is not evidence.
 */
export function withProcessingApplicability(
  testCase: FamilyCase<"authorization">,
  ids: readonly string[]
): FamilyCase<"authorization"> {
  const selected = new Set(ids);
  const reasons = testCase.unjudged ?? {};
  const remaining = Object.fromEntries(Object.entries(reasons).filter(([id]) => !selected.has(id)));
  return {
    ...testCase,
    unjudged: remaining,
    verdict: "per-record",
    async run(family) {
      const result = await testCase.run(family);
      if (!("byRecord" in result)) {
        return result;
      }
      const byRecord = { ...result.byRecord };
      let noPermission: string | undefined;
      if (family.processingPermission === undefined) {
        try {
          const metadata = await discovery(family);
          const inventory = metadata.pdpp_processing_permissions_supported;
          if (
            typeof metadata.issuer === "string" &&
            URL.canParse(metadata.issuer) &&
            (inventory === undefined || (Array.isArray(inventory) && inventory.length === 0))
          ) {
            noPermission = inventory === undefined ? "absent" : "an empty array";
          }
        } catch {
          // Missing metadata must not erase the results of the ordinary approval/review exchange.
        }
      }
      for (const { id, trigger } of testCase.requirements) {
        const prior = byRecord[id];
        if (!selected.has(id) || (prior && prior.outcome !== "not-verified")) {
          continue;
        }
        byRecord[id] =
          noPermission && trigger.kind !== "unconditional"
            ? {
                outcome: "not-applicable",
                condition: { coreLine: trigger.coreLine, condition: trigger.condition },
                evidence: [
                  {
                    source: "RFC 8414 authorization-server metadata (GET, HTTP 200); locked Core lines 1144, 1146, 1166 and 2660",
                    observation: `The processing-permission advertisement is ${noPermission}; Core says this means none are supported. The AI training identifier is reserved until public registration.`,
                  },
                ],
              }
            : (prior ?? {
                outcome: "not-verified",
                cause: "target",
                missingInput: reasons[id] ?? "Verified metadata and a supported, publicly registered processing profile.",
              });
      }
      return { byRecord };
    },
  };
}

export async function oauth(family: AuthorizationFamily, client = family.client) {
  const metadata = await discovery(family);
  function endpoint(name: string) {
    const address = metadata[name];
    if (typeof address !== "string") {
      throw new MissingFamilyInput(`RFC 8414 ${name}`);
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
      client
    );
  };
  const push = (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) =>
    post("pushed_authorization_request_endpoint", fields(details, changes));
  const direct = (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) =>
    authorize(fields(details, changes));
  const follow = (requestUri: string) =>
    authorize(new URLSearchParams({ client_id: client.id, request_uri: requestUri }));
  /**
   * Starts an authorization request the way the target advertises. Core makes PAR a SHOULD
   * (Section 10, "Grant integrity"), so a target without a pushed endpoint is started through
   * its authorization endpoint (RFC 6749 Section 3.1 with RFC 9396 `authorization_details`).
   * `response` has the pushed-request shape either way (201 with a request URI when the request
   * is accepted, 400 `{ error }` when it is refused), so one set of decision checks reads both.
   */
  const stage = async (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) => {
    if (advertisesPar) {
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
    return Response.json(
      { error, ...(url.searchParams.has("code") ? { code: url.searchParams.get("code") } : {}) },
      { status: 400 }
    );
  }
  return Response.json({ request_uri: "direct-authorization-request", expires_in: 1 }, { status: 201 });
}

export function input<T>(value: T | null | undefined | false, name: string): T {
  if (value === undefined || value === null || value === false) {
    throw new MissingFamilyInput(name);
  }
  return value;
}

export function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length ? value : undefined;
}

export async function reviewFrom(family: AuthorizationFamily, response: Response, choice?: AuthorizationOwnerChoice) {
  const review = input(family.review, "Authenticated owner review control");
  const location = input(response.headers.get("location"), "Owner interaction location");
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

export function shapeCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  controls: readonly (readonly unknown[])[],
  invalid: readonly (readonly unknown[])[],
  bindings?: Readonly<Record<string, readonly number[] | string>>
) {
  const testCase = defineAuthorizationCase(ids, slug, async (family) => {
    const client = await oauth(family);
    const controlResponses = await Promise.all(controls.map((value) => client.submit(value)));
    const invalidResponses = await Promise.all(invalid.map((value) => client.submit(value)));
    const positive = await Promise.all(controlResponses.map(accepted));
    const negative = await Promise.all(invalidResponses.map(publicRefusal));
    const verdict = observed(
      "OAuth pushed authorization requests",
      positive.every(Boolean) && negative.every(Boolean),
      `Accepted ${positive.length} valid selections and classified ${negative.length} invalid selections.`,
      `Unexpected PAR decisions. Valid accepted: ${positive.join(", ")}. Invalid classified: ${negative.join(", ")}.`
    );
    if (!bindings) {
      return withExchangeEvidence(verdict, await exchangeEvidence(...controlResponses, ...invalidResponses));
    }
    const entries = await Promise.all(
      Object.entries(bindings).map(async ([id, binding]): Promise<[string, AssertionOutcome]> => {
        if (typeof binding === "string") {
          return [id, { outcome: "not-verified", missingInput: binding, cause: "suite" }];
        }
        const ok = positive.every(Boolean) && binding.every((index) => negative[index]);
        const boundVerdict = observed(
          "Matched authorization request decisions",
          ok,
          "The valid controls were accepted and the selected invalid requests were refused.",
          "A valid control was refused or a selected invalid request was not classified as public invalidity."
        );
        return [
          id,
          withExchangeEvidence(
            boundVerdict,
            await exchangeEvidence(...controlResponses, ...binding.map((index) => invalidResponses[index]))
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
