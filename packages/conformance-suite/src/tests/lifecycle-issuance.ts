// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { IssuancePath, LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { fail, pass, unsupported } from "../harness/runner.ts";
import { HOUR, T0, unverified } from "./held-data.ts";
import { entry, lifecycleCase, object } from "./lifecycle-case.ts";

async function revokeForRestore(fixture: LifecycleFixture, grant: LifecycleGrantFixture): Promise<boolean> {
  await fixture.advanceTo(T0 + 2 * HOUR);
  return (await fixture.ownerEnd([grant.grantId], { [grant.grantId]: "keep" })).acknowledged;
}

function refusedIssuance(status: number, body: unknown): boolean {
  const response = object(body);
  return status >= 400 && response.access_token === undefined && response.refresh_token === undefined;
}

const restoredIssuance = (path: IssuancePath) => lifecycleCase(
  "AS-44",
  `D1a-no-${path}-issuance-from-restored-history`,
  `D1a. A correctly staged ${path} cannot issue or re-deliver credentials from a pre-revocation snapshot.`,
  "protocol-visible",
  async (fixture, _query, deployment) => {
    const support = path === "authorization-code" ? undefined : deployment.capabilities?.[path];
    if (support?.supported === false && support.source.trim()) {
      return unsupported(`${path} absent (${support.source}).`);
    }
    if (!(fixture.stageIssuance && fixture.captureMain && fixture.restoreMain)) {
      return unverified("No staged issuance and declared snapshot controls for this path.");
    }
    const control = await fixture.issue({});
    const victim = await fixture.issue({});
    if (!(control && victim)) { return unverified("Could not issue isolated grant and control."); }
    const live = await fixture.stageIssuance(path, control);
    const paused = await fixture.stageIssuance(path, victim);
    if (!(live && paused)) { return unverified("Exchange and control could not be staged."); }
    const positive = await live();
    if (positive.status < 200 || positive.status >= 300 || typeof object(positive.body).access_token !== "string") {
      return unverified("An identical exchange did not demonstrate issuance under the unaffected control.");
    }
    const snapshot = await fixture.captureMain();
    if (!(await revokeForRestore(fixture, victim))) {
      return unverified("The revocation was not acknowledged.");
    }
    await fixture.restoreMain(snapshot);
    const after = await paused();
    return refusedIssuance(after.status, after.body)
      ? pass() : fail("A staged exchange issued a credential from the restored pre-revocation snapshot.");
  }
);

const restoredRefresh = lifecycleCase(
  "AS-44",
  "D1a-refresh-cannot-revive-revoked-grant",
  "D1a. A pre-revocation snapshot cannot revive an acknowledged revoked grant through refresh.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.captureMain && fixture.restoreMain && fixture.exchangeRefresh && fixture.introspect)) {
      return unverified("No declared snapshot, introspection, or refresh controls.");
    }
    const initial = await fixture.issue({ refresh: true });
    if (!initial?.refreshToken) {
      return unverified("No refreshable grant.");
    }
    const rotated = await fixture.exchangeRefresh(initial.refreshToken);
    if (!rotated.refreshToken || !rotated.accessToken || rotated.status !== 200) {
      return unverified("No live refresh control.");
    }
    const snapshot = await fixture.captureMain();
    if (!(await revokeForRestore(fixture, initial))) {
      return unverified("The revocation was not acknowledged.");
    }
    await fixture.restoreMain(snapshot);
    const after = await fixture.exchangeRefresh(rotated.refreshToken);
    if (after.status < 400 || after.accessToken !== undefined || after.refreshToken !== undefined ||
        object(await fixture.introspect(rotated.accessToken)).active === true) {
      return fail("A restored family returned credentials or active introspection for the revoked grant.");
    }
    return pass();
  }
);

const restoredWrite = lifecycleCase(
  "AS-44",
  "D1a-restored-token-cannot-authenticate-lifecycle-write",
  "D1a. A lifecycle write is rejected when only a stale snapshot would make its covering credential current.",
  "protocol-visible",
  async (fixture, query) => {
    if (!(fixture.captureMain && fixture.restoreMain && fixture.introspect)) {
      return unverified("No declared snapshot, token, or introspection controls.");
    }
    const grant = await fixture.issue({});
    if (!grant || object(await fixture.introspect(grant.accessToken)).active !== true) {
      return unverified("No valid pre-revocation credential.");
    }
    const snapshot = await fixture.captureMain();
    if (!(await revokeForRestore(fixture, grant))) {
      return unverified("The revocation was not acknowledged.");
    }
    await fixture.restoreMain(snapshot);
    const attempt = await query(grant, { pdpp_disposition: "delete" });
    const error = entry(attempt, grant).error;
    return attempt.status >= 400 || error === "current_authentication_required"
      ? pass() : fail("A credential made current only by restoration authenticated a new lifecycle write.");
  }
);

const restoredPackageFanout = lifecycleCase(
  "AS-44",
  "D1a-package-fanout-cannot-revive-revoked-child",
  "D1a. Direct package fan-out fails for a revoked child restored as live in the main store.",
  "protocol-visible",
  async (fixture, _query, deployment) => {
    const support = deployment.capabilities?.packages;
    if (support?.supported === false && support.source.trim()) {
      return unsupported(`Package fan-out absent (${support.source}).`);
    }
    if (!(fixture.issuePackage && fixture.readPackageChild && fixture.captureMain && fixture.restoreMain)) {
      return unverified("No package fan-out and declared snapshot controls.");
    }
    const bundle = await fixture.issuePackage();
    if (!bundle) { return unverified("No two-child package."); }
    const [child] = bundle.children;
    if ((await fixture.readPackageChild(bundle.accessToken, child.grantId)) !== 200) {
      return unverified("No successful direct fan-out before revocation.");
    }
    const snapshot = await fixture.captureMain();
    if (!(await revokeForRestore(fixture, child))) { return unverified("The child revocation was not acknowledged."); }
    await fixture.restoreMain(snapshot);
    return (await fixture.readPackageChild(bundle.accessToken, child.grantId)) >= 400
      ? pass() : fail("Direct fan-out revived a child's revoked read authority.");
  }
);

const restoredSingleUse = lifecycleCase(
  "AS-44",
  "D1a-no-second-code-redemption-or-single-use-window",
  "D1a. A pre-redemption snapshot cannot open another single-use read window or redeem the same code again.",
  "protocol-visible",
  async (fixture) => {
    if (!(fixture.stageSingleUseCode && fixture.captureMain && fixture.restoreMain && fixture.read)) {
      return unverified("No normal staged single-use authorization, declared snapshot and read controls.");
    }
    const redeem = await fixture.stageSingleUseCode();
    if (!redeem) { return unverified("No approved unused code for one read window."); }
    const snapshot = await fixture.captureMain();
    const first = await redeem();
    const token = object(first.body).access_token;
    if (first.status !== 200 || typeof token !== "string" || await fixture.read(token) !== 200) {
      return unverified("No first redemption and usable single-use window.");
    }
    await fixture.restoreMain(snapshot);
    const after = await redeem();
    return refusedIssuance(after.status, after.body)
      ? pass() : fail("The consumed grant or redeemed code opened another read window after restoration.");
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
