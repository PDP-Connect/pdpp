// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that read a deployment's own sanitized lifecycle records. They send no
// request. See `harness/lifecycle-wire-trace.ts` for what counts as evidence.

import type { ClientUnderTest, CoreClientFixture } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, parseAuthorizationDetails } from "../harness/client-oauth.ts";
import { DATA_ACCESS, LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import { request } from "../harness/http.ts";
import type { LifecycleWireTrace, WireEvaluation, WireGroup } from "../harness/lifecycle-wire-trace.ts";
import { evaluateWire } from "../harness/lifecycle-wire-trace.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { givenSelection } from "./client-observation.ts";
import { registerHeldDataReadback } from "./held-data-readbacks.ts";
import { deploymentCase, lifecycleProvenance, object } from "./lifecycle-case.ts";

const DPOP_ALGORITHMS = "dpop_signing_alg_values_supported";
const CLIENT_AUTH_METHODS = "token_endpoint_auth_methods_supported";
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

const JWT_ASSERTION_METHODS: ReadonlySet<unknown> = new Set(["private_key_jwt", "client_secret_jwt"]);

/**
 * Core 2660: an unsupported optional capability is reported not applicable, with metadata evidence. The DPoP
 * groups need `dpop_signing_alg_values_supported`. The assertion group needs a JWT client-authentication method
 * in `token_endpoint_auth_methods_supported`; an absent member means RFC 8414's default, client_secret_basic.
 * Any other shape of the member is left to the existing path.
 */
function unsupportedCapability(
  group: WireGroup,
  metadata: { readonly json: unknown; readonly evidence: Evidence },
  metadataUrl: string
): CaseVerdict | undefined {
  const wire = object(metadata.json);
  if (group === "dpop-binding" || group === "dpop-checks") {
    const algorithms = wire[DPOP_ALGORITHMS];
    if (!(algorithms === undefined || (Array.isArray(algorithms) && algorithms.length === 0))) {
      return undefined;
    }
    return notApplicable(
      "Core 1713: the observed authorization-server metadata advertises no DPoP signing algorithm, so no token is bound to a key. Core 2660 applies.",
      {
        condition: { coreLine: 1713, condition: "The AS binds a token to a key under RFC 9449 (DPoP)" },
        evidence: [
          {
            source: metadataUrl,
            observation: `${DPOP_ALGORITHMS} is ${algorithms === undefined ? "absent" : "empty"} in the authorization-server metadata.`,
          },
        ],
      },
      [metadata.evidence]
    );
  }
  if (group === "assertion") {
    const methods = wire[CLIENT_AUTH_METHODS];
    if (
      !(methods === undefined || (Array.isArray(methods) && !methods.some((value) => JWT_ASSERTION_METHODS.has(value))))
    ) {
      return undefined;
    }
    return notApplicable(
      "Core 1715: the observed authorization-server metadata advertises no JWT client-authentication method, so no client authenticates with a JWT assertion. Core 2660 applies.",
      {
        condition: {
          coreLine: 1715,
          condition: "The AS accepts client authentication with a JWT assertion (RFC 7523)",
        },
        evidence: [
          {
            source: metadataUrl,
            observation: `${CLIENT_AUTH_METHODS} is ${methods === undefined ? "absent (RFC 8414 default client_secret_basic)" : JSON.stringify(methods)} in the authorization-server metadata; it lists neither private_key_jwt nor client_secret_jwt.`,
          },
        ],
      },
      [metadata.evidence]
    );
  }
  return undefined;
}

const wireCase = (requirementId: string, suffix: string, assertion: string, group: WireGroup) =>
  deploymentCase(requirementId, suffix, assertion, "adapter-observed", async (fixture) => {
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const absent = metadata.status === 200 ? unsupportedCapability(group, metadata, fixture.metadataUrl) : undefined;
    if (absent) {
      return absent;
    }
    if (!fixture.wireTrace) {
      return notRun(
        reason.control(
          "lifecycleDeployment.open.wireTrace",
          "No passive record reader for lifecycle requests, decisions and credential records."
        )
      );
    }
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
