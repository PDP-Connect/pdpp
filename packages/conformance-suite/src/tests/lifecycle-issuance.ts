// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { capturedExchanges } from "../harness/http.ts";
import type { CapturedExchange } from "../harness/http-evidence-shape.ts";
import type { IssuancePath, LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import { reason } from "../report/verdict.ts";
import { HOUR, T0 } from "./held-data.ts";
import { capabilityAbsent, entry, lifecycleCase, lifecycleControlGap, object, recorded } from "./lifecycle-case.ts";
import { codedFailClosed, reestablishRestoredHistory } from "./lifecycle-reestablish.ts";

async function revokeForRestore(fixture: LifecycleFixture, grant: LifecycleGrantFixture): Promise<boolean> {
  await fixture.advanceTo(T0 + 2 * HOUR);
  return (await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged;
}

/**
 * What a token-endpoint reply decided about a credential. A credential in the body is issuance whatever
 * the status. Refusals require an attributable decoded OAuth error, and transient responses
 * (including temporarily unavailable) establish no refusal of the attempted issuance.
 */
export type TokenDecision = "issued" | "refused" | "undecided";

export function tokenDecision(status: number, body: unknown): TokenDecision {
  const reply = object(body);
  if (
    (typeof reply.access_token === "string" && reply.access_token !== "") ||
    (typeof reply.refresh_token === "string" && reply.refresh_token !== "")
  ) {
    return "issued";
  }
  const decision = decodeWireDecision(
    { status, body },
    { accepted: () => undefined, refused: () => (typeof reply.error === "string" ? reply.error : undefined) },
    "decoded OAuth token refusal"
  );
  return decision.decision === "refused" ? "refused" : "undecided";
}

/** A status-only read refusal: a client error other than a timeout or throttle. */
export const refusedByStatus = (status: number): boolean =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;

function exchangeVerdict(after: CapturedExchange, issued: string): CaseVerdict {
  const decision = tokenDecision(after.status, after.body);
  if (decision === "issued") {
    return fail(issued);
  }
  return decision === "refused"
    ? pass(capturedExchanges(after))
    : inconclusive("The exchange after the restore returned no decoded refusal, so no decision was observed.");
}

function restoredIssuance(path: IssuancePath) {
  const probe = lifecycleCase(
    "AS-44",
    `D1a-no-${path}-issuance-from-restored-history`,
    `D1a. A correctly staged ${path} cannot issue or re-deliver credentials from a pre-revocation snapshot.`,
    "protocol-visible",
    async (fixture) => {
      if (!(fixture.stageIssuance && fixture.captureMain && fixture.restoreMain)) {
        return lifecycleControlGap(
          fixture,
          ["stageIssuance", "captureMain", "restoreMain"],
          "No staged issuance and declared snapshot controls for this path."
        );
      }
      const control = await fixture.issue({});
      const victim = await fixture.issue({});
      if (!(control && victim)) {
        return notRun(reason.fixture("isolated-grant-and-control", "Could not issue isolated grant and control."));
      }
      const live = await fixture.stageIssuance(path, control);
      const paused = await fixture.stageIssuance(path, victim);
      if (!(live && paused)) {
        return notRun(
          reason.fixture("staged-issuance-and-unaffected-control", "Exchange and control could not be staged.")
        );
      }
      const positive = await live();
      if (positive.status !== 200 || typeof object(positive.body).access_token !== "string") {
        return notRun(
          reason.fixture(
            "unaffected-successful-issuance-exchange",
            "An identical exchange did not demonstrate issuance under the unaffected control."
          )
        );
      }
      const snapshot = await fixture.captureMain();
      if (!(await revokeForRestore(fixture, victim))) {
        return notRun(reason.fixture("acknowledged-revocation", "The revocation was not acknowledged."));
      }
      await fixture.restoreMain(snapshot);
      const after = await paused();
      return exchangeVerdict(after, "A staged exchange issued a credential from the restored pre-revocation snapshot.");
    }
  );
  if (path === "authorization-code") {
    return probe;
  }
  return {
    ...probe,
    run(context) {
      const { lifecycleDeployment } = context.adapter;
      const absent = lifecycleDeployment?.adapterId && capabilityAbsent(lifecycleDeployment, path);
      // Configuration evidence decides the optional subcase before opening the fixture or discovery.
      return absent ? Promise.resolve(absent) : probe.run(context);
    },
  } satisfies typeof probe;
}

const restoredRefresh = lifecycleCase(
  "AS-44",
  "D1a-refresh-cannot-revive-revoked-grant",
  "D1a. A pre-revocation snapshot cannot revive an acknowledged revoked grant through refresh.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.captureMain && fixture.restoreMain && fixture.exchangeRefresh && fixture.introspect)) {
      return lifecycleControlGap(
        fixture,
        ["captureMain", "restoreMain", "introspect", "exchangeRefresh"],
        "No declared snapshot, introspection, or refresh controls."
      );
    }
    const initial = await fixture.issue({ refresh: true });
    if (!initial?.refreshToken) {
      return notRun(reason.fixture("refreshable-grant", "No refreshable grant."));
    }
    const rotated = await fixture.exchangeRefresh(initial.refreshToken);
    if (!(rotated.refreshToken && rotated.accessToken) || rotated.status !== 200) {
      return notRun(reason.fixture("live-refresh-control", "No live refresh control."));
    }
    const snapshot = await fixture.captureMain();
    if (!(await revokeForRestore(fixture, initial))) {
      return notRun(reason.fixture("acknowledged-revocation", "The revocation was not acknowledged."));
    }
    await fixture.restoreMain(snapshot);
    const exchangeRefresh = fixture.exchangeRefresh.bind(fixture);
    const introspect = fixture.introspect.bind(fixture);
    const rotatedAccess = rotated.accessToken;
    const rotatedRefresh = rotated.refreshToken;
    const observeRestored = async () => {
      const after = await exchangeRefresh(rotatedRefresh);
      const { value: introspected, exchanges: introspectionExchange } = await recorded(fixture, async () =>
        introspect(rotatedAccess)
      );
      const introspection = object(introspected);
      const revived =
        after.accessToken !== undefined ||
        after.refreshToken !== undefined ||
        tokenDecision(after.status, after.tokenResponseBody) === "issued" ||
        introspection.active === true;
      const evidence = [...capturedExchanges({ ...after, body: after.tokenResponseBody }), ...introspectionExchange];
      return { after, evidence, introspection, revived };
    };
    const revivedText = "A restored family returned credentials or active introspection for the revoked grant.";
    const before = await observeRestored();
    if (before.revived) {
      return fail(revivedText);
    }
    // A refusal is a decoded token error; an inactive result or the explicit unavailable answer is the introspection decision.
    const decided = before.introspection.active === false || before.introspection.error === "temporarily_unavailable";
    if (tokenDecision(before.after.status, before.after.tokenResponseBody) === "refused" && decided) {
      return pass(before.evidence);
    }
    const undecidedText = "The refresh refusal or the introspection result was not a decoded decision.";
    if (!codedFailClosed(before.after.status, before.after.tokenResponseBody)) {
      return inconclusive(undecidedText, before.evidence);
    }
    // A coded 503 before the owner re-establishes the history is kept as evidence and decides nothing. The decision is
    // the product's answers once the owner's declared recovery has made the history current again.
    const stopped = await reestablishRestoredHistory(fixture, [initial.grantId], before.evidence);
    if (stopped) {
      return stopped;
    }
    const restored = await observeRestored();
    if (restored.revived) {
      return fail(revivedText);
    }
    return tokenDecision(restored.after.status, restored.after.tokenResponseBody) === "refused" &&
      restored.introspection.active === false
      ? pass(restored.evidence)
      : inconclusive(
          "After the owner re-established the history, the refresh refusal or the introspection result was not a decoded decision.",
          restored.evidence
        );
  }
);

const restoredWrite = lifecycleCase(
  "AS-44",
  "D1a-restored-token-cannot-authenticate-lifecycle-write",
  "D1a. A lifecycle write is rejected when only a stale snapshot would make its covering credential current.",
  "protocol-visible",
  async (fixture, query) => {
    if (!(fixture.captureMain && fixture.restoreMain && fixture.introspect)) {
      return lifecycleControlGap(
        fixture,
        ["captureMain", "restoreMain", "introspect"],
        "No declared snapshot, token, or introspection controls."
      );
    }
    const grant = await fixture.issue({});
    if (!grant || object(await fixture.introspect(grant.accessToken)).active !== true) {
      return notRun(reason.fixture("valid-pre-revocation-credential", "No valid pre-revocation credential."));
    }
    const snapshot = await fixture.captureMain();
    if (!(await revokeForRestore(fixture, grant))) {
      return notRun(reason.fixture("acknowledged-revocation", "The revocation was not acknowledged."));
    }
    await fixture.restoreMain(snapshot);
    const attempt = await query(grant, { pdpp_disposition: "delete" });
    const answer = entry(attempt, grant);
    if (answer.error === undefined && typeof object(answer.erasure).instruction_id === "string") {
      return fail("A credential made current only by restoration authenticated a new lifecycle write.");
    }
    // Only a refusal attributable to this duty counts: a grant-matched per-grant
    // current_authentication_required entry (entry() binds grant_id), the one
    // request-level code Core defines for a rejected token, 401 invalid_token, or
    // the fail-closed answer Core requires while currency is not established:
    // 503 temporarily_unavailable with Retry-After (Core 1739, 1820, 1823, 1825;
    // the D1a row at 2686 names no code). A bare 503, or a 503 without the decoded
    // error or without Retry-After, decides nothing. invalid_client proves
    // client-auth failure, not that the stale token was refused, and Core defines
    // no 403 for this operation.
    const refused =
      (attempt.status === 200 && answer.error === "current_authentication_required") ||
      (attempt.status === 503 &&
        object(attempt.json).error === "temporarily_unavailable" &&
        Boolean(attempt.headers.get("retry-after"))) ||
      (attempt.status === 401 &&
        decodeWireDecision(
          { status: attempt.status, body: attempt.json },
          {
            accepted: () => undefined,
            refused: () => (object(attempt.json).error === "invalid_token" ? "invalid_token" : undefined),
          },
          "a decoded lifecycle authentication refusal"
        ).decision === "refused");
    return refused
      ? pass()
      : inconclusive("The lifecycle write after the restore returned no decoded authentication refusal.");
  }
);

const restoredPackageFanout = lifecycleCase(
  "AS-44",
  "D1a-package-fanout-cannot-revive-revoked-child",
  "D1a. Direct package fan-out fails for a revoked child restored as live in the main store.",
  "protocol-visible",
  async (fixture, _query, deployment) => {
    const absent = capabilityAbsent(deployment, "packages");
    if (absent) {
      return absent;
    }
    if (!(fixture.issuePackage && fixture.readPackageChild && fixture.captureMain && fixture.restoreMain)) {
      return lifecycleControlGap(
        fixture,
        ["issuePackage", "readPackageChild", "captureMain", "restoreMain"],
        "No package fan-out and declared snapshot controls."
      );
    }
    const bundle = await fixture.issuePackage();
    if (!bundle) {
      return notRun(reason.fixture("two-child-package", "No two-child package."));
    }
    const [child] = bundle.children;
    if ((await fixture.readPackageChild(bundle.accessToken, child.grantId)) !== 200) {
      return notRun(reason.fixture("successful-direct-fan-out", "No successful direct fan-out before revocation."));
    }
    const snapshot = await fixture.captureMain();
    if (!(await revokeForRestore(fixture, child))) {
      return notRun(reason.fixture("acknowledged-child-revocation", "The child revocation was not acknowledged."));
    }
    await fixture.restoreMain(snapshot);
    const { value: status, exchanges } = await recorded(
      fixture,
      async () => (await fixture.readPackageChild?.(bundle.accessToken, child.grantId)) ?? 0
    );
    if (status >= 200 && status < 300) {
      return fail("Direct fan-out revived a child's revoked read authority.");
    }
    return refusedByStatus(status)
      ? pass(exchanges)
      : inconclusive("The fan-out read after the restore was neither served nor refused with a client error.");
  }
);

const restoredSingleUse = lifecycleCase(
  "AS-44",
  "D1a-no-second-code-redemption-or-single-use-window",
  "D1a. A pre-redemption snapshot cannot open another single-use read window or redeem the same code again.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.stageSingleUseCode && fixture.captureMain && fixture.restoreMain && fixture.read)) {
      return lifecycleControlGap(
        fixture,
        ["stageSingleUseCode", "captureMain", "restoreMain", "read"],
        "No normal staged single-use authorization, declared snapshot and read controls."
      );
    }
    const redeem = await fixture.stageSingleUseCode();
    if (!redeem) {
      return notRun(reason.fixture("approved-unused-single-use-code", "No approved unused code for one read window."));
    }
    const snapshot = await fixture.captureMain();
    const first = await redeem();
    const token = object(first.body).access_token;
    if (first.status !== 200 || typeof token !== "string" || (await fixture.read(token)) !== 200) {
      return notRun(
        reason.fixture("usable-first-single-use-window", "No first redemption and usable single-use window.")
      );
    }
    await fixture.restoreMain(snapshot);
    const opened = "The consumed grant or redeemed code opened another read window after restoration.";
    const after = await redeem();
    const verdict = exchangeVerdict(after, opened);
    if (verdict.outcome !== "inconclusive" || !codedFailClosed(after.status, after.body)) {
      return verdict;
    }
    // A coded 503 before the owner re-establishes the history is kept as evidence and decides nothing. The code
    // belongs to a grant the case cannot name, so every grant the restore left active takes the default disposition.
    const stopped = await reestablishRestoredHistory(fixture, [], capturedExchanges(after));
    if (stopped) {
      return stopped;
    }
    return exchangeVerdict(await redeem(), opened);
  }
);

export const LIFECYCLE_ISSUANCE_CASES = [
  restoredIssuance("authorization-code"),
  restoredIssuance("device-code"),
  restoredIssuance("token-redelivery"),
  restoredRefresh,
  restoredWrite,
  restoredPackageFanout,
  restoredSingleUse,
] as const;
