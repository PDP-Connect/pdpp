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

import type {
  IssuedGrant,
  RefreshableGrant,
  RefreshRefusal,
  StagedApproval,
  TargetAdapter,
} from "../harness/adapter.ts";
import type { InProcessResponse, PdppResponse } from "../harness/http.ts";
import { capturedExchanges, evidenceOf, isNonDecision, requestCore } from "../harness/http.ts";
import type { CapturedRequest } from "../harness/http-evidence-shape.ts";
import type { CaseContext, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import { dataAccessGrant, introspectByAnyRoute } from "./authorization-server.ts";
import { pollResourceServerRefusal, REVOCATION_TIMING, servedList } from "./grant-lifecycle.ts";
import { object } from "./record-wire.ts";

const isGrant = (value: RefreshableGrant | RefreshRefusal): value is RefreshableGrant => "refreshToken" in value;

/** A request the adapter sent and the status that answered it, before the body is attached. */
interface SentExchange {
  readonly request: CapturedRequest;
  readonly status: number;
}

/**
 * Evidence for a resolved grant the adapter read: the request that returned it, with the body kept as
 * shape only. An adapter that read it in its own process sent no request, so the verdict cites none.
 */
function resolvedGrantEvidence(exchange: SentExchange | undefined, body: unknown): Evidence[] {
  return capturedExchanges(exchange && { ...exchange, body });
}

/** The token request an issued grant came from, when the adapter recorded it. */
function tokenExchange(issued: IssuedGrant | null | undefined): SentExchange | undefined {
  return issued?.tokenRequest && issued.tokenResponseStatus !== undefined
    ? { request: issued.tokenRequest, status: issued.tokenResponseStatus }
    : undefined;
}

function wildcardFieldMismatch(surface: string, actual: unknown, expected: readonly string[]): string | undefined {
  const fields = Array.isArray(actual) ? actual : [];
  const missing = expected.filter((field) => !fields.includes(field));
  const extra = fields.filter((field) => !expected.includes(field));
  if (!(missing.length || extra.length) && fields.length === expected.length) {
    return;
  }
  return `The ${surface} wildcard expansion differs from the permitted fields in the retained declaration. Missing: ${JSON.stringify(missing)}. Unexpected: ${JSON.stringify(extra)}. Expected ${expected.length} unique fields and received ${fields.length} entries.`;
}

function explicitWildcardFields(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    new Set(value).size === value.length &&
    value.every((field) => typeof field === "string" && field !== "*")
  );
}

async function retainedWildcardInventory(adapter: TargetAdapter, handle: string) {
  let names: readonly string[] | null | undefined;
  try {
    names = await adapter.declaredStreams?.();
  } catch {
    return { reason: "The declaredStreams adapter hook could not read the retained declaration." } as const;
  }

  let snapshots: Awaited<ReturnType<NonNullable<TargetAdapter["declaredStreamFields"]>>> | undefined;
  try {
    snapshots = await adapter.declaredStreamFields?.(handle);
  } catch {
    return {
      names,
      fields: new Map<string, readonly string[]>(),
      fieldGap: "The declaredStreamFields adapter hook could not read the retained field sets.",
    };
  }

  const snapshotNames = snapshots?.map(({ name }) => name);
  if (
    (names && new Set(names).size !== names.length) ||
    (snapshotNames && new Set(snapshotNames).size !== snapshotNames.length) ||
    (names &&
      snapshotNames &&
      (names.length !== snapshotNames.length || names.some((name) => !snapshotNames.includes(name))))
  ) {
    return {
      reason: "The adapter did not supply one consistent retained stream inventory for the staged wildcard.",
    } as const;
  }
  return {
    names: names ?? snapshotNames,
    fields: new Map(snapshots?.map(({ name, fields }) => [name, fields])),
  };
}

function assessWildcardReviewFields(
  reviewed: NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["reviewedStreams"]>>>>,
  expected: ReadonlyMap<string, readonly string[]>,
  fallback: ReadonlyMap<string, readonly string[] | undefined>,
  evidence: readonly Evidence[],
  fieldGap?: string
) {
  const unknown: string[] = [];
  for (const row of reviewed) {
    const fields = expected.get(row.name) ?? fallback.get(row.name);
    if (!explicitWildcardFields(fields)) {
      unknown.push(row.name);
      continue;
    }
    const mismatch = wildcardFieldMismatch(`owner review for stream "${row.name}"`, row.fields, fields);
    if (mismatch) {
      return fail(mismatch, evidence);
    }
  }
  if (unknown.length > 0) {
    return notRun(
      reason.fixture(
        "declared-wildcard-fields",
        `The review named concrete streams, but the independently declared wildcard fields are missing for ${JSON.stringify(unknown)}. ${fieldGap ?? "Supply declaredStreamFields for the retained snapshot."}`
      ),
      evidence
    );
  }
  return pass(evidence);
}

async function stageWildcardFields({ adapter, streams }: CaseContext) {
  const seeded = streams.find((stream) => stream.expectedUnnarrowedWildcardFields?.length);
  const expected = seeded?.expectedUnnarrowedWildcardFields;
  if (!(seeded && expected)) {
    return { reason: "No independently known permitted field set for an unnarrowed wildcard request." };
  }
  const staged = await adapter.stageApproval?.({ streams: [{ name: seeded.name, fields: ["*"] }] });
  if (!staged) {
    return { reason: "The adapter could not stage an unnarrowed wildcard field request." };
  }
  return { staged, name: seeded.name, expected };
}

function issuedStreamRows(artifact: unknown): readonly Record<string, unknown>[] | undefined {
  const streams = object(artifact)?.streams;
  if (!Array.isArray(streams)) {
    return;
  }
  return streams.map(object).filter((row) => row !== undefined);
}

function approveWildcard(staged: StagedApproval) {
  return arrange("approve wildcard selection", async () => {
    if (staged.approveWithTokenResponse) {
      return staged.approveWithTokenResponse(staged.reviewRevision);
    }
    const grant = await staged.approve(staged.reviewRevision);
    return { grant, tokenResponseBody: grant?.tokenResponseBody };
  });
}

/** The data-access grant for this issued id among several authorization results, when exactly one names it. */
function issuedGrantResult(details: readonly unknown[], grantId: string | undefined) {
  const named = details.flatMap((detail) => {
    const grant = dataAccessGrant([detail]);
    return grant && grant.grant_id === grantId ? [grant] : [];
  });
  return named.length === 1 ? named[0] : undefined;
}

function approvalGrant(issued: IssuedGrant | null) {
  const grant = object(issued?.rawGrant);
  return issued?.grantId && grant?.grant_id === issued.grantId ? grant : undefined;
}

function issuedWildcardFields(
  artifact: unknown,
  name: string,
  expected: readonly string[],
  surface: string,
  exchange: SentExchange | undefined
) {
  const rows = (issuedStreamRows(artifact) ?? []).filter((row) => row.name === name);
  const evidence = resolvedGrantEvidence(
    exchange,
    rows.map(({ name: stream, fields }) => ({ name: stream, fields }))
  );
  if (rows.length > 1) {
    return inconclusive(`The ${surface} has ambiguous fields because it repeats the stream "${name}".`, evidence);
  }
  const mismatch = wildcardFieldMismatch(surface, rows[0]?.fields, expected);
  return mismatch ? fail(mismatch, evidence) : pass(evidence);
}

/**
 * What an introspection answer shows about the family-linked token, for the AS
 * half of revocation (Core Section 9 AS item 8). Only `inactive` demonstrates it.
 */
type IntrospectionObservation =
  | { readonly kind: "inactive"; readonly evidence: readonly Evidence[] }
  | { readonly kind: "violation"; readonly detail: string; readonly evidence: readonly Evidence[] }
  | { readonly kind: "unobserved"; readonly reason: string };

/**
 * Classify an introspection answer. Only a 200 answers about the token, and its
 * body must carry `active` as a JSON boolean (RFC 7662 Section 2.2 makes it
 * REQUIRED), so a body without one is a violation, not a missing answer. Any other
 * status (no route, refused suite credentials, a transient error) is no answer.
 */
function observeIntrospection(response: PdppResponse | InProcessResponse | null | undefined): IntrospectionObservation {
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
      evidence: evidenceOf(response),
    };
  }
  if (active) {
    return {
      kind: "violation",
      detail:
        "After refresh-token reuse was detected, introspection still reported a family-linked access token active. Core requires introspection to report every family-linked access token inactive.",
      evidence: evidenceOf(response),
    };
  }
  return { kind: "inactive", evidence: evidenceOf(response) };
}

export const GRANT_INTEGRITY_CASES: readonly ConformanceCase[] = [
  {
    caseId: "AS-4/wildcard-fields-expanded-before-issuance",
    requirementId: "AS-4",
    assertion: 'With no owner narrowing, fields ["*"] expands to every permitted field in review.',
    async run(context) {
      const trial = await stageWildcardFields(context);
      if (!trial.staged) {
        return notRun(reason.fixture("staged-wildcard-selection", trial.reason));
      }
      const reviewed = await context.adapter.reviewedStreams?.(trial.staged.handle);
      if (!reviewed) {
        return context.adapter.reviewedStreams
          ? notRun(
              reason.fixture("wildcard-review-readback", "The adapter cannot read the reviewed wildcard selection.")
            )
          : notRun(reason.control("reviewedStreams", "The adapter cannot read the reviewed wildcard selection."));
      }
      const evidence = resolvedGrantEvidence(context.adapter.reviewExchange?.(trial.staged.handle), reviewed);
      const fields = reviewed.find((stream) => stream.name === trial.name)?.fields;
      const mismatch = wildcardFieldMismatch("owner review", fields, trial.expected);
      return mismatch ? fail(mismatch, evidence) : pass(evidence);
    },
  },
  {
    caseId: "AS-4/approval-grant-freezes-expanded-wildcard-fields",
    requirementId: "AS-4",
    assertion: "The grant captured independently of token delivery freezes the unnarrowed wildcard fields.",
    async run(context) {
      const trial = await stageWildcardFields(context);
      if (!trial.staged) {
        return notRun(reason.fixture("staged-wildcard-selection", trial.reason));
      }
      const { staged, name, expected } = trial;
      const { grant } = await approveWildcard(staged);
      const artifact = approvalGrant(grant);
      if (!artifact) {
        return notRun(
          reason.fixture(
            "approval-artifact",
            "No independently captured approval artifact identifies the issued grant."
          )
        );
      }
      return issuedWildcardFields(artifact, name, expected, "issued grant from approval", grant?.rawGrantExchange);
    },
  },
  {
    caseId: "AS-32/wildcard-token-response-carries-one-result",
    requirementId: "AS-32",
    assertion: "The successful OAuth token response for a single wildcard selection carries one result for that grant.",
    async run(context) {
      const trial = await stageWildcardFields(context);
      if (!trial.staged) {
        return notRun(reason.fixture("staged-wildcard-selection", trial.reason));
      }
      const { grant: issued, tokenResponseBody } = await approveWildcard(trial.staged);
      if (tokenResponseBody === undefined) {
        return notRun(
          reason.fixture("raw-token-response", "No OAuth token response was captured for the wildcard selection.")
        );
      }
      const details = object(tokenResponseBody)?.authorization_details;
      const count = Array.isArray(details) ? details.length : 0;
      const evidence = resolvedGrantEvidence(tokenExchange(issued), { authorizationDetailsCount: count });
      return count === 1
        ? pass(evidence)
        : fail("The OAuth token response must carry one authorization result for the wildcard selection.", evidence);
    },
  },
  {
    caseId: "AS-32/wildcard-token-grant-preserves-approved-fields",
    requirementId: "AS-32",
    assertion: "The OAuth result for an unnarrowed wildcard selection carries the complete approved field set.",
    async run(context) {
      const trial = await stageWildcardFields(context);
      if (!trial.staged) {
        return notRun(reason.fixture("staged-wildcard-selection", trial.reason));
      }
      const { staged, name, expected } = trial;
      // The review is read before approval, as AS-4 does: a decided session no longer serves its review.
      const reviewed = await context.adapter.reviewedStreams?.(staged.handle);
      const { grant: issued, tokenResponseBody } = await approveWildcard(staged);
      if (tokenResponseBody === undefined) {
        return notRun(
          reason.fixture("raw-token-response", "No OAuth token response was captured for the wildcard selection.")
        );
      }
      const details = object(tokenResponseBody)?.authorization_details;
      if (!Array.isArray(details) || details.length === 0) {
        return inconclusive("There is no single authorization result to compare with the reviewed wildcard selection.");
      }
      // The count belongs to 7.3-1. With several elements, the one for the issued grant is still judged.
      const grant = details.length === 1 ? dataAccessGrant(details) : issuedGrantResult(details, issued?.grantId);
      if (details.length > 1 && !grant) {
        return inconclusive("There is no single authorization result to compare with the reviewed wildcard selection.");
      }
      if (!grant || typeof grant.grant_id !== "string" || !grant.grant_id || !Array.isArray(grant.streams)) {
        return fail(
          "The OAuth authorization result must contain a data-access grant with an ID and streams.",
          resolvedGrantEvidence(tokenExchange(issued), {
            dataAccessGrantPresent: grant !== undefined,
            grantIdPresent: typeof grant?.grant_id === "string" && grant.grant_id.length > 0,
            streamsPresent: Array.isArray(grant?.streams),
          })
        );
      }
      if (!issued?.grantId) {
        return notRun(
          reason.fixture(
            "issued-grant-id",
            "No issued grant ID was available to associate with the OAuth authorization result."
          )
        );
      }
      if (grant.grant_id !== issued.grantId) {
        return fail(
          "The OAuth authorization result identifies a different grant from the one issued for this approval.",
          resolvedGrantEvidence(tokenExchange(issued), { grantIdMatches: false })
        );
      }
      const fields = reviewed?.find((stream) => stream.name === name)?.fields;
      if (!fields || wildcardFieldMismatch("owner review", fields, expected)) {
        return inconclusive("The complete unnarrowed field set was not observed in owner review.");
      }
      // The reviewed field set is the approved scope. An omission in the OAuth result is observed against it
      // whatever a separate capture shows, so it fails before that capture can make the case Not verified.
      const delivered = issuedWildcardFields(
        grant,
        name,
        fields,
        "issued grant in the OAuth token response",
        tokenExchange(issued)
      );
      if (delivered.outcome === "fail") {
        return delivered;
      }
      // A conflicting issuance capture makes the approved scope an ambiguous oracle for a clean delivery.
      // The issuance and stream uniqueness cases judge it.
      const artifact = approvalGrant(issued);
      if (artifact) {
        const issuance = issuedWildcardFields(
          artifact,
          name,
          fields,
          "issued grant from approval",
          issued.rawGrantExchange
        );
        if (issuance.outcome === "fail" || isUndecidedOutcome(issuance)) {
          return inconclusive(
            "The independently captured grant did not establish the approved fields.",
            issuance.evidence
          );
        }
      }
      return delivered;
    },
  },
  {
    caseId: "AS-3/wildcard-grant-stream-names-are-unique",
    requirementId: "AS-3",
    assertion: "Each observed grant for a wildcard stream selection that expands to several streams names each stream at most once.",
    async run(context) {
      // The wildcard stream name "*" expands to every declared stream. A one-stream request cannot repeat a name.
      const staged = await context.adapter.stageApproval?.({ streams: [{ name: "*", fields: ["*"] }] });
      if (!staged) {
        return notRun(
          reason.fixture(
            "staged-wildcard-selection",
            "The adapter could not stage a wildcard-stream request that expands to several streams."
          )
        );
      }
      const { grant: issued, tokenResponseBody } = await approveWildcard(staged);
      if (!issued?.grantId) {
        return notRun(reason.fixture("issued-grant-id", "Approval yielded no grant for the wildcard selection."));
      }
      const tokenGrant = dataAccessGrant(object(tokenResponseBody)?.authorization_details);
      const evidence: Evidence[] = [];
      let observed = false;
      const artifacts = [
        { surface: "issued grant from approval", grant: approvalGrant(issued), exchange: issued.rawGrantExchange },
        {
          surface: "issued grant in the OAuth token response",
          grant: tokenGrant?.grant_id === issued.grantId ? tokenGrant : undefined,
          exchange: tokenExchange(issued),
        },
      ];
      for (const { surface, grant, exchange } of artifacts) {
        const rows = issuedStreamRows(grant);
        if (!rows) {
          continue;
        }
        const malformed = rows.some((row) => typeof row.name !== "string" || row.name.length === 0);
        if (malformed) {
          return fail(
            `The ${surface} contained a stream row with no non-empty string name.`,
            resolvedGrantEvidence(exchange, rows)
          );
        }
        const names = rows.map((row) => row.name as string);
        evidence.push(...resolvedGrantEvidence(exchange, names));
        if (new Set(names).size !== names.length) {
          return fail(`The ${surface} repeats a stream name, which Section 7.2 requires to be unique.`, evidence);
        }
        // Uniqueness is only decided on a grant that holds two or more streams.
        if (names.length >= 2) {
          observed = true;
        }
      }
      return observed
        ? pass(evidence)
        : notRun(reason.fixture(
            "issued-stream-rows",
            "No grant with two or more issued stream rows was captured, so stream-name uniqueness could not fail."
          ));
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
  // Core "Request resolution" requires both the explicit stream names and their wildcard field sets
  // to come from the retained declaration. Seeded field evidence can cover seeded streams only.
  {
    caseId: "AS-4/wildcard-stream-name-expanded-before-issuance",
    requirementId: "AS-4",
    assertion:
      'A selection request naming the wildcard stream "*" resolves to retained stream names and their permitted fields before approval.',
    async run({ adapter, streams }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to compare an expansion against."));
      }
      if (!adapter.stageApproval) {
        return notRun(
          reason.control(
            "stageApproval",
            "The adapter has no stageApproval hook, so the resolved grant cannot be read before approval."
          )
        );
      }
      const staged = await adapter.stageApproval({ streams: [{ name: "*", fields: ["*"] }] });
      if (!staged) {
        return notRun(
          reason.fixture(
            "staged-wildcard-selection",
            "The target did not stage the wildcard-stream request, so review expansion was unobserved."
          )
        );
      }

      const reviewed = await adapter.reviewedStreams?.(staged.handle);
      if (!reviewed) {
        return adapter.reviewedStreams
          ? notRun(
              reason.fixture(
                "wildcard-review-readback",
                "The adapter cannot read the reviewed grant for a staged request, so wildcard expansion is not observable."
              )
            )
          : notRun(
              reason.control(
                "reviewedStreams",
                "The adapter cannot read the reviewed grant for a staged request, so wildcard expansion is not observable."
              )
            );
      }
      const evidence = () => resolvedGrantEvidence(adapter.reviewExchange?.(staged.handle), reviewed);
      const reviewedNames = reviewed.map((entry) => entry.name);
      // A wildcard still named in review was not expanded, whatever the declaration holds.
      if (reviewedNames.includes("*")) {
        return fail(
          'The reviewed grant still names "*". Section 9 AS item 4 requires wildcards to expand to names in the retained declaration before issuance.',
          evidence()
        );
      }
      const repeated = reviewedNames.filter((name, index) => reviewedNames.indexOf(name) !== index);
      if (repeated.length > 0) {
        return fail(
          `The reviewed grant names ${[...new Set(repeated)].map((name) => `"${name}"`).join(", ")} more than once, so it did not contain every declared stream exactly once.`,
          evidence()
        );
      }
      const implicit = reviewed.find(({ fields }) => !explicitWildcardFields(fields));
      if (implicit) {
        return fail(
          `The reviewed wildcard stream "${implicit.name}" does not contain a nonempty, unique, concrete field set.`,
          evidence()
        );
      }
      const inventory = await retainedWildcardInventory(adapter, staged.handle);
      if ("reason" in inventory) {
        return notRun(reason.fixture("declared-stream-inventory", inventory.reason), evidence());
      }
      const declared = inventory.names ?? undefined;
      const expected = declared ?? streams.map((stream) => stream.name);
      const beyond = reviewedNames.filter((name) => !expected.includes(name));
      if (declared === undefined && beyond.length > 0) {
        return notRun(
          reason.control(
            "declaredStreams",
            `The reviewed grant names ${beyond.map((name) => `"${name}"`).join(", ")}, which the seeded streams do not include. The adapter has no declaredStreams hook, so the retained declaration it is expanded against is unknown.`
          ),
          evidence()
        );
      }
      if (beyond.length > 0) {
        return fail(
          `The reviewed grant names ${beyond.map((name) => `"${name}"`).join(", ")}, which the retained declaration does not declare. Section 9 AS item 4 requires wildcards to expand to names in the retained declaration before issuance.`,
          evidence()
        );
      }
      const left = expected.filter((name) => !reviewedNames.includes(name));
      if (reviewed.length === 0 || left.length > 0) {
        return fail(
          `The target staged a wildcard stream request and reviewed a grant that did not contain every declared stream exactly once${left.length > 0 ? `; it omits ${left.map((name) => `"${name}"`).join(", ")}` : ""}.`,
          evidence()
        );
      }
      return assessWildcardReviewFields(
        reviewed,
        inventory.fields,
        new Map(streams.map(({ name, expectedUnnarrowedWildcardFields }) => [name, expectedUnnarrowedWildcardFields])),
        evidence(),
        inventory.fieldGap
      );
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
    appliesWhen: (adapter) => adapter.capabilities.refreshTokens === true,
    assertion:
      "A refresh token rotates on use, and replaying the superseded token returns invalid_grant and revokes the family's access tokens.",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one rotation, replay and family-revocation sequence judges each observed leg in order.
    async run({ adapter, streams, path }) {
      const [seeded] = streams;
      if (!seeded) {
        return notRun(reason.fixture("seeded-streams", "No seeded stream to build a continuous grant from."));
      }
      if (!adapter.issueRefreshableGrant) {
        return notRun(
          reason.control(
            "issueRefreshableGrant",
            "The adapter has no issueRefreshableGrant hook, so refresh-token family behaviour cannot be observed."
          )
        );
      }
      const first = await adapter.issueRefreshableGrant({
        streams: [{ name: seeded.name, fields: [...seeded.fields] }],
        accessMode: "continuous",
      });
      if (!first) {
        return notRun(
          reason.fixture("continuous-refresh-token", "The target issued no refresh token for a continuous grant.")
        );
      }

      // Leg 1: rotation. The successor must be a DIFFERENT token; a server that
      // returns the same string has not rotated and reuse detection is
      // impossible by construction.
      const second = await first.refresh(first.refreshToken);
      if (!second) {
        return inconclusive("A decoded outcome of the first continuous-token refresh.");
      }
      if (!isGrant(second)) {
        if (
          isNonDecision(second.status) ||
          second.status < 400 ||
          second.status >= 500 ||
          second.status === 404 ||
          second.status === 405 ||
          !second.errorCode
        ) {
          return inconclusive("A decoded outcome of the first continuous-token refresh.");
        }
        return fail("The AS returned a decoded refusal on the first use of its issued continuous refresh token.");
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
      if (!servedList(beforeReplay, seeded.recordCount)) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            `The successor access token returned no decoded record list before the replay (${beforeReplay.status}), so a refusal afterwards would not isolate family revocation.`
          )
        );
      }
      const firstBeforeReplay = await requestCore(adapter.baseUrl, recordsPath, { token: first.accessToken });
      if (!servedList(firstBeforeReplay, seeded.recordCount)) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "The pre-rotation access token did not serve a decoded record list before replay."
          )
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
        return notRun(
          reason.control(
            "refresh",
            "The replay was refused but the adapter reported no status or error code, so invalid_grant cannot be confirmed. Return a RefreshRefusal from the refresh hook."
          )
        );
      }
      // 404/405 mean the token route is not here at all; that is an unavailable
      // route, not the semantic refusal the clause requires.
      if (
        isNonDecision(replayed.status) ||
        replayed.status < 400 ||
        replayed.status >= 500 ||
        replayed.status === 404 ||
        replayed.status === 405 ||
        !replayed.errorCode
      ) {
        return inconclusive(
          `The replay answered ${replayed.status}, which is not a refusal of the superseded token, so neither invalid_grant nor family revocation is demonstrated.`
        );
      }
      if (replayed.errorCode !== "invalid_grant") {
        return fail("The decoded replay refusal did not return the required invalid_grant OAuth error.");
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
      // fails here; an unobserved one is Not verified, after the RS poll below.
      const introspection = observeIntrospection(await introspectByAnyRoute(adapter, second.accessToken));
      if (introspection.kind === "violation") {
        return fail(introspection.detail, introspection.evidence);
      }
      const firstIntrospection = observeIntrospection(await introspectByAnyRoute(adapter, first.accessToken));
      if (firstIntrospection.kind === "violation") {
        return fail(firstIntrospection.detail, firstIntrospection.evidence);
      }

      // The RS half may lag by the introspection-cache ceiling (Section 8,
      // Revocation); poll on the shared clock rather than demanding a refusal on
      // the first read.
      const sharedDeadline = Date.now() + REVOCATION_TIMING.ceilingMs;
      const [polled, firstPolled] = await Promise.all([
        pollResourceServerRefusal(adapter.baseUrl, recordsPath, second.accessToken, sharedDeadline),
        pollResourceServerRefusal(adapter.baseUrl, recordsPath, first.accessToken, sharedDeadline),
      ]);
      if ("stillServed" in firstPolled) {
        return fail("After refresh-token reuse, the pre-rotation access token still served records.", [
          firstPolled.stillServed.evidence,
        ]);
      }
      if ("stillServed" in polled) {
        return fail(
          `After refresh-token reuse was detected, an access token from the same family still served records ${REVOCATION_TIMING.ceilingMs}ms later. Core requires every family-linked access token to be revoked and introspection to report them inactive: refusing only new refreshes leaves the compromised session live until the token happens to expire.`,
          [polled.stillServed.evidence]
        );
      }
      if ("undecided" in firstPolled) {
        return inconclusive(
          `The pre-rotation access token could not be judged after replay (${firstPolled.undecided.status}).`
        );
      }
      if ("undecided" in polled) {
        return inconclusive(
          `Every successor-token read until the propagation deadline answered ${polled.undecided.status}, a timeout, throttle or server fault, so family revocation is not demonstrated.`
        );
      }
      if (firstPolled.refused.status !== 401 && firstPolled.refused.status !== 403) {
        return inconclusive(
          `After the replay the pre-rotation token read answered ${firstPolled.refused.status}, neither a success nor a token refusal.`
        );
      }
      const afterReuse = polled.refused;
      if (afterReuse.status !== 401 && afterReuse.status !== 403) {
        return inconclusive(
          `After the replay the successor token read answered ${afterReuse.status}, neither a success nor a token refusal, so family revocation is not demonstrated.`
        );
      }
      // A refusal alone does not show that the AS revoked the family, so the pass
      // needs the observed `active: false` above.
      if (introspection.kind === "unobserved" || firstIntrospection.kind === "unobserved") {
        const unobserved = introspection.kind === "unobserved" ? introspection : firstIntrospection;
        const cause =
          unobserved.kind === "unobserved" ? unobserved.reason : "introspection did not report an inactive token";
        return inconclusive(
          `A family-linked access token was refused, but introspection gave no observed inactive state (${cause}). A refusal alone does not show that the AS revoked the family.`
        );
      }
      // Leg 4: the family also holds the successor refresh token the legitimate client kept. Core 2536 (AS item 20):
      // reuse "revokes the family" and "requires fresh authorization", so that refresh token must mint nothing more.
      const successorRefresh = await second.refresh(second.refreshToken);
      if (successorRefresh && isGrant(successorRefresh)) {
        return fail(
          "After the superseded refresh token was replayed, the successor refresh token still issued tokens. Core 2536 requires reuse to revoke the whole family and require fresh authorization.",
          [...introspection.evidence, afterReuse.evidence]
        );
      }
      if (!successorRefresh) {
        return notRun(
          reason.control(
            "refresh",
            "The successor refresh token was refused after the replay, but the adapter reported no status or error code. Return a RefreshRefusal from the refresh hook."
          )
        );
      }
      if (
        isNonDecision(successorRefresh.status) ||
        successorRefresh.status < 400 ||
        successorRefresh.status >= 500 ||
        successorRefresh.status === 404 ||
        successorRefresh.status === 405 ||
        !successorRefresh.errorCode
      ) {
        return inconclusive(
          `After the replay the successor refresh token answered ${successorRefresh.status}, which is not a refusal, so revocation of the family's refresh credential is not demonstrated.`
        );
      }
      // invalid_grant (leg 2), both access tokens refused and introspected inactive, and the successor refresh token
      // refused: every member of the family is revoked.
      return pass([...introspection.evidence, afterReuse.evidence]);
    },
  },
];
