// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { redactCredentials } from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { OwnerHistoryFixture } from "../harness/owner-lifecycle.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { Query } from "./owner-lifecycle-kit.ts";
import {
  body,
  capturedRecovery,
  decodedAnswer,
  issue,
  issuedArtifact,
  lifecycle,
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
  // Core 1735: a public client has no separate credential, so another client's token only fails to cover this
  // grant: the answer is HTTP 200 with the one per-grant `invalid_grant` entry. A confidential or proof-bound
  // client's mismatch is a request-level HTTP 401 `invalid_token`.
  const publicClient = !b.lifecycleAuthentication;
  const entries = list(body(foreign).grants);
  const foreignRefused = publicClient
    ? foreign.status === 200 &&
      entries.length === 1 &&
      entries[0]?.grant_id === b.grantId &&
      entries[0]?.error === "invalid_grant"
    : foreign.status === 401 && body(foreign).error === "invalid_token";
  const refusals = [unknown, malformed, disabled];
  return {
    "7-1739-2": observed(
      refusals.every((reply) => reply.status === 401 && body(reply).error === "invalid_token") &&
        foreignRefused &&
        status(sibling, a.grantId, "active", "permitted"),
      "An unknown, malformed, or disabled token receives HTTP 401 invalid_token, another client's token receives HTTP 401 invalid_token (confidential client) or the per-grant invalid_grant entry (public client, Core 1735), and the unaffected client still queries its own grant",
      [...issuance, aControl, bControl, unknown, malformed, foreign, disabled, sibling],
      [...refusals, foreign].every(decodedAnswer) && decodedAnswer(sibling)
    ),
  };
});

const DELTA_SECONDS = /^\d+$/u;

function advertisedInterval(reply: PdppResponse, now: number): number {
  const value = reply.headers.get("retry-after")?.trim() ?? "";
  return DELTA_SECONDS.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
}

const QUOTA_PROBE_LIMIT = 500;

/**
 * The access-token lifetime the deployment is started with for the quota case. The case waits out one retry interval
 * (an hour at one reference product) and then queries the same grants with the same tokens, so the tokens must outlive
 * the wait; the caller's kit caps a real wait to follow this lifetime.
 */
const QUOTA_TOKEN_SECONDS = 2 * 60 * 60 + 600;

/**
 * Core 1739 lets the AS rate-limit with HTTP 429 but requires one query per grant per retry interval from each client.
 * A target that offers no control for its quota has its own, so the first grant is queried until the AS answers 429
 * (at most QUOTA_PROBE_LIMIT times), and the other grants of both clients are then queried inside the same interval.
 * Each grant has then been admitted in the interval the 429 opened. The case then waits, in real time (no clock is
 * moved), until every grant's window has run out, and queries each grant of both clients again: the next interval must
 * admit each of them. The product's own interval is long (an hour for one reference product), so the case asks the
 * deployment for an access token that lives past the wait (QUOTA_TOKEN_SECONDS) and is the longest wait of the suite.
 */
/**
 * Core 1739 binds the quota duty where the AS limits the operation. A long burst admitted in full shows only that no limit
 * was reached, so the duty is Not applicable only where the kit also states that the operation is not limited.
 */
function whenQueriesNotLimited(admitted: readonly PdppResponse[], stated: string | undefined): AssertionOutcome {
  const { trigger } = requirementRecord("7.21-21b");
  if (trigger.kind !== "core-condition") {
    throw new Error("7.21-21b no longer conditions on a limited operation.");
  }
  const cited = [admitted[0], admitted.at(-1)].filter((reply) => reply !== undefined);
  const seen = `${admitted.length} queries of one grant by one client, sent one after another, were all answered with the grant's status and none with HTTP 429`;
  if (!stated) {
    return {
      outcome: "not-run",
      reason: reason.control(
        "absentCapabilities.lifecycle-query-limit",
        `${seen}. That shows no limit was reached, not that there is none; the kit states none (absentCapabilities.lifecycle-query-limit) and gives no control that turns a limit on (ownerHistory.enableQueryLimit).`
      ),
      exchanges: cited.map((reply) => reply.evidence),
    };
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      {
        source: "Lifecycle queries of one grant by one client, sent one after another",
        observation: `${seen}.`,
      },
      { source: "absentCapabilities.lifecycle-query-limit", observation: redactCredentials(stated) },
    ],
    exchanges: cited.map((reply) => reply.evidence),
  };
}

/** The verdict when a long burst of queries of one grant meets no limit; undefined when the AS limits them or has its own control. */
export async function lifecycleQueriesUnlimited(
  open: NonNullable<Parameters<FamilyCase<"tokens">["run"]>[0]["openOwnerLifecycle"]>
): Promise<AssertionOutcome | undefined> {
  const opened = await open();
  try {
    const { ownerHistory } = opened;
    if (!ownerHistory || ownerHistory.enableQueryLimit) return undefined;
    const query = await lifecycle(opened);
    const grant = await issue(opened);
    const admitted: PdppResponse[] = [];
    while (admitted.length < QUOTA_PROBE_LIMIT) {
      // biome-ignore lint/performance/noAwaitInLoops: a burst of one client, one query after another.
      const reply = await decidingRun(() => query(grant));
      if (!status(reply, grant.grantId, "active", "permitted")) return undefined;
      admitted.push(reply);
    }
    return whenQueriesNotLimited(admitted, ownerHistory.queryLimitAbsent?.trim());
  } finally {
    await opened.close();
  }
}

async function quotaWithoutControl(input: {
  readonly fixture: OwnerHistoryFixture;
  readonly query: Query;
  readonly a: LifecycleGrantFixture;
  readonly b: LifecycleGrantFixture;
  readonly anotherA: LifecycleGrantFixture;
  readonly anotherB: LifecycleGrantFixture;
  readonly issuance: readonly PdppResponse[];
  readonly otherIssues: readonly { readonly reply: PdppResponse }[];
  /** The fixture's time before any of the four grants was first queried. */
  readonly began: number;
}) {
  const { fixture, query, a, b, anotherA, anotherB, issuance, otherIssues, began } = input;
  const start = fixture.now();
  const aAdmitted: PdppResponse[] = [];
  let aLimited: PdppResponse | undefined;
  for (let sent = 0; sent < QUOTA_PROBE_LIMIT && !aLimited; sent++) {
    const reply = await decidingRun(() => query(a));
    if (reply.status === 429) {
      aLimited = reply;
    } else {
      aAdmitted.push(reply);
    }
  }
  const limitedAt = fixture.now();
  const interval = aLimited ? advertisedInterval(aLimited, start) : Number.NaN;
  needOwnerEvidence(
    aLimited && Number.isFinite(interval) && interval >= 1000,
    reason.fixture(
      "observed-lifecycle-quota-and-retry-interval",
      `An observed HTTP 429 declaring a positive lifecycle retry interval within ${QUOTA_PROBE_LIMIT} queries of one grant`
    )
  );
  const bAdmitted = await decidingRun(() => query(b));
  const anotherAAdmitted = await decidingRun(() => query(anotherA));
  const anotherBAdmitted = await decidingRun(() => query(anotherB));
  const bLimited = aLimited ? await decidingRun(() => query(b)) : undefined;
  needOwnerEvidence(
    fixture.now() < start + interval,
    reason.fixture(
      "adjacent-grant-queries-in-original-interval",
      "First queries on the other grants within the original retry interval"
    )
  );
  const admitted = [
    [aAdmitted[0], a],
    [bAdmitted, b],
    [anotherAAdmitted, anotherA],
    [anotherBAdmitted, anotherB],
  ] as const;
  const shown = admitted.flatMap(([reply, grant]) => (reply ? [[reply, grant] as const] : []));
  const thisInterval = observed(
    shown.length === admitted.length &&
      shown.every(([reply, grant]) => status(reply, grant.grantId, "active", "permitted")),
    "After an observed HTTP 429 on one grant, each client grant was admitted at least once in the observed retry interval",
    [
      ...issuance,
      ...otherIssues.map(({ reply }) => reply),
      ...(aLimited ? [aLimited] : []),
      ...(bLimited ? [bLimited] : []),
      ...shown.map(([reply]) => reply),
    ],
    shown.every(([reply]) => decodedAnswer(reply))
  );
  if (thisInterval.outcome !== "pass") {
    return { "7.21-21b": thisInterval };
  }
  // Every window opened at or before `start` and runs at most the interval the 429 advertised plus the time that passed
  // between the first query and that 429 (the advertised wait counts down from the window's opening). The margin covers
  // the clock's rounding of the advertised seconds.
  const nextAt = start + interval + (limitedAt - began) + 5000;
  await fixture.advanceTo(nextAt);
  const next = [
    [await decidingRun(() => query(a)), a],
    [await decidingRun(() => query(anotherA)), anotherA],
    [await decidingRun(() => query(b)), b],
    [await decidingRun(() => query(anotherB)), anotherB],
  ] as const;
  const successive = observed(
    next.every(([reply, grant]) => status(reply, grant.grantId, "active", "permitted")),
    `After an observed HTTP 429 declaring a retry interval of ${interval / 1000} seconds, each of two clients' two grants was admitted once in that interval and admitted again in the interval after it, after a real wait with no clock moved`,
    [
      ...issuance,
      ...otherIssues.map(({ reply }) => reply),
      ...(aLimited ? [aLimited] : []),
      ...(bLimited ? [bLimited] : []),
      ...shown.map(([reply]) => reply),
      ...next.map(([reply]) => reply),
    ],
    next.every(([reply]) => reply.status === 429 || decodedAnswer(reply))
  );
  return { "7.21-21b": successive };
}

// The longest honest wait of the suite: it may wait as long as the token it asks for lives, so its time limit is that
// lifetime, not the runner's generic one (see harness/case-time-limit.ts).
const queryQuota: FamilyCase<"tokens"> = {
  timeLimitMs: QUOTA_TOKEN_SECONDS * 1000,
  ...ownerCase(
    "lifecycle-query-quota-admits-one-per-client-and-grant",
    ["7.21-21b"],
    async (fixture, query) => {
      // A target with no control for its quota keeps one of its own. It is judged as it stands, without moving a clock.
      const enable = fixture.ownerHistory.enableQueryLimit;
      const began = fixture.now();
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
      if (!enable) {
        return await quotaWithoutControl({ fixture, query, a, b, anotherA, anotherB, issuance, otherIssues, began });
      }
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
    },
    { accessTokenSeconds: QUOTA_TOKEN_SECONDS }
  ),
};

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
