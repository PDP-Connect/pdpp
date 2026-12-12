// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that read a deployment's own sanitized lifecycle records. They send no
// request. See `harness/lifecycle-wire-trace.ts` for what counts as evidence.

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import type { ClientUnderTest, CoreClientFixture } from "../harness/client-adapter.ts";
import type { IssuerFixture } from "../harness/client-issuer.ts";
import { ISSUER_FIXTURE_CLIENT_ID, SHARED_GRANT_ID, startIssuerFixture } from "../harness/client-issuer.ts";
import { FIXTURE_AS_PATHS, parseAuthorizationDetails } from "../harness/client-oauth.ts";
import { DATA_ACCESS, LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import { isNonDecision, request } from "../harness/http.ts";
import type { LifecycleFixture } from "../harness/lifecycle-deployment.ts";
import type { LifecycleWireTrace, WireEvaluation, WireFinding, WireGroup } from "../harness/lifecycle-wire-trace.ts";
import { evaluateWire } from "../harness/lifecycle-wire-trace.ts";
import { peerLifecycleTrace } from "../harness/peer-lifecycle-trace.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { givenSelection } from "./client-observation.ts";
import { deploymentCase, lifecycleControlGap, lifecycleProvenance, object, recorded } from "./lifecycle-case.ts";

const DPOP_ALGORITHMS = "dpop_signing_alg_values_supported";
const CLIENT_AUTH_METHODS = "token_endpoint_auth_methods_supported";
const AUTHORITY_SCOPE = /(?:^| )(?:read|processing)(?: |$)/u;
const SENTENCE_END = /\.$/u;

export function wireVerdict(evaluation: WireEvaluation, source = "the operator's records") {
  if (evaluation.problems.length) {
    return notRun(
      reason.fixture("usable-sanitized-lifecycle-captures", `Unusable observation. ${evaluation.problems.join(" ")}`)
    );
  }
  // Core recommends this resend; missing it is not a violation of a mandatory requirement.
  const resendFacet = "client-resends-a-report-refused-for-an-expired-credential";
  const resendAdvice = evaluation.findings.filter(({ state, facet }) => state === "violated" && facet === resendFacet);
  const broken = evaluation.findings.filter(({ state, facet }) => state === "violated" && facet !== resendFacet);
  if (broken.length) {
    return fail(broken.map(({ facet, detail }) => `${facet}: ${detail}`).join(" "));
  }
  if (resendAdvice.length) {
    return notRun(
      reason.fixture(
        "lifecycle-resend-advice",
        `Recommendation not met: ${resendAdvice.map(({ detail }) => detail).join(" ")}`
      )
    );
  }
  const open = evaluation.findings.filter(({ state }) => state === "unobserved");
  if (open.length || !evaluation.findings.length) {
    return notRun(
      reason.fixture(
        "required-sanitized-lifecycle-captures",
        `Conditions not exercised in ${source}: ${open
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
      "Core 1715: the observed authorization-server metadata advertises no DPoP signing algorithm, so the AS accepts no DPoP proof. Core 2660 applies.",
      {
        condition: { coreLine: 1715, condition: "A DPoP proof" },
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
        condition: { coreLine: 1715, condition: "A client that authenticates with a JWT assertion" },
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

const FORM = "application/x-www-form-urlencoded";
const PROBE_GRANT = "probe-grant";
/**
 * Core 1709: each request below is malformed in one way the AS MUST refuse with HTTP 400 invalid_request. None
 * carries a credential, and each is refused before the AS looks at a token (lifecycle.ts:291-384), so the answer
 * needs no grant or setup.
 */
const INVALID_REQUEST_PROBES: readonly { readonly name: string; readonly body: string; readonly type?: string }[] = [
  { name: "missing grant_id", body: new URLSearchParams({ token_type_hint: "access_token" }).toString() },
  {
    name: "unknown token_type_hint",
    body: new URLSearchParams({ grant_id: PROBE_GRANT, token_type_hint: "unknown" }).toString(),
  },
  { name: "unknown report value", body: new URLSearchParams({ grant_id: PROBE_GRANT, report: "unknown" }).toString() },
  {
    name: "unknown pdpp_disposition value",
    body: new URLSearchParams({ grant_id: PROBE_GRANT, pdpp_disposition: "unknown" }).toString(),
  },
  {
    name: "report and pdpp_disposition together",
    body: new URLSearchParams({ grant_id: PROBE_GRANT, report: "received", pdpp_disposition: "delete" }).toString(),
  },
  { name: "non-form content type", body: JSON.stringify({ grant_id: PROBE_GRANT }), type: "application/json" },
];

/**
 * The active D2d path: when the operator supplies no records, the suite sends each malformed request itself and
 * records the answer. Discovery is the same RFC 8414 metadata the passive path reads.
 */
async function observeInvalidRequests(fixture: LifecycleFixture, metadata: Discovery): Promise<CaseVerdict> {
  const { pdpp_grant_lifecycle_endpoint: published } = object(metadata.json);
  if (metadata.status !== 200 || typeof published !== "string") {
    return inconclusive("RFC 8414 metadata did not publish the lifecycle endpoint.");
  }
  const endpoint = new URL(published, fixture.metadataUrl).href;
  const exchanges: Evidence[] = [];
  for (const probe of INVALID_REQUEST_PROBES) {
    // biome-ignore lint/performance/noAwaitInLoops: each probe is a separate exchange the case records in order.
    const reply = await request(fixture.metadataUrl, endpoint, {
      method: "POST",
      headers: { "Content-Type": probe.type ?? FORM },
      body: probe.body,
    });
    exchanges.push(reply.evidence);
    if (reply.status >= 500 || isNonDecision(reply.status)) {
      return inconclusive(`${probe.name}: the server gave no decision (HTTP ${reply.status}).`, exchanges);
    }
    const { error } = object(reply.json);
    if (reply.status !== 400 || error !== "invalid_request") {
      return fail(
        `${probe.name}: the AS answered HTTP ${reply.status}${typeof error === "string" ? ` ${error}` : ""}; Core 1709 requires 400 invalid_request.`,
        exchanges
      );
    }
  }
  return { ...pass(exchanges), observation: { kind: "protocol-visible", provenanceNote: LIVE_PROBE_NOTE } };
}

/**
 * The active D2c path: an enabled token is answered (the control), then a token disabled before its first use is
 * presented and must be refused as invalid_token (Core 1716). Both requests are ordinary lifecycle queries.
 */
async function observeDisabledToken(fixture: LifecycleFixture, metadata: Discovery): Promise<CaseVerdict> {
  if (!fixture.disableToken) {
    return lifecycleControlGap(fixture, ["disableToken"], "No control disables an issued token.");
  }
  const { pdpp_grant_lifecycle_endpoint: published } = object(metadata.json);
  if (metadata.status !== 200 || typeof published !== "string") {
    return inconclusive("RFC 8414 metadata did not publish the lifecycle endpoint.");
  }
  const endpoint = new URL(published, fixture.metadataUrl).href;
  const enabled = await fixture.issue({ client: "fixture-a" });
  const disabled = await fixture.issue({ client: "fixture-a" });
  if (!(enabled && disabled)) {
    return notRun(reason.fixture("two-issued-grants", "Two ordinary grants issued by the deployment."));
  }
  const query = (grant: { readonly grantId: string; readonly accessToken: string }) =>
    request(fixture.metadataUrl, endpoint, {
      method: "POST",
      headers: { "Content-Type": FORM },
      body: new URLSearchParams({ grant_id: grant.grantId, token: grant.accessToken }).toString(),
    });
  const control = await query(enabled);
  if (control.status >= 500 || isNonDecision(control.status)) {
    return inconclusive(`The enabled-token control gave no decision (HTTP ${control.status}).`, [control.evidence]);
  }
  if (control.status !== 200) {
    return fail(
      `The control query with an enabled token was answered HTTP ${control.status}, so the refusal below could not be read.`,
      [control.evidence]
    );
  }
  await fixture.disableToken(disabled.accessToken);
  const refused = await query(disabled);
  const exchanges = [control.evidence, refused.evidence];
  if (refused.status >= 500 || isNonDecision(refused.status)) {
    return inconclusive(`The disabled-token query gave no decision (HTTP ${refused.status}).`, exchanges);
  }
  const { error } = object(refused.json);
  if (refused.status !== 401 || error !== "invalid_token") {
    return fail(
      `The AS answered the disabled token HTTP ${refused.status}${typeof error === "string" ? ` ${error}` : ""}; Core 1716 requires 401 invalid_token.`,
      exchanges
    );
  }
  return { ...pass(exchanges), observation: { kind: "protocol-visible", provenanceNote: LIVE_PROBE_NOTE } };
}

/**
 * The active D3b path: a token is disabled and refused (the owner's disable control), then an approved recovery is
 * requested through the deployment's ordinary recovery route. The recovery reply must carry no refresh token and no
 * data-access detail, its token must authenticate a lifecycle request, and it must not read (Core 1716, 1718).
 */
async function observeRecovery(fixture: LifecycleFixture, metadata: Discovery): Promise<CaseVerdict> {
  const { disableToken, recover } = fixture;
  if (!(disableToken && recover)) {
    return lifecycleControlGap(fixture, ["disableToken", "recover"], "No control disables a token and recovers.");
  }
  const { pdpp_grant_lifecycle_endpoint: published } = object(metadata.json);
  if (metadata.status !== 200 || typeof published !== "string") {
    return inconclusive("RFC 8414 metadata did not publish the lifecycle endpoint.");
  }
  const endpoint = new URL(published, fixture.metadataUrl).href;
  const grant = await fixture.issue({ client: "fixture-a" });
  if (!grant) {
    return notRun(reason.fixture("issued-grant", "An ordinary grant issued by the deployment."));
  }
  const query = (token: string) =>
    request(fixture.metadataUrl, endpoint, {
      method: "POST",
      headers: { "Content-Type": FORM },
      body: new URLSearchParams({ grant_id: grant.grantId, token }).toString(),
    });
  await disableToken(grant.accessToken);
  const refused = await query(grant.accessToken);
  const exchanges: Evidence[] = [refused.evidence];
  if (refused.status >= 500 || isNonDecision(refused.status)) {
    return inconclusive(`The disabled-token query gave no decision (HTTP ${refused.status}).`, exchanges);
  }
  if (refused.status !== 401) {
    return fail(
      `The disabled token was answered HTTP ${refused.status}, so recovery after a refusal could not be shown; Core 1716 requires 401 invalid_token.`,
      exchanges
    );
  }
  const { value: recovery, exchanges: recoveryExchanges } = await recorded(fixture, () =>
    recover(grant.clientId, [grant.grantId]).catch(() => undefined)
  );
  exchanges.push(...recoveryExchanges);
  const body = object(recovery?.body);
  const token = body.access_token;
  if (recovery?.status !== 200 || typeof token !== "string") {
    return recovery && !isNonDecision(recovery.status) && recovery.status < 500
      ? fail(`The approved recovery was answered HTTP ${recovery.status} and yielded no credential.`, exchanges)
      : inconclusive("The approved recovery request got no decision.", exchanges);
  }
  const details = Array.isArray(body.authorization_details) ? body.authorization_details.map(object) : [];
  if (
    body.refresh_token !== undefined ||
    details.some((detail) => detail.type === DATA_ACCESS || AUTHORITY_FIELDS.some((f) => Object.hasOwn(detail, f)))
  ) {
    return fail("The recovery reply carried a refresh token or a data-access authorization detail.", exchanges);
  }
  const authenticated = await query(token);
  exchanges.push(authenticated.evidence);
  if (authenticated.status >= 500 || isNonDecision(authenticated.status)) {
    return inconclusive(`The recovery-token query gave no decision (HTTP ${authenticated.status}).`, exchanges);
  }
  if (authenticated.status !== 200) {
    return fail(
      `The recovery token did not authenticate a lifecycle request (HTTP ${authenticated.status}).`,
      exchanges
    );
  }
  if (fixture.readObservation) {
    const read = await fixture.readObservation(token);
    if (read.decodedDecision && read.status === 200) {
      return fail("The recovery token read data; recovery must confer no read authority.", exchanges);
    }
  }
  return { ...pass(exchanges), observation: { kind: "protocol-visible", provenanceNote: LIVE_PROBE_NOTE } };
}

/** A pass from live requests describes the deployment that answered them, not records the operator supplied. */
const LIVE_PROBE_NOTE = "This Pass describes the answers the deployment gave to the requests the suite sent, as cited.";

/**
 * The active P4b path (Core 2783): after a revocation that recorded `keep` took effect, a retry with the same, now
 * revoked, credential that carries a different disposition (`delete`) must authorize nothing new. Every step is an
 * ordinary request: the revocation (RFC 7009) with its refresh token, the same revocation again with `delete`, and a
 * lifecycle query before and after the retry. The verdict rests on the two lifecycle answers: the grant stays
 * revoked with held data permitted and no erasure instruction appears. Whatever the retry itself answers is cited,
 * never judged: Core lets the AS finish only a matching retry and says nothing of how it refuses another.
 */
async function observeRevocationRetry(fixture: LifecycleFixture, metadata: Discovery): Promise<CaseVerdict> {
  const { revokeToken } = fixture;
  if (!revokeToken) {
    return lifecycleControlGap(fixture, ["revokeToken"], "No control revokes a token through the ordinary route.");
  }
  const { pdpp_grant_lifecycle_endpoint: published } = object(metadata.json);
  if (metadata.status !== 200 || typeof published !== "string") {
    return inconclusive("RFC 8414 metadata did not publish the lifecycle endpoint.");
  }
  const endpoint = new URL(published, fixture.metadataUrl).href;
  const grant = await fixture.issue({ client: "fixture-a" });
  if (!grant) {
    return notRun(reason.fixture("issued-grant", "An ordinary grant issued by the deployment."));
  }
  const refresh = grant.refreshToken;
  if (!refresh) {
    return notRun(
      reason.fixture("refresh-credential", "An issued refresh credential, the credential a revocation retry reuses.")
    );
  }
  const query = () =>
    decidingRun(() =>
      request(fixture.metadataUrl, endpoint, {
        method: "POST",
        headers: { "Content-Type": FORM },
        body: new URLSearchParams({ grant_id: grant.grantId, token: grant.accessToken }).toString(),
      })
    );
  const answerOf = (reply: Awaited<ReturnType<typeof query>>) => {
    const rows = object(reply.json).grants;
    return reply.status === 200 && Array.isArray(rows) && rows.length === 1 ? object(rows[0]) : {};
  };
  const exchanges: Evidence[] = [];
  const keepStatus = await decidingRun(() => revokeToken(refresh, "refresh_token", { disposition: "keep" }));
  if (keepStatus === null || keepStatus >= 500 || isNonDecision(keepStatus)) {
    return inconclusive(`The revocation that conveys keep gave no decision (HTTP ${keepStatus}).`);
  }
  if (keepStatus !== 200) {
    return fail(
      `The revocation with the current refresh token that conveys keep was refused with HTTP ${keepStatus}, so no revocation took effect for the retry to follow.`
    );
  }
  const before = await query();
  exchanges.push(before.evidence);
  const beforeAnswer = answerOf(before);
  if (before.status >= 500 || isNonDecision(before.status)) {
    return inconclusive(
      `The lifecycle query after the revocation gave no decision (HTTP ${before.status}).`,
      exchanges
    );
  }
  if (beforeAnswer.read_state !== "revoked" || beforeAnswer.held_data !== "permitted") {
    return inconclusive(
      "The lifecycle answer after the keep revocation did not show the grant revoked with held data permitted, so a later change could not be read against it.",
      exchanges
    );
  }
  const retried = await decidingRun(() =>
    revokeToken(refresh, "refresh_token", { disposition: "delete" }).catch(() => null)
  );
  const after = await query();
  exchanges.push(after.evidence);
  if (after.status >= 500 || isNonDecision(after.status)) {
    return inconclusive(`The lifecycle query after the retry gave no decision (HTTP ${after.status}).`, exchanges);
  }
  const afterAnswer = answerOf(after);
  if (afterAnswer.held_data === "erase" || afterAnswer.erasure !== undefined) {
    return fail(
      `A retry with the revoked credential that carried delete (answered HTTP ${retried}) authorized a new disposition: the grant now answers held_data ${String(afterAnswer.held_data)} with an erasure instruction.`,
      exchanges
    );
  }
  if (
    afterAnswer.read_state !== "revoked" ||
    afterAnswer.held_data !== "permitted" ||
    !isDeepStrictEqual(afterAnswer.erasure, beforeAnswer.erasure)
  ) {
    return inconclusive(
      "The lifecycle answer after the retry no longer showed the grant revoked with held data permitted.",
      exchanges
    );
  }
  return { ...pass(exchanges), observation: { kind: "protocol-visible", provenanceNote: LIVE_PROBE_NOTE } };
}

/** The groups a deployment can be checked on by an ordinary request when it supplies no passive records. */
/** The RFC 8414 metadata answer the case already fetched; a probe reads the endpoint from it instead of asking again. */
type Discovery = Awaited<ReturnType<typeof request>>;

const ACTIVE_PROBES: Partial<
  Record<WireGroup, (fixture: LifecycleFixture, metadata: Discovery) => Promise<CaseVerdict>>
> = {
  "invalid-request": observeInvalidRequests,
  "disabled-token": observeDisabledToken,
  recovery: observeRecovery,
  "revocation-retry": observeRevocationRetry,
};

const wireCase = (
  requirementId: string,
  suffix: string,
  assertion: string,
  group: WireGroup,
  kind: "adapter-observed" | "protocol-visible" = "adapter-observed"
) =>
  deploymentCase(requirementId, suffix, assertion, kind, async (fixture) => {
    const metadata = await request(fixture.metadataUrl, fixture.metadataUrl);
    const absent = metadata.status === 200 ? unsupportedCapability(group, metadata, fixture.metadataUrl) : undefined;
    if (absent) {
      return absent;
    }
    if (!fixture.wireTrace) {
      const active = ACTIVE_PROBES[group];
      if (active) {
        return active(fixture, metadata);
      }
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

async function captureRecoveryRequest(client: ClientUnderTest) {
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
          status: entry.responseStatus,
          method: entry.method,
          path: entry.path,
        },
      ];
    });
  return { requests, recovery };
}

async function observeRecoveryRequest(client: ClientUnderTest): Promise<ReturnType<typeof wireVerdict>> {
  const capture = await captureRecoveryRequest(client);
  if ("outcome" in capture) {
    return capture;
  }
  if (!capture.requests.length) {
    return notRun(
      reason.fixture(
        "captured-outgoing-recovery-request",
        "An observed recovery request carrying an inspectable authorization details field."
      )
    );
  }
  for (const { parsed, declaresAuthority } of capture.requests) {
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
  return capture.recovery.ok
    ? pass()
    : inconclusive("The peer did not complete the correctly shaped recovery control.");
}

const recoveryOption = requirementRecord("7-1804-0");

export const CLIENT_RECOVERY_GRANT_IDS: ConformanceCase = {
  caseId: "CL-21/recovery-request-names-distinct-grants",
  requirementId: "CL-21",
  assertion: "A lifecycle recovery request carries a nonempty list of distinct, nonempty grant identifiers.",
  observation: { kind: "adapter-observed" },
  async run({ client }) {
    if (!client) {
      return notRun(reason.control("clientUnderTest", "A client the suite can drive through the recovery action."));
    }
    const capture = await captureRecoveryRequest(client);
    if ("outcome" in capture) {
      return capture;
    }
    const recoveryRequests = capture.requests.filter(
      ({ parsed }) => Array.isArray(parsed) && parsed.some(({ type }) => type === LIFECYCLE_RECOVERY)
    );
    if (!recoveryRequests.length) {
      if (capture.requests.some(({ parsed }) => !parsed) || recoveryOption.trigger.kind === "unconditional") {
        return notRun(
          reason.fixture("readable-recovery-request", "Could not identify the outgoing authorization detail.")
        );
      }
      return notApplicable("The client did not exercise the recovery option in this trial.", {
        condition: recoveryOption.trigger,
        evidence: [
          {
            source: "Suite authorization server",
            observation: "The ordinary grant was issued and ended. The peer received no lifecycle recovery detail.",
          },
        ],
      });
    }
    const observed: Evidence[] = [];
    for (const { parsed, method, path, status } of recoveryRequests) {
      if (typeof status !== "number" || status < 200 || status >= 500 || status === 408 || status === 429) {
        continue;
      }
      const detail = Array.isArray(parsed) ? parsed[0] : undefined;
      const ids: unknown = detail?.grant_ids;
      const valid =
        Array.isArray(parsed) &&
        parsed.length === 1 &&
        detail?.type === LIFECYCLE_RECOVERY &&
        Array.isArray(ids) &&
        ids.length > 0 &&
        ids.every((id) => typeof id === "string" && id.trim().length > 0) &&
        new Set(ids).size === ids.length;
      const exchange: Evidence = {
        request: { method, url: path, headers: {} },
        response: {
          status,
          headers: {},
          body: valid
            ? "Received one recovery detail with distinct grant identifiers."
            : "Received a malformed recovery detail.",
        },
      };
      if (!valid) {
        return fail("The recovery request did not carry one detail with distinct, nonempty grant identifiers.", [
          exchange,
        ]);
      }
      observed.push(exchange);
    }
    return observed.length
      ? pass(observed)
      : notRun(
          reason.fixture("completed-recovery-exchange", "The peer did not complete any recorded recovery exchange.")
        );
  },
};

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
      deployment:
        captured.origin === "suite-peer-observed"
          ? {
              adapterId: captureId,
              operationSurfaces: ["lifecycle requests as the suite's own authorization server received them"],
              storageSurfaces: ["the suite peer's request record", "the credential the suite peer issued"],
              failureDomains: ["the suite's own peer"],
            }
          : {
              adapterId: captureId,
              operationSurfaces: ["lifecycle requests as the client captured them"],
              storageSurfaces: ["client egress capture", "AS decision record", "credential configuration"],
              failureDomains: ["the operator's own captured records"],
            },
    },
  };
}

/**
 * One client session against a suite-run issuer: the issuer fixture starts, the client's own application is driven
 * through its ordinary lifecycle action, and the issuer's request record becomes the trace. A confidential session
 * registers the client with a secret and drives the report, whose query and write both authenticate; a public session
 * drives the plain query.
 */
async function observeIssuerSession(
  client: ClientUnderTest,
  label: string,
  confidential: boolean
): Promise<LifecycleWireTrace | undefined> {
  const { openIssuerBoundClient } = client;
  if (!openIssuerBoundClient) {
    return;
  }
  const issuer: IssuerFixture = await startIssuerFixture(label, { erasureReportTrial: confidential });
  try {
    const app = await openIssuerBoundClient();
    try {
      const { handle } = await app.acquire(issuer.url);
      try {
        await (confidential ? app.reportLifecycle?.(handle) : app.queryLifecycle?.(handle));
      } catch {
        // An application that fails its lifecycle action has still sent what its peer received; judge that record.
      }
    } finally {
      await app.close();
    }
    const requests = issuer.requestLog();
    const issued = requests.find(
      ({ method, path, responseStatus }) =>
        method === "POST" && path === FIXTURE_AS_PATHS.token && responseStatus === 200
    );
    if (issued?.receivedAtMs === undefined) {
      return;
    }
    return peerLifecycleTrace({
      clientId: ISSUER_FIXTURE_CLIENT_ID,
      clientType: confidential ? "confidential" : "public",
      grantIds: [SHARED_GRANT_ID],
      issuedAtMs: issued.receivedAtMs,
      issuer: issuer.url,
      label,
      lifecyclePath: issuer.lifecyclePath,
      requests,
      ...(confidential ? { registeredAuthMethod: "client_secret_basic" } : {}),
    });
  } finally {
    await issuer.close();
  }
}

const STATE_RANK = { violated: 2, verified: 1, unobserved: 0 } as const;

/** One finding per facet across sessions: a violation anywhere stands, then a verification, then no observation. */
function mergedFindings(evaluations: readonly WireEvaluation[]): readonly WireFinding[] {
  const byFacet = new Map<string, WireFinding>();
  for (const { findings } of evaluations) {
    for (const finding of findings) {
      const held = byFacet.get(finding.facet);
      if (!held || STATE_RANK[finding.state] > STATE_RANK[held.state]) {
        byFacet.set(finding.facet, finding);
      }
    }
  }
  return [...byFacet.values()];
}

/**
 * Client-role cases judge what the client sent to the suite's own authorization server. The suite drives the client
 * through its ordinary actions and reads its own peer's request record, so the target supplies no observation.
 */
const clientWireCase = (suffix: string, assertion: string, group: WireGroup): ConformanceCase => {
  clientWireGroups.set(`CL-21/${suffix}`, group);
  return {
    caseId: `CL-21/${suffix}`,
    requirementId: "CL-21",
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      if (!client) {
        return notRun(reason.control("clientUnderTest", "A client the suite can drive through its lifecycle actions."));
      }
      if (group === "client-recovery-request") {
        const result = await observeRecoveryRequest(client);
        return result.outcome === "pass"
          ? { ...result, observation: { kind: "adapter-observed", ...lifecycleProvenance(undefined) } }
          : result;
      }
      if (!ISSUER_SESSION_GROUPS.has(group)) {
        return notRun(unsupportedSession(group, client));
      }
      if (!client.openIssuerBoundClient) {
        return notRun(
          reason.control(
            "openIssuerBoundClient",
            "An application whose ordinary lifecycle requests the suite can drive."
          )
        );
      }
      const traces: LifecycleWireTrace[] = [];
      for (const [label, confidential] of [
        ["public", false],
        ["confidential", true],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each session is its own issuer, closed before the next starts.
        const trace = await observeIssuerSession(client, label, confidential);
        if (trace) {
          traces.push(trace);
        }
      }
      return judgeClientWireTraces(group, traces);
    },
  };
};

/** The group each client-role case judges, by case id, so the judgment can be exercised on records of any origin. */
const clientWireGroups = new Map<string, WireGroup>();

export const clientWireGroupOf = (caseId: string): WireGroup | undefined => clientWireGroups.get(caseId);

/**
 * What a client-role case decides from the records its peer kept: each trace is evaluated for the group, the findings
 * are merged across traces, and the result is the case verdict. A violation in any trace fails the case; a facet no
 * trace observed leaves it Not run.
 */
export function judgeClientWireTraces(group: WireGroup, traces: readonly LifecycleWireTrace[]): CaseVerdict {
  const [first] = traces;
  if (!first?.configuration) {
    return notRun(
      reason.fixture(
        "lifecycle-client-requests-at-the-suite-peer",
        "The client sent the suite's authorization server no lifecycle request."
      )
    );
  }
  const evaluations = traces.flatMap(({ configuration, proofWindowMs, ...trace }) =>
    configuration
      ? [evaluateWire({ ...trace, configuration, proofWindowMs }, { ...configuration, proofWindowMs }, group)]
      : []
  );
  const problems = evaluations.flatMap((evaluation) => evaluation.problems);
  const verdict = wireVerdict(
    { problems, findings: mergedFindings(evaluations) },
    "the requests the client sent the suite's own peer"
  );
  return clientWireObservation(verdict, first);
}

/** Groups judged from the requests a client's application sends its issuer in its ordinary lifecycle actions. */
const ISSUER_SESSION_GROUPS: ReadonlySet<WireGroup> = new Set([
  "client-request-shape",
  "client-authentication",
  "client-dpop-claims",
  "client-assertion-audience",
  "client-assertion-jti",
]);

/**
 * Why a group has no peer-observed session yet. A client with no action to drive is a control the target lacks; a client
 * with the action is a session the suite has not built, which is the suite's gap and says so.
 */
function unsupportedSession(group: WireGroup, client: ClientUnderTest) {
  if (group === "client-revocation-disposition" || group === "client-revocation-time") {
    return client.disconnectAtApi
      ? reason.fixture(
          "peer-revocation-session",
          "The suite does not yet drive the client's disconnect against its own authorization server and read the revocation request it received."
        )
      : reason.control("disconnectAtApi", "The client's public disconnect action, which the suite drives.");
  }
  if (group === "client-report-resend") {
    return reason.fixture(
      "peer-expired-credential-report-session",
      "The suite does not yet have its authorization server refuse a report for an expired credential and read whether the client sends it again."
    );
  }
  return reason.fixture(
    "peer-recovery-session",
    "The suite does not yet disable the client's token at its own authorization server, approve the client's recovery request and read what the client sent."
  );
}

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
    "invalid-request",
    "protocol-visible"
  ),
  wireCase(
    "AS-39",
    "D2c-observed-disabled-never-presented-token-is-refused",
    "D2c. A token disabled before its first use is refused for lifecycle as invalid_token, and no disabled credential authenticates.",
    "disabled-token",
    "protocol-visible"
  ),
  wireCase(
    "AS-47",
    "D3b-observed-recovery-grants-lifecycle-access-only",
    "D3b. After a client's token was disabled and refused, an approved recovery confers no data grant, refresh token or read authority, and its token authenticates a lifecycle request.",
    "recovery",
    "protocol-visible"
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
    "A client should send again a report the AS refused because its credential had expired, once it holds a credential that authenticates the write.",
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
