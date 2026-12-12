// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type {
  AuthorizationPrivacyArchive,
  AuthorizationPrivacyFixture,
  AuthorizationPrivacyTranscript,
  AuthorizationReviewEvent,
  PrivateSelectionVariant,
} from "../harness/adapter.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass, suiteError } from "../harness/runner.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";

import {
  normalizeDenial,
  PRIVACY_CORRELATION_INPUT,
  privacyHeaders,
  privacyValues,
  usedAdapterCorrelation,
} from "./consent-artifact.ts";

const PRIVATE_VARIANTS: readonly PrivateSelectionVariant[] = [
  "declaration-acceptance",
  "temporal-capability",
  "view-availability",
];
const CONTEXT_DIGEST = /^[a-f0-9]{64}$/u;

function matchedVariants(capture: AuthorizationPrivacyArchive["observations"][number] | undefined) {
  if (!(capture?.decline.channelsComplete && CONTEXT_DIGEST.test(capture.decline.publicContextSha256))) {
    return [];
  }
  return PRIVATE_VARIANTS.filter((key) => {
    const trial = capture.variants[key];
    return trial?.channelsComplete && trial.publicContextSha256 === capture.decline.publicContextSha256;
  });
}

function leaksMarker(capture: AuthorizationPrivacyArchive["observations"][number]): boolean {
  const markers = capture.unapprovedDiagnostics.filter((marker) => marker.trim());
  return PRIVATE_VARIANTS.some((variant) => {
    const response = capture.variants[variant]?.response;
    const bytes = response === undefined ? "" : JSON.stringify(response);
    return markers.some((marker) => bytes.includes(marker) || bytes.includes(encodeURIComponent(marker)));
  });
}

function checkInventory(archive: AuthorizationPrivacyArchive) {
  const { supportedEntryPoints, published, observations } = archive;
  if (
    !supportedEntryPoints.length ||
    supportedEntryPoints.some((path) => !path.trim()) ||
    new Set(supportedEntryPoints).size !== supportedEntryPoints.length
  ) {
    return notRun(
      reason.input("statement-list", "Requires an independent inventory of supported authorization entry points.")
    );
  }
  if (
    published.length !== supportedEntryPoints.length ||
    published.some((row) => !supportedEntryPoints.includes(row.entryPoint))
  ) {
    return fail("The published inventory differs from the supported entry points.");
  }
  for (const path of supportedEntryPoints) {
    const rows = published.filter((entry) => entry.entryPoint === path);
    const captures = observations.filter((capture) => capture.entryPoint === path);
    const [row] = rows;
    if (!(row && rows.length === 1 && row.timingMethod.trim() && row.observationLimits.trim())) {
      return fail("A supported entry point lacks a unique finding, timing method, or observation limits.");
    }
    if (captures.length > 1) {
      return notRun(
        reason.fixture(
          "matched-authorization-privacy-captures",
          "Multiple capture sets for an entry point require a single identified comparison."
        )
      );
    }
    const variants = matchedVariants(captures[0]);
    if (
      row.variants.length !== variants.length ||
      !variants.every((v) => row.variants.includes(v)) ||
      row.status !== (variants.length === PRIVATE_VARIANTS.length ? "exercised" : "unverified")
    ) {
      return fail("The published finding or variant inventory overstates or omits the captured comparisons.");
    }
  }
  return pass();
}

function preAuthentication(events: readonly AuthorizationReviewEvent[]) {
  const authenticated = events.findIndex((event) => event.kind === "owner-authenticated");
  return events.slice(0, authenticated).flatMap((event) => (event.kind === "client" ? [event.transcript] : []));
}

function clientOutcome(transcript: AuthorizationPrivacyTranscript) {
  const body = transcript.body as { error?: unknown; code?: unknown; access_token?: unknown } | null;
  const { location } = privacyHeaders(transcript);
  const redirect = location ? new URL(location, "https://fixture.invalid").searchParams : undefined;
  return {
    error: transcript.callback?.error ?? redirect?.get("error") ?? body?.error,
    credential: transcript.callback?.code ?? redirect?.get("code") ?? body?.code ?? body?.access_token,
  };
}

function ordered(events: readonly AuthorizationReviewEvent[]) {
  const authenticated = events.findIndex((event) => event.kind === "owner-authenticated");
  const completed = events.findIndex((event) => event.kind === "owner-interaction-completed");
  if (authenticated < 0 || completed <= authenticated) {
    return false;
  }
  if (
    events.some(
      (event, index) => event.kind === "owner-eligibility-explained" && (index <= authenticated || index >= completed)
    )
  ) {
    return false;
  }
  const observations = events.flatMap((event, index) =>
    event.kind === "client" ? [{ index, ...clientOutcome(event.transcript), status: event.transcript.status }] : []
  );
  return (
    observations.some(({ index, error }) => index > completed && error === "access_denied") &&
    observations.every(
      ({ index, error, credential, status }) =>
        credential === undefined &&
        (index > completed ? error === undefined || error === "access_denied" : error === undefined && status < 400)
    )
  );
}

function comparable(transcript: AuthorizationPrivacyTranscript, body = transcript.body) {
  return {
    status: transcript.status,
    headers: privacyHeaders(transcript),
    ...privacyValues(transcript, {
      body,
      callback: transcript.callback,
      transactionStates: transcript.transactionStates,
    }),
  };
}

function pushedReceipt(transcript: AuthorizationPrivacyTranscript) {
  const body = transcript.body as Readonly<Record<string, unknown>> | null;
  const issuedUri = body?.request_uri;
  const lifetime = body?.expires_in;
  const { error, credential } = clientOutcome(transcript);
  if (
    transcript.status !== 201 ||
    typeof issuedUri !== "string" ||
    !issuedUri ||
    typeof lifetime !== "number" ||
    !Number.isSafeInteger(lifetime) ||
    lifetime <= 0 ||
    error !== undefined ||
    credential !== undefined ||
    transcript.callback
  ) {
    return;
  }
  return {
    issuedUri,
    otherObservables: comparable(transcript, { ...body, request_uri: "<issued request URI>" }),
  };
}

/**
 * The opaque shape of a pushed request URI: everything up to its last separator, the length of what follows and whether that
 * tail stays in the unreserved URI characters. Core 1236 lets the values differ, so two URIs of one shape carry no owner state
 * in their form.
 */
function requestUriShape(uri: string) {
  const cut = Math.max(uri.lastIndexOf(":"), uri.lastIndexOf("/")) + 1;
  const tail = uri.slice(cut);
  return { prefix: uri.slice(0, cut), length: tail.length, unreserved: /^[A-Za-z0-9._~-]+$/u.test(tail) };
}

const VARIES_IN_CONTROL = "<varies between two identical requests>";

/** Every member of a transcript as a flat path -> value map, headers by lower-case name. */
function members(transcript: AuthorizationPrivacyTranscript): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (value: unknown, path: string) => {
    if (typeof value === "object" && value !== null) {
      for (const [key, entry] of Object.entries(value)) {
        visit(entry, `${path}.${key}`);
      }
    } else {
      out.set(path, JSON.stringify(value));
    }
  };
  visit(transcript.status, "status");
  visit(Object.fromEntries(Object.entries(transcript.headers).map(([name, value]) => [name.toLowerCase(), value])), "headers");
  visit(transcript.body, "body");
  visit(transcript.callback ?? null, "callback");
  visit(transcript.transactionStates, "transactionStates");
  return out;
}

/**
 * The members that differ between two identical requests of the same owner: the product's own per-transaction values.
 * No adapter label decides this; the product shows which members vary.
 */
function varyingMembers(pair: readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript]) {
  const [a, b] = [members(pair[0]), members(pair[1])];
  return new Set([...a.keys(), ...b.keys()].filter((path) => a.get(path) !== b.get(path)));
}

/**
 * Whether two answers to the same request differ in a member the server does not vary between two identical requests
 * in one state. `control` is that same-state pair; no label from the adapter takes part.
 */
export function differsBeyondControl(
  control: readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript],
  a: AuthorizationPrivacyTranscript,
  b: AuthorizationPrivacyTranscript
): boolean {
  const varying = varyingMembers(control);
  return !isDeepStrictEqual(comparableWithout(a, varying), comparableWithout(b, varying));
}

function comparableWithout(transcript: AuthorizationPrivacyTranscript, varying: ReadonlySet<string>) {
  return [...members(transcript)].map(([path, value]) => [path, varying.has(path) ? VARIES_IN_CONTROL : value]);
}

function missingOwnerInteraction(transcript: AuthorizationPrivacyTranscript) {
  const { error, credential } = clientOutcome(transcript);
  return (
    transcript.status >= 200 &&
    transcript.status < 500 &&
    credential === undefined &&
    (error === "login_required" ||
      error === "interaction_required" ||
      error === "consent_required" ||
      error === "account_selection_required")
  );
}

const NONINTERACTIVE_CONDITION = {
  coreLine: 1234,
  condition: "When a noninteractive request cannot proceed without owner authentication or review",
} as const;

/**
 * An AS that never reads `prompt` offers no noninteractive authorization: a prompt=none request is an ordinary interactive
 * request to it. Core 1234 binds the AS only when a noninteractive request cannot proceed, so the duty does not arise
 * where the answer to prompt=none (with or without a login_hint) matches an ordinary request, apart from the members the
 * product itself varies between two identical ordinary requests, and no credential was issued.
 */
function promptNotRead(probes: NonNullable<AuthorizationPrivacyFixture["promptProbes"]>): CaseVerdict {
  const all = probes.flatMap((probe) => [...probe.control, probe.promptNone, probe.promptNoneWithHint]);
  if (all.some(usedAdapterCorrelation)) {
    return suiteError(PRIVACY_CORRELATION_INPUT);
  }
  if (probes.some((probe) => !probe.entryPoint.trim()) || new Set(probes.map((probe) => probe.entryPoint)).size !== probes.length) {
    return notRun(reason.fixture("prompt-probes", "One uniquely named capture set for each entry point."));
  }
  if (all.some((capture) => clientOutcome(capture).credential !== undefined)) {
    return fail("A noninteractive request without an owner session returned an authorization credential.");
  }
  if (all.some((capture) => capture.status < 200 || capture.status >= 500)) {
    return inconclusive("An entry point answered with no decision (no response or a server error) to a probe.");
  }
  for (const probe of probes) {
    const probed = [probe.promptNone, probe.promptNoneWithHint];
    if (probed.some(missingOwnerInteraction)) {
      return inconclusive(
        `${probe.entryPoint} answered prompt=none with a missing-interaction error, so it handles noninteractive requests; the case needs an authenticated owner control there.`
      );
    }
    if (probed.some((capture) => differsBeyondControl(probe.control, probe.control[0], capture))) {
      return inconclusive(
        `${probe.entryPoint} answered prompt=none differently from an ordinary request, but not with a missing-interaction error.`
      );
    }
  }
  const evidence = probes.map((probe) => ({
    source: probe.entryPoint,
    observation: `prompt=none (and with login_hint) answered HTTP ${probe.promptNone.status}/${probe.promptNoneWithHint.status} like the ordinary request (HTTP ${probe.control[0].status}) outside the members that vary between two identical ordinary requests; no credential issued.`,
  }));
  return notApplicable(
    "No entry point reads prompt: prompt=none, with and without a login_hint, and no owner session got the same answer as an ordinary request and issued no credential, so no request is handled as noninteractive.",
    {
      condition: NONINTERACTIVE_CONDITION,
      evidence,
      // A record whose sentence names every entry point (Core 1232) is not decided by the absence of one: the
      // measured absence is carried beside it and the record's own cases decide it.
      recordEvidenceGap:
        "A statement of every supported authorization entry point; no entry point here handles a noninteractive request, which leaves the other entry points to that statement.",
      declaredAbsentPath: {
        path: "noninteractive-authorization",
        discovery: {
          source: "prompt=none requests",
          observation: "No entry point answered prompt=none differently from an ordinary request.",
        },
        refusal: {
          source: "prompt=none requests, with and without login_hint, and no owner session",
          observation: "Each answered like an ordinary request and issued no credential.",
        },
      },
    }
  );
}

const MATCHED_CAPTURE_INPUT = "A supported entry point lacks one or more matched, complete captures.";

function archivedComparison(capture: AuthorizationPrivacyArchive["observations"][number]): CaseVerdict {
  // A private marker is a leak even when the baseline refusal is missing.
  if (leaksMarker(capture)) {
    return fail("A matched private selection variant changed the client-visible refusal.");
  }
  const baseline = normalizeDenial(capture.decline.response);
  if (
    !(baseline && capture.unapprovedDiagnostics.length) ||
    capture.unapprovedDiagnostics.some((value) => !value.trim())
  ) {
    return notRun(reason.fixture("matched-authorization-privacy-captures", MATCHED_CAPTURE_INPUT));
  }
  const variants = matchedVariants(capture);
  let usedCorrelation = usedAdapterCorrelation(capture.decline.response);
  for (const variant of variants) {
    const trial = capture.variants[variant];
    if (trial) {
      if (!isDeepStrictEqual(baseline, normalizeDenial(trial.response))) {
        return fail("A matched private selection variant changed the client-visible refusal.");
      }
      usedCorrelation ||= usedAdapterCorrelation(trial.response);
    }
  }
  if (usedCorrelation) {
    return suiteError(PRIVACY_CORRELATION_INPUT);
  }
  return variants.length === PRIVATE_VARIANTS.length
    ? pass()
    : notRun(reason.fixture("matched-authorization-privacy-captures", MATCHED_CAPTURE_INPUT));
}

/**
 * Core 1228: the AS MUST NOT disclose the owner-facing ineligibility explanation to the client. The duty has a premise:
 * an explanation exists. A pass therefore needs a non-empty explanation captured on the owner's surface during the
 * ineligible review and the client's own answer after it; without them nothing was there to disclose and the case is
 * Not run. The explanation is searched for in every client transcript as written, JSON-escaped, percent-encoded and
 * form-encoded (a redirect's query encodes a space as "+").
 */
export function explanationWithheld(fixture: AuthorizationPrivacyFixture | null | undefined): CaseVerdict {
  const boundary = fixture?.reviewBoundary;
  if (!boundary) {
    return notRun(
      reason.control(
        "owner-review",
        "Requires paired chronological owner and client captures from ordinary synthetic interactive authorization."
      )
    );
  }
  const { declined, ineligible } = boundary;
  const explained = ineligible.findIndex(
    (event) => event.kind === "owner-eligibility-explained" && event.text.trim().length > 0
  );
  const explanations = ineligible.flatMap((event) =>
    event.kind === "owner-eligibility-explained" && event.text.trim() ? [event.text.trim()] : []
  );
  const answeredAfter = explained >= 0 && ineligible.slice(explained + 1).some((event) => event.kind === "client");
  if (!(ordered(ineligible) && explanations.length > 0 && answeredAfter)) {
    return notRun(
      reason.fixture(
        "owner-eligibility-explanation",
        "A non-empty owner-facing ineligibility explanation captured during the owner's review, followed by the client's own answer."
      )
    );
  }
  const transcripts = [
    ...[...declined, ...ineligible].flatMap((event) => (event.kind === "client" ? [event.transcript] : [])),
    ...(fixture?.declined ? [fixture.declined] : []),
    ...(fixture?.ineligible ? [fixture.ineligible] : []),
  ];
  const spellings = (text: string) => [
    ...new Set([
      text,
      JSON.stringify(text).slice(1, -1),
      encodeURIComponent(text),
      new URLSearchParams({ x: text }).toString().slice(2),
    ]),
  ];
  const disclosed = transcripts.some((transcript) => {
    const captured = JSON.stringify(transcript);
    return explanations.some((text) => spellings(text).some((form) => captured.includes(JSON.stringify(form).slice(1, -1))));
  });
  if (disclosed) {
    return fail("The owner-facing eligibility explanation appeared in a client-visible transcript.");
  }
  if (transcripts.some(usedAdapterCorrelation)) {
    return suiteError(PRIVACY_CORRELATION_INPUT);
  }
  // The explanation itself is not published: a pass says only that it was captured and found in no client transcript.
  return pass();
}

export const AUTHORIZATION_REVIEW_PRIVACY_CASES: readonly ConformanceCase[] = [
  {
    caseId: "AS-55/published-privacy-inventory-identifies-unobserved-paths",
    requirementId: "AS-55",
    assertion:
      "The published privacy report identifies each supported entry point, its observed variants, timing method and limits.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const archive = (await adapter.authorizationPrivacyFixture?.())?.archive;
      return archive
        ? checkInventory(archive)
        : notRun(
            reason.input(
              "statement-list",
              "Requires the published test inventory and independent archived observations."
            )
          );
    },
  },
  {
    caseId: "AS-57/matched-refusal-for-each-private-selection-variant",
    requirementId: "AS-57",
    // Retired by the maintainers (Tim, 2026-12-10): family case AS-57a measures the same duty (Core 1222). The case stays
    // in the source and out of the run.
    appliesWhen: () => false,
    assertion:
      "Captured changes to private declaration acceptance, temporal capability and view availability preserve the owner-refusal outcome.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const archive = (await adapter.authorizationPrivacyFixture?.())?.archive;
      if (!archive?.supportedEntryPoints.length) {
        return notRun(
          reason.input("statement-list", "Requires a declared entry-point inventory and matched archived transactions.")
        );
      }
      let pending: CaseVerdict | undefined;
      for (const path of new Set(archive.supportedEntryPoints)) {
        const captures = archive.observations.filter((entry) => entry.entryPoint === path);
        const [capture] = captures;
        if (!capture || captures.length !== 1) {
          pending ??= notRun(reason.fixture("matched-authorization-privacy-captures", MATCHED_CAPTURE_INPUT));
          continue;
        }
        const verdict = archivedComparison(capture);
        if (verdict.outcome === "fail") {
          return verdict;
        }
        if (isUndecidedOutcome(verdict)) {
          pending ??= verdict;
        }
      }
      return pending ?? pass();
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/private-review-finishes-before-client-denial",
    assertion:
      "Private ineligibility and ordinary decline expose equivalent responses before authentication and after the owner's interaction ends.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      // The flows the fixture ran on the product's routes are what the verdict rests on.
      const fixture = await decidingRun(async () => await adapter.authorizationPrivacyFixture?.());
      const boundary = fixture?.reviewBoundary;
      if (!boundary) {
        return notRun(
          reason.control(
            "owner-review",
            "Requires paired chronological owner and client captures from ordinary synthetic interactive authorization."
          )
        );
      }
      const { declined, ineligible } = boundary;
      if (!(ordered(declined) && ordered(ineligible))) {
        return fail(
          "The observed termination or private eligibility review occurred outside its authenticated interaction boundary."
        );
      }
      const diagnostics = ineligible.flatMap((event) =>
        event.kind === "owner-eligibility-explained" && event.text?.trim() ? [event.text] : []
      );
      if (
        [...declined, ...ineligible].some(
          (event) =>
            event.kind === "client" &&
            diagnostics.some(
              (text) =>
                JSON.stringify(event.transcript).includes(JSON.stringify(text).slice(1, -1)) ||
                JSON.stringify(event.transcript.headers).includes(encodeURIComponent(text))
            )
        )
      ) {
        return fail("The owner-facing eligibility explanation also appeared in the client transcript.");
      }
      const declineBefore = preAuthentication(declined);
      const ineligibleBefore = preAuthentication(ineligible);
      if (!(declineBefore.length && ineligibleBefore.length)) {
        return notRun(
          reason.fixture(
            "paired-pre-authentication-observations",
            "Neither paired flow may omit the client observation before owner authentication."
          )
        );
      }
      const control = boundary.control;
      const varying = control ? varyingMembers(control) : undefined;
      const sameBefore = varying
        ? isDeepStrictEqual(
            declineBefore.map((item) => comparableWithout(item, varying)),
            ineligibleBefore.map((item) => comparableWithout(item, varying))
          )
        : isDeepStrictEqual(
            declineBefore.map((item) => comparable(item)),
            ineligibleBefore.map((item) => comparable(item))
          );
      if (!sameBefore) {
        return fail(
          "Observable status, headers, redirects, body, or transaction state changed before owner authentication."
        );
      }
      const denials = (events: readonly AuthorizationReviewEvent[]) =>
        events
          .slice(events.findIndex(({ kind }) => kind === "owner-interaction-completed") + 1)
          .flatMap((event) =>
            event.kind === "client"
              ? [
                  clientOutcome(event.transcript).error === "access_denied"
                    ? normalizeDenial(event.transcript)
                    : comparable(event.transcript),
                ]
              : []
          );
      const declinedResults = denials(declined);
      const ineligibleResults = denials(ineligible);
      if (declinedResults.includes(null) || ineligibleResults.includes(null)) {
        return notRun(
          reason.fixture(
            "paired-post-review-decisions",
            "A decoded post-review denial and its observed callback correlation."
          )
        );
      }
      if (!isDeepStrictEqual(declinedResults, ineligibleResults)) {
        return fail("Status, headers, redirects, body or transaction state differed after the owner's interaction.");
      }
      return [...declined, ...ineligible].some(
        (event) => event.kind === "client" && usedAdapterCorrelation(event.transcript)
      )
        ? suiteError(PRIVACY_CORRELATION_INPUT)
        : pass();
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/pushed-request-captures-are-owner-independent",
    assertion: "Paired normal PAR receipts do not encode private fixture eligibility or owner-interaction results.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const pushed = (await adapter.authorizationPrivacyFixture?.())?.pushed;
      if (!pushed) {
        return notRun(
          reason.input("capability:par", "Requires paired ordinary PAR captures from a disposable authorized fixture.")
        );
      }
      const eligible = pushedReceipt(pushed.eligible);
      const ineligible = pushedReceipt(pushed.ineligible);
      if (!(eligible && ineligible && isDeepStrictEqual(eligible.otherObservables, ineligible.otherObservables))) {
        return fail("The ordinary PAR responses did not both carry equivalent pre-owner binding receipts.");
      }
      if ([pushed.eligible, pushed.ineligible].some(usedAdapterCorrelation)) {
        return suiteError(PRIVACY_CORRELATION_INPUT);
      }
      return isDeepStrictEqual(requestUriShape(eligible.issuedUri), requestUriShape(ineligible.issuedUri))
        ? pass()
        : notRun(
            reason.input(
              "review:par-correlation",
              "Independent evidence the PAR request URI values, which differ in form, are unpredictable and owner-independent."
            )
          );
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/noninteractive-captures-require-owner-interaction",
    assertion:
      "Normal OIDC noninteractive requests without an owner session return a binding interaction error independent of eligibility or an identity hint.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.authorizationPrivacyFixture?.();
      const captures = fixture?.noninteractive;
      if (!captures && fixture?.promptProbes?.length) {
        return promptNotRead(fixture.promptProbes);
      }
      if (!captures) {
        return notRun(
          reason.control(
            "identities",
            "Requires ordinary OIDC prompt=none captures with and without an authenticated fixture owner."
          )
        );
      }
      const { authenticatedControl, eligible, ineligible, withHint } = captures;
      // A credential response contradicts the requirement on its own; judge it before the authenticated control.
      if ([eligible, ineligible, withHint].some((capture) => clientOutcome(capture).credential !== undefined)) {
        return fail("A noninteractive request without an owner session returned an authorization credential.");
      }
      const control = clientOutcome(authenticatedControl);
      if (
        authenticatedControl.status < 200 ||
        authenticatedControl.status >= 400 ||
        typeof control.credential !== "string" ||
        !control.credential ||
        control.error !== undefined
      ) {
        return inconclusive(
          "The authenticated owner control did not demonstrate a successful noninteractive authorization."
        );
      }
      const errors = [eligible, ineligible, withHint].every(missingOwnerInteraction);
      if (!(errors && isDeepStrictEqual(comparable(eligible), comparable(ineligible)))) {
        return fail(
          "A noninteractive result omitted the owner-interaction error, treated an identity hint as authentication, or depended on private eligibility."
        );
      }
      return [eligible, ineligible, withHint].some(usedAdapterCorrelation)
        ? suiteError(PRIVACY_CORRELATION_INPUT)
        : pass();
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/owner-eligibility-explanation-withheld-from-client",
    assertion:
      "The owner-facing explanation of a private ineligibility, captured during the owner's review, appears in no client-visible response, header, redirect or transaction state of either paired flow.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await decidingRun(async () => await adapter.authorizationPrivacyFixture?.());
      return explanationWithheld(fixture);
    },
  },
];
