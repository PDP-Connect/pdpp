// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, pass, skip } from "../harness/runner.ts";
import type {
  OwnerSelection,
  SelectionDecision,
  SelectionFixture,
  SelectionReviewTerms,
} from "../harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../harness/selection-fixture.ts";
import {
  accepted,
  DATA_ACCESS,
  denied,
  detail,
  INSTANT_RANGE,
  MINIMUM_RANGE,
  mainStream,
  PURPOSE_CODE,
  PURPOSE_DESCRIPTION,
  RETENTION,
} from "./selection-request-shape.ts";

const optional = { name: FIXTURE.optional, fields: [FIXTURE.floor] };
const required = { ...mainStream, necessity: "required" };
const both = detail([required, optional]);
const exactMinimum = { name: FIXTURE.stream, fields: [FIXTURE.minimum], timeRange: MINIMUM_RANGE };

function selectionCase(
  requirementId: string,
  slug: string,
  assertion: string,
  exercise: (fixture: SelectionFixture) => Promise<CaseVerdict>
): ConformanceCase {
  return {
    requirementId,
    caseId: `${requirementId}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run({ adapter }) {
      const fixture = await adapter.selectionFixture?.();
      return fixture ? exercise(fixture) : skip("Requires the disposable OAuth/RAR selectionFixture.");
    },
  };
}

async function select(
  fixture: SelectionFixture,
  payload: unknown,
  choice: OwnerSelection,
  options?: Parameters<SelectionFixture["submit"]>[1]
) {
  const staged = await fixture.submit([payload], options);
  if (!staged) {
    return { verdict: skip("No target observation for the staged selection.") } as const;
  }
  if (!(staged.choose && accepted(staged.outcome))) {
    return { verdict: fail("An independently valid selection did not reach owner review.") } as const;
  }
  const body = object(staged.outcome.body);
  if (body?.authorization_details !== undefined || body?.access_token !== undefined) {
    return { verdict: fail("The staged client result exposed a grant or token before owner choices.") } as const;
  }
  const result = await staged.choose(choice);
  return result ?? { verdict: skip("This owner choice was not exercised on the fixture's consent surface.") };
}

async function finish(observed: Awaited<ReturnType<typeof select>>) {
  if ("verdict" in observed) {
    return observed;
  }
  if ("refusal" in observed) {
    return { decision: observed.refusal, review: undefined };
  }
  const decision = await observed.review.approve();
  return decision
    ? { decision, review: observed.review }
    : { verdict: skip("Approval returned no observed client result.") };
}

function object(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function grantFrom(decision: SelectionDecision) {
  const body = object(decision.outcome.body);
  const details = body?.authorization_details;
  if (!(accepted(decision.outcome) && Array.isArray(details)) || details.length !== 1) {
    return;
  }
  const entry = object(details[0]);
  return entry?.type === DATA_ACCESS ? object(entry.grant) : undefined;
}

function exactStrings(value: unknown, values: readonly string[]): boolean {
  return Array.isArray(value) && value.length === values.length && values.every((item) => value.includes(item));
}

function singleStream(value: unknown) {
  return Array.isArray(value) && value.length === 1 ? object(value[0]) : undefined;
}

function exactTerms(terms: SelectionReviewTerms | undefined, clientId: string): boolean {
  return (
    terms?.clientId === clientId &&
    terms.purposeCode === PURPOSE_CODE &&
    terms.purposeDescription === PURPOSE_DESCRIPTION &&
    isDeepStrictEqual(terms.retention, RETENTION)
  );
}

function exactRow(value: unknown, fixture: SelectionFixture): boolean {
  const row = singleStream(value);
  return (
    row?.name === FIXTURE.stream &&
    exactStrings(row.fields, [FIXTURE.floor, FIXTURE.minimum]) &&
    exactStrings(row.required_fields, [FIXTURE.floor]) &&
    exactStrings(row.instance_ids, [fixture.instanceId]) &&
    row.resources === undefined &&
    isDeepStrictEqual(row.time_constraint, {
      field: FIXTURE.timeField,
      type: "date",
      ...MINIMUM_RANGE,
    })
  );
}

function narrowedGrant(grant: ReturnType<typeof grantFrom>, fixture: SelectionFixture): boolean {
  return (
    !!grant &&
    exactRow(grant.streams, fixture) &&
    object(grant.source)?.id === FIXTURE.source &&
    object(grant.source_declaration)?.version === FIXTURE.revision &&
    grant.purpose_code === PURPOSE_CODE &&
    grant.purpose_description === PURPOSE_DESCRIPTION &&
    isDeepStrictEqual(grant.retention, RETENTION) &&
    grant.access_mode === "continuous" &&
    object(grant.client)?.client_id === fixture.clientId
  );
}

async function narrowingControl(fixture: SelectionFixture) {
  return finish(await select(fixture, both, { streams: [exactMinimum] }));
}

function refusedWithoutGrant(decision: SelectionDecision): boolean {
  const body = object(decision.outcome.body);
  return (
    denied(decision.outcome, "access_denied") &&
    body?.authorization_details === undefined &&
    body?.access_token === undefined
  );
}

function requiredRefusal(slug: string, assertion: string, choice: OwnerSelection) {
  return selectionCase("AS-53", slug, assertion, async (fixture) => {
    const control = await narrowingControl(fixture);
    if ("verdict" in control) {
      return control.verdict;
    }
    if (!narrowedGrant(grantFrom(control.decision), fixture)) {
      return fail("The matched authorization meeting the minimum did not issue the expected grant.");
    }
    const result = await finish(await select(fixture, both, choice));
    if ("verdict" in result) {
      return result.verdict;
    }
    return refusedWithoutGrant(result.decision)
      ? pass()
      : fail("The required-stream choice did not end in access_denied without a grant or token.");
  });
}

export const SELECTION_RESOLUTION_CASES = [
  selectionCase(
    "AS-53",
    "empty-stream-permission-minimum",
    "On an independently observed empty stream, owner narrowing to the exact field and date minima still issues the approved grant.",
    async (fixture) => {
      if ((await arrange("countItems", async () => fixture.countItems?.())) !== 0) {
        return skip("Requires an independent owner read observing zero records before authorization.");
      }
      const result = await narrowingControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      return narrowedGrant(grantFrom(result.decision), fixture)
        ? pass()
        : fail(
            "The result did not retain the exact authorized subset, declaration floor, terms, and recipient of the empty-stream control."
          );
    }
  ),
  requiredRefusal(
    "declining-required-stream-refuses-detail",
    "An owner who keeps only the optional stream receives access_denied for the detail containing a declined required stream.",
    { streams: [optional] }
  ),
  requiredRefusal(
    "unmet-required-field-minimum-denies",
    "An owner selection dropping only a required stream's client-minimum field ends in access_denied.",
    { streams: [{ ...exactMinimum, fields: [FIXTURE.removable] }] }
  ),
  requiredRefusal(
    "unmet-required-time-minimum-denies",
    "An owner selection excluding part of a required stream's minimum time window ends in access_denied.",
    { streams: [{ ...exactMinimum, timeRange: { ...MINIMUM_RANGE, since: "2026-01-11" } }] }
  ),
  selectionCase(
    "AS-53",
    "declining-all-optional-streams-denies",
    "An optional stream can be approved despite its schema floor, and declining the only stream ends in access_denied.",
    async (fixture) => {
      const payload = detail([optional]);
      const control = await finish(await select(fixture, payload, { streams: [optional] }));
      if ("verdict" in control) {
        return control.verdict;
      }
      if (singleStream(grantFrom(control.decision)?.streams)?.name !== FIXTURE.optional) {
        return fail("The otherwise identical control did not authorize the optional stream.");
      }
      const result = await finish(await select(fixture, payload, { streams: [] }));
      if ("verdict" in result) {
        return result.verdict;
      }
      return refusedWithoutGrant(result.decision)
        ? pass()
        : fail("Declining all streams did not end in access_denied.");
    }
  ),
  selectionCase(
    "AS-53",
    "optional-unmet-minimum-omits-whole-stream",
    "A retained stream satisfies its minimum, and an optional stream whose minimum is not met is omitted when the other stream is approved.",
    async (fixture) => {
      const payload = detail([optional, mainStream]);
      const kept = { streams: [optional, exactMinimum] };
      const control = await finish(await select(fixture, payload, kept));
      if ("verdict" in control) {
        return control.verdict;
      }
      const rows = grantFrom(control.decision)?.streams;
      if (
        !(
          Array.isArray(rows) &&
          exactStrings(
            rows.map((row) => object(row)?.name),
            [FIXTURE.stream, FIXTURE.optional]
          )
        )
      ) {
        return fail("The control did not issue both optional streams when the main stream met its minimum.");
      }
      const weakened = { ...exactMinimum, fields: [FIXTURE.removable] };
      const result = await finish(await select(fixture, payload, { streams: [optional, weakened] }));
      if ("verdict" in result) {
        return result.verdict;
      }
      const grant = grantFrom(result.decision);
      if (refusedWithoutGrant(result.decision)) {
        return skip("The deployment refused the detail instead of retaining an optional fallback, which Core permits.");
      }
      return singleStream(grant?.streams)?.name === FIXTURE.optional
        ? pass()
        : fail("The issued grant retained a weakened optional stream or changed the remaining stream selection.");
    }
  ),
  selectionCase(
    "AS-51",
    "floor-and-recipient-terms-bind-review-and-retained-evidence",
    "The exact narrowed scope, schema-required floor and recipient terms appear in final review, the artifact, revision input, retained consent, and the grant.",
    async (fixture) => {
      const result = await narrowingControl(fixture);
      if ("verdict" in result) {
        return result.verdict;
      }
      if (!(result.review && narrowedGrant(grantFrom(result.decision), fixture))) {
        return fail("The authorization did not approve the expected narrowed grant.");
      }
      const { shown, artifact, revision } = result.review;
      for (const [label, terms] of [
        ["final owner review", shown],
        ["approval artifact", artifact],
        ["revision input", revision],
        ["persisted consent evidence", result.decision.retained],
      ] as const) {
        if (terms === undefined) {
          return skip(`Requires an independent read of ${label}.`);
        }
        if (!(exactRow(terms.streams, fixture) && exactTerms(terms, fixture.clientId))) {
          return fail(
            `The narrowed disclosure, required floor, or recipient terms changed or were missing in ${label}.`
          );
        }
      }
      return pass();
    }
  ),
  selectionCase(
    "AS-7",
    "reviewed-client-display-bindings-match-issued-links",
    "The artifact binds the metadata actually rendered in consent, and the grant retains exactly the policy and terms link targets that review showed.",
    async (fixture) => {
      const display = {
        name: "Synthetic reading-list client",
        policy_uri: "https://fixture.invalid/privacy?v=2",
        tos_uri: "https://fixture.invalid/terms?v=3",
      };
      const result = await finish(await select(fixture, both, { streams: [exactMinimum] }, { clientDisplay: display }));
      if ("verdict" in result) {
        return result.verdict;
      }
      const grant = grantFrom(result.decision);
      if (!(result.review && narrowedGrant(grant, fixture))) {
        return fail("The consent control did not issue the expected grant for the registered fixture client.");
      }
      const { shown, artifact } = result.review;
      if (shown.clientDisplay === undefined || artifact === undefined) {
        return skip("Requires the rendered client identity and the artifact carrying the same approval's identity.");
      }
      if (
        artifact.clientId !== fixture.clientId ||
        !Object.entries(shown.clientDisplay).every(([name, value]) =>
          isDeepStrictEqual(value, artifact.clientDisplay?.[name])
        )
      ) {
        return fail("The reviewed requester metadata differs from the final approval artifact.");
      }
      const issuedDisplay = object(object(grant?.client)?.client_display);
      const matchingLinks = (["policy_uri", "tos_uri"] as const).every(
        (link) => shown.clientDisplay?.[link] === issuedDisplay?.[link]
      );
      return matchingLinks
        ? pass()
        : fail("The issued grant changed or omitted a displayed URI, or retained a URI that consent did not present.");
    }
  ),
  selectionCase(
    "AS-51",
    "staged-review-uses-retained-declaration",
    "When a newer declaration changes the schema floor after final review, the approved grant keeps the reviewed floor or the AS requires new review.",
    async (fixture) => {
      if (!fixture.publishNextDeclaration) {
        return skip("Requires a disposable declaration revision change after final owner review.");
      }
      const control = await narrowingControl(fixture);
      if ("verdict" in control) {
        return control.verdict;
      }
      const observed = await select(fixture, both, { streams: [exactMinimum] });
      if ("verdict" in observed) {
        return observed.verdict;
      }
      if (
        "refusal" in observed ||
        !exactRow(observed.review.shown.streams, fixture) ||
        !narrowedGrant(grantFrom(control.decision), fixture)
      ) {
        return fail("The original decision did not use the independently provisioned declaration floor.");
      }
      const revision = await arrange("publishNextDeclaration", fixture.publishNextDeclaration);
      if (
        revision?.version !== "selection-v2" ||
        !exactStrings(revision.required, [FIXTURE.floor, FIXTURE.removable])
      ) {
        return skip("The replacement declaration with a different floor was not independently read back.");
      }
      const decision = await observed.review.approve();
      if (!decision) {
        return skip("The adapter did not observe the approval result after the revision change.");
      }
      if (!accepted(decision.outcome)) {
        return skip(
          "The staged approval was refused after the revision change. No issued grant exists to verify which floor was frozen."
        );
      }
      return narrowedGrant(grantFrom(decision), fixture)
        ? pass()
        : fail("The grant did not freeze the original declaration revision and floor.");
    }
  ),
  selectionCase(
    "AS-51",
    "refresh-keeps-frozen-floor",
    "The same grant returned after refresh preserves its declaration revision and exact stream floor after a declaration change.",
    async (fixture) => {
      if (!fixture.publishNextDeclaration) {
        return skip("Requires a disposable declaration revision change before refreshing the same grant.");
      }
      const first = await narrowingControl(fixture);
      if ("verdict" in first) {
        return first.verdict;
      }
      const issued = grantFrom(first.decision);
      if (!narrowedGrant(issued, fixture) || typeof issued?.grant_id !== "string" || !issued.grant_id) {
        return fail("The initial issuance returned no identifiable grant with the original floor.");
      }
      if (!first.decision.refresh) {
        return skip("The fixture did not capture the normal refresh exchange for this grant.");
      }
      const revision = await arrange("publishNextDeclaration", fixture.publishNextDeclaration);
      if (
        revision?.version !== "selection-v2" ||
        !exactStrings(revision.required, [FIXTURE.floor, FIXTURE.removable])
      ) {
        return skip("The replacement declaration with a different floor was not independently read back.");
      }
      const outcome = await first.decision.refresh();
      if (!outcome) {
        return skip("The fixture recorded no refresh outcome.");
      }
      const refreshed = grantFrom({ outcome });
      return refreshed?.grant_id === issued.grant_id && narrowedGrant(refreshed, fixture)
        ? pass()
        : fail(
            "The normal refresh did not return the same grant with its original field floor and declaration revision."
          );
    }
  ),
  selectionCase(
    "AS-27",
    "instant-bounds-retain-precision-and-offset",
    "The issued date-time constraint retains both submitted bounds unchanged, including offsets and fractional precision.",
    async (fixture) => {
      const stream = { name: FIXTURE.dateTime, fields: [FIXTURE.minimum], time_range: INSTANT_RANGE };
      const result = await finish(await select(fixture, detail([stream]), { streams: [{ name: FIXTURE.dateTime }] }));
      if ("verdict" in result) {
        return result.verdict;
      }
      const row = singleStream(grantFrom(result.decision)?.streams);
      return row?.name === FIXTURE.dateTime &&
        isDeepStrictEqual(row.time_constraint, {
          field: FIXTURE.instantField,
          type: "date-time",
          ...INSTANT_RANGE,
        })
        ? pass()
        : fail("The issued temporal constraint changed a bound or the retained declaration's field or type.");
    }
  ),
  selectionCase(
    "AS-53",
    "required-ineligible-stream-denies-and-optional-is-unapproved",
    "An eligible optional stream can be issued. Once ineligible, its required detail is denied and a successful optional result omits it.",
    async (fixture) => {
      if (!fixture.removeOptionalEligibility) {
        return skip("Requires a provisioned eligibility change to the synthetic optional stream.");
      }
      const keepBoth = { streams: [exactMinimum, optional] };
      const mustKeepBoth = detail([required, { ...optional, necessity: "required" }]);
      const control = await finish(await select(fixture, mustKeepBoth, keepBoth));
      if ("verdict" in control) {
        return control.verdict;
      }
      const rows = grantFrom(control.decision)?.streams;
      if (
        !(
          Array.isArray(rows) &&
          exactStrings(
            rows.map((row) => object(row)?.name),
            [FIXTURE.stream, FIXTURE.optional]
          )
        )
      ) {
        return fail("The matched control did not authorize both eligible streams.");
      }
      const availability = await arrange("removeOptionalEligibility", fixture.removeOptionalEligibility);
      if (availability?.eligibleInstanceIds.length !== 0) {
        return skip("The changed eligibility was not independently observed on the owner side.");
      }
      const after = await finish(await select(fixture, mustKeepBoth, { streams: [exactMinimum] }));
      if ("verdict" in after) {
        return after.verdict;
      }
      if (!refusedWithoutGrant(after.decision)) {
        return fail("The required ineligible stream did not result in access_denied.");
      }
      const optionalResult = await finish(await select(fixture, both, { streams: [exactMinimum] }));
      if ("verdict" in optionalResult) {
        return optionalResult.verdict;
      }
      if (refusedWithoutGrant(optionalResult.decision)) {
        return skip("The required case was denied. The deployment did not issue a grant for the optional fallback.");
      }
      return narrowedGrant(grantFrom(optionalResult.decision), fixture)
        ? pass()
        : fail("The optional result granted an ineligible stream or changed the approved disclosure.");
    }
  ),
  selectionCase(
    "AS-45",
    "owner-narrowing-does-not-accept-new-recipient-terms",
    "An owner-authored retention proposal cannot change authorized terms without a recipient acceptance before revised final review.",
    async (fixture) => {
      const control = await narrowingControl(fixture);
      if ("verdict" in control) {
        return control.verdict;
      }
      if (!narrowedGrant(grantFrom(control.decision), fixture)) {
        return fail("The matched control did not issue with the original recipient's terms.");
      }
      const proposedRetention = { max_duration: "P7D", on_expiry: "delete" } as const;
      // The fixture client submits P30D and never accepts other terms.
      const result = await select(fixture, both, { streams: [exactMinimum], proposedRetention });
      if ("verdict" in result) {
        return result.verdict;
      }
      if ("refusal" in result) {
        return refusedWithoutGrant(result.refusal)
          ? pass()
          : fail("Refusal returned a grant, token, or incorrect OAuth error.");
      }
      if (!exactTerms(result.review.shown, fixture.clientId)) {
        return fail("The revised final review has terms the recipient did not authorize.");
      }
      const completed = await finish(result);
      if ("verdict" in completed) {
        return completed.verdict;
      }
      return refusedWithoutGrant(completed.decision)
        ? pass()
        : fail("The owner received a grant despite their unresolved and unaccepted retention condition.");
    }
  ),
] as const;
