// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyCase } from "../harness/runner.ts";

/** The metadata and challenge subset of RS-16; freshness and issuer inventory need separate observations. */
const protectedMetadata: FamilyCase<"resources"> = {
  caseId: "RS-16/protected-resource-metadata-and-challenge",
  family: "resources",
  requirement: {
    id: "RS-16", role: "resource-server", coreLine: 2595, level: "section9-item",
    text: "Publishes RFC 9728 protected resource metadata at the location RFC 9728 Section 3 derives from its resource identifier, carrying `resource`, the four required `pdpp_`-prefixed members defined in Section 8, and `authorization_servers` when its issuer set is enumerable.",
    trigger: { kind: "unconditional" }, evidenceMethod: "exchange",
  },
  async run(family) {
    const resource = new URL(family.resource);
    const metadataUrl = new URL(`/.well-known/oauth-protected-resource${resource.pathname.replace(/\/$/u, "")}`, resource.origin);
    const metadata = await fetch(metadataUrl);
    const body: unknown = await metadata.json().catch(() => undefined);
    const document = typeof body === "object" && body !== null && !Array.isArray(body)
      ? body as Record<string, unknown> : {};
    const challenged = await fetch(family.protectedUrl, { headers: { "PDPP-Version": "0.1" } });
    const challenge = challenged.headers.get("www-authenticate") ?? "";
    const required = ["pdpp_core_query_base", "pdpp_token_kinds_supported", "pdpp_self_export_supported", "pdpp_provider_connect_version"];
    const valid = metadata.status === 200 && document.resource === family.resource &&
      required.every((key) => Object.hasOwn(document, key)) && challenged.status === 401 &&
      /\bBearer\b/iu.test(challenge) && challenge.includes(`resource_metadata="${metadataUrl.href}"`);
    const observation = valid ? "Metadata and the 401 challenge contain the required members." :
      "Metadata or the 401 challenge omitted a required member.";
    const evidence = [{ source: "RFC 9728 metadata and unauthenticated request", observation }] as const;
    return valid ? { outcome: "pass", evidence } : { outcome: "fail", detail: observation, evidence };
  },
};

export const RESOURCE_CASES: readonly FamilyCase<"resources">[] = [protectedMetadata];
