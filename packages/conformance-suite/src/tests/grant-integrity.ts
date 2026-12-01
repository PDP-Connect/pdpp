// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the authorization server FREEZES into a grant, and what it does with the
// credentials that grant issues.
//
// The unifying idea: a grant is a frozen artifact, not a live query. Everything
// convenient about a selection request — a wildcard field list, a wildcard stream, an
// implied instance — has to be resolved before issuance, because after issuance
// there is no one left to ask. A grant that still contains "whatever the
// declaration says" silently widens when the declaration changes, and the owner
// approved the narrower thing.

import type { IssuedGrant, RefreshableGrant, RefreshRefusal } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { requestCore } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, pass, skip } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { dataAccessGrant, introspectByAnyRoute } from "./authorization-server.ts";
import { pollResourceServerRefusal, REVOCATION_TIMING } from "./grant-lifecycle.ts";
import { object } from "./record-wire.ts";

const isGrant = (value: RefreshableGrant | RefreshRefusal): value is RefreshableGrant => "refreshToken" in value;

/**
 * Evidence for a resolved grant the adapter read rather than an HTTP exchange
 * the harness captured. Shaped the same so a reader does not have to care which.
 */
function resolvedGrantEvidence(
  streams: unknown,
  step = "stageApproval",
  permittedFields?: readonly string[]
): Evidence {
  return {
    request: { method: "POST", url: `${step}: stream requested with wildcard fields`, headers: {} },
    response: { status: 200, headers: {}, body: JSON.stringify({ streams, permittedFields }) },
  };
}

function wildcardFieldMismatch(surface: string, actual: unknown, expected: readonly string[]): string | undefined {
  const fields = Array.isArray(actual) ? actual : [];
  const missing = expected.filter((field) => !fields.includes(field));
  const extra = fields.filter((field) => !expected.includes(field));
  if (!(missing.length || extra.length)) {
    return;
  }
  return `The ${surface} wildcard expansion differs from the permitted fields in the retained declaration. Missing: ${JSON.stringify(missing)}. Unexpected: ${JSON.stringify(extra)}.`;
}

function frozenWildcardMismatch(
  artifact: unknown,
  surface: string,
  streamName: string,
  expected: readonly string[],
  evidence: Evidence[]
): string | undefined {
  const streams = object(artifact)?.streams;
  const rows = Array.isArray(streams) ? streams.map(object).filter((row) => row?.name === streamName) : [];
  evidence.push(
    resolvedGrantEvidence(
      rows.map((row) => ({ name: row?.name, fields: row?.fields })),
      surface
    )
  );
  if (rows.length !== 1) {
    return `The ${surface} has ${rows.length} rows for "${streamName}". Section 7's grant fields require one.`;
  }
  return wildcardFieldMismatch(surface, rows[0]?.fields, expected);
}

function oauthWildcardMismatch(
  issued: IssuedGrant,
  streamName: string,
  expected: readonly string[],
  evidence: Evidence[]
): string | undefined {
  if (issued.tokenResponseBody === undefined) {
    return;
  }
  const surface = "issued grant in the OAuth token response (§7.3)";
  const details = object(issued.tokenResponseBody)?.authorization_details;
  const tokenGrant = dataAccessGrant(details);
  if (tokenGrant?.grant_id === issued.grantId) {
    return frozenWildcardMismatch(tokenGrant, surface, streamName, expected, evidence);
  }
  evidence.push(
    resolvedGrantEvidence({ authorizationDetailsCount: Array.isArray(details) ? details.length : 0 }, surface)
  );
  return "The OAuth token response (§7.3) must carry one data-access result for the issued grant.";
}

/**
 * What an introspection answer shows about the family-linked token, for the AS
 * half of revocation (Core Section 9 AS item 8). Only `inactive` demonstrates it.
 */
type IntrospectionObservation =
  | { readonly kind: "inactive"; readonly evidence: Evidence }
  | { readonly kind: "violation"; readonly detail: string; readonly evidence: Evidence }
  | { readonly kind: "unobserved"; readonly reason: string };

/**
 * Classify an introspection answer. Only a 200 answers about the token, and its
 * body must carry `active` as a JSON boolean (RFC 7662 Section 2.2 makes it
 * REQUIRED), so a body without one is a violation, not a missing answer. Any other
 * status (no route, refused suite credentials, a transient error) is no answer.
 */
function observeIntrospection(response: PdppResponse | null | undefined): IntrospectionObservation {
  if (!response) {
    return { kind: "unobserved", reason: "no usable introspection route was found" };
  }
  if (response.status !== 200) {
    return { kind: "unobserved", reason: `the endpoint answered ${response.status}` };
  }
  const active = (response.json as { active?: unknown } | null | undefined)?.active;
  if (typeof active !== "boolean") {
    return {
      kind: "violation",
      detail:
        "After refresh-token reuse was detected, introspection answered 200 with a body that does not carry `active` as a JSON boolean. RFC 7662 Section 2.2 requires that member, so the AS did not answer as an introspection endpoint and family revocation is not shown.",
      evidence: response.evidence,
    };
  }
  if (active) {
    return {
      kind: "violation",
      detail:
        "After refresh-token reuse was detected, introspection still reported a family-linked access token active. Core requires introspection to report every family-linked access token inactive.",
      evidence: response.evidence,
    };
  }
  return { kind: "inactive", evidence: response.evidence };
}

export const GRANT_INTEGRITY_CASES: readonly ConformanceCase[] = [
  // ----------------------------------------------------------------- AS-4 ---
  // Section 9 AS item 4: expand request-time conveniences into explicit stream
  // names, fields, instance handles and frozen time constraints BEFORE issuing.
  //
  // The explicit wildcard requests all permitted fields. Review must resolve it
  // into concrete names to prevent future schema additions from widening the grant.
  {
    caseId: "AS-4/wildcard-fields-expanded-before-issuance",
    requirementId: "AS-4",
    assertion: 'With no owner narrowing, fields ["*"] expands to every permitted field in review and issuance.',
    async run({ adapter, streams }) {
      const seeded = streams.find((stream) => stream.expectedUnnarrowedWildcardFields?.length);
      const expected = seeded?.expectedUnnarrowedWildcardFields;
      if (!(seeded && expected)) {
        return skip("No independently known permitted field set for an unnarrowed wildcard request.");
      }
      if (!adapter.stageApproval) {
        return skip("The adapter has no stageApproval hook, so the resolved grant cannot be read before approval.");
      }
      const staged = await adapter.stageApproval({ streams: [{ name: seeded.name, fields: ["*"] }] });
      if (!staged) {
        return skip("The target refused to stage a selection request requesting wildcard fields.");
      }

      const reviewed = await adapter.reviewedStreams?.(staged.handle);
      if (!reviewed) {
        return skip(
          "The adapter cannot read the reviewed grant for a staged request, so field expansion is not observable."
        );
      }
      const evidence = [resolvedGrantEvidence(reviewed, "stageApproval", expected)];
      const reviewFields = reviewed.find((stream) => stream.name === seeded.name)?.fields;
      const reviewMismatch = wildcardFieldMismatch("owner review", reviewFields, expected);
      if (reviewMismatch) {
        return fail(reviewMismatch, evidence);
      }

      const issued = await arrange("approve wildcard selection", () => staged.approve(staged.reviewRevision));
      if (!issued) {
        return {
          outcome: "skip",
          detail: "Approval yielded no issued grant for the reviewed wildcard selection.",
          evidence,
        };
      }

      const approvalMismatch =
        issued.rawGrant === undefined
          ? undefined
          : frozenWildcardMismatch(issued.rawGrant, "issued grant from approval", seeded.name, expected, evidence);
      const oauthMismatch = oauthWildcardMismatch(issued, seeded.name, expected, evidence);
      const mismatches = [approvalMismatch, oauthMismatch].filter(Boolean);
      if (mismatches.length > 0) {
        return fail(mismatches.join(" "), evidence);
      }

      // The captured token body establishes OAuth issuance for older adapters.
      // A raw grant by itself does not identify the binding.
      const issuanceObserved =
        staged.issuanceBinding === "non-oauth" ? issued.rawGrant !== undefined : issued.tokenResponseBody !== undefined;
      if (!issuanceObserved) {
        return {
          outcome: "skip",
          detail:
            "The issuance artifact required for this approval's binding was unavailable or the binding was unidentified.",
          evidence,
        };
      }
      return pass(evidence);
    },
  },

  // ----------------------------------------------------------------- AS-4 ---
  // This case expands the wildcard stream name.
  //
  // Oracle is `reviewedStreams`, which reads the target's own resolved review
  // body (`review.data.streams`). That matters: `IssuedGrant.streams` is built
  // by mapping the suite's own `GrantRequest`, so a wildcard asserted against it
  // would survive by construction and the case would pass or fail on adapter
  // bookkeeping rather than target behaviour. The review body is the target's
  // output, so a literal `"*"` appearing there is the target's doing.
  //
  // A staged wildcard must resolve into concrete declared streams.
  // An arrangement that cannot reach review leaves the expansion unobserved.
  {
    caseId: "AS-4/wildcard-stream-name-expanded-before-issuance",
    requirementId: "AS-4",
    assertion:
      'A selection request naming the wildcard stream "*" is resolved into concrete declared stream names before the grant is reviewed.',
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return skip("No seeded stream to compare an expansion against.");
      }
      if (!adapter.stageApproval) {
        return skip("The adapter has no stageApproval hook, so the resolved grant cannot be read before approval.");
      }
      const staged = await adapter.stageApproval({ streams: [{ name: "*", fields: ["*"] }] });
      if (!staged) {
        return skip("The target did not stage the wildcard-stream request, so review expansion was unobserved.");
      }

      const reviewed = await adapter.reviewedStreams?.(staged.handle);
      if (!reviewed) {
        return skip(
          "The adapter cannot read the reviewed grant for a staged request, so wildcard expansion is not observable."
        );
      }
      const literal = reviewed.filter((entry) => !streams.some((stream) => stream.name === entry.name));
      if (literal.length > 0) {
        return fail(
          `The reviewed grant still names ${literal.map((s) => `"${s.name}"`).join(", ")}. Section 9 AS item 4 requires wildcards to expand to names in the retained declaration before issuance.`,
          [resolvedGrantEvidence(reviewed)]
        );
      }
      if (reviewed.length === 0) {
        return fail(
          "The target staged a wildcard stream request and then reviewed a grant naming no streams at all, so the wildcard resolved to nothing rather than to the declared streams.",
          [resolvedGrantEvidence(reviewed)]
        );
      }
      return pass([resolvedGrantEvidence(reviewed)]);
    },
  },

  // ---------------------------------------------------------------- AS-20 ---
  // Section 9 AS item 20 and Core "Token security": refresh tokens rotate by
  // family, and reuse of a superseded token revokes the family AND every access
  // token linked to it, returning `invalid_grant`.
  //
  // This is the one requirement in this batch where a partial implementation is
  // more dangerous than none. A server that rotates but does not detect reuse
  // gives an attacker holding a stolen refresh token indefinite access, while the
  // legitimate client's rotation makes everything look healthy. So the case
  // checks three things in order — rotation happens, reuse is refused, and the
  // family's access token actually dies — and the third is the one that
  // distinguishes real revocation from a refusal that only blocks new tokens.
  {
    caseId: "AS-20/refresh-reuse-revokes-the-family",
    requirementId: "AS-20",
    appliesWhen: (adapter) => adapter.capabilities.refreshTokens,
    assertion:
      "A refresh token rotates on use, and replaying the superseded token returns invalid_grant and revokes the family's access tokens.",
    async run({ adapter, streams, path }) {
      const [seeded] = streams;
      if (!seeded) {
        return skip("No seeded stream to build a continuous grant from.");
      }
      if (!adapter.issueRefreshableGrant) {
        return skip(
          "The adapter has no issueRefreshableGrant hook, so refresh-token family behaviour cannot be observed."
        );
      }
      const first = await adapter.issueRefreshableGrant({
        streams: [{ name: seeded.name, fields: [...seeded.fields] }],
        accessMode: "continuous",
      });
      if (!first) {
        return skip("The target issued no refresh token for a continuous grant.");
      }

      // Leg 1: rotation. The successor must be a DIFFERENT token; a server that
      // returns the same string has not rotated and reuse detection is
      // impossible by construction.
      const second = await first.refresh(first.refreshToken);
      if (!(second && isGrant(second))) {
        return fail(
          "A refresh token issued for a continuous grant was refused on its first use, so the family never rotated."
        );
      }
      if (second.refreshToken === first.refreshToken) {
        return fail(
          "Refreshing returned the same refresh token rather than a successor. Core requires each token to rotate after successful use: without rotation there is no superseded token to detect, so a stolen refresh token is valid for the life of the grant."
        );
      }

      // Control: the successor must read BEFORE the replay. Without it a later
      // refusal could be an unrelated failure of the token, the stream or the
      // server rather than revocation of the family.
      const recordsPath = path(`/streams/${encodeURIComponent(seeded.name)}/records`);
      const beforeReplay = await requestCore(adapter.baseUrl, recordsPath, { token: second.accessToken });
      if (beforeReplay.status !== 200) {
        return skip(
          `The successor access token could not read the stream before the replay (${beforeReplay.status}), so a refusal afterwards would not isolate family revocation.`
        );
      }

      // Leg 2: replay the superseded token. This models exactly the attacker
      // scenario rotation exists to catch.
      const replayed = await first.refresh(first.refreshToken);
      if (replayed && isGrant(replayed)) {
        return fail(
          "Replaying a superseded refresh token issued a further token rather than being refused. Core requires reuse of any superseded token to return invalid_grant and revoke the family: accepting it means a leaked token keeps working indefinitely, and the rotation that should have exposed the leak conceals it instead."
        );
      }
      if (!replayed) {
        return skip(
          "The replay was refused but the adapter reported no status or error code, so invalid_grant cannot be confirmed. Return a RefreshRefusal from the refresh hook."
        );
      }
      // 404/405 mean the token route is not here at all; that is an unavailable
      // route, not the semantic refusal the clause requires.
      if (replayed.status >= 500 || replayed.status < 400 || replayed.status === 404 || replayed.status === 405) {
        return skip(
          `The replay answered ${replayed.status}, which is not a refusal of the superseded token, so neither invalid_grant nor family revocation is demonstrated.`
        );
      }
      if (replayed.errorCode !== "invalid_grant") {
        return fail(
          `Replaying a superseded refresh token returned ${replayed.status} "${replayed.errorCode ?? "no error code"}". Core requires reuse of any superseded token to return invalid_grant.`
        );
      }

      // Leg 3: the part a refusal alone does not prove. Revoking the family MUST
      // also kill access tokens linked to it — including the successor the
      // legitimate client is holding right now. A server that merely declines to
      // mint new tokens leaves the stolen session alive.
      // The AS half is immediate (Core Section 9 AS item 8; introspection has no
      // propagation allowance). Check it first, on its own clock, so an RS that
      // legitimately serves a cached positive context for up to 60 seconds is
      // not mistaken for an AS that failed to revoke.
      //
      // Only an observed `active: false` demonstrates this half. A violating answer
      // fails here; an unobserved one can only skip, after the RS poll below.
      const introspection = observeIntrospection(await introspectByAnyRoute(adapter, second.accessToken));
      if (introspection.kind === "violation") {
        return fail(introspection.detail, [introspection.evidence]);
      }

      // The RS half may lag by the introspection-cache ceiling (Section 8,
      // Revocation); poll on the shared clock rather than demanding a refusal on
      // the first read.
      const polled = await pollResourceServerRefusal(adapter.baseUrl, recordsPath, second.accessToken, beforeReplay);
      if ("stillServed" in polled) {
        return fail(
          `After refresh-token reuse was detected, an access token from the same family still served records ${REVOCATION_TIMING.ceilingMs}ms later. Core requires every family-linked access token to be revoked and introspection to report them inactive: refusing only new refreshes leaves the compromised session live until the token happens to expire.`,
          [polled.stillServed.evidence]
        );
      }
      const afterReuse = polled.refused;
      if (afterReuse.status !== 401 && afterReuse.status !== 403) {
        return skip(
          `After the replay the successor token read answered ${afterReuse.status}, neither a success nor a token refusal, so family revocation is not demonstrated.`
        );
      }
      // A refusal alone does not show that the AS revoked the family, so the pass
      // needs the observed `active: false` above.
      if (introspection.kind === "unobserved") {
        return skip(
          `The successor token was refused, but introspection gave no observed inactive state (${introspection.reason}). A refusal alone does not show that the AS revoked the family.`
        );
      }
      return pass([introspection.evidence, afterReuse.evidence]);
    },
  },
];
