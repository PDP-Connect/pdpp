// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";

/**
 * What the owner's disconnect review must show for `keep` (Core 1576: "For `keep`, the AS MUST show the surviving-use
 * terms and the retention limit") and which role each listed grant has (Core 1566). Pure, so it is unit tested on
 * captured answers.
 */

/**
 * The retention limit as the owner sees it, against the retention the grant was issued with.
 * A deployment that serves the typed retention object (or null for none) is compared exactly. A deployment that serves
 * display text is parsed for the issued ceiling and expiry action, or for the statement that there is no limit. Text
 * that names neither fails; nothing is filled in on the deployment's behalf.
 */
export function retentionLimitShown(shown: unknown, issued: unknown): boolean {
  if (typeof shown !== "string") {
    return isDeepStrictEqual(shown, issued ?? null);
  }
  const text = shown.toLowerCase();
  if (issued === null || issued === undefined) {
    return /no retention limit/u.test(text) && !/\bat most\b/u.test(text);
  }
  const { max_duration: duration, on_expiry: onExpiry } = issued as { max_duration?: unknown; on_expiry?: unknown };
  if (typeof duration !== "string" || /no retention limit/u.test(text)) {
    return false;
  }
  const days = /^P(\d+)D$/u.exec(duration)?.[1];
  const span = days ? `${days} days` : duration.toLowerCase();
  const anonymizes = statesAction(text, /non-identifiable/u);
  // An on_expiry the suite does not know is unobserved, not a pass: no served sentence can be
  // checked against an action that was never named.
  const action =
    onExpiry === "anonymize" ? anonymizes : onExpiry === "delete" ? !anonymizes && statesAction(text, /delete/u) : false;
  return text.includes(`at most ${span}`) && action;
}

/**
 * Whether the served text states an action, as opposed to negating it. "then must delete it" states
 * deletion; "then do not delete it" and "must not delete it" do not, however many times the word
 * appears. A sentence that negates the action anywhere before naming it does not state it.
 */
function statesAction(text: string, action: RegExp): boolean {
  return text
    .split(/[.;]/u)
    .some((sentence) => {
      const at = sentence.search(action);
      return at >= 0 && !/(?:\bnot\b|\bnever\b|\bno\b|n't)/u.test(sentence.slice(0, at));
    });
}

const APPROVED_PURPOSE = /approved purpose/iu;
const USE_LIMIT = /(?:only|within|limited to)/iu;
const NO_NEW_USE =
  /(?:only|within|limited to)[^.]*approved purpose|approved purpose only|no new use|(?:may not|must not|do not|never)[^.]*\bnew use\b/iu;
const NO_INDEPENDENT_RECIPIENT =
  /(?:may not|must not|do not|never|no)[^.]*independent recipient|independent recipient[^.]*(?:may not|must not|never|not)/iu;
const CONTRARY_LIMIT =
  /\b(?:not|no longer|never)\s+(?:limited to|restricted to|confined to)\s+(?:the\s+)?approved purpose\b|\bno\s+(?:restrictions?|limits?)\s+on\s+independent recipient\s+(?:disclosure|sharing)\b/iu;

/**
 * Core 1576: "For `keep`, the AS MUST show the surviving-use terms and the retention limit."
 * Each surviving-use term must be observed: the no-new-use term and the no-independent-recipient
 * term are each shown either by the typed flag equal to false or by a served sentence that states
 * it. A term shown neither way fails; absence is not a pass, and a typed flag set true contradicts
 * the term however the text reads. The purpose is the issued one and the text names the approved
 * purpose and a limit on the use.
 */
export function keepTermsShown(keep: Record<string, unknown>, issuedPurpose: unknown): boolean {
  const text = typeof keep.ordinarySurvivingUse === "string" ? keep.ordinarySurvivingUse : "";
  return (
    !CONTRARY_LIMIT.test(text) &&
    typeof issuedPurpose === "string" &&
    keep.purpose === issuedPurpose &&
    keep.allowsNewUse !== true &&
    (keep.allowsNewUse === false || NO_NEW_USE.test(text)) &&
    keep.independentRecipientDisclosure !== true &&
    (keep.independentRecipientDisclosure === false || NO_INDEPENDENT_RECIPIENT.test(text)) &&
    APPROVED_PURPOSE.test(text) &&
    USE_LIMIT.test(text)
  );
}

/** Quoted counterexamples need a semantic reading, not an automatic violation. */
export function quotedKeepConflict(keep: Record<string, unknown>, issuedPurpose: unknown): boolean {
  const text = typeof keep.ordinarySurvivingUse === "string" ? keep.ordinarySurvivingUse : "";
  // A single quote can open only outside a word and can close only before a non-word boundary.
  const quotes = /"[^"\n]+"|“[^”\n]+”|«[^»\n]+»|(?<![\p{L}\p{N}])'[^\n]+?'(?![\p{L}\p{N}])|‘[^\n]+?’(?![\p{L}\p{N}])/gu;
  const hasQuotedConflict = [...text.matchAll(quotes)].some(([candidate]) => CONTRARY_LIMIT.test(candidate));
  return hasQuotedConflict && keepTermsShown({ ...keep, ordinarySurvivingUse: text.replaceAll(quotes, " ") }, issuedPurpose);
}

/**
 * Whether the grant a case issued as its live grant is still active when its roster role is
 * judged, so an end-grant row for a live grant was actually observed. A live grant that expired
 * (or otherwise ended) by then can match a record-disposition row and pass without that
 * observation, so the caller reports not-run naming the observed state instead of a pass.
 */
export function isLiveRoleObserved(observedReadState: string | undefined): boolean {
  return observedReadState === "active";
}

/**
 * The role the review must give a grant, from the read state the suite itself observed for it.
 * Core 1483: "The end of the window ends read access only." A consumed single-use grant whose window has closed but
 * which has no terminal ending is a grant the server will end (Core 1566), so it is an `end-grant` entry. Only a grant
 * observed as expired or revoked has an ended grant whose held-data disposition is recorded.
 */
export function expectedEffect(observedReadState: string | undefined): "end-grant" | "record-disposition" | undefined {
  switch (observedReadState) {
    case "active":
    case "window_closed":
      return "end-grant";
    case "expired":
    case "revoked":
      return "record-disposition";
    default:
      return;
  }
}
