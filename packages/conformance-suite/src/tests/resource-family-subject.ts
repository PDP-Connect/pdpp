// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Compare client response values with the fixture's independently configured internal identifier.

import { CaseStop, isStop, needed, stop } from "../harness/case-stop.ts";
import type { ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision, request } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { discoverIntrospectionEndpoint } from "./authorization-server.ts";
import { protectedResourceMetadataUrl } from "./resource-family-access.ts";
import { defineCase, grantOf, Observation, object, servedHandle } from "./resource-family-kit.ts";

// Letter case does not make a different identifier: a checksummed hex address is the same address as its lowercase form.
// Fold ASCII A-Z only: Unicode lowercasing is context-sensitive (final sigma), so it could hide an exact leak.
// The exact match is checked too, so this can only widen what counts as a leak.
function asciiFold(text: string): string {
  return text.replace(/[A-Z]/gu, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
}

export function mentions(haystack: string, internalId: string): boolean {
  return haystack.includes(internalId) || asciiFold(haystack).includes(asciiFold(internalId));
}

function containsSubject(value: unknown, internalId: string): boolean {
  if (typeof value === "string") {
    return mentions(value, internalId);
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  return Object.entries(value).some(
    ([key, member]) => mentions(key, internalId) || containsSubject(member, internalId)
  );
}

function sameSubject(value: unknown, internalId: string): boolean {
  return typeof value === "string" && asciiFold(value) === asciiFold(internalId);
}

/**
 * The RS-to-AS introspection calls the target captured, or none when it does not capture them: a missing capture control
 * only rules out this witness, and the authorization server's own introspection answer can still supply one.
 */
function capturedCalls(family: ResourcesFamily) {
  try {
    return family.introspection?.calls() ?? [];
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.reason.code.startsWith("control:")) {
      return [];
    }
    throw error;
  }
}

/**
 * The RS-to-AS introspection calls the target captured since `from` include an authenticated client answer for this
 * grant naming the subject. A call for another grant witnesses nothing about this bearer.
 */
function capturedWitness(family: ResourcesFamily, from: number, grantId: string, internalId: string): boolean {
  return capturedCalls(family)
    .slice(from)
    .some(
      (call) =>
        call.active &&
        call.kind === "client" &&
        call.authenticated !== false &&
        call.context?.grantId === grantId &&
        sameSubject(call.context.subject, internalId)
    );
}

/** What the authorization server's introspection route showed: a witness, no witness, or no decision (unanswered). */
type RouteWitness = "witness" | "none" | "undecided";

/**
 * The authorization server's own RFC 7662 answer for the client bearer, authenticated with the owner bearer, names the
 * subject. Only an issuer in the independently configured inventory is asked, so the bearers never go to an origin
 * the configuration did not name. An unanswered or interrupted exchange decides nothing.
 */
async function introspectedWitness(family: ResourcesFamily, token: string, internalId: string): Promise<RouteWitness> {
  const inventory = family.authorizationServerInventory;
  if (!(family.ownerToken && Array.isArray(inventory))) {
    return "none";
  }
  try {
    const metadata = await request(family.queryBase, protectedResourceMetadataUrl(family.resource));
    if (isNonDecision(metadata.status)) {
      return "undecided";
    }
    const issuers = object(metadata.json).authorization_servers;
    const issuer =
      metadata.status === 200 && Array.isArray(issuers)
        ? issuers.find((entry): entry is string => typeof entry === "string" && inventory.includes(entry))
        : undefined;
    const endpoint = issuer === undefined ? null : await discoverIntrospectionEndpoint(issuer);
    if (!endpoint) {
      return "none";
    }
    const reply = await request(family.queryBase, endpoint, {
      method: "POST",
      token: family.ownerToken,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
    if (isNonDecision(reply.status)) {
      return "undecided";
    }
    const body = object(reply.json);
    return reply.status === 200 && body.active === true && sameSubject(body.subject_id, internalId)
      ? "witness"
      : "none";
  } catch (error) {
    if (isStop(error)) {
      throw error;
    }
    return "undecided";
  }
}

/** How many RS-to-AS introspection calls the target had captured before a case's reads. */
export function introspectionMark(family: ResourcesFamily): number {
  return capturedCalls(family).length;
}

/**
 * Positive control for an absence judgement: a product answer shows the resource server holds the configured identifier
 * for this client bearer, either in the RS-to-AS introspection calls captured during the case or in the authorization
 * server's own introspection of the bearer (authenticated with the owner bearer). Without one, an RS that never received
 * the identifier would pass vacuously, so the case does not run. A disclosure already observed is a failure without it.
 */
export async function requireSubjectWitness(
  family: ResourcesFamily,
  seen: Observation,
  grant: ResourceGrant,
  internalId: string,
  mark: number
): Promise<void> {
  if (seen.failed || seen.undecided) {
    return;
  }
  if (capturedWitness(family, mark, grant.grantId, internalId)) {
    seen.expect(true, "The resource server's own introspection of the client bearer received the identifier.", "");
    return;
  }
  const routed = await introspectedWitness(family, grant.token, internalId);
  if (routed === "witness") {
    seen.expect(true, "The authorization server's introspection of the client bearer names the identifier.", "");
    return;
  }
  if (routed === "undecided") {
    seen.unresolved("the authorization server's introspection answer for the client bearer");
    return;
  }
  throw stop.fixture(
    "product-shows-rs-holds-subject-identifier",
    "A product answer showing the resource server holds the configured identifier for the client bearer (its introspection of that bearer), so the identifier's absence from client responses is not vacuous"
  );
}

export function observeSubjectPrivacy(seen: Observation, label: string, response: PdppResponse, internalId: string) {
  const leaked =
    containsSubject(response.json ?? response.text, internalId) ||
    [...response.headers].some(([key, value]) => mentions(key, internalId) || mentions(value, internalId));
  seen.expectResponse(
    response,
    !leaked,
    `The ${label} did not disclose the independent private identifier.`,
    `The ${label} exposed the private identifier from authorization introspection.`,
    `a response to the ${label}`
  );
}

const subjectNeverNamedOnRecordReads = defineCase(
  "internal-subject-id-absent-from-record-reads-and-refusals",
  ["8.3-2b", "8.L1997b"],
  async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const internalId = needed(
      family.fixture.internalSubjectId || undefined,
      reason.fixture(
        "independently-configured-private-subject-identifier",
        "The independently configured private subject identifier"
      )
    );
    const seen = new Observation("Client record reads", true);
    const mark = introspectionMark(family);
    const grant = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const { token } = grant;
    const read = async (id: string) => {
      const path = `/streams/${names.primary}/records/${id}`;
      const bare = await seen.get(family, path, { token });
      observeSubjectPrivacy(seen, "record read without an instance selector", bare, internalId);
      if (bare.status !== 400) {
        return bare;
      }
      const selected = await seen.get(family, path, {
        token,
        query: { instance_id: servedHandle(grant, instances.first) },
      });
      observeSubjectPrivacy(seen, "record read with an instance selector", selected, internalId);
      return selected;
    };
    const present = await read(records.shared);
    const missing = await read(records.absent);
    if (present.status !== 200 || object(object(present.json).data).id !== records.shared) {
      seen.unresolved("a successful read of the independently arranged record");
    }
    if (isNonDecision(missing.status) || missing.status < 400 || missing.json === undefined) {
      seen.unresolved("a captured refusal of the independently arranged absent record");
    }
    await requireSubjectWitness(family, seen, grant, internalId, mark);
    return seen.sampledOutcome("8.3-2b", "A client single-record read and a refusal of an absent record");
  }
);

export const SUBJECT_CASES: readonly FamilyCase<"resources">[] = [subjectNeverNamedOnRecordReads];
