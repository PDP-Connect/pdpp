// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-21a, AS-21b and Core 1477 for a target that versions each stored grant instead of its whole store. "Any persisted
// authorization state" (Core 1477) includes one stored grant: after its record leaves the supported contract, its token
// and its refresh token must stop working, the untouched grant beside it must keep working (so the refusal is about the
// changed record), and the client gets access back only through a new grant.

import { decidingRun } from "../harness/case-exchanges.ts";
import type { AuthorizationFamily, StoredGrantFault } from "../harness/families/authorization.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { issue } from "./authorization-family-grants.ts";
import { oauth, observed, record, requiredObservation, selection, text } from "./authorization-family-support.ts";
import { worst } from "./resource-family-kit.ts";

type Introspect = NonNullable<AuthorizationFamily["introspect"]>;
type StoreFault = NonNullable<NonNullable<AuthorizationFamily["controls"]>["storeGrantOutsideContract"]>;

const CHANGED: Readonly<Record<StoredGrantFault, string>> = {
  "missing-binding": "names no client, while the configuration still names it",
  "unknown-version": "has a version the target does not support",
  "unsupported-shape": "lacks a member its shape requires",
};

async function judgeOne(family: AuthorizationFamily, introspect: Introspect, change: StoreFault, example: StoredGrantFault): Promise<AssertionOutcome> {
  const client = await oauth(family);
  const untouched = await issue(family, selection());
  const candidate = await issue(family, selection({ access_mode: "continuous" }));
  const token = (issued: typeof candidate, name: string) =>
    requiredObservation(text(issued.body.access_token), reason.fixture("issued-grant-observation", name));
  const [kept, changed] = [token(untouched, "The untouched grant's access token"), token(candidate, "The changed grant's access token")];
  const grantId = requiredObservation(text(candidate.grant.grant_id), reason.fixture("issued-grant-observation", "The changed grant's id"));
  const isActive = async (value: string) => record(await introspect(value)).active;
  const before = await decidingRun(async () => [await isActive(kept), await isActive(changed)]);
  if (!before.every((active) => active === true) || untouched.grant.grant_id === grantId) {
    return { outcome: "inconclusive", reason: reason.rerun("Two separate grants, both active before the stored record of one is changed") };
  }
  await change(grantId, example);
  const keptAfter = await decidingRun(() => isActive(kept));
  const changedAfter = await decidingRun(() => isActive(changed));
  const refreshToken = text(candidate.body.refresh_token);
  const refreshed = refreshToken === undefined ? undefined : await decidingRun(() => client.refresh(refreshToken));
  const refreshedBody = refreshed && record(await refreshed.clone().json().catch(() => ({})));
  const fresh = await decidingRun(() => issue(family, selection({ access_mode: "continuous" })));
  const freshToken = text(fresh.body.access_token);
  const freshActive = freshToken === undefined ? undefined : await decidingRun(() => isActive(freshToken));
  if (changedAfter === false && keptAfter !== true) {
    return { outcome: "inconclusive", reason: reason.rerun("The untouched grant still active, so that the refusal is about the changed record") };
  }
  const honoured = changedAfter !== false || (refreshed !== undefined && (refreshed.ok || text(refreshedBody?.access_token) !== undefined));
  const newConsent = fresh.response?.status === 200 && freshActive === true && fresh.grant.grant_id !== grantId;
  return observed(
    "Two grants before and after the stored record of one was changed, then a new authorization",
    !honoured && newConsent,
    `The grant whose stored record ${CHANGED[example]} was refused at introspection${refreshed ? " and at refresh" : ""}, the untouched grant stayed active, and access came back only with a new grant.`,
    honoured
      ? `The grant whose stored record ${CHANGED[example]} was still honoured (introspection active: ${String(changedAfter)}; refresh: ${refreshed ? `HTTP ${refreshed.status}` : "not offered"}).`
      : `After the stored record was refused, the new authorization did not give a new working grant (HTTP ${fresh.response?.status ?? "none"}).`
  );
}

/** The five records, judged by stored grant. */
export async function judgeStoredGrants(family: AuthorizationFamily, introspect: Introspect, change: StoreFault) {
  const version = await judgeOne(family, introspect, change, "unknown-version");
  const shape = await judgeOne(family, introspect, change, "unsupported-shape");
  const binding = await judgeOne(family, introspect, change, "missing-binding");
  const refusal = worst(version, shape);
  return {
    byRecord: {
      "AS-21a": refusal,
      "AS-21b": worst(refusal, binding),
      "7-1477-0": refusal,
      "7-1477-1": binding,
      "7-1477-2": refusal,
    },
  };
}
