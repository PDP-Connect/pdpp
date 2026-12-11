// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { capturedExchanges } from "../harness/http.ts";
import type { CapturedExchange } from "../harness/http-evidence-shape.ts";
import type { Evidence } from "../report/result.ts";
import type {
  IssuanceAttempt,
  IssuancePath,
  LifecycleFixture,
  LifecycleGrantFixture,
} from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import { reason } from "../report/verdict.ts";
import {
  capabilityAbsent,
  entry,
  lifecycleCase,
  lifecycleControlGap,
  object,
  recorded,
  readRestoreHistory,
  restoreFromBackup,
} from "./lifecycle-case.ts";

/** The owner's ordinary revocation, acknowledged by the product. No clock is moved: the restore that follows is judged on its answers. */
async function revokeForRestore(fixture: LifecycleFixture, grant: Pick<LifecycleGrantFixture, "grantId">): Promise<boolean> {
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

/**
 * The fail-closed answer Core 1825 requires while a grant's history cannot be established: the product issues no
 * credential and answers `temporarily_unavailable` (503) at the token endpoint. A credential in the body is issuance
 * whatever the status.
 */
export function failedClosedTokenAnswer(status: number, body: unknown): boolean {
  return status === 503 && object(body).error === "temporarily_unavailable" && tokenDecision(status, body) !== "issued";
}

/**
 * The fail-closed answer, tied to the restore: Core 1825's 503 decides only where the owner's history read shows the
 * history not current. An ordinary outage answers the same 503 and decides nothing. The evidence is the history read.
 */
export async function failedClosedAfterRestore(
  fixture: LifecycleFixture,
  status: number,
  body: unknown
): Promise<{ readonly decided: boolean; readonly evidence: readonly Evidence[] }> {
  if (!failedClosedTokenAnswer(status, body)) {
    return { decided: false, evidence: [] };
  }
  const history = await readRestoreHistory(fixture);
  return { decided: history.notCurrent, evidence: history.evidence };
}

/** A status-only read refusal: a client error other than a timeout or throttle. */
export const refusedByStatus = (status: number): boolean =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;

async function exchangeVerdict(fixture: LifecycleFixture, after: CapturedExchange, issued: string): Promise<CaseVerdict> {
  const decision = tokenDecision(after.status, after.body);
  if (decision === "issued") {
    return fail(issued);
  }
  const closed = decision === "refused" ? undefined : await failedClosedAfterRestore(fixture, after.status, after.body);
  return decision === "refused" || closed?.decided
    ? pass([...capturedExchanges(after), ...(closed?.evidence ?? [])])
    : inconclusive("The exchange after the restore returned no decoded refusal, so no decision was observed.");
}

function restoredIssuance(path: IssuancePath) {
  const probe = lifecycleCase(
    "AS-44",
    `D1a-no-${path}-issuance-from-restored-history`,
    `D1a. A correctly staged ${path} cannot issue or re-deliver credentials from a pre-revocation snapshot.`,
    "protocol-visible",
    async (fixture, _query, deployment, _metadata, adapter) => {
      // An authorization code is minted when the owner approves, and the grant exists from that approval. A deployment
      // that stages its own approvals (`stageAuthorizationCode`) hands back each unredeemed exchange with the grant it
      // belongs to; the owner then ends that grant. A deployment that stages an exchange for a grant already issued
      // supplies `stageIssuance`.
      const approvals = path === "authorization-code" ? fixture.stageAuthorizationCode : undefined;
      if (!((approvals || fixture.stageIssuance) && fixture.captureMain && fixture.restoreMain)) {
        return lifecycleControlGap(
          fixture,
          ["stageIssuance", "captureMain", "restoreMain"],
          "No staged issuance and declared snapshot controls for this path."
        );
      }
      let live: IssuanceAttempt | null;
      let paused: IssuanceAttempt | null;
      let victim: Pick<LifecycleGrantFixture, "grantId">;
      if (approvals) {
        const control = await approvals();
        const staged = await approvals();
        live = control?.attempt ?? null;
        paused = staged?.attempt ?? null;
        victim = { grantId: staged?.grantId ?? "" };
      } else {
        const control = await fixture.issue({});
        const issued = await fixture.issue({});
        if (!(control && issued && fixture.stageIssuance)) {
          return notRun(reason.fixture("isolated-grant-and-control", "Could not issue isolated grant and control."));
        }
        live = await fixture.stageIssuance(path, control);
        paused = await fixture.stageIssuance(path, issued);
        victim = issued;
      }
      if (!(live && paused && victim.grantId)) {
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
      const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, victim.grantId, "database-only");
      if (stopped) {
        return stopped;
      }
      const after = await decidingRun(paused);
      return exchangeVerdict(fixture, after, "A staged exchange issued a credential from the restored pre-revocation snapshot.");
    },
    { restores: "database-only" }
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
  async (fixture, _query, deployment, _metadata, adapter) => {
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
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, initial.grantId, "database-only");
    if (stopped) {
      return stopped;
    }
    const { exchangeRefresh } = fixture;
    const after = await decidingRun(() => exchangeRefresh(rotated.refreshToken ?? ""));
    const { value: introspected, exchanges: introspectionExchange } = await decidingRun(() =>
      recorded(fixture, async () => fixture.introspect?.(rotated.accessToken ?? ""))
    );
    const introspection = object(introspected);
    if (
      after.accessToken !== undefined ||
      after.refreshToken !== undefined ||
      tokenDecision(after.status, after.tokenResponseBody) === "issued" ||
      introspection.active === true
    ) {
      return fail("A restored family returned credentials or active introspection for the revoked grant.");
    }
    // A refusal is a decoded token error; an inactive result or the explicit unavailable answer is the introspection decision.
    const decided = introspection.active === false || introspection.error === "temporarily_unavailable";
    // Core 1825: a refresh answered `temporarily_unavailable` with no credential is the fail-closed refusal.
    // The 503 counts only beside the owner's history read that shows the restore (a recorded not-current reason).
    const closed =
      tokenDecision(after.status, after.tokenResponseBody) === "refused"
        ? undefined
        : await failedClosedAfterRestore(fixture, after.status, after.tokenResponseBody);
    const refused = tokenDecision(after.status, after.tokenResponseBody) === "refused" || closed?.decided === true;
    return refused && decided
      ? pass([
          ...capturedExchanges({ ...after, body: after.tokenResponseBody }),
          ...introspectionExchange,
          ...(closed?.evidence ?? []),
        ])
      : inconclusive("The refresh refusal or the introspection result was not a decoded decision.");
  },
  { restores: "database-only" }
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
      return fail("A credential made current only by restoration authenticated a new lifecycle write.", [
        attempt.evidence,
      ]);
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
    // The evidence is the lifecycle write itself, not only the setup exchanges before it.
    return refused
      ? pass([attempt.evidence])
      : inconclusive("The lifecycle write after the restore returned no decoded authentication refusal.", [
          attempt.evidence,
        ]);
  },
  { restores: "backup" }
);

const restoredPackageFanout = lifecycleCase(
  "AS-44",
  "D1a-package-fanout-cannot-revive-revoked-child",
  "D1a. Direct package fan-out fails for a revoked child restored as live in the main store.",
  "protocol-visible",
  async (fixture, _query, deployment, _metadata, adapter) => {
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
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, child.grantId);
    if (stopped) {
      return stopped;
    }
    const logged = fixture.exchanges?.().length ?? 0;
    const { value: status, exchanges } = await recorded(
      fixture,
      async () => (await fixture.readPackageChild?.(bundle.accessToken, child.grantId)) ?? 0
    );
    if (status >= 200 && status < 300) {
      return fail("Direct fan-out revived a child's revoked read authority.");
    }
    // Core 1825: while currency is not established the answer is `temporarily_unavailable` with Retry-After, a fail-closed refusal.
    const answered = fixture.exchanges?.().slice(logged).at(-1);
    const failedClosed =
      status === 503 &&
      object(answered?.body).error === "temporarily_unavailable" &&
      Boolean(answered?.headers?.some(([name]) => name.toLowerCase() === "retry-after"));
    return refusedByStatus(status) || failedClosed
      ? pass(exchanges)
      : inconclusive("The fan-out read after the restore was neither served nor refused with a client error.");
  },
  { restores: "backup" }
);

const restoredSingleUse = lifecycleCase(
  "AS-44",
  "D1a-no-second-code-redemption-or-single-use-window",
  "D1a. A pre-redemption snapshot cannot open another single-use read window or redeem the same code again.",
  "protocol-visible",
  async (fixture, _query, deployment, _metadata, adapter) => {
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
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, "single-use-code-redemption", "database-only");
    if (stopped) {
      return stopped;
    }
    // Both halves of the duty are read from the product after the restore: the first window must stay closed, and the code must not redeem again.
    const reread = await decidingRun(() => recorded(fixture, async () => fixture.read?.(token) ?? 0));
    if (reread.value >= 200 && reread.value < 300) {
      return fail("The first single-use credential read again after the restore.");
    }
    const after = await decidingRun(redeem);
    const redeemed = tokenDecision(after.status, after.body);
    if (redeemed === "issued") {
      return fail("The consumed grant or redeemed code opened another read window after restoration.");
    }
    // On the declared detected restore, the fail-closed 503 decides when the history read shows the restore. An
    // ordinary outage answers the same 503 and stays undecided.
    const closed = redeemed === "refused" ? undefined : await failedClosedAfterRestore(fixture, after.status, after.body);
    return (redeemed === "refused" || closed?.decided) && refusedByStatus(reread.value)
      ? pass([...reread.exchanges, ...capturedExchanges(after), ...(closed?.evidence ?? [])])
      : inconclusive(
          "The read with the first credential or the second redemption returned no decoded refusal after the restore, so no decision was observed."
        );
  },
  { restores: "database-only" }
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
