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
import type { AssertionOutcome } from "../report/result.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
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

const SPLIT_SUFFIX = /^[a-z]$/u;

/** Case ids whose sentences the inventory records under other ids. */
const RENAMED_RECORDS: Readonly<Record<string, readonly string[]>> = {
  "5.10-2": ["5.R936-1", "5.R936-2"],
};

/**
 * Core sentence for a case id. The inventory splits some Section 9 items into one
 * record per sentence (AS-2 becomes AS-2a..AS-2d); such a case asserts all of them
 * until the family is reconciled to cite the split records directly.
 */
export function authorizationRequirement(
  id: string,
  coreLine: number,
  evidenceMethod: RequirementRecord["evidenceMethod"],
  trigger: RequirementRecord["trigger"]
): RequirementRecord {
  const exact = CORE_RECORDS.find((entry) => entry.id === id);
  const renamed = RENAMED_RECORDS[id];
  const parts = exact
    ? [exact]
    : CORE_RECORDS.filter((entry) =>
        renamed ? renamed.includes(entry.id) : entry.id.startsWith(id) && SPLIT_SUFFIX.test(entry.id.slice(id.length))
      );
  if (parts.length === 0) {
    throw new Error(`Authorization case ${id} cites no Core inventory record.`);
  }
  const section9 = id.startsWith("AS-");
  return {
    id,
    role: "authorization-server",
    coreLine,
    level: section9 ? "normative-statement" : (exact?.level ?? "must"),
    ...(section9 ? { leadInLine: 2512 } : {}),
    text: parts.map((entry) => entry.text).join(" "),
    evidenceMethod,
    trigger,
  };
}

export function defineAuthorizationCase(
  id: AuthorizationFault,
  slug: string,
  coreLine: number,
  run: FamilyCase<"authorization">["run"],
  options?: {
    readonly evidenceMethod?: RequirementRecord["evidenceMethod"];
    readonly trigger?: RequirementRecord["trigger"];
  }
): FamilyCase<"authorization"> {
  return {
    caseId: `${id}/authorization-family-${slug}`,
    family: "authorization",
    requirement: authorizationRequirement(
      id,
      coreLine,
      options?.evidenceMethod ?? "exchange",
      options?.trigger ?? { kind: "unconditional" }
    ),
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
  return {
    refresh: (token: string) =>
      post(
        "token_endpoint",
        new URLSearchParams({
          grant_type: "refresh_token",
          client_id: client.id,
          refresh_token: token,
        })
      ),
    push: (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) =>
      post("pushed_authorization_request_endpoint", fields(details, changes)),
    direct: (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) =>
      authorize(fields(details, changes)),
    follow: (requestUri: string) => authorize(new URLSearchParams({ client_id: client.id, request_uri: requestUri })),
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

export function shapeCase(
  id: AuthorizationFault,
  slug: string,
  coreLine: number,
  controls: readonly (readonly unknown[])[],
  invalid: readonly (readonly unknown[])[]
) {
  return defineAuthorizationCase(id, slug, coreLine, async (family) => {
    const client = await oauth(family);
    const positive = await Promise.all(controls.map(async (value) => accepted(await client.push(value))));
    const negative = await Promise.all(invalid.map(async (value) => publicRefusal(await client.push(value))));
    return observed(
      "OAuth pushed authorization requests",
      positive.every(Boolean) && negative.every(Boolean),
      `Accepted ${positive.length} valid selections and classified ${negative.length} invalid selections.`,
      `Unexpected PAR decisions. Valid accepted: ${positive.join(", ")}. Invalid classified: ${negative.join(", ")}.`
    );
  });
}
