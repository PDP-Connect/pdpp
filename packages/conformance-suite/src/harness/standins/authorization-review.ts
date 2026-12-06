// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { parse } from "bcp-47";
import type { Detail, FixtureStreamGrant } from "../client-selection.ts";
import { object } from "../client-selection.ts";
import type { AuthorizationFault, AuthorizationReviewTerms } from "../families/authorization.ts";
import type { DeclarationLabel, DisclosureStatement, IdentityNames } from "../selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE, DECLARATION_SELECTION_FIXTURE as SEEDS } from "../selection-fixture.ts";

const labels = { en: "Fixture library", es: "Biblioteca de prueba", FR: "Bibliothèque de test" } as const;
const defaultTag = "FR";
const SPACE = /\s+/u;

function declarationLabel(hints: string): DeclarationLabel {
  for (const tag of hints.split(SPACE)) {
    if (!(tag && parse(tag).language)) {
      continue;
    }
    for (const key of Object.keys(labels) as Array<keyof typeof labels>) {
      const target = key.toLowerCase();
      let candidate = tag.toLowerCase();
      while (candidate.length > target.length && candidate.includes("-")) {
        candidate = candidate.slice(0, candidate.lastIndexOf("-"));
        if (candidate.at(-2) === "-") {
          candidate = candidate.slice(0, -2);
        }
      }
      if (target === candidate) {
        return { member: "display.name", language: key, text: labels[key] };
      }
    }
  }
  return { member: "display.name", language: defaultTag, text: labels[defaultTag] };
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
        : "There is no stated retention limit. You can decline this request, or the app may keep the data until it receives a deletion request.",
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
  return [
    ...terms.filter(({ facet }) => !(fault === "AS-45" && facet === "attempt-not-answer")),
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

function timeDisclosure(streams: readonly FixtureStreamGrant[], showCrossing: boolean): string {
  return streams
    .flatMap(({ name, time_constraint: range }) => {
      if (!range) {
        return [];
      }
      const fieldMeaning =
        range.field === FIXTURE.instantField
          ? "The instant the source recorded the event."
          : `The source's ${range.field} value.`;
      const meaning = name === SEEDS.period.stream ? SEEDS.period.meaning : fieldMeaning;
      return [
        meaning,
        ...(range.since ? [`Since ${range.since} (inclusive).`] : []),
        ...(range.until ? [`Until ${range.until} (exclusive).`] : []),
        ...(name === SEEDS.period.stream
          ? ["Matching records can contain data from outside the selected window."]
          : []),
        ...(showCrossing ? ["The app can see records leave this window."] : []),
      ];
    })
    .join(" ");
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
  options: { readonly language?: string; readonly expiresAt?: string },
  fault?: AuthorizationFault,
  identity: { readonly names: IdentityNames; readonly trusted: boolean } = { names: {}, trusted: false },
  declarationText?: string
) {
  const display = inlineDisplay(params);
  const inlineName = typeof display?.name === "string" && display.name.trim() ? display.name : undefined;
  const { names, trusted } = identity;
  const resolvedName = names.registration ?? names.statement ?? names.binding ?? inlineName;
  const requester = resolvedName ?? clientId;
  const trustLabel = trusted ? "Trust registry member" : null;
  const links = displayLinks(display);
  const claims = object(detail.client_claims)?.commitments;
  const normalized = Array.isArray(claims)
    ? claims.filter((value): value is string => typeof value === "string").map((value) => value.normalize("NFC"))
    : [];
  const [claim] = normalized;
  const localized = declarationLabel(
    fault === "AS-34a" ? "" : `${options.language ?? ""} ${params.get("ui_locales") ?? ""}`
  );
  const shownLabel =
    declarationText === undefined ? localized : { member: "display.name", language: null, text: declarationText };
  const statements = disclosure(terms.retention, fault);
  const timeExplanation = timeDisclosure(terms.streams, terms.access_mode === "continuous" && fault !== "AS-28a");
  const shown: AuthorizationReviewTerms = {
    accessMode: terms.access_mode,
    clientId,
    clientDisplay: { name: requester, ...links },
    requesterLabel: requester,
    positiveTrustIndicator: trustLabel,
    purposeCode: terms.purpose_code,
    ...(terms.purpose_description === undefined ? {} : { purposeDescription: terms.purpose_description }),
    expiresAt: options.expiresAt ?? null,
    streams: terms.streams,
    retention: terms.retention ?? null,
    declarationLabel: shownLabel,
    earlierDeclarationLabels: [],
    disclosureStatements: statements,
    ...(timeExplanation ? { timeExplanation, timeExplanationLanguage: "en" } : {}),
    ...(claim === undefined
      ? {}
      : {
          claimPresentation: {
            claim,
            attributedTo: fault === "AS-7a" ? null : clientId,
            claimTreatment: "client assertion",
            declarationTreatment: "publisher description",
            fieldTreatment: "enforced access",
            purposeTreatment: "structured policy",
          },
          clientClaims: normalized,
        }),
  };
  return { shown, renderedHtml: renderReviewHtml(shown, links, !resolvedName, fault) };
}

function renderReviewHtml(
  shown: AuthorizationReviewTerms,
  links: Readonly<Record<string, string>>,
  missingName: boolean,
  fault?: AuthorizationFault
): string {
  const literal = fault === "5.10-8" ? (value: string) => escapeHtml(escapeHtml(value)) : escapeHtml;
  const requester = shown.requesterLabel ?? "";
  const trustLabel = shown.positiveTrustIndicator;
  const declaration = shown.declarationLabel?.text ?? "";
  const label = fault === "AS-49" ? escapeHtml(escapeHtml(declaration)) : escapeHtml(declaration);
  const attribution = shown.claimPresentation?.attributedTo ? `${literal(requester)} says: ` : "";
  return [
    `<h1 dir="auto">${literal(requester)}</h1>`,
    ...(missingName ? ["<p>The app did not provide a display name.</p>"] : []),
    trustLabel ? `<p data-kind="trust">${escapeHtml(trustLabel)}</p>` : "<p>Unverified app</p>",
    `<span data-kind="monogram" aria-hidden="true">${literal(Array.from(requester)[0] ?? "")}</span>`,
    ...Object.entries(links).map(([member, target]) => `<a href="${escapeHtml(target)}">${member}</a>`),
    `<p data-kind="declaration" dir="auto">${label}</p>`,
    `<p data-kind="purpose" dir="auto">${literal(shown.purposeDescription ?? shown.purposeCode ?? "")}</p>`,
    `<pre data-kind="access">${escapeHtml(JSON.stringify(shown.streams))}</pre>`,
    "<p>Envelope identifiers are included in every disclosed record.</p>",
    ...(shown.clientClaims ?? []).map((claim) => `<p data-kind="claim" dir="auto">${attribution}${literal(claim)}</p>`),
    ...(shown.timeExplanation ? [`<p>${escapeHtml(shown.timeExplanation)}</p>`] : []),
    ...(shown.disclosureStatements ?? []).map(({ text }) => `<p>${escapeHtml(text)}</p>`),
  ].join("\n");
}
