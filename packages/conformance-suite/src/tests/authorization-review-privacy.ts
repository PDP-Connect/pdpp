// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type {
  AuthorizationPrivacyArchive,
  AuthorizationPrivacyTranscript,
  AuthorizationReviewEvent,
  PrivateSelectionVariant,
} from "../harness/adapter.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, pass, unverified } from "../harness/runner.ts";

import { normalizeDenial } from "./consent-artifact.ts";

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
    return unverified("Requires an independent inventory of supported authorization entry points.");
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
      return unverified("Multiple capture sets for an entry point require a single identified comparison.");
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

function headersOf(transcript: AuthorizationPrivacyTranscript) {
  return Object.fromEntries(
    Object.entries(transcript.headers)
      .map(([name, value]) => [name.toLowerCase(), value] as const)
      .filter(
        ([name, value]) =>
          !(
            (name === "date" && value === transcript.responseCorrelation?.date) ||
            (name === "request-id" && value === transcript.responseCorrelation?.requestId)
          )
      )
  );
}

function preAuthentication(events: readonly AuthorizationReviewEvent[]) {
  const authenticated = events.findIndex((event) => event.kind === "owner-authenticated");
  return events.slice(0, authenticated).flatMap((event) => (event.kind === "client" ? [event.transcript] : []));
}

function clientOutcome(transcript: AuthorizationPrivacyTranscript) {
  const body = transcript.body as { error?: unknown; code?: unknown; access_token?: unknown } | null;
  const { location } = headersOf(transcript);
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
    headers: headersOf(transcript),
    body,
    callback: transcript.callback,
    transactionStates: transcript.transactionStates,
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
  // Only the unpredictable request_uri generated by the PAR binding varies.
  return comparable(transcript, { ...body, request_uri: "<issued request URI>" });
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
        : unverified("Requires the published test inventory and independent archived observations.");
    },
  },
  {
    caseId: "AS-57/matched-refusal-for-each-private-selection-variant",
    requirementId: "AS-57",
    assertion:
      "Captured changes to private declaration acceptance, temporal capability and view availability preserve the owner-refusal outcome.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const archive = (await adapter.authorizationPrivacyFixture?.())?.archive;
      if (!archive?.supportedEntryPoints.length) {
        return unverified("Requires a declared entry-point inventory and matched archived transactions.");
      }
      let missing = false;
      for (const path of new Set(archive.supportedEntryPoints)) {
        const captures = archive.observations.filter((entry) => entry.entryPoint === path);
        const [capture] = captures;
        if (!capture || captures.length !== 1) {
          missing = true;
          continue;
        }
        const decline = normalizeDenial(capture.decline.response);
        // A private marker in any captured variant response is a leak even when the baseline refusal is missing.
        if (leaksMarker(capture)) {
          return fail("A matched private selection variant changed the client-visible refusal.");
        }
        if (
          !(decline && capture.unapprovedDiagnostics.length) ||
          capture.unapprovedDiagnostics.some((value) => !value.trim())
        ) {
          missing = true;
          continue;
        }
        const variants = matchedVariants(capture);
        missing ||= variants.length !== PRIVATE_VARIANTS.length;
        for (const variant of variants) {
          const trial = capture.variants[variant];
          const bytes = JSON.stringify(trial?.response);
          if (
            trial &&
            (!isDeepStrictEqual(decline, normalizeDenial(trial.response)) ||
              capture.unapprovedDiagnostics.some(
                (marker) => bytes.includes(marker) || bytes.includes(encodeURIComponent(marker))
              ))
          ) {
            return fail("A matched private selection variant changed the client-visible refusal.");
          }
        }
      }
      return missing ? unverified("A supported entry point lacks one or more matched, complete captures.") : pass();
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/private-review-finishes-before-client-denial",
    assertion:
      "Captured private ineligibility and ordinary decline expose equivalent pre-authentication responses and produce no terminal result until the owner's interaction ends.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.authorizationPrivacyFixture?.();
      const boundary = fixture?.reviewBoundary;
      if (!boundary) {
        return unverified(
          "Requires paired chronological owner and client captures from ordinary synthetic interactive authorization."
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
        return unverified("Neither paired flow may omit the client observation before owner authentication.");
      }
      if (
        !isDeepStrictEqual(
          declineBefore.map((item) => comparable(item)),
          ineligibleBefore.map((item) => comparable(item))
        )
      ) {
        return fail(
          "Observable status, headers, redirects, body, or transaction state changed before owner authentication."
        );
      }
      return diagnostics.length
        ? pass()
        : unverified("Requires a nonblank owner eligibility diagnostic from the ineligible review.");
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
        return unverified("Requires paired ordinary PAR captures from a disposable authorized fixture.");
      }
      const eligible = pushedReceipt(pushed.eligible);
      const ineligible = pushedReceipt(pushed.ineligible);
      return eligible && ineligible && isDeepStrictEqual(eligible, ineligible)
        ? pass()
        : fail("The ordinary PAR responses did not both carry equivalent pre-owner binding receipts.");
    },
  },
  {
    requirementId: "AS-52",
    caseId: "AS-52/noninteractive-captures-require-owner-interaction",
    assertion:
      "Normal OIDC noninteractive requests without an owner session return a binding interaction error independent of eligibility or an identity hint.",
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const captures = (await adapter.authorizationPrivacyFixture?.())?.noninteractive;
      if (!captures) {
        return unverified(
          "Requires ordinary OIDC prompt=none captures with and without an authenticated fixture owner."
        );
      }
      const { authenticatedControl, eligible, ineligible, withHint } = captures;
      // A credential in a response to a request with no owner session contradicts the requirement
      // whatever the authenticated control showed, so it is judged before the control.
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
        return unverified(
          "The authenticated owner control did not demonstrate a successful noninteractive authorization."
        );
      }
      const errors = [eligible, ineligible, withHint].every(missingOwnerInteraction);
      return errors && isDeepStrictEqual(comparable(eligible), comparable(ineligible))
        ? pass()
        : fail(
            "A noninteractive result omitted the owner-interaction error, treated an identity hint as authentication, or depended on private eligibility."
          );
    },
  },
];
