// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { capturedExchanges, request } from "../harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { HOUR, T0 } from "./held-data.ts";
import {
  entry,
  lifecycleCase,
  lifecycleControlGap,
  matches,
  object,
  readExchange,
  recorded,
} from "./lifecycle-case.ts";

const RECOVERY = "https://pdpp.dev/grant-lifecycle";
const OWNER = "recovery-fixture-owner";
const CLIENT = "recovery-fixture-client";

/** No status at all or a service failure: the server decided nothing about the request. */
const undecided = (status: number) => status === 0 || status >= 500;

const detail = (ids: readonly string[]) => ({ type: RECOVERY, grant_ids: ids });
const sorted = (ids: readonly string[]) => ids.toSorted((a, b) => a.localeCompare(b, "en"));

async function liveAndEnded(
  fixture: LifecycleFixture
): Promise<readonly [LifecycleGrantFixture, LifecycleGrantFixture] | null> {
  const live = await fixture.issue({ client: CLIENT, ownerId: OWNER });
  const ended = await fixture.issue({ client: CLIENT, ownerId: OWNER });
  if (!(live && ended) || live.clientId !== ended.clientId || live.grantId === ended.grantId) {
    return null;
  }
  await fixture.advanceTo(T0 + HOUR);
  const action = await fixture.ownerEnd([ended.grantId], { [ended.grantId]: "keep" });
  return action.acknowledged ? [live, ended] : null;
}

const discovery = lifecycleCase(
  "AS-47",
  "advertises-lifecycle-recovery-authorization-detail",
  "AS discovery advertises the lifecycle-recovery detail type.",
  "protocol-visible",
  async (fixture) => {
    const response = await request(fixture.metadataUrl, fixture.metadataUrl);
    const types = object(response.json).authorization_details_types_supported;
    // The metadata read is the whole decision, so it is the exchange this pass cites.
    return response.status === 200 && Array.isArray(types) && types.includes(RECOVERY)
      ? pass([response.evidence])
      : fail("RFC 8414 metadata omits the lifecycle recovery detail type.");
  }
);

const requestShapes = lifecycleCase(
  "AS-47",
  "rejects-malformed-and-unapproved-recovery-details",
  "Recovery accepts the requesting client's active and ended grants, and refuses malformed or unauthorized grant sets without identifying the offending grant.",
  "protocol-visible",
  async (fixture) => {
    const probe = fixture.recoveryProbe;
    if (!(probe && fixture.ordinaryDetail)) {
      return lifecycleControlGap(
        fixture,
        ["recoveryProbe", "ordinaryDetail"],
        "No ordinary staged recovery and mixed-selection request probes."
      );
    }
    const pair = await liveAndEnded(fixture);
    const otherClient = await fixture.issue({ client: "distinct-fixture-client", ownerId: OWNER });
    const otherOwner = await fixture.issue({ client: CLIENT, ownerId: "distinct-fixture-owner" });
    if (!(pair && otherClient && otherOwner)) {
      return notRun(
        reason.fixture(
          "active-and-ended-grants-with-distinct-parties",
          "Could not arrange active and ended grants, a distinct client, and a distinct owner."
        )
      );
    }
    const [live, ended] = pair;
    const control = await probe.stage(live.clientId, OWNER, [detail([live.grantId, ended.grantId])]);
    if (!(control.approve && control.review)) {
      return undecided(control.status)
        ? inconclusive("The valid recovery request got no decision, so it cannot show what recovery refuses.")
        : fail("Recovery did not accept the active and ended grants of the same authenticated owner and client.");
    }
    // An observed leak fails the case; a request that got no decision is only left unverified at the end.
    let noDecision = false;
    const staged = [control];
    const signedOut = await probe.stage(live.clientId, null, [detail([ended.grantId])]);
    staged.push(signedOut);
    if (signedOut.review || signedOut.approve) {
      return fail("The recovery request reached owner review without an authenticated owner.");
    }
    noDecision = undecided(signedOut.status);
    const invalid: readonly (readonly Readonly<Record<string, unknown>>[])[] = [
      [detail([])],
      [detail([""])],
      [detail([live.grantId, live.grantId])],
      [{ type: RECOVERY, grant_ids: live.grantId }],
      [detail([live.grantId]), fixture.ordinaryDetail],
      [{ ...detail([live.grantId]), processing_permissions: ["https://fixture.invalid/processing/unsupported"] }],
      [detail([live.grantId, otherClient.grantId])],
      [detail([live.grantId, otherOwner.grantId])],
      [detail([live.grantId, "unissued-recovery-fixture-id"])],
    ];
    for (const authorizationDetails of invalid) {
      // biome-ignore lint/performance/noAwaitInLoops: Each staged request must get its own response on the same fixture.
      const denied = await probe.stage(live.clientId, OWNER, authorizationDetails);
      staged.push(denied);
      const wire = object(denied.body);
      const named = authorizationDetails
        .flatMap((row) => (Array.isArray(row.grant_ids) ? row.grant_ids : []))
        .filter((id): id is string => typeof id === "string" && id.length > 0);
      if (undecided(denied.status) && !(denied.approve || denied.review)) {
        noDecision = true;
        continue;
      }
      if (
        denied.status !== 400 ||
        wire.error !== "invalid_authorization_details" ||
        denied.approve ||
        denied.review ||
        named.some((id) => JSON.stringify(wire).includes(id))
      ) {
        return fail("A malformed, mixed, foreign, or unknown recovery request was not refused generically.");
      }
    }
    return noDecision
      ? inconclusive("A recovery request got no decision (no status or a service error), so its refusal is not shown.")
      : pass(capturedExchanges(...staged));
  }
);

function reviewedFacts(grant: LifecycleGrantFixture) {
  const issued = object(grant.issuedGrant);
  return {
    grantId: grant.grantId,
    clientId: grant.clientId,
    sourceId: object(issued.source).id,
    purpose: issued.purpose_description ?? issued.purpose_code,
    issuedAt: issued.issued_at,
  };
}

const reviewBinding = lifecycleCase(
  "AS-47",
  "recovery-review-and-retained-approval-bind-exact-scope",
  "Recovery review presents the granted facts and binds the exact approved grant set and client to retained evidence.",
  "adapter-observed",
  async (fixture) => {
    const probe = fixture.recoveryProbe;
    const pair = probe && (await liveAndEnded(fixture));
    if (!(probe && pair) || pair.some(({ issuedGrant }) => issuedGrant === undefined)) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.recoveryProbe",
          "No staged recovery review and independently observed issued grant facts."
        )
      );
    }
    const [live] = pair;
    const ids = pair.map(({ grantId }) => grantId);
    const staged = await probe.stage(live.clientId, OWNER, [detail(ids)]);
    const expected = pair.map(reviewedFacts);
    if (
      !staged.approve ||
      staged.review?.grants.length !== expected.length ||
      expected.some((row) => !staged.review?.grants.some((actual) => isDeepStrictEqual(row, actual)))
    ) {
      return fail("Owner review did not present the client, source, purpose and issue date for every requested grant.");
    }
    const { operations } = staged.review;
    // A statement that is wrong fails; a missing statement limits credit but cannot hide a contradiction.
    if (operations && !isDeepStrictEqual(sorted(operations), ["erase", "query", "report"])) {
      return fail("Owner review did not distinguish lifecycle-only operations from read and processing authority.");
    }
    const approval = await staged.approve();
    const binding = { clientId: live.clientId, grantIds: sorted(ids) };
    const changed = [approval.approved, approval.retained].some(
      (observed) =>
        observed !== undefined &&
        !isDeepStrictEqual({ clientId: observed.clientId, grantIds: sorted(observed.grantIds) }, binding)
    );
    if (changed) {
      return fail("The approved revision or retained consent changed the recovery client or granted set.");
    }
    if (!operations) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.recoveryProbe",
          "This adapter does not capture structured recovery operation statements on the review surface."
        )
      );
    }
    if (!(approval.approved && approval.retained)) {
      return notRun(
        reason.fixture(
          "independent-approval-and-retained-consent-captures",
          "No observation of both the immutable approval and retained consent bindings."
        )
      );
    }
    return approval.status === 200
      ? pass(capturedExchanges(staged, approval))
      : inconclusive(
          "No successful approval with observation of both the immutable approval and retained consent bindings."
        );
  }
);

async function observeRecoveryReads(
  read: NonNullable<LifecycleFixture["readObservation"]>,
  credentials: readonly string[]
) {
  let allRefused = true;
  const exchanges: Evidence[] = [];
  for (const credential of credentials) {
    // biome-ignore lint/performance/noAwaitInLoops: preserve a decoded result before any later unavailable probe.
    const observation = await read(credential);
    exchanges.push(...readExchange(observation));
    if (observation.decodedDecision && observation.status >= 200 && observation.status < 300) {
      return { result: "served" as const, exchanges };
    }
    allRefused &&= observation.decodedDecision && [401, 403].includes(observation.status);
  }
  return { result: allRefused ? ("all-refused" as const) : ("undecided" as const), exchanges };
}

const recoveryDoesNotIssueGrant = lifecycleCase(
  "AS-47",
  "recovery-does-not-create-or-reopen-data-grant",
  "Approving recovery preserves the existing data-grant inventory and read lifecycle.",
  "adapter-observed",
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Independently observed failures are decided before later probes.
  async (fixture, query) => {
    const probe = fixture.recoveryProbe;
    if (!(probe?.inventory && fixture.recover && fixture.introspect && fixture.readObservation)) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.recoveryProbe.inventory",
          "No data-grant inventory and ordinary read/introspection controls."
        )
      );
    }
    const read = fixture.readObservation.bind(fixture);
    const canRead = async (credential: string) => {
      const reply = await read(credential);
      return reply.decodedDecision && reply.status === 200;
    };
    const pair = await liveAndEnded(fixture);
    if (!pair) {
      return notRun(
        reason.fixture("active-and-revoked-same-client-grants", "No active and revoked same-client grants.")
      );
    }
    const [live, ended] = pair;
    const spent = await fixture.issue({ client: live.clientId, ownerId: OWNER, accessMode: "single_use" });
    if (!spent || spent.expiresAt <= spent.tokenExpiresAt || !(await canRead(spent.accessToken))) {
      return notRun(
        reason.fixture(
          "single-use-window-before-underlying-grant-expiry",
          "No observed single-use window with a later underlying grant expiry."
        )
      );
    }
    await fixture.advanceTo(spent.tokenExpiresAt);
    if (!matches(entry(await query(spent), spent), "window_closed", "permitted")) {
      return notRun(
        reason.fixture(
          "closed-single-use-window-with-live-grant",
          "The single-use read window was not closed while its underlying grant remained in force."
        )
      );
    }
    // The positive control reads with the live grant's own token while the server still states it live. After
    // the clock has passed that token's stated expiry, the control uses a token refreshed for the same grant,
    // when the product issued a refresh token. Any inventory change from the refresh is taken before recovery.
    let liveToken: string | undefined = live.accessToken;
    if (!(await canRead(liveToken))) {
      const refreshed =
        live.refreshToken && fixture.exchangeRefresh ? await fixture.exchangeRefresh(live.refreshToken) : null;
      liveToken = refreshed?.status === 200 ? refreshed.accessToken : undefined;
      // The refreshed token is a control for the same live grant only when both the refresh answer and the
      // product's introspection of that token name exactly the live grant and its client.
      const introspected = liveToken ? object(await fixture.introspect(liveToken)) : {};
      const sameGrant =
        onlyGrant(refreshed?.tokenResponseBody) === live.grantId &&
        introspected.active === true &&
        introspected.client_id === live.clientId &&
        onlyGrant(introspected) === live.grantId;
      if (liveToken && !(sameGrant && (await canRead(liveToken)))) {
        liveToken = undefined;
      }
    }
    const before = await probe.inventory(OWNER, live.clientId);
    if (!(liveToken && [live, ended, spent].every(({ grantId }) => before.includes(grantId)))) {
      return notRun(
        reason.fixture(
          "matching-inventory-and-working-read",
          "The data-grant inventory or positive read control is missing."
        )
      );
    }
    const result = await fixture.recover(live.clientId, [live.grantId, ended.grantId, spent.grantId]);
    const token = object(result.body).access_token;
    if (result.status !== 200 || typeof token !== "string") {
      return undecided(result.status)
        ? inconclusive("The valid recovery request got no decision, so what it opens cannot be judged.")
        : fail("The valid recovery request did not yield a credential.");
    }
    const after = await probe.inventory(OWNER, live.clientId);
    const newAuthority = () => fail("Lifecycle recovery created a data grant or reopened authority to read.");
    if (!isDeepStrictEqual(sorted(before), sorted(after))) {
      return newAuthority();
    }
    const { result: reads, exchanges: readExchanges } = await observeRecoveryReads(read, [
      spent.accessToken,
      ended.accessToken,
      token,
    ]);
    if (reads === "served") {
      return newAuthority();
    }
    const { value: introspectedBody, exchanges: introspection } = await recorded(fixture, async () =>
      fixture.introspect?.(token)
    );
    const introspected = object(introspectedBody);
    if (introspected.active === true) {
      return newAuthority();
    }
    const contradicts = (answer: ReturnType<typeof entry>, readState: string, endedAt?: number) =>
      typeof answer.assessed_at === "string" &&
      typeof answer.read_state === "string" &&
      typeof answer.held_data === "string" &&
      !matches(answer, readState, "permitted", endedAt);
    const endedResponse = await query(ended, {}, token);
    const endedAnswer = entry(endedResponse, ended);
    if (contradicts(endedAnswer, "revoked", T0 + HOUR)) {
      return newAuthority();
    }
    const spentResponse = await query(spent, {}, token);
    const spentAnswer = entry(spentResponse, spent);
    if (contradicts(spentAnswer, "window_closed")) {
      return newAuthority();
    }
    // The denials only isolate recovery if the same read surface still works and answers with a refusal.
    if (!(await canRead(liveToken))) {
      return notRun(
        reason.fixture(
          "successful-unchanged-live-grant-read",
          "No healthy read of the unchanged live grant after recovery to show the denials are specific."
        )
      );
    }
    if (
      !(matches(endedAnswer, "revoked", "permitted", T0 + HOUR) && matches(spentAnswer, "window_closed", "permitted"))
    ) {
      return inconclusive(
        "The lifecycle answer for the ended or spent grant after recovery was missing or undecodable, so its state is unknown."
      );
    }
    return reads === "all-refused" && introspected.active === false
      ? pass([
          ...capturedExchanges(result),
          ...readExchanges,
          ...introspection,
          endedResponse.evidence,
          spentResponse.evidence,
        ])
      : inconclusive(
          "A read or introspection after recovery gave no authorization refusal or inactive answer (redirect or no decodable response)."
        );
  }
);

export const LIFECYCLE_RECOVERY_EVIDENCE_CASES = [
  discovery,
  requestShapes,
  reviewBinding,
  recoveryDoesNotIssueGrant,
] as const;

/** The single grant id an answer's authorization_details name, or undefined when it names none or several. */
function onlyGrant(body: unknown): string | undefined {
  const details = object(body).authorization_details;
  const ids = Array.isArray(details) ? [...new Set(details.map((row) => object(object(row).grant).grant_id))] : [];
  return ids.length === 1 && typeof ids[0] === "string" ? ids[0] : undefined;
}
