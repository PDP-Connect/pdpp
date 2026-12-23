// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a held-data case answers when the client's own declaration, with its source, says the
// capability the Core row needs is absent. Core line 2660: an unsupported optional capability is
// reported as not applicable, with claim or metadata evidence, never passed. Each condition below
// is the trigger of the inventory records the row cites.

import type { HeldDataCapabilities } from "../harness/held-data-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { notApplicable, notRun, suiteError } from "../harness/runner.ts";
import type { AssertionEvidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";

type Claim = { readonly supported: boolean; readonly source: string } | undefined;
type Capability = keyof HeldDataCapabilities;

export const DOWNSTREAM_HOLDERS = {
  coreLine: 2683,
  condition: "The client relays an erasure instruction to a party acting for it, and holds a backup of covered data",
} as const;
export const DISCONNECT_OR_END_ACCESS = {
  coreLine: 1582,
  condition: "A client that offers the owner a way to disconnect it, or to end its access",
} as const;
export const OWN_DISCONNECT = { coreLine: 2644, condition: "If it offers its own disconnect" } as const;
export const DISCLOSURE_SURFACE = {
  coreLine: 2699,
  condition: "per supported surface",
} as const;

const ABSOLUTE_URL = /^https?:\/\/[^\s/]+\S*$/u;
const WORD = /[\p{L}\p{N}]+/gu;

/** A reference a reader can follow without the client's help: `scheme:reference`, such as `client_metadata:backup` or `urn:...`. */
const REFERENCE = /^[a-z][a-z0-9_+.-]*:[\p{L}\p{N}][\p{L}\p{N}._~/-]{2,}$/iu;
/** The record a prose source must name: a phrase that names no document, such as "trust me please", cannot be looked up. */
const ARTIFACT =
  /\b(?:review|inventory|documentation|docs?|document|manifest|metadata|registration|policy|policies|architecture|specification|spec|attestation|audit|assessment|diagram|statement|record|register|report|contract|agreement)\b/iu;

/** A source a reader can follow: an absolute http(s) URL, a `scheme:reference`, or a phrase of at least two words that names a document. */
export function resolvableSource(source: string): boolean {
  const text = source.trim();
  if (ABSOLUTE_URL.test(text) || REFERENCE.test(text)) {
    return true;
  }
  return text.length >= 12 && (text.match(WORD) ?? []).length >= 3 && ARTIFACT.test(text);
}

const declaredAbsent = (claim: Claim): claim is { readonly supported: false; readonly source: string } =>
  claim?.supported === false && resolvableSource(claim.source);

/** The Core line whose condition each capability's absence can answer. */
function triggerLine(name: Capability): number {
  switch (name) {
    case "processor":
    case "backup":
      return DOWNSTREAM_HOLDERS.coreLine;
    case "disconnect-or-end-access":
      return DISCONNECT_OR_END_ACCESS.coreLine;
    case "client-disconnect":
      return OWN_DISCONNECT.coreLine;
    case "learned-parameters":
      return 2707;
    default:
      return DISCLOSURE_SURFACE.coreLine;
  }
}

const evidenceOf = (name: string, claim: { readonly source: string }): AssertionEvidence => ({
  source: `Client declaration: ${claim.source}`,
  observation: `The client declares it has no ${name}.`,
});

/** The client declares the one capability this case needs absent: not applicable only if every capability that triggers the row is absent. */
export function absentCapability(
  deployment: { readonly capabilities?: HeldDataCapabilities },
  needs: Capability,
  also: readonly Capability[],
  condition: { readonly coreLine: number; readonly condition: string }
): CaseVerdict | undefined {
  const own = deployment.capabilities?.[needs];
  if (also.some((name) => deployment.capabilities?.[name]?.supported === true)) {
    return undefined;
  }
  if (own?.supported === false && !resolvableSource(own.source)) {
    return notRun(
      reason.input(
        INPUT.capability(needs),
        `The client declares no ${needs}, but its source ${JSON.stringify(own.source)} does not point to claim or metadata evidence a reader can follow.`
      )
    );
  }
  if (!declaredAbsent(own)) {
    return undefined;
  }
  const all = [needs, ...also];
  if (all.some((name) => triggerLine(name) !== condition.coreLine)) {
    return suiteError(
      `The client declares no ${needs} (${own.source}), but Core line ${condition.coreLine} is not the condition that capability answers.`
    );
  }
  const claims = all.map((name) => [name, deployment.capabilities?.[name]] as const);
  if (claims.every(([, claim]) => declaredAbsent(claim))) {
    const [first, ...rest] = claims.map(([name, claim]) => evidenceOf(name, claim as { readonly source: string }));
    return notApplicable(`The client declares no ${all.join(" and no ")}.`, {
      condition,
      evidence: [first as AssertionEvidence, ...rest],
    });
  }
  return notRun(
    reason.input(
      INPUT.capability(needs),
      `The client declares no ${needs} (${own.source}); the row also applies to ${also.join(", ")}, which it did not declare absent.`
    )
  );
}
