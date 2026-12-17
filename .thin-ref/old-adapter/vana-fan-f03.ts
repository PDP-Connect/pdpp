// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Slice f03 of the conformance measurement: two inputs the suite asked for and the kit did not supply.
//
//   providerNativeResourceId   (AS-16) the source identifier the provider-native positive control submits. The
//                              deployment's own source id is the only identifier this server's declaration route
//                              admits (the connector gate, packages/server/src/pdpp/declaration-registry.ts:143-151).
//                              The suite still submits the control to POST /pdpp/declarations and the server's own
//                              answer decides: a refused control stops the case, so nothing here asserts acceptance.
//   disclosureTemplate wording (AS-45, AS-56) one sentence the final review prints that states none of the scored
//                              facets: "Any retention limit the app stated still applies to all of this."
//                              (packages/core/src/pdpp/held-data-statements.ts). Without it the case reads every
//                              review as carrying untested wording. It is listed as wording that conveys no duration
//                              or action, so a review that drops the real retention sentence still fails.

import type { SelectionFixture, TargetAdapter } from "@pdpp/conformance-suite";

const BOUNDS_SENTENCE = "Any retention limit the app stated still applies to all of this.";

export function vanaFanF03Members(deployment: { readonly sourceId: string }): Pick<TargetAdapter, "providerNativeResourceId"> {
  return { providerNativeResourceId: deployment.sourceId };
}

export function withBoundsSentenceWording(
  fixture: () => Promise<SelectionFixture | null>
): () => Promise<SelectionFixture | null> {
  return async () => {
    const base = await fixture();
    const template = base?.disclosureTemplate;
    if (!(base && template)) {
      return base;
    }
    const known = template.omissionSafe?.["retention-limit-bounds"] ?? [];
    return {
      ...base,
      disclosureTemplate: {
        ...template,
        omissionSafe: {
          ...template.omissionSafe,
          "retention-limit-bounds": known.includes(BOUNDS_SENTENCE) ? known : [...known, BOUNDS_SENTENCE],
        },
      },
    };
  };
}
