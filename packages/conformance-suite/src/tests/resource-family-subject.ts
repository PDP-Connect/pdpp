// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Compare client response values with the fixture's independently configured internal identifier.

import { needed } from "../harness/case-stop.ts";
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
    return seen.sampledOutcome("8.3-2b", "A client single-record read and a refusal of an absent record");
  }
);

export const SUBJECT_CASES: readonly FamilyCase<"resources">[] = [subjectNeverNamedOnRecordReads];
