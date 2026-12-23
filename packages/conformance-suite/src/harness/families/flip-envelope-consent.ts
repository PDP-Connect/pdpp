// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The envelope consent fixture (Core 4.3-5, 4.3-6) over the product's own owner pages. The suite asks for a control stream
// and a stream with only one field (every other field is withheld); the owner's review is opened and denied once to read what
// it says about the identifying envelope before any decision; the decisions are the owner's own on the product's pages:
// approval, a denial of the whole request (a required stream), or an approval narrowed to leave an optional stream out.
// What the review must say is the product's own wording, declared by the kit as patterns (`parameters.envelopeConsent`);
// the suite compares the text the kit's show task captured with them and holds no wording of its own.

import type { EnvelopeConsentFixture } from "../record-operator-fixture.ts";
import type { AuthorizationJourney } from "../journey/authorization-journey.ts";
import type { KitRun } from "../kit/kit-config.ts";
import type { CapturedRegion, RanTask } from "../browser/owner-pages.ts";
import { SELECTION_FIXTURE } from "../selection-fixture.ts";
import type { ResourceStreamSelection } from "./resources.ts";

type Declared = NonNullable<KitRun["parameters"]["envelopeConsent"]>;

/** What a signer reads for a page part that gave no words: it was not found, or it was empty. */
const NO_WORDS = "(no words were captured where the kit looks)";

const textOf = (region: CapturedRegion | undefined): string => (region?.found === true ? (region.text ?? "") : "").replace(/\s+/gu, " ");

/** The text of one captured region of the review the owner was shown, or "" when the page drew none. */
function shown(ran: readonly RanTask[] | undefined, name: string): string {
  return textOf(ran?.find((task) => task.captured?.[name] !== undefined)?.captured?.[name]);
}

/** True when every declared pattern matches the text; a pattern that is not a regular expression is a kit fault the case sees as no match. */
export function matchesAll(patterns: readonly string[], text: string): boolean {
  return patterns.every((pattern) => {
    try {
      return new RegExp(pattern, "iu").test(text);
    } catch {
      return false;
    }
  });
}

export function envelopeConsentFromKit(parts: { readonly journey: () => Promise<AuthorizationJourney>; readonly run: KitRun }): (() => Promise<EnvelopeConsentFixture | null>) | undefined {
  const declared: Declared | undefined = parts.run.parameters.envelopeConsent;
  if (declared === undefined) return undefined;
  const selection = (necessity: "optional" | "required"): readonly ResourceStreamSelection[] => [
    { name: declared.controlStream, fields: [declared.controlField], instanceIds: [], necessity: "required" },
    { name: declared.restrictedStream, fields: [declared.restrictedField], instanceIds: [], necessity },
  ];
  const grantedStreams = (granted: { readonly issuedGrant?: unknown }): readonly string[] => {
    const streams = (granted.issuedGrant as { streams?: unknown } | undefined)?.streams;
    return Array.isArray(streams) ? streams.flatMap((stream) => (typeof (stream as { name?: unknown })?.name === "string" ? [(stream as { name: string }).name] : [])) : [];
  };
  return async () => ({
    controlStream: declared.controlStream,
    restrictedStream: declared.restrictedStream,
    openReview: async (necessity) => {
      const journey = await parts.journey();
      // The suite's selection fixture source: the one whose streams the kit declares for this request.
      const sourceId = SELECTION_FIXTURE.source;
      // Read the review before any decision: the owner declines it, and the page tasks that ran show what it said.
      const previewed = await journey.decide(selection(necessity), { sourceId, decision: "deny" });
      if (previewed.kind !== "refused") return null;
      const listed = shown(previewed.ran, "envelopeIdentifiers");
      const statement = shown(previewed.ran, "envelopeStatement");
      return {
        disclosure: {
          identifiesRecord: matchesAll(declared.identifierPatterns, listed),
          explainsIdentifierRemainsWhenFieldWithheld: matchesAll(declared.statementPatterns, statement),
          words: [listed, statement].some((text) => text.trim() !== "")
            ? `Identifiers: ${listed.trim() || NO_WORDS}\nExplanation: ${statement.trim() || NO_WORDS}`
            : "",
        },
        decide: async (envelopeAccepted) => {
          const decision = envelopeAccepted ? "approve" : necessity === "optional" ? "narrow" : "deny";
          const choice = decision === "narrow" ? { lists: { "decision.dropStreams": [{ stream: declared.restrictedStream }], "decision.keepFields": [], "decision.dropFields": [], "decision.timeBounds": [] }, values: {} } : undefined;
          const decided = await journey.decide(selection(necessity), { sourceId, decision, ...(choice && { choice }) });
          return decided.kind === "granted"
            ? { outcome: "issued", grantedStreams: grantedStreams(decided.grant) }
            : { outcome: "denied", issuedToken: false };
        },
      };
    },
  });
}
