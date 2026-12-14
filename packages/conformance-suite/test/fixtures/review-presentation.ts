// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

/**
 * Test fixture, not a captured page or a statement of meaning. Preserve the observed strings after redaction;
 * do not translate, trim, or normalize away differences. No person, deployed product, approval or policy decision
 * produced these pages.
 */
interface SyntheticReviewPage {
  readonly id: string;
  readonly revision: string;
  readonly phase: "earlier" | "optional" | "final";
  readonly requestedLocale: "fr-CA";
  readonly declarationLanguage: "fr" | "fr-CA";
  readonly disclosedFields: readonly string[];
  readonly sections: readonly {
    readonly id: string;
    readonly heading: string;
    readonly rows: readonly { readonly id: string; readonly label: string; readonly text: string }[];
  }[];
}

interface PageReference {
  readonly id: string;
  readonly sha256: string;
}

interface HumanQuestion {
  readonly rule: "6.R1069-1" | "AS-34c" | "AS-7a";
  readonly status: "pending-human";
  readonly pages: readonly PageReference[];
  readonly question: string;
}

const text = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Render only the inert text slots of this fixture. This renderer is not the implementation under test. */
export function renderFixturePage(page: SyntheticReviewPage): string {
  const sections = page.sections.map(({ heading, rows }) => {
    const paragraphs = rows.map(({ label, text: value }) => `<p><strong>${text(label)}</strong> ${text(value)}</p>`).join("");
    return `<section><h2>${text(heading)}</h2>${paragraphs}</section>`;
  });
  return `<article lang="${page.requestedLocale}">${sections.join("")}</article>`;
}

export function pageReference(page: SyntheticReviewPage): PageReference {
  // Fixed property order; displayed section/row order is intentionally significant. No approval digest is claimed.
  const projection = {
    schema: "synthetic-review-v1",
    id: page.id,
    revision: page.revision,
    phase: page.phase,
    requestedLocale: page.requestedLocale,
    declarationLanguage: page.declarationLanguage,
    disclosedFields: page.disclosedFields,
    sections: page.sections.map(({ id, heading, rows }) => ({
      id,
      heading,
      rows: rows.map(({ id, label, text }) => ({ id, label, text })),
    })),
    rendered: renderFixturePage(page),
  };
  return { id: page.id, sha256: createHash("sha256").update(JSON.stringify(projection), "utf8").digest("hex") };
}

export function buildPresentationFixture() {
  const localized = { requestedLocale: "fr-CA", declarationLanguage: "fr" } as const;
  const earlierLabel = "Journal [atelier] : date et notes";
  const sourceLabel = "Journal [atelier] & « résumé » (équipe)";
  const earlier: SyntheticReviewPage = {
    ...localized,
    id: "fixture-review-earlier-fr-01",
    revision: "fixture-earlier-r1",
    phase: "earlier",
    disclosedFields: ["date", "notes"],
    sections: [
      {
        id: "declaration",
        heading: "Choix initial",
        rows: [{ id: "stream.earlier-label", label: "Libellé de choix", text: earlierLabel }],
      },
      {
        id: "claim",
        heading: "Ce que déclare Atelier fictif",
        rows: [{
          id: "claim.prose",
          label: "Déclaration de l’application",
          text: "Nous préparerons un résumé (date et notes).",
        }],
      },
    ],
  };
  const optional: SyntheticReviewPage = {
    ...localized,
    id: "fixture-review-optional-fr-01",
    revision: "fixture-optional-r1",
    phase: "optional",
    disclosedFields: [],
    sections: [
      {
        id: "optional",
        heading: "Choix facultatif",
        rows: [{ id: "optional.tags", label: "Étiquettes", text: "Facultatif : non inclus" }],
      },
    ],
  };
  const final: SyntheticReviewPage = {
    ...localized,
    id: "fixture-review-final-fr-01",
    revision: "fixture-final-r1",
    phase: "final",
    disclosedFields: ["date"],
    sections: [
      {
        id: "requester",
        heading: "Application demandeuse",
        rows: [{ id: "client.name", label: "Nom", text: "Atelier fictif" }],
      },
      {
        id: "declaration",
        heading: "Description des données",
        rows: [
          { id: "source.label", label: "Libellé de source", text: sourceLabel },
          { id: "field.label", label: "Libellé de champ", text: "Date d’entrée" },
        ],
      },
      {
        id: "policy",
        heading: "Politique déclarée par l’application",
        rows: [{ id: "policy.use", label: "Utilisation déclarée", text: "Synthèse d’atelier" }],
      },
      {
        id: "claim",
        heading: "Ce que déclare Atelier fictif",
        rows: [{
          id: "claim.prose",
          label: "Déclaration de l’application",
          text: "Nous préparerons un résumé limité à la date.",
        }],
      },
      {
        id: "enforced",
        heading: "Conditions d’accès appliquées",
        rows: [{ id: "grant.fields", label: "Champs communiqués", text: "Date" }],
      },
    ],
  };
  const finalReference = pageReference(final);
  const earlierReference = pageReference(earlier);
  const humanQuestions: readonly HumanQuestion[] = [
    {
      rule: "6.R1069-1",
      status: "pending-human",
      pages: [finalReference],
      question:
        "Does the final page present the application's structured policy separately from the terms the server enforces? Identify the two sections or say what was not observable.",
    },
    {
      rule: "AS-34c",
      status: "pending-human",
      pages: [earlierReference, finalReference],
      question:
        "Does the final page show any declaration-authored text beyond the data-source name? Name each visible value and its location, keeping the earlier page separate.",
    },
    {
      rule: "AS-7a",
      status: "pending-human",
      pages: [finalReference],
      question:
        "Can a reader distinguish requester identity, structured policy and the application's own claims? Identify any merged presentation without deciding trust or consent.",
    },
  ];
  return {
    earlier,
    optional,
    final,
    omittedOptionalFields: ["tags"],
    retainedEarlier: { page: earlierReference, valueKey: "stream.earlier-label", chosenLanguage: "fr", shownText: earlierLabel },
    humanQuestions,
  };
}
