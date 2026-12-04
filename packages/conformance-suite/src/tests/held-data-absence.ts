// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a held-data case answers when the client's own declaration, with its source, says the
// capability the Core row needs is absent. Core line 2660: an unsupported optional capability is
// reported as not applicable, with claim or metadata evidence, never passed. Each condition below
// is the trigger of the inventory records the row cites.

import type { HeldDataDeployment } from "../harness/held-data-deployment.ts";
import type { CaseVerdict } from "../harness/runner.ts";
import { notApplicable, unverified } from "../harness/runner.ts";
import type { AssertionEvidence } from "../report/result.ts";

type Claim = { readonly supported: boolean; readonly source: string } | undefined;
type Capability = keyof NonNullable<HeldDataDeployment["capabilities"]>;

export const DOWNSTREAM_HOLDERS = {
  coreLine: 2683,
  condition: "The client has a party acting for it or holds a backup of covered data.",
} as const;
export const OWN_DISCONNECT = { coreLine: 2644, condition: "The client offers its own disconnect." } as const;
export const DISCLOSURE_SURFACE = {
  coreLine: 2699,
  condition: "The client supports the disclosure surface under test.",
} as const;

const declaredAbsent = (claim: Claim): claim is { readonly supported: false; readonly source: string } =>
  claim?.supported === false && claim.source.trim() !== "";

const evidenceOf = (name: string, claim: { readonly source: string }): AssertionEvidence => ({
  source: `Client declaration: ${claim.source}`,
  observation: `The client declares it has no ${name}.`,
});

/** The client declares the one capability this case needs absent: not applicable only if every capability that triggers the row is absent. */
export function absentCapability(
  deployment: HeldDataDeployment,
  needs: Capability,
  also: readonly Capability[],
  condition: { readonly coreLine: number; readonly condition: string }
): CaseVerdict | undefined {
  const own = deployment.capabilities?.[needs];
  if (!declaredAbsent(own)) {
    return undefined;
  }
  const all = [needs, ...also];
  const claims = all.map((name) => [name, deployment.capabilities?.[name]] as const);
  if (claims.every(([, claim]) => declaredAbsent(claim))) {
    const [first, ...rest] = claims.map(([name, claim]) => evidenceOf(name, claim as { readonly source: string }));
    return notApplicable(`The client declares no ${all.join(" and no ")}.`, {
      condition,
      evidence: [first as AssertionEvidence, ...rest],
    });
  }
  return unverified(
    `The client declares no ${needs} (${own.source}); the row also applies to ${also.join(", ")}, which it did not declare absent.`
  );
}
