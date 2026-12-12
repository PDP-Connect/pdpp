// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FixtureBoundFormat } from "./authorization-time-bound.ts";
import { fixtureReviewBound } from "./authorization-time-bound.ts";
import { parse } from "bcp-47";
import type { Detail, FixtureStreamGrant } from "../client-selection.ts";
import { object } from "../client-selection.ts";
import type { AuthorizationFault, AuthorizationReviewTerms } from "../families/authorization.ts";
import type { DeclarationLabel, DisclosureFacet, DisclosureStatement, IdentityNames } from "../selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE, DECLARATION_SELECTION_FIXTURE as SEEDS } from "../selection-fixture.ts";

const labels = { en: "Fixture library", es: "Biblioteca de prueba", FR: "Bibliothèque de test" } as const;
const defaultTag = "FR";
const SPACE = /\s+/u;

function declarationLabel(
  hints: string,
  fallback: string = defaultTag,
  lookup = true,
  values: Readonly<Record<string, string>> = labels
): DeclarationLabel {
  for (const tag of hints.split(SPACE)) {
    if (!(tag && parse(tag).language)) {
      continue;
    }
    for (const [key, value] of Object.entries(values)) {
      const target = key.toLowerCase();
      let candidate = tag.toLowerCase();
      // Core 6.R1080-1: Lookup shortens each tag from the end until a key matches; the fault matches only the exact tag.
      while (lookup && candidate.length > target.length && candidate.includes("-")) {
        candidate = candidate.slice(0, candidate.lastIndexOf("-"));
        if (candidate.at(-2) === "-") {
          candidate = candidate.slice(0, -2);
        }
      }
      if (target === candidate) {
        return { member: "display.name", language: key, text: value };
      }
    }
  }
  const fallbackValue = values[fallback];
  if (fallbackValue === undefined) throw new Error("The fixture requires a label in its default language.");
  return { member: "display.name", language: fallback, text: fallbackValue };
}

function inlineDisplay(params: URLSearchParams): Detail | undefined {
  try {
    return object(JSON.parse(params.get("client_display") ?? "null"));
  } catch {
    return undefined;
  }
}

function displayLinks(display: Detail | undefined): Record<string, string> {
  const links: Record<string, string> = {};
  for (const member of ["policy_uri", "tos_uri"] as const) {
    const value = display?.[member];
    if (typeof value !== "string") {
      continue;
    }
    try {
      if (new URL(value).protocol === "https:") {
        links[member] = value;
      }
    } catch {
      // A malformed optional URL is omitted from the rendered identity.
    }
  }
  return links;
}

/**
 * The post-ending statement each seeded disclosure fault omits. Each entry is the one facet that the Core
 * record named by the fault (6.R1288-1 through 6.R1299-1) requires the final review to show.
 */
const OMITTED_DISCLOSURE: Partial<Record<AuthorizationFault, DisclosureFacet>> = {
  "AS-45": "attempt-not-answer",
  "6.R1288-1": "keep-use-for-purpose",
  "6.R1291-1": "deletion-any-time",
  "6.R1292-1": "learns-on-answer",
  "6.R1293-1": "attempt-not-answer",
  "6.R1294-1": "not-running-does-not-check",
  "6.R1295-1": "outage-keeps-indefinitely",
  "6.R1297-1": "erasure-scope",
  "6.R1299-1": "offered-deletion-instruction",
};

/**
 * Core 6.R1298-1: the owner can decline a grant that states no retention limit. The fault denies it outright. Leaving
 * the decline sentence out is no longer a fault the suite can decide (835da598da): decline wording may sit in a row it
 * does not hold, so a missing sentence is Not run, and only an explicit denial fails the record.
 */
function unlimitedRetentionText(fault?: AuthorizationFault): string {
  return fault === "6.R1298-1"
    ? "There is no stated retention limit. The app may keep the data until it receives a deletion request. You cannot decline this request."
    : "There is no stated retention limit. You can decline this request, or the app may keep the data until it receives a deletion request.";
}

function disclosure(retention: unknown, fault?: AuthorizationFault): readonly DisclosureStatement[] {
  const limit = object(retention);
  const terms: DisclosureStatement[] = [
    {
      facet: "keep-use-for-purpose",
      language: "en",
      text: "When the grant ends, the app can keep using data it received for the approved purpose unless you ask for deletion.",
    },
    {
      facet: limit ? "retention-limit-bounds" : "no-retention-limit",
      language: "en",
      text: limit
        ? `The app committed to a ${limit.max_duration} retention limit and will ${limit.on_expiry} the data at the limit.`
        : unlimitedRetentionText(fault),
    },
    {
      facet: "deletion-any-time",
      language: "en",
      text: "You can ask for deletion any time while the app may hold your data.",
    },
    {
      facet: "learns-on-answer",
      language: "en",
      text: "The app learns of your deletion request here only when it next gets an answer. While it runs, it tries at least daily, then hourly after a failed attempt and at least daily during a long outage.",
    },
    {
      facet: "attempt-not-answer",
      language: "en",
      text: "An attempt is not an answer. There is no maximum delivery delay.",
    },
    {
      facet: "not-running-does-not-check",
      language: "en",
      text: "An app that is not running does not check. It learns of the request only when it next runs and checks.",
    },
    {
      facet: "erasure-scope",
      language: "en",
      text: "Deletion covers the data received under the grant, its derivatives, and processor and backup copies, subject to the protocol exclusions and legal-retention exception.",
    },
    {
      // Core 1299, worded as Core 1652's example owner statement: the AS cannot know whether the app offers deletion.
      facet: "offered-deletion-instruction",
      language: "en",
      text: "If the app offers deletion, deleting inside it binds the app at once. That is an instruction, not instant physical deletion.",
    },
    ...(limit
      ? []
      : [
          {
            facet: "outage-keeps-indefinitely",
            language: "en",
            text: "If this server stops answering permanently, the app may keep using this data for the approved purpose indefinitely.",
          } as const,
        ]),
  ];
  // Core 6.R1286-1: the fault leaves the whole held-data section out of the final review.
  // Core 6.R1290-1: the fault leaves out whichever retention statement applies to the grant.
  const omitted = (facet: DisclosureFacet | undefined): boolean =>
    fault === "6.R1286-1" ||
    (fault === "6.R1290-1" && (facet === "retention-limit-bounds" || facet === "no-retention-limit")) ||
    (fault !== undefined && OMITTED_DISCLOSURE[fault] === facet);
  return [
    ...terms.filter(({ facet }) => !omitted(facet)),
    ...(fault === "AS-56a"
      ? []
      : [
          {
            facet: "independent-recipient-restriction",
            language: "en",
            text: "Ordinary access does not authorize the app to disclose PDPP data to an independent recipient.",
          } as const,
          {
            facet: "processor-acting-for-client",
            language: "en",
            text: "A processor acting for the app may process data on its behalf under the app's obligations.",
          } as const,
        ]),
  ];
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function timeDisclosure(
  streams: readonly FixtureStreamGrant[],
  showCrossing: boolean,
  format: FixtureBoundFormat,
  fault?: AuthorizationFault
): string {
  return streams
    .flatMap(({ name, time_constraint: range }) => {
      if (!range) {
        return [];
      }
      const fieldMeaning =
        range.field === FIXTURE.instantField
          ? "The instant the source recorded the event."
          : `The source's ${range.field} value.`;
      // Core 5.R879-1: the declared meaning is shown in the time field's own context, so it names the field.
      const meaning = name === SEEDS.period.stream ? `${range.field}: ${SEEDS.period.meaning}` : fieldMeaning;
      return [
        meaning,
        ...(range.since
          ? [
              fixtureReviewBound(
                "since",
                range.since,
                format,
                fault === "AS-28a" && name === SEEDS.period.stream ? fault : undefined
              ),
            ]
          : []),
        ...(range.until ? [fixtureReviewBound("until", range.until, format)] : []),
        ...(name === SEEDS.period.stream
          ? ["Matching records can contain data from outside the selected window."]
          : []),
        ...(showCrossing ? ["The app can see records leave this window."] : []),
      ];
    })
    .join(" ");
}

/** Core 6.R1030: the resolved display name is shown, otherwise the client_id. The fault shows nothing when no name resolves. */
function requesterFor(resolvedName: string | undefined, clientId: string, fault?: AuthorizationFault): string {
  if (fault === "6.R1030-2") {
    return resolvedName ?? "";
  }
  return resolvedName ?? clientId;
}

/** Core 6.R1079 and 6.R1081: the owner's language first, then ui_locales in request order; no match uses default_language. */
function localizedLabel(language: string | undefined, requested: string, fault?: AuthorizationFault): DeclarationLabel {
  if (fault === "AS-34a") {
    return declarationLabel("");
  }
  const ordered = fault === "6.R1079-1" ? requested.split(SPACE).reverse().join(" ") : requested;
  return declarationLabel(
    `${language ?? ""} ${ordered}`,
    fault === "6.R1081-1" ? "en" : defaultTag,
    fault !== "6.R1080-1"
  );
}

/** Core 6.R1077: one version of the language map is rendered. The fault renders every version. */
function chosenLabel(localized: DeclarationLabel, fault?: AuthorizationFault): DeclarationLabel {
  return fault === "6.R1077-1" ? { ...localized, text: Object.values(labels).join(" | ") } : localized;
}

/** Core 6.16-11, 6.16-21 and 7.2-6: the final review shows each term the fault names, wrongly. */
function omitSeededTerm(shown: AuthorizationReviewTerms, fault?: AuthorizationFault): AuthorizationReviewTerms {
  switch (fault) {
    case "6.16-11":
      return { ...shown, retention: null };
    case "6.16-21":
      return { ...shown, expiresAt: null };
    case "7.2-6":
      return { ...shown, streams: shown.streams.map((stream) => ({ ...stream, instance_ids: [] })) };
    default:
      return shown;
  }
}

/**
 * Core 6.R1030-1: the fault drops the validated names. Core 6.R1029-1: the best available source wins; the fault
 * prefers the weakest source.
 */
function validatedNameFor(names: IdentityNames, fault: AuthorizationFault | undefined): string | undefined {
  if (fault === "6.R1030-1") {
    return undefined;
  }
  if (fault === "6.R1029-1") {
    return names.binding ?? names.statement ?? names.registration;
  }
  return names.registration ?? names.statement ?? names.binding;
}

/** The client's declared commitments, bound exactly as sent: Core names no normalization form. */
function sentCommitments(detail: Detail): string[] {
  const claims = object(detail.client_claims)?.commitments;
  if (!Array.isArray(claims)) {
    return [];
  }
  return claims.filter((value): value is string => typeof value === "string");
}

/** Core 6.R1091-2: when the description is present, the review displays it; the fault drops it. */
function purposeDescriptionTerm(description: string | undefined, fault: AuthorizationFault | undefined) {
  return description === undefined || fault === "6.R1091-2" ? {} : { purposeDescription: description };
}

/** The first client commitment, shown with its own treatment, or nothing when the client declared none. */
function claimTerms(
  claim: string | undefined,
  commitments: readonly string[],
  clientId: string,
  fault: AuthorizationFault | undefined
) {
  if (claim === undefined) {
    return {};
  }
  return {
    claimPresentation: {
      claim,
      attributedTo: fault === "AS-7a" ? null : clientId,
      // Core 6.R1069: the claim keeps its own treatment, distinct from the enforced and policy categories.
      claimTreatment: fault === "6.R1069-2" ? "enforced access" : "client assertion",
      declarationTreatment: "publisher description",
      fieldTreatment: "enforced access",
      purposeTreatment: "structured policy",
    },
    clientClaims: commitments,
  };
}

/**
 * The status for a client whose identity the AS verified by domain control (Core 6.R1033-1-m): it names the domain and
 * says nothing more. One fault asserts an unqualified verification; another presents it as a review of the client
 * (Core 6.R1033-2).
 */
function domainStatus(domain: string | undefined, fault: AuthorizationFault | undefined): string | null {
  if (domain === undefined) {
    return null;
  }
  if (fault === "6.R1033-1-m") {
    return "Verified app";
  }
  return fault === "6.R1033-2" ? `Verified domain: ${domain}. Reviewed and safe to use` : `Verified domain: ${domain}`;
}

export function renderReview(
  params: URLSearchParams,
  clientId: string,
  terms: {
    readonly streams: readonly FixtureStreamGrant[];
    readonly access_mode: "single_use" | "continuous";
    readonly purpose_code: string;
    readonly purpose_description?: string;
    readonly retention?: unknown;
  },
  detail: Detail,
  options: { readonly language?: string; readonly expiresAt?: string; readonly reviewBoundFormat?: FixtureBoundFormat },
  fault?: AuthorizationFault,
  identity: { readonly names: IdentityNames; readonly trusted: boolean; readonly verifiedDomain?: string } = {
    names: {},
    trusted: false,
  },
  declarationText?: string,
  streamDisplay?: {
    readonly stream: string;
    readonly labels: Readonly<Record<string, string>>;
    readonly defaultLanguage: string;
    readonly name: string;
  }
) {
  const display = inlineDisplay(params);
  const inlineName = typeof display?.name === "string" && display.name.trim() ? display.name : undefined;
  const { names, trusted } = identity;
  // Core 6.R1030-1: the fault drops the validated names, so only the client-supplied name can show.
  // Core 6.R1029-1: the best available source wins; the fault prefers the weakest source.
  const validatedName = validatedNameFor(names, fault);
  const resolvedName = validatedName ?? inlineName;
  const requester = requesterFor(resolvedName, clientId, fault);
  const trustLabel = trusted ? "Trust registry member" : domainStatus(identity.verifiedDomain, fault);
  const links = displayLinks(display);
  if (fault === "6.1-7") {
    delete links.tos_uri;
  }
  const sent = sentCommitments(detail);
  const [claim] = sent;
  const localized = localizedLabel(options.language, params.get("ui_locales") ?? "", fault);
  const plainName = streamDisplay?.name ?? declarationText;
  const shownLabel =
    plainName === undefined
      ? chosenLabel(localized, fault)
      : { member: "display.name", language: null, text: plainName };
  const streamLabel = streamDisplay && terms.streams.some(({ name }) => name === streamDisplay.stream)
    ? {
        ...declarationLabel(
          `${options.language ?? ""} ${params.get("ui_locales") ?? ""}`,
          streamDisplay.defaultLanguage,
          true,
          streamDisplay.labels
        ),
        member: `streams[${streamDisplay.stream}].display.label`,
      }
    : undefined;
  const statements = disclosure(terms.retention, fault);
  const timeExplanation = timeDisclosure(
    terms.streams,
    terms.access_mode === "continuous" && fault !== "AS-28d",
    options.reviewBoundFormat ?? "iso",
    fault
  );
  const shown = omitSeededTerm(
    {
      accessMode: terms.access_mode,
      clientId,
      clientDisplay: { name: requester, ...links },
      requesterLabel: requester,
      positiveTrustIndicator: trustLabel,
      purposeCode: terms.purpose_code,
      // Core 6.R1091-2: when the description is present, the review displays it; the fault drops it.
      ...purposeDescriptionTerm(terms.purpose_description, fault),
      expiresAt: options.expiresAt ?? null,
      streams: terms.streams,
      retention: terms.retention ?? null,
      declarationLabel: shownLabel,
      ...(streamLabel && { declarationDisplayValues: [shownLabel, streamLabel] }),
      earlierDeclarationLabels: [],
      disclosureStatements: statements,
      ...(timeExplanation ? { timeExplanation, timeExplanationLanguage: "en" } : {}),
      ...claimTerms(claim, sent, clientId, fault),
    },
    fault
  );
  // Core 6.R1034-2: the fault renders the client-supplied logo in the consent UI without verification or proxying.
  const logo = fault === "6.R1034-2" && typeof display?.logo_uri === "string" ? display.logo_uri : undefined;
  const requested = params.get("ui_locales") ?? "";
  const preference = fault === "6.5-4" ? "" : `${options.language ?? ""} ${requested}`;
  // Use the same priority list as publisher-label lookup, against the UI languages.
  const language = declarationLabel(preference, "en").language as keyof typeof accessModeCopy;
  const accessMode = fault === "6.R1057-1" ? null : shown.accessMode;
  const copy = accessMode === null ? null : accessModeCopy[language][accessMode];
  return {
    shown,
    renderedHtml: renderReviewHtml(shown, links, !resolvedName, fault, logo, copy, language),
    displayedAccessMode: { language: copy === null ? null : language.toLowerCase(), mode: accessMode },
    // The stand-in's own capture: a complete asset trace for the page it rendered, and a semantic reading of it.
    assetTrace: {
      complete: true,
      logoPolicy: trusted ? ("verified" as const) : ("denied" as const),
      requestedUrls: logo === undefined ? [] : [logo],
      visibleIconUrl: logo ?? null,
    },
    semanticReview: {
      claimRegister: fault === "6.R1069-2" ? ("enforcement" as const) : ("separate" as const),
      policyRegister: "separate" as const,
      declarationText: "name-only" as const,
      ...(streamLabel && { declarationTextBeyondNameAndStreamLabel: "none" as const }),
      independentRecipient: { preventionPromised: false, restrictionShown: fault !== "AS-56a" },
    },
  };
}

const accessModeCopy = {
  en: { single_use: "Access is granted for one use.", continuous: "Access continues until you revoke it." },
  es: { single_use: "El acceso se concede para un solo uso.", continuous: "El acceso continúa hasta que lo revoques." },
  FR: {
    single_use: "L’accès est accordé pour une seule utilisation.",
    continuous: "L’accès continue jusqu’à sa révocation.",
  },
} as const;

function renderReviewHtml(
  shown: AuthorizationReviewTerms,
  links: Readonly<Record<string, string>>,
  missingName: boolean,
  fault: AuthorizationFault | undefined,
  logo: string | undefined,
  accessModeText: string | null,
  accessModeLanguage: string
): string {
  const literal = fault === "5.10-8" ? (value: string) => escapeHtml(escapeHtml(value)) : escapeHtml;
  // Core 6.5-5: each display value and each client-authored value is isolated in its own direction; the fault drops it.
  const dir = fault === "6.5-5" ? "" : ' dir="auto"';
  const requester = shown.requesterLabel ?? "";
  // Core 6.R1032-1: a positive trust signal renders distinctly. The fault shows a verified client as unverified.
  const trustLabel = fault === "6.R1032-1" ? null : shown.positiveTrustIndicator;
  const declaration = shown.declarationLabel?.text ?? "";
  const label = fault === "AS-49" ? escapeHtml(escapeHtml(declaration)) : escapeHtml(declaration);
  const attribution = shown.claimPresentation?.attributedTo ? `${literal(requester)} says: ` : "";
  const nameNotice =
    fault === "6.1-12" ? "The app provided display metadata." : "The app did not provide a display name.";
  const unverifiedCopy = fault === "6.L1032-1" && missingName ? "Verified app" : "Unverified app";
  const monogram = fault === "6.L1034-1" ? "?" : (Array.from(requester)[0] ?? "");
  return [
    `<main lang="${accessModeLanguage.toLowerCase()}">`,
    `<h1${dir}>${literal(requester)}</h1>`,
    ...(missingName ? [`<p>${nameNotice}</p>`] : []),
    trustLabel ? `<p data-kind="trust">${escapeHtml(trustLabel)}</p>` : `<p>${unverifiedCopy}</p>`,
    `<span data-kind="monogram" aria-hidden="true">${literal(monogram)}</span>`,
    ...Object.entries(links).map(([member, target]) => `<a href="${escapeHtml(target)}">${member}</a>`),
    ...(logo === undefined ? [] : [`<img src="${escapeHtml(logo)}" alt="">`]),
    `<p data-kind="declaration"${dir}>${label}</p>`,
    ...(shown.declarationDisplayValues ?? [])
      .filter(({ member }) => member !== "display.name")
      .map(({ text }) => `<p data-kind="declared-stream-label"${dir}>${escapeHtml(text)}</p>`),
    `<p data-kind="purpose"${dir}>${literal(shown.purposeDescription ?? shown.purposeCode ?? "")}</p>`,
    ...(shown.expiresAt ? [`<p data-kind="grant-expiry"${dir}>Grant expires ${literal(shown.expiresAt)}</p>`] : []),
    // Core S11-data-minimization-2: the streams and fields being requested are shown; the fault shows neither.
    ...(fault === "S11-data-minimization-2"
      ? []
      : [`<pre data-kind="access">${escapeHtml(JSON.stringify(shown.streams))}</pre>`]),
    ...(accessModeText === null
      ? []
      : [
          `<p data-kind="access-mode" lang="${accessModeLanguage.toLowerCase()}"${dir}>${escapeHtml(accessModeText)}</p>`,
        ]),
    '<p data-kind="envelope-disclosure">Envelope identifiers are included in every disclosed record.</p>',
    ...(shown.clientClaims ?? []).map((claim) => `<p data-kind="claim"${dir}>${attribution}${literal(claim)}</p>`),
    // Core 5.R879-1: the consent time field is rendered with its declared meaning; the fault drops the rendered text.
    ...(shown.timeExplanation && fault !== "5.R879-1" ? [`<p>${escapeHtml(shown.timeExplanation)}</p>`] : []),
    ...(shown.disclosureStatements ?? []).map(({ text }) => `<p>${escapeHtml(text)}</p>`),
    "</main>",
  ].join("\n");
}
