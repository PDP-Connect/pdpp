// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that read a deployment's own sanitized lifecycle records. They send no
// request. See `harness/lifecycle-wire-trace.ts` for what counts as evidence.

import { request } from "../harness/http.ts";
import type { WireEvaluation, WireGroup } from "../harness/lifecycle-wire-trace.ts";
import { evaluateWire } from "../harness/lifecycle-wire-trace.ts";
import { fail, pass } from "../harness/runner.ts";
import { unverified } from "./held-data.ts";
import { deploymentCase, object } from "./lifecycle-case.ts";

const SENTENCE_END = /\.$/u;

export function wireVerdict(evaluation: WireEvaluation) {
  if (evaluation.problems.length) {
    return unverified(`Unusable observation. ${evaluation.problems.join(" ")}`);
  }
  const broken = evaluation.findings.filter(({ state }) => state === "violated");
  if (broken.length) {
    return fail(broken.map(({ facet, detail }) => `${facet}: ${detail}`).join(" "));
  }
  const open = evaluation.findings.filter(({ state }) => state === "unobserved");
  if (open.length || !evaluation.findings.length) {
    return unverified(
      `Conditions not exercised in the operator's records: ${open
        .map(({ facet, detail }) => `${facet} (${detail.replace(SENTENCE_END, "")})`)
        .join("; ")}.`
    );
  }
  return pass();
}

const wireCase = (requirementId: string, suffix: string, assertion: string, group: WireGroup) =>
  deploymentCase(requirementId, suffix, assertion, "adapter-observed", async (fixture) => {
    if (!fixture.wireTrace) {
      return unverified("No passive record reader for lifecycle requests, decisions and credential records.");
    }
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const wire = object(metadata.json);
    const { issuer, pdpp_grant_lifecycle_endpoint: published } = wire;
    if (metadata.status !== 200 || typeof issuer !== "string" || typeof published !== "string") {
      return unverified("RFC 8414 metadata did not publish the issuer and lifecycle endpoint.");
    }
    const trace = await fixture.wireTrace();
    if (!trace) {
      return unverified("The operator supplied no sanitized lifecycle records.");
    }
    return wireVerdict(
      evaluateWire(
        trace,
        { endpoint: new URL(published, fixture.metadataUrl).href, issuer, proofWindowMs: trace.proofWindowMs },
        group
      )
    );
  });

export const LIFECYCLE_WIRE_OBSERVATION_CASES = [
  wireCase(
    "AS-39",
    "D2b-observed-dpop-proof-binding-refusals",
    "D2b. The AS accepts a lifecycle request with a valid DPoP proof and refuses, in isolation, a missing proof, a different key, a different method or endpoint, and a proof for another access token.",
    "dpop-binding"
  ),
  wireCase(
    "AS-39",
    "D2b-observed-dpop-proof-checks-and-jti-replay",
    "D2b. The AS refuses recorded lifecycle proofs with a missing jti, an unsigned or symmetric algorithm, a stale iat, or a jti reused inside its window.",
    "dpop-checks"
  ),
  wireCase(
    "AS-39",
    "D2b-observed-assertion-audience-jti-and-replay",
    "D2b. The AS accepts a client assertion that names its issuer and a unique jti, and refuses a wrong audience, an empty jti and a reused jti.",
    "assertion"
  ),
  wireCase(
    "AS-39",
    "D2c-observed-disabled-never-presented-token-is-refused",
    "D2c. A token disabled before its first use is refused for lifecycle as invalid_token, and no disabled credential authenticates.",
    "disabled-token"
  ),
  wireCase(
    "AS-47",
    "D3b-observed-recovery-grants-lifecycle-access-only",
    "D3b. After a client's token was disabled and refused, an approved recovery confers no data grant, refresh token or read authority, and its token authenticates a lifecycle request.",
    "recovery"
  ),
  wireCase(
    "AS-44",
    "P4b-observed-retry-with-revoked-credential-authorizes-nothing-new",
    "P4b. After a revocation took effect, a retry with that credential completes only the retained operation and records no other scope, disposition or report.",
    "revocation-retry"
  ),
] as const;
