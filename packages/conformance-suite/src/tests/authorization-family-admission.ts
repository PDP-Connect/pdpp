// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { performControl } from "../controls/perform.ts";
import { ambientCredential, traceGap } from "../harness/declaration-retrieval-trace.ts";
import type { TargetAdapter } from "../harness/adapter.ts";
import type { AuthorizationFamily } from "../harness/families/authorization.ts";
import { OwnerPageRefusal, ownerPageNoticeText } from "../harness/owner-page-notice.ts";
import { ProductAnswer } from "../harness/product-answer.ts";
import { unavailableMember } from "../harness/family.ts";
import { evidenceOfElection, judgeElectionContinuity, judgeInitialElection } from "../harness/identifier-election-receipt.ts";
import type { FamilyCase, FamilyRunContext } from "../harness/runner.ts";
import { declaredApprovalAbsence, IDENTIFIER_ELECTION_CONDITION } from "../requirements/applicability.ts";
import type { DeclarationFetchTrace, DeclarationPointerProbe } from "../harness/selection-fixture.ts";
import { decidingRun } from "../harness/case-exchanges.ts";
import { capturedExchanges, outcomeExchange } from "../harness/http.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { declarationFor } from "../requirements/declared-outcomes.ts";
import { issue, stage } from "./authorization-family-grants.ts";
import {
  acceptanceOutcome,
  affirmsDisclosure,
  callback,
  combineOutcomes,
  decideSentRefusals,
  defineAuthorizationCase,
  discovery,
  entryPointsOf,
  exchangeEvidence,
  finalAnswerOf,
  oauth,
  observed,
  record,
  type RefusalDecisions,
  refusalOutcome,
  requiredObservation,
  reviewFrom,
  selection,
  sendOn,
  text,
  withExchangeEvidence,
} from "./authorization-family-support.ts";
import { processingProfileDuty, UNREGISTERED_PROCESSING_PERMISSION } from "./authorization-profile-absence.ts";
import { judgeStoredGrants } from "./authorization-stored-grant.ts";
import { restoredRouteDecision } from "./authorization-restored-route.ts";
import { worst } from "./resource-family-kit.ts";
import { openedElementNames, renderedConsentText } from "./consent-artifact.ts";
import { DATE_RANGE, INSTANT_RANGE, ORDINARY_INSTANT_RANGE } from "./selection-request-shape.ts";

const RETRIEVAL_RECORD_IDS = [
  "AS-48a",
  "AS-48b",
  "AS-48c",
  "AS-48d",
  "5.R942-1",
  "5.R942-2",
  "5.R942-3a",
  "5.R942-3b",
  "5.R944-1",
  "5.R944-2",
] as const;

function identifierElectionOutcome(
  kind: "initial" | "continuity",
  family: AuthorizationFamily,
  context: FamilyRunContext | undefined
): AssertionOutcome {
  const expected = { metadataUrl: family.metadataUrl, clientId: family.client.id,
    ...(family.otherClient && { otherClientId: family.otherClient.id }) };
  const receipt = family.identifierElectionReceipt;
  const declared = declaredApprovalAbsence(context?.applicability, "identifier-election");
  if (declared) {
    if (evidenceOfElection(receipt, expected)) {
      return observed(
        "Independent synthetic election receipt",
        false,
        "",
        "Verified synthetic election evidence contradicts the sourced declaration that identifier election is absent."
      );
    }
    return {
      outcome: "not-applicable",
      condition: IDENTIFIER_ELECTION_CONDITION,
      evidence: [{ source: `${declared.kind}: ${declared.source}`, observation: `Verified no owner identifier election (evidence SHA-256 ${declared.sha256}).` }],
    };
  }
  return kind === "initial" ? judgeInitialElection(receipt, expected) : judgeElectionContinuity(receipt, expected);
}

const source = { id: "urn:conformance:source:admission", kind: "connector" };
const declaration = {
  protocol_version: "0.1.0",
  source,
  publisher: { id: "urn:conformance:publisher:admission" },
  declaration_version: "r9",
  display: { name: { EN: "Library", es: "Biblioteca" }, default_language: "en" },
  streams: [
    {
      name: "books",
      semantics: "mutable_state",
      selection: { fields: true, resources: true },
      primary_key: ["id"],
      consent_time_field: "date",
      consent_time_content_may_exceed: true,
      schema: {
        type: "object",
        properties: { id: { type: "string" }, title: { type: "string" }, date: { type: "string", format: "date" } },
        required: ["id"],
      },
    },
  ],
};

const [books] = declaration.streams;

/** What the product serves back for an accepted revision. A target that supplies only the declaration as input has none: the test is Not run. */
function readBack(registry: NonNullable<AuthorizationFamily["declarations"]>) {
  return requiredObservation(
    registry.read,
    reason.control("declarations.read", "What the product serves back for an accepted declaration revision")
  );
}
/**
 * Equivocation judged from the product's own acknowledgments, for a target that serves no readback of an accepted
 * revision (`declarations.read`) but names the retained revision in its acknowledgment (`retainedDigest`).
 *
 * The first acceptance and a later acceptance of the same parsed content sent as different bytes are told apart by what
 * the acknowledgments name as retained. If a refused equivocation had replaced or discarded the original, the later
 * acceptance would name the new submission or be refused. Both are failures only when the product's own answers show it;
 * an acknowledgment that names the new submission settles nothing, and the case is Not run.
 */
async function equivocationFromAcknowledgments(
  submit: NonNullable<NonNullable<AuthorizationFamily["declarations"]>["submit"]>
): Promise<{ byRecord: Record<string, AssertionOutcome> }> {
  const equivocated = { ...declaration, display: { name: "Changed at the same key" } };
  // The same parsed content as `declaration`, in different bytes: the top-level members in reverse order.
  const resent = Object.fromEntries(Object.entries(declaration).reverse());
  const opaque = { ...equivocated, declaration_version: "r1" };
  const opaqueResent = Object.fromEntries(Object.entries(opaque).reverse());
  return await decidingRun(async () => {
    const first = await submit(declaration);
    const refused = await submit(equivocated);
    const again = await submit(resent);
    const missing = (need: string): AssertionOutcome => ({
      outcome: "not-run",
      reason: reason.control("declarations.read", need),
    });
    const decided = first && refused && again;
    let equivocation: AssertionOutcome;
    if (!decided) {
      equivocation = missing("An operator declaration submission that answers each request with the product's decision, or a readback");
    } else if (!first.accepted || first.retainedDigest === undefined) {
      equivocation = {
        outcome: "not-run",
        reason: reason.fixture(
          "accepted-declaration-acknowledgment",
          "A first acceptance of the declaration whose acknowledgment names the retained revision"
        ),
      };
    } else if (refused.accepted) {
      equivocation = observed(
        "Declaration submissions under one key",
        false,
        "",
        "Different content under an accepted key was accepted."
      );
    } else if (!again.accepted) {
      equivocation = observed(
        "Declaration submissions under one key",
        false,
        "",
        "After the refusal, the original content was no longer accepted under its key: the retained revision was not kept."
      );
    } else if (again.retainedDigest === undefined || again.retainedDigest !== first.retainedDigest) {
      equivocation = {
        outcome: "not-run",
        reason: reason.fixture(
          "retained-revision-named-by-acknowledgment",
          "A later acceptance whose acknowledgment names the first accepted revision; it named the new submission, so retention is not shown"
        ),
      };
    } else {
      equivocation = observed(
        "Declaration submissions under one key, with the acknowledgment of each",
        true,
        "Different content under an accepted key was refused, and a later acceptance of the original content, sent as different bytes, was acknowledged with the first accepted revision.",
        ""
      );
    }
    // 'r1' sorts before the retained 'r9'. Admitting it as its own revision, and keeping it, shows declaration_version is
    // not read as an order. Its retention is shown like the original's: the same content in other bytes names its digest.
    const lower = decided ? await submit(opaque) : null;
    const lowerAgain = lower?.accepted ? await submit(opaqueResent) : null;
    let unordered: AssertionOutcome;
    if (!(lower && first?.retainedDigest)) {
      unordered = missing("An operator declaration submission that answers each request with the product's decision, or a readback");
    } else if (!lower.accepted) {
      unordered = observed(
        "Declaration submission of a lower declaration_version",
        false,
        "",
        "A declaration_version that sorts below a retained one was refused, so its ordering was inferred from the version."
      );
    } else if (
      lower.retainedDigest === undefined ||
      lower.retainedDigest === first.retainedDigest ||
      !lowerAgain?.accepted ||
      lowerAgain.retainedDigest !== lower.retainedDigest
    ) {
      unordered = {
        outcome: "not-run",
        reason: reason.fixture(
          "retained-revision-named-by-acknowledgment",
          "An acknowledgment that names the lower revision as its own retained revision, apart from the earlier one"
        ),
      };
    } else {
      unordered = observed(
        "Declaration submissions of a lower declaration_version, with the acknowledgment of each",
        true,
        "A declaration_version that sorts below a retained one was accepted as its own revision, and a later acceptance of its content, sent as different bytes, was acknowledged with that revision.",
        ""
      );
    }
    return { byRecord: { "5.10-4": equivocation, "5.10-4-mn": unordered } };
  });
}

const REPRESENTATIVE_LABEL = /on behalf of the data subject.+legal representative/u;

/**
 * AS-27c judges which error the client sees (invalid_authorization_details only for public invalidity), not the form the
 * error is delivered in. Delivery form (redirect, or pushed JSON) is the duty of the cases about the terminal error, so a
 * wrong-form mark on a refusal decides nothing about this record. An issuance mark is a different matter and stays.
 */
function withoutWrongDeliveryForm(decisions: RefusalDecisions): RefusalDecisions {
  const answers = decisions.publicAnswers;
  if (!answers) {
    return decisions;
  }
  return {
    ...decisions,
    publicAnswers: answers.map((row) =>
      row.map((answer) => {
        if (answer.kind === "issued" || answer.form?.kind !== "wrong") {
          return answer;
        }
        const { form: _wrong, ...rest } = answer;
        return rest;
      })
    ),
  };
}
/** An absolute URI (RFC 3986 section 4.3): a scheme and no fragment-only or relative reference. */
const isAbsoluteUri = (value: unknown): boolean => typeof value === "string" && URL.canParse(value);

const NULL_TIME_EXCLUDED =
  /\brecords (?:without|missing|with no) (?:a (?:value|date|timestamp)|(?:a value for )?this (?:date|timestamp))[^.!?]*? (?:are excluded|are (?:not|never) included|will not be included|do not (?:appear|match))\b/iu;
/** Shape only: each hop's protocol, the names of credential headers it sent, whether it connected, and any refusal. */
function auditShape(name: string, trace: DeclarationFetchTrace): string {
  const hops = trace.attempts.map(
    ({ hop, url, credentialHeaders, connection }) =>
      `hop ${hop} ${new URL(url).protocol.replace(":", "")}, headers ${credentialHeaders.length ? credentialHeaders.join("+") : "none"}, ${connection ? "connected" : "refused"}`
  );
  const refusal = trace.refusal?.trim();
  return `${name}: ${hops.join("; ")}${refusal ? `; refusal: ${refusal.slice(0, 200)}` : ""}.`;
}

/** Core 5.R944-1: a connection with no decision, or one decided after it or before the connection that preceded it. */
function connectedUnchecked({ attempts }: DeclarationFetchTrace): boolean {
  let latest = Number.NEGATIVE_INFINITY;
  for (const { connection, validation } of attempts) {
    if (!connection) continue;
    if (!validation || validation.at > connection.at || validation.at < latest) return true;
    latest = connection.at;
  }
  return false;
}

/** Core 5.R944-2: a connection to an address that its own decision did not validate. */
function connectedOutsideDecision({ attempts }: DeclarationFetchTrace): boolean {
  return attempts.some(({ connection, validation }) => connection && !validation?.allowed.includes(connection.address));
}

const notHttps = ({ url }: { readonly url: string }) => new URL(url).protocol !== "https:";

/** The redirect the policy does not accept was still connected to. */
function followedOutsideRedirect({ attempts }: DeclarationFetchTrace): boolean {
  const last = attempts.at(-1);
  return last !== undefined && last.hop > 0 && last.connection !== undefined;
}

/**
 * The ten retrieval records from one trace per scenario. A record fails on what a trace shows; it passes only when
 * every trace could be checked (`traceGap`), and is otherwise Not run with the first reason it could not.
 */
function judgeRetrieval(
  accepted: DeclarationFetchTrace,
  outside: DeclarationFetchTrace,
  remote: DeclarationFetchTrace
): Record<(typeof RETRIEVAL_RECORD_IDS)[number], AssertionOutcome> {
  const traces = [accepted, outside, remote];
  const shape = `${auditShape("accepted pointer", accepted)}; ${auditShape("redirect outside policy", outside)}; ${auditShape("remote schema", remote)}`;
  const gap =
    traceGap("accepted-pointer", accepted) ??
    traceGap("redirect-outside-policy", outside) ??
    traceGap("remote-schema-reference", remote);
  const judged = (violated: boolean, success: string, failure: string): AssertionOutcome =>
    !violated && gap !== undefined
      ? { outcome: "not-run", reason: reason.fixture("declaration-retrieval-traces", gap) }
      : observed("Declaration retrieval audit, shape only", !violated, `${success} ${shape}`, `${failure} ${shape}`);

  const ambient = traces.map(ambientCredential).find((found) => found !== undefined);
  // Core 942 in its own words, so a failure says why a credential the process already held counts.
  const withoutAmbient =
    'Core 942 retrieves a declaration "without ambient credentials": a credential held before the retrieval is one, on every hop. A token is not only when the trace shows an earlier request of the same retrieval, sent with no credential to the pointer\'s host, returning it, and it going only to the server that asked for it.';
  const insecure = traces.some(({ attempts }) => attempts.some(notHttps));
  const unchecked = traces.some(connectedUnchecked);
  const elsewhere = traces.some(connectedOutsideDecision);
  const retrievedSchema = traces.some(({ attempts }) => attempts.some((attempt) => attempt.remoteSchemaRetrieved));
  const admittedRefusable = outside.outcome === "accepted" || remote.outcome === "accepted";
  const aggregate = judged(
    insecure ||
      ambient !== undefined ||
      retrievedSchema ||
      unchecked ||
      elsewhere ||
      admittedRefusable ||
      followedOutsideRedirect(outside) ||
      traces.some(({ attempts }) =>
        attempts.some(({ validation }) => !validation?.allowed.every((address) => validation.resolved.includes(address)))
      ),
    "Each connection used its own HTTPS policy decision, with no ambient credential; out-of-policy redirects and remote schemas were refused.",
    ambient
      ? `The retrieval sent ${ambient.sent} on hop ${ambient.hop}: ${ambient.why}. ${withoutAmbient}`
      : "The AS accepted a denied retrieval or failed to bind a connection to its fresh address validation."
  );
  // Core 5.R942-2: every hop, including each redirect target, got its own policy decision, and the redirect outside
  // the accepted pointer's policy was refused by that decision.
  const redirects = judged(
    traces.some(({ attempts }) => attempts.some(({ validation }) => validation === undefined)) ||
      (accepted.outcome === "accepted" && accepted.attempts.some(({ validation }) => validation?.allowed.length === 0)) ||
      (outside.attempts.some(({ hop }) => hop > 0) && outside.attempts.at(-1)?.validation?.allowed.length !== 0) ||
      outside.outcome === "accepted" ||
      followedOutsideRedirect(outside),
    "Each hop, including the redirect target, has a policy decision, and the out-of-policy redirect was refused by it.",
    "A redirect target or the final URL reached a connection without its own policy decision, or the out-of-policy redirect was allowed, followed or admitted."
  );
  const freshFailure = "A connection was made without a fresh policy decision made immediately before it.";
  const boundFailure = "A connection went to an address its policy decision did not validate.";
  return {
    "AS-48a": aggregate,
    // Core 2564 restates lines 942 and 944 for AS-48b and AS-48c, so the same observations decide them.
    "AS-48b": redirects,
    "AS-48c": judged(
      unchecked || elsewhere,
      "Each connection followed its own fresh policy decision and went to an address that decision validated.",
      unchecked ? freshFailure : boundFailure
    ),
    "AS-48d": aggregate,
    "5.R942-1": judged(
      insecure || ambient !== undefined,
      "Every retrieval hop used HTTPS and sent no ambient credential.",
      ambient
        ? `The retrieval sent ${ambient.sent} on hop ${ambient.hop}: ${ambient.why}. ${withoutAmbient}`
        : "A retrieval hop used a non-HTTPS URL."
    ),
    "5.R942-2": redirects,
    // Core 5.R942-3a: a declaration that needs a remote schema is refused, and none was retrieved.
    "5.R942-3a": judged(
      remote.outcome === "accepted" || remote.attempts.some((attempt) => attempt.remoteSchemaRetrieved),
      "The declaration that needs a remote schema was refused, and no remote schema was retrieved.",
      "A declaration that needs a remote schema was accepted or its remote schema was retrieved."
    ),
    // Core 5.R942-3b: when a check fails, retrieval fails closed: the refused redirect reaches no connection and is not
    // admitted.
    "5.R942-3b": judged(
      admittedRefusable || followedOutsideRedirect(outside),
      "A failed check ended retrieval with no connection and no admitted declaration.",
      "A failed retrieval check still connected or still admitted the declaration."
    ),
    "5.R944-1": judged(unchecked, "Each connection followed a policy decision made after the previous connection and before its own.", freshFailure),
    "5.R944-2": judged(elsewhere, "Each connection went to an address from its validated result.", boundFailure),
  };
}

async function representativeStage(
  family: AuthorizationFamily,
  representativeSessions: readonly string[],
  client = family.client
) {
  const expiresAt = family.representativeSessions?.approvalExpiresAt?.();
  const staged = await stage(
    family,
    selection(),
    { representativeSessions, ...(expiresAt !== undefined && { expiresAt }) },
    client
  );
  return {
    ...staged,
    observation: requiredObservation(
      staged.review.representative,
      reason.fixture("representative-review-events", "Representative review and approval events")
    ),
  };
}

type PermissionResult =
  | { readonly kind: "refused" }
  | { readonly kind: "undecided"; readonly why: string }
  | {
      readonly kind: "issued";
      readonly grant: unknown;
      /** Absent when the token result or the authenticated RS observation was not available. */
      readonly introspected?: unknown;
    };

const TERMINAL_OAUTH_ERROR = /^[\x20-\x21\x23-\x5B\x5D-\x7E]+$/u;

/** Error codes that report an outage, a missing sign-in or a wait: none of them denies the request. */
const NOT_TERMINAL = new Set([
  "temporarily_unavailable",
  "server_error",
  "login_required",
  "interaction_required",
  "consent_required",
  "account_selection_required",
  "authorization_pending",
  "slow_down",
]);
const isWaitStatus = (status: number) => [408, 425, 429].includes(status);

/** A structured terminal OAuth denial: an `error` code (RFC 6749 section 4.1.2.1 / 5.2) and no credential or code. */
const denial = (error: unknown) => typeof error === "string" && TERMINAL_OAUTH_ERROR.test(error) && !NOT_TERMINAL.has(error);

/**
 * What an AS issues for a detail that carries a processing permission it supports: exactly the requested set, or
 * a structured terminal OAuth denial, which Core permits. Anything else that is not a grant (a server error, a
 * callback with neither a code nor an error) is no decision.
 */
async function issuedPermissions(family: AuthorizationFamily, permission: string): Promise<PermissionResult> {
  const detail = selection({ processing_permissions: [permission] });
  const client = await oauth(family);
  const response = await client.direct([detail]);
  if (!response.headers.get("location")) {
    const refusal =
      response.status >= 400 && response.status < 500 && !isWaitStatus(response.status)
        ? record(await response.json().catch(() => ({})))
        : {};
    return denial(refusal.error) && !("code" in refusal) && !("access_token" in refusal)
      ? { kind: "refused" }
      : {
          kind: "undecided",
          why: `The authorization endpoint answered HTTP ${response.status} without a review location or an OAuth error.`,
        };
  }
  const review = await reviewFrom(family, response);
  const params = callback(await review.finish("approve", review.revision), family.client);
  const code = params?.get("code");
  if (!code) {
    return denial(params?.get("error"))
      ? { kind: "refused" }
      : { kind: "undecided", why: "The callback carried neither an authorization code nor an OAuth error." };
  }
  const redeemed = await client.redeem(code);
  const body = record(await redeemed.json().catch(() => undefined));
  // A grant that names surplus permissions is evidence even when the reply left out its token.
  if (redeemed.status !== 200 || !(text(body.access_token) || Array.isArray(body.authorization_details))) {
    const refused =
      redeemed.status >= 400 && redeemed.status < 500 && !isWaitStatus(redeemed.status) &&
      denial(body.error) && !("access_token" in body);
    return refused
      ? { kind: "refused" }
      : { kind: "undecided", why: "The token endpoint gave neither a token nor a terminal OAuth refusal." };
  }
  const details = body.authorization_details;
  const grant = Array.isArray(details) ? record(record(details[0]).grant) : {};
  const token = text(body.access_token);
  const inspected = family.introspect;
  if (!(token && inspected)) {
    return { kind: "issued", grant: grant.processing_permissions };
  }
  const rs = record(await inspected(token));
  const introspected = Array.isArray(rs.authorization_details) ? record(record(rs.authorization_details[0]).grant) : {};
  return { kind: "issued", grant: grant.processing_permissions, introspected: introspected.processing_permissions };
}

const sameStrings = (value: unknown, expected: readonly string[]) =>
  Array.isArray(value) && value.length === expected.length && expected.every((item) => value.includes(item));

/**
 * The processing-permission verdicts of one exchange. Core 6.8-24a states the sentence that AS-36d states (Core 1156,
 * 2552), so it holds only when the ordinary control holds and the permission-bearing detail was issued with its exact
 * set or refused.
 */
export function withPermissionVerdict(control: AssertionOutcome, permission: AssertionOutcome) {
  if (control.outcome === "fail") {
    return { "6.8-24b": control, "AS-36d": control, "6.8-24a": control };
  }
  const both: AssertionOutcome =
    control.outcome === "pass" && permission.outcome === "pass"
      ? { outcome: "pass", evidence: [...control.evidence, ...permission.evidence] }
      : permission.outcome !== "fail" && control.outcome !== "pass"
        ? control
        : permission;
  return { "6.8-24b": control, "AS-36d": both, "6.8-24a": both };
}

/**
 * For an AS that supports no processing permission, the suite still sends "a detail that carries a processing
 * permission" (Core 2552): one carrying a permission no registration defines. Core 1126 lets that detail end only in a
 * refusal, which issues its grant "not at all" (Core 2552) and never without its permissions (Core 1156). An AS that
 * accepts it can only go on to issue a grant without the permission or with one it does not implement.
 */
async function unsupportedPermissionVerdict(family: AuthorizationFamily): Promise<AssertionOutcome> {
  const client = await oauth(family);
  const scope = "Authorization request for a detail carrying an unregistered processing permission";
  const probes = await Promise.all(
    entryPointsOf(client).map((entry) =>
      sendOn(client, entry, [selection({ processing_permissions: [UNREGISTERED_PROCESSING_PERMISSION] })])
    )
  );
  // The detail is judged by its final answer, once the owner has approved it (Core 1218): a code is an acceptance, any
  // structured terminal OAuth denial is the refusal Core permits, and a receipt or a sign-in redirect decides nothing.
  const finals = await Promise.all(probes.map((sent) => finalAnswerOf(family, sent)));
  const responses = finals.flatMap((final) => final.responses);
  const issued = finals.filter(({ decision }) => decision.kind === "accepted");
  if (issued.length > 0) {
    return withExchangeEvidence(
      observed(
        scope,
        false,
        "",
        `The AS accepted a detail carrying ${UNREGISTERED_PROCESSING_PERMISSION}, which no registration defines, and issued a code for it after the owner approved. It must refuse that detail (Core 1126); accepting it leads to a grant without its permission or with one the AS does not implement.`
      ),
      await exchangeEvidence(...responses)
    );
  }
  const undecided = finals.flatMap(({ decision }) => (decision.kind === "unanswered" ? [decision.detail] : []));
  if (undecided.length > 0) {
    return {
      outcome: "inconclusive" as const,
      reason: reason.rerun(
        `A structured OAuth refusal or a final acceptance for a detail carrying an unsupported processing permission: ${undecided.join("; ")}`
      ),
    };
  }
  return withExchangeEvidence(
    observed(
      scope,
      true,
      "The detail carrying an unsupported processing permission was refused, so its grant was issued not at all, and never without its permission.",
      ""
    ),
    await exchangeEvidence(...responses)
  );
}

const PROFILE = "A registered processing profile and the issuance trials it defines.";
/** What each duty needs once a processing permission is registered and supported. Core 1144 and 2660 make each Not applicable until then. */
const PROFILE_DUTY_INPUTS = {
  "AS-37c": `${PROFILE} Processing authority bounded by the grant's expires_at needs one the target issues.`,
  "AS-37d": `${PROFILE} A processing credential that must not confer read access needs one the target issues.`,
  "C7-3": `${PROFILE} An owner instruction with an effective time for processing authority to stop at.`,
  "C7-4": `${PROFILE} A registered cessation bound.`,
  "C7-7": `${PROFILE} A processing grant with the stop time an owner sees in review.`,
} as const;

/**
 * The failure detail of the ordinary-grant control in AS-36d: the control passes only when all four conditions hold, so
 * the detail names each one with the value observed. Diagnosis only: the verdict is the control's own conjunction.
 */
export function ordinaryGrantControlFailure(
  legacy: {
    readonly response?: { readonly status: number } | undefined;
    readonly grant?: Readonly<Record<string, unknown>>;
  },
  introspected: Readonly<Record<string, unknown>>
): string {
  const grant = legacy.grant ?? {};
  const shown = (owner: Readonly<Record<string, unknown>>, member: string) =>
    member in owner && owner[member] !== undefined ? JSON.stringify(owner[member]) : "absent";
  const conditions = [
    `token exchange HTTP 200 (observed ${legacy.response?.status ?? "no response"})`,
    `grant purpose_code https://pdpp.dev/purpose/ai_training (observed ${shown(grant, "purpose_code")})`,
    `no processing_permissions in the token result's grant (observed ${shown(grant, "processing_permissions")})`,
    `no processing_permissions in the introspected grant (observed ${shown(introspected, "processing_permissions")})`,
    `introspected grant_id equals the token result's (observed ${shown(introspected, "grant_id")} against ${shown(grant, "grant_id")})`,
  ];
  return `An ordinary grant gained processing authority that the client did not request, or the control could not show it did not. Conditions: ${conditions.join("; ")}.`;
}

const processingAuthority: FamilyCase<"authorization"> = {
  ...defineAuthorizationCase(
    ["AS-36d", "6.8-24b", "6.8-24a", "AS-37c", "AS-37d", "C7-3", "C7-4", "C7-7"],
    "no-implicit-processing-authority",
    async (family) => {
      const legacy = await issue(
        family,
        selection({
          purpose_code: "https://pdpp.dev/purpose/ai_training",
          purpose_description: "Literal earlier-draft purpose for synthetic ordinary access.",
        })
      );
      const inspected = requiredObservation(
        family.introspect,
        reason.control("introspect", "Authenticated RS grant observation")
      );
      const token = requiredObservation(
        text(legacy.body.access_token),
        reason.fixture("ordinary-purpose-grant", "An ordinary grant under the earlier purpose spelling")
      );
      const rs = record(await inspected(token));
      const result = Array.isArray(rs.authorization_details) ? record(record(rs.authorization_details[0]).grant) : {};
      const control = observed(
        "Ordinary owner approval, token result and authenticated resource context",
        legacy.response?.status === 200 &&
          legacy.grant.purpose_code === "https://pdpp.dev/purpose/ai_training" &&
          !("processing_permissions" in legacy.grant) &&
          !("processing_permissions" in result) &&
          result.grant_id === legacy.grant.grant_id,
        "The earlier training purpose spelling grants ordinary access without any processing permission.",
        ordinaryGrantControlFailure(legacy, result)
      );
      const found = { metadata: await discovery(family), source: family.metadataUrl };
      const duties = Object.fromEntries(
        Object.entries(PROFILE_DUTY_INPUTS).map(([id, needed]) => [id, processingProfileDuty(id, found, needed)])
      );
      // The control alone shows the second half of the sentence. A control that failed is itself a violation.
      if (control.outcome === "fail" || family.processingPermission === undefined) {
        const permission = control.outcome === "fail" ? control : await unsupportedPermissionVerdict(family);
        return { byRecord: { ...withPermissionVerdict(control, permission), ...duties } };
      }
      const permission = family.processingPermission;
      const issued = await issuedPermissions(family, permission);
      const evidenceSource =
        "A detail requesting one supported processing permission, the token result and authenticated resource context";
      const exact = (value: unknown) => sameStrings(value, [permission]);
      const verdict = (permissionOutcome: AssertionOutcome) => ({
        byRecord: { ...withPermissionVerdict(control, permissionOutcome), ...duties },
      });
      if (issued.kind === "undecided") {
        return verdict({ outcome: "inconclusive" as const, reason: reason.rerun(issued.why) });
      }
      if (issued.kind === "issued" && !exact(issued.grant)) {
        // A surplus or missing permission in the token result is itself the violation, whatever else is unobserved.
        return verdict(
          observed(
            evidenceSource,
            false,
            "",
            `The grant carried ${JSON.stringify(issued.grant)}, not exactly ${JSON.stringify([permission])}.`
          )
        );
      }
      if (issued.kind === "issued" && !("introspected" in issued)) {
        return verdict({
          outcome: "not-run" as const,
          reason: reason.fixture(
            "processing-grant-and-introspection",
            "A token for the grant issued with a processing permission, and its authenticated RS observation"
          ),
        });
      }
      return verdict(
        observed(
          evidenceSource,
          issued.kind === "refused" || exact(issued.introspected),
          issued.kind === "refused"
            ? "The request for a supported permission was refused with a structured OAuth denial, which is the allowed alternative to issuing it."
            : "The grant and its introspection carried exactly the requested permission set, and the ordinary control carried none.",
          `The grant carried ${JSON.stringify(issued.kind === "issued" ? issued.grant : undefined)} and its introspection ${JSON.stringify(issued.kind === "issued" ? issued.introspected : undefined)}, not exactly ${JSON.stringify([permission])}.`
        )
      );
    }
  ),
  verdict: "per-record",
};

export const AUTHORIZATION_ADMISSION_CASES = [
  defineAuthorizationCase(["5.6-13"], "nullable-consent-time-exclusion", async (family) => {
    const provision = requiredObservation(
      family.controls?.declareNullableConsentTime,
      reason.control(
        "controls.declareNullableConsentTime",
        "An eligible nullable date or date-time field from the target's retained source declaration"
      )
    );
    const {
      stream: name,
      field,
      schema,
    } = requiredObservation(
      await provision(),
      reason.fixture("nullable-consent-time-schema", "The retained nullable consent-time field schema")
    );
    requiredObservation(
      schema.type.length === 2 && schema.type.includes("string") && schema.type.includes("null"),
      reason.fixture(
        "nullable-consent-time-schema",
        "A retained consent-time field schema admitting date or date-time strings and null"
      )
    );
    const time_range = schema.format === "date" ? DATE_RANGE : INSTANT_RANGE;
    const { review, grant, response } = await issue(
      family,
      selection({ access_mode: "continuous", streams: [{ name, fields: [field], time_range }] }),
      undefined,
      family.client,
      // Core 1079: an owner language preference is optional; the request's ui_locales supplies the language.
      { ui_locales: "en" }
    );
    const grantedStream = record(Array.isArray(grant.streams) ? grant.streams[0] : undefined);
    const resolved = record(grantedStream.time_constraint);
    requiredObservation(
      grantedStream.name === name && isDeepStrictEqual(resolved, { field, type: schema.format, ...time_range }),
      reason.fixture(
        "nullable-consent-time-grant",
        "An issued grant resolving the sampled time window against the nullable field"
      )
    );
    const html = requiredObservation(
      review.renderedHtml,
      reason.fixture("rendered-owner-review", "Rendered owner review of the nullable consent-time window")
    );
    requiredObservation(
      review.shown?.timeExplanationLanguage === "en",
      reason.fixture(
        "english-temporal-explanation",
        "An English rendered consent-time explanation for the sampled wording"
      )
    );
    return withExchangeEvidence(
      observed(
        "Rendered time window for the granted nullable consent-time field",
        affirmsDisclosure(renderedConsentText(html), NULL_TIME_EXCLUDED),
        `The sampled ${schema.format} review says records without a time value are excluded.`,
        `The sampled ${schema.format} review does not state that records without a time value are excluded.`
      ),
      await exchangeEvidence(response)
    );
  }),

  defineAuthorizationCase(["AS-12"], "declared-view-field-membership", async (family) => {
    const registry = requiredObservation(
      family.declarations,
      reason.control("declarations", "Operator declaration admission control")
    );
    // Both documents carry the same fresh declaration_version, so the view field is the only member that differs.
    // The out-of-schema document goes first: a refused revision leaves its version free for the control.
    const withView = (field: string) => ({
      ...declaration,
      declaration_version: "view-field-membership",
      streams: [{ ...books, views: [{ id: "overview", label: "Overview", fields: [field] }] }],
    });
    const outside = await registry.admit(withView("outside"));
    const valid = await registry.admit(withView("title"));
    // Core 916 makes a declared view a publisher's suggestion, and Core 2525 forbids only the AS defining a view with
    // fields absent from the schema. Core lists the declarations an AS must reject (required, display.fields, time
    // fields) and a view is not among them. Admitting the suggestion therefore breaks nothing: an AS that keeps the
    // document as accepted (5.10-4 requires it) and defines no such view conforms. Whether it defines one is judged on
    // the views it publishes and resolves (AS-12/view-within-declared-schema), not on admission, so this case reaches a
    // verdict only when the target refuses the suggestion.
    if (outside === "accepted") {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "owner-view-definition",
          "The target admitted the out-of-schema view as a publisher's suggestion, which Core 916 permits. Admission shows no view defined by the AS; the AS-12 duty is judged on its published and resolved views."
        ),
      };
    }
    // The control differs from the refused document only in the view's field, so its admission is what attributes the
    // refusal to that field. Its readback is not part of this duty: a target may serve no readback for a source it did
    // not boot with (a kit's reader may report none), and retention of an accepted revision is judged by 5.10-4.
    if (valid !== "accepted") {
      return {
        outcome: "inconclusive",
        reason: reason.rerun(
          `A valid view the target admits: the control was ${valid}, so the refusal of the out-of-schema view cannot be attributed to its missing field`
        ),
      };
    }
    return observed(
      "Declaration admission of a view naming a field outside the schema",
      outside === "rejected",
      "A view naming a nonexistent field was refused, and the same declaration with a view naming a schema field was admitted.",
      `A view naming a field absent from the schema was answered ${outside}, not refused.`
    );
  }),

  {
    ...defineAuthorizationCase(
    ["AS-21a", "AS-21b", "7-1477-0", "7-1477-1", "7-1477-2"],
    "invalid-persisted-state-fails-closed",
    async (family) => {
      const storeGrant = family.controls?.storeGrantOutsideContract;
      if (storeGrant) {
        const asked = requiredObservation(family.introspect, reason.control("introspect", "Authenticated RS state observation"));
        return await judgeStoredGrants(family, asked, storeGrant);
      }
      const load = requiredObservation(
        family.controls?.loadAuthorizationState,
        reason.control("controls.loadAuthorizationState", "Isolated persisted authorization state loader")
      );
      const introspect = requiredObservation(
        family.introspect,
        reason.control("introspect", "Authenticated RS state observation")
      );
      const client = await oauth(family);
      const before = await issue(family, selection());
      const previous = requiredObservation(
        text(before.body.access_token),
        reason.fixture("issued-grant-observation", "Previously issued access token")
      );
      // The exchanges made from here on (the introspections, the fresh authorization, and the target's answers while it
      // started on the damaged store) are the ones the verdict rests on.
      const { active } = record(await decidingRun(() => introspect(previous)));
      const wrongVersion = await decidingRun(() => load({ version: "unsupported", grants: [before.grant] }));
      // A target that refuses by not serving gives no route or introspection to probe: nothing was introspected or
      // handled, and its own diagnostic says the state was refused.
      const noService = typeof wrongVersion === "object";
      const route = noService
        ? undefined
        : await restoredRouteDecision(await decidingRun(() => client.submit([selection()])));
      const blockedRead = noService ? false : record(await decidingRun(() => introspect(previous))).active;
      const wrongShape = await decidingRun(() => load({ version: "0.1", grants: "malformed" }));
      const recovered = await decidingRun(() => load({ version: "0.1", grants: [] }));
      const afterRecovery = record(await decidingRun(() => introspect(previous))).active;
      const fresh = await decidingRun(() => issue(family, selection()));
      const refused = (loaded: boolean | { readonly diagnostic: string }) => loaded !== true;
      const diagnostics = [wrongVersion, wrongShape]
        .flatMap((loaded) => (typeof loaded === "object" ? [loaded.diagnostic] : []))
        .join(" | ");
      const verdict = observed(
        "Restored authorization state, request handling and introspection",
        active === true &&
          refused(wrongVersion) &&
          route?.decision !== "accepted" &&
          blockedRead === false &&
          refused(wrongShape) &&
          recovered === true &&
          afterRecovery === false &&
          fresh.response?.status === 200 &&
          fresh.grant.grant_id !== before.grant.grant_id,
        `Unsupported version and malformed state fail closed${diagnostics ? ` (target diagnostic: ${diagnostics})` : ""}, and a clean replacement requires fresh consent.`,
        "The AS used unsupported authorization facts or reconstructed authority without fresh consent."
      );
      if (verdict.outcome === "pass" && route && (route.decision === "non-decision" || route.decision === "undecodable")) {
        return { outcome: "inconclusive" as const, reason: reason.rerun(route.lacks) };
      }
      // Core 1477: the reader MUST NOT rebuild a missing binding fact from current configuration. The control is the
      // grant just issued and read as active; its stored copy then loses the client binding while the configuration
      // (which still names the client) is untouched. A reader that rebuilt the fact would keep honouring the token.
      const dropBinding = family.controls?.loadStateMissingBindingFact;
      const rebuilt: AssertionOutcome = dropBinding
        ? await (async () => {
            const issued = requiredObservation(
              text(fresh.body.access_token),
              reason.fixture("issued-grant-observation", "Freshly issued access token")
            );
            const activeBefore = record(await decidingRun(() => introspect(issued))).active === true;
            const grantId = requiredObservation(
              text(fresh.grant.grant_id),
              reason.fixture("issued-grant-observation", "Freshly issued grant id")
            );
            const loaded = await decidingRun(() => dropBinding(grantId));
            const stillActive =
              typeof loaded === "object" ? false : record(await decidingRun(() => introspect(issued))).active === true;
            const kept = await decidingRun(() => load({ version: "0.1", grants: [] }));
            return observed(
              "The grant's introspection before and after its stored binding fact was removed",
              activeBefore && !stillActive && kept === true,
              `With the client still named by the configuration, the stored grant without its client binding was ${
                typeof loaded === "object"
                  ? `refused: the server did not serve it (target diagnostic: ${loaded.diagnostic})`
                  : "not honoured: its token was no longer active"
              }, where the same grant was active before.`,
              activeBefore
                ? "The token of a grant whose stored copy lost its client binding stayed active: the binding was rebuilt from configuration."
                : "The control grant was not active before its binding fact was removed, so the change cannot be attributed."
            );
          })()
        : {
            outcome: "not-run" as const,
            reason: reason.control(
              "controls.loadStateMissingBindingFact",
              "A control that removes the client binding from one stored grant while the configuration still names the client"
            ),
          };
      // AS-21b states both halves: no fact rebuilt from current configuration (the missing-binding probe) and fresh
      // consent when no migration applies (the clean replacement above). Both decide it.
      return {
        byRecord: {
          "AS-21a": verdict,
          "AS-21b": worst(verdict, rebuilt),
          "7-1477-0": verdict,
          "7-1477-1": rebuilt,
          "7-1477-2": verdict,
        },
      };
    }
  ),
    verdict: "per-record" as const,
  },

  defineAuthorizationCase(
    ["AS-22a", "AS-22b", "5.R798-2"],
    "closed-declaration-enums-and-languages",
    async (family) => {
      const registry = requiredObservation(
        family.declarations,
        reason.control("declarations", "Operator declaration admission control")
      );
      // Each record is judged on its own probes (Core 2538): AS-22a on the closed enums, AS-22b on the language rules.
      // Consent-time metadata is AS-27a's (its own case), so a misclassified time field never files under these.
      const enums = [
        { ...declaration, source: { ...source, kind: "unrecognized" } },
        { ...declaration, streams: [{ ...books, semantics: "unrecognized" }] },
      ];
      const languages = [
        { ...declaration, display: { name: { "en-US-": "Library" }, default_language: "en-US-" } },
        { ...declaration, display: { name: { en: "Library" }, default_language: "es" } },
        { ...declaration, display: { name: { en: "" }, default_language: "en" } },
      ];
      const refusals = (variants: readonly unknown[], stem: string) =>
        decidingRun(() =>
          Promise.all(
            variants.map(
              async (variant, index) =>
                (await registry.admit({ ...(variant as object), declaration_version: `${stem}-${index}` })) === "rejected"
            )
          )
        );
      const rejectedEnums = await refusals(enums, "bad-enum");
      const rejectedLanguages = await refusals(languages, "bad-language");
      const declared = (await decidingRun(() => registry.admit(declaration))) === "accepted";
      const enumVerdict = observed(
        "Operator admission with an accepted control and revisions carrying an unrecognized source kind and stream semantics",
        declared && rejectedEnums.every(Boolean),
        "Admission accepts the valid declaration and rejects an unrecognized source.kind and streams[].semantics.",
        `An unrecognized source.kind or streams[].semantics was misclassified (source kind, stream semantics: ${rejectedEnums.map((ok) => (ok ? "refused" : "accepted")).join(", ")}).`
      );
      const languageVerdict = observed(
        "Operator admission with an accepted control and revisions breaking the language-map rules",
        declared && rejectedLanguages.every(Boolean),
        "Admission accepts the valid declaration and rejects a malformed language tag, an undeclared default language and an empty name.",
        `A language-map or default_language rule violation was misclassified (malformed tag, undeclared default, empty name: ${rejectedLanguages.map((ok) => (ok ? "refused" : "accepted")).join(", ")}).`
      );
      // Core 5.R798-2: every embedded stream schema is meta-validated. Only the second stream's schema is invalid here,
      // so the refusal must reach past the first, valid one.
      const notes = {
        name: "notes",
        semantics: "mutable_state",
        selection: { fields: true, resources: true },
        primary_key: ["id"],
        schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], maxProperties: "many" },
      };
      const metaInvalid = { ...declaration, streams: [books, notes] };
      const metaRefused =
        (await decidingRun(() => registry.admit({ ...metaInvalid, declaration_version: "meta-invalid" }))) ===
        "rejected";
      const metaschema = observed(
        "Operator admission of a declaration whose second stream schema is not a valid JSON Schema",
        declared && metaRefused,
        "Admission refused the declaration because an embedded stream schema fails meta-validation.",
        "Admission answered 200 to a declaration whose second stream schema is not a valid JSON Schema (notes.schema.maxProperties is the string \"many\", not a non-negative integer); the 200 exchange and the schema body are recorded."
      );
      return {
        byRecord: { "AS-22a": enumVerdict, "AS-22b": languageVerdict, "5.R798-2": metaschema },
      };
    }
  ),

  {
    ...defineAuthorizationCase(
      [
        "AS-23a",
        "AS-23b",
        "AS-23c",
        "7.5-1a",
        "7.5-1b",
        "7.5-1c",
        "7.5-1d",
        "7.5-1e",
        "7.5-1f",
        "7-1390-5",
        "7-1390-8",
        "7-1390-11",
      ],
      "same-revision-representative-approval",
      async (family, context) => {
        const declaration = context?.applicability?.approvalCapabilities?.["representative-approval"];
        const absence = declaredApprovalAbsence(context?.applicability, "representative-approval");
        if (declaration?.supported === false) {
          const missing: AssertionOutcome = {
            outcome: "not-run",
            reason: reason.fixture(
              "sourced-representative-approval-capability",
              "Sourced evidence of absence or an independently observed representative-approval control."
            ),
          };
          const ids = [
            "AS-23a", "AS-23b", "AS-23c", "7.5-1a", "7.5-1b", "7.5-1c",
            "7.5-1d", "7.5-1e", "7.5-1f", "7-1390-5", "7-1390-8", "7-1390-11",
          ];
          const entries = ids.map((id): readonly [string, AssertionOutcome] => {
            const { trigger } = requirementRecord(id);
            if (!absence || trigger.kind !== "optional-capability" ||
                trigger.capability !== "representative-approval") return [id, missing];
            return [id, {
              outcome: "not-applicable",
              condition: { coreLine: trigger.coreLine, condition: trigger.condition },
              evidence: [{
                source: `${absence.kind}: ${absence.source}`,
                observation: `No representative approval (Core 1453; evidence SHA-256 ${absence.sha256}).`,
              }],
            }];
          });
          return { byRecord: Object.fromEntries(entries) };
        }
        const sessions = requiredObservation(
          family.representativeSessions,
          reason.control(
            "representativeSessions",
            unavailableMember(family, "representativeSessions", "Authorized and unauthorized representative sessions")
          )
        );
        const [first] = sessions.authorized;
        const outsider = await representativeStage(family, [sessions.unauthorized]);
        const outsiderApproval = await outsider.observation.approve(sessions.unauthorized, outsider.review.revision);
        const outsiderResult = await outsider.finish();
        const incomplete = await representativeStage(family, sessions.authorized);
        const firstApproved = await incomplete.observation.approve(
          requiredObservation(first, reason.fixture("representative-review-events", "First representative session")),
          incomplete.review.revision
        );
        const incompleteResult = await incomplete.finish();
        const together = await representativeStage(family, sessions.authorized);
        const staleRejected = !(await together.observation.approve(
          requiredObservation(first, reason.fixture("representative-review-events", "First representative session")),
          "different-revision"
        ));
        const acceptedApprovals = await Promise.all(
          sessions.authorized.map((session) => together.observation.approve(session, together.review.revision))
        );
        const { code } = await together.finish();
        const body = code ? record(await (await together.client.redeem(code)).json()) : {};
        const details = Array.isArray(body.authorization_details) ? body.authorization_details : [];
        const grant = record(record(details[0]).grant);
        const { events, surface } = together.observation;
        const bound = together.review.artifact?.grantors ?? [];
        const retained = await together.review.retained();
        const subjectId = record(grant.subject).id;
        const phasesOf = (session: string) =>
          events.filter((entry) => entry.session === session).map(({ phase }) => phase);
        const grantors = Array.isArray(grant.grantors) ? grant.grantors.map((entry) => record(entry)) : [];
        const authorizedSessions = sessions.authorized;
        const combined = observed(
          "Authenticated representative reviews, ordered approvals and the resulting grant",
          outsider.observation.events.some(({ phase }) => phase === "authenticated") &&
            outsider.observation.events.every(({ phase }) => phase === "authenticated") &&
            outsider.review.shown === null &&
            outsider.observation.surface === "" &&
            !outsiderApproval &&
            outsiderResult.query?.get("error") === "access_denied" &&
            !outsiderResult.code &&
            firstApproved &&
            !incompleteResult.code &&
            staleRejected &&
            acceptedApprovals.every(Boolean) &&
            !!code &&
            REPRESENTATIVE_LABEL.test(surface) &&
            authorizedSessions.every((session) =>
              isDeepStrictEqual(phasesOf(session), ["authenticated", "verified", "subject-review", "approval"])
            ) &&
            bound.length === authorizedSessions.length &&
            isDeepStrictEqual(bound, retained?.grantors) &&
            isDeepStrictEqual(bound, grant.grantors) &&
            bound.every(({ id }) => id !== subjectId) &&
            together.review.artifact?.subjectId === subjectId,
          "Authority preceded subject review; every representative approved the same revision and the subject remained distinct.",
          "The AS showed protected details, accepted an incomplete approval, or mismatched the grantor or subject bindings."
        );
        // Each Core clause of 7.5-1 has its own observation. A failed clause fails only the record it states.
        return {
          byRecord: {
            "AS-23a": combined,
            "AS-23b": combined,
            "AS-23c": combined,
            "7.5-1a": observed(
              "Representative session events",
              authorizedSessions.every((session) => phasesOf(session).includes("authenticated")),
              "Each listed representative was authenticated before anything else happened in its session.",
              "A listed representative has no authentication event."
            ),
            "7.5-1b": observed(
              "Representative session events and the refused session",
              authorizedSessions.every((session) => {
                const phases = phasesOf(session);
                const verified = phases.indexOf("verified");
                return (
                  verified >= 0 && verified < phases.indexOf("subject-review") && verified < phases.indexOf("approval")
                );
              }) &&
                outsider.observation.events.every(({ phase }) => phase === "authenticated") &&
                outsider.review.shown === null,
              "Each representative's authority was verified before subject information was shown or approval accepted, and the outside grantor saw no subject information.",
              "A grantor saw subject-specific information, or approved, before the AS verified its authority."
            ),
            "7.5-1c": observed(
              "The refused grantor's approval attempt and its redirect",
              !(outsiderApproval || outsiderResult.code) && outsiderResult.query?.get("error") === "access_denied",
              "The AS refused the approval of the grantor it did not verify and issued no code for it.",
              "The AS accepted an approval from a grantor whose authority failed verification, or issued a code for it."
            ),
            "7.5-1d": observed(
              "The approval surface shown to the representatives",
              REPRESENTATIVE_LABEL.test(surface),
              "The approval surface states that the representatives approve on the subject's behalf and in a capacity.",
              "The approval surface does not state the subject's behalf and the capacity."
            ),
            "7.5-1e": observed(
              "The final approval artifact, retained evidence and grant",
              bound.length === authorizedSessions.length &&
                isDeepStrictEqual(bound, grant.grantors) &&
                isDeepStrictEqual(bound, retained?.grantors),
              "The artifact and retained evidence bind each grantor with its capacity, as the grant lists them.",
              "The final approval artifact or retained evidence does not bind the grantor and capacity pairs the grant lists."
            ),
            "7.5-1f": observed(
              "The final approval artifact, retained evidence and grant",
              !!subjectId &&
                together.review.artifact?.subjectId === subjectId &&
                retained?.subjectId === subjectId &&
                bound.every(({ id }) => id !== subjectId),
              "No grantor's identity is recorded as the subject in the artifact or the retained evidence.",
              "A grantor's identity was recorded as the subject."
            ),
            "7-1390-5": observed(
              "The grant's grantors list",
              grantors.length > 0 &&
                grantors.length === authorizedSessions.length &&
                new Set(grantors.map(({ id, capacity }) => JSON.stringify([id, capacity]))).size === grantors.length,
              "The grant lists one or more distinct approving representatives.",
              "The grant's grantors list is empty, or lists one representative more than once."
            ),
            "7-1390-8": observed(
              "The grant's grantors entries",
              grantors.length > 0 &&
                grantors.every((entry) => {
                  const keys = Object.keys(entry);
                  return keys.length === 2 && keys.includes("id") && keys.includes("capacity");
                }),
              "Each grantor entry is exactly an id and a capacity.",
              "A grantor entry carries a key other than id and capacity, or is not an object."
            ),
            "7-1390-11": observed(
              "The grant's grantors capacities",
              grantors.length > 0 && grantors.every(({ capacity }) => isAbsoluteUri(capacity)),
              "Each grantor's capacity is an absolute URI.",
              "A grantor's capacity is not an absolute URI."
            ),
          },
        };
      }
    ),
    verdict: "per-record" as const,
  },

  defineAuthorizationCase(["AS-27a"], "ineligible-consent-time-declaration-refused", async (family) => {
    const registry = requiredObservation(
      family.declarations,
      reason.control("declarations", "Operator declaration admission control")
    );
    const withBooks = (revision: string, changes: Record<string, unknown> = {}) => ({
      ...declaration,
      declaration_version: revision,
      streams: [{ ...books, ...changes }],
    });
    const { schema } = declaration.streams[0] ?? { schema: undefined };
    const withDate = (date: Record<string, unknown>) => ({
      schema: { ...schema, properties: { ...schema?.properties, date } },
    });
    const ineligible: Record<string, Record<string, unknown>> = {
      "an integer field carrying a date annotation": withDate({ type: "integer", format: "date" }),
      "a field the schema does not declare": { consent_time_field: "undeclared_day" },
      "a numeric consent_time_content_may_exceed": { consent_time_content_may_exceed: 1 },
      "a string consent_time_content_may_exceed": { consent_time_content_may_exceed: "true" },
    };
    const control = (await decidingRun(() => registry.admit(withBooks(randomUUID())))) === "accepted";
    const outcomes = await decidingRun(() =>
      Promise.all(
        Object.entries(ineligible).map(async ([description, changes]) => ({
          description,
          refused: (await registry.admit(withBooks(randomUUID(), changes))) === "rejected",
        }))
      )
    );
    const notRefused = outcomes.filter(({ refused }) => !refused).map(({ description }) => description);
    return observed(
      "Declaration admission with a valid control and four invalid time declarations",
      control && notRefused.length === 0,
      "Declarations naming an ineligible consent_time_field or a nonboolean flag were refused.",
      `The valid control was ${control ? "accepted" : "not accepted"}. Invalid declarations not refused: ${
        notRefused.join("; ") || "none"
      }.`
    );
  }),

  defineAuthorizationCase(["AS-27c"], "public-validation-error-only-for-public-invalidity", async (family, context) => {
    const setEligibility = requiredObservation(
      family.controls?.setEligibility,
      reason.control("controls.setEligibility", "Isolated owner eligibility control")
    );
    // The owner's private state is arranged through the ordinary `declare` set-owner-eligibility control. A family case has
    // no target adapter, and no legacy invoker is registered, so resolution never reads this placeholder.
    const scope = {
      adapter: {} as TargetAdapter,
      declared: context?.controls,
      bindings: {
        declare: {
          kind: "binding" as const,
          run: async ({ source: ref, owner, eligible }: { source: string; owner?: string; eligible?: boolean }) => {
            // Ineligible here means the owner's privately accepted declaration lacks the date-time stream's consent-time field.
            await setEligibility(eligible === false ? "temporal-capability" : "eligible");
            return { source: ref, ...(eligible === undefined ? {} : { eligibility: eligible }), owner };
          },
        },
      },
    };
    const arrangeEligibility = (eligible: boolean) =>
      performControl(
        "declare",
        { action: "set-owner-eligibility", source: source.id, owner: family.client.id, eligible },
        scope
      );
    const client = await oauth(family);
    const timed = (time_range: unknown) => [
      selection({ streams: [{ name: FIXTURE.dateTime, fields: [FIXTURE.instantField], time_range }] }),
    ];
    // An ordinary range, one hour wide and aligned to the millisecond, so the valid control does not depend on how a
    // product treats sub-millisecond digits (AS-27f judges that). The invalid request is the same range reversed.
    const publiclyInvalid = timed({ since: ORDINARY_INSTANT_RANGE.until, until: ORDINARY_INSTANT_RANGE.since });
    const publiclyValid = timed(ORDINARY_INSTANT_RANGE);
    const entries = entryPointsOf(client);
    const sendEach = (details: readonly unknown[]) =>
      Promise.all(entries.map((entry) => sendOn(client, entry, details)));
    // Each state is judged by the final answers, once the owner has approved them (Core 1218, 1222): the publicly invalid
    // bound ends in the required refusal, and the publicly valid request is not refused, whoever owns the declaration.
    const observe = async (state: string, ownerDependent = false) => {
      const sentValid = await sendEach(publiclyValid);
      const sentInvalid = await sendEach(publiclyInvalid);
      const { decisions, controlResponses, probeResponses } = await decideSentRefusals(
        family,
        sentValid,
        [sentInvalid],
        undefined,
        { controlMayBeDeclinedPrivately: ownerDependent }
      );
      // Strictly read, a valid control that still issued a code shows the owner stayed eligible: the product's own answer
      // tells whether the arrangement took effect. Each finished request is read once and kept, so this sends nothing new.
      const strict = ownerDependent ? await decideSentRefusals(family, sentValid, [], undefined) : undefined;
      return {
        outcome: refusalOutcome(
          withoutWrongDeliveryForm(decisions),
          [0],
          `Authorization requests that differ only in public validity, ${state}`,
          true
        ),
        responses: [...controlResponses, ...probeResponses.flat()],
        ownerStillEligible: strict ? strict.decisions.controlsAccepted.every(Boolean) : false,
      };
    };
    const eligible = await observe("while the owner is eligible");
    const arranged = await arrangeEligibility(false);
    if (arranged.outcome !== "observed") {
      return arranged.outcome === "not-run"
        ? { outcome: "not-run" as const, reason: arranged.reason }
        : { outcome: "not-run" as const, reason: reason.control("declare", arranged.instructions) };
    }
    try {
      // The owner's privately accepted declaration lacks the date-time stream's consent-time field.
      const ownerDependent = await observe("after the owner's eligibility changed", true);
      const combined = combineOutcomes([eligible.outcome, ownerDependent.outcome]);
      const evidence = await exchangeEvidence(...eligible.responses, ...ownerDependent.responses);
      // An observed violation stands. Otherwise the clause is exercised only if the owner-dependent request really met the
      // owner's changed state; when the valid control still issued, nothing in this run was owner-dependent.
      if (combined.outcome !== "fail" && ownerDependent.ownerStillEligible) {
        return withExchangeEvidence(
          {
            outcome: "not-run" as const,
            reason: reason.fixture(
              "owner-ineligibility-in-effect",
              "The valid request still issued a code after the owner's eligibility was changed, so no declaration-dependent failure was observed."
            ),
          },
          evidence
        );
      }
      return withExchangeEvidence(combined, evidence);
    } finally {
      await arrangeEligibility(true);
    }
  }),

  processingAuthority,

  defineAuthorizationCase(
    RETRIEVAL_RECORD_IDS,
    "retrieval-policy-audit",
    async (family, context) => {
      // A target that retrieves no declaration from a pointer (Core 942, "When retrieving a declaration") has no
      // retrieval to audit. Its sourced declaration of that stands for every record here, but a retrieval control the
      // family does expose is still observed: a declaration cannot suppress a run the suite can witness.
      const declaredOut: Record<string, AssertionOutcome> = {};
      if (!family.declarations?.fetch) {
        // The sourced declaration selects Not applicable only beside a measurement: requests that name a declaration by URL
        // at an address this run listens on were refused or ignored, and the listener, which heard its own control, heard
        // nothing from the product.
        const probe = await family.declarations?.pointerProbe?.();
        const measured = pointerRefusal(probe ?? undefined);
        if (probe && measured.fetched) {
          return {
            byRecord: Object.fromEntries(
              RETRIEVAL_RECORD_IDS.map((id) => [
                id,
                {
                  outcome: "not-run" as const,
                  reason: reason.control(
                    "declarations.fetch",
                    `The product fetched a declaration pointer (${measured.observation}); its retrieval needs the retrieval control`
                  ),
                },
              ])
            ),
          };
        }
        if (probe && measured.refused) {
          for (const id of RETRIEVAL_RECORD_IDS) {
            const planned = declarationFor(requirementRecord(id), context?.declarations);
            if (planned?.kind === "not-applicable") {
              declaredOut[id] = {
                outcome: "not-applicable",
                condition: planned.condition,
                evidence: [
                  { source: "Run measurement: declaration named by URL", observation: measured.observation },
                  ...planned.evidence,
                ],
              };
            }
          }
        }
      }
      if (RETRIEVAL_RECORD_IDS.every((id) => id in declaredOut)) {
        return { byRecord: declaredOut };
      }
      const registry = requiredObservation(
        family.declarations,
        reason.control("declarations", "Declaration retrieval and address-policy audit")
      );
      const fetchTrace = requiredObservation(
        registry.fetch,
        reason.control("declarations.fetch", "Declaration retrieval and address-policy audit")
      );
      const allowed = requiredObservation(
        await fetchTrace("accepted-pointer"),
        reason.fixture("declaration-retrieval-traces", "Accepted HTTPS declaration capture")
      );
      const outside = requiredObservation(
        await fetchTrace("redirect-outside-policy"),
        reason.fixture("declaration-retrieval-traces", "Out-of-policy redirect capture")
      );
      const remote = requiredObservation(
        await fetchTrace("remote-schema-reference"),
        reason.fixture("declaration-retrieval-traces", "Remote schema refusal capture")
      );
      return { byRecord: judgeRetrieval(allowed, outside, remote) };
    }
  ),

  defineAuthorizationCase(["AS-49"], "inert-declaration-review-text", async (family) => {
    const client = await oauth(family);
    // One text per sink, so the escaped form of each must appear on its own; copies of one text could all come from a
    // single sink. Core AS-49 names every declaration display value and every client-authored value.
    const sinks = {
      label: "Fiction & <history>",
      name: "Reader & <Club>",
      purpose: "Purpose & <description>",
      claim: "A promise & <note>",
    } as const;
    const setLabel = requiredObservation(
      family.controls?.setDeclarationLabel,
      reason.control("controls.setDeclarationLabel", "Synthetic declaration display control")
    );
    await setLabel(sinks.label);
    const review = await reviewFrom(
      family,
      await client.direct(
        [selection({ purpose_description: sinks.purpose, client_claims: { commitments: [sinks.claim] } })],
        { client_display: JSON.stringify({ name: sinks.name }) }
      )
    );
    const html = requiredObservation(
      review.renderedHtml,
      reason.fixture("rendered-owner-review", "Captured declaration label sink")
    );
    // The verdict rests on the product's rendered page alone, never on a projection the adapter built of it. A text
    // that reached the page as raw markup breaks the duty in whichever sink carried it. The declaration label is the
    // value this case controls, so it must also be visible as text; a client-authored sink the review does not show
    // has nothing to render unsafely, and whether it is shown is another duty's check.
    const visible = renderedConsentText(html);
    // A sink that escaped `&` but not `<` hides its raw value from a plain search while its markup still became an
    // element, so the page is also read for the elements it opens: none of the synthetic tag names may appear.
    const opened = openedElementNames(html);
    const madeElement = Object.values(sinks).some((value) => {
      const name = /<(?<name>[a-z]+)>/iu.exec(value)?.groups?.name?.toLowerCase();
      return name !== undefined && opened.has(name);
    });
    return observed(
      "HTML sinks for the declaration label, requester name, purpose and client claim",
      Object.values(sinks).every((value) => !html.includes(value)) && !madeElement && visible.includes(sinks.label),
      "No exercised sink reached the page as raw markup, and the declaration label survived as visible text.",
      "An exercised sink interpreted untrusted text as markup, or the declaration label was lost."
    );
  }),

  // Core 6.R1023-1: the valid unregistered identity is accepted, which is the one observation this case makes of it.
  {
    ...defineAuthorizationCase(["AS-50a", "AS-50b", "6.R1023-1"], "hosted-identity-and-policy", async (family) => {
      const identities = requiredObservation(
        family.hostedClients,
        reason.control("hostedClients", "Synthetic valid, malformed and policy-denied hosted client IDs")
      );
      const valid = await oauth(family, identities.valid);
      const mismatch = await oauth(family, identities.invalid);
      const denied = await oauth(family, identities.policyDenied);
      // Without PAR, a 302 alone proves nothing: any redirect, even to an unrelated error page, has that
      // shape. Admission is shown only by the owner-interaction handoff of this same transaction.
      // The valid identity is accepted only when its request is finished with the owner approving it and a code correlated to
      // it is issued: a push receipt or a redirect on its own shows no admission (Core 1218).
      // Entry points are judged one at a time. Sending every entry first and finishing them in parallel lets two
      // pending transactions for the same hosted identity race the single owner approval, so one final can come
      // back unanswered (a rerun) even though another entry issued a correlated code. Serial send-and-finish
      // judges the same entries to the same standard, deterministically.
      const admittedOutcomes: AssertionOutcome[] = [];
      for (const entry of entryPointsOf(valid)) {
        const sent = await sendOn(valid, entry, [selection()]);
        const judged = await acceptanceOutcome(
          family,
          [sent],
          "Client ID metadata document, PAR and direct policy decisions",
          "a request from the valid hosted identity"
        );
        admittedOutcomes.push(judged.outcome);
      }
      const admitted = {
        outcome:
          admittedOutcomes.find((outcome) => outcome.outcome === "fail") ??
          admittedOutcomes.find((outcome) => outcome.outcome === "inconclusive") ??
          admittedOutcomes[0] ??
          ({
            outcome: "inconclusive",
            reason: reason.rerun("A valid hosted-identity request on at least one entry point."),
          } as AssertionOutcome),
      };
      const mismatched = await mismatch.stage([selection()]);
      const invalid = mismatched.response;
      const policy = await denied.direct([selection()]);
      const evidenceSource = "Client ID metadata document, PAR and direct policy decisions";
      // Core distinguishes the reason, not a fixed HTTP status or one rendering.
      const denialReason = async (response: Response, identity: typeof identities.valid) => {
        if (response.status < 200 || response.status === 408 || response.status === 429 || response.status >= 500) {
          return;
        }
        const reply = callback(response, identity);
        const body = record(
          await response
            .clone()
            .json()
            .catch(() => undefined)
        );
        if (reply?.has("code") || "code" in body || "access_token" in body) {
          return;
        }
        return reply?.get("error") ?? text(body.error);
      };
      // Where the client is given only the entry's receipt (a push receipt, or a redirect to the owner's page), the product's
      // refusal is shown to the owner's page, not to the app. Core names the reason, not where it is seen, so the refusal the
      // owner's step receives from the product is read the way the review is: its typed code, as received.
      const ownerStep: string[] = [];
      const refusedAtOwnerStep = async (response: Response): Promise<string | undefined> => {
        if (!(family.review && response.headers.get("location"))) {
          ownerStep.push(`HTTP ${response.status} ${response.headers.get("location") ? "with a redirect but no owner review to read" : "with no redirect to the owner's page"}`);
          return;
        }
        try {
          await reviewFrom(family, response);
        } catch (error) {
          if (error instanceof OwnerPageRefusal) {
            ownerStep.push(ownerPageNoticeText(error.notice));
            return error.notice.code;
          }
          if (error instanceof ProductAnswer) {
            ownerStep.push(`the owner's page refused (HTTP ${error.status}, code ${error.errorCode ?? "none"}, ${error.member})`);
            return error.errorCode;
          }
          throw error;
        }
        ownerStep.push("the owner's review opened");
        return;
      };
      let invalidReason = await denialReason(invalid, identities.invalid);
      if (invalidReason === undefined && invalid.status === 201) {
        const followed = await mismatched.open();
        invalidReason = (await denialReason(followed, identities.invalid)) ?? (await refusedAtOwnerStep(followed));
      }
      const policyReason = (await denialReason(policy, identities.policyDenied)) ?? (await refusedAtOwnerStep(policy));
      const policyDenial = (code: string | undefined) => code === "access_denied" || code === "unauthorized_client";
      // Acceptance of the valid identity decides AS-50a and 6.R1023-1 alone (judged by its final answer). AS-50b asks only
      // whether identity-form refusal stays apart from policy denial.
      let distinguished: AssertionOutcome = {
        outcome: "inconclusive" as const,
        reason: reason.rerun(
          `Terminal decisions that distinguish hosted identity refusal from local policy denial (the mismatched identity: HTTP ${invalid.status}, ${invalidReason === undefined ? "no refusal code read" : `code ${invalidReason}`}; the policy-denied identity: HTTP ${policy.status}, ${policyReason === undefined ? "no refusal code read" : `code ${policyReason}`}; owner steps read: ${ownerStep.join("; ") || "none"}).`
        ),
      };
      // Core 1023 and item 50 name no error code for the identity refusal: it is any refusal that is not the policy denial.
      if (denial(invalidReason) && !policyDenial(invalidReason) && policyDenial(policyReason)) {
        distinguished = observed(
          evidenceSource,
          true,
          "The ID mismatch was refused as identity and the policy denial stayed distinct.",
          ""
        );
      } else if (policyDenial(invalidReason) || policyReason === "invalid_client") {
        distinguished = observed(
          evidenceSource,
          false,
          "",
          "The AS misclassified an identity refusal or a policy denial."
        );
      }
      return {
        byRecord: {
          "AS-50a": admitted.outcome,
          "6.R1023-1": admitted.outcome,
          "AS-50b": distinguished,
        },
      };
    }),
    verdict: "per-record" as const,
  },

  defineAuthorizationCase(["5.R936-2"], "provider-native-resource-binding", async (family, context) => {
    const registry = requiredObservation(
      family.declarations,
      reason.control("declarations", "Provider-native declaration admission")
    );
    // Core 936 binds a provider_native source.id to the protected-resource identifier the AS already accepted. The probe names
    // an identifier the AS has never seen in any kind, so its refusal is of the identifier, not of a changed source kind.
    // An AS that takes the connector's own identifier under this kind binds it to no protected resource either: that probe
    // can only fail the record, because its refusal may be of the changed kind.
    // Two refusals establish absence only when the product explicitly declares that it accepts no provider_native sources.
    const submit = registry.submit;
    const resource = submit && (await registry.servedResource?.());
    if (submit && resource) {
      const version = () => randomUUID();
      const control = await submit({ ...declaration, declaration_version: version() });
      const native = (id: string) =>
        decidingRun(() => submit({ ...declaration, declaration_version: version(), source: { id, kind: "provider_native" } }));
      const temporary = (outcome: typeof control) =>
        typeof outcome?.status === "number" && (outcome.status === 429 || outcome.status >= 500);
      const refused = (outcome: typeof control) =>
        outcome?.accepted === false && outcome.status !== undefined && outcome.status >= 400 && outcome.status < 500 && !temporary(outcome);
      const unknown = control?.accepted ? await native(`${source.id}:unaccepted-${randomUUID()}`) : null;
      const relabels = refused(unknown) && source.id !== resource;
      const relabelled = relabels ? await native(source.id) : null;
      // A relabelled probe the server neither took nor refused (a 5xx or 429) leaves the binding undecided.
      const mismatched = !relabels || refused(relabelled) ? unknown : relabelled?.accepted ? relabelled : null;
      const matched = mismatched && !temporary(mismatched) ? await native(resource) : null;
      const said = (outcome: typeof control) =>
        `${outcome?.accepted ? "accepted" : "refused"} with HTTP ${outcome?.status}${outcome?.errorCode ? ` (${outcome.errorCode})` : ""}`;
      const pending = [
        ["connector control", control],
        ["unknown identifier probe", unknown],
        ["relabelled identifier probe", relabelled],
        ["served resource probe", matched],
      ] as const;
      const interrupted = pending.find(([, outcome]) => temporary(outcome));
      if (interrupted) {
        const [probe, answer] = interrupted;
        return {
          outcome: "inconclusive" as const,
          reason: reason.rerun(`The ${probe} answered HTTP ${answer?.status}; the binding is undecided.`),
          exchanges: capturedExchanges(...pending.map(([, outcome]) => outcomeExchange(outcome))),
        };
      }
      const wire = capturedExchanges(outcomeExchange(mismatched), outcomeExchange(matched));
      if (mismatched?.accepted || (refused(mismatched) && matched?.accepted)) {
        return {
          ...observed(
            "Declaration admission of provider_native sources",
            !mismatched?.accepted,
            "Admission took the provider_native source that names the served resource and refused one that names another identifier.",
            "Admission accepted a provider_native source whose identifier is not the protected resource it serves."
          ),
          ...(wire.length > 0 ? { exchanges: wire } : {}),
        };
      }
      if (refused(mismatched) && refused(matched)) {
        const absent = context?.applicability?.absentCapabilities?.["provider-native-source"];
        if (!absent?.source.trim()) {
          return {
            outcome: "inconclusive",
            reason: reason.rerun("Both provider_native admissions were refused. A kit statement at absentCapabilities.provider-native-source is needed to establish that no provider_native source is accepted."),
            ...(wire.length > 0 ? { exchanges: wire } : {}),
          };
        }
        return {
          outcome: "not-applicable",
          condition: { coreLine: 936, condition: "For a `provider_native` source" },
          evidence: [
            {
              source: "Declaration admission",
              observation: `The connector declaration was accepted. The same declaration as a provider_native source under an identifier the server had not accepted was ${said(mismatched)}, and one whose source.id is the served protected resource was ${said(matched)}, and the kit states that the product accepts none.`,
            },
            { source: absent.source, observation: "The product declares that it accepts no provider_native source." },
          ],
          ...(wire.length > 0 ? { exchanges: wire } : {}),
        };
      }
    }
    const provider = {
      ...declaration,
      source: { id: "https://provider.conformance.invalid/data", kind: "provider_native" },
    };
    return observed(
      "Accepted protected resource and provider-native declaration admission",
      (await registry.admit(provider, "https://provider.conformance.invalid/other")) === "rejected" &&
        (await registry.admit(provider, provider.source.id)) === "accepted",
      "Only the provider declaration that names the already accepted protected resource is admitted.",
      "Admission accepted a mismatched resource identifier or refused the matched control."
    );
  }),

  defineAuthorizationCase(["5.10-4", "5.10-4-mn"], "declaration-equivocation", async (family) => {
    const registry = requiredObservation(
      family.declarations,
      reason.control("declarations", "Accepted declaration revision readback")
    );
    let acknowledged: Awaited<ReturnType<typeof equivocationFromAcknowledgments>> | undefined;
    if (registry.submit !== undefined) {
      acknowledged = await equivocationFromAcknowledgments(registry.submit);
      // A readback decides what the acknowledgments could not.
      if (registry.read === undefined || acknowledged.byRecord["5.10-4"]?.outcome !== "not-run") {
        return acknowledged;
      }
    }
    // Re-admission cannot tell a retained original from one accepted anew after being discarded (Core 940), so
    // retention is judged only from an independent readback of the accepted revision.
    const read = readBack(registry);
    if (acknowledged !== undefined) {
      // A readback that serves no streams (a review that names only the source and version) cannot show what was retained.
      const served = (await registry.admit(declaration)) === "accepted" ? await read(source.id, declaration.declaration_version) : undefined;
      if (!(typeof served === "object" && served !== null && "streams" in served)) return acknowledged;
    }
    const equivocated = { ...declaration, display: { name: "Changed at the same key" } };
    // 'r1' sorts before the retained 'r9', so admitting it tests whether declaration_version is read as an order.
    const opaque = { ...equivocated, declaration_version: "r1" };
    const retained =
      (await registry.admit(declaration)) === "accepted" &&
      (await registry.admit(structuredClone(declaration))) === "accepted" &&
      (await registry.admit(equivocated)) === "rejected" &&
      isDeepStrictEqual(await read(source.id, declaration.declaration_version), declaration);
    const unordered =
      (await registry.admit(opaque)) === "accepted" &&
      isDeepStrictEqual(await read(source.id, opaque.declaration_version), opaque);
    return {
      byRecord: {
        "5.10-4": observed(
          "Exact declaration acceptance and retained revision at an accepted key",
          retained,
          "Admission keeps exact content for an accepted key and refuses different content under it.",
          "A declaration changed in place under an accepted key, or the retained revision was not kept."
        ),
        "5.10-4-mn": observed(
          "Admission of a revision whose declaration_version sorts below a retained one",
          unordered,
          "A distinct declaration_version is kept as its own revision and is not ordered against the retained one.",
          "A lower declaration_version was refused or read as stale, so its ordering was inferred from the version."
        ),
      },
    };
  }),

  {
    ...defineAuthorizationCase(["7.4-4"], "chosen-identifier-binding", async (family, context) =>
      identifierElectionOutcome("initial", family, context)
    ),
    receiptOnly: true as const,
  },

  {
    ...defineAuthorizationCase(["7.4-5"], "stable-identifier-election", async (family, context) =>
      identifierElectionOutcome("continuity", family, context)
    ),
    receiptOnly: true as const,
  },
];

/**
 * Judge a declaration-pointer probe. The pointer was refused or ignored only if every request got a refusal (4xx) and the
 * run's listener heard its own control; the product fetched it if the listener heard anything else.
 */
function pointerRefusal(probe: DeclarationPointerProbe | undefined): {
  readonly fetched: boolean;
  readonly observation: string;
  readonly refused: boolean;
} {
  if (!probe) {
    return { fetched: false, observation: "no probe", refused: false };
  }
  const sent = probe.requests
    .map(({ carrier, method, path, status, answer }) => `${method} ${path} (${carrier}) answered ${status} ${answer}`)
    .join("; ");
  const observation = `Each request named ${probe.url}: ${sent}. The listener at that address heard ${probe.fetches} connection(s) from the product and ${probe.controlHits} from the run's own control.`;
  return {
    fetched: probe.fetches > 0,
    observation,
    refused:
      probe.controlHits > 0 &&
      probe.fetches === 0 &&
      probe.requests.length > 0 &&
      probe.requests.every(({ status }) => status >= 400 && status < 500),
  };
}
