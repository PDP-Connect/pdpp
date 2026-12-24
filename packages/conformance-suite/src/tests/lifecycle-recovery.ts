// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import { isStop, stopEvidence, stopOutcomeOf } from "../harness/case-stop.ts";
import { capturedExchanges, request } from "../harness/http.ts";
import { OwnerPageRefusal } from "../harness/owner-page-notice.ts";
import type { CapturedExchange } from "../harness/http-evidence-shape.ts";
import type { LifecycleFixture, LifecycleGrantFixture } from "../harness/lifecycle-deployment.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { judgeProseReading } from "./prose-reading.ts";
import { judgeRecoveryPage, recoveryPageReadingOf } from "./recovery-page-reading.ts";
import {
  endsWithWindow,
  entry,
  lifecycleCase,
  lifecycleControlGap,
  matches,
  object,
  readExchange,
  realTimeClock,
  recorded,
  time,
  windowClosed,
} from "./lifecycle-case.ts";
import { advance, lifecycleClock, productNow } from "./lifecycle-clock.ts";
import { REAL_EXPIRY_CLIENT, recordedWithinRequest } from "./lifecycle-real-expiry.ts";
import { missingLifetime, usableLifetime } from "./real-lifetime.ts";

const RECOVERY = "https://pdpp.dev/grant-lifecycle";
export const OWNER = "recovery-fixture-owner";

/** No status at all or a service failure: the server decided nothing about the request. */
const undecided = (status: number) => status === 0 || status >= 500;

/**
 * Core 1804 and 1806 fix the error code, not the concrete client-error status, nor where the refusal reaches the app. A
 * refusal can come as a client error to the app's own request, or as the error the owner's page sends the app to its
 * registered callback with (a redirect, status 302 or 303, whose body is that callback's error): either way no review was
 * reached and no approval was offered, which the checks above already require.
 */
export function classifyRecoveryRefusal(
  reply: { readonly status: number; readonly body: unknown; readonly approve?: unknown; readonly review?: unknown },
  named: readonly string[]
): "refused" | "wrong" | "undecided" {
  if (reply.approve || reply.review) {
    return "wrong";
  }
  if (undecided(reply.status)) {
    return "undecided";
  }
  const wire = object(reply.body);
  if (named.some((id) => JSON.stringify(wire).includes(id))) {
    return "wrong";
  }
  if (reply.status === 408 || reply.status === 429) {
    return "undecided";
  }
  const clientError = reply.status >= 400 && reply.status < 500;
  const redirectedToApp = reply.status === 302 || reply.status === 303;
  return (clientError || redirectedToApp) && wire.error === "invalid_authorization_details" ? "refused" : "wrong";
}

const detail = (ids: readonly string[]) => ({ type: RECOVERY, grant_ids: ids });
const sorted = (ids: readonly string[]) => ids.toSorted((a, b) => a.localeCompare(b, "en"));

/**
 * A second client or owner the fixture cannot provide ends only the shapes that name it. The rest of the case still
 * judges the constructible shapes. Any other stop (a failed setup step) still ends the case.
 */
/**
 * Why a contrast grant is missing, redacted: only the suite's own outcome kind and, for a control stop, its
 * registered reason code. Never a grant, client, owner, session or product prose, so the next live round can
 * tell "issue returned no grant" apart from "the kit declared no such control" without leaking fixture data.
 */
export type ContrastMissing = "issue returned no grant" | "issued to the same client" | `control stop ${string}`;

/** Missing independently observed ownership contrasts cannot establish the entire record. */
export function missingRecoveryOwnershipEvidence(
  foreignClient: ContrastMissing | null,
  otherOwner: ContrastMissing | null,
  observed: readonly Evidence[] = []
) {
  if (!(foreignClient || otherOwner)) return null;
  const missing = [
    ...(foreignClient ? [`different-client grant (${foreignClient})`] : []),
    ...(otherOwner ? [`different-owner grant (${otherOwner})`] : []),
  ].join(" and ");
  return notRun(reason.fixture(
    "recovery-independent-owner-client-contrasts",
    `An independently observed different-client grant and different-owner grant are both required for this decision; missing: ${missing}.`
  ), observed);
}

async function issueIfProvided(
  fixture: LifecycleFixture,
  options: Parameters<LifecycleFixture["issue"]>[0]
): Promise<{ grant: LifecycleGrantFixture | null; missing: ContrastMissing | null; evidence: readonly Evidence[] }> {
  try {
    const grant = await fixture.issue(options);
    return grant ? { grant, missing: null, evidence: [] } : { grant: null, missing: "issue returned no grant", evidence: [] };
  } catch (error) {
    if (isStop(error)) {
      const stopped = stopOutcomeOf(error);
      if (stopped.outcome === "not-run" && stopped.reason.code.startsWith("control:")) {
        return { grant: null, missing: `control stop ${stopped.reason.code}`, evidence: stopEvidence(error) };
      }
    }
    throw error;
  }
}

/** The moments the ending request was sent and answered; the product's recorded ending must lie inside them. */
interface EndWindow {
  readonly sentAt: number;
  readonly receivedAt: number;
}

/**
 * Real-time case (see realTimeClock): the ended grant is ended by its owner once the first real hour has passed,
 * and the kit waits on the product's own clock. Both grants stay on the fixture's client, which the staged recovery
 * probe requires. The product's clock is never moved.
 */
async function liveAndEnded(
  fixture: LifecycleFixture,
  options: { readonly refresh?: boolean } = {}
): Promise<readonly [LifecycleGrantFixture, LifecycleGrantFixture, EndWindow] | null> {
  const clock = realTimeClock();
  // No client label: the fixture's primary client, the one the staged recovery probe is bound to.
  const live = await fixture.issue({ ownerId: OWNER, ...(options.refresh && { refresh: true }) });
  const ended = await fixture.issue({ ownerId: OWNER });
  if (!(live && ended) || live.clientId !== ended.clientId || live.grantId === ended.grantId) {
    return null;
  }
  await fixture.advanceTo(clock.T0 + clock.HOUR);
  const sentAt = productNow(fixture);
  const action = await fixture.ownerEnd([ended.grantId], { [ended.grantId]: "keep" });
  return action.acknowledged ? [live, ended, { sentAt, receivedAt: productNow(fixture) }] : null;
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
      : fail("RFC 8414 metadata omits the lifecycle recovery detail type.", [response.evidence]);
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
    if (!pair) {
      return notRun(
        reason.fixture(
          "active-and-ended-grants-with-distinct-parties",
          "Could not arrange active and ended grants for the same owner and client."
        )
      );
    }
    // A distinct client or owner this fixture cannot provide leaves its shape unconstructed. That shape is reported
    // as unverified (the second owner case), and the other shapes are still judged.
    // The expiry client is a different client of this server, so its grant is a foreign-client shape.
    const otherClientIssue = await issueIfProvided(fixture, { client: REAL_EXPIRY_CLIENT, ownerId: OWNER });
    const otherOwnerIssue = await issueIfProvided(fixture, { ownerId: "distinct-fixture-owner" });
    // A grant the server issued to the same client is no foreign grant: that shape stays unconstructed.
    const sameClient = otherClientIssue.grant?.clientId === pair[0].clientId;
    const otherClient = sameClient ? null : otherClientIssue.grant;
    const otherOwner = otherOwnerIssue.grant;
    const [live, ended] = pair;
    const control = await decidingRun(() => probe.stage(live.clientId, OWNER, [detail([live.grantId, ended.grantId])]));
    if (!(control.approve && control.review)) {
      return undecided(control.status)
        ? inconclusive("The valid recovery request got no decision, so it cannot show what recovery refuses.")
        : fail("Recovery did not accept the active and ended grants of the same authenticated owner and client.");
    }
    // An observed leak fails the case; a request that got no decision is only left unverified at the end.
    let noDecision = false;
    const staged = [control];
    const signedOut = await decidingRun(() => probe.stage(live.clientId, null, [detail([ended.grantId])]));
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
      ...(otherClient ? [[detail([live.grantId, otherClient.grantId])]] : []),
      ...(otherOwner ? [[detail([live.grantId, otherOwner.grantId])]] : []),
      [detail([live.grantId, "unissued-recovery-fixture-id"])],
    ];
    for (const authorizationDetails of invalid) {
      let denied: Awaited<ReturnType<typeof probe.stage>>;
      try {
        denied = await decidingRun(() => probe.stage(live.clientId, OWNER, authorizationDetails));
      } catch (error) {
        // The refusal can be shown to the owner instead of the app. Only the required code counts as the required refusal.
        if (!(error instanceof OwnerPageRefusal && error.notice.code === "invalid_authorization_details")) throw error;
        if (error.singlesOut) {
          return fail("The owner's page named which grant of a refused recovery request failed.");
        }
        continue;
      }
      staged.push(denied);
      const named = authorizationDetails
        .flatMap((row) => (Array.isArray(row.grant_ids) ? row.grant_ids : []))
        .filter((id): id is string => typeof id === "string" && id.length > 0);
      const decision = classifyRecoveryRefusal(denied, named);
      if (decision === "undecided") {
        noDecision = true;
        continue;
      }
      if (decision === "wrong") {
        return fail("A malformed, mixed, foreign, or unknown recovery request was not refused generically.");
      }
    }
    const coverage = missingRecoveryOwnershipEvidence(sameClient ? "issued to the same client" : otherClientIssue.missing, otherOwnerIssue.missing,
      [...otherClientIssue.evidence, ...otherOwnerIssue.evidence]);
    if (coverage) return coverage;
    return noDecision
      ? inconclusive("A recovery request got no decision (no status, timeout, throttle or service error).")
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

/** Every object in the raw page that has the grant id as one of its own string values. */
function objectsNaming(node: unknown, grantId: string): Record<string, unknown>[] {
  if (Array.isArray(node)) {
    return node.flatMap((item) => objectsNaming(item, grantId));
  }
  if (typeof node !== "object" || node === null) {
    return [];
  }
  const own = node as Record<string, unknown>;
  const named = Object.values(own).includes(grantId) ? [own] : [];
  return [...named, ...Object.values(own).flatMap((value) => objectsNaming(value, grantId))];
}

/** Every string value under a node, at any depth. The page's field names are the product's; only its words are read. */
function stringsUnder(node: unknown): string[] {
  if (typeof node === "string") {
    return [node];
  }
  if (typeof node !== "object" || node === null) {
    return [];
  }
  return Object.values(node).flatMap(stringsUnder);
}

/**
 * The facts of a grant that the raw review page does not show beside that grant's id: client, source, purpose and
 * issue date, each read as a string the product itself returned. Empty when every fact is shown.
 */
export function factsMissingFromPage(page: unknown, facts: ReturnType<typeof reviewedFacts>): string[] {
  const wanted = [
    ["client", facts.clientId],
    ["source", facts.sourceId],
    ["purpose", facts.purpose],
    ["issue date", facts.issuedAt],
  ] as const;
  const shown = objectsNaming(page, facts.grantId).map((row) => new Set(stringsUnder(row)));
  if (shown.length === 0) {
    return ["grant"];
  }
  return wanted
    .filter(([, value]) => !shown.some((strings) => typeof value === "string" && strings.has(value)))
    .map(([name]) => name);
}

/** The client as the review names it for this grant: its display name when the review has one, else its id. */
function clientShownFor(page: unknown, facts: ReturnType<typeof reviewedFacts>): string {
  for (const row of objectsNaming(page, facts.grantId)) {
    const client = row.client as { client_id?: unknown; display_name?: unknown } | undefined;
    if (typeof client?.display_name === "string" && client.display_name !== "") return client.display_name;
    if (typeof client?.client_id === "string") return client.client_id;
  }
  return facts.clientId;
}

/** Stage the owner's recovery review for the fixture's live and ended grants, without approving it. */
async function stageReview(fixture: LifecycleFixture) {
  const probe = fixture.recoveryProbe;
  const pair = probe && (await liveAndEnded(fixture));
  if (!(probe && pair) || [pair[0], pair[1]].some(({ issuedGrant }) => issuedGrant === undefined)) {
    return {
      staged: undefined,
      pair: undefined,
      verdict: notRun(
        reason.control(
          "lifecycleDeployment.open.recoveryProbe",
          "No staged recovery review and independently observed issued grant facts."
        )
      ),
    };
  }
  const [live] = pair;
  const staged = await probe.stage(live.clientId, OWNER, [detail([pair[0].grantId, pair[1].grantId])]);
  return { staged, pair: [pair[0], pair[1]] as const, verdict: undefined };
}

const reviewShowsGrantFacts = lifecycleCase(
  "AS-47",
  "recovery-review-shows-each-grants-facts",
  "Before approval the recovery review shows the client, source, purpose and issue date of each requested grant.",
  "adapter-observed",
  async (fixture) => {
    const { staged, pair, verdict } = await stageReview(fixture);
    if (!(staged && pair)) {
      return verdict ?? notRun(reason.control("lifecycleDeployment.open.recoveryProbe", "No staged recovery review."));
    }
    const expected = pair.map(reviewedFacts);
    if (!staged.review) {
      return notRun(
        reason.fixture("recovery-review-capture", "The staged request produced no owner review to read the grants from.")
      );
    }
    // The product's own page decides: its raw body, read as the owner's review, must show each grant's facts. The
    // adapter's repackaged rows only corroborate (a disagreement fails the case; agreement alone never passes it).
    const { exchange } = staged.review;
    if (!exchange) {
      return notRun(
        reason.fixture(
          "recovery-review-raw-page",
          "The owner's raw read of the review page, so the grants' facts are read from what the product returned."
        )
      );
    }
    const unshown = expected.flatMap((row) =>
      factsMissingFromPage(exchange.body, row).map((name) => `${name} of grant ${row.grantId}`)
    );
    // When the owner read the review on a page, the page's own facts are judged too: the app's name, and for each grant a
    // row with the source (by the name the server's record gives it), the purpose and the issue day (recovery-page-reading.ts).
    const page = staged.review.page;
    if (page) {
      const reading = recoveryPageReadingOf(page.screen.body);
      if (!reading) {
        return notRun(
          reason.fixture(
            "recovery-review-page-reading",
            "The owner's page read of the recovery review carried no requesting app's name and rows of text and date."
          )
        );
      }
      const judged = judgeRecoveryPage(
        reading,
        page.sources.body,
        clientShownFor(exchange.body, reviewedFacts(pair[0])),
        expected
      );
      if (judged.unrecorded) {
        return notRun(
          reason.fixture(
            "recovery-source-name-record",
            "The server's own record (GET /owner/sources) gives no name for a requested source, so the name the page shows cannot be checked."
          )
        );
      }
      const absent = [
        ...(judged.client ? ["client"] : []),
        ...judged.missing.flatMap((names, index) => names.map((name) => `${name} of grant ${expected[index]?.grantId}`)),
        ...judged.extra.map((text) => `a row for an access the request did not name ("${text}")`),
      ];
      if (absent.length > 0) {
        return fail(
          `The recovery page the owner reads did not show: ${absent.join(", ")}.`,
          capturedExchanges(staged, exchange, page.screen, page.sources)
        );
      }
    }
    const shown = staged.review.grants;
    const rowsAgree =
      shown.length === expected.length && expected.every((row) => shown.some((actual) => isDeepStrictEqual(row, actual)));
    return unshown.length === 0 && rowsAgree
      ? pass(capturedExchanges(staged, exchange, page?.screen, page?.sources))
      : fail(
          unshown.length > 0
            ? `The owner review page did not present: ${unshown.join(", ")}.`
            : "Owner review did not present the client, source, purpose and issue date for every requested grant.",
          capturedExchanges(exchange)
        );
  }
);

const RECOVERY_READING = "recovery-review-statement";

const reviewStatesOperations = lifecycleCase(
  "AS-47",
  "recovery-review-states-lifecycle-only-operations",
  "The recovery review states that recovery permits lifecycle queries, erasure reports and client-conveyed erasure requests and gives no read or processing authority.",
  "adapter-observed",
  async (fixture, _query, deployment) => {
    const { staged, verdict } = await stageReview(fixture);
    if (!staged) {
      return verdict ?? notRun(reason.control("lifecycleDeployment.open.recoveryProbe", "No staged recovery review."));
    }
    const { operations, prose } = staged.review ?? {};
    // A structured statement that is wrong fails; the words are otherwise read by a person (Core 1804 fixes no fields).
    if (operations) {
      return isDeepStrictEqual(sorted(operations), ["erase", "query", "report"])
        ? pass(capturedExchanges(staged, staged.review?.exchange))
        : fail("Owner review did not distinguish lifecycle-only operations from read and processing authority.");
    }
    if (!prose) {
      return notRun(
        reason.fixture("recovery-review-statement", "The owner review's statement of what recovery permits was not captured.")
      );
    }
    return judgeProseReading({
      name: RECOVERY_READING,
      core: "Core 1804",
      lines: prose,
      reading: deployment.proseReadings?.[RECOVERY_READING],
      clauses: [
        { id: "permits-lifecycle-queries", text: "states recovery permits lifecycle queries for those grants" },
        { id: "permits-erasure-reports", text: "states recovery permits erasure reports" },
        {
          id: "permits-client-conveyed-erasure-requests",
          text: "states recovery permits client-conveyed erasure requests",
        },
        { id: "no-read-authority", text: "states recovery gives no read authority" },
        { id: "no-processing-authority", text: "states recovery gives no processing authority" },
      ],
    });
  }
);

const REESTABLISH_FIELDS = ["client_id", "source_id", "issued_at"] as const;

/**
 * One owner read of the history route after a recovery approval. It lists, when the history is not current, the grants
 * that re-establishing would end; each entry for an approved grant must agree with the facts the owner reviewed. It
 * carries no recovery approval, operations or scope, so it can contradict the review but cannot confirm it.
 */
async function readHistoryAfterApproval(
  fixture: LifecycleFixture,
  grants: readonly LifecycleGrantFixture[]
): Promise<{ readonly contradiction?: string; readonly detail?: string; readonly evidence: Evidence[] }> {
  const read = fixture.readRestoreHistory;
  if (!read) {
    return { detail: "The adapter offers no owner history read.", evidence: [] };
  }
  const reply = await decidingRun(() => read());
  const evidence = capturedExchanges(reply);
  const wire = object(reply.body);
  const entries = Array.isArray(wire.reestablish_ends) ? wire.reestablish_ends.map(object) : [];
  for (const grant of grants) {
    const listed = entries.find((row) => row.grant_id === grant.grantId);
    const facts = reviewedFacts(grant);
    const issued = object(grant.issuedGrant);
    const mismatch =
      listed &&
      (listed.client_id !== grant.clientId ||
        listed.source_id !== facts.sourceId ||
        listed.issued_at !== facts.issuedAt ||
        (typeof listed.purpose_code === "string" &&
          typeof issued.purpose_code === "string" &&
          listed.purpose_code !== issued.purpose_code));
    if (mismatch) {
      return {
        contradiction: `The owner's history route lists approved grant ${grant.grantId} with ${REESTABLISH_FIELDS.join(", ")} or purpose_code that differ from the reviewed facts.`,
        evidence,
      };
    }
  }
  const keys = Object.keys(wire).join(", ");
  return {
    detail: `The owner's history route (HTTP ${reply.status}) answered with the members ${keys || "none"} and no recovery approval, operations or scope, so it cannot confirm what the review stated.`,
    evidence,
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
    if (!(probe && pair) || [pair[0], pair[1]].some(({ issuedGrant }) => issuedGrant === undefined)) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.recoveryProbe",
          "No staged recovery review and independently observed issued grant facts."
        )
      );
    }
    const [live] = [pair[0], pair[1]];
    const ids = [pair[0], pair[1]].map(({ grantId }) => grantId);
    const staged = await probe.stage(live.clientId, OWNER, [detail(ids)]);
    const expected = [pair[0], pair[1]].map(reviewedFacts);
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
      // The review states its operations in prose only. The owner's history route is the one other owner readback
      // around a recovery; read it once and judge any entry it lists against the grants the owner approved. Whether the
      // review states its operations is Core 1804's duty (recovery-review-states-lifecycle-only-operations); this case
      // goes on to judge the Core 1806 binding.
      const history = await readHistoryAfterApproval(fixture, [pair[0], pair[1]]);
      if (history.contradiction) {
        return fail(history.contradiction, history.evidence);
      }
    }
    if (approval.oneStoredRow && !approval.retained) {
      return judgeOneStoredRow(staged, approval, binding);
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

type RecoveryApproval = Awaited<
  ReturnType<NonNullable<Awaited<ReturnType<NonNullable<LifecycleFixture["recoveryProbe"]>["stage"]>>["approve"]>>
>;

/**
 * Core 1806 on a deployment that keeps one stored row as both the approval artifact and the retained consent evidence.
 * The row is observed from outside through the token route: (a) the approving client's redemption returns the approved
 * grant set, and (b) a fresh code from the same review, redeemed as another registered client with every other
 * parameter unchanged, is refused. Both are required; a missing or undecided one is Not run, never Pass.
 */
function judgeOneStoredRow(
  staged: CapturedExchange,
  approval: RecoveryApproval,
  binding: { readonly clientId: string; readonly grantIds: readonly string[] }
) {
  if (approval.status !== 200) {
    return inconclusive("No successful approval to read the stored recovery binding back from.");
  }
  const { approved, redemption, foreignRedemption: foreign } = approval;
  if (!(approved && redemption)) {
    return notRun(
      reason.fixture(
        "recovery-approved-binding-through-token-route",
        "The approving client did not redeem the approved code, so the token route did not read the stored grant set back."
      )
    );
  }
  if (!foreign || foreign.clientId === binding.clientId) {
    return notRun(
      reason.fixture(
        "recovery-foreign-client-redemption",
        "No redemption of a freshly approved code as a different registered client, so the stored client binding was not tested."
      )
    );
  }
  const evidence = capturedExchanges(staged, approval, redemption, foreign);
  if (foreign.status >= 200 && foreign.status < 300) {
    return fail(
      `Client ${foreign.clientId} redeemed a recovery code the owner approved for client ${binding.clientId}: the approval did not hold its client binding.`,
      evidence
    );
  }
  const { error } = object(foreign.body);
  const decided =
    foreign.status >= 400 && foreign.status !== 408 && foreign.status !== 429 && !undecided(foreign.status);
  if (!decided || typeof error !== "string") {
    return notRun(
      reason.fixture(
        "recovery-foreign-client-redemption",
        `The different client's redemption was not decided (HTTP ${foreign.status}).`
      )
    );
  }
  return {
    ...pass(evidence),
    observation: {
      kind: "adapter-observed" as const,
      provenanceNote:
        "The adapter declares one stored approval row as both the approval artifact and the retained consent evidence; " +
        "there is no second, independent retained capture. The token route read that row back: the approving client " +
        `${binding.clientId} redeemed the code and authorization_details named exactly the approved grants ` +
        `${binding.grantIds.join(", ")}; a fresh code from the same review, redeemed as client ${foreign.clientId} with the ` +
        `same redirect URI and verifier, was refused (HTTP ${foreign.status} ${error}).`,
    },
  };
}

async function observeRecoveryReads(
  read: NonNullable<LifecycleFixture["readObservation"]>,
  credentials: readonly string[]
) {
  let allRefused = true;
  const exchanges: Evidence[] = [];
  for (const credential of credentials) {
    const observation = await read(credential);
    exchanges.push(...readExchange(observation));
    if (observation.decodedDecision && observation.status >= 200 && observation.status < 300) {
      return { result: "served" as const, exchanges };
    }
    allRefused &&= observation.decodedDecision && [401, 403].includes(observation.status);
  }
  return { result: allRefused ? ("all-refused" as const) : ("undecided" as const), exchanges };
}

/**
 * The short access-token lifetime the recovery case asks a real-clock server for: the single-use window it waits out is
 * this long, so the whole wait is two minutes. It stays inside the longest real wait a run allows.
 */
const RECOVERY_TOKEN_SECONDS = 120;

const recoveryDoesNotIssueGrant = lifecycleCase(
  "AS-47",
  "recovery-does-not-create-or-reopen-data-grant",
  "Approving recovery preserves the existing data-grant inventory and read lifecycle.",
  "adapter-observed",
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
    const clock = await lifecycleClock(fixture);
    if (clock.real && !usableLifetime(RECOVERY_TOKEN_SECONDS)) {
      return missingLifetime(
        "accessTokenSeconds",
        `the single-use window of ${RECOVERY_TOKEN_SECONDS} s is longer than this run waits (raise PDPP_CONFORMANCE_MAX_REAL_WAIT_SECONDS)`
      );
    }
    // On the real clock the live grant's token was issued with the same short lifetime and is gone once the spent
    // window has closed, so the live grant gets a refresh family and a fresh token after the wait.
    const pair = await liveAndEnded(fixture, { refresh: clock.real });
    if (!pair) {
      return notRun(
        reason.fixture("active-and-revoked-same-client-grants", "No active and revoked same-client grants.")
      );
    }
    const [live, ended, endWindow] = pair;
    const spent = await fixture.issue({ client: live.clientId, ownerId: OWNER, accessMode: "single_use" });
    if (!spent || !(await canRead(spent.accessToken))) {
      return notRun(
        reason.fixture("single-use-grant-with-working-read", "No single-use grant whose window was seen open by a read.")
      );
    }
    // The product reports the window's end in whole seconds; the query waits one second past it, as closedSingleUse in
    // lifecycle-durability.ts does, so the answer is read after the product's own expiry instant.
    await advance(fixture, clock, (endsWithWindow(spent) ? Math.max(spent.expiresAt, spent.tokenExpiresAt) : spent.tokenExpiresAt) + 1000);
    if (!windowClosed(entry(await query(spent), spent), spent, "permitted")) {
      return notRun(reason.fixture("closed-single-use-window", "The single-use read window was not seen to close."));
    }
    // The live grant's own token ended with the window on the real clock. Its refresh family is the product's way to a
    // current token, so the read control uses that one; on a virtual clock the first token is still current.
    let liveToken = live.accessToken;
    if (clock.real) {
      const refreshed = live.refreshToken ? await fixture.exchangeRefresh?.(live.refreshToken) : undefined;
      if (!refreshed?.accessToken) {
        return notRun(
          reason.fixture(
            "live-grant-token-after-wait",
            "The live grant's first token ended with the single-use window and its refresh exchange gave no current token."
          )
        );
      }
      liveToken = refreshed.accessToken;
    }
    const before = await probe.inventory(OWNER, live.clientId);
    if (!([live, ended, spent].every(({ grantId }) => before.includes(grantId)) && (await canRead(liveToken)))) {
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
    const decoded = (answer: ReturnType<typeof entry>) =>
      typeof answer.assessed_at === "string" &&
      typeof answer.read_state === "string" &&
      typeof answer.held_data === "string";
    // The product records the ending itself: it must fall within the ending request, and stay the same afterwards.
    const endedResponse = await query(ended, {}, token);
    const endedAnswer = entry(endedResponse, ended);
    const endedAt = time(endedAnswer.ended_at);
    const endedInWindow = recordedWithinRequest(endedAt, endWindow.sentAt, endWindow.receivedAt);
    if (
      (decoded(endedAnswer) && !matches(endedAnswer, "revoked", "permitted", endedAt)) ||
      (typeof endedAnswer.read_state === "string" && !endedInWindow)
    ) {
      return newAuthority();
    }
    const spentResponse = await query(spent, {}, token);
    const spentAnswer = entry(spentResponse, spent);
    // A product may end a one-time grant with its window: it then reads `expired`, and recovery must not reopen it either.
    if (decoded(spentAnswer) && !windowClosed(spentAnswer, spent, "permitted")) {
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
      !(
        endedInWindow &&
        matches(endedAnswer, "revoked", "permitted", endedAt) &&
        windowClosed(spentAnswer, spent, "permitted")
      )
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
  },
  { lifetimes: { accessTokenSeconds: RECOVERY_TOKEN_SECONDS } }
);

export const LIFECYCLE_RECOVERY_EVIDENCE_CASES = [
  discovery,
  requestShapes,
  reviewBinding,
  reviewShowsGrantFacts,
  reviewStatesOperations,
  recoveryDoesNotIssueGrant,
] as const;
