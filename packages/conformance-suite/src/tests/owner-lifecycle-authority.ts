// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { redactCredentials } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import { reason } from "../report/verdict.ts";
import {
  body,
  capturedRecovery,
  decodedAnswer,
  issue,
  issuedArtifact,
  list,
  needOwnerEvidence,
  object,
  observed,
  ownerCase,
  refusedRead,
  status,
  successfulRead,
  unboundCapture,
} from "./owner-lifecycle-kit.ts";

async function registeredClientGrants(fixture: OwnerHistoryFixture) {
  const [first, second] = needOwnerEvidence(
    fixture.ownerHistory.clients,
    reason.fixture("distinct-registered-lifecycle-clients", "Two separate registered clients at the lifecycle issuer")
  );
  needOwnerEvidence(
    first !== second,
    reason.fixture("distinct-registered-lifecycle-clients", "Distinct client registrations at the lifecycle issuer")
  );
  const a = await issue(fixture, { client: first });
  const b = await issue(fixture, { client: second });
  const issuance = [
    needOwnerEvidence(
      issuedArtifact(fixture, a),
      reason.fixture("captured-first-client-issuance", "A captured OAuth issue for the first grant and client")
    ),
    needOwnerEvidence(
      issuedArtifact(fixture, b),
      reason.fixture("captured-second-client-issuance", "A captured OAuth issue for the second grant and client")
    ),
  ];
  needOwnerEvidence(
    a.clientId === first && b.clientId === second && a.accessToken !== b.accessToken && a.grantId !== b.grantId,
    reason.fixture(
      "distinct-client-bound-grants",
      "Separate captured OAuth grants and issued client bindings for both lifecycle clients"
    )
  );
  return { a, b, issuance: issuance.map(({ reply }) => reply) };
}

const invalidToken = ownerCase("lifecycle-refuses-each-invalid-token", ["7-1739-2"], async (fixture, query) => {
  const disable = needOwnerEvidence(
    fixture.ownerHistory.disableLifecycle,
    reason.control(
      "tokens.openOwnerLifecycle.ownerHistory.disableLifecycle",
      "The issuer's lifecycle-only token disablement control"
    )
  );
  const unissued = needOwnerEvidence(
    fixture.ownerHistory.unknownToken,
    reason.control(
      "tokens.openOwnerLifecycle.ownerHistory.unknownToken",
      "An unissued token matching the issuer's credential syntax"
    )
  );
  const { a, b, issuance } = await registeredClientGrants(fixture);
  const aControl = await query(a);
  const bControl = await query(b);
  needOwnerEvidence(
    status(aControl, a.grantId, "active", "permitted") && status(bControl, b.grantId, "active", "permitted"),
    reason.fixture(
      "successful-lifecycle-queries-for-both-clients",
      "A successful lifecycle query under each token's proper client registration before the refusal probes"
    )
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
      [...issuance, aControl, bControl, ...refusals, sibling],
      refusals.every(decodedAnswer) && decodedAnswer(sibling)
    ),
  };
});

const DELTA_SECONDS = /^\d+$/u;

function advertisedInterval(reply: PdppResponse, now: number): number {
  const value = reply.headers.get("retry-after")?.trim() ?? "";
  return DELTA_SECONDS.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
}

/**
 * A declared absence of lifecycle query rate limiting, read from the owner history the way the lifecycle
 * capability declarations are. The harness type lists the key once the harness patch lands (see report).
 */
function declaredNoQueryLimit(fixture: OwnerHistoryFixture): string | undefined {
  const claim = (
    fixture.ownerHistory as {
      readonly capabilities?: Readonly<
        Partial<Record<"query-rate-limit", { readonly supported: boolean; readonly source: string }>>
      >;
    }
  ).capabilities?.["query-rate-limit"];
  return claim?.supported === false && typeof claim.source === "string" && claim.source.trim()
    ? redactCredentials(claim.source.trim())
    : undefined;
}

const queryQuota = ownerCase(
  "lifecycle-query-quota-admits-one-per-client-and-grant",
  ["7.21-21b"],
  async (fixture, query) => {
    // Core 1739: the AS MAY rate-limit. With no quota control to observe, only the assessed product's declared
    // absence of any lifecycle rate limit makes the duty not applicable; otherwise the case stays not-run.
    const noLimit = fixture.ownerHistory.enableQueryLimit ? undefined : declaredNoQueryLimit(fixture);
    if (noLimit) {
      return {
        "7.21-21b": {
          outcome: "not-applicable",
          condition: { coreLine: 1739, condition: "The AS MAY rate-limit the operation with HTTP 429" },
          evidence: [{ source: noLimit, observation: "The lifecycle operation declares no rate limit." }],
        },
      };
    }
    const enable = needOwnerEvidence(
      fixture.ownerHistory.enableQueryLimit,
      reason.control(
        "tokens.openOwnerLifecycle.ownerHistory.enableQueryLimit",
        "A clocked quota on the target's lifecycle operation"
      )
    );
    const { a, b, issuance } = await registeredClientGrants(fixture);
    const anotherA = await issue(fixture, { client: a.clientId });
    const anotherB = await issue(fixture, { client: b.clientId });
    const otherIssues = [
      needOwnerEvidence(
        issuedArtifact(fixture, anotherA),
        reason.fixture(
          "captured-additional-first-client-issuance",
          "A second captured OAuth issue for the first client"
        )
      ),
      needOwnerEvidence(
        issuedArtifact(fixture, anotherB),
        reason.fixture(
          "captured-additional-second-client-issuance",
          "A second captured OAuth issue for the second client"
        )
      ),
    ];
    needOwnerEvidence(
      new Set([a.grantId, b.grantId, anotherA.grantId, anotherB.grantId]).size === 4 &&
        anotherA.clientId === a.clientId &&
        anotherB.clientId === b.clientId,
      reason.fixture(
        "independent-grants-for-each-client",
        "Two independently issued grants bound to each of two clients"
      )
    );
    const aBefore = await query(a);
    const bBefore = await query(b);
    const anotherABefore = await query(anotherA);
    const anotherBBefore = await query(anotherB);
    needOwnerEvidence(
      status(aBefore, a.grantId, "active", "permitted") &&
        status(bBefore, b.grantId, "active", "permitted") &&
        status(anotherABefore, anotherA.grantId, "active", "permitted") &&
        status(anotherBBefore, anotherB.grantId, "active", "permitted"),
      reason.fixture(
        "successful-pre-quota-queries",
        "A successful query for every client and grant before applying the quota"
      )
    );
    await enable();
    const start = fixture.now();
    const aFirst = await query(a);
    const aLimited = await query(a);
    const interval = advertisedInterval(aLimited, start);
    needOwnerEvidence(
      aLimited.evidence && aLimited.status === 429 && Number.isFinite(interval) && interval >= 1000,
      reason.fixture(
        "observed-lifecycle-quota-and-retry-interval",
        "An observed HTTP 429 declaring a positive lifecycle retry interval"
      )
    );
    const bFirst = await query(b);
    const anotherAFirst = await query(anotherA);
    const anotherBFirst = await query(anotherB);
    const bLimited = await query(b);
    needOwnerEvidence(
      fixture.now() < start + interval,
      reason.fixture(
        "adjacent-grant-queries-in-original-interval",
        "First queries on the other grants within the original retry interval"
      )
    );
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
        [
          ...issuance,
          ...otherIssues.map(({ reply }) => reply),
          aLimited,
          bLimited,
          ...admitted.map(([reply]) => reply),
        ],
        admitted.every(([reply]) => reply.status === 429 || decodedAnswer(reply))
      ),
    };
  }
);

const recoveryRead = ownerCase("inactive-recovery-credential-cannot-read", ["7.22-9b"], async (fixture) => {
  const capture = needOwnerEvidence(
    fixture.ownerHistory.introspect,
    reason.control(
      "tokens.openOwnerLifecycle.ownerHistory.introspect",
      "A captured introspection decision for the issued recovery bearer"
    )
  );
  const grant = await issue(fixture, { clientAuthentication: "public" });
  const issuance = needOwnerEvidence(
    issuedArtifact(fixture, grant),
    reason.fixture("captured-ordinary-oauth-issuance", "The captured OAuth issue of the ordinary control")
  );
  const control = await fixture.ownerHistory.read(grant);
  needOwnerEvidence(
    successfulRead(control) && list(body(control).data).length > 0,
    reason.fixture(
      "disclosed-record-under-ordinary-grant",
      "An ordinary Core read that discloses a record under the original grant"
    )
  );
  const { capture: approval, token } = await capturedRecovery(fixture, grant.clientId, [grant.grantId]);
  needOwnerEvidence(
    token !== grant.accessToken,
    reason.fixture("distinct-recovery-bearer", "A distinct recovery bearer for the ordinary grant")
  );
  const introspection = await capture(token);
  needOwnerEvidence(
    !unboundCapture(introspection) && introspection.status === 200 && body(introspection).active === false,
    reason.fixture(
      "correlated-inactive-recovery-introspection",
      "A matching inactive introspection reply for the issued recovery bearer"
    )
  );
  const recoveredRead = await fixture.ownerHistory.read({ ...grant, accessToken: token });
  const unchanged = await fixture.ownerHistory.read(grant);
  return {
    "7.22-9b": observed(
      refusedRead(recoveredRead) &&
        object(body(recoveredRead).error).code === "authentication_error" &&
        successfulRead(unchanged),
      "The resource read refused the exact recovery credential reported inactive by introspection, and the ordinary credential still read records",
      [issuance.reply, control, approval, introspection, recoveredRead, unchanged],
      (refusedRead(recoveredRead) || successfulRead(recoveredRead)) && successfulRead(unchanged)
    ),
  };
});

export const OWNER_LIFECYCLE_AUTHORITY_CASES = [invalidToken, queryQuota, recoveryRead];
