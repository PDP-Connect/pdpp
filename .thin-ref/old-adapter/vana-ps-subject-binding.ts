// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `resources.subjectIdForGrant`: the internal subject id the server bound to an issued grant, read from the server's
// own answers instead of a value the kit configures.
//
//  1. The owner-authenticated, co-located introspection of the grant's token (`POST /pdpp/v1/introspect`). Its answer
//     carries `subject_id` beside `grant_id` (`PdppTokenService.introspect`), and an owner reads it as the resource
//     server would.
//  2. The owner grant listing (`GET /pdpp/v1/grants`), if the entry for the grant names a subject. Today it does not;
//     the read is kept so a listing that starts to name it is used without a kit change.
//  3. A read-only query of the server's store is the last resort in the suite's contract. The kit has no handle on the
//     store and writes nothing, so it does not supply this source; with the first two silent the case is Not run
//     (`subject-id-not-observable`).
//
// The id is returned with the grant id the answer named, so the suite checks the binding before it counts the id's
// absence from client reads. Nothing here writes: both reads are GETs or the RFC 7662 lookup of a token.

import type { ResourcesFamily } from "@pdpp/conformance-suite";
import { pdppRequest } from "@pdpp/conformance-suite";

type SubjectIdForGrant = NonNullable<ResourcesFamily["subjectIdForGrant"]>;

const FORM = { "content-type": "application/x-www-form-urlencoded" } as const;

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

/** The subject an answer names: `subject_id`, or the RFC 7662 `sub`. */
const subjectOf = (answer: Readonly<Record<string, unknown>>): string | undefined =>
  text(answer.subject_id) ?? text(answer.sub);

export function vanaSubjectIdForGrant(
  base: string,
  http: typeof fetch,
  /** An owner bearer, or undefined when the server gave none. */
  ownerBearer: () => Promise<string | undefined>
): SubjectIdForGrant {
  return async (grant) => {
    const owner = await ownerBearer();
    if (owner === undefined) {
      return undefined;
    }
    const introspected = await pdppRequest(base, "/pdpp/v1/introspect", {
      method: "POST",
      token: owner,
      headers: FORM,
      body: new URLSearchParams({ token: grant.token }).toString(),
      fetch: http,
    });
    const answer = record(introspected.json);
    const fromIntrospection = subjectOf(answer);
    if (introspected.status === 200 && answer.active === true && fromIntrospection !== undefined) {
      return {
        grantId: text(answer.grant_id) ?? "",
        id: fromIntrospection,
        source: "introspection",
        evidence: "POST /pdpp/v1/introspect with the owner bearer answered 200 active with grant_id and subject_id",
      };
    }
    const listed = await pdppRequest(base, "/pdpp/v1/grants", { token: owner, fetch: http });
    const entries = listed.status === 200 ? record(listed.json).grants : undefined;
    const entry = (Array.isArray(entries) ? entries : []).map(record).find((item) => item.grant_id === grant.grantId);
    const fromListing = entry === undefined ? undefined : subjectOf(entry);
    if (entry !== undefined && fromListing !== undefined) {
      return {
        grantId: grant.grantId,
        id: fromListing,
        source: "owner-grant-listing",
        evidence: "GET /pdpp/v1/grants with the owner bearer listed this grant with a subject",
      };
    }
    return undefined;
  };
}
