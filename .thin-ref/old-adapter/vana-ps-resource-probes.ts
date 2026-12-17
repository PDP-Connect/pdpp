// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Members of the resources family that open a disposable deployment or probe (`resources.open*`).
//
// Only one is supplied: `openExtensionDeployment("core-only")`. The others the resources family names are left
// unsupplied, each for the reason beside it. The kit adds no injected failure, clock or trace hook.

import type { ResourcesFamily } from "@pdpp/conformance-suite";
import { stop } from "@pdpp/conformance-suite";

type OpenExtensionDeployment = NonNullable<ResourcesFamily["openExtensionDeployment"]>;

/**
 * The extension profiles this deployment implements: none. The Personal Server serves Core 0.1 only. It publishes
 * no `capabilities` member in its protected resource metadata and registers no companion profile (`extension-profiles`
 * is "No" in `docs/vana-personal-server.md`; the launcher enables none). This is the operator's statement of the
 * deployment, taken from the launcher's configuration; no response under test is its source. The case then reads the
 * server's real resource metadata and fails if it advertises a capability.
 */
export const VANA_INSTALLED_PROFILES: readonly string[] = [];

/**
 * `openExtensionDeployment`: the Core-only configuration is the deployment as launched, so it opens the same family.
 * The registered-evidence configuration needs an installed extension profile and a producer for it; the server has
 * neither, so that configuration stops with the member named.
 */
export function vanaOpenExtensionDeployment(family: () => ResourcesFamily): OpenExtensionDeployment {
  return async (configuration) => {
    if (configuration === "core-only") {
      return { family: family(), installedProfiles: VANA_INSTALLED_PROFILES, close: async () => {} };
    }
    throw stop.control(
      "openExtensionDeployment.registered-evidence",
      "Vana action: the Personal Server implements no extension profile, so it cannot be provisioned with the registered evidence-discovery profile."
    );
  };
}

/**
 * `authorizationServerInventory`: the one issuer this deployment is configured with. The Personal Server is its own
 * authorization server; its issuer is the configured origin plus `/pdpp/v1` (`pdppIssuerIdentifier` in the server's
 * `pdpp-auth.ts`). Taken from the launcher's origin, never from the metadata document under test, so the case can
 * compare the document's `authorization_servers` with it.
 */
export function vanaAuthorizationServerInventory(baseUrl: string): readonly string[] {
  return [`${baseUrl.replace(/\/+$/u, "")}/pdpp/v1`];
}

/**
 * `profileTokenKindProbes`: none. The server writes `pdpp_token_kind` as `owner` or `client` only
 * (`PdppTokenService.issueAccessToken`) and implements no profile token kind, so the inventory of profile kinds is empty.
 * This is the deployment's statement; the case still reads the metadata's token kinds and fails if one is not Core's.
 */
export const VANA_PROFILE_TOKEN_KIND_PROBES: NonNullable<ResourcesFamily["profileTokenKindProbes"]> = [];

// departure pending: resources.openFailureProbe needs a per-request trace keyed by Request-Id (rate-limit decision,
// schema and record-store lookup counts, storage fault, retired checkpoint, withheld projection context, invalid
// stored time) and operator controls to arrange each failure. The server has neither; the kit adds none.
// departure pending: resources.openProviderAction needs a provider action profile with a disposable journal.
// resources.openProtectedSources is not offered (the server has one resource identifier); servedSourceProbes lets the suite measure it instead.
// departure pending: resources.openProvenanceProbe needs a stream with an unrecognized semantic, which the server's declaration admission refuses.
