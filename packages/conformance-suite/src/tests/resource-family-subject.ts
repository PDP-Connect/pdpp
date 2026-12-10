// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Compare client response values with the fixture's independently configured internal identifier.

import { CaseStop, needed, stop } from "../harness/case-stop.ts";
import type { ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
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
 * The RS-to-AS introspection calls the target captured, or undefined when it does not capture them. A missing capture
 * control leaves no witness, so the case reaches the named positive-control need.
 */
function capturedCalls(family: ResourcesFamily) {
  try {
    return family.introspection?.calls();
  } catch (error) {
    if (error instanceof CaseStop && error.outcome.reason.code.startsWith("control:")) {
      return;
    }
    throw error;
  }
}

/**
 * The RS-to-AS introspection calls the target captured since `from` include an authenticated client answer for this
 * grant naming the subject. A call for another grant witnesses nothing about this bearer.
 */
function capturedWitness(
  family: ResourcesFamily,
  from: number | undefined,
  grantId: string,
  internalId: string
): boolean {
  // Capture unavailable when the case began: no window, so a call made before the case can never count.
  if (from === undefined) {
    return false;
  }
  return (capturedCalls(family) ?? [])
    .slice(from)
    .some(
      (call) =>
        call.active &&
        call.kind === "client" &&
        call.authenticated === true &&
        call.context?.grantId === grantId &&
        sameSubject(call.context.subject, internalId)
    );
}

/** How many RS-to-AS introspection calls the target had captured before a case's reads; undefined without capture. */
export function introspectionMark(family: ResourcesFamily): number | undefined {
  return capturedCalls(family)?.length;
}

/**
 * Positive control for an absence judgement: the resource server's own authenticated introspection of this client
 * bearer, captured during the case, received the configured identifier. An authorization server's answer alone does not
 * show the resource server received it. Without the witness an RS that never received the identifier would pass
 * vacuously, so the case does not run. A disclosure already observed fails without it; an unanswered read stays
 * inconclusive.
 */
export function requireSubjectWitness(
  family: ResourcesFamily,
  seen: Observation,
  grant: ResourceGrant,
  internalId: string,
  mark: number | undefined
): void {
  if (seen.failed || seen.undecided) {
    return;
  }
  if (capturedWitness(family, mark, grant.grantId, internalId)) {
    seen.expect(true, "The resource server's own introspection of the client bearer received the identifier.", "");
    return;
  }
  throw stop.fixture(
    "product-shows-rs-holds-subject-identifier",
    "A captured, authenticated introspection by the resource server of the client bearer for this grant that received the configured identifier, so the identifier's absence from client responses is not vacuous"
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
    requireSubjectWitness(family, seen, grant, internalId, mark);
    return seen.sampledOutcome("8.3-2b", "A client single-record read and a refusal of an absent record");
  }
);

export const SUBJECT_CASES: readonly FamilyCase<"resources">[] = [subjectNeverNamedOnRecordReads];
