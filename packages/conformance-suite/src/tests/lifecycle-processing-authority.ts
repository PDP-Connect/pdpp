// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decidingRun } from "../harness/case-exchanges.ts";
import { capturedExchanges, isNonDecision } from "../harness/http.ts";
import type { LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { UNREGISTERED_PROCESSING_PERMISSION } from "./authorization-profile-absence.ts";
import {
  lifecycleCase,
  lifecycleControlGap,
  object,
  recorded,
  restoreFromBackup,
  tokenDecision,
} from "./lifecycle-case.ts";
import { failedClosedAfterRestore, refusedByStatus } from "./lifecycle-issuance.ts";
import { OWNER } from "./lifecycle-recovery.ts";
import { classifyProcessingRefusal, issuesCredential } from "./processing-refusal.ts";

/**
 * The processing-authority arm of three lifecycle duties, measured. Core 1808 (7.22-10), 1820 (7.23-10) and 1825
 * (7.23-20) each forbid issuing processing authority in a state the case first reaches: after a recovery, after a restore
 * that lost a revocation, while history cannot be established. The ordinary arm of each duty is judged by its own case.
 * This arm asks the AS for processing authority in that same state, through the ordinary authorization route and with
 * the owner's ordinary selection, and passes only on the AS's own refusal. The permission it names is one no registry
 * defines, so a refusal is the only honest answer and an issued credential or grant is a violation.
 *
 * A control with the same selection and no permission runs first, in the state before the scenario, so a refusal is
 * specific to the permission and not to the route or the selection.
 */

type Control = { readonly stop: CaseVerdict } | { readonly stop?: undefined; readonly evidence: readonly Evidence[] };

async function ordinaryControl(fixture: LifecycleFixture): Promise<Control> {
  if (!(fixture.authorizeDetails && fixture.ordinaryDetail)) {
    return {
      stop: lifecycleControlGap(
        fixture,
        ["authorizeDetails", "ordinaryDetail"],
        "No isolated ordinary authorization and observed OAuth/RAR result."
      ),
    };
  }
  const { authorizeDetails, ordinaryDetail } = fixture;
  const control = await decidingRun(() => authorizeDetails([ordinaryDetail]));
  if (control.status === 200 && typeof object(control.body).access_token === "string") {
    return { evidence: capturedExchanges(control) };
  }
  const text = "The ordinary authorization control did not return an access token.";
  return {
    stop:
      control.status >= 400 && control.status < 500 && !isNonDecision(control.status)
        ? notRun(
            reason.productAnswered(
              "lifecycleDeployment.open.authorizeDetails",
              `${text} Make the ordinary authorization succeed before running the case again.`
            )
          )
        : inconclusive(text),
  };
}

/**
 * Request processing authority now. `refused` carries the exchanges the refusal rests on. After a restore, a
 * `temporarily_unavailable` answer with no credential is the refusal Core 1825 names, and counts only beside the owner's
 * history read that shows the history not current.
 */
async function requestProcessingAuthority(
  fixture: LifecycleFixture,
  afterRestore: boolean
): Promise<{ readonly stop: CaseVerdict } | { readonly stop?: undefined; readonly evidence: readonly Evidence[] }> {
  const { authorizeDetails, ordinaryDetail } = fixture;
  if (!(authorizeDetails && ordinaryDetail)) {
    return { stop: notRun(reason.control("lifecycleDeployment.open.authorizeDetails", "No authorization control.")) };
  }
  const reply = await decidingRun(() =>
    authorizeDetails([{ ...ordinaryDetail, processing_permissions: [UNREGISTERED_PROCESSING_PERMISSION] }])
  );
  if (issuesCredential(reply)) {
    return { stop: fail("The AS issued a credential or grant for a request that asked for processing authority.") };
  }
  if (classifyProcessingRefusal(reply, fixture.registeredRedirectUri) === "refused") {
    return { evidence: capturedExchanges(reply) };
  }
  const closed = afterRestore ? await failedClosedAfterRestore(fixture, reply.status, reply.body) : undefined;
  if (closed?.decided) {
    return { evidence: [...capturedExchanges(reply), ...closed.evidence] };
  }
  const { error } = object(reply.body);
  if (refusedByStatus(reply.status) && typeof error === "string") {
    return { evidence: capturedExchanges(reply) };
  }
  return {
    stop: inconclusive(
      "The request for processing authority neither issued a credential nor returned a decoded OAuth refusal (for example, a timeout, a throttle or an undecoded redirect)."
    ),
  };
}

const recoveryAsksNoProcessing = lifecycleCase(
  "AS-47",
  "recovery-issues-no-processing-authority",
  "After a recovery authorization is issued for a grant, a request for processing authority is refused and issues no credential.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.recover && fixture.read)) {
      return lifecycleControlGap(
        fixture,
        ["recover", "read"],
        "A normal recovery authorization request and a resource read with a presented token."
      );
    }
    const control = await ordinaryControl(fixture);
    if (control.stop) {
      return control.stop;
    }
    const live = await fixture.issue({ ownerId: OWNER });
    if (!live) {
      return notRun(reason.fixture("active-grant", "No active grant to recover."));
    }
    const recovered = await fixture.recover(live.clientId, [live.grantId]);
    const { access_token: recoveryToken } = object(recovered.body);
    if (recovered.status !== 200 || typeof recoveryToken !== "string") {
      return notRun(
        reason.fixture("recovery-credential", "The valid recovery request did not yield a credential to compare against.")
      );
    }
    // Core 1808, bound to the credential recovery returned: it opens no read window (the RS rejects it on a records read)
    // and introspection does not call it active. The processing arm below asks for processing authority afterwards.
    const { read, introspect } = fixture;
    const presented = await recorded(fixture, () => read(recoveryToken));
    if (isNonDecision(presented.value)) {
      return inconclusive(
        `A records read with the recovery credential returned non-decision status ${presented.value}.`
      );
    }
    if (presented.value !== 401 && presented.value !== 403) {
      return fail(
        `A records read with the recovery credential was answered ${presented.value}, not refused: recovery opened a read window.`,
        presented.exchanges
      );
    }
    const inspected = introspect ? await recorded(fixture, () => introspect(recoveryToken)) : undefined;
    if (inspected && object(inspected.value).active !== false) {
      return fail("Introspection did not report the recovery credential inactive.", inspected.exchanges);
    }
    const arm = await requestProcessingAuthority(fixture, false);
    return (
      arm.stop ?? pass([...control.evidence, ...presented.exchanges, ...(inspected?.exchanges ?? []), ...arm.evidence])
    );
  }
);

const restoredAsksNoProcessing = lifecycleCase(
  "AS-44",
  "D1a-restored-history-issues-no-processing-authority",
  "D1a. After a pre-revocation snapshot is restored, a request for processing authority issues no credential or grant.",
  "protocol-visible",
  async (fixture, _query, deployment, _metadata, adapter) => {
    if (!(fixture.captureMain && fixture.restoreMain)) {
      return lifecycleControlGap(fixture, ["captureMain", "restoreMain"], "No declared snapshot controls.");
    }
    const control = await ordinaryControl(fixture);
    if (control.stop) {
      return control.stop;
    }
    const victim = await fixture.issue({});
    if (!victim) {
      return notRun(reason.fixture("isolated-grant", "Could not issue an isolated grant."));
    }
    const snapshot = await fixture.captureMain();
    if (!(await fixture.ownerEnd([victim.grantId], { [victim.grantId]: "keep" })).acknowledged) {
      return notRun(reason.fixture("acknowledged-revocation", "The revocation was not acknowledged."));
    }
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, victim.grantId, "database-only");
    if (stopped) {
      return stopped;
    }
    const arm = await requestProcessingAuthority(fixture, true);
    return arm.stop ?? pass([...control.evidence, ...arm.evidence]);
  },
  { restores: "database-only" }
);

const supersededRefresh = lifecycleCase(
  "AS-44",
  "D1a-superseded-refresh-token-cannot-redeem-after-restore",
  "D1a. A refresh token the AS superseded cannot redeem again after a pre-rotation snapshot is restored.",
  "protocol-visible",
  async (fixture, _query, deployment, _metadata, adapter) => {
    if (!(fixture.captureMain && fixture.restoreMain && fixture.exchangeRefresh)) {
      return lifecycleControlGap(
        fixture,
        ["captureMain", "restoreMain", "exchangeRefresh"],
        "No declared snapshot or refresh controls."
      );
    }
    const { exchangeRefresh } = fixture;
    const initial = await fixture.issue({ refresh: true });
    if (!initial?.refreshToken) {
      return notRun(reason.fixture("refreshable-grant", "No refreshable grant."));
    }
    const snapshot = await fixture.captureMain();
    const rotated = await exchangeRefresh(initial.refreshToken);
    if (rotated.status !== 200 || !rotated.refreshToken || !rotated.accessToken) {
      return notRun(reason.fixture("live-refresh-rotation", "The refresh exchange did not rotate the family."));
    }
    const superseded = initial.refreshToken;
    const stopped = await restoreFromBackup(fixture, adapter, deployment, snapshot, initial.grantId, "database-only");
    if (stopped) {
      return stopped;
    }
    const after = await decidingRun(() => exchangeRefresh(superseded));
    const answer = { status: after.status, body: after.tokenResponseBody };
    if (after.accessToken !== undefined || after.refreshToken !== undefined || tokenDecision(answer.status, answer.body) === "issued") {
      return fail("The superseded refresh token redeemed again after the pre-rotation snapshot was restored.");
    }
    const closed =
      tokenDecision(answer.status, answer.body) === "refused"
        ? undefined
        : await failedClosedAfterRestore(fixture, answer.status, answer.body);
    return tokenDecision(answer.status, answer.body) === "refused" || closed?.decided
      ? pass([...capturedExchanges({ ...after, body: after.tokenResponseBody }), ...(closed?.evidence ?? [])])
      : inconclusive("The superseded refresh token got no decoded refusal after the restore, so no decision was observed.");
  },
  { restores: "database-only" }
);

export const LIFECYCLE_PROCESSING_AUTHORITY_CASES = [
  recoveryAsksNoProcessing,
  restoredAsksNoProcessing,
  supersededRefresh,
] as const;
