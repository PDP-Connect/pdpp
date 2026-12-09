// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Authorization Server conformance cases against Core Section 9 "Authorization
// Server conformance".
//
// Most AS requirements govern the consent surface — what a user is shown, what
// the server retains while obtaining approval — and are not reachable from a
// client's side of the wire. The ones here are the exceptions: an AS that
// implements RFC 7662 introspection exposes the resolved grant, and Section 8
// makes that response the authoritative enforcement context. It is therefore
// testable, and it is worth testing, because the introspection response is what
// every separated resource server enforces from. An AS that issues a correct
// grant but describes it wrongly over introspection causes every downstream RS
// to enforce the wrong thing, and no RS-side test can detect that.
//
// These cases are conditioned on a separated deployment. A co-located AS+RS may resolve
// the same context through a local equivalent (Core Section 8), in which case
// there is no introspection endpoint to call. That makes the duty Not applicable
// only on a role manifest or verified metadata; a false flag alone leaves it Not verified.

import { isDeepStrictEqual } from "node:util";
import type { GrantRequest, TargetAdapter } from "../harness/adapter.ts";
import { stop } from "../harness/case-stop.ts";
import { FIXTURE_AS_PATHS } from "../harness/evidence-routes.ts";
import { grantSchemaViolations } from "../harness/grant-schema.ts";
import type { InProcessResponse, PdppResponse } from "../harness/http.ts";
import { capturedExchanges, evidenceOf, isNonDecision, request } from "../harness/http.ts";
import type { CaseContext, ConformanceCase } from "../harness/runner.ts";
import {
  arrange,
  fail,
  inconclusive,
  notRun,
  pass,
  shareObservation,
  stopVerdict,
  warning,
} from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { isRegisteredProcessingPermission } from "./processing-profiles.ts";
import { reachedReview } from "./selection-validation.ts";

/** Trailing slash on an issuer path, stripped before the well-known suffix. */
const TRAILING_SLASH = /\/$/u;

// Treat quoted values (including escaped quotes and commas) as part of their directive.
const CACHE_DIRECTIVES = /(?:[^",]|"(?:[^"\\]|\\.)*")+/gu;

function hasCacheDirective(value: string, directive: string): boolean {
  return (value.match(CACHE_DIRECTIVES) ?? []).some((part) => part.trim().toLowerCase() === directive);
}

/** The RFC 7662 + PDPP introspection response shape (Core Section 8). */
interface IntrospectionBody {
  active?: boolean;
  authorization_details?: unknown;
  client_id?: string;
  exp?: number;
  grant_id?: string;
  pdpp_instance_bindings?: unknown;
  pdpp_token_kind?: string;
  subject_id?: string;
}

/**
 * Discover the introspection endpoint from RFC 8414 authorization server
 * metadata rather than assuming a path.
 *
 * RFC 7662 fixes no location, and RFC 8414 exists so a caller does not have to
 * guess: one assessed implementation publishes `/introspect`, while a suite
 * assuming `/oauth/introspect` would report every introspection requirement as
 * untested against a perfectly conforming server. Guessing a path is testing our
 * own convention, which is the same defect the query-base assumption was.
 */
async function discoverIntrospectionEndpoint(asBaseUrl: string): Promise<string | null> {
  const metadata = await fetchAsMetadata(asBaseUrl);
  if (metadata?.status !== 200) {
    return null;
  }
  const endpoint = (metadata.json as { introspection_endpoint?: unknown } | undefined)?.introspection_endpoint;
  return typeof endpoint === "string" && endpoint.length > 0 ? endpoint : null;
}

/**
 * The AS's RFC 8414 metadata document, looked for where RFC 8414 §3 puts it.
 *
 * The rule is not "append the well-known path to the base URL". For an issuer
 * carrying a path component, §3 inserts the well-known segment BETWEEN the host
 * and that path — `https://host/.well-known/oauth-authorization-server/tenant`,
 * not `https://host/tenant/.well-known/...`. The bare path belongs to a different
 * issuer when this issuer has a path.
 */
async function fetchAsMetadata(asBaseUrl: string): Promise<PdppResponse | undefined> {
  const { origin, pathname } = new URL(asBaseUrl);
  const issuerPath = pathname.replace(TRAILING_SLASH, "");
  const response = await request(origin, `${FIXTURE_AS_PATHS.metadata}${issuerPath}`);
  const issuer = (response.json as { issuer?: unknown } | undefined)?.issuer;
  if (response.status === 200 && issuer !== asBaseUrl) {
    return undefined;
  }
  return response;
}

/** Read the actual discovery document shared by the reserved and registration checks. */
async function observeProcessingAdvertisement(asUrl: string) {
  const document = await fetchAsMetadata(asUrl);
  if (!document) {
    return null;
  }
  const { status, json, evidence } = document;
  if (status !== 200 || typeof json !== "object" || json === null || Array.isArray(json)) {
    return null;
  }
  const { pdpp_processing_permissions_supported: permissions } = json as {
    pdpp_processing_permissions_supported?: unknown;
  };
  return { permissions, evidence };
}

/**
 * Introspect a token by whichever route this deployment actually answers on.
 *
 * Discovering an `introspection_endpoint` proves the AS publishes one; it does
 * NOT prove the suite holds credentials that endpoint accepts. Core Section 8
 * lets a co-located deployment authenticate its local-equivalent introspection
 * route with the same owner credential it uses elsewhere, which is a different
 * authentication model from the RFC 7662 client-credential Basic auth
 * `introspectionCredentials` carries.
 *
 * So a 401 from the discovered endpoint is answered by trying the adapter's
 * co-located hook rather than reported as a failure. Treating it as one would
 * publish a finding against a server that introspects correctly and merely
 * authenticates the way its topology allows -- which is exactly what happened
 *
 * Only an AUTHENTICATION refusal falls back. Any other status is the endpoint's
 * real answer about the token and is returned for the case to judge.
 */
export async function introspectByAnyRoute(
  adapter: TargetAdapter,
  accessToken: string
): Promise<PdppResponse | InProcessResponse | null | undefined> {
  const endpoint = adapter.authorizationServerUrl
    ? await discoverIntrospectionEndpoint(adapter.authorizationServerUrl)
    : null;
  if (!endpoint) {
    return await adapter.coLocatedIntrospect?.(accessToken);
  }
  const response = await introspect(endpoint, accessToken, adapter.introspectionCredentials);
  if (response.status !== 401 && response.status !== 403) {
    return response;
  }
  // A discovered endpoint that refuses the suite's own credentials (401/403) and
  // has no co-located fallback is an introspection route the suite cannot use,
  // not the target's answer about the token: report it as unobservable so the
  // caller records missing evidence rather than a failed target.
  return (await adapter.coLocatedIntrospect?.(accessToken)) ?? null;
}

function stringValue(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function hasEnforcementBindings(grant: Record<string, unknown>, bindings: unknown): boolean {
  if (!Array.isArray(bindings)) {
    return false;
  }
  // The grant passed the Section 7 schema check before this comparison.
  const source = grant.source as { id: string };
  const streams = grant.streams as { name: string; instance_ids: string[] }[];
  const expected = streams.flatMap(({ name, instance_ids }) =>
    instance_ids.map((handle) => JSON.stringify([source.id, name, handle]))
  );
  const mapped = new Set<string>();
  const storedByHandle = new Map<string, string>();
  for (const binding of bindings) {
    if (!binding || binding.source_id !== source.id || !stringValue(binding.rs_instance)) {
      return false;
    }
    const { stream, instance_id: handle, rs_instance: stored } = binding;
    const key = JSON.stringify([source.id, stream, handle]);
    if (mapped.has(key) || (storedByHandle.has(handle) && storedByHandle.get(handle) !== stored)) {
      return false;
    }
    mapped.add(key);
    storedByHandle.set(handle, stored);
  }
  return mapped.size === expected.length && expected.every((key) => mapped.has(key));
}

function incompleteClientContext(
  body: IntrospectionBody,
  grantId: string,
  requireBindings: boolean
): string | undefined {
  if (!(stringValue(body.subject_id) && stringValue(body.client_id))) {
    return "Client token context must include non-empty subject_id and client_id fields.";
  }
  const grant = dataAccessGrant(body.authorization_details);
  if (!grant || grantSchemaViolations(grant).length > 0 || grant.grant_id !== grantId || body.grant_id !== grantId) {
    return "Introspection authorization_details must carry the complete Section 7 grant for the issued grant_id.";
  }
  if (
    (requireBindings || body.pdpp_instance_bindings !== undefined) &&
    !hasEnforcementBindings(grant, body.pdpp_instance_bindings)
  ) {
    return "Introspection pdpp_instance_bindings must cover each authorized stream and instance exactly once.";
  }
  return undefined;
}

/**
 * Ask the AS about a token, at the endpoint its metadata advertises,
 * authenticating as a resource server would (RFC 7662 Section 2.1).
 */
async function introspect(
  endpoint: string,
  token: string,
  credentials?: { readonly clientId: string; readonly clientSecret: string }
) {
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
  };
  if (credentials) {
    const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64");
    headers.authorization = `Basic ${basic}`;
  }
  return await request(endpoint, "", {
    advertisedEvidenceRoute: endpoint,
    method: "POST",
    headers,
    body: `token=${encodeURIComponent(token)}`,
  });
}

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const AI_TRAINING_PERMISSION = "https://pdpp.dev/processing/ai_training";

export function dataAccessGrant(details: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(details) || details.length !== 1) {
    return;
  }
  const [detail] = details;
  if (
    detail?.type !== DATA_ACCESS_TYPE ||
    !detail.grant ||
    typeof detail.grant !== "object" ||
    Array.isArray(detail.grant)
  ) {
    return;
  }
  return detail.grant;
}

export function normalizeGrant(grant: Record<string, unknown>): Record<string, unknown> {
  // Section 7 defines these fields as sets. The grant has already passed the
  // schema checks, so the casts here only express that preceding validation.
  const compare = (left: string, right: string) => {
    if (left === right) {
      return 0;
    }
    return left < right ? -1 : 1;
  };
  const sortStrings = (values: readonly string[]) => [...values].sort(compare);
  const streams = (grant.streams as Record<string, unknown>[]).map((stream) => ({
    ...stream,
    name: stream.name as string,
    fields: sortStrings(stream.fields as string[]),
    required_fields: sortStrings(stream.required_fields as string[]),
    instance_ids: sortStrings(stream.instance_ids as string[]),
    ...(stream.resources === undefined ? {} : { resources: sortStrings(stream.resources as string[]) }),
  }));
  return {
    ...grant,
    streams: streams.sort((a, b) => compare(a.name, b.name)),
    ...(Array.isArray(grant.processing_permissions)
      ? { processing_permissions: sortStrings(grant.processing_permissions) }
      : {}),
    ...(Array.isArray(grant.grantors)
      ? { grantors: [...grant.grantors].sort((a, b) => compare(String(a.id), String(b.id))) }
      : {}),
  };
}

const INTROSPECTION_BASIC = /^Basic\s+realm="introspection"$/iu;

// Both cases use one grant, one revocation and the same observations per suite run.
const observeRevokedIntrospection = shareObservation(async ({ adapter, streams }) => {
  const [stream] = streams;
  if (!stream) {
    return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
  }
  const grant = await adapter.issueGrant({
    streams: [{ name: stream.name, fields: [...stream.fields] }],
  });
  if (!grant) {
    return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
  }

  // Establish that introspection reports this token active first; otherwise a
  // later active:false proves nothing about revocation. Like AS-9, a
  // co-located AS with no RFC 8414 metadata may still expose the same
  // obligation through `coLocatedIntrospect` (Core Section 8's local
  // equivalent), so try that before giving up on missing evidence.
  const doIntrospect = (token: string) => introspectByAnyRoute(adapter, token);

  const before = await arrange("introspection (prerequisite)", () => doIntrospect(grant.accessToken));
  if (!before) {
    return notRun(
      reason.control(
        "coLocatedIntrospect",
        "AS-8 applies to this target regardless of topology, but it publishes no RFC 8414 introspection_endpoint the suite can authenticate to (none, or one that refused the suite's credentials with 401/403) and the adapter names no known co-located equivalent, so this suite has no mechanism to observe revocation reflection here. Missing evidence, not an inapplicable requirement."
      )
    );
  }
  if (before.status !== 200 || (before.json as IntrospectionBody | undefined)?.active !== true) {
    return inconclusive("Introspection did not report the fresh token as active, so revocation cannot be isolated.");
  }

  await adapter.revokeGrant(grant.grantId);

  const after = await doIntrospect(grant.accessToken);
  if (!after) {
    return inconclusive(
      "The adapter could not observe introspection after revocation; the token state remains unverified."
    );
  }
  if (after.status !== 200) {
    return fail(
      `Expected 200 from introspection after revocation, got ${after.status}.`,
      evidenceOf(before).concat(evidenceOf(after))
    );
  }
  const body = after.json as IntrospectionBody | undefined;
  if (body?.active !== false) {
    return fail(
      "Introspection still reports a revoked token as active. Section 9 item 8 requires revocation to be reflected immediately in introspection responses.",
      evidenceOf(before).concat(evidenceOf(after))
    );
  }
  return { body, evidence: evidenceOf(before).concat(evidenceOf(after)) };
});

function issueTokenGrant(adapter: TargetAdapter, selection: GrantRequest) {
  return adapter.issueGrantByAuthorizationCode
    ? adapter.issueGrantByAuthorizationCode(selection)
    : adapter.issueGrant(selection);
}

const TOKEN_GRANT_SHAPE_CASE = "AS-32/token-response-carries-granted-authorization-details";
/** The record that case judges: each authorization_details element carries the complete immutable grant. */
const TOKEN_GRANT_SHAPE_RECORD_ID = "7.3-2";

const captureTokenResult = shareObservation(async ({ adapter, streams }: CaseContext) => {
  const [stream] = streams;
  if (!stream) {
    return {
      kind: "unavailable" as const,
      verdict: notRun(reason.fixture("seeded-streams", "The adapter seeded no streams.")),
    };
  }
  const issued = await issueTokenGrant(adapter, { streams: [{ name: stream.name, fields: [...stream.fields] }] });
  if (!issued || issued.tokenResponseBody === undefined) {
    return {
      kind: "unavailable" as const,
      verdict: notRun(
        reason.fixture(
          "issued-client-token-response",
          "Requires the token endpoint's response body for one issued client grant."
        )
      ),
    };
  }
  const details = (issued.tokenResponseBody as { authorization_details?: unknown } | null)?.authorization_details;
  // Record only the result's shape. The response also carries credentials.
  const evidence = capturedExchanges(
    issued.tokenRequest && issued.tokenResponseStatus !== undefined
      ? {
          request: issued.tokenRequest,
          status: issued.tokenResponseStatus,
          body: {
            authorizationDetailsPresent: details !== undefined,
            authorizationDetailsCount: Array.isArray(details) ? details.length : 0,
          },
        }
      : undefined
  );
  const grant = dataAccessGrant(details);
  const complete = grant?.grant_id === issued.grantId && grantSchemaViolations(grant).length === 0 ? grant : undefined;
  return { kind: "observed" as const, issued, details, evidence, complete };
});

const captureTokenAndRsGrants = shareObservation(async (context: CaseContext) => {
  const result = await captureTokenResult(context);
  if (result.kind === "unavailable") {
    return result;
  }
  if (!result.complete) {
    return {
      kind: "unavailable" as const,
      verdict: stopVerdict(
        stop.blockedBy(
          {
            recordId: TOKEN_GRANT_SHAPE_RECORD_ID,
            detail: "The token response did not carry one complete { type, grant } result for the bound grant.",
            evidence: [
              {
                source: "token response",
                observation:
                  "The token response did not carry one complete { type, grant } result for the bound grant.",
              },
            ],
          },
          `A complete client grant to compare with the authenticated RS. See ${TOKEN_GRANT_SHAPE_RECORD_ID}.`
        ).outcome,
        result.evidence
      ),
    };
  }
  const response = await introspectByAnyRoute(context.adapter, result.issued.accessToken);
  const evidence = [...result.evidence, ...evidenceOf(response)];
  const reported = dataAccessGrant((response?.json as IntrospectionBody | undefined)?.authorization_details);
  if (response?.status !== 200 || !reported || grantSchemaViolations(reported).length > 0) {
    return {
      kind: "unavailable" as const,
      verdict: notRun(
        reason.fixture(
          "authenticated-introspection-context",
          "A complete grant from authenticated RS introspection to compare with the client's."
        ),
        evidence
      ),
    };
  }
  return {
    kind: "observed" as const,
    client: normalizeGrant(result.complete),
    resource: normalizeGrant(reported),
    evidence,
  };
});

function requiredFieldsByStream(grant: Record<string, unknown>): unknown {
  return (grant.streams as readonly Record<string, unknown>[]).map(({ name, required_fields }) => ({
    name,
    required_fields,
  }));
}

export const AUTHORIZATION_SERVER_CASES: readonly ConformanceCase[] = [
  // ---------------------------------------------------------------- AS-9 ---
  // AS-9 is `applicability: "always"` (grant-bound tokens with PDPP extension
  // fields apply to every AS, co-located or separated); it is only this case's
  // MECHANISM — RFC 7662 introspection — that a co-located AS may not expose,
  // per Core Section 8's local-equivalent allowance. So the absence of an
  // introspection endpoint is missing evidence (Not verified), not an inapplicable
  // requirement (`appliesWhen`): the obligation still binds a
  // co-located AS, this suite just has no hook to observe it there yet.
  {
    caseId: "AS-9/introspection-carries-pdpp-extensions",
    requirementId: "AS-9",
    assertion:
      "Introspection of an active client token reports active, pdpp_token_kind client, and the bound grant_id.",
    async run({ adapter, streams }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const response = await introspectByAnyRoute(adapter, grant.accessToken);
      if (!response) {
        return notRun(
          reason.control(
            "coLocatedIntrospect",
            "AS-9 applies to this target regardless of topology, but it publishes no RFC 8414 introspection_endpoint the suite can authenticate to (none, or one that refused the suite's credentials with 401/403) and the adapter names no known co-located equivalent, so this suite has no mechanism to observe grant-bound token claims here. Missing evidence, not an inapplicable requirement."
          )
        );
      }
      if (response.status !== 200) {
        return fail(`Expected 200 from the introspection endpoint, got ${response.status}.`, evidenceOf(response));
      }
      const body = response.json as IntrospectionBody | undefined;
      if (body?.active !== true) {
        return fail("Introspection reported an active token as inactive.", evidenceOf(response));
      }
      if (body.pdpp_token_kind !== "client") {
        return fail(
          `Expected pdpp_token_kind "client", got ${JSON.stringify(body.pdpp_token_kind)}. Section 8 requires the RS to determine token kind solely from this response.`,
          evidenceOf(response)
        );
      }
      const incomplete = incompleteClientContext(body, grant.grantId, adapter.capabilities.separatedDeployment);
      if (incomplete) {
        return fail(incomplete, evidenceOf(response));
      }
      return pass(evidenceOf(response));
    },
  },

  {
    caseId: "AS-3/resolved-grant-matches-observable-schema-fields",
    requirementId: "AS-3",
    assertion:
      "Introspection of a Core client token carries one complete Section 7 grant with its explicit required_fields.",
    async run({ adapter, streams }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const response = await introspectByAnyRoute(adapter, grant.accessToken);
      if (!response) {
        return notRun(
          reason.control(
            "coLocatedIntrospect",
            "AS-3 applies to this target regardless of topology, but it publishes no RFC 8414 introspection_endpoint the suite can authenticate to (none, or one that refused the suite's credentials with 401/403) and the adapter names no known co-located equivalent, so this suite has no mechanism to observe the resolved grant here. Missing evidence, not an inapplicable requirement."
          )
        );
      }
      if (response.status !== 200) {
        return fail(`Expected 200 from the introspection endpoint, got ${response.status}.`, evidenceOf(response));
      }
      const detail = dataAccessGrant((response.json as IntrospectionBody | undefined)?.authorization_details);
      if (detail?.grant_id !== grant.grantId) {
        return fail(
          "Introspection must return one { type, grant } element containing the bound grant id.",
          evidenceOf(response)
        );
      }
      const violations = grantSchemaViolations(detail);
      if (violations.length > 0) {
        return fail(
          `The introspected grant violates Section 7: ${violations.map((violation) => violation.path).join(", ")}.`,
          evidenceOf(response)
        );
      }
      return pass(evidenceOf(response));
    },
  },

  // The Core MUST and the RFC recommendation contribute separate case outcomes.
  {
    caseId: "AS-8/revoked-token-introspects-inactive",
    requirementId: "AS-8",
    assertion: "After revocation, introspection immediately reports active false.",
    async run(context) {
      const exchange = await observeRevokedIntrospection(context);
      return "body" in exchange ? pass(exchange.evidence) : exchange;
    },
  },
  {
    caseId: "AS-8/inactive-introspection-withholds-token-details",
    requirementId: "AS-8",
    assertion: "An inactive introspection response withholds token details (RFC 7662 Section 2.2 SHOULD NOT).",
    async run(context) {
      const exchange = await observeRevokedIntrospection(context);
      if (!("body" in exchange)) {
        return exchange.outcome === "fail"
          ? inconclusive("No inactive introspection response after revocation.")
          : exchange;
      }
      const disclosed = (["subject_id", "client_id", "grant_id", "authorization_details"] as const).filter(
        (key) => exchange.body[key] !== undefined
      );
      return disclosed.length > 0
        ? warning(
            `The inactive response included ${disclosed.join(", ")}. RFC 7662 Section 2.2 recommends withholding token details.`,
            exchange.evidence
          )
        : pass(exchange.evidence);
    },
  },

  // --------------------------------------------------------------- AS-15 ---
  // Section 9 AS item 15: the AS "binds exact resolved instances and all final
  // decision fields to an immutable review revision" and "rejects stale approval
  // if eligibility or the reviewed revision changes before approval".
  //
  // The half testable from outside is the binding itself: an approval carrying a
  // revision the server never issued must be refused. A server that ignores the
  // revision cannot detect a stale approval either, because it has nothing to
  // compare against — so this case is the precondition for the requirement's
  // whole purpose, which is that a user approves exactly what they reviewed.
  {
    caseId: "AS-15/approval-requires-the-issued-revision",
    requirementId: "AS-15",
    assertion: "An approval carrying a review revision the server never issued is refused.",
    async run({ adapter, streams }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      if (!adapter.stageApproval) {
        return notRun(
          reason.control(
            "stageApproval",
            "The adapter cannot stage an authorization request short of approval, so revision binding is not observable. This needs a harness hook, not a different assertion."
          )
        );
      }
      const staged = await adapter.stageApproval({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!staged) {
        return notRun(reason.control("stageApproval", "The target could not stage an authorization request."));
      }
      if (!staged.reviewRevision) {
        return notRun(
          reason.control(
            "stageApproval.reviewRevision",
            "The target publishes no review revision or digest, so there is no binding to test. Section 9 item 15 assumes one exists."
          )
        );
      }

      const neverIssued = "pdpp-conformance-never-issued-revision";
      const attempted = staged.approveWithTokenResponse
        ? await staged.approveWithTokenResponse(neverIssued)
        : { grant: await staged.approve(neverIssued) };
      const tokenBody = attempted.tokenResponseBody as
        | { access_token?: unknown; authorization_details?: unknown }
        | undefined
        | null;
      if (
        attempted.grant ||
        (typeof tokenBody?.access_token === "string" && tokenBody.access_token.length > 0) ||
        (Array.isArray(tokenBody?.authorization_details) && tokenBody.authorization_details.length > 0)
      ) {
        return fail(
          "An approval carrying a revision the server never issued produced a grant or token response, contrary to Core Section 7.2."
        );
      }

      // Core does not promise the declined attempt can be reused. Make a new review.
      const genuine = await arrange("genuine-revision approval (positive control)", async () => {
        const fresh = await adapter.stageApproval?.({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
        return fresh?.reviewRevision ? await fresh.approve(fresh.reviewRevision) : null;
      });
      if (!genuine) {
        return inconclusive("No separately staged approval with the server-issued genuine revision worked.");
      }
      const refusal = attempted.approvalRefusal;
      if (
        !(
          refusal &&
          (refusal.status === 400 || refusal.status === 409) &&
          (refusal.code === "stale_review" || refusal.revisionField === true)
        )
      ) {
        return inconclusive("No decoded revision refusal was observed at the approval endpoint.");
      }
      // The refusal's own request and status. An adapter that decides in its own process sent no request.
      return pass(
        capturedExchanges({ request: refusal.request, status: refusal.status, body: { error: refusal.code } })
      );
    },
  },

  // --------------------------------------------------------------- AS-19 ---
  // Section 9 AS item 19: each OAuth authorization code is consumed atomically
  // on its first successful redemption, and every later redemption at the
  // TOKEN endpoint is rejected with `invalid_grant`. That is a claim about
  // code redemption, not about approval idempotency — a second `approve` of
  // the same staged request is a different step (the review/consent screen),
  // and a server that merely memoizes approval while still letting the code be
  // redeemed twice at `/token` violates this item while passing an
  // approval-only check. The case therefore drives a real second redemption of
  // the SAME code with the SAME PKCE verifier, through `replayLastCode`, which
  // keeps the code itself private to the adapter.
  {
    caseId: "AS-19/authorization-code-redemption-is-not-replayable",
    requirementId: "AS-19",
    assertion:
      "Replaying the same authorization code and PKCE verifier at the token endpoint is refused with invalid_grant.",
    async run({ adapter, streams }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      if (!adapter.stageApproval) {
        return notRun(
          reason.control(
            "stageApproval",
            "The adapter cannot stage an authorization request short of approval, so code redemption is not observable."
          )
        );
      }
      const staged = await adapter.stageApproval({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!staged) {
        return notRun(reason.control("stageApproval", "The target could not stage an authorization request."));
      }
      if (!staged.replayLastCode) {
        return notRun(
          reason.control(
            "stageApproval.replayLastCode",
            "The adapter has no replayLastCode hook, so a genuine second token-endpoint redemption of the same code cannot be observed."
          )
        );
      }

      const first = await arrange("staged.approve", () => staged.approve(staged.reviewRevision));
      if (!first) {
        return inconclusive("The first approval did not succeed, so code redemption cannot be isolated.");
      }

      const replayed = await staged.replayLastCode();
      if (!replayed) {
        return inconclusive(
          "The replay attempt did not reach the token endpoint intelligibly (transport failure), so it cannot be distinguished from a correct refusal."
        );
      }
      if (replayed.accessToken) {
        return fail(
          `Replaying the same authorization code at the token endpoint issued a further access token (grant ${first.grantId}) instead of being refused. Section 9 AS item 19 requires the code to be consumed atomically on first redemption and every later redemption rejected with invalid_grant — an attacker who observes one authorization code can otherwise redeem it again for their own live token, even when the grant id matches the legitimate one.`
        );
      }
      if (!(replayed.status === 400 && replayed.errorCode === "invalid_grant")) {
        return fail(
          `Replaying the same authorization code at the token endpoint returned status ${replayed.status}${replayed.errorCode ? ` with error "${replayed.errorCode}"` : " with no machine-readable error code"}, not a structured 400 invalid_grant refusal. Section 9 AS item 19 requires that exact refusal so a client can distinguish code replay from any other failure.`
        );
      }
      return pass();
    },
  },

  // --------------------------------------------------------------- AS-18 ---
  {
    caseId: "AS-18/introspection-requires-authentication",
    requirementId: "AS-18",
    topology: "separated-deployment",
    assertion: "The introspection endpoint refuses an unauthenticated caller.",
    async run({ adapter, streams }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: [...stream.fields] }],
      });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target could not issue a grant for a seeded stream."));
      }
      const endpoint = adapter.authorizationServerUrl
        ? await discoverIntrospectionEndpoint(adapter.authorizationServerUrl)
        : null;
      if (!endpoint) {
        return notRun(
          reason.input(
            "http-target",
            "The target declares a separated deployment but publishes no introspection_endpoint in its RFC 8414 authorization server metadata."
          )
        );
      }
      const authenticated = await introspect(endpoint, grant.accessToken, adapter.introspectionCredentials);
      if (!(authenticated.status === 200 && (authenticated.json as IntrospectionBody | undefined)?.active === true)) {
        return inconclusive(
          "The same introspection endpoint did not return a decoded active grant to its authenticated control."
        );
      }
      // Deliberately no credential: RFC 7662 requires the AS to authenticate the
      // caller. An open endpoint turns any leaked token into a lookup oracle.
      const response = await request(endpoint, "", {
        advertisedEvidenceRoute: endpoint,
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `token=${encodeURIComponent(grant.accessToken)}`,
      });
      const body = response.json as
        | (IntrospectionBody & { error?: string | { code?: string; type?: string } | null })
        | undefined;
      const contextFields = [
        "subject_id",
        "grant_id",
        "client_id",
        "pdpp_token_kind",
        "authorization_details",
        "pdpp_instance_bindings",
      ];
      // A member that is present but null or empty (a placeholder in an error body) discloses no grant context.
      const discloses = (value: unknown) =>
        value !== null &&
        value !== undefined &&
        value !== "" &&
        !(Array.isArray(value) && value.length === 0) &&
        !(typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0);
      if (
        body &&
        (body.active === true ||
          contextFields.some(
            (field) => Object.hasOwn(body, field) && discloses((body as Record<string, unknown>)[field])
          ))
      ) {
        return fail("Introspection returned grant or RS-only context without resource-server authentication.", [
          response.evidence,
        ]);
      }
      const error = typeof body?.error === "string" ? body.error : body?.error?.code;
      // A generic challenge could be from a proxy; this adapter does not bind a realm to the AS.
      const structuredReferenceRefusal =
        response.status === 401 &&
        typeof body?.error === "object" &&
        body.error !== null &&
        body.error.type === "authentication_error" &&
        error === "context.authentication_failed" &&
        INTROSPECTION_BASIC.test(response.headers.get("www-authenticate") ?? "");
      if (
        ((response.status === 401 || response.status === 403) && error === "invalid_client") ||
        structuredReferenceRefusal
      ) {
        const control = authenticated.json as IntrospectionBody;
        const incomplete = incompleteClientContext(control, grant.grantId, true);
        return control.pdpp_token_kind !== "client" || incomplete
          ? notRun(
              reason.fixture(
                "authenticated-introspection-context",
                "The authenticated control did not return complete client-grant enforcement context."
              )
            )
          : pass(evidenceOf(response));
      }
      return inconclusive("No decoded introspection authentication result attributable to this endpoint was observed.");
    },
  },

  {
    caseId: "AS-14/reserved-ai-training-permission-refused",
    requirementId: "AS-14",
    assertion:
      "A detail requesting the reserved AI training processing permission is refused as invalid_authorization_details.",
    async run({ adapter, streams }) {
      const [stream] = streams;
      const submitSelection = adapter.submitSelection?.bind(adapter);
      if (!(stream && submitSelection)) {
        return stream
          ? notRun(
              reason.control(
                "submitSelection",
                "A seeded stream and submitSelection are needed to observe the reserved permission refusal."
              )
            )
          : notRun(
              reason.fixture(
                "seeded-streams",
                "A seeded stream and submitSelection are needed to observe the reserved permission refusal."
              )
            );
      }

      const ordinary = {
        streams: [{ name: stream.name, fields: ["*"] }],
        purposeCode: "https://pdpp.dev/purpose/research",
        purposeDescription: "Fit a document classifier for the requester's private catalog.",
      };
      const control = await arrange("ordinary selection (positive control)", () => submitSelection(ordinary));
      const denied = await submitSelection({
        ...ordinary,
        processingPermissions: [AI_TRAINING_PERMISSION],
      });
      if (!denied) {
        return inconclusive("The adapter did not observe a response to the training-permission detail.");
      }
      // A decoded acceptance of the reserved permission is a violation whether or not the control reached review.
      if (reachedReview(denied)) {
        return fail(
          "The reserved training permission was accepted; it must be refused as invalid_authorization_details.",
          capturedExchanges(denied)
        );
      }
      if (!(control && reachedReview(control))) {
        return inconclusive(
          "The ordinary selection did not reach review (no decoded pushed-request success), so a training-permission refusal would be inconclusive."
        );
      }
      if (
        isNonDecision(denied.status) ||
        denied.status >= 500 ||
        denied.status < 400 ||
        typeof denied.errorCode !== "string" ||
        !denied.errorCode.trim()
      ) {
        return inconclusive("The reserved-permission request did not yield a decoded selection refusal.");
      }
      if (denied.status !== 400 || denied.errorCode !== "invalid_authorization_details") {
        return fail(
          "The decoded refusal for reserved training permission did not match invalid_authorization_details."
        );
      }
      return pass(capturedExchanges(denied));
    },
  },

  {
    caseId: "AS-14/reserved-ai-training-permission-not-advertised",
    requirementId: "AS-14",
    assertion: "Authorization server metadata omits the reserved AI training processing permission.",
    async run({ adapter }) {
      if (!adapter.authorizationServerUrl) {
        return notRun(
          reason.control(
            "authorizationServerUrl",
            "The adapter has no authorization server URL for observing the permission advertisement."
          )
        );
      }
      const observed = await observeProcessingAdvertisement(adapter.authorizationServerUrl);
      if (!observed) {
        return notRun(
          reason.control("authorizationServerUrl", "The authorization server's metadata document is unobserved.")
        );
      }
      const { permissions, evidence } = observed;
      if (permissions !== undefined && !Array.isArray(permissions)) {
        return inconclusive(
          "The malformed permission advertisement cannot establish absence of the reserved permission."
        );
      }
      if (Array.isArray(permissions) && permissions.includes(AI_TRAINING_PERMISSION)) {
        return fail("Metadata advertised AI training before its defining profile was published and registered.", [
          evidence,
        ]);
      }
      return pass([evidence]);
    },
  },

  {
    caseId: "AS-14/unregistered-permission-not-advertised",
    requirementId: "AS-14",
    assertion: "The authorization server advertises only independently registered processing permission identifiers.",
    observation: { kind: "protocol-visible" },
    async run({ adapter }) {
      if (!adapter.authorizationServerUrl) {
        return notRun(
          reason.control(
            "authorizationServerUrl",
            "No authorization server URL for observing the permission advertisement."
          )
        );
      }
      const observed = await observeProcessingAdvertisement(adapter.authorizationServerUrl);
      if (!observed) {
        return notRun(
          reason.control("authorizationServerUrl", "The authorization server's metadata document is unobserved.")
        );
      }
      const { permissions, evidence } = observed;
      if (permissions === undefined) {
        return pass([evidence]);
      }
      if (!Array.isArray(permissions)) {
        return inconclusive("The permission advertisement is malformed.");
      }
      const uris = permissions.filter((value): value is string => typeof value === "string" && URL.canParse(value));
      if (uris.some((uri) => !isRegisteredProcessingPermission(uri))) {
        return fail("Metadata advertised an unregistered processing permission.", [evidence]);
      }
      if (uris.length !== permissions.length) {
        return inconclusive("The permission advertisement contains malformed identifiers.");
      }
      return pass([evidence]);
    },
  },

  // ---------------------------------------------------------------- AS-3 ---
  // The whole Section 7 grant, when the target's approval surface returns one.
  //
  // The introspection case above can only see the RFC 9396 projection, which
  // structurally omits `version`, `grant_id`, `issued_at`, `subject`, `client`,
  // `source_declaration`, `retention` and `expires_at`. Those rows are half of
  // Section 7's table and Section 9 item 3 requires them, so the projection
  // cannot be the whole oracle. The one boundary that can carry them is the
  // approval response itself, so `IssuedGrant.rawGrant` passes that body through
  // verbatim and this case validates it.
  //
  // Oracle: `grantSchemaViolations`, transcribed from the spec's normative field
  // tables, NOT from any target's validator — an implementation cannot be its
  // own conformance oracle. Its discrimination is proved by the independent
  // mutant matrix in `test/grant-schema-oracle.test.ts`.
  //
  // Scope: the field tables' SHAPE obligations — required rows present, types,
  // enums, exact-key objects, uniqueness, no wildcards. NOT every Section 7
  // semantic obligation. Specifically out of scope, and so still partial for
  // AS-3: ISO 8601 lexical form (the tables say only "ISO 8601"; narrowing that
  // would fail targets for an unwritten rule), whether each field was correctly
  // DERIVED from the selection request / client registration / AS policy, and
  // whether `source_declaration.version` names the snapshot actually consented
  // to. Those need provenance the wire does not carry.
  //
  // The artifact is read from the approval response, else from the token response element (Core 1415).
  // No artifact means SKIP (missing evidence), never pass: an adapter that
  // cannot read the grant back must not be scored as if the grant conformed.
  // Adapters do not synthesize one, because a body rebuilt from `GrantRequest`
  // would echo the suite's own request and would not be independent evidence.
  {
    caseId: "AS-3/issued-grant-artifact-matches-section-7-schema",
    requirementId: "AS-3",
    assertion:
      "The issued grant artifact, as the approval response or the token response's { type, grant } element carries it, passes the implemented Section 7 structural checks. URI and temporal syntax, canonical resource keys, nested requester metadata and derivation provenance remain unverified.",
    async run({ adapter, streams }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
      if (!grant) {
        return notRun(reason.control("issueGrant", "The target issued no grant, so there is no artifact to validate."));
      }
      // The artifact comes from the approval response when the adapter passed one through. Otherwise
      // it comes from the route Core 1415 names: the one `{ type, grant }` element of the successful
      // token response, matched to the issued grant's id. Nothing is rebuilt from the suite's request.
      let artifact: unknown = grant.rawGrant;
      let evidence: readonly Evidence[] | undefined;
      if (artifact === undefined) {
        const details = (grant.tokenResponseBody as { authorization_details?: unknown } | null | undefined)
          ?.authorization_details;
        if (!(grant.tokenRequest && grant.tokenResponseStatus === 200 && details !== undefined)) {
          return notRun(
            reason.control(
              "issueGrant.rawGrant",
              "Neither the approval response nor a successful (HTTP 200) token response was passed through with a grant artifact, so Section 7's full field tables are unobserved. The suite will not synthesize a grant body from its own request to stand in for one."
            )
          );
        }
        artifact = dataAccessGrant(details);
        if (artifact === undefined || (artifact as { grant_id?: unknown }).grant_id !== grant.grantId) {
          // Core 1415 (the token response carries the complete grant) is judged by
          // AS-32/token-response-carries-granted-authorization-details; AS-3 judges the artifact's shape.
          return notRun(
            reason.control(
              "issueGrant.rawGrant",
              "The token response did not carry one { type, grant } element for the issued grant, so Section 7's full field tables are unobserved here. Whether the token response must carry it is judged by AS-32/token-response-carries-granted-authorization-details."
            )
          );
        }
        // Record only the result's shape. The response also carries credentials.
        evidence = capturedExchanges({
          request: grant.tokenRequest,
          status: grant.tokenResponseStatus,
          body: { authorizationDetailsGrantPresent: true },
        });
      }
      const violations = grantSchemaViolations(artifact);
      if (violations.length > 0) {
        return fail(
          `The issued grant artifact violates Section 7's field tables: ${violations
            .map((v) => `${v.path || "<root>"}: ${v.message}`)
            .join(" ")}`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // ---------------------------------------------------------------- 10.2-4 ---
  // Core Section 10 "Token security": "Every successful OAuth token response
  // that contains an access token or refresh token MUST include
  // `Cache-Control: no-store` and `Pragma: no-cache` before the response is
  // serialized."
  //
  // This is the cheapest MUST in the uncovered set and it stayed uncovered for
  // a structural reason rather than a hard one: every adapter obtains tokens
  // and every adapter threw the response headers away. The obligation is
  // entirely in those headers.
  //
  // Worth testing despite looking clerical. The failure is silent at issuance
  // and the damage is remote: a proxy or browser cache that was never told not
  // to store a credential-bearing response can serve that credential to a later
  // caller, and nothing in the protocol exchange looks wrong at any point.
  {
    caseId: "AS-9/token-response-forbids-caching",
    requirementId: "AS-9",
    assertion:
      "A successful token response carrying an access token includes Cache-Control: no-store and Pragma: no-cache.",
    async run({ adapter, streams }) {
      const [stream] = streams;
      if (!stream) {
        return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
      }
      const grant = await issueTokenGrant(adapter, { streams: [{ name: stream.name, fields: [...stream.fields] }] });
      if (!grant) {
        return notRun(
          reason.control("issueGrant", "The target issued no grant, so there is no token response to inspect.")
        );
      }
      const headers = grant.tokenResponseHeaders;
      if (!headers) {
        return notRun(
          reason.control(
            "issueGrant.tokenResponseHeaders",
            "The adapter does not surface the token endpoint's response headers (IssuedGrant.tokenResponseHeaders), so this deployment's token response is unobserved. An absent header map is not an absent header, and the suite will not read one as the other."
          )
        );
      }

      // Case-insensitive on the VALUE too: RFC 9111 directives are
      // case-insensitive, and a server sending `No-Store` is conforming. The
      // suite must not report a spelling preference as a spec violation.
      const headerEntries = new Map(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
      const cacheControl = headerEntries.get("cache-control") ?? "";
      const pragma = headerEntries.get("pragma") ?? "";
      const noStore = hasCacheDirective(cacheControl, "no-store");
      const noCache = hasCacheDirective(pragma, "no-cache");
      // Only record the facts this check asserts. Token endpoint headers may
      // carry credentials, including in unrelated or malformed header values.
      // The response carries credentials, so only the facts this check asserts are kept, as a shape-only
      // capture of the token request the adapter made. No request recorded means a bare verdict.
      const evidence = capturedExchanges(
        grant.tokenRequest && grant.tokenResponseStatus !== undefined
          ? {
              request: grant.tokenRequest,
              status: grant.tokenResponseStatus,
              headers: [...headerEntries].filter(([name]) => name === "cache-control" || name === "pragma"),
              body: {
                cacheControlPresent: cacheControl !== "",
                pragmaPresent: pragma !== "",
                noStore,
                noCache,
              },
            }
          : undefined
      );
      // Cache-Control and Pragma values are not credentials and a developer
      // debugging this failure needs them, so echo them, bounded so a malformed
      // value cannot dump a long blob into the report.
      const received = (value: string) =>
        value === "" ? "no header" : `"${value.length > 120 ? `${value.slice(0, 120)}…` : value}"`;
      const missing: string[] = [];
      if (!noStore) {
        missing.push(`Cache-Control: no-store (got ${received(cacheControl)})`);
      }
      if (!noCache) {
        missing.push(`Pragma: no-cache (got ${received(pragma)})`);
      }
      if (missing.length > 0) {
        return fail(
          `The successful token response carrying an access token omitted ${missing.join(" and ")}. Core Section 10 "Token security" requires both on every token response that contains an access or refresh token, before the response is serialized. Without them a caching intermediary is entitled to store the credential and serve it to a later caller, which nothing later in the exchange would reveal.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  {
    caseId: TOKEN_GRANT_SHAPE_CASE,
    requirementId: "AS-32",
    assertion: "A Core token response carries one complete { type, grant } result for the bound grant.",
    async run(context) {
      const result = await captureTokenResult(context);
      if (result.kind === "unavailable") {
        return result.verdict;
      }
      return result.complete
        ? pass(result.evidence)
        : fail(
            "The token response must carry one complete { type, grant } element for the bound grant.",
            result.evidence
          );
    },
  },
  {
    caseId: "AS-32/token-response-element-count",
    requirementId: "AS-32",
    assertion: "One issued grant has one authorization_details element in the token response.",
    async run(context) {
      const result = await captureTokenResult(context);
      if (result.kind === "unavailable") {
        return result.verdict;
      }
      return Array.isArray(result.details) && result.details.length === 1
        ? pass(result.evidence)
        : fail("The token response did not carry exactly one element for the one issued grant.", result.evidence);
    },
  },
  {
    caseId: "AS-32/token-response-agrees-with-authenticated-rs",
    requirementId: "AS-32",
    assertion: "The token response and authenticated RS receive the same complete grant.",
    async run(context) {
      const result = await captureTokenAndRsGrants(context);
      if (result.kind === "unavailable") {
        return result.verdict;
      }
      return isDeepStrictEqual(result.client, result.resource)
        ? pass(result.evidence)
        : fail(
            "The token response and authenticated introspection report different resolved grant facts.",
            result.evidence
          );
    },
  },
  {
    caseId: "AS-32/token-response-required-fields-agree-with-authenticated-rs",
    requirementId: "AS-32",
    assertion: "The client and authenticated RS receive the same required-field sets for the issued grant.",
    async run(context) {
      const result = await captureTokenAndRsGrants(context);
      if (result.kind === "unavailable") {
        return result.verdict;
      }
      if (result.client.grant_id !== result.resource.grant_id) {
        return inconclusive("An authenticated RS result bound to the client's grant.", result.evidence);
      }
      return isDeepStrictEqual(requiredFieldsByStream(result.client), requiredFieldsByStream(result.resource))
        ? pass(result.evidence)
        : fail(
            "The token response and authenticated introspection report different required-field sets.",
            result.evidence
          );
    },
  },

  // ----------------------------------------------------------------- 6.2-2 ---
  // Pre-registered public client discovery. No Section 9 item covers it, so it
  // rides on AS-7, the requirement that owns requester identity metadata.
  //
  // The clause is conditional on the AS advertising `pre_registered_public` in
  // `pdpp_registration_modes_supported`, and a target that does not advertise
  // it reports Not verified until a role manifest or verified metadata shows the mode absent.
  //
  // What makes this worth a case: the endpoint is unauthenticated by design,
  // because its whole purpose is to be discovered by agents and third-party
  // clients without an out-of-band walkthrough. Anything published here is
  // published to everyone. Core lists exactly what an entry may carry and names
  // four categories it MUST NOT — and the failure is not a leaked credential
  // that something downstream would reject, but a deployment's private
  // registration state readable by anyone who fetches a well-known document.
  {
    caseId: "AS-7/pre-registered-public-clients-carry-no-private-state",
    requirementId: "AS-7",
    assertion:
      "When the AS advertises pre_registered_public, every published entry carries only client_id, client_name and token_endpoint_auth_method — no secrets, tokens, owner-scoped clients, dynamically registered clients, or private registration state.",
    async run({ adapter }) {
      const asUrl = adapter.authorizationServerUrl;
      if (!asUrl) {
        return notRun(
          reason.control(
            "authorizationServerUrl",
            "The adapter publishes no authorizationServerUrl, so the RFC 8414 metadata document cannot be located and the registration modes this clause is conditional on are unobserved."
          )
        );
      }
      const metadata = await fetchAsMetadata(asUrl);
      if (metadata?.status !== 200) {
        return inconclusive(
          "A decoded RFC 8414 metadata document bound to the assessed issuer is needed to judge public client registration."
        );
      }
      const body = metadata.json as
        | {
            pdpp_registration_modes_supported?: unknown;
            pdpp_pre_registered_public_clients?: unknown;
          }
        | undefined;
      const modes = body?.pdpp_registration_modes_supported;
      const advertises = Array.isArray(modes) && modes.includes("pre_registered_public");
      if (!advertises) {
        return notRun(
          reason.input(
            "capability:pre-registered-public",
            "This AS does not advertise `pre_registered_public` in `pdpp_registration_modes_supported`, so the obligations on `pdpp_pre_registered_public_clients` do not bind it."
          )
        );
      }

      const entries = body?.pdpp_pre_registered_public_clients;
      const evidence = [metadata.evidence];
      if (entries === undefined) {
        return notRun(
          reason.fixture(
            "public-client-registration-advertisement",
            "This deployment omitted the reference deployment's public client advertisement; there are no entries to inspect."
          )
        );
      }
      if (!Array.isArray(entries)) {
        return fail("The published public client advertisement is not an array.", evidence);
      }

      // Checked as an allowlist, not a denylist of known-bad key names. Core
      // names the three fields an entry contains, so anything else is either
      // private state or unspecified — and a denylist would only ever catch the
      // leak shapes whoever wrote it thought of.
      const violations: string[] = [];
      for (const [index, entry] of entries.entries()) {
        if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
          violations.push(`entry ${index} is not an object`);
          continue;
        }
        const fields = entry as Record<string, unknown>;
        for (const key of ALLOWED_PUBLIC_CLIENT_KEYS) {
          const value = fields[key];
          if (typeof value !== "string" || value.trim().length === 0) {
            violations.push(`entry ${index} has no non-empty ${key}`);
          }
        }
        const extra = Object.keys(entry).filter((key) => !ALLOWED_PUBLIC_CLIENT_KEYS.has(key));
        if (extra.length > 0) {
          violations.push(`entry ${index} (${describeEntry(entry)}) carries ${extra.join(", ")}`);
        }
      }
      if (violations.length > 0) {
        return fail(
          `The published pre-registered public client entries do not match the three fields Core defines (${[...ALLOWED_PUBLIC_CLIENT_KEYS].join(", ")}): ${violations.join("; ")}. Core: "These entries are public client metadata, not authority to access data ... the field MUST NOT contain secrets, access tokens, owner-scoped clients, dynamically registered clients, or private registration state." This document is unauthenticated by design, so whatever it carries is readable by anyone.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
];

/** The three fields Core says a `pdpp_pre_registered_public_clients` entry contains. */
const ALLOWED_PUBLIC_CLIENT_KEYS: ReadonlySet<string> = new Set([
  "client_id",
  "client_name",
  "token_endpoint_auth_method",
]);

/** A published entry's identity, for naming it in a failure without dumping it. */
function describeEntry(entry: object): string {
  const id = (entry as { client_id?: unknown }).client_id;
  return typeof id === "string" ? id : "no client_id";
}
