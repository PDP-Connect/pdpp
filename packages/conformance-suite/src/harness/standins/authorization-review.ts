// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { parse } from "bcp-47";
import type { Detail, FixtureStreamGrant } from "../client-selection.ts";
import { object } from "../client-selection.ts";
import type { AuthorizationFault, AuthorizationReviewTerms } from "../families/authorization.ts";
import { DECLARATION_SELECTION_FIXTURE as SEEDS, SELECTION_FIXTURE as FIXTURE } from "../selection-fixture.ts";
import type { DeclarationLabel, DisclosureStatement } from "../selection-fixture.ts";

const labels = { en: "Fixture library", es: "Biblioteca de prueba", FR: "Bibliothèque de test" } as const;
const defaultTag = "FR";

function declarationLabel(hints: string): DeclarationLabel {
  for (const tag of hints.split(/\s+/u)) {
    if (!tag || !parse(tag).language) {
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
    ...(!limit
      ? [
          {
            facet: "outage-keeps-indefinitely",
            language: "en",
            text: "If this server stops answering permanently, the app may keep using this data for the approved purpose indefinitely.",
          } as const,
        ]
      : []),
  ];
  return [
    ...terms.filter(({ facet }) => !(fault === "AS-45" && facet === "attempt-not-answer")),
    ...(fault === "AS-56"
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
  fault?: AuthorizationFault
) {
  const display = inlineDisplay(params);
  const requester = typeof display?.name === "string" && display.name.trim() ? display.name : clientId;
  const links = displayLinks(display);
  const claims = object(detail.client_claims)?.commitments;
  const normalized = Array.isArray(claims)
    ? claims.filter((value): value is string => typeof value === "string").map((claim) => claim.normalize("NFC"))
    : [];
  const [claim] = normalized;
  const shownLabel = declarationLabel(
    fault === "AS-34" ? "" : `${options.language ?? ""} ${params.get("ui_locales") ?? ""}`
  );
  const statements = disclosure(terms.retention, fault);
  const timeExplanation = terms.streams
    .flatMap(({ name, time_constraint: range }) => {
      if (!range) {
        return [];
      }
      const meaning =
        name === SEEDS.period.stream
          ? SEEDS.period.meaning
          : range.field === FIXTURE.instantField
            ? "The instant the source recorded the event."
            : `The source's ${range.field} value.`;
      return [
        meaning,
        ...(range.since ? [`Since ${range.since} (inclusive).`] : []),
        ...(range.until ? [`Until ${range.until} (exclusive).`] : []),
        ...(name === SEEDS.period.stream
          ? ["Matching records can contain data from outside the selected window."]
          : []),
        ...(terms.access_mode === "continuous" && fault !== "AS-28"
          ? ["The app can see records leave this window."]
          : []),
      ];
    })
    .join(" ");
  const shown: AuthorizationReviewTerms = {
    accessMode: terms.access_mode,
    clientId,
    clientDisplay: { name: requester, ...links },
    requesterLabel: requester,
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
            attributedTo: fault === "AS-7" ? null : clientId,
            claimTreatment: "client assertion",
            declarationTreatment: "publisher description",
            fieldTreatment: "enforced access",
            purposeTreatment: "structured policy",
          },
          clientClaims: normalized,
        }),
  };
  const literal = fault === "AS-49" ? (value: string) => escapeHtml(escapeHtml(value)) : escapeHtml;
  const renderedHtml = [
    `<h1 dir="auto">${literal(requester)}</h1>`,
    ...Object.entries(links).map(([member, target]) => `<a href="${escapeHtml(target)}">${member}</a>`),
    `<p data-kind="declaration" dir="auto">${literal(shownLabel.text)}</p>`,
    `<p data-kind="purpose" dir="auto">${literal(terms.purpose_description ?? terms.purpose_code)}</p>`,
    `<pre data-kind="access">${escapeHtml(JSON.stringify(terms.streams))}</pre>`,
    ...normalized.map((text) => `<p data-kind="claim" dir="auto">${literal(requester)} says: ${literal(text)}</p>`),
    ...(timeExplanation ? [`<p>${escapeHtml(timeExplanation)}</p>`] : []),
    ...statements.map(({ text }) => `<p>${escapeHtml(text)}</p>`),
  ].join("\n");
  return { shown, renderedHtml };
}
