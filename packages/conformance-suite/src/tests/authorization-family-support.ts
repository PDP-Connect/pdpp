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
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import type { AssertionOutcome } from "../report/result.ts";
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

export const record = (value: unknown): Detail => object(value) ?? {};

export async function discovery(family: AuthorizationFamily) {
  const response = await family.request(new Request(family.metadataUrl));
  if (response.status !== 200) {
    throw new MissingFamilyInput("Authorization Server metadata response");
  }
  return record(await response.json());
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
  const post = (name: string, body: URLSearchParams) =>
    family.request(
      new Request(endpoint(name), {
        method: "POST",
        body,
        redirect: "manual",
      })
    );
  const authorize = (query: URLSearchParams) => {
    const location = endpoint("authorization_endpoint");
    location.search = query.toString();
    return family.request(new Request(location, { redirect: "manual" }));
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
    return { response: pushedShape(response, client), open: async () => response };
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
  return input(await review(location, choice), "Authenticated owner review observation");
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

const shapeMissing = "A decoded response for each valid and invalid pushed authorization request";

async function shapeDecision(response: Response | undefined) {
  if (!response) {
    return { decision: "non-decision" as const, missingInput: shapeMissing };
  }
  const body = record(await response.json().catch(() => undefined));
  return decodeWireDecision(
    { status: response.status, body },
    {
      accepted: ({ status }) =>
        status === 201 &&
        typeof body.request_uri === "string" &&
        body.request_uri.length > 0 &&
        typeof body.expires_in === "number" &&
        Number.isFinite(body.expires_in) &&
        body.expires_in > 0
          ? true
          : undefined,
      refused: ({ status }) =>
        status === 400 &&
        !response.headers.has("location") &&
        body.error === "invalid_authorization_details" &&
        ["access_token", "refresh_token", "code", "authorization_details", "grant_id"].every((key) => !(key in body))
          ? "invalid_authorization_details"
          : undefined,
    },
    shapeMissing
  );
}

async function judgeAuthorizationShapes(
  controls: readonly (Response | undefined)[],
  invalid: readonly (Response | undefined)[]
): Promise<AssertionOutcome> {
  const source = "OAuth pushed authorization requests";
  const [positive, negative] = await Promise.all([
    Promise.all(controls.map(shapeDecision)),
    Promise.all(invalid.map(shapeDecision)),
  ]);
  if (negative.some(({ decision }) => decision === "accepted")) {
    return observed(source, false, "", "A malformed selection received a decoded pushed authorization acceptance.");
  }
  if (positive.some(({ decision }) => decision === "refused")) {
    return observed(source, false, "", "A valid selection received a decoded invalid-authorization-details refusal.");
  }
  if (
    !(
      positive.every(({ decision }) => decision === "accepted") &&
      negative.every(({ decision }) => decision === "refused")
    )
  ) {
    return { outcome: "not-verified", missingInput: shapeMissing, cause: "target" };
  }
  return observed(source, true, "Valid selections were accepted and invalid selections were refused.", "");
}

export function shapeCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  controls: readonly (readonly unknown[])[],
  invalid: readonly (readonly unknown[])[]
) {
  return defineAuthorizationCase(ids, slug, async (family) => {
    const client = await oauth(family);
    const submit = (value: readonly unknown[]) => client.submit(value).catch(() => undefined);
    const [positive, negative] = await Promise.all([
      Promise.all(controls.map(submit)),
      Promise.all(invalid.map(submit)),
    ]);
    return judgeAuthorizationShapes(positive, negative);
  });
}
