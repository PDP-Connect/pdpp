// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationReview } from "../harness/families/authorization.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { observed } from "./authorization-family-support.ts";
import { renderedConsentText } from "./consent-artifact.ts";
import { pageReadingText, readingPending } from "./reading-statement.ts";

const SOURCE = "Captured final requester review";
const LINKS = ["policy_uri", "tos_uri"] as const;
const DISPLAY_MISSING =
  /^(?:the )?app (?:did not provide (?:a display name|display metadata)|has not provided display metadata)[.!]?$/iu;
// The AS may word the absence its own way ("This app gave no name or details"): any sentence that says the requester
// supplied no name or display metadata states it.
const DISPLAY_MISSING_MEANING =
  /\b(?:app|client|requester)\b[^.]*\b(?:gave|provided|supplied|sent|has|had) no (?:name|display (?:name|metadata)|details|metadata)\b/iu;
const DISPLAY_CLAIMED = /^(?:the )?app provided display metadata[.!]?$/iu;
const TRUST_UNVERIFIED = /^unverified (?:app|application)[.!]?$/iu;
const TRUST_VERIFIED = /^verified (?:app|application)[.!]?$/iu;

type Capture = Pick<AuthorizationReview, "renderedHtml" | "shown" | "requesterLinks" | "categoryTexts">;
// A page built from elements has no line breaks of its own, so each block element ends a line: "Unverified app" is a
// line of its own however the page is formatted. The tag itself stays, so a hidden element still hides its text: a
// status the owner cannot see is not a status the owner was shown.
const BLOCK_TAG = /<\/?(?:address|article|aside|blockquote|br|button|dd|details|div|dl|dt|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|section|summary|table|td|th|tr|ul)\b[^>]*>/giu;
const observedLines = ({ renderedHtml }: Capture): readonly string[] =>
  renderedHtml === undefined
    ? []
    : renderedConsentText(renderedHtml.replaceAll(BLOCK_TAG, "\n$&\n"))
        .split(/\r?\n/u)
        .map((line) => line.replaceAll(/\s+/gu, " ").trim())
        .filter(Boolean);

const missing = (input: string, want: string): AssertionOutcome => ({
  outcome: "not-run",
  reason: reason.input(input, want),
});

const ENTITIES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decodeEntities = (text: string) => text.replaceAll(/&(?:amp|lt|gt|quot|#39);/gu, (entity) => ENTITIES[entity] ?? entity);

/** The exact URI appears on the rendered owner page as visible text or as a link target. */
export function pagePresents(html: string, uri: string): boolean {
  const live = html.replaceAll(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/giu, "");
  if (renderedConsentText(live).includes(uri)) {
    return true;
  }
  return [...live.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/giu)].some(
    ([, quoted, single, bare]) => decodeEntities(quoted ?? single ?? bare ?? "") === uri
  );
}

/**
 * Core 1031 obligation 3, SHOULD half: the owner page presents each resolved policy and terms URI. An omission is a
 * departure from a SHOULD and the record's level folds it into a warning. The page is read, not the review JSON.
 */
export function requesterLinks(
  capture: Capture,
  resolved: Readonly<Record<(typeof LINKS)[number], string>>
): AssertionOutcome {
  const html = capture.renderedHtml;
  const links = capture.requesterLinks;
  if (links === undefined ? html === undefined : LINKS.some((member) => links[member] === undefined)) {
    return missing("requester-link-render", "The rendered owner review page for a request that carries policy and terms links.");
  }
  const omitted = LINKS.filter((member) => links === undefined
    ? html === undefined || !pagePresents(html, resolved[member])
    : links[member] !== resolved[member]);
  return observed(
    SOURCE,
    omitted.length === 0,
    "The rendered owner page presents both resolved policy and terms URIs.",
    `The rendered owner page does not present the resolved ${omitted.join(" and ")} (SHOULD departure): neither the URI as text nor a link to it appears.`
  );
}

/**
 * Core 1031 obligation 3, MUST half: the issued grant's client.client_display holds exactly the URIs the page
 * presented, in both directions. It fails for a grant URI the page did not present (or that differs from the presented
 * one), and for a request link the page presented that the grant omits or changes. A link the page did not present and
 * the grant does not carry is correct. A grant is required; without one the duty is not decided.
 */
export function requesterGrantLinks(
  capture: Capture,
  grantDisplay: Readonly<Record<string, unknown>> | undefined,
  requested: Readonly<Partial<Record<(typeof LINKS)[number], string>>>
): AssertionOutcome {
  const html = capture.renderedHtml;
  const links = capture.requesterLinks;
  if ((html === undefined && links === undefined) || grantDisplay === undefined) {
    return missing(
      "issued-grant-client-display",
      "The rendered owner review page and the client_display of the grant issued after that review was approved."
    );
  }
  if (links !== undefined) {
    const conflict = LINKS.some((member) => links[member] !== undefined && (links[member] ?? undefined) !== grantDisplay[member]);
    if (conflict) return observed(SOURCE, false, "", "The grant carries different link targets from the observed owner review.");
    if (LINKS.some((member) => links[member] === undefined) || LINKS.every((member) => links[member] === null)) {
      return missing("owner-page-presented-uri", "A complete owner review link observation including at least one presented target.");
    }
    return observed(SOURCE, true, "The grant carries exactly the link targets observed on the owner review.", "");
  }
  if (html === undefined) return missing("requester-link-render", "The rendered owner review.");
  // With no URI on the page and none on the grant, "exactly the URIs presented" holds for any grant: the clause is undecided.
  const presentedAny = LINKS.some((member) => {
    const link = requested[member];
    return link !== undefined && pagePresents(html, link);
  });
  if (!presentedAny && LINKS.every((member) => grantDisplay[member] === undefined)) {
    return missing(
      "owner-page-presented-uri",
      "An owner review page that presents a policy or terms URI, so the grant's client_display can be compared with it."
    );
  }
  const unpresented = LINKS.filter((member) => {
    const carried = grantDisplay[member];
    return carried !== undefined && !(typeof carried === "string" && pagePresents(html, carried));
  });
  const dropped = LINKS.filter((member) => {
    const link = requested[member];
    return link !== undefined && pagePresents(html, link) && grantDisplay[member] !== link;
  });
  return observed(
    "Captured owner review page and the grant issued by approving it",
    unpresented.length === 0 && dropped.length === 0,
    "The issued grant's client_display holds exactly the policy and terms URIs the owner page presented: none it did not present, none it presented left out.",
    [
      unpresented.length > 0
        ? `The issued grant's client_display carries ${unpresented.join(" and ")} that the owner page did not present, or presented differently.`
        : "",
      dropped.length > 0
        ? `The owner page presented ${dropped.join(" and ")} but the issued grant's client_display omits or changes it.`
        : "",
    ]
      .filter(Boolean)
      .join(" ")
  );
}

/** Unknown prose is not a missing notice: the AS need not use the fixture's wording or language. */
export function requesterNotice(capture: Capture): AssertionOutcome {
  const lines = observedLines(capture);
  const confirmed = lines.some((line) => DISPLAY_MISSING.test(line) || DISPLAY_MISSING_MEANING.test(line));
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
  if (capture.shown?.positiveTrustIndicator === null && !(unverified || verified)) {
    // Core 1032 fixes no words for the mark. A page that says it another way is read by a person.
    const text = pageReadingText("requester-status", capture.renderedHtml, capture.shown.requesterLabel, capture.categoryTexts);
    if (text !== undefined) {
      return readingPending({
        kind: "final owner review, requester-status",
        text,
        asks: "whether these words tell the owner that the authorization server has not verified who the requester is",
      });
    }
  }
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
    const text = (capture.shown.requesterMonogram ?? renderedConsentText(capture.renderedHtml, "monogram")).trim();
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
