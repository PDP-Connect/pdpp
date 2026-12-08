// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import {
  body,
  decodedAnswer,
  issue,
  list,
  need,
  object,
  observed,
  ownerCase,
  refusedRead,
  status,
  successfulRead,
} from "./owner-lifecycle-kit.ts";

async function registeredClientGrants(fixture: OwnerHistoryFixture) {
  const [first, second] = need(fixture.ownerHistory.clients, "Two separate registered clients at the lifecycle issuer");
  need(first !== second, "Distinct client registrations at the lifecycle issuer");
  const a = await issue(fixture, { client: first });
  const b = await issue(fixture, { client: second });
  need(
    a.clientId === first &&
      b.clientId === second &&
      a.accessToken !== b.accessToken &&
      a.grantId !== b.grantId &&
      a.tokenRequest &&
      b.tokenRequest &&
      object(object(a.issuedGrant).client).client_id === first &&
      object(object(b.issuedGrant).client).client_id === second,
    "Separate captured OAuth grants and issued client bindings for both lifecycle clients"
  );
  return { a, b };
}

const invalidToken = ownerCase("lifecycle-refuses-each-invalid-token", ["7-1739-2"], async (fixture, query) => {
  const disable = need(fixture.ownerHistory.disableLifecycle, "The issuer's lifecycle-only token disablement control");
  const unissued = need(fixture.ownerHistory.unknownToken, "An unissued token matching the issuer's credential syntax");
  const { a, b } = await registeredClientGrants(fixture);
  const aControl = await query(a);
  const bControl = await query(b);
  need(
    status(aControl, a.grantId, "active", "permitted") && status(bControl, b.grantId, "active", "permitted"),
    "A successful lifecycle query under each token's proper client registration before the refusal probes"
  );
  const unknown = await query(b, {}, await unissued());
  const malformed = await query(b, {}, "\u0000");
  const foreign = await query(b, {}, a.accessToken);
  await disable(b.accessToken);
  const disabled = await query(b);
  const sibling = await query(a);
  const refusals = [unknown, malformed, foreign, disabled];
  return {
    "7-1739-2": observed(
      refusals.every((reply) => reply.status === 401 && body(reply).error === "invalid_token") &&
        status(sibling, a.grantId, "active", "permitted"),
      "An unknown, malformed, other-client, or disabled token receives HTTP 401 invalid_token, while the unaffected client still queries its own grant",
      [aControl, bControl, ...refusals, sibling],
      refusals.every(decodedAnswer) && decodedAnswer(sibling)
    ),
  };
});

const DELTA_SECONDS = /^\d+$/u;

function advertisedInterval(reply: PdppResponse, now: number): number {
  const value = reply.headers.get("retry-after")?.trim() ?? "";
  return DELTA_SECONDS.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
}

const queryQuota = ownerCase(
  "lifecycle-query-quota-admits-one-per-client-and-grant",
  ["7.21-21b"],
  async (fixture, query) => {
    const enable = need(fixture.ownerHistory.enableQueryLimit, "A clocked quota on the target's lifecycle operation");
    const { a, b } = await registeredClientGrants(fixture);
    const anotherA = await issue(fixture, { client: a.clientId });
    const anotherB = await issue(fixture, { client: b.clientId });
    need(
      new Set([a.grantId, b.grantId, anotherA.grantId, anotherB.grantId]).size === 4 &&
        anotherA.clientId === a.clientId &&
        anotherB.clientId === b.clientId &&
        object(object(anotherA.issuedGrant).client).client_id === a.clientId &&
        object(object(anotherB.issuedGrant).client).client_id === b.clientId,
      "Two independently issued grants bound to each of two clients"
    );
    const aBefore = await query(a);
    const bBefore = await query(b);
    const anotherABefore = await query(anotherA);
    const anotherBBefore = await query(anotherB);
    need(
      status(aBefore, a.grantId, "active", "permitted") &&
        status(bBefore, b.grantId, "active", "permitted") &&
        status(anotherABefore, anotherA.grantId, "active", "permitted") &&
        status(anotherBBefore, anotherB.grantId, "active", "permitted"),
      "A successful query for every client and grant before applying the quota"
    );
    await enable();
    const start = fixture.now();
    const aFirst = await query(a);
    const aLimited = await query(a);
    const interval = advertisedInterval(aLimited, start);
    need(
      aLimited.evidence && aLimited.status === 429 && Number.isFinite(interval) && interval >= 1000,
      "An observed HTTP 429 declaring a positive lifecycle retry interval"
    );
    const bFirst = await query(b);
    const anotherAFirst = await query(anotherA);
    const anotherBFirst = await query(anotherB);
    const bLimited = await query(b);
    need(fixture.now() < start + interval, "First queries on the other grants within the original retry interval");
    await fixture.advanceTo(start + interval + 1);
    const aNext = await query(a);
    const bNext = await query(b);
    const anotherANext = await query(anotherA);
    const anotherBNext = await query(anotherB);

    const admitted = [
      [aFirst, a],
      [anotherAFirst, anotherA],
      [bFirst, b],
      [anotherBFirst, anotherB],
      [aNext, a],
      [anotherANext, anotherA],
      [bNext, b],
      [anotherBNext, anotherB],
    ] as const;
    return {
      "7.21-21b": observed(
        admitted.every(([reply, grant]) => status(reply, grant.grantId, "active", "permitted")),
        "After an observed HTTP 429, each client can still query its other grants within the retry interval and can query each grant again in the next interval",
        [aLimited, bLimited, ...admitted.map(([reply]) => reply)],
        admitted.every(([reply]) => reply.status === 429 || decodedAnswer(reply))
      ),
    };
  }
);

const recoveryRead = ownerCase("inactive-recovery-credential-cannot-read", ["7.22-9b"], async (fixture) => {
  const capture = need(
    fixture.ownerHistory.introspect,
    "A captured introspection decision for the issued recovery bearer"
  );
  const approve = need(fixture.recover, "An ordinary lifecycle recovery token exchange");
  const grant = await issue(fixture);
  const control = await fixture.ownerHistory.read(grant);
  need(
    successfulRead(control) && list(body(control).data).length > 0,
    "An ordinary Core read that discloses a record under the original grant"
  );
  const approval = await approve(grant.clientId, [grant.grantId]);
  const response = object(approval.body);
  const details = list(response.authorization_details);
  const [detail] = details;
  const ids = detail?.grant_ids;
  const token = need(
    approval.request &&
      approval.status === 200 &&
      details.length === 1 &&
      detail?.type === LIFECYCLE_RECOVERY &&
      Array.isArray(ids) &&
      ids.length === 1 &&
      ids[0] === grant.grantId &&
      typeof response.access_token === "string" &&
      response.access_token !== grant.accessToken &&
      response.access_token,
    "A captured issued lifecycle-only credential scoped to the control grant"
  );
  const introspection = await capture(token);
  const recoveredRead = await fixture.ownerHistory.read({ ...grant, accessToken: token });
  const unchanged = await fixture.ownerHistory.read(grant);
  const inactive = introspection.status === 200 && body(introspection).active === false;
  return {
    "7.22-9b": observed(
      refusedRead(recoveredRead) &&
        object(body(recoveredRead).error).code === "authentication_error" &&
        successfulRead(unchanged),
      "The resource read refused the exact recovery credential reported inactive by introspection, and the ordinary credential still read records",
      [control, introspection, recoveredRead, unchanged],
      inactive && (refusedRead(recoveredRead) || successfulRead(recoveredRead)) && successfulRead(unchanged)
    ),
  };
});

export const OWNER_LIFECYCLE_AUTHORITY_CASES = [invalidToken, queryQuota, recoveryRead];
