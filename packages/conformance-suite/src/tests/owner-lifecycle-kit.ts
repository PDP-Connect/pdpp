// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision, request } from "../harness/http.ts";
import type { LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { OwnerHistoryFixture, OwnerLifecycleFixture } from "../harness/owner-lifecycle.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionEvidence, AssertionOutcome } from "../report/result.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import { lifecycleEndpoint, object } from "./lifecycle-case.ts";

export { iso, object, time } from "./lifecycle-case.ts";
export const DAY = 86_400_000;
export const MINUTE = 60_000;
export const list = (raw: unknown) => (Array.isArray(raw) ? raw.map(object) : []);
export const body = (reply: PdppResponse) => object(reply.json);
export const ownerRow = (reply: PdppResponse, id: string) =>
  list(body(reply).grants).find(({ grantId }) => grantId === id) ?? {};
export const answer = (reply: PdppResponse, id: string) =>
  list(body(reply).grants).find(({ grant_id }) => grant_id === id) ?? {};
export const instruction = (reply: PdppResponse, id: string) => object(answer(reply, id).erasure);
export const hasChoices = (row: Readonly<Record<string, unknown>>) =>
  Array.isArray(row.choices) &&
  row.choices.length === 2 &&
  row.choices.includes("keep") &&
  row.choices.includes("delete") &&
  row.selected === undefined;
export const status = (reply: PdppResponse, id: string, read: string, held: string) =>
  reply.status === 200 && answer(reply, id).read_state === read && answer(reply, id).held_data === held;

export function need<T>(value: T | false | null | undefined, name: string): T {
  if (value === undefined || value === false || value === null) {
    throw new MissingFamilyInput(name);
  }
  return value;
}

export const available = (reply: PdppResponse) => !isNonDecision(reply.status) && reply.status < 500;
export const successfulRead = (reply: PdppResponse) =>
  reply.status === 200 && reply.headers.get("pdpp-version") === "0.1" && Array.isArray(body(reply).data);
export const refusedRead = (reply: PdppResponse) => reply.status === 401 && !!reply.headers.get("www-authenticate");
export const decodedOwner = (reply: PdppResponse) => reply.status === 200 && Array.isArray(body(reply).grants);
export const decodedAnswer = (reply: PdppResponse) =>
  available(reply) && (Array.isArray(body(reply).grants) || typeof body(reply).error === "string");

export function observed(
  predicate: boolean,
  description: string,
  replies: readonly PdppResponse[],
  decoded = replies.every(available)
): AssertionOutcome {
  if (!decoded || replies.some((reply) => !reply.evidence)) {
    return { outcome: "not-verified", missingInput: `Captured target replies for ${description}` };
  }
  const evidence: [AssertionEvidence, ...AssertionEvidence[]] = [
    { source: "Owner lifecycle", observation: description },
    ...replies.map((reply) => ({
      source: reply.evidence.request?.url ?? "Owner lifecycle exchange",
      observation: `HTTP ${reply.status} with ${reply.json === undefined ? "no decoded JSON" : "a decoded JSON response"}.`,
    })),
  ];
  return predicate ? { outcome: "pass", evidence } : { outcome: "fail", detail: description, evidence };
}

export async function lifecycle(fixture: OwnerLifecycleFixture) {
  const discovery = await request(fixture.metadataUrl, fixture.metadataUrl);
  const endpoint = need(
    discovery.status === 200 && lifecycleEndpoint(body(discovery).pdpp_grant_lifecycle_endpoint),
    "A discovered Core lifecycle endpoint for owner-history queries and reports"
  );

  return async (
    grant: LifecycleGrantFixture,
    fields: Readonly<Record<string, string>> = {},
    token = grant.accessToken
  ) => {
    const auth = await grant.lifecycleAuthentication?.(endpoint.href, token);
    return request(fixture.metadataUrl, endpoint.href, {
      method: "POST",
      redirect: "manual",
      headers: { ...auth?.headers, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...auth?.fields, grant_id: grant.grantId, token, ...fields }).toString(),
    });
  };
}

export type Query = Awaited<ReturnType<typeof lifecycle>>;

export const issue = async (
  fixture: OwnerLifecycleFixture,
  options: Parameters<OwnerLifecycleFixture["issue"]>[0] = {}
) => need(await fixture.issue(options), "An ordinarily issued disposable OAuth grant for the owner lifecycle");

export async function recover(fixture: OwnerLifecycleFixture, grant: LifecycleGrantFixture) {
  const approve = need(fixture.recover, "Owner approval of an ordinary lifecycle recovery authorization");
  const reply = await approve(grant.clientId, [grant.grantId]);
  const token = object(reply.body).access_token;
  return need(
    reply.status === 200 && typeof token === "string" && token,
    "A recovery credential issued after owner approval"
  );
}

export function ownerCase(
  slug: string,
  records: readonly [string, ...string[]],
  run: (fixture: OwnerHistoryFixture, query: Query) => Promise<Readonly<Record<string, AssertionOutcome>>>
): FamilyCase<"tokens"> {
  return ownerFixtureCase(slug, records, (fixture, query) => {
    const ownerHistory = need(
      fixture.ownerHistory,
      "Owner action, disclosure and stored instruction readback on the target"
    );
    return run({ ...fixture, ownerHistory }, query);
  });
}

export function ownerFixtureCase(
  slug: string,
  records: readonly [string, ...string[]],
  run: (fixture: OwnerLifecycleFixture, query: Query) => Promise<Readonly<Record<string, AssertionOutcome>>>
): FamilyCase<"tokens"> {
  return {
    caseId: `${records[0]}/${slug}`,
    family: "tokens",
    requirements: requirementRecords(records),
    verdict: "per-record",
    async run(family) {
      const open = need(family.openOwnerLifecycle, "The target exposes no owner-ending and erasure-history operation.");
      const fixture = await open();
      try {
        return { byRecord: await run(fixture, await lifecycle(fixture)) };
      } finally {
        await fixture.close();
      }
    },
  };
}
