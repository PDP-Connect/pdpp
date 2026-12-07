// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that read a deployment's own sanitized lifecycle records. They send no
// request. See `harness/lifecycle-wire-trace.ts` for what counts as evidence.

import { request } from "../harness/http.ts";
import type { WireEvaluation, WireGroup } from "../harness/lifecycle-wire-trace.ts";
import { evaluateWire } from "../harness/lifecycle-wire-trace.ts";
import type { ConformanceCase } from "../harness/runner.ts";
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
    const endpoint = new URL(published, fixture.metadataUrl).href;
    if (trace.configuration && (trace.configuration.endpoint !== endpoint || trace.configuration.issuer !== issuer)) {
      return unverified("The records' configured endpoint or issuer differs from live RFC 8414 discovery.");
    }
    return wireVerdict(
      evaluateWire(trace, { ...trace.configuration, endpoint, issuer, proofWindowMs: trace.proofWindowMs }, group)
    );
  });

/**
 * Client-role cases judge only what the client's own capture shows it sent.
 * No outbound request is made: the adapter or client hands over records.
 */
const clientWireCase = (suffix: string, assertion: string, group: WireGroup): ConformanceCase => ({
  caseId: `CL-21/${suffix}`,
  requirementId: "CL-21",
  assertion,
  observation: { kind: "adapter-observed" },
  async run({ adapter, client }) {
    const read = client?.lifecycleWireTrace ?? adapter.lifecycleWireTrace;
    if (!read) {
      return unverified("No passive record reader for the client's lifecycle requests.");
    }
    const trace = await read();
    if (!trace?.configuration) {
      return unverified("The operator supplied no records with a configured lifecycle endpoint and issuer.");
    }
    const verdict = wireVerdict(
      evaluateWire(trace, { ...trace.configuration, proofWindowMs: trace.proofWindowMs }, group)
    );
    const captureId = trace.provenance?.captureId;
    if (typeof captureId !== "string") {
      return verdict;
    }
    return {
      ...verdict,
      observation: {
        kind: "adapter-observed",
        deployment: {
          adapterId: captureId,
          operationSurfaces: ["lifecycle requests as the client captured them"],
          storageSurfaces: ["client egress capture", "AS decision record", "credential configuration"],
          failureDomains: ["the operator's own captured records"],
        },
      },
    };
  },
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
    "D2d-observed-malformed-requests-are-rejected-with-invalid-request",
    "D2d. The AS answers a malformed request, a missing required parameter, an unknown parameter value, and a request carrying both report and pdpp_disposition with HTTP 400 invalid_request.",
    "invalid-request"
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
  clientWireCase(
    "observed-client-names-grants-as-lifecycle-requires",
    "A public client sends grant_id once, and every write the client sent names exactly one grant.",
    "client-request-shape"
  ),
  clientWireCase(
    "observed-client-authentication-and-assertions",
    "A confidential client authenticates with its registered token-endpoint method, and its JWT assertions name the issuer and a non-empty jti.",
    "client-authentication"
  ),
  clientWireCase(
    "observed-client-dpop-proof-claims",
    "The client's DPoP proofs for the lifecycle endpoint carry htm POST, the endpoint URL and, for an access token, its digest, and are made for the key the token is bound to with a jti, an asymmetric algorithm and a current time.",
    "client-dpop-claims"
  ),
  clientWireCase(
    "observed-client-recovery-request-carries-only-the-recovery-detail",
    "A client's recovery authorization request carries one lifecycle recovery detail and no other detail or read or processing authority.",
    "client-recovery-request"
  ),
  clientWireCase(
    "observed-client-assertion-audience",
    "A client that authenticates with a JWT assertion sets its aud to the AS issuer identifier.",
    "client-assertion-audience"
  ),
  clientWireCase(
    "observed-client-assertion-jti",
    "A client that authenticates with a JWT assertion includes a non-empty jti that no other assertion of the client repeats.",
    "client-assertion-jti"
  ),
  clientWireCase(
    "observed-client-revocation-conveys-the-owner-choice",
    "A client the owner directs to revoke a grant carries the owner's choice as pdpp_disposition on its revocation request.",
    "client-revocation-disposition"
  ),
  clientWireCase(
    "observed-client-revocation-reports-the-time-of-the-choice",
    "A client the owner directs to revoke a grant with delete carries the time of the choice as reported_at on its revocation request.",
    "client-revocation-time"
  ),
  clientWireCase(
    "observed-client-resends-report-refused-for-expired-credential",
    "A client sends again a report the AS refused because its credential had expired, once it holds a credential that authenticates the write.",
    "client-report-resend"
  ),
  clientWireCase(
    "observed-client-recovery-request-asks-no-read-or-processing",
    "A client's recovery authorization request asks for no read or processing authority.",
    "client-recovery-read"
  ),
  clientWireCase(
    "observed-client-recovers-lifecycle-access",
    "A client whose token was disabled and refused later recovers lifecycle access with no data grant or read authority.",
    "client-recovery"
  ),
] as const;
