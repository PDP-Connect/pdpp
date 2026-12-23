// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner's retained record of what one grant approved, read through the kit's `grantConsent` route (adapter contract
// section 6.2): the suite sends the owner's credential and the grant id, and reads the request digest, the review digest
// and the approved minimum from the product's own answer. It adds no value of its own: an answer that is not 200, names
// another grant, carries a digest that is not 64 hex digits, or holds a minimum that is not well formed reads as no
// record, and the case that needs the link stops naming it. A kit without the route gives no member.

import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";
import type { ApprovalLinkRead } from "../selection-fixture.ts";

type Minimum = NonNullable<ApprovalLinkRead["approvedMinimum"]>[number];
const MAX_BYTES = 64 * 1024;

const hex = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 512 && value.trim() === value;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function minimumOf(value: unknown): readonly Minimum[] | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > 128) return undefined;
  const output: Minimum[] = [];
  const streams = new Set<string>();
  for (const raw of value as readonly unknown[]) {
    const row = object(raw);
    if (!row) return undefined;
    const { stream, requiredFields, window } = row;
    if (!identifier(stream) || streams.has(stream)) return undefined;
    if (requiredFields !== null && (!Array.isArray(requiredFields) || requiredFields.length > 256 || !requiredFields.every(identifier))) return undefined;
    streams.add(stream);
    if (window === null) {
      output.push({ stream, requiredFields: requiredFields as readonly string[] | null, window: null });
      continue;
    }
    const bounds = object(window);
    if (!bounds) return undefined;
    const { type, since, until } = bounds;
    if ((type !== undefined && type !== "date" && type !== "date-time") || (since !== undefined && !identifier(since)) || (until !== undefined && !identifier(until))) return undefined;
    output.push({
      stream,
      requiredFields: requiredFields as readonly string[] | null,
      window: { ...(type === undefined ? {} : { type }), ...(since === undefined ? {} : { since }), ...(until === undefined ? {} : { until }) },
    });
  }
  return output;
}

/**
 * `selectionFixture.approvalLink` from the kit's `grantConsent` route. `declared` is the kit; `current` gives the run to
 * read with (for a product whose owner credential is minted afresh for each read) and is called once per read.
 */
export function approvalLinkFromKit(
  declared: KitRun,
  current: () => Promise<KitRun> = () => Promise.resolve(declared),
  /** The source the grant is for: an owner credential the product scopes to one source is minted for it, not for the default one. */
  sourceAlias?: string
): ((grantId: string) => Promise<ApprovalLinkRead | null>) | undefined {
  if (!declared.parameters.routes?.grantConsent) {
    return undefined;
  }
  return async (grantId) => {
    if (!identifier(grantId)) return null;
    const run = await current();
    const route = run.parameters.routes?.grantConsent;
    if (!route) return null;
    const { reply } = await callRoute(route, { ...baseValues(run), grantId, ...(sourceAlias !== undefined && { sourceAlias }) }, routeContext(run));
    if (reply.status !== 200 || reply.body.byteLength > MAX_BYTES) return null;
    const found = object(reply.json);
    if (!found || found.grant_id !== grantId || !hex(found.requestDigest) || !hex(found.reviewDigest)) return null;
    const approvedMinimum = minimumOf(found.approvedMinimum);
    if (approvedMinimum === undefined) return null;
    return { requestDigest: found.requestDigest, reviewDigest: found.reviewDigest, approvedMinimum };
  };
}
