// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { containsFinalReviewMarker } from "../browser/final-review-marker.ts";
import { type CapturedRegion, fillSelector, isStreamRegion, type OwnerOutcome, PAGE_DID_NOT_MOVE } from "../browser/owner-pages.ts";
import { stop } from "../case-stop.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import type { AuthorizationReview } from "./authorization.ts";
import { routeCarries } from "../journey/api-approval-members.ts";
import { ownerChoiceValues, reviewTermsOf } from "../journey/api-approval-review.ts";
import type { AuthorizationOwnerChoice } from "./authorization.ts";
import type { OpenedReview } from "../journey/authorization-journey.ts";
import type { PageChoicePlan } from "./owner-page-choice.ts";
import { disclosureStatementsOf } from "./flip-auth-disclosure.ts";
import { coreConditionsFromRegion, earlierStepsOf } from "../seed/consent-readback.ts";
import { type AccessModeWords, baseValues, type KitRun, type RetentionWords, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, type RouteReply } from "../kit/route-template.ts";
import type { SelectionReviewTerms } from "../selection-fixture.ts";
import { sessionOfPage, type PushedOwner } from "./flip-auth-pushed-approval.ts";

export function requesterLinkRegion(region: CapturedRegion | undefined, finalVisibleReview: boolean): string | null | undefined {
  if (region?.visible === true && region.href) return region.href;
  if (finalVisibleReview && (region?.found === false || region?.visible === false)) return null;
  return undefined;
}

export function requesterLinkObservations(regions: Readonly<Record<string, CapturedRegion>> | undefined): AuthorizationReview["requesterLinks"] {
  if (regions === undefined) return undefined;
  const finalVisibleReview = regions.accessMode?.visible === true || regions.purposeCode?.visible === true;
  const policyLink = requesterLinkRegion(regions.requesterPolicyLink, finalVisibleReview);
  const termsLink = requesterLinkRegion(regions.requesterTermsLink, finalVisibleReview);
  return {
    ...(policyLink !== undefined && { policy_uri: policyLink }),
    ...(termsLink !== undefined && { tos_uri: termsLink }),
  };
}

/** True when the words start with one of the declared starts. A blank start declares nothing: every text starts with it. */
function startsWithWords(words: string, declared: readonly string[] = []): boolean {
  const said = words.trim().toLowerCase();
  return declared.some((entry) => {
    const start = entry.trim().toLowerCase();
    return start !== "" && said.startsWith(start);
  });
}

/**
 * The access mode a page's wording states. The suite knows "Ongoing access" and "One-time access"; a page with other words
 * gives the ones it uses, and how each mode's wording starts, in the kit's `accessModeWords`.
 */
function accessModeOf(words: string | undefined, declared?: AccessModeWords): "continuous" | "single_use" | undefined {
  const access = words?.trim().toLowerCase();
  if (access === "continuous" || /^ongoing access\b/u.test(access ?? "")) return "continuous";
  if (access === "single_use" || /^one-time access\b/u.test(access ?? "")) return "single_use";
  const starts = (mode: keyof AccessModeWords): boolean => access !== undefined && startsWithWords(access, declared?.[mode]);
  // Words that fit both modes state neither.
  if (starts("continuous") !== starts("single_use")) return starts("continuous") ? "continuous" : "single_use";
  return undefined;
}

/** True when the page's words for the end of access start with words the kit's `noExpiryWords` gives for "no end date". */
export function saysNoExpiry(words: string, declared: readonly string[] = []): boolean {
  return startsWithWords(words, declared);
}

export function displayedAccessModeOf(
  region: CapturedRegion | undefined,
  declared?: AccessModeWords
): AuthorizationReview["displayedAccessMode"] {
  if (region?.found !== true || region.visible !== true) return undefined;
  const mode = accessModeOf(region.text, declared);
  return mode === undefined ? undefined : { mode, language: region.lang ?? region.pageLang ?? null };
}

const DURATION = String.raw`(P\d+[YMD]|\d+ (?:days?|months?|years?))`;

/**
 * The duration a sentence gives right after one of the declared words; a denial right in front of the words states nothing.
 * `end` is what must follow the duration: the end of the sentence, or nothing in particular.
 */
function durationAfter(words: string, declared: readonly string[] = [], end = String.raw`(?=\.|$)`): string | undefined {
  for (const entry of declared) {
    const phrase = entry.trim().replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
    if (phrase === "") continue;
    // Only the first sentence counts. A full stop inside a name ("Notes.app") does not end it.
    const sentence = new RegExp(String.raw`^(?:(?:[^.]|\.(?=\S))*(?<!\b(?:never|not|no longer))\s)?${phrase} ${DURATION}${end}`, "iu");
    const found = sentence.exec(words.trim())?.[1];
    if (found) return found;
  }
  return undefined;
}

/**
 * The retention limit a page's wording states. The suite knows "Deleted after" and "Anonymized after"; a page with other
 * words gives the ones that stand before the duration in the kit's `retentionWords`.
 */
function retentionOf(words: string | undefined, declared?: RetentionWords): SelectionReviewTerms["retention"] {
  // What follows the duration (a note on the same element) may run on with no separator: the text of a block child.
  const match = new RegExp(`^(Deleted|Anonymized) after ${DURATION}`, "iu").exec(words ?? "");
  const deleted = durationAfter(words ?? "", declared?.delete);
  const anonymized = durationAfter(words ?? "", declared?.anonymize);
  // Words that fit both outcomes state neither.
  const said = match?.[2] ?? (deleted !== undefined && anonymized !== undefined ? undefined : (deleted ?? anonymized));
  if (said === undefined) return undefined;
  const amount = /^(\d+) ([dmy])/iu.exec(said);
  const deletes = match ? match[1]?.toLowerCase() === "deleted" : deleted !== undefined;
  return {
    max_duration: amount ? `P${amount[1]}${amount[2]?.toUpperCase()}` : said.toUpperCase(),
    on_expiry: deletes ? "delete" : "anonymize",
  };
}

/**
 * The items of a line a page words as "<label>: a, b". The label is the page's own wording ("Fields", "You are sharing",
 * "Accounts") and varies by product and by whether the page lets the owner narrow the request, so only the shape is read:
 * the text after the first colon. A line with no label colon is not a list the suite can read.
 */
const listOf = (words: string | undefined): string[] | undefined => {
  const colon = words?.indexOf(":") ?? -1;
  return words !== undefined && colon > 0 ? words.slice(colon + 1).split(",").map((item) => item.trim()).filter(Boolean) : undefined;
};

/**
 * Who a claims heading names. Core 1051 asks that the claims are attributed to the client and gives "[client name] says:" as one
 * example. A page that calls the client "the app" (the kit's `requesterWords`) has attributed them too: that is the client it shows.
 */
export const attributedRequester = (named: string, requesterLabel: string | undefined, words: readonly string[] | undefined): string =>
  requesterLabel !== undefined && words?.some((word) => word.toLowerCase() === named.trim().toLowerCase()) ? requesterLabel : named;

/**
 * A value the page says inside a sentence ("Says it is Reader."), which the kit names as `<region>.sentence`. It is shown when the
 * sentence holds, letter for letter, the value the product's review route states for the same session.
 */
export const saidIn = (sentence: string | undefined, stated: unknown): string | undefined =>
  typeof stated === "string" && stated !== "" && sentence?.includes(stated) ? stated : undefined;

/** The fields a page's floor line names. A line that words the floor as "none" is the explicit empty floor, not a field named none. */
export const floorOf = (words: string | undefined): string[] | undefined => {
  const named = listOf(words);
  return named?.length === 1 && named[0]?.toLowerCase() === "none" ? [] : named;
};

/** The digest the owner approves with: the narrowed read's when the owner narrows (the product digests the narrowed selection), else the plain read's. */
export function approvalDigest(plain: Readonly<Record<string, unknown>>, narrowed: Readonly<Record<string, unknown>> | undefined): string | undefined {
  return text(narrowed?.reviewDigest) ?? text(plain.reviewDigest);
}

/**
 * The addresses the open review requested, beside the requester's logo as the page drew it (null: a settled page drew none).
 * The policy branch is the one the kit's registration of this client puts it in: a trusted client that holds a logo is
 * verified, a client whose logo the product serves from an approved copy is proxied, and any other client's logo is denied.
 * A logo region the kit does not name, or a page not read, leaves the trace incomplete.
 */
export function requesterAssetTrace(
  run: Pick<KitRun, "parameters">,
  clientId: string | undefined,
  pageUrl: string,
  logoSrc: string | null | undefined,
  assets: { readonly complete: boolean; readonly requestedUrls: readonly string[] }
): NonNullable<AuthorizationReview["assetTrace"]> {
  const registered = run.parameters.identityClients?.find((client) => client.clientId === clientId && client.logoUri !== undefined);
  return {
    complete: assets.complete && logoSrc !== undefined,
    logoPolicy: registered?.proxiedLogoOrigin !== undefined ? "approved-proxied" : registered?.trusted ? "verified" : "denied",
    requestedUrls: assets.requestedUrls,
    ...(logoSrc !== undefined && { visibleIconUrl: logoSrc === null ? null : (URL.parse(logoSrc, pageUrl)?.href ?? logoSrc) }),
  };
}

/** What the review route needs to read the review that already holds the owner's choice. */
export interface FinalChoice {
  readonly values: Readonly<Record<string, unknown>>;
  readonly originalSession?: string;
}

/** The owner's review is read back on the session of the page that is open: the kit names the route and the page's address. */
export const readsOpenReview = (run: KitRun | undefined): run is KitRun =>
  run?.parameters.routes?.reviewRead !== undefined && run.parameters.addresses?.reviewEntry !== undefined;

/**
 * Make the owner's choice on the page and stop at the product's final review, when the kit marks one in the task that makes
 * the choice. `undefined`: the task has no marker, so the choice is played with the approval.
 */
export async function stageOwnerChoice(
  run: KitRun,
  owner: Pick<PushedOwner, "pageAddresses" | "stageFinalReview">,
  opened: OpenedReview,
  plan: PageChoicePlan,
  choice: AuthorizationOwnerChoice
): Promise<{ readonly opened: OpenedReview; readonly finalChoice: FinalChoice } | undefined> {
  const marked = run.parameters.pages?.some(({ task, commands }) => task === plan.decision && containsFinalReviewMarker(commands));
  if (!marked || opened.outcome.kind !== "awaiting-decision") return undefined;
  if (!readsOpenReview(run)) {
    throw stop.control(`owner-review.${plan.decision}`, "The final-review command requires reviewRead and the pending reviewEntry address.");
  }
  const originalSession = await sessionOfPage(run, owner, opened.outcome.url);
  const staged = await owner.stageFinalReview(opened, plan.decision, plan.choice);
  if (staged === opened) return undefined;
  return { opened: staged, finalChoice: { values: ownerChoiceValues(run, choice, true), ...(originalSession !== undefined && { originalSession }) } };
}

/**
 * Go on from the page a request opened to the product's final review, when the owner changes nothing and the kit marks that
 * page in its `approve` task. `undefined`: no such page is marked, or the request did not lead to one; the first page is
 * then the review the owner was shown. A refusal in place of the final review is returned, as the product's answer.
 */
export async function stagePlainReview(
  run: KitRun,
  owner: Pick<PushedOwner, "pageAddresses" | "reviewStillOpen" | "stageFinalReview" | "shownRefusal">,
  opened: OpenedReview
): Promise<{ readonly opened: OpenedReview; readonly finalChoice: FinalChoice } | undefined> {
  const marked = run.parameters.pages?.some(({ task, commands }) => task === "approve" && containsFinalReviewMarker(commands));
  if (!marked || opened.outcome.kind !== "awaiting-decision" || (await owner.shownRefusal()) !== undefined) return undefined;
  // The owner has one tab: when another request's page is on it already, this request is decided from its first page.
  if ((await owner.reviewStillOpen?.(opened)) === false) return undefined;
  const staged = await stageOwnerChoice(run, owner, opened, { decision: "approve", choice: { lists: {}, values: {} } }, {});
  const reached = staged !== undefined && (staged.opened.outcome.kind !== "stuck" || (await owner.shownRefusal()) !== undefined);
  return reached ? staged : undefined;
}

/**
 * Only the final display task supplies shown terms. The route supplies the separate artifact and the stream names
 * to look for. An uncaptured field stays unread even when the artifact states it.
 */
export async function readOpenReview(
  run: KitRun,
  owner: PushedOwner,
  outcome: Extract<OwnerOutcome, { kind: "awaiting-decision" }>,
  /** The source the request named, as the product knows it: the owner credential for the review route is for that source. */
  sourceAlias?: string,
  /** The owner's narrowing as the review route reads it (`{ownerReviewQuery}`), when the owner narrows before approving. */
  ownerReviewQuery?: string,
  finalChoice?: FinalChoice,
) {
  // The display may redirect while loading. Its named regions belong to the page the task began on, not
  // to another page that happened to be open when the owner runner stopped. The full captured address
  // binds the regions to this review even if two reviews share a pathname.
  const last = outcome.ran.at(-1);
  const [before, after] = outcome.captures.slice(-2);
  const onePage =
    last?.task === "show" &&
    before?.task === "show" && before.phase === "before" && before.url === outcome.url &&
    after?.task === "show" && after.phase === "after" && after.url === outcome.url
      ? last
      : undefined;
  const regions: Record<string, CapturedRegion> | undefined = onePage && { ...onePage.captured };
  const get = (key: string) => {
    const region = regions?.[key];
    return region?.found ? text(region.text) : undefined;
  };
  const detected = await sessionOfPage(run, owner, outcome.url);
  if (finalChoice?.originalSession !== undefined && detected !== undefined && detected !== finalChoice.originalSession) {
    throw stop.control("owner-review", "The final-review page named a different pending owner session.");
  }
  const sessionId = detected ?? finalChoice?.originalSession;
  const route = run.parameters.routes?.reviewRead;
  if (finalChoice !== undefined && (sessionId === undefined || route === undefined)) {
    throw stop.control("owner-review", "A reviewRead route on the pending session is needed for the final-review page.");
  }
  const context = routeContext(run, sessionId !== undefined && route !== undefined ? await owner.ownerSession() : undefined);
  const read = sessionId !== undefined && route !== undefined ? await callRoute(route, {
    ...baseValues(run), ...finalChoice?.values, sessionId, ...(sourceAlias !== undefined && { sourceAlias }),
  }, context) : undefined;
  const returned = read?.reply.status === 200 ? read.returned : {};
  // The declaration's name as the review bound it (identity, exact string, chosen language): the review's display values.
  const boundName = Array.isArray(returned.displayValues)
    ? (returned.displayValues as Array<Record<string, unknown>>).find((row) => row?.id === "display.name")
    : undefined;
  const boundLabel =
    boundName && typeof boundName.value === "string"
      ? { member: "display.name", language: typeof boundName.language === "string" ? boundName.language : null, text: boundName.value }
      : undefined;
  // The page is read before the owner narrows, so it draws the request's own terms; the review the owner approves is the one
  // the product's review route states for the narrowing (the signed adapter read it there). Its streams are the narrowed ones.
  const narrowedRead =
    finalChoice === undefined && ownerReviewQuery !== undefined && ownerReviewQuery !== "" && sessionId !== undefined && route !== undefined && JSON.stringify(route).includes("{ownerReviewQuery}")
      ? await callRoute(route, { ...baseValues(run), sessionId, ownerReviewQuery, ...(sourceAlias !== undefined && { sourceAlias }) }, context)
      : undefined;
  const narrowed = narrowedRead?.reply.status === 200 ? reviewTermsOf({ ...returned, ...narrowedRead.returned }) : null;
  const bound = narrowed ?? reviewTermsOf(returned);
  const artifact = bound && boundLabel ? { ...bound, declarationLabel: boundLabel } : bound;
  // The product's review route refusing the session with an OAuth error is the owner's review refusing the request (the
  // signed adapter read the same answer): nothing of it is released to the client, whatever the page drew beside it.
  const refusal =
    read?.reply.status === 400 && typeof plainObject(read.reply.json).error === "string"
      ? { status: 400, body: plainObject(read.reply.json) }
      : undefined;
  // The same route refusing the choice the owner made: the review of that choice does not exist, and its answer says why.
  const refusedChoice = finalChoice !== undefined && read !== undefined && refusesChoice(read) ? read.reply : undefined;
  // The kit names a stream's regions with `{stream}`; each is read, on the page still open, for every stream the review lists.
  if (regions && onePage && owner.readRegion) {
    for (const command of onePage.commands) {
      if (command[0] !== "capture" || !isStreamRegion(fillSelector(command[2], {}))) continue;
      for (const { name } of artifact?.streams ?? []) {
        try {
          regions[command[1].replaceAll("{stream}", name)] = await owner.readRegion(fillSelector(command[2], { stream: name }));
        } catch {
          // A stream name that cannot go in a selector names no region: its terms stay unread.
        }
      }
    }
  }
  const purposeCode = get("purposeCode");
  const inSentence = (key: "purposeDescription" | "requesterLabel"): string | undefined => saidIn(get(`${key}.sentence`), returned[key]);
  // A page can put the whole sentence ("This app says: …") in the region a kit names for the purpose: the exact value the
  // sentence holds is the purpose, and the region's own text counts only when no sentence holds it.
  const purpose = inSentence("purposeDescription") ?? get("purposeDescription");
  const purposeDescription = purposeCode !== undefined ? purpose?.split(` ${purposeCode}`)[0] : purpose;
  const accessMode = accessModeOf(get("accessMode"), run.parameters.accessModeWords);
  const displayedAccessMode = displayedAccessModeOf(regions?.accessMode, run.parameters.accessModeWords);
  const timeExplanation = get("timeExplanation");
  // The language the explanation is written in, as the page marks it (its own mark, else the document's).
  const timeExplanationLanguage = regions?.timeExplanation?.found === true ? regions.timeExplanation.lang ?? regions.timeExplanation.pageLang : undefined;
  const expiry = get("expiresAt");
  const settled = regions?.accessMode?.found === true || regions?.purposeCode?.found === true;
  // The region the kit names for the expiry, absent from a page that otherwise showed its terms, is an observed absence.
  // So are words the kit names as "no end date", on the region itself.
  const noExpiry = expiry !== undefined && saysNoExpiry(expiry, run.parameters.noExpiryWords);
  const expiresAt =
    noExpiry || (regions?.expiresAt?.found === false && settled)
      ? null
      : expiry && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/u.test(expiry)
        ? expiry
        : // The page draws the expiry as a day in the owner's wording, which is not the instant. When it drew one, the instant
          // is the one the product's review route states for the same session (the signed adapter read it there).
          expiry && typeof artifact?.expiresAt === "string"
          ? artifact.expiresAt
          : undefined;
  const retention = retentionOf(get("retention"), run.parameters.retentionWords);
  const requesterLabel = get("requesterLabel") ?? inSentence("requesterLabel");
  // The trust badge the page draws (kit region `trustIndicator`). A badge that says the requester is unverified is no positive
  // indicator (null); any other text is the positive indicator as written. A page that settled on its terms and has no
  // badge shows none (null); a page that was not read leaves it unread.
  const badge = get("trustIndicator");
  const positiveTrustIndicator = badge !== undefined ? (/^\s*unverified\b/iu.test(badge) ? null : badge) : regions?.trustIndicator?.found === false && settled ? null : undefined;
  const streams = artifact?.streams.map(({ name }) => {
    const fields = listOf(get(`stream.${name}.fields`));
    const instanceIds = listOf(get(`stream.${name}.instances`));
    const required = floorOf(get(`stream.${name}.requiredFields`));
    const resources = listOf(get(`stream.${name}.resources`));
    if (!fields || !instanceIds) return undefined;
    // The page states a stream's window in the owner's own wording ("From January 1, 2026 (included)"), which carries no
    // bound as a value. When the kit's page task read that wording, the route's `time_constraint` is the bound it states:
    // the signed adapter read the window the same way. A review whose page showed no time wording takes no bound.
    // A page of several streams words each window beside its stream: the kit then names `stream.{stream}.time`.
    const window = timeExplanation ?? get(`stream.${name}.time`) ? artifact?.streams.find((row) => row.name === name)?.time_constraint : undefined;
    return {
      ...(window && { time_constraint: window }),
      name, fields, instance_ids: instanceIds,
      ...(required && { required_fields: required }),
      ...(resources && { resources }),
    };
  });
  const allStreams = streams?.every((row) => row !== undefined) ? streams : undefined;
  // What else the page drew, read from regions the kit names (the suite's names for them; the kit gives the selectors).
  // A region the page did not draw, on a page that otherwise settled, is an observed absence; a page not read leaves it unread.
  const shownRegion = (key: string): CapturedRegion | undefined => (regions?.[key]?.found === true ? regions[key] : undefined);
  const absent = (key: string): boolean => regions?.[key]?.found === false && settled;
  const monogramText = get("requesterMonogram");
  const requesterMonogram = monogramText !== undefined ? monogramText : absent("requesterMonogram") ? null : undefined;
  const nameRegion = shownRegion("declarationLabel");
  const declarationLabel = nameRegion?.text ? { member: "display.name", language: nameRegion.lang ?? boundLabel?.language ?? null, text: nameRegion.text } : undefined;
  const claimItems = shownRegion("claimsList")?.items;
  const claimsSection = shownRegion("claimsSection");
  const attributionWords = shownRegion("claimsAttribution")?.text;
  const treatmentOf = (key: string) => shownRegion(key)?.category ?? "not shown";
  const clientClaims = claimItems ?? (absent("claimsList") || absent("claimsSection") ? [] : undefined);
  const claimPresentation =
    claimItems && claimItems.length > 0
      ? {
          claim: claimItems.join("\n"),
          attributedTo: attributionWords ? attributedRequester(attributionWords.replace(/\s*says:?$/u, ""), requesterLabel, run.parameters.requesterWords) : null,
          claimTreatment: `client-claims section; unverified=${claimsSection?.data?.unverified === "true"}; attribution heading=${attributionWords !== undefined}; disclaimer=${shownRegion("claimsDisclaimer") !== undefined}`,
          declarationTreatment: treatmentOf("declarationLabel"),
          fieldTreatment: treatmentOf("fieldsBlock"),
          purposeTreatment: treatmentOf("purposeBlock"),
        }
      : undefined;
  // Where the page keeps each consent category, when the kit names those regions: the words a person reads to say whether
  // the categories are apart. A category the page did not draw is left out, and its reading then has nothing to read.
  const categories = Object.entries(regions ?? {}).filter(([key]) => key.startsWith("category."));
  const categoryTexts = categories.length === 0
    ? undefined
    : Object.fromEntries(categories.flatMap(([key, region]) => (region.found && region.text ? [[key.slice("category.".length), region.text]] : [])));
  const logo = shownRegion("requesterLogo");
  const assetTrace = onePage && owner.pageAssets ? requesterAssetTrace(run, artifact?.clientId, outcome.url, logo?.src ?? (absent("requesterLogo") ? null : undefined), await owner.pageAssets()) : undefined;
  // The links the page drew for the app (its privacy policy, terms and website), as written on the page.
  const linkOf = (key: string) => shownRegion(key)?.href;
  const requesterLinks = requesterLinkObservations(regions);
  const clientIdShown = shownRegion("clientId")?.text?.trim() || (requesterLabel !== undefined && requesterLabel === artifact?.clientId ? requesterLabel : undefined);
  // The client identifier the page falls back to when the client has no display name is not a display name the page rendered.
  const clientDisplay = requesterLabel && requesterLabel !== artifact?.clientId
    ? {
        name: requesterLabel,
        ...(logo?.src && { logo_uri: logo.src }),
        ...(linkOf("requesterPolicyLink") && { policy_uri: linkOf("requesterPolicyLink") }),
        ...(linkOf("requesterTermsLink") && { tos_uri: linkOf("requesterTermsLink") }),
        ...(linkOf("requesterHomepageLink") && { uri: linkOf("requesterHomepageLink") }),
      }
    : undefined;
  const statements = run.parameters.disclosure === undefined ? undefined : disclosureStatementsOf(run.parameters.disclosure, regions, run.parameters.disclosureTemplate);
  const terms: SelectionReviewTerms & { clientClaims?: readonly string[] } = {
    ...(requesterMonogram !== undefined && { requesterMonogram }),
    ...(declarationLabel && { declarationLabel }),
    ...(claimPresentation && { claimPresentation }),
    ...(clientClaims && { clientClaims }),
    ...(clientDisplay && { clientDisplay }),
    ...(statements && onePage && { disclosureStatements: statements }),
    ...(purposeCode && { purposeCode }),
    ...(purposeDescription && purposeDescription !== purposeCode && { purposeDescription }),
    // A limit the page states shows the retention terms; a page that states no limit witnesses the absence.
    ...(retention !== undefined ? { retention } : statements?.some(({ facet }) => facet === "no-retention-limit") ? { retention: null } : {}),
    ...(expiresAt !== undefined && { expiresAt }),
    ...(requesterLabel && { requesterLabel }),
    // The identifier where the page draws it, or the name's place when a requester with no display name is drawn by it.
    ...(clientIdShown !== undefined && { clientId: clientIdShown }),
    ...(positiveTrustIndicator !== undefined && { positiveTrustIndicator }),
    ...(timeExplanation && { timeExplanation }),
    ...(timeExplanation && timeExplanationLanguage && { timeExplanationLanguage }),
    ...((narrowed?.streams ?? allStreams) && { streams: (narrowed?.streams ?? allStreams) as NonNullable<typeof allStreams> }),
    // The conditions the page represents as Core-enforced: the `coreConditions` region, absent on a settled page
    // being an observed absence. A kit that names no such region leaves them unread.
    ...((() => {
      const conditions = coreConditionsFromRegion(regions?.coreConditions, settled);
      return conditions === undefined ? {} : { coreEnforcedConditions: conditions };
    })()),
  };
  // The labels the page drew beside each stream before any choice (kit regions `stream.{stream}.necessity`), with the language
  // the page marks them with; unread when the kit names no such region or the page drew none.
  const necessity = (artifact?.streams ?? []).flatMap(({ name }) => {
    const region = regions?.[`stream.${name}.necessity`];
    return region?.found === true && typeof region.text === "string" && region.text !== "" ? [{ stream: name, text: region.text, language: region.lang ?? region.pageLang }] : [];
  });
  const necessityLanguage = necessity.find(({ language }) => typeof language === "string")?.language;
  // A page that marks no language leaves the language empty: the case then says what it read instead of judging English labels.
  const streamChoices = necessity.length > 0
    ? { language: (necessityLanguage ?? "").toLowerCase().split("-")[0] as string, labels: necessity.map(({ stream, text }) => ({ stream, text })) }
    : undefined;
  if (onePage !== undefined && ownerReviewQuery !== undefined) {
    // What the earlier-step read had to work with, for a run where no earlier wording was found.
    const wording = (artifact?.streams ?? []).map(({ name }) => `${name}: ${(["label", "detail", "description"] as const).map((part) => `${part}=${JSON.stringify(regions?.[`stream.${name}.${part}`]?.found === true ? regions[`stream.${name}.${part}`]?.text ?? null : null)}`).join(" ")}`);
    const ids = Array.isArray(returned.displayValues) ? (returned.displayValues as Array<Record<string, unknown>>).map((row) => String(row?.id)) : [];
  }
  return {
    artifact,
    ...(streamChoices && { streamChoices }),
    // Declaration text the steps before this final review showed, from their own captures.
    earlierSteps: [
      ...earlierStepsOf(outcome.ran),
      ...earlierStreamWording(artifact?.streams?.map(({ name }) => name) ?? [], regions, returned.displayValues, ownerReviewQuery !== undefined && ownerReviewQuery !== "", before?.html),
    ],
    terms,
    // A kit that names the region holding the link to an explanation: a read page that does not draw it offers none.
    offersNoExplanation: run.parameters.disclosure?.explanation !== undefined && onePage !== undefined && statements !== undefined && absent(run.parameters.disclosure.explanation),
    shown: reviewTermsOf({ ...terms, accessMode }),
    ...(displayedAccessMode && { displayedAccessMode }),
    ...(retentionGoesOn(get("retention"), run.parameters.retentionWords) && { retentionUnread: true as const }),
    ...(requesterLinks && { requesterLinks }),
    ...(assetTrace && { assetTrace }),
    ...(categoryTexts && { categoryTexts }),
    // The digest the owner approves with is the one of the review as narrowed (a product digests the narrowed selection).
    revision: approvalDigest(returned, narrowedRead?.reply.status === 200 ? narrowedRead.returned : undefined),
    // The display values the review route says it chose, with their languages: what the approval binds (AS-34).
    ...(Array.isArray(returned.displayValues) && { displayValues: returned.displayValues as readonly Record<string, unknown>[] }),
    sessionId,
    context,
    ...(sourceAlias !== undefined && { sourceAlias }),
    declarationVersion: text(returned.declarationVersion),
    sourceKind: text(returned.sourceKind),
    ...(refusal !== undefined && { refusal }),
    ...(refusedChoice !== undefined && { refusedChoice }),
  };
}

/** A client-error answer that takes no decision and names no OAuth error of its own; a 409 says the review moved on. */
export const refusesChoice = ({ reply }: RouteReply): boolean =>
  reply.status >= 400 && reply.status < 500 && reply.status !== 409 && text(plainObject(reply.json).error) === undefined;

/**
 * True when declared words give a duration and the sentence then goes on ("after 30 days, or sooner if you ask"). What the
 * rest does to the limit is for a person, so the limit is not read, and the page is not said to show another one.
 */
function retentionGoesOn(words: string | undefined, declared?: RetentionWords): boolean {
  return retentionOf(words, declared) === undefined &&
    [declared?.delete, declared?.anonymize].some((list) => durationAfter(words ?? "", list, "") !== undefined);
}

/** An issued grant ID is read only from a successful Core token response. */
export function grantOfToken(status: number, body: unknown): Record<string, unknown> | undefined {
  const token = plainObject(body);
  const details = token.authorization_details;
  if (status !== 200 || !text(token.access_token) || !Array.isArray(details) || details.length !== 1) return undefined;
  const detail = plainObject(details[0]);
  return detail.type === DATA_ACCESS && Object.keys(plainObject(detail.grant)).length > 0 ? plainObject(detail.grant) : undefined;
}

/**
 * True when the owner's page offered no way to decide: every task ran and the page stayed. An approval the page did take and
 * that brought the client nothing is not one: only a refusal the page shows says the product did not take it.
 */
export const pageTookNoDecision = (outcome: OwnerOutcome): boolean =>
  outcome.kind === "stuck" && outcome.reason.startsWith(PAGE_DID_NOT_MOVE);

/** The product's answer on its decision route when it sends the owner nowhere (a refusal): the status, its body and its error code. */
export const answerOfRoute = (reply: { readonly status: number; readonly json?: unknown }, ownerTermRefusal?: string) => {
  const body = plainObject(reply.json);
  const errorCode = text(body.error);
  return { status: reply.status, body, ...(errorCode !== undefined && { errorCode }), ...(namesRefusedOwnerTerm(reply.status, errorCode, body, ownerTermRefusal) && { ownerTermRefused: true as const }) };
};

/**
 * True when the product's 409 stale_review is its refusal of the owner's proposed term rather than the review having moved
 * on. The kit declares the words its error description uses for that (`ownerTermRefusal`, a pattern); with none declared
 * no answer is read as a refusal.
 */
export const namesRefusedOwnerTerm = (status: number, errorCode: string | undefined, body: Record<string, unknown>, declared: string | undefined): boolean => {
  const description = text(body.error_description);
  return declared !== undefined && status === 409 && errorCode === "stale_review" && description !== undefined && new RegExp(declared, "iu").test(description);
};

/**
 * The client's arrival as read from the decision route's JSON `redirect_uri`. That address is the product's answer to the
 * owner's call, not the redirect the client receives, and a product may leave the client's state off it; the state is then
 * the one the request carried, and a state the product does return is still compared.
 */
export const arrivalFromRoute = (arrival: URLSearchParams | undefined, state: string): URLSearchParams | undefined => {
  if (arrival === undefined || arrival.has("state")) return arrival;
  const read = new URLSearchParams(arrival);
  read.set("state", state);
  return read;
};

/** True when the owner's page has no control for a choice the owner made: a control it does not draw, or one it keeps fixed. */
export const pageCannotCarryChoice = (outcome: OwnerOutcome): boolean => {
  if (outcome.kind !== "stuck") return false;
  // A choice staged at the final review wraps the same page observation in its own sentence.
  const reason = outcome.reason.replace(/^The "[^"]*" task did not complete its final-review command: /u, "");
  return reason.startsWith("The page offers nothing matching") || reason.startsWith(PAGE_DID_NOT_MOVE) || /^The page keeps .* does not let the owner change it\./su.test(reason);
};

/**
 * Where a decision route sends the owner back to the app. A route that took the decision names it on a 2xx answer, or answers
 * with the browser redirect itself (`authorizationResponseIn`). A route that
 * refused the decision itself may answer 4xx and still name the app's callback with the OAuth `error` on it (RFC 6749 section
 * 4.1.2.1): the owner's browser goes there, so that callback is what the app receives. A 4xx callback without an error, or with
 * a code, is not a refusal the app was sent, and the plain answer stands. So does a 409: a stale review decides nothing about
 * the request, whatever address comes with it.
 */
export function clientReturnOf(routed: RouteReply): string | undefined {
  const redirect = text(routed.returned.redirectUri);
  if (redirect === undefined) return undefined;
  const { status } = routed.reply;
  if ((status >= 200 && status < 300) || status === 302 || status === 303) return redirect;
  const sent = URL.parse(redirect)?.searchParams;
  return status >= 400 && status < 500 && status !== 409 && sent?.has("error") === true && !sent.has("code") ? redirect : undefined;
}

/**
 * The digest of the review as the owner's choice shapes it. A product that digests the narrowed review answers 409
 * `stale_review` to a decision carrying a choice against the digest of the unnarrowed one, so the review is read again with
 * the choice (the kit's `reviewRead` names `{ownerReviewQuery}` in its address or `{ownerNarrowing?}` in its body). A kit whose
 * review route carries neither keeps the digest read. A review route that takes the narrowing in its body and refuses it has
 * answered the owner's choice: that answer comes back as `refused`, so the unnarrowed review is never approved in its place.
 */
export async function revisionWithChoice(
  run: KitRun,
  owner: Pick<PushedOwner, "ownerSession">,
  read: { readonly sessionId: string | undefined; readonly revision: string | undefined; readonly sourceAlias?: string | undefined },
  ownerReviewQuery: string | undefined,
  /** The choice by kind (`narrowingByKind`), for a review route that takes it in its body. */
  ownerNarrowing?: unknown
): Promise<{ readonly revision: string | undefined; readonly refused?: RouteReply }> {
  const route = run.parameters.routes?.reviewRead;
  const inAddress = ownerReviewQuery !== undefined && ownerReviewQuery !== "" && JSON.stringify(route ?? null).includes("{ownerReviewQuery}");
  const inBody = ownerNarrowing !== undefined && routeCarries(route, "ownerNarrowing");
  if (route === undefined || read.sessionId === undefined || !(inAddress || inBody)) return { revision: read.revision };
  const again = await callRoute(
    route,
    { ...baseValues(run), sessionId: read.sessionId, ...(ownerReviewQuery !== undefined && { ownerReviewQuery }), ...(inBody && { ownerNarrowing }), ...(read.sourceAlias !== undefined && { sourceAlias: read.sourceAlias }) },
    routeContext(run, await owner.ownerSession())
  );
  if (again.reply.status === 200) return { revision: text(again.returned.reviewDigest) ?? read.revision };
  return { revision: read.revision, ...(inBody && { refused: again }) };
}

/**
 * The owner's decision on the product's own decision route, for a review whose page offered none (a disabled Approve, a
 * control the page tasks cannot reach). The suite sends it as the owner, for the same session the page opened and with the
 * revision the page showed, so the product answers what it would answer the page: a redirect to the client, or its refusal.
 */
export async function decideOnRoute(
  run: KitRun,
  owner: Pick<PushedOwner, "ownerSession">,
  read: { readonly sessionId: string | undefined; readonly revision: string | undefined; readonly sourceAlias?: string | undefined },
  decision: "approve" | "deny",
  /** The case values that carry the owner's choice, for a choice the page does not offer a control for (`ownerChoiceValues`). */
  choice: Readonly<Record<string, unknown>> = {}
): Promise<{ readonly reply: RouteReply; readonly arrival?: URLSearchParams } | undefined> {
  const route = run.parameters.routes?.reviewDecision;
  if (route === undefined || read.sessionId === undefined) return undefined;
  const { revision, refused } = await revisionWithChoice(run, owner, read, typeof choice.ownerReviewQuery === "string" ? choice.ownerReviewQuery : undefined, choice.ownerNarrowing);
  if (refused !== undefined) {
    const sentBack = clientReturnOf(refused);
    return { reply: refused, ...(sentBack !== undefined && { arrival: new URL(sentBack).searchParams }) };
  }
  const reply = await callRoute(
    route,
    { ...choice, ...baseValues(run), sessionId: read.sessionId, decision, ...(revision && { reviewDigest: revision }), ...(read.sourceAlias !== undefined && { sourceAlias: read.sourceAlias }) },
    routeContext(run, await owner.ownerSession())
  );
  const redirect = clientReturnOf(reply);
  return { reply, ...(redirect !== undefined && { arrival: new URL(redirect).searchParams }) };
}

/**
 * The wording the page drew beside each stream before any choice (kit regions `stream.{stream}.label|detail|description`) counts
 * as declaration text only when it is exactly the display value the review bound for it (`streams[stream].display.label`, `.detail`,
 * `.description`): a label the page derives from the stream's name is not the declaration's. The step affected the choice when the
 * owner then narrowed the request. The page it was read from is the page as the owner saw it before that choice.
 */
export function earlierStreamWording(
  streams: readonly string[],
  regions: Readonly<Record<string, CapturedRegion>> | undefined,
  displayValues: unknown,
  narrowed: boolean,
  page: string | undefined
): { readonly affectedChoice: boolean; readonly label: { readonly member: string; readonly language: string | null; readonly text: string }; readonly page?: string }[] {
  if (regions === undefined || !Array.isArray(displayValues)) return [];
  const same = (left: string, right: string) => left.replace(/\s+/gu, " ").trim() === right.replace(/\s+/gu, " ").trim();
  return streams.flatMap((stream) =>
    (["label", "detail", "description"] as const).flatMap((part) => {
      const shown = regions[`stream.${stream}.${part}`];
      const id = part === "description" ? `streams[${stream}].description` : `streams[${stream}].display.${part}`;
      const bound = (displayValues as Array<Record<string, unknown>>).find((row) => row?.id === id && typeof row.value === "string" && shown?.found === true && typeof shown.text === "string" && same(row.value, shown.text));
      return bound === undefined
        ? []
        : [{ affectedChoice: narrowed, label: { member: id, language: typeof bound.language === "string" ? bound.language : null, text: bound.value as string }, ...(page && { page }) }];
    })
  );
}
