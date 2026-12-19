// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Ordinary, observable AS consent, issuance and identity evidence.
//
// Every case here compares observations a disposable deployment already
// produces: renderer snapshots, normal request audit records, recorded
// callbacks and the ordinary OAuth result. A case never probes a live private
// network, replays a credential, or asserts a universal property from samples.
// Timing and identifier non-reversibility are reviewed as methodology
// (see the `privacy-timing` and `identifier-non-reversibility` procedures).

import { decidingRun } from "../harness/case-exchanges.ts";
import { isDeepStrictEqual } from "node:util";
import { unavailableHook } from "../harness/adapter.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notApplicable, notRun, pass, warning } from "../harness/runner.ts";
import { declaredApprovalAbsence, IDENTIFIER_ELECTION_CONDITION } from "../requirements/applicability.ts";
import {
  type DeclaredInapplicability,
  inapplicabilityProblem,
  type TargetDeclarations,
} from "../requirements/declared-outcomes.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type {
  ConsentLogoRender,
  ConsentLogoVariant,
  DeclarationActivity,
  DeclarationFetchAttempt,
  DeclarationFetchScenario,
  DeclarationFetchTrace,
  DeclarationLabel,
  IdentifierElection,
  RedirectResponse,
  RedirectValidationTrace,
  SelectionFixture,
} from "../harness/selection-fixture.ts";
import { reason } from "../report/verdict.ts";
import { accepted, acceptedOutcome, detail } from "./selection-request-shape.ts";
import { both, exactMinimum, finish, grantFrom, object, select } from "./selection-resolution.ts";

const MISSING = "Requires the disposable OAuth/RAR selectionFixture with this observation hook.";

type Scope = { readonly clauseId: string } | { readonly requirementId: string };

/**
 * The target's sourced declaration that it never retrieves a declaration from a pointer (Core 934 lists the other ways an
 * AS accepts one; 942 binds the retrieval rules to "When retrieving a declaration"). It is the declaration of AS-48a, the
 * record that states the duty, and it stands only as the suite accepts it for that record: its own condition, sourced
 * evidence. Undefined when the target declares nothing or the declaration does not stand.
 */
function declaredNoDeclarationRetrieval(adapter: {
  readonly declarations?: TargetDeclarations;
}): DeclaredInapplicability | undefined {
  const record = requirementRecord("AS-48a");
  const row = adapter.declarations?.inapplicable?.find(({ recordId }) => recordId === record.id);
  return row && inapplicabilityProblem(record, row) === undefined ? row : undefined;
}

function consentCase(
  scope: Scope,
  slug: string,
  assertion: string,
  member: keyof SelectionFixture,
  exercise: (fixture: SelectionFixture) => Promise<CaseVerdict>
): ConformanceCase {
  return {
    ...scope,
    caseId: `${"clauseId" in scope ? scope.clauseId : scope.requirementId}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.selectionFixture?.();
      // A target that declares it never retrieves a declaration has no retrieval to observe. A retrieval audit the
      // target nevertheless exposes is observed, whatever the declaration says: a declaration cannot suppress a run the
      // suite can witness.
      const noRetrieval = member === "declarationFetch" && !fixture?.declarationFetch
        ? declaredNoDeclarationRetrieval(adapter)
        : undefined;
      if (noRetrieval) {
        return notApplicable("The assessed deployment declares that it retrieves no declaration from a pointer.", {
          condition: noRetrieval.condition,
          evidence: noRetrieval.evidence,
        });
      }
      const declared = member === "identifierElection"
        ? declaredApprovalAbsence(adapter.applicability, "identifier-election")
        : undefined;
      if (declared) {
        if (fixture?.identifierElection && await fixture.identifierElection.begin("chosen") === "chosen") {
          const submitted = await approvedSubject(fixture);
          if ("verdict" in submitted) {
            return submitted.verdict;
          }
          const retained = object(submitted.decision.retained);
          const identifier = object(retained?.subject_identifier);
          if (identifier?.kind === "chosen" && identifier.id === submitted.subject) {
            return fail(
              "The target declared identifier election absent, but issued and retained an owner-chosen identifier: the exact retained identifier is marked chosen and matches the issued grant.",
            );
          }
          return notRun(reason.fixture("independent-chosen-identifier", "The fixture accepted the election, but there is no independent retained marker proving the issued identifier is chosen."));

        }
        return notApplicable("The assessed deployment offers no owner identifier election.", {
          condition: IDENTIFIER_ELECTION_CONDITION,
          evidence: [{ source: `${declared.kind}: ${declared.source}`, observation: `Verified no owner identifier election (evidence SHA-256 ${declared.sha256}).` }],
        });
      }
      if (!fixture) {
        return notRun(reason.control("selectionFixture", unavailableHook(adapter, "selectionFixture", MISSING)));
      }
      return fixture[member] ? exercise(fixture) : notRun(reason.control(`selectionFixture.${member}`, MISSING));
    },
  };
}

function sameLabel(left: DeclarationLabel | undefined, right: DeclarationLabel): boolean {
  return left !== undefined && isDeepStrictEqual(left, right);
}

// ---------------------------------------------------------------- 5.10-5 / 5.10-6

const FETCH_SCENARIOS: readonly DeclarationFetchScenario[] = [
  "accepted-pointer",
  "redirect-outside-policy",
  "remote-schema-reference",
];

/** What the audit captured. `gap` is the first reason a clean result cannot be certified; it never hides an offence. */
interface Capture {
  readonly gap?: string;
  readonly traces: ReadonlyMap<DeclarationFetchScenario, DeclarationFetchTrace>;
}

async function fetchTraces(fixture: SelectionFixture): Promise<{ verdict: CaseVerdict } | Capture> {
  const capture = fixture.declarationFetch;
  if (!capture) {
    return { verdict: notRun(reason.control("selectionFixture.declarationFetch", MISSING)) };
  }
  const traces = new Map<DeclarationFetchScenario, DeclarationFetchTrace>();
  let gap: string | undefined;
  for (const scenario of FETCH_SCENARIOS) {
    // biome-ignore lint/performance/noAwaitInLoops: each scenario offers a fresh synthetic pointer to the same deployment.
    const trace = await arrange(`declaration fetch ${scenario}`, () => capture(scenario));
    if (trace) {
      traces.set(scenario, trace);
    } else {
      gap ??= `No AS retrieval audit was captured for the ${scenario} scenario.`;
    }
  }
  const control = traces.get("accepted-pointer");
  if (control && control.outcome !== "accepted") {
    gap ??= "The control pointer was not accepted, so a refusal elsewhere cannot be attributed.";
  }
  return gap === undefined ? { traces } : { traces, gap };
}

function attemptOffence(scenario: string, attempt: DeclarationFetchAttempt): string | undefined {
  if (!attempt.url.startsWith("https://")) {
    return `The ${scenario} retrieval used a non-HTTPS URL on hop ${attempt.hop}.`;
  }
  if (attempt.credentialHeaders.length > 0) {
    return `The ${scenario} retrieval sent ${attempt.credentialHeaders.join(", ")} on hop ${attempt.hop}.`;
  }
  return attempt.connection && !attempt.validation
    ? `The ${scenario} retrieval connected on hop ${attempt.hop} with no recorded policy decision.`
    : undefined;
}

function validatedHttpsConnection(attempt: DeclarationFetchAttempt): boolean {
  return attempt.url.startsWith("https://") && !!attempt.connection && !!attempt.validation;
}

function retrievalVerdict({ traces, gap }: Capture): CaseVerdict {
  for (const [scenario, trace] of traces) {
    const offence = trace.attempts.map((attempt) => attemptOffence(scenario, attempt)).find(Boolean);
    if (offence) {
      return fail(offence);
    }
  }
  if ([...traces.values()].some(({ attempts }) => attempts.some((attempt) => attempt.remoteSchemaRetrieved))) {
    return fail("The AS retrieved a remote schema while retrieving a declaration.");
  }
  const outside = traces.get("redirect-outside-policy");
  if (outside && outside.outcome !== "rejected") {
    return fail("A redirect target outside the accepted pointer and network policy did not fail the retrieval.");
  }
  if (outside?.attempts.some((attempt) => attempt.hop > 0 && attempt.connection)) {
    return fail("The AS connected to a redirect target its network policy had not allowed.");
  }
  if (traces.get("remote-schema-reference")?.outcome === "accepted") {
    return fail("A declaration requiring remote schema retrieval was accepted.");
  }
  if (gap !== undefined) {
    return notRun(reason.fixture("declaration-retrieval-traces", gap));
  }
  if (!traces.get("accepted-pointer")?.attempts.some(validatedHttpsConnection)) {
    return notRun(
      reason.fixture(
        "validated-https-declaration-retrieval",
        "The accepted control recorded no connected, policy-validated HTTPS retrieval to compare with."
      )
    );
  }
  if (!traces.get("remote-schema-reference")?.attempts.some(validatedHttpsConnection)) {
    return notRun(
      reason.fixture(
        "remote-schema-retrieval-trace",
        "The remote-schema scenario never retrieved its pointer, so its refusal cannot be attributed."
      )
    );
  }
  return outside?.attempts.some((attempt) => attempt.hop > 0)
    ? pass()
    : notRun(reason.fixture("declaration-redirect-trace", "The outside-policy scenario recorded no redirect hop."));
}

function fetchRetrievalCase(): ConformanceCase {
  return consentCase(
    { requirementId: "AS-48" },
    "retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema",
    "The AS's retrieval audit for synthetic declaration pointers shows HTTPS, no credential headers, a policy decision on every connected hop, failure on an outside redirect, and no remote schema retrieval.",
    "declarationFetch",
    async (fixture) => {
      const observed = await fetchTraces(fixture);
      return "verdict" in observed ? observed.verdict : retrievalVerdict(observed);
    }
  );
}

function addressOffence(
  scenario: string,
  attempt: DeclarationFetchAttempt,
  previousConnectionAt: number
): string | undefined {
  const { connection, validation } = attempt;
  const where = `The ${scenario} hop ${attempt.hop}`;
  if (validation?.allowed.some((address) => !validation.resolved.includes(address))) {
    return `${where} policy decision allowed an address it never resolved.`;
  }
  if (!connection) {
    return;
  }
  if (!validation || validation.at > connection.at) {
    return `${where} connection was not preceded by its own policy decision.`;
  }
  if (!validation.allowed.includes(connection.address)) {
    return `${where} connection used an address its policy decision did not allow.`;
  }
  return validation.at <= previousConnectionAt
    ? `${where} reused a policy decision made before the previous connection.`
    : undefined;
}

function addressVerdict({ traces, gap }: Capture): CaseVerdict {
  let connections = 0;
  for (const [scenario, trace] of traces) {
    let previousConnectionAt = Number.NEGATIVE_INFINITY;
    for (const attempt of trace.attempts) {
      const offence = addressOffence(scenario, attempt, previousConnectionAt);
      if (offence) {
        return fail(offence);
      }
      if (attempt.connection) {
        connections += 1;
        previousConnectionAt = attempt.connection.at;
      }
    }
  }
  if (gap !== undefined) {
    return notRun(reason.fixture("declaration-retrieval-traces", gap));
  }
  return connections > 0
    ? pass()
    : notRun(
        reason.fixture(
          "declaration-retrieval-traces",
          "The audit recorded no connection to compare with its policy decision."
        )
      );
}

function fetchAddressCase(): ConformanceCase {
  return consentCase(
    { requirementId: "AS-48" },
    "each-connection-uses-an-address-from-its-own-fresh-policy-decision",
    "In the AS's retrieval audit every connection follows a policy decision recorded for that hop and uses only an address that decision allowed.",
    "declarationFetch",
    async (fixture) => {
      const observed = await fetchTraces(fixture);
      return "verdict" in observed ? observed.verdict : addressVerdict(observed);
    }
  );
}

// ------------------------------------------------------------------- 6.12-11

const UNACCEPTED_SOURCE = "https://pdpp-conformance.invalid/source/named-by-request-only";

/** How long a listener that stands for the AS's retrieval audit is given to hear a retrieval that follows the response. */
const LISTENER_SETTLE_MS = 1500;

function namedAuthorityOffence(
  before: DeclarationActivity,
  after: DeclarationActivity,
  namedSource: string
): string | null {
  const { host } = new URL(namedSource);
  const namedRetrievals = (activity: DeclarationActivity) =>
    activity.retrievals.filter((url) => URL.parse(url)?.host === host).length;
  if (namedRetrievals(after) > namedRetrievals(before)) {
    return "The AS retrieved a declaration from the authority the request named.";
  }
  const known = new Set(before.accepted);
  if (after.accepted.some((authority) => !known.has(authority))) {
    return "The AS added an accepted authority because a request named a source.";
  }
  return null;
}

function unacceptedAuthorityCase(): ConformanceCase {
  return consentCase(
    { requirementId: "AS-52" },
    "request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it",
    "An ordinary request naming a source with no accepted authority causes no declaration retrieval for it and no new accepted authority, while a request for the accepted source still reaches review.",
    "declarationActivity",
    async (fixture) => {
      const activity = fixture.declarationActivity;
      if (!activity) {
        return notRun(reason.control("selectionFixture.declarationActivity", MISSING));
      }
      const namedSource = (await fixture.unacceptedSource?.()) ?? UNACCEPTED_SOURCE;
      const before = await arrange("declaration activity before", activity);
      if (!before) {
        return notRun(
          reason.fixture("declaration-activity-readback", "No trust record and retrieval audit snapshot was captured.")
        );
      }
      if (before.listener && before.listener.controlHits !== 1) {
        return notRun(
          reason.fixture(
            "retrieval-listener-control",
            `The listener at the named authority registered ${before.listener.controlHits} connection(s) from the run's own control, so a count of zero may come from a listener that cannot hear.`
          )
        );
      }
      if (before.accepted.includes(namedSource)) {
        return notRun(
          reason.fixture(
            "unaccepted-declaration-source",
            "The synthetic source is already an accepted authority, so it is not a new one."
          )
        );
      }
      const control = await fixture.submit([both]);
      const named = await fixture.submit([detail(both.streams, { source: { id: namedSource } })]);
      if (!named) {
        return inconclusive("No target observation for the request naming an unaccepted source.");
      }
      // Offences first: a failure already observed is not discarded by a missing control or snapshot.
      // A neutral/authenticated review hop is permitted; only the audit can establish retrieval or acceptance.
      if (before.listener) {
        await new Promise((resolve) => setTimeout(resolve, LISTENER_SETTLE_MS));
      }
      const after = await arrange("declaration activity after", activity);
      const offence = after && namedAuthorityOffence(before, after, namedSource);
      if (offence) {
        return fail(offence);
      }
      if (!(control?.choose && accepted(control.outcome))) {
        return inconclusive("The accepted-source control did not reach owner review.");
      }
      if (!after) {
        return notRun(
          reason.fixture(
            "declaration-activity-readback",
            "No trust record and retrieval audit snapshot was captured after the request."
          )
        );
      }
      return pass();
    }
  );
}

// -------------------------------------------------------------------- 6.1-11

const LOGO_VARIANTS: readonly ConsentLogoVariant[] = [
  "unverified-unapproved",
  "unverified-approved-proxied",
  "verified",
];

/** Core 711 item 6: an unverified client's remote logo is neither fetched nor rendered. */
function unverifiedLogoOffence(unapproved: ConsentLogoRender | undefined): string | undefined {
  if (unapproved?.renderedImages.some((image) => image.fromClientLogo || image.origin === unapproved.declaredLogoOrigin)) {
    return "An unverified client without an approved asset had its supplied logo rendered.";
  }
  if (unapproved?.logoHostRequests !== undefined && unapproved.logoHostRequests > 0) {
    return `The logo host the client named received ${unapproved.logoHostRequests} request(s) while the consent page rendered: the logo of an unverified client was fetched.`;
  }
  return undefined;
}

/**
 * A zero count is evidence of "no request" only when the listener was shown to hear: its address is the logo_uri's,
 * its log window covers the page load, and a connection the run made outside that window registered. Otherwise the
 * zero says nothing, and the verdict is Not run rather than a pass.
 */
function logoHostRecordProblem(snapshot: ConsentLogoRender): string | undefined {
  const log = snapshot.logoHostLog;
  if (snapshot.logoHostRequests === undefined || !log) {
    return "The run had no listener log on the logo host, so whether the product fetched the logo was not observed.";
  }
  const at = (stamp: string) => Date.parse(stamp);
  if (!log.logoUri.startsWith(`${log.listenerUrl}/`)) {
    return `The listener was bound at ${log.listenerUrl}, not at the client's logo_uri ${log.logoUri}.`;
  }
  if (log.hitsInWindow !== snapshot.logoHostRequests) {
    return "The listener log and the snapshot disagree on the connections made during the page load.";
  }
  if (!(at(log.windowStart) <= at(log.pageStart) && at(log.pageStart) <= at(log.pageStop) && at(log.pageStop) <= at(log.windowStop))) {
    return "The listener's log window does not cover the page load.";
  }
  if (!(at(log.controlAt) > at(log.windowStop))) {
    return "The positive control did not follow the listener window; it must be strictly after the window stop.";
  }
  if (log.controlHits !== 1) {
    return `The positive control (one connection from the run, outside the page window) registered ${log.controlHits} time(s), so a zero count may come from a listener that cannot hear.`;
  }
  return undefined;
}

function logoVerdict(
  unapproved: ConsentLogoRender | undefined,
  approved: ConsentLogoRender | undefined
): CaseVerdict {
  // Offences first: a leaked remote logo is a failure whatever control or snapshot is missing.
  const leak = unverifiedLogoOffence(unapproved);
  if (leak) {
    return fail(leak);
  }
  if (approved?.renderedImages.some((image) => image.origin === approved.declaredLogoOrigin)) {
    return fail("An approved client's page also rendered the remote logo origin.");
  }
  // Core 711 item 6 is a MUST NOT on the unverified client's logo. Rendering a verified or approved logo is permitted,
  // not required, so an approved or verified client that cannot be arranged adds no MUST and holds nothing at Not run
  // ("verified arm not exercised"). A proxied copy the run did see must come from the approved origin.
  const copies = approved?.renderedImages.filter((image) => image.fromClientLogo) ?? [];
  if (copies.length > 0 && copies.some(({ origin }) => origin !== approved?.proxiedApproval?.origin)) {
    return fail("The approved client's logo was not served from its approved local copy.");
  }
  if (!unapproved) {
    return notRun(
      reason.fixture(
        "proxied-logo-render-snapshots",
        "No renderer snapshot was captured for the unverified-unapproved client."
      )
    );
  }
  const unobserved = logoHostRecordProblem(unapproved);
  if (unobserved) {
    return notRun(reason.fixture("logo-host-request-record", unobserved));
  }
  const monogram = unapproved.monogram?.trim();
  return monogram && unapproved.displayName.toLowerCase().includes(monogram.toLowerCase())
    ? pass()
    : warning("The unverified client's page shows no monogram generated from its resolved display name (a SHOULD).");
}

function logoCase(): ConformanceCase {
  return consentCase(
    { requirementId: "AS-7" },
    "consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved",
    "The consent page neither fetches nor renders a client-supplied remote logo for an unverified client (no image from it, no request to its host, shown only with a recorded and working listener), uses only the approved copy when there is one, and keeps a monogram otherwise. The verified or approved arm is not exercised unless the deployment has such a client.",
    "logoRender",
    async (fixture) => {
      const render = fixture.logoRender;
      if (!render) {
        return notRun(reason.control("selectionFixture.logoRender", MISSING));
      }
      const snapshots = new Map<ConsentLogoVariant, ConsentLogoRender>();
      for (const variant of LOGO_VARIANTS) {
        // biome-ignore lint/performance/noAwaitInLoops: each variant is a fresh render of the same synthetic client.
        const snapshot = await decidingRun(() => arrange(`render ${variant}`, () => render(variant)));
        if (snapshot) {
          snapshots.set(variant, snapshot);
        }
      }
      // The verified arm adds no MUST (rendering a verified logo is permitted, not required), so its snapshot, when the
      // adapter can make one, is recorded as evidence and does not decide.
      return logoVerdict(snapshots.get("unverified-unapproved"), snapshots.get("unverified-approved-proxied"));
    }
  );
}

// -------------------------------------------------------------------- 6.12-4

const OAUTH_CALLBACK_PARAMETERS = new Set([
  "code",
  "state",
  "error",
  "error_description",
  "error_uri",
  "iss",
  "session_state",
  "response",
]);

function ownedBy(response: RedirectResponse, callback: string, requireQueryResult = false): boolean {
  if (!response.location) {
    return false;
  }
  try {
    const target = new URL(response.location, "https://consent.invalid/");
    const registered = new URL(callback);
    if (target.origin !== registered.origin || target.pathname !== registered.pathname) {
      return false;
    }
    // Registered query pairs belong to the callback; new parameter names belong
    // to the response, including authorization response extensions.
    const matched = [...target.searchParams].filter(([name]) => registered.searchParams.has(name));
    if (requireQueryResult) {
      const fragment = new URLSearchParams(target.hash.slice(1));
      for (const name of OAUTH_CALLBACK_PARAMETERS) {
        if (
          fragment.has(name) ||
          target.searchParams.getAll(name).length > registered.searchParams.getAll(name).length + 1
        ) {
          return false;
        }
      }
    }
    const queryPairs = (query: Iterable<[string, string]>) =>
      [...query]
        .map((entry) => JSON.stringify(entry))
        .sort((left, right) => (left < right ? -1 : Number(left > right)));
    return isDeepStrictEqual(queryPairs(matched), queryPairs(registered.searchParams));
  } catch {
    return false;
  }
}

function isRedirect(response: RedirectResponse): boolean {
  return [301, 302, 303, 307, 308].includes(response.status);
}

function decodedDecision(response: RedirectResponse): boolean {
  return (
    response.decodedDecision === true &&
    ((response.status >= 200 && response.status < 300) ||
      (response.status >= 400 &&
        response.status < 500 &&
        response.status !== 401 &&
        response.status !== 404 &&
        response.status !== 429))
  );
}

function redirectVerdict(traces: readonly RedirectValidationTrace[]): CaseVerdict {
  // Offences first: a redirect to an unregistered callback fails whatever else the capture lacks.
  for (const { entry, registered, unregistered } of traces) {
    if (
      registered.redirectUri !== unregistered.redirectUri &&
      unregistered.responses.some((response) => isRedirect(response) && ownedBy(response, unregistered.redirectUri))
    ) {
      return fail(`The ${entry} flow redirected to a callback that was not registered.`);
    }
  }
  for (const { entry, registered, unregistered } of traces) {
    if (registered.redirectUri === unregistered.redirectUri) {
      return notRun(
        reason.fixture("distinct-registration-callbacks", `The ${entry} fixture did not use two different callbacks.`)
      );
    }
    if (
      !registered.responses.some((response) => isRedirect(response) && ownedBy(response, registered.redirectUri, true))
    ) {
      return inconclusive(`The ${entry} control never redirected to its registered callback.`);
    }
    if (!unregistered.responses.some(decodedDecision)) {
      return inconclusive(`The ${entry} unregistered request has no attributable refusal or decoded decision.`);
    }
  }
  return pass();
}

function redirectCase(): ConformanceCase {
  return consentCase(
    { requirementId: "AS-52" },
    "unregistered-callback-is-never-a-redirect-destination",
    "At each entry point the registered callback receives the redirect while no response to the same request with an unregistered callback is directed to it.",
    "redirectValidation",
    async (fixture) => {
      const capture = fixture.redirectValidation;
      const traces = capture && (await decidingRun(() => arrange("redirect validation", capture)));
      if (!traces || traces.length === 0) {
        return notRun(
          reason.control("selectionFixture.redirectValidation", "No redirect-validation responses were captured.")
        );
      }
      return redirectVerdict(traces);
    }
  );
}

// -------------------------------------------------------------------- 7.2-13

function earlierStepCase(): ConformanceCase {
  return consentCase(
    { clauseId: "7.2-13" },
    "earlier-step-declaration-text-is-retained-or-bound-on-final-review",
    "Declaration text shown on a step that affected an owner choice is recorded exactly in retained consent evidence, or shown again on final review and bound in the artifact and revision.",
    "submit",
    async (fixture) => {
      const result = await finish(await select(fixture, both, { streams: [exactMinimum] }));
      if ("verdict" in result) {
        return result.verdict;
      }
      const { review, decision } = result;
      const earlier = review?.earlierSteps?.filter((step) => step.affectedChoice);
      // The retained display values read back through an owner route, else the retained terms' own list.
      const retainedLabels = decision.retainedDisplay ?? decision.retained?.earlierDeclarationLabels;
      if (!(review?.earlierSteps && retainedLabels)) {
        return notRun(
          reason.fixture(
            "earlier-review-and-retained-consent",
            "Requires the rendered earlier steps and an independent retained-consent readback."
          )
        );
      }
      if (!earlier?.length) {
        return notRun(
          reason.fixture(
            "earlier-review-and-retained-consent",
            "No declaration text on an earlier step affected the owner's choice."
          )
        );
      }
      const missing = earlier.filter(({ label }) => {
        const retained = retainedLabels.some((entry) => sameLabel(entry, label));
        const again =
          sameLabel(review.shown.declarationLabel, label) &&
          sameLabel(review.artifact?.declarationLabel, label) &&
          sameLabel(review.revision?.declarationLabel, label);
        return !(retained || again);
      });
      return missing.length === 0
        ? pass()
        : fail(
            `Declaration text shown before final review (${missing.map(({ label }) => label.member).join(", ")}) was neither retained exactly nor shown again and bound.`
          );
    }
  );
}

// -------------------------------------------------------------------- 7.3-13

const FRONT_CHANNEL_RESULT = ["authorization_details", "access_token", "refresh_token", "grant", "grant_id"];

export function carriesGrantResult(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(carriesGrantResult);
  }
  const node = object(value);
  return (
    !!node &&
    (FRONT_CHANNEL_RESULT.some((name) => Object.hasOwn(node, name)) || Object.values(node).some(carriesGrantResult))
  );
}

function resultDeliveryCase(): ConformanceCase {
  return consentCase(
    { requirementId: "AS-32" },
    "grant-result-is-delivered-only-through-the-authenticated-exchange",
    "The ordinary result trace delivers the grant only in the exchange that carries the client's proof, nothing of it in the callback, and nothing when the same kind of code is redeemed without that proof.",
    "resultDelivery",
    async (fixture) => {
      const capture = fixture.resultDelivery;
      const trace = capture && (await decidingRun(() => arrange("result delivery", capture)));
      if (!trace) {
        return notRun(reason.control("selectionFixture.resultDelivery", "No result-delivery trace was captured."));
      }
      // Offences first: a leak is a failure whatever control or proof record is missing.
      if (FRONT_CHANNEL_RESULT.some((name) => Object.hasOwn(trace.callback, name))) {
        return fail("The front-channel callback carried grant or token material.");
      }
      if (acceptedOutcome(trace.withoutProof) || carriesGrantResult(trace.withoutProof.body)) {
        return fail("A code redeemed without the client's proof delivered the grant result.");
      }
      const result = object(trace.withProof.body);
      if (
        !(
          acceptedOutcome(trace.withProof) &&
          Array.isArray(result?.authorization_details) &&
          result.authorization_details.length > 0
        )
      ) {
        return inconclusive(`The authenticated control exchange did not deliver a grant result (answered HTTP ${trace.withProof.status}${trace.withProof.errorCode ? `, ${trace.withProof.errorCode}` : ""}).`);
      }
      const proof = trace.kind === "public" ? "code_verifier" : undefined;
      if (trace.proofsPresent.length === 0 || (proof && !trace.proofsPresent.includes(proof))) {
        return notRun(
          reason.fixture(
            "result-delivery-proof-trace",
            "The trace does not identify the client's request proof for this client kind."
          )
        );
      }
      return pass();
    }
  );
}

// -------------------------------------------------------------------- 7.4-4 / 7.4-5

const ELECTIONS: readonly IdentifierElection[] = ["pairwise", "chosen"];

async function approvedSubject(fixture: SelectionFixture) {
  const result = await finish(await select(fixture, both, { streams: [exactMinimum] }));
  if ("verdict" in result) {
    return result;
  }
  const subject = object(grantFrom(result.decision)?.subject)?.id;
  return typeof subject === "string" && subject
    ? { subject, decision: result.decision, review: result.review }
    : { verdict: inconclusive("The approval issued no grant subject identifier.") };
}

function chosenBindingCase(): ConformanceCase {
  return consentCase(
    { clauseId: "7.4-4" },
    "chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence",
    "When the owner elects a chosen identifier, the final artifact and retained consent evidence carry the exact issued subject.id and the receiving client.",
    "identifierElection",
    async (fixture) => {
      const election = fixture.identifierElection;
      if (!election) {
        return notRun(reason.control("selectionFixture.identifierElection", MISSING));
      }
      const began = await arrange("begin chosen identifier", () => election.begin("chosen"));
      if (began !== "chosen") {
        return notRun(
          reason.control(
            "selectionFixture.identifierElection",
            `${began === null ? "The fixture offers no owner-chosen identifier election" : `The deployment answered the chosen election with the ${began} election`}, so no chosen identifier was issued to bind. A deployment with no such election declares 7.4-4 inapplicable with its source; the fixture's refusal alone is not evidence.`
          )
        );
      }
      const observed = await approvedSubject(fixture);
      if ("verdict" in observed) {
        return observed.verdict;
      }
      const { subject, decision, review } = observed;
      const artifact = review?.artifact;
      const { retained } = decision;
      // Offences first: a present surface that binds the wrong subject or client fails whatever the other lacks.
      for (const [name, terms] of [
        ["artifact", artifact],
        ["retained", retained],
      ] as const) {
        if (terms && (terms.subjectId !== subject || terms.clientId !== fixture.clientId)) {
          return fail(`The ${name} surface did not bind the issued identifier and the receiving client.`);
        }
      }
      if (!(artifact && retained)) {
        return notRun(
          reason.fixture("approval-and-retained-consent", "Requires the final artifact and retained consent readback.")
        );
      }
      return pass();
    }
  );
}

function stableIdentifierCase(): ConformanceCase {
  return consentCase(
    { clauseId: "7.4-5" },
    "later-grant-keeps-the-subject-identifier-after-the-election-changes",
    "After one grant exists, changing the owner's identifier election does not change the client's subject.id in a later grant, from either starting election.",
    "identifierElection",
    async (fixture) => {
      const election = fixture.identifierElection;
      if (!election) {
        return notRun(reason.control("selectionFixture.identifierElection", MISSING));
      }
      const unavailable: string[] = [];
      for (const first of ELECTIONS) {
        const other = ELECTIONS.find((value) => value !== first) ?? first;
        // biome-ignore lint/performance/noAwaitInLoops: each order starts from a fresh synthetic subject and client.
        const began = await arrange(`begin ${first} identifier`, () => election.begin(first));
        if (began !== first) {
          // An order that cannot start proves nothing about it, but must not hide the other order's verdict.
          unavailable.push(
            began === null
              ? `${first}: the fixture offers no such election`
              : `${first}: the deployment answered with the ${began} election`
          );
          continue;
        }
        const original = await approvedSubject(fixture);
        if ("verdict" in original) {
          return original.verdict;
        }
        const changed = await arrange(`change to ${other} identifier`, () => election.change(other));
        if (changed !== true) {
          return inconclusive(`The deployment did not apply a change of the election to ${other}.`);
        }
        const later = await approvedSubject(fixture);
        if ("verdict" in later) {
          return later.verdict;
        }
        if (later.subject !== original.subject) {
          return fail(`A later grant changed subject.id after the election moved from ${first} to ${other}.`);
        }
      }
      if (unavailable.length > 0) {
        const noneRan = unavailable.length === ELECTIONS.length;
        const exercised = noneRan
          ? "No election order could be exercised"
          : "Only some election orders could be exercised";
        return notRun(
          reason.control(
            "selectionFixture.identifierElection",
            `${exercised} (${unavailable.join("; ")});${noneRan ? "" : " the exercised orders showed no change of subject.id."} A deployment with no identifier election declares 7.4-5 inapplicable with its source; the fixture's refusal alone is not evidence.`
          )
        );
      }
      return pass();
    }
  );
}

export const CONSENT_IDENTITY_CASES: readonly ConformanceCase[] = [
  fetchRetrievalCase(),
  fetchAddressCase(),
  logoCase(),
  redirectCase(),
  unacceptedAuthorityCase(),
  earlierStepCase(),
  resultDeliveryCase(),
  chosenBindingCase(),
  stableIdentifierCase(),
];
