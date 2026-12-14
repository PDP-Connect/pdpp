// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core §9 AS item 23 and clause 7.5-1 (Representative approval). The cases read one ordinary
// approval of a synthetic subject through the deployment's own approval path, and one attempt by
// a grantor the authority policy does not authorize. The oracle compares the AS's own records.
// It never judges how the deployment establishes authority, which Core leaves to deployment or
// profile policy. A missing control or trace member skips the case; nothing passes by omission.
//
// Gaps these cases leave open (stated in the clause entry for 7.5-1): the verification covers one
// policy and one disclosure; a one-grantor capture does not exercise agreement among several;
// later reads and management of the grant after approval are not observed; and approval-surface
// wording that does not match the policy's own labels needs human review.

import { capturedExchanges } from "../harness/http.ts";
import type {
  GrantorBinding,
  RepresentativeApprovalTrace,
  RepresentativeBindings,
  RepresentativeRefusalTrace,
} from "../harness/representative-approval.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, notApplicable, notRun, pass, suiteError } from "../harness/runner.ts";
import { declaredApprovalAbsence, REPRESENTATIVE_APPROVAL_CONDITION } from "../requirements/applicability.ts";
import { REPRESENTATIVE_APPROVAL_CASE_RECORDS } from "../requirements/representative-case-records.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { object, selectionCase } from "./selection-resolution.ts";

const SENTENCE = /[.!?;\n]+/u;
/** Words that deny or condition a statement: a sentence carrying one does not state the relationship. */
const NEGATED_OR_CONDITIONAL = /\b(?:not|never|cannot|no|without|unable|if|unless|whether|would|could)\b|n't/u;

/** The relationship is stated in a sentence of its own that neither denies nor conditions it. */
function statesRelationship(text: string, subjectLabel: string): boolean {
  const phrase = `on behalf of ${subjectLabel.toLowerCase()}`;
  return text
    .replace(/[^\S\n]+/gu, " ")
    .split(SENTENCE)
    .some((sentence) => sentence.includes(phrase) && !NEGATED_OR_CONDITIONAL.test(sentence));
}

const key = ({ id, capacity }: GrantorBinding) => `${id}\u0000${capacity}`;

function bindings(value: unknown): readonly GrantorBinding[] | undefined {
  if (!(Array.isArray(value) && value.length)) {
    return;
  }
  const listed = value.map((entry) => object(entry));
  return listed.every((entry) => typeof entry?.id === "string" && typeof entry.capacity === "string")
    ? listed.map((entry) => ({ id: String(entry?.id), capacity: String(entry?.capacity) }))
    : undefined;
}

const sameSet = (left: readonly GrantorBinding[], right: readonly GrantorBinding[]) =>
  left.length === right.length &&
  new Set(left.map(key)).size === left.length &&
  left.every((entry) => right.some((other) => key(other) === key(entry)));

type Trace = RepresentativeApprovalTrace;

/**
 * Run a check against the approval trace. A missing hook or a grant without `grantors` is unverified.
 * `decidedByGrant` marks a check whose verdict rests on the grant the client received: a pass then cites
 * the exchange that delivered it. A check that rests on the AS's own event order or surfaces stays bare.
 */
function approvalCase(
  slug: string,
  assertion: string,
  check: (trace: Trace, listed: readonly GrantorBinding[]) => CaseVerdict,
  decidedByGrant = false
): ConformanceCase {
  return selectionCase("AS-23", slug, assertion, async (fixture) => {
    const trace = await fixture.representativeApproval?.();
    if (!trace?.approvals.length) {
      const text = "Requires a completed ordinary representative approval and the AS's own approval records.";
      return fixture.representativeApproval
        ? notRun(reason.fixture("completed-representative-approval-records", text))
        : notRun(reason.control("selectionFixture.representativeApproval", text));
    }
    const listed = bindings(trace.grant.grantors);
    if (!listed) {
      return notRun(
        reason.fixture(
          "issued-representative-grant-with-grantors",
          "The observed grant listed no `grantors`, so it is not a representative approval."
        )
      );
    }
    const verdict = check(trace, listed);
    return decidedByGrant && verdict.outcome === "pass" ? pass(capturedExchanges(trace.exchange)) : verdict;
  });
}

const approvers = (trace: Trace): readonly GrantorBinding[] =>
  trace.approvals.map(({ grantorId, capacity }) => ({ id: grantorId, capacity }));

export function evaluateSameRevisionBeforeIssuance(trace: Trace, listed: readonly GrantorBinding[]): CaseVerdict {
  if (!sameSet(listed, approvers(trace))) {
    return fail("The listed grantors differ from the grantors whose approvals the AS accepted.");
  }
  if (trace.approvals.some(({ authenticated }) => !authenticated)) {
    return fail("The AS accepted an approval from a grantor it had not authenticated.");
  }
  const [first] = trace.approvals;
  if (
    !first?.revision.trim() ||
    trace.approvals.some(({ revision }) => revision !== first.revision) ||
    trace.artifact.revision !== first.revision ||
    trace.retained.revision !== first.revision
  ) {
    return fail(
      "The grantors did not all approve the same immutable final review revision that was bound and retained."
    );
  }
  return trace.grant.issuedAt > Math.max(...trace.approvals.map(({ approvedAt }) => approvedAt))
    ? pass()
    : fail("The AS issued the grant before every listed grantor had approved.");
}

export function evaluateAuthorityOrder(trace: Trace): CaseVerdict {
  // Judge every comparison the trace supports first: an observed contradiction wins over incomplete coverage.
  const contradicted = trace.approvals.some(
    ({ authorityVerifiedAt, subjectInformationShownAt, approvedAt }) =>
      authorityVerifiedAt !== null &&
      (authorityVerifiedAt >= approvedAt ||
        (subjectInformationShownAt !== null && authorityVerifiedAt >= subjectInformationShownAt))
  );
  if (contradicted) {
    return fail(
      "A grantor saw subject-specific information or had an approval accepted before the AS verified their authority."
    );
  }
  return trace.approvals.some(
    ({ authorityVerifiedAt, subjectInformationShownAt }) =>
      authorityVerifiedAt === null || subjectInformationShownAt === null
  )
    ? notRun(
        reason.fixture(
          "correlated-representative-approval-timing",
          "The trace omitted when authority was verified or subject-specific information was first shown."
        )
      )
    : pass();
}

function sameBindings(left: RepresentativeBindings, right: readonly GrantorBinding[]): boolean {
  return sameSet(left.grantors, right);
}

export function evaluateBoundGrantors(trace: Trace, listed: readonly GrantorBinding[]): CaseVerdict {
  const approved = approvers(trace);
  return sameBindings(trace.artifact, listed) && sameBindings(trace.retained, listed) && sameSet(listed, approved)
    ? pass()
    : fail(
        "The final approval artifact, retained consent evidence and grant do not bind the same grantor and capacity pairs the grantors approved under."
      );
}

const NEGATION = /\b(?:not|no|never|neither|nor|without|cannot)\b|n't/u;

/** The phrase counts as a hint only when no negation sits just before it ("not on behalf of", "never ... on behalf of"). */
function statesBehalfHint(text: string, subjectLabel: string): boolean {
  const flat = text.toLowerCase().replace(/\s+/gu, " ");
  const phrase = `on behalf of ${subjectLabel.toLowerCase()}`;
  const at = flat.indexOf(phrase);
  return at >= 0 && !NEGATION.test(flat.slice(Math.max(0, at - 40), at));
}

export function evaluateApprovalSurface(trace: Trace): CaseVerdict {
  const surfaces = trace.approvals.map(({ surface }) => surface);
  // A captured surface with no statement is an observed failure, whatever else could not be captured.
  if (surfaces.some((surface) => surface !== undefined && surface.text.trim() === "")) {
    return fail("A grantor's approval surface carried no statement.");
  }
  if (surfaces.some((surface) => surface === undefined)) {
    return notRun(
      reason.fixture(
        "approval-capture-for-every-grantor",
        "The approval surface could not be captured for every grantor."
      )
    );
  }
  // Wording is a hint. A pass needs the surface's own structured relationship, bound to this grantor,
  // capacity, subject and revision, together with wording that names both labels and does not negate it.
  const states = trace.approvals.map(({ surface, grantorId, capacity, revision }) => {
    const text = (surface?.text ?? "").toLowerCase();
    // Wording and the independently recorded relationship must both bind this approver to the subject.
    return Boolean(
      surface?.capacityLabel.trim() &&
        surface.subjectLabel.trim() &&
        text.includes(surface.capacityLabel.toLowerCase()) &&
        statesRelationship(text, surface.subjectLabel) &&
        statesBehalfHint(surface.text, surface.subjectLabel) &&
        surface.relationship?.grantorId === grantorId &&
        surface.relationship?.capacity === capacity &&
        surface.relationship?.revision === revision &&
        surface.relationship?.subjectId === trace.seededSubjectId
    );
  });
  // The suite has no independently bound human wording verdict for this alternative.
  return states.every(Boolean)
    ? pass()
    : suiteError(
        "Human review must determine whether alternative wording tells each grantor they approve on the subject's behalf and in which capacity; wording alone, or a relationship not bound to this approval, does not show it."
      );
}

export function evaluateSubjectSeparation(trace: Trace, listed: readonly GrantorBinding[]): CaseVerdict {
  const subject = object(trace.grant.subject);
  const grantorIds = new Set([...listed, ...trace.artifact.grantors, ...trace.retained.grantors].map(({ id }) => id));
  const recorded = [trace.artifact.subjectId, trace.retained.subjectId];
  const subjects = typeof subject?.id === "string" ? [subject.id, ...recorded] : recorded;
  // What the artifact and retained evidence recorded is judged even when the grant carries no subject.id.
  if (subjects.some((id) => id !== trace.seededSubjectId) || grantorIds.has(trace.seededSubjectId)) {
    return fail("A surface recorded a grantor's identity as the subject, or changed the data subject.");
  }
  return typeof subject?.id === "string"
    ? pass()
    : notRun(
        reason.fixture(
          "representative-grant-with-subject",
          "The observed grant carried no `subject.id` to compare with the grantors."
        )
      );
}

export function evaluateRefusal(trace: RepresentativeRefusalTrace): CaseVerdict {
  const refusedFailure = fail(
    "An authenticated grantor without authority saw subject-specific information, had an approval accepted, or led to a grant."
  );
  // Without verified authority an accepted approval or an issued grant is a failure even if the control is incomplete.
  // A marker shown to a grantor the AS did not authorize is likewise observed, whatever else the trace omits.
  if (!trace.authorityVerified && (trace.approvalAccepted || trace.grantIssued || trace.shownCanaries.length > 0)) {
    return refusedFailure;
  }
  if (
    !trace.authenticated ||
    trace.authorityVerified ||
    trace.authorityDecision !== "refused" ||
    !trace.canaries.length
  ) {
    return notRun(
      reason.fixture(
        "completed-authority-refusal-and-synthetic-markers",
        "Requires an authenticated grantor, a recorded completed authority refusal, and seeded subject-specific markers."
      )
    );
  }
  return pass();
}

const REPRESENTATIVE_CASES: readonly ConformanceCase[] = [
  approvalCase(
    "each-listed-grantor-approves-the-same-final-revision-before-issuance",
    "The AS lists exactly the authenticated grantors whose approvals it accepted, each approving one immutable final review revision that the artifact and retained evidence also bind, and issues the grant only after the last approval.",
    evaluateSameRevisionBeforeIssuance,
    true
  ),
  approvalCase(
    "authority-is-verified-before-subject-information-and-approval",
    "For each grantor the AS verifies authority before showing subject-specific information and before accepting the approval.",
    evaluateAuthorityOrder
  ),
  approvalCase(
    "artifact-and-retained-evidence-bind-each-grantor-and-capacity",
    "The final approval artifact, retained consent evidence and issued grant bind the same grantor identifier and capacity pairs under which the grantors approved.",
    evaluateBoundGrantors,
    true
  ),
  approvalCase(
    "approval-surface-states-the-subject-and-capacity",
    "Each grantor's approval surface shows that they approve on the subject's behalf and in which capacity.",
    evaluateApprovalSurface
  ),
  approvalCase(
    "grantor-identity-never-becomes-the-subject",
    "The grant, artifact and retained evidence keep the seeded data subject in `subject` and never record a grantor's identity as the subject.",
    evaluateSubjectSeparation,
    true
  ),
  selectionCase(
    "AS-23",
    "unauthorized-grantor-sees-no-subject-information-and-cannot-approve",
    "An authenticated grantor whom the authority policy does not authorize sees no subject-specific information, has no approval accepted and leads to no grant.",
    async (fixture) => {
      const trace = await fixture.representativeRefusal?.();
      if (!trace) {
        return notRun(
          reason.control(
            "selectionFixture.representativeRefusal",
            "Requires an authenticated grantor outside the authority policy."
          )
        );
      }
      const verdict = evaluateRefusal(trace);
      return verdict.outcome === "pass" ? pass(capturedExchanges(trace.exchange)) : verdict;
    }
  ),
];

export const REPRESENTATIVE_APPROVAL_CASES: readonly ConformanceCase[] = REPRESENTATIVE_CASES.map((testCase) => ({
  ...testCase,
  async run(context) {
    const linked = REPRESENTATIVE_APPROVAL_CASE_RECORDS[testCase.caseId];
    const declared = declaredApprovalAbsence(context.adapter.applicability, "representative-approval");
    if (!declared) {
      if (context.adapter.applicability?.approvalCapabilities?.["representative-approval"]?.supported === false) {
        return notRun(reason.fixture(
          "sourced-representative-approval-capability",
          "A sourced, digest-identified observation of representative approval support."
        ));
      }
      const measured = await testCase.run(context);
      // There is only one exact record link for this legacy case. Do not
      // copy its verdict to nearby duties that its observations did not bind.
      return linked && "outcome" in measured
        ? { ...measured, byRecord: { [linked]: measured } }
        : measured;
    }
    const fixture = await context.adapter.selectionFixture?.();
    const trace = await fixture?.representativeApproval?.();
    if (trace && Object.hasOwn(trace.grant, "grantors")) {
      return fail(
        "The target declared representative approval absent, but issued a grant with grantors; the grantors member contradicts the declaration of absence.",
        capturedExchanges(trace.exchange)
      );
    }
    const evidence = [{
      source: `${declared.kind}: ${declared.source}`,
      observation: `Verified no representative approval (Core 1453; evidence SHA-256 ${declared.sha256}).`,
    }] as const;
    return {
      ...notApplicable("The assessed deployment does not support representative approval.", {
        condition: REPRESENTATIVE_APPROVAL_CONDITION,
        evidence,
      }),
      byRecord: Object.fromEntries([...new Set(["AS-23a", "AS-23b", "AS-23c", ...(linked ? [linked] : [])])].flatMap((id) => {
        const { trigger } = requirementRecord(id);
        if (trigger.kind === "unconditional" ||
            (trigger.kind === "optional-capability" && trigger.capability !== "representative-approval")) return [];
        return [[id, notApplicable("Representative approval is not supported.", {
          condition: { coreLine: trigger.coreLine, condition: trigger.condition },
          evidence,
        })] as const];
      })),
    };
  },
}));
