// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The field allowlist an authorization server RESOLVED for a stream.
//
// Core Section 7 ("Note on `fields`"): schema-required fields are always added
// to the resolved set regardless of the requested list, so a conformant AS may
// legitimately widen a narrow request. An oracle that judges the resource
// server against the REQUEST would report that widening as a leak. Judging
// against `IssuedGrant.streams` is no better on adapters that cannot read the
// grant back, because that field then echoes the request.
//
// So the allowlist is read only from a source that states what the AS froze:
// the grant body the approval returned, or failing that the introspection
// response the resource server itself enforces from. When neither is
// observable the allowlist is unknown, and the caller must Not verified.

import type { GrantRequest, IssuedGrant, TargetAdapter } from "../harness/adapter.ts";
import { frozenWindowMatches } from "../harness/grant-readback.ts";
import { arrange } from "../harness/runner.ts";
import type { ConsentTimeFormat } from "../source/consent-time.ts";
import { introspectByAnyRoute } from "./authorization-server.ts";
import { object } from "./record-wire.ts";

function fieldsOf(rows: unknown, streamName: string): readonly string[] | undefined {
  // Two rows for one stream leave the frozen allowlist ambiguous; neither can be preferred.
  const named = Array.isArray(rows) ? rows.filter((row) => object(row)?.name === streamName) : [];
  const fields = named.length === 1 ? object(named[0])?.fields : undefined;
  return Array.isArray(fields) && fields.every((f) => typeof f === "string") ? (fields as string[]) : undefined;
}

/** The resolved field allowlist for `streamName`, or undefined when it is not observable. */
export async function resolvedFieldAllowlist(
  adapter: TargetAdapter,
  grant: IssuedGrant,
  streamName: string
): Promise<readonly string[] | undefined> {
  // An approval body counts only for this grant: another grant's body would state another allowlist.
  const raw = object(grant.rawGrant);
  const fromGrant = raw?.grant_id === grant.grantId ? fieldsOf(raw.streams, streamName) : undefined;
  if (fromGrant) {
    return fromGrant;
  }
  const introspected = await arrange("introspection (prerequisite)", () =>
    introspectByAnyRoute(adapter, grant.accessToken)
  );
  const body = object(introspected?.json);
  const details = body?.authorization_details;
  if (
    introspected?.status !== 200 ||
    body?.active !== true ||
    body.pdpp_token_kind !== "client" ||
    !Array.isArray(details)
  ) {
    return;
  }
  const matching = details.filter((entry) => {
    const detail = object(entry);
    return detail?.type === "https://pdpp.dev/data-access" && object(detail.grant)?.grant_id === grant.grantId;
  });
  return matching.length === 1 ? fieldsOf(object(object(matching[0])?.grant)?.streams, streamName) : undefined;
}

/** A time case must establish the issued constraint before using any RS result. */
export async function observedFrozenWindow(
  adapter: TargetAdapter,
  grant: IssuedGrant,
  streamName: string,
  format: ConsentTimeFormat,
  expected: NonNullable<GrantRequest["timeConstraint"]>
): Promise<boolean> {
  if (grant.rawGrant !== undefined) {
    return frozenWindowMatches(grant.rawGrant, grant.grantId, streamName, format, expected);
  }
  const introspected = await arrange("introspection (frozen time constraint)", () =>
    introspectByAnyRoute(adapter, grant.accessToken)
  );
  const body = object(introspected?.json);
  const details = body?.authorization_details;
  if (
    introspected?.status !== 200 ||
    body?.active !== true ||
    body.pdpp_token_kind !== "client" ||
    !Array.isArray(details)
  ) {
    return false;
  }
  const grants = details.flatMap((value: unknown) => {
    const detail = object(value);
    const issued = object(detail?.grant);
    return detail?.type === "https://pdpp.dev/data-access" && issued?.grant_id === grant.grantId ? [issued] : [];
  });
  return grants.length === 1 && frozenWindowMatches(grants[0], grant.grantId, streamName, format, expected);
}
