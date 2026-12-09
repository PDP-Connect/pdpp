// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationReview } from "../harness/families/authorization.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { observed } from "./authorization-family-support.ts";
import { renderedConsentText } from "./consent-artifact.ts";

const SOURCE = "Captured final requester review";
const LINKS = ["policy_uri", "tos_uri"] as const;
const DISPLAY_MISSING =
  /^(?:the )?app (?:did not provide (?:a display name|display metadata)|has not provided display metadata)[.!]?$/iu;
const DISPLAY_CLAIMED = /^(?:the )?app provided display metadata[.!]?$/iu;
const TRUST_UNVERIFIED = /^unverified (?:app|application)[.!]?$/iu;
const TRUST_VERIFIED = /^verified (?:app|application)[.!]?$/iu;

type Capture = Pick<AuthorizationReview, "renderedHtml" | "shown">;
const observedLines = ({ renderedHtml }: Capture): readonly string[] =>
  renderedHtml === undefined
    ? []
    : renderedConsentText(renderedHtml).split(/\r?\n/u).map((line) => line.trim());

const missing = (input: string, want: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.input(input, want),
});

/** Read the links captured on the owner surface, not the input or issued grant. */
export function requesterLinks(
  capture: Capture,
  resolved: Readonly<Record<(typeof LINKS)[number], string>>
): AssertionOutcome {
  const shown = capture.shown?.clientDisplay;
  return shown
    ? observed(
        SOURCE,
        LINKS.every((member) => shown[member] === resolved[member]),
        "The owner review displays both resolved policy and terms targets.",
        "The captured owner review omits or changes a resolved policy or terms target."
      )
    : missing("requester-link-render", "The independently captured requester links on the final owner review.");
}

/** Unknown prose is not a missing notice: the AS need not use the fixture's wording or language. */
export function requesterNotice(capture: Capture): AssertionOutcome {
  const lines = observedLines(capture);
  const confirmed = lines.some((line) => DISPLAY_MISSING.test(line));
  const contradicted = lines.some((line) => DISPLAY_CLAIMED.test(line));
  if (!confirmed && !contradicted) {
    return missing("no-display-metadata-notice", "An interpretable notice for the requester with no display name.");
  }
  return observed(
    SOURCE,
    confirmed && !contradicted,
    "The owner review explicitly indicates the absence of requester display metadata.",
    "The owner review affirmatively misstates that the requester provided display metadata."
  );
}

export function unverifiedIndicator(capture: Capture): AssertionOutcome {
  const lines = observedLines(capture);
  const unverified = lines.some((line) => TRUST_UNVERIFIED.test(line));
  const verified = lines.some((line) => TRUST_VERIFIED.test(line));
  if (capture.shown?.positiveTrustIndicator !== null || !(unverified || verified)) {
    return missing("unverified-client-indicator", "An interpretable requester status from a captured no-trust review.");
  }
  return observed(
    SOURCE,
    unverified && !verified,
    "The captured review marks the unverified requester as unverified.",
    "The captured review shows a verified indicator for the controlled unverified requester."
  );
}

/** Two distinct one-letter resolved names make the causal derivation legible without dictating a general initials rule. */
export function requesterMonograms(
  examples: readonly [readonly [Capture, string], readonly [Capture, string]]
): AssertionOutcome {
  const samples = examples.map(([capture, name]) => {
    if (
      capture.shown?.requesterLabel !== name ||
      capture.shown.positiveTrustIndicator !== null ||
      capture.renderedHtml === undefined
    ) {
      return;
    }
    const text = renderedConsentText(capture.renderedHtml, "monogram").trim();
    return text ? { text, name } : undefined;
  });
  if (samples.some((sample) => sample === undefined)) {
    return missing(
      "resolved-name-monogram",
      "Two captured unverified requester monograms, each identified in the rendering and paired to its resolved name."
    );
  }
  return observed(
    SOURCE,
    samples.every((sample) => sample?.text.toLowerCase() === sample?.name.toLowerCase()),
    "The two rendered monograms follow their respective resolved requester names.",
    "At least one rendered monogram does not follow its independently resolved requester name."
  );
}
