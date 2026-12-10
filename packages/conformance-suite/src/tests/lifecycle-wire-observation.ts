// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that read a deployment's own sanitized lifecycle records. They send no
// request. See `harness/lifecycle-wire-trace.ts` for what counts as evidence.

import type { ClientUnderTest, CoreClientFixture } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, parseAuthorizationDetails } from "../harness/client-oauth.ts";
import { DATA_ACCESS, LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import { isNonDecision, request } from "../harness/http.ts";
import type { LifecycleWireTrace, WireEvaluation, WireGroup } from "../harness/lifecycle-wire-trace.ts";
import { evaluateWire } from "../harness/lifecycle-wire-trace.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { givenSelection } from "./client-observation.ts";
import { registerHeldDataReadback } from "./held-data-readbacks.ts";
import { deploymentCase, iso, lifecycleEndpoint, lifecycleProvenance, object } from "./lifecycle-case.ts";

const AUTHORITY_SCOPE = /(?:^| )(?:read|processing)(?: |$)/u;
const SENTENCE_END = /\.$/u;

export function wireVerdict(evaluation: WireEvaluation) {
  if (evaluation.problems.length) {
    return notRun(
      reason.fixture("usable-sanitized-lifecycle-captures", `Unusable observation. ${evaluation.problems.join(" ")}`)
    );
  }
  const broken = evaluation.findings.filter(({ state }) => state === "violated");
  if (broken.length) {
    return fail(broken.map(({ facet, detail }) => `${facet}: ${detail}`).join(" "));
  }
  const open = evaluation.findings.filter(({ state }) => state === "unobserved");
  if (open.length || !evaluation.findings.length) {
    return notRun(
      reason.fixture(
        "required-sanitized-lifecycle-captures",
        `Conditions not exercised in the operator's records: ${open
          .map(({ facet, detail }) => `${facet} (${detail.replace(SENTENCE_END, "")})`)
          .join("; ")}.`
      )
    );
  }
  return pass();
}

/**
 * Malformed lifecycle requests Core 1709 names. Each is sent with no credential. Core fixes the answer: HTTP 400 with
 * error `invalid_request`. The grant id is a placeholder: every shape is refused before any grant is looked up.
 */
const malformedLifecycleRequests = (now: number) => {
  const grant = "conf-malformed-grant";
  const write = { report: "received", instruction_id: "conf-malformed-instruction", reported_at: iso(now - 60_000) };
  // Core 1709 fixes one grant only for a write. A confidential client MAY repeat grant_id on a query (Core table),
  // so a repeated query is not a malformed request and is not probed here.
  const repeated = new URLSearchParams(write);
  repeated.append("grant_id", grant);
  repeated.append("grant_id", grant);
  return [
    { shape: "a write with no grant_id", body: new URLSearchParams(write).toString() },
    { shape: "a write that repeats grant_id", body: repeated.toString() },
    {
      shape: "an unknown token_type_hint",
      body: new URLSearchParams({ grant_id: grant, token_type_hint: "conf-unknown-hint" }).toString(),
    },
    {
      shape: "an unknown report value",
      body: new URLSearchParams({ grant_id: grant, ...write, report: "conf-unknown-report" }).toString(),
    },
    {
      shape: "an unknown pdpp_disposition value",
      body: new URLSearchParams({ grant_id: grant, pdpp_disposition: "conf-unknown-disposition" }).toString(),
    },
    {
      shape: "both report and pdpp_disposition",
      body: new URLSearchParams({ grant_id: grant, ...write, pdpp_disposition: "delete" }).toString(),
    },
    {
      shape: "a non-form content type",
      body: JSON.stringify({ grant_id: grant }),
      contentType: "application/json",
    },
  ];
};

/**
 * D2d over the wire: the AS answers each malformed lifecycle request with HTTP 400 and error `invalid_request`.
 * Each probe's recorded exchange is evidence. A 429, 503 or transport failure decides nothing and stays inconclusive.
 */
const malformedRequestCase = deploymentCase(
  "AS-39",
  "D2d-observed-malformed-requests-are-rejected-with-invalid-request",
  "D2d. The AS answers a malformed request, a missing required parameter, an unknown parameter value, and a request carrying both report and pdpp_disposition with HTTP 400 invalid_request.",
  "protocol-visible",
  async (fixture) => {
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const endpoint = lifecycleEndpoint(object(metadata.json).pdpp_grant_lifecycle_endpoint);
    if (metadata.status !== 200 || !endpoint) {
      return inconclusive("Lifecycle discovery did not provide an endpoint, so no malformed request was sent.", [
        metadata.evidence,
      ]);
    }
    const evidence = [metadata.evidence];
    for (const { shape, body, contentType = "application/x-www-form-urlencoded" } of malformedLifecycleRequests(
      Date.now()
    )) {
      // biome-ignore lint/performance/noAwaitInLoops: Each refusal is observed before the next malformed request is sent.
      const response = await request(fixture.metadataUrl, endpoint.href, {
        method: "POST",
        headers: { "Content-Type": contentType },
        body,
      });
      evidence.push(response.evidence);
      if (isNonDecision(response.status)) {
        return inconclusive(
          `The AS gave no decision on ${shape} (HTTP ${response.status}); the request was not judged.`,
          evidence
        );
      }
      const { error } = object(response.json);
      if (response.status !== 400 || error !== "invalid_request") {
        return fail(
          `The AS answered ${shape} with HTTP ${response.status} and error ${JSON.stringify(error)}; Core 1709 requires HTTP 400 invalid_request.`,
          evidence
        );
      }
    }
    return pass(evidence);
  }
);

const wireCase = (requirementId: string, suffix: string, assertion: string, group: WireGroup) =>
  deploymentCase(requirementId, suffix, assertion, "adapter-observed", async (fixture) => {
    if (!fixture.wireTrace) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.wireTrace",
          "No passive record reader for lifecycle requests, decisions and credential records."
        )
      );
    }
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const wire = object(metadata.json);
    const { issuer, pdpp_grant_lifecycle_endpoint: published } = wire;
    if (metadata.status !== 200 || typeof issuer !== "string" || typeof published !== "string") {
      return inconclusive("RFC 8414 metadata did not publish the issuer and lifecycle endpoint.");
    }
    const trace = await fixture.wireTrace();
    if (!trace) {
      return notRun(
        reason.fixture("sanitized-lifecycle-captures", "The operator supplied no sanitized lifecycle records.")
      );
    }
    const endpoint = new URL(published, fixture.metadataUrl).href;
    if (trace.configuration && (trace.configuration.endpoint !== endpoint || trace.configuration.issuer !== issuer)) {
      return notRun(
        reason.fixture(
          "lifecycle-captures-matching-the-deployed-issuer",
          "The records' configured endpoint or issuer differs from live RFC 8414 discovery."
        )
      );
    }
    const verdict = wireVerdict(
      evaluateWire(trace, { ...trace.configuration, endpoint, issuer, proofWindowMs: trace.proofWindowMs }, group)
    );
    return verdict.outcome === "pass"
      ? {
          ...verdict,
          observation: {
            kind: "adapter-observed",
            ...lifecycleProvenance(
              trace.provenance.origin === "operator-ordinary-traffic" ? trace.provenance.configurationDigest : undefined
            ),
          },
        }
      : verdict;
  });

const AUTHORITY_FIELDS = [
  "access_mode",
  "fields",
  "processing",
  "processing_permissions",
  "purpose",
  "purpose_code",
  "purposes",
  "read",
  "retention",
  "selection_preset",
  "source",
  "streams",
];

async function observeRecoveryRequest(client: ClientUnderTest): Promise<ReturnType<typeof wireVerdict>> {
  const fixture = client.fixture as Partial<CoreClientFixture>;
  if (!(client.requestLifecycleRecovery && fixture.issuedAuthorizations && fixture.endGrant)) {
    return notRun(
      reason.control(
        "requestLifecycleRecovery",
        "The client's outgoing recovery authorization request, as originally sent."
      )
    );
  }
  const issuedBefore = fixture.issuedAuthorizations().length;
  const authorization = await client.authorize(givenSelection(client));
  const issued = fixture.issuedAuthorizations().at(issuedBefore);
  if (!(authorization.ok && issued)) {
    return notRun(
      reason.fixture("successfully-issued-ordinary-grant", "An ordinary grant issued before attempting recovery.")
    );
  }
  fixture.endGrant(issued.grant.grant_id, "delete");
  const start = client.fixture.requestLog().length;
  const recovery = await client.requestLifecycleRecovery(issued.grant.grant_id);
  const requests = client.fixture
    .requestLog()
    .slice(start)
    .flatMap((entry) => {
      if (
        !(
          (entry.method === "POST" && entry.path === FIXTURE_AS_PATHS.par) ||
          (entry.method === "GET" && entry.path === FIXTURE_AS_PATHS.authorization)
        )
      ) {
        return [];
      }
      const input = new URLSearchParams(entry.method === "POST" ? entry.rawBody : entry.queryString);
      if (!input.has("authorization_details")) {
        return [];
      }
      const details = input.getAll("authorization_details");
      const parsed = details.length === 1 && parseAuthorizationDetails(details[0] ?? "");
      return [
        {
          parsed,
          declaresAuthority: input.getAll("scope").some((value) => AUTHORITY_SCOPE.test(value)),
        },
      ];
    });
  if (!requests.length) {
    return notRun(
      reason.fixture(
        "captured-outgoing-recovery-request",
        "An observed recovery request carrying an inspectable authorization details field."
      )
    );
  }
  for (const { parsed, declaresAuthority } of requests) {
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 1 ||
      parsed[0]?.type !== LIFECYCLE_RECOVERY ||
      declaresAuthority ||
      parsed.some(
        (detail) => detail.type === DATA_ACCESS || AUTHORITY_FIELDS.some((field) => Object.hasOwn(detail, field))
      )
    ) {
      return fail("The original recovery request carried another detail or asked for read or processing authority.");
    }
  }
  return recovery.ok ? pass() : inconclusive("The peer did not complete the correctly shaped recovery control.");
}

function clientWireObservation(
  verdict: CaseVerdict,
  trace: Partial<Pick<LifecycleWireTrace, "provenance">>
): CaseVerdict {
  const { provenance: captured } = trace;
  const captureId = captured?.captureId;
  const provenance =
    verdict.outcome === "pass"
      ? lifecycleProvenance(captured?.origin === "operator-ordinary-traffic" ? captured.configurationDigest : undefined)
      : {};
  if (!captured || typeof captureId !== "string") {
    return { ...verdict, observation: { kind: "adapter-observed", ...provenance } };
  }
  return {
    ...verdict,
    observation: {
      kind: "adapter-observed",
      ...provenance,
      ...(captured.origin === "synthetic-fixture"
        ? { wireTraceSource: "seeded" as const }
        : captured.source && { wireTraceSource: captured.source }),
      deployment: {
        adapterId: captureId,
        operationSurfaces: ["lifecycle requests as the client captured them"],
        storageSurfaces: ["client egress capture", "AS decision record", "credential configuration"],
        failureDomains: ["the operator's own captured records"],
      },
    },
  };
}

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
      if (!(client && group === "client-recovery-request")) {
        return notRun(
          reason.control("lifecycleWireTrace", "No passive record reader for the client's lifecycle requests.")
        );
      }
      const result = await observeRecoveryRequest(client);
      return result.outcome === "pass"
        ? { ...result, observation: { kind: "adapter-observed", ...lifecycleProvenance(undefined) } }
        : result;
    }
    const trace = await read();
    if (!trace?.configuration) {
      return notRun(
        reason.fixture(
          "lifecycle-client-captures-with-issuer-and-endpoint",
          "The operator supplied no records with a configured lifecycle endpoint and issuer."
        )
      );
    }
    const verdict = wireVerdict(
      evaluateWire(trace, { ...trace.configuration, proofWindowMs: trace.proofWindowMs }, group)
    );
    if (group === "client-recovery-request" && verdict.outcome === "pass") {
      registerHeldDataReadback(
        "Captured original recovery authorization request",
        "The request carried exactly one lifecycle recovery detail and asked for no read or processing authority."
      );
    }
    return clientWireObservation(verdict, trace);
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
  malformedRequestCase,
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
