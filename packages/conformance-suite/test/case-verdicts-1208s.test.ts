// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proofs that a verdict is filed only under the record whose duty the observation decides, and that an input the
// run lacks is Not verified naming it, never a Fail.
//
// - A refusal duty observed with valid controls: an accepted invalid request fails it whatever the controls did; a
//   refused valid control leaves it Not verified (Core 2543, 1200, 1202; legacy AS-53 minima, Core 1258; AS-12, Core 2525).
// - Owner review records judge only the surface they name, and a surface the run lacks is named (Core 1282, 2544, 2547,
//   2567). AS-28a decides only the phrasings it samples (Core 2544 requires the meaning, not particular words).
// - AS-29e: the RS-side subject_id MAY equal the pairwise subject.id (Core 1997).
// - RS-2a, 8.L1959b, 8.L1962a and RS-20a, RS-20c: each record judges its own leg (Core 1959, 1962, 2580, 2599).
// - 8.L2223c and 4.7-14a: Core gives a dotted field name no syntax rule; a name outside the grant is 403
//   field_not_granted (Core 449, 2223). 4.7-14a decides syntax with Core's mutually exclusive `fields` and `view`.
// - 8.L2038b lists resources only through `resource` and resource lists, not the issuer list (Core 2038).
// - 8.L2416a's capability control shows a projection (Core 2228, 2416).
// - A legacy failure keeps its assertion text through credential redaction.

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { redactCredentials } from "../src/harness/adapter.ts";
import { stop } from "../src/harness/case-stop.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { carriedValues } from "../src/tests/record-continuation.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { listsResource } from "../src/tests/resource-protected-sources.ts";
import { RESOURCE_SERVER_CASES } from "../src/tests/resource-server.ts";
import { SELECTION_REQUEST_SHAPE_CASES } from "../src/tests/selection-request-shape.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import type { Answer, Exchange } from "./fixtures/edit-proxy.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";
import { legacyDetail, legacyOutcomeName, runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import type { LegacyAssertionResult } from "./legacy-view.ts";
import { legacyOutcome, legacyUndecided } from "./legacy-view.ts";

const PATTERN_2 = /retained consent evidence.*\(target\)/u;
const PATTERN_3 = /rendered final owner review.*\(target\)/u;
const PATTERN_4 = /time explanation of the final owner review.*\(target\)/u;
const PATTERN_5 = /signed statement of a person's reading of the captured owner-temporal-date-bounds.*\(target\)/u;
const PATTERN_6 = /omits a field the unprojected read carries/u;
// Three typed-time-bounds controls on each of two entry points since 10ddb4020c took the leap-second control out; the
// untimed control is the last.
const PATTERN_8 = /A valid control the target accepts: the target refused valid control 5 \(of 6\).*\(target\)/u;

const authorizationCase = (caseId: string) => {
  const found = AUTHORIZATION_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};
const resourceCase = (caseId: string) => {
  const found = RESOURCE_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};

type Family = AuthorizationFamily;
const byRecord = (results: readonly LegacyAssertionResult[]) =>
  Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result]));

async function authorization(caseId: string, wrap: (family: Family) => Family = (family) => family) {
  const family = wrap(createAuthorizationStandIn(undefined, {}) as unknown as Family);
  return byRecord(await runLegacyFamilyAssertions(authorizationCase(caseId), { families: { authorization: family } }));
}

const outcome = (result: LegacyAssertionResult | undefined) => result?.outcome;
const missing = (result: LegacyAssertionResult | undefined) =>
  result?.outcome === "not-verified" ? `${result.missingInput} (${result.cause})` : JSON.stringify(result);

/** The selection the request carries, from a PAR body or an authorization URL. */
async function detailsOf(request: Request): Promise<unknown[]> {
  const query =
    request.method === "POST" ? new URLSearchParams(await request.clone().text()) : new URL(request.url).searchParams;
  const value = query.get("authorization_details");
  return value ? (JSON.parse(value) as unknown[]) : [];
}

/** A front that answers the pushed requests `pick` selects as `answer`, and forwards the rest. */
const answering =
  (pick: (details: unknown[]) => boolean, answer: () => Response) =>
  (family: Family): Family => ({
    ...family,
    request: async (request: Request) =>
      request.method === "POST" && pick(await detailsOf(request)) ? answer() : family.request(request),
  });

/**
 * A front that takes in the pushed requests `pick` selects and issues a code for each when the client follows its request_uri
 * (the state the request carried comes back on the callback), and forwards the rest.
 */
const issuing =
  (pick: (details: unknown[]) => boolean) =>
  (family: Family): Family => {
    const states = new Map<string, string>();
    return {
      ...family,
      request: async (request: Request) => {
        if (request.method === "POST" && pick(await detailsOf(request))) {
          const handle = `urn:fixture:issuing:${states.size}`;
          states.set(handle, new URLSearchParams(await request.clone().text()).get("state") ?? "");
          return Response.json({ request_uri: handle, expires_in: 60 }, { status: 201 });
        }
        const handle = new URL(request.url).searchParams.get("request_uri");
        const state = handle === null ? undefined : states.get(handle);
        if (request.method === "GET" && state !== undefined) {
          const callback = new URL(family.client.redirectUri);
          callback.search = new URLSearchParams({ code: "fixture-issued-code", state }).toString();
          return new Response(null, { status: 302, headers: { Location: callback.href } });
        }
        return family.request(request);
      },
    };
  };

const streamsOf = (details: unknown[]) =>
  details.flatMap((detail) => ((detail as { streams?: unknown[] }).streams ?? []) as Record<string, unknown>[]);
// The typed-time-bounds control that names the untimed stream with no time_range, and the probe that adds one.
const untimedControl = (details: unknown[]) =>
  streamsOf(details).some((row) => row.name === FIXTURE.optional && row.time_range === undefined);
const untimedProbe = (details: unknown[]) =>
  streamsOf(details).some((row) => row.name === FIXTURE.optional && row.time_range !== undefined);
const refusedAsInvalidRequest = () => Response.json({ error: "invalid_request" }, { status: 400 });

const TYPED = "AS-27b/authorization-family-typed-time-bounds";

test("a refused valid control leaves the time_range refusal records Not verified, not failed", async () => {
  const results = await authorization(TYPED, answering(untimedControl, refusedAsInvalidRequest));
  for (const id of ["AS-27b", "6.11-16", "6.11-17", "6.R1202-1", "6.11-14"]) {
    assert.equal(outcome(results[id]), "not-verified", `${id}: ${missing(results[id])}`);
    assert.match(missing(results[id]), PATTERN_8);
  }
});

test("an accepted invalid request fails only the records its probe decides, whatever the controls did", async () => {
  const results = await authorization(
    TYPED,
    issuing((details) => untimedControl(details) || untimedProbe(details))
  );
  assert.equal(outcome(results["6.11-14"]), "fail", missing(results["6.11-14"]));
  const detail = JSON.stringify(results["6.11-14"]);
  assert.match(detail, /Separate exchanges for Request 8 on different entry points\./u);
  assert.match(detail, /Request 8 was answered on the pushed authorization request with an authorization code/u);
  assert.match(
    detail,
    /Request 8 was refused on the authorization request with a client-visible invalid_authorization_details/u
  );
  for (const id of ["AS-27b", "6.11-16", "6.11-17", "6.R1202-1"]) {
    assert.equal(outcome(results[id]), "pass", `${id}: ${missing(results[id])}`);
  }
});

test("the retention-form refusal is Not verified when the P7D control is refused", async () => {
  const results = await authorization(
    "7.24-3/authorization-family-retention-duration-is-whole-days",
    answering(
      (details) => details.some((detail) => JSON.stringify(detail).includes('"max_duration":"P7D"')),
      refusedAsInvalidRequest
    )
  );
  for (const id of ["7.24-3", "7.24-2"]) {
    assert.equal(outcome(results[id]), "not-verified", `${id}: ${missing(results[id])}`);
  }
});

test("AS-12 is Not verified when the valid view is not admitted, and is not failed by admitting the outside suggestion", async () => {
  const run = (admit: (document: unknown) => "accepted" | "rejected", read: unknown) =>
    authorizationCase("AS-12/authorization-family-declared-view-field-membership").run({
      declarations: {
        admit: (document: unknown) => Promise.resolve(admit(document)),
        read: () => Promise.resolve(read),
      },
    } as unknown as Family);
  const view = (document: unknown) =>
    JSON.stringify(document).includes('"fields":["outside"]') ? ("outside" as const) : ("valid" as const);
  const refusesAll = await run(() => "rejected", undefined);
  assert.ok(
    "outcome" in refusesAll && legacyOutcomeName(refusesAll.outcome) === "not-verified",
    JSON.stringify(refusesAll)
  );
  const admitsOutside = await run((document) => (view(document) === "outside" ? "accepted" : "rejected"), undefined);
  assert.ok("outcome" in admitsOutside && admitsOutside.outcome === "not-run", JSON.stringify(admitsOutside));
});

test("AS-12 admits the control and the outside view at one declaration_version and judges only the admission", async () => {
  const versions: unknown[] = [];
  const run = (admitOutside: boolean) =>
    authorizationCase("AS-12/authorization-family-declared-view-field-membership").run({
      declarations: {
        admit: (document: { declaration_version?: unknown }) => {
          versions.push(document.declaration_version);
          const outside = JSON.stringify(document).includes('"fields":["outside"]');
          return Promise.resolve(outside && !admitOutside ? ("rejected" as const) : ("accepted" as const));
        },
        // A target that serves no readback for a source it did not boot with (a kit's reader): no streams, no views.
        read: () => Promise.resolve({ source: { id: "urn:conformance:source:admission" }, streams: [] }),
      },
    } as unknown as Family);
  const conforming = await run(false);
  assert.ok("outcome" in conforming && conforming.outcome === "pass", JSON.stringify(conforming));
  assert.equal(new Set(versions).size, 1);
  // Core 916: admitting the publisher's suggestion is not a violation, and shows no view the AS defined.
  const advisory = await run(true);
  assert.ok("outcome" in advisory && advisory.outcome === "not-run", JSON.stringify(advisory));
});

/** A legacy selection fixture: the control is refused, and each variant is answered by `variant`. */
function legacyFixture(variant: () => Awaited<ReturnType<SelectionFixture["submit"]>>): SelectionFixture {
  let first = true;
  return {
    submit: () => {
      const answer = first ? { outcome: { status: 400, errorCode: "invalid_request", body: "{}" } } : variant();
      first = false;
      return Promise.resolve(answer);
    },
  } as unknown as SelectionFixture;
}

const MINIMA = "AS-53/minimum-validates-field-members-and-ceiling";
const legacyCase = (caseId: string) => {
  const found = SELECTION_REQUEST_SHAPE_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};

test("a legacy minimum case is Not verified when its valid control does not reach owner review, and fails only on an observed review", async () => {
  const refusedVariants = legacyFixture(() => ({
    outcome: { status: 400, errorCode: "invalid_authorization_details", body: "{}" },
  }));
  const verdict = await legacyCase(MINIMA).run({
    adapter: { selectionFixture: () => Promise.resolve(refusedVariants) },
  } as never);
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified", JSON.stringify(verdict));
  assert.equal("reason" in verdict && legacyUndecided(verdict.reason).cause, "target");
  // A request the target accepted is not a review: the fixture must show the transaction's review (Core 1218).
  const enteredVariants = legacyFixture(() => ({
    outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
    choose: () => Promise.resolve(null),
  }));
  const entered = await legacyCase(MINIMA).run({
    adapter: { selectionFixture: () => Promise.resolve(enteredVariants) },
  } as never);
  assert.equal(legacyOutcomeName(entered.outcome), "not-verified", JSON.stringify(entered));
  // Core 1218 lets an AS check a request after the owner signs in: reaching review is not a violation, and a review whose
  // approval answered nothing leaves the final answer unobserved.
  const reviewedVariants = legacyFixture(() => ({
    outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
    choose: () => Promise.resolve({ review: { approve: () => Promise.resolve(null) } } as never),
  }));
  const unfinished = await legacyCase(MINIMA).run({
    adapter: { selectionFixture: () => Promise.resolve(reviewedVariants) },
  } as never);
  assert.equal(legacyOutcomeName(unfinished.outcome), "not-verified", JSON.stringify(unfinished));
  assert.equal("reason" in unfinished && legacyUndecided(unfinished.reason).cause, "target");
  // A grant the owner's approval issued for an invalid request is the acceptance that fails.
  const issuingVariants = legacyFixture(() => ({
    outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
    choose: () =>
      Promise.resolve({
        review: {
          approve: () =>
            Promise.resolve({
              outcome: { status: 200, body: {} },
              issuance: [{ phase: "approved", grant: { grant_id: "fixture-grant" } }],
            }),
        },
      } as never),
  }));
  const failed = await legacyCase(MINIMA).run({
    adapter: { selectionFixture: () => Promise.resolve(issuingVariants) },
  } as never);
  assert.equal(legacyOutcomeName(failed.outcome), "fail", JSON.stringify(failed));
});

/** The stand-in's review, with the named surfaces the run could not read removed. */
const withoutReviewInputs =
  (change: (review: NonNullable<Awaited<ReturnType<NonNullable<Family["review"]>>>>) => object) =>
  (family: Family): Family => ({
    ...family,
    review: async (location, choice) => {
      const review = (await family.review?.(location, choice)) ?? null;
      return review ? ({ ...review, ...change(review) } as typeof review) : review;
    },
  });

test("purpose, retention and the envelope statement are Not verified without retained evidence or a rendered review", async () => {
  const results = await authorization(
    "AS-31a/authorization-family-request-commitments-and-retention-shape",
    withoutReviewInputs(() => ({ retained: () => Promise.resolve(null), renderedHtml: undefined }))
  );
  for (const id of ["6.16-9", "6.16-10", "6.16-11", "6.16-12"]) {
    assert.equal(outcome(results[id]), "pass", `${id}: ${missing(results[id])}`);
  }
  assert.match(missing(results["AS-31a"]), PATTERN_2);
  assert.match(missing(results["AS-31c"]), PATTERN_3);
});

test("the required-field floor in the grant is decided without retained evidence; the surfaces it lacks are named", async () => {
  const results = await authorization(
    "AS-51a/authorization-family-required-fields-in-review-and-results",
    withoutReviewInputs(() => ({ retained: () => Promise.resolve(null) }))
  );
  assert.equal(outcome(results["AS-51a"]), "pass", missing(results["AS-51a"]));
  assert.match(missing(results["AS-51b"]), PATTERN_2);
});

/**
 * Core 1194: the retained binding is read once after the approval and once after the authorization server restarted.
 * The grant id comes from the introspection answer the case itself asks for before it reads either.
 */
test("6.11-12 passes only when the same binding is read back after a restart", async () => {
  const caseId = "AS-51a/authorization-family-required-fields-in-review-and-results";
  const run = async (
    again: "same" | "floor-lost" | "stale-revision" | "unreadable" | "absent",
    first: "same" | "floor-lost" = "same"
  ) => {
    let grantId = "";
    const results = await authorization(caseId, (family) => {
      const seen: Family = {
        ...family,
        introspect: async (token: string) => {
          const answer = await family.introspect?.(token);
          grantId = String((answer as { grant_id?: unknown } | undefined)?.grant_id ?? "");
          return answer as never;
        },
      };
      return withoutReviewInputs((review) => {
        const receipt = (kind: "same" | "floor-lost" | "stale-revision") => ({
          provenance: "independent-owner-readback" as const,
          grantId,
          subjectAlias: "fixture-owner",
          revision: kind === "stale-revision" ? "an-earlier-revision" : review.revision,
          floor: kind === "floor-lost" ? null : { stream: FIXTURE.stream, requiredFields: [FIXTURE.floor] },
          terms: null,
        });
        return {
          retainedBinding: async () => receipt(first),
          ...(again === "absent"
            ? {}
            : { retainedBindingAfterRestart: async () => (again === "unreadable" ? null : receipt(again)) }),
        };
      })(seen);
    });
    return results["6.11-12"];
  };
  const probe = await run("same");
  assert.ok(probe, "6.11-12 is not reported");
  const outcomes = {
    same: outcome(probe),
    floorLost: outcome(await run("floor-lost")),
    stale: outcome(await run("stale-revision")),
    unreadable: outcome(await run("unreadable")),
    absent: outcome(await run("absent")),
  };
  assert.deepEqual(outcomes, { same: "pass", floorLost: "fail", stale: "fail", unreadable: "not-verified", absent: "not-verified" }, JSON.stringify(outcomes));
  assert.match(missing(await run("absent")), /read again after the authorization server restarted/u);
  assert.match(missing(await run("unreadable")), /read again after the authorization server restarted/u);
});

const REVIEWED_TIME = "AS-28a/authorization-family-reviewed-time-meaning-and-bounds";
const withExplanation = (timeExplanation: string | undefined) =>
  withoutReviewInputs((review) => ({ shown: review.shown && { ...review.shown, timeExplanation } }));

test("the reviewed time records are Not verified when the review shows no time explanation", async () => {
  const results = await authorization(REVIEWED_TIME, withExplanation(undefined));
  for (const id of ["AS-28a", "AS-28c", "AS-28d"]) {
    assert.match(missing(results[id]), PATTERN_4, id);
  }
});

test("the localized display records are not decided from a review with no captured page", async () => {
  const results = await authorization(
    "AS-34a/authorization-family-localized-display-binding",
    withoutReviewInputs(() => ({ renderedHtml: undefined }))
  );
  for (const id of ["7.2-12", "AS-34c", "AS-34d"]) {
    assert.notEqual(outcome(results[id]), "pass", `${id}: ${missing(results[id])}`);
  }
});

test("the earlier-consent case is not decided from earlier steps that carry no captured page", async () => {
  const caseId = "7.2-13/authorization-family-earlier-consent-text-retained";
  const run = async (wrap?: (family: Family) => Family) =>
    Object.values(await authorization(caseId, wrap)).map((result) => outcome(result));
  assert.deepEqual(await run(), ["pass", "pass"]);
  const without = withoutReviewInputs((review) => ({
    earlierSteps: review.earlierSteps?.map(({ page: _page, ...step }) => step),
  }));
  assert.deepEqual(await run(without), ["not-verified", "not-verified"]);
});

test("a review whose stream rows state no required_fields leaves AS-51b and AS-51c unobserved, never failed or passed", async () => {
  const dropFloor = (family: Family): Family => {
    const wrapped = withoutReviewInputs((review) => {
      const bare = (terms: typeof review.shown) =>
        terms && { ...terms, streams: terms.streams.map(({ required_fields: _floor, ...rest }) => rest) };
      return { shown: bare(review.shown), artifact: bare(review.artifact), retained: async () => bare(await review.retained()) };
    });
    return wrapped(family);
  };
  const floor = await authorization("AS-51a/authorization-family-required-fields-in-review-and-results", dropFloor);
  assert.equal(outcome(floor["AS-51b"]), "not-verified", missing(floor["AS-51b"]));
  const empty = await authorization("AS-51c/authorization-family-empty-required-floor-is-explicit", dropFloor);
  assert.equal(outcome(empty["AS-51c"]), "not-verified", missing(empty["AS-51c"]));
});

test("AS-28b is Not verified when the review has wording but no captured page", async () => {
  const results = await authorization(REVIEWED_TIME, withoutReviewInputs(() => ({ renderedHtml: undefined })));
  assert.notEqual(outcome(results["AS-28b"]), "pass", "wording alone must not show that no label was drawn");
});

test("AS-28a decides only its sampled phrasings: other wording needs a reader, the opposite meaning fails", async () => {
  const meaning = "The statement's posted day.";
  const reworded = `${meaning} Records from 2026-01-01 up to but not including 2026-02-01. Records can hold content from outside the selected window, and you can see records leave.`;
  const results = await authorization(REVIEWED_TIME, withExplanation(reworded));
  assert.equal(outcome(results["AS-28a"]), "not-verified", missing(results["AS-28a"]));
  assert.match(missing(results["AS-28a"]), PATTERN_5);
  const opposite = `${meaning} Records at or after 2026-01-01 and on or before 2026-02-01. Records can hold content from outside the selected window, and you can see records leave.`;
  assert.equal(outcome((await authorization(REVIEWED_TIME, withExplanation(opposite)))["AS-28a"]), "fail");
});

test("AS-29e passes when the RS-side subject_id equals the pairwise subject.id (Core 1997: MAY differ)", async () => {
  const results = await authorization("AS-29a/authorization-family-pairwise-identifiers", (family) => ({
    ...family,
    introspect: async (token: string) => {
      const answer = (await family.introspect?.(token)) as Record<string, unknown>;
      const [detail] = (answer.authorization_details ?? []) as { grant?: { subject?: { id?: string } } }[];
      return { ...answer, subject_id: detail?.grant?.subject?.id };
    },
  }));
  assert.equal(outcome(results["AS-29e"]), "pass", missing(results["AS-29e"]));
});

// Resource records, through a front that changes one reply.

async function resourceResults(caseId: string, edit: Parameters<typeof behind>[0]) {
  let results: Record<string, LegacyAssertionResult> = {};
  await behind(edit, async (family) => {
    results = byRecord(await runLegacyFamilyAssertions(resourceCase(caseId), { families: { resources: family } }));
  });
  return results;
}

const isList = (exchange: Exchange) => exchange.method === "GET" && exchange.url.pathname.endsWith("/records");

test("a resources filter that is not applied fails 8.L1962a and RS-2a, not the stream membership record", async () => {
  // The front drops the record restriction from the narrow grant's list, as a server that ignores `resources` would.
  let firstList = true;
  const results = await resourceResults("RS-2a/grant-constraints-bound-every-read", (peer) => ({
    edit: (exchange, answer) => {
      if (
        !(
          isList(exchange) &&
          firstList &&
          answer.status === 200 &&
          !exchange.url.pathname.includes(peer.fixture.cast.streams.unrelated)
        )
      ) {
        return answer;
      }
      firstList = false;
      const body = parsed(answer);
      const rows = Array.isArray(body.data) ? body.data : [];
      return json(answer, { ...body, data: [...rows, { ...(rows[0] as object), id: "outside-the-filter" }] });
    },
  }));
  assert.equal(outcome(results["8.L1959b"]), "pass", missing(results["8.L1959b"]));
  assert.equal(outcome(results["8.L1962a"]), "fail", missing(results["8.L1962a"]));
  assert.equal(outcome(results["RS-2a"]), "fail", missing(results["RS-2a"]));
});

test("a tombstone with extra members fails RS-20c only; RS-20a counts the one tombstone for the deleted record", async () => {
  const results = await resourceResults("RS-20c/tombstones-for-removed-records-only", {
    edit: (exchange: Exchange, answer: Answer) => {
      const since = exchange.url.searchParams.get("changes_since");
      if (!(isList(exchange) && since && since !== "beginning" && answer.status === 200)) {
        return answer;
      }
      const body = parsed(answer);
      const data = (Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : []).map((row) =>
        row.deleted === true ? { ...row, deleted_at: "2026-12-01T00:00:00Z", connection_id: "c" } : row
      );
      return json(answer, { ...body, data });
    },
  });
  assert.equal(outcome(results["RS-20a"]), "pass", missing(results["RS-20a"]));
  assert.equal(outcome(results["RS-20c"]), "fail", missing(results["RS-20c"]));
});

const structured = (answer: Answer, status: number, code: string, type: string): Answer => ({
  ...json(answer, { error: { type, code, message: code, param: "fields" } }),
  status,
  headers: { ...answer.headers, "content-type": "application/json" },
});

test("a server that reads a dotted field name as a top-level name passes 8.L2223c and 4.7-14a", async () => {
  // No path syntax: the name is outside the grant, so a granted stream answers 403 field_not_granted and an ungranted
  // stream answers 403 grant_stream_not_allowed (the stream is authorized before Q is compared with G).
  const edit = (peer: Parameters<Extract<Parameters<typeof behind>[0], (peer: never) => unknown>>[0]) => ({
    edit: (exchange: Exchange, answer: Answer) => {
      const fields = exchange.url.searchParams.get("fields") ?? "";
      if (!(isList(exchange) && fields.includes("."))) {
        return answer;
      }
      return exchange.url.pathname.includes(`/${peer.fixture.cast.streams.primary}/`)
        ? structured(answer, 403, "field_not_granted", "permission_error")
        : structured(answer, 403, "grant_stream_not_allowed", "permission_error");
    },
  });
  const dotted = await resourceResults("8.L2223c/fields-are-top-level-names-only", edit);
  assert.equal(outcome(dotted["8.L2223c/fields-are-top-level-names-only"]), "pass");
  const order = await resourceResults("4.7-14a/explicit-fields-syntax-before-stream", edit);
  assert.equal(outcome(order["4.7-14a/explicit-fields-syntax-before-stream"]), "pass", JSON.stringify(order));
});

test("8.L2038b does not count another source's identifier named as an issuer or query base", () => {
  const own = "https://rs.example/a";
  const other = "https://rs.example";
  assert.equal(listsResource({ resource: own, authorization_servers: [other] }, other), false);
  assert.equal(listsResource({ resource: own, pdpp_core_query_base: `${other}/` }, other), false);
  assert.equal(listsResource({ resource: own, resources: [own, other] }, other), true);
  assert.equal(listsResource({ resource: own, sources: [{ resource: `${other}/` }] }, other), true);
});

test("8.L2416a is Not verified when the owner read ignores `fields`", async () => {
  // The front serves the whole record for the owner `fields=title` control, as a server without the capability would.
  const results = await resourceResults("8.L2416a/owner-current-field-error", {
    forward: (exchange: Exchange) => {
      if (!(isList(exchange) && exchange.url.searchParams.get("fields") === "title")) {
        return exchange;
      }
      const url = new URL(exchange.url);
      url.searchParams.delete("fields");
      return { ...exchange, url };
    },
  });
  const result = results["8.L2416a/owner-current-field-error"];
  assert.equal(outcome(result), "not-verified", JSON.stringify(result));
  assert.match(missing(result), PATTERN_6);
});

test("a legacy failure keeps its record's own sentence through credential redaction", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  // The minimum case returns one verdict per record, so each linked record's failure reads that record's own sentence.
  const linked = plan.cases.filter(({ legacy }) => legacy?.caseId === MINIMA);
  assert.ok(linked.length > 0);
  const failing = { outcome: "fail", detail: "A variant reached owner review.", evidence: [] } as const;
  const failed = legacyAssertionResults(plan, [
    {
      caseId: MINIMA,
      outcome: "fail",
      detail: "A variant reached owner review.",
      assertion: legacyCase(MINIMA).assertion,
      evidence: [],
      byRecord: Object.fromEntries(linked.map(({ requirement }) => [requirement.id, failing])),
    } as never,
  ]).filter((result) => result.outcome === "fail");
  assert.equal(failed.length, linked.length);
  for (const result of failed) {
    assert.ok(result.outcome === "fail");
    const item = linked.find(({ caseId }) => caseId === result.caseId);
    assert.ok(item);
    const sentence = item.legacy?.partial?.reason ?? item.requirement.text;
    assert.ok(redactCredentials(legacyDetail(result)).includes(sentence), legacyDetail(result));
  }
});

/** A front that removes `instance_id` from the `fetch_url` the RS injects on the reads `pick` selects. */
const strippingFetchUrl = (pick: (exchange: Exchange) => boolean) => ({
  edit: (exchange: Exchange, answer: Answer) => {
    if (!(pick(exchange) && answer.status === 200)) {
      return answer;
    }
    const strip = (row: unknown) => {
      const record = row as Record<string, unknown>;
      const data = (record.data ?? {}) as Record<string, unknown>;
      const ref = data.blob_ref as Record<string, unknown> | undefined;
      if (typeof ref?.fetch_url !== "string") {
        return row;
      }
      const url = new URL(ref.fetch_url, exchange.url);
      url.searchParams.delete("instance_id");
      return { ...record, data: { ...data, blob_ref: { ...ref, fetch_url: url.href } } };
    };
    const body = parsed(answer);
    return json(answer, Array.isArray(body.data) ? { ...body, data: body.data.map(strip) } : strip(body));
  },
});

test("8.15-3 fails when the record read injects a fetch_url without instance_id, even if the list read carries it", async () => {
  // Core 2354 puts no surface limit on the injected fetch_url: one surface that drops the selector breaks the duty.
  const detail = await resourceResults(
    "RS-23e/blob-fetch-requires-instance-id",
    strippingFetchUrl((exchange) => exchange.method === "GET" && !exchange.url.pathname.endsWith("/records"))
  );
  assert.equal(outcome(detail["8.15-3"]), "fail", missing(detail["8.15-3"]));
  const list = await resourceResults("RS-23e/blob-fetch-requires-instance-id", strippingFetchUrl(isList));
  assert.equal(outcome(list["8.15-3"]), "fail", missing(list["8.15-3"]));
  assert.equal(outcome(list["RS-23e"]), "pass", missing(list["RS-23e"]));
  const intact = await resourceResults(
    "RS-23e/blob-fetch-requires-instance-id",
    strippingFetchUrl(() => false)
  );
  assert.equal(outcome(intact["8.15-3"]), "pass", missing(intact["8.15-3"]));
});

// The version case leaves the whole-contract part to the implementer's signed statement.
const WHOLE_CONTRACT = /every contract this release serves that is incompatible with 0\.1 has its own identifier/u;
const PATTERN_9 = /returns the in-projection change, against which the unchanged record's absence is read/u;

test("an unchanged record's absence decides nothing in a resumed session that also dropped a required change", async () => {
  // The front drops every row from the resumed page: an empty delta omits the unchanged record too.
  const results = await resourceResults("RS-7b/session-returns-only-changes-in-the-projection", {
    edit: (exchange: Exchange, answer: Answer) => {
      const since = exchange.url.searchParams.get("changes_since");
      if (!(isList(exchange) && since && since !== "beginning" && answer.status === 200)) {
        return answer;
      }
      return json(answer, { ...parsed(answer), data: [] });
    },
  });
  for (const id of ["8.L2251d", "8.L2226b"]) {
    assert.equal(outcome(results[id]), "not-verified", missing(results[id]));
    assert.match(missing(results[id]), PATTERN_9);
  }
  assert.equal(outcome(results["RS-7b"]), "fail", missing(results["RS-7b"]));
  const intact = await resourceResults("RS-7b/session-returns-only-changes-in-the-projection", { edit: (_e, a) => a });
  assert.equal(outcome(intact["8.L2251d"]), "pass", missing(intact["8.L2251d"]));
});

test("RS-21b fails when a record deleted after a session's first page is served on a later page", async () => {
  // Core 2600: RS-21b's deletion clause is observed in the paginated horizon case, which deletes a record after page one.
  const horizon = "8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions";
  const results = await resourceResults(horizon, (peer) => {
    const { records } = peer.fixture.cast;
    const [, deleted] = [records.shared, records.blobbed, records.deletable, records.nullTime].sort((a, b) =>
      a < b ? -1 : Number(a > b)
    );
    return {
      edit: (exchange: Exchange, answer: Answer) => {
        const later = exchange.url.searchParams.has("cursor") && exchange.url.searchParams.has("changes_since");
        const body = parsed(answer);
        const [row] = Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : [];
        if (!(isList(exchange) && later && answer.status === 200 && row && row.deleted !== true)) {
          return answer;
        }
        const served = { ...row, id: deleted, data: { ...(row.data as object), id: deleted } };
        return json(answer, { ...body, data: [...(body.data as unknown[]), served] });
      },
    };
  });
  assert.equal(outcome(results["RS-21b"]), "fail", missing(results["RS-21b"]));
  const intact = await resourceResults(horizon, { edit: (_exchange, answer) => answer });
  assert.equal(outcome(intact["RS-21b"]), "pass", missing(intact["RS-21b"]));
});

const PATTERN_10 = /rendered final owner review \(the page the owner sees\).*\(target\)/u;
const PURPOSE_DISPLAY = ["6.R1091-2", "AS-6b", "6.R1090-5a", "6.R1090-5b"];

test("the purpose display records need the rendered review; the review terms alone do not show what the owner sees", async () => {
  const purpose = "AS-6a/authorization-family-extension-purpose";
  const unrendered = await authorization(
    purpose,
    withoutReviewInputs(() => ({ renderedHtml: undefined }))
  );
  for (const id of PURPOSE_DISPLAY) {
    assert.equal(outcome(unrendered[id]), "not-verified", `${id}: ${missing(unrendered[id])}`);
    assert.match(missing(unrendered[id]), PATTERN_10, id);
  }
  assert.equal(outcome(unrendered["AS-6a"]), "pass", missing(unrendered["AS-6a"]));
  const dropped = await authorization(
    purpose,
    withoutReviewInputs((review) => ({
      renderedHtml: review.renderedHtml?.replaceAll("Organize the selected synthetic records", "Records"),
    }))
  );
  for (const id of PURPOSE_DISPLAY) {
    assert.equal(outcome(dropped[id]), "fail", `${id}: ${missing(dropped[id])}`);
  }
  const shown = await authorization(purpose);
  for (const id of PURPOSE_DISPLAY) {
    assert.equal(outcome(shown[id]), "pass", `${id}: ${missing(shown[id])}`);
  }
});

test("8.L2498c keeps the alias probes' pass and leaves the whole-contract part to a statement", async () => {
  const results = await resourceResults("RS-11a/version-selection-and-rejection", { edit: (_e, answer) => answer });
  assert.equal(outcome(results["8.L2482e"]), "pass", missing(results["8.L2482e"]));
  assert.equal(outcome(results["8.L2498c"]), "not-verified", missing(results["8.L2498c"]));
  assert.match(missing(results["8.L2498c"]), WHOLE_CONTRACT);
});

test("a page cursor that decodes to a page number fails 4.4-3, and a clean token pass says it was sampled", async () => {
  const sessionShape = "RS-21b/session-order-expansion-and-opaque-tokens";
  const results = await resourceResults(sessionShape, {
    edit: (exchange: Exchange, answer: Answer) => {
      const body = parsed(answer);
      if (!(isList(exchange) && answer.status === 200 && typeof body.next_cursor === "string")) {
        return answer;
      }
      return json(answer, { ...body, next_cursor: Buffer.from(JSON.stringify({ page: 2 })).toString("base64url") });
    },
  });
  assert.equal(outcome(results["4.4-3"]), "fail", missing(results["4.4-3"]));
  const intact = await resourceResults(sessionShape, { edit: (_exchange, answer) => answer });
  for (const id of ["4.4-1", "4.4-3"]) {
    const result = intact[id];
    assert.equal(outcome(result), "pass", missing(result));
    assert.ok(result?.outcome === "pass" && result.sampleNote !== undefined, `${id} carries no sample note`);
  }
});

const PATTERN_11 = /reports the blob's size in Content-Length/u;

test("HEAD without a size leaves 8.L2380a Not verified, and a wrong size fails it", async () => {
  const blobCase = "RS-18a/blob-served-only-through-a-readable-reference";
  const head = (change: (headers: Answer["headers"]) => Answer["headers"]) => ({
    edit: (exchange: Exchange, answer: Answer) =>
      exchange.method === "HEAD" && answer.status === 200 ? { ...answer, headers: change(answer.headers) } : answer,
  });
  const sizeless = await resourceResults(
    blobCase,
    head(({ "content-length": _length, ...rest }) => rest)
  );
  assert.equal(outcome(sizeless["8.L2380a"]), "not-verified", missing(sizeless["8.L2380a"]));
  assert.match(missing(sizeless["8.L2380a"]), PATTERN_11);
  const wrong = await resourceResults(
    blobCase,
    head((headers) => ({ ...headers, "content-length": "1" }))
  );
  assert.equal(outcome(wrong["8.L2380a"]), "fail", missing(wrong["8.L2380a"]));
  // The edit proxy drops Content-Length as a hop header, so the clean control reads the stand-in directly.
  const peer = await startResourceStandIn();
  try {
    const intact = byRecord(await runLegacyFamilyAssertions(resourceCase(blobCase), { families: { resources: peer } }));
    assert.equal(outcome(intact["8.L2380a"]), "pass", missing(intact["8.L2380a"]));
  } finally {
    await peer.close();
  }
});

test("the error-table rows say a pass covers only the probes they name", async () => {
  const results = await resourceResults("RS-6/structured-errors", { edit: (_exchange, answer) => answer });
  for (const id of ["RS-6", "8.L1963a", "8.L2384a", "8.L2414a", "8.L2418a", "8.L2429a"]) {
    const result = results[id];
    assert.equal(outcome(result), "pass", missing(result));
    assert.ok(result?.outcome === "pass" && result.sampleNote !== undefined, `${id} carries no sample note`);
  }
});

const SEQUENTIAL = /not tested by concurrent refreshes/u;

test("the atomic refresh supersession pass says it was shown by sequential exchanges only", async () => {
  const refresh = TOKEN_LIFECYCLE_CASES.find(
    ({ caseId }) => caseId === "AS-20/token-family-no-single-use-refresh-token"
  );
  assert.ok(refresh);
  const peer = await startClientFixture();
  try {
    const results = byRecord(await runLegacyFamilyAssertions(refresh, { families: { tokens: peer.tokenLifecycle } }));
    const result = results["S10-token-security-15"];
    assert.equal(outcome(result), "pass", missing(result));
    assert.ok(result?.outcome === "pass" && result.sampleNote !== undefined, "no sample note");
    assert.match(result.testedOn?.[0]?.assertion ?? "", SEQUENTIAL);
    assert.ok((result.testedOn?.[0]?.exchanges.length ?? 0) > 0);
  } finally {
    await peer.close();
  }
});

const COMPARED_OWNER_CAPABILITIES = /compared with independent fixture evidence/u;
const CLAUSE_NOT_EXERCISED = /current declaration never decides the comparison is not exercised/u;

test("owner metadata compares seeded capabilities; the frozen-type clause names what remains unexercised", async () => {
  const owner = await resourceResults("RS-14/owner-stream-metadata-is-whole", { edit: (_exchange, answer) => answer });
  for (const id of ["RS-14", "8.L2109a"]) {
    const result = owner[id];
    assert.equal(outcome(result), "pass", missing(result));
    assert.match(
      result?.outcome === "pass" ? (result.testedOn?.[0]?.assertion ?? "") : "",
      COMPARED_OWNER_CAPABILITIES,
      id
    );
  }
  const time = await resourceResults("RS-22a/time-bounds-follow-the-frozen-type", {
    edit: (_exchange, answer) => answer,
  });
  const result = time["RS-22a"];
  assert.equal(outcome(result), "pass", missing(result));
  assert.match(result?.outcome === "pass" ? (result.testedOn?.[0]?.assertion ?? "") : "", CLAUSE_NOT_EXERCISED);
});

test("a random opaque cursor never carries a short fixture id by chance; a cursor that encodes one still does", () => {
  // A kit's fixture ids may be two characters, which random cursor text holds about once in seven tokens.
  const ids = ["n1", "n2", "n3", "rec-shared-0001"];
  for (let round = 0; round < 20_000; round += 1) {
    const bytes = randomBytes(round % 2 === 0 ? 32 : 24);
    for (const token of [bytes.toString("base64url"), bytes.toString("base64"), bytes.toString("hex")]) {
      assert.deepEqual(carriedValues(token, ids), [], token);
    }
  }
  const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  assert.deepEqual(carriedValues(encoded({ id: "n1", after: 3 }), ids), ["n1"]);
  assert.deepEqual(carriedValues("after:n2", ids), ["n2"]);
  assert.deepEqual(carriedValues("n3", ids), ["n3"]);
  assert.deepEqual(carriedValues(`after-n1-${randomUUID()}`, ids), ["n1"]);
  assert.deepEqual(carriedValues(`${randomBytes(12).toString("base64url")}rec-shared-0001`, ids), ["rec-shared-0001"]);
});

const UNDECLARED_QUERY = /expectedOwnerMetadata\.query declares it/u;

test("8.12-7 is Not verified, not passed, when the target declares no query power to compare", async () => {
  const legacy = RESOURCE_SERVER_CASES.find(({ caseId }) => caseId === "RS-14/owner-metadata-full-current-document");
  assert.ok(legacy);
  const adapter = new SelfTestAdapter();
  const { streams } = await adapter.setup();
  try {
    const declared = await runCase(legacy, makeContext(adapter, streams));
    assert.equal(legacyOutcomeName(declared.outcome), "pass", legacyDetail(declared));
    const undeclared = streams.map((stream) =>
      stream.expectedOwnerMetadata
        ? { ...stream, expectedOwnerMetadata: { ...stream.expectedOwnerMetadata, query: {} } }
        : stream
    );
    const result = await runCase(legacy, makeContext(adapter, undeclared));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.match(legacyDetail(result), UNDECLARED_QUERY);
  } finally {
    await adapter.teardown();
  }
});

// Since 7e3535bdf0 a leg is left open only after a fresh second attempt also met the expiry.
const EXPIRED_SESSION = /410 cursor_expired on a first attempt and again on a fresh one \(Core 321 and 2599 allow it\)/u;

test("a continuation page expired with 410 cursor_expired leaves the horizon records Not verified, not failed", async () => {
  const results = await resourceResults("8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions", {
    edit: (exchange: Exchange, answer: Answer) =>
      isList(exchange) && exchange.url.searchParams.has("cursor") && exchange.url.searchParams.has("changes_since")
        ? {
            ...json(answer, {
              error: { type: "gone_error", code: "cursor_expired", message: "expired", request_id: "probe" },
            }),
            status: 410,
          }
        : answer,
  });
  for (const id of ["8.L2255a", "8.L2255d", "8.L2255e", "8.L2255f", "8.L2249a", "8.L2245e", "RS-21b"]) {
    assert.equal(outcome(results[id]), "not-verified", `${id}: ${missing(results[id])}`);
    assert.match(missing(results[id]), EXPIRED_SESSION, id);
  }
});

const ATTRIBUTABLE = /attributable to one path/u;

/** RS-17 against the stand-in, with the unknown-semantic stream's second write answered as `rewrite` says. */
async function provenanceWith(rewrite: (reply: PdppResponse) => PdppResponse) {
  const peer = await startResourceStandIn();
  try {
    const opened = peer.openProvenanceProbe;
    assert.ok(opened);
    const family = {
      ...peer,
      openProvenanceProbe: async () => {
        const probe = await opened();
        const unknown = probe.streams.find(({ semantics }) => !["append_only", "mutable_state"].includes(semantics));
        const submit = probe.family.submitRecord;
        assert.ok(unknown && submit);
        let writes = 0;
        return {
          ...probe,
          family: {
            ...probe.family,
            submitRecord: async (instance: string, record: Parameters<typeof submit>[1]) => {
              const reply = await submit(instance, record);
              writes += record.stream === unknown.name ? 1 : 0;
              return record.stream === unknown.name && writes === 2 ? rewrite(reply) : reply;
            },
          },
        };
      },
    };
    const [result] = await runLegacyFamilyAssertions(resourceCase(RS17), { families: { resources: family } });
    return result;
  } finally {
    await peer.close();
  }
}

const RS17 = "RS-17/does-not-normalize-unknown-source-kinds-or-stream-semantics";

test("RS-17: an unrelated conflict on the unknown stream is ambiguous, and a provenance pass alone does not pass the record", async () => {
  const conflict = (code: string | undefined) => (reply: PdppResponse) => ({
    ...reply,
    status: 409,
    json: { records_conflicted: 1, ...(code ? { error: { code } } : {}) },
  });
  const unrelated = await provenanceWith(conflict("rate_limited"));
  assert.equal(legacyOutcomeName(unrelated?.outcome), "not-verified", JSON.stringify(unrelated));
  assert.match(unrelated?.outcome === "not-verified" ? unrelated.missingInput : "", ATTRIBUTABLE);
  // A refusal of the write followed by a conflict on the rewrite is not one path either.
  const appendLike = await provenanceWith(conflict(undefined));
  assert.equal(legacyOutcomeName(appendLike?.outcome), "not-verified", JSON.stringify(appendLike));
  const clean = await provenanceWith((reply) => reply);
  assert.equal(legacyOutcomeName(clean?.outcome), "pass", JSON.stringify(clean));
});

test("a stop's owner is typed: the suite's own gaps are the suite's, a control the adapter lacks is the developer's", async () => {
  // The runner reads the owner from the error's type, never from its message.
  const throwing = (error: Error): FamilyCase<"resources"> => ({
    caseId: "synthetic/missing-input-owner",
    family: "resources",
    requirements: requirementRecords(["RS-1"]),
    run: () => Promise.reject(error),
  });
  const [suite] = await runLegacyFamilyAssertions(throwing(stop.suiteError("The case's own observation")), {
    families: { resources: {} },
  } as never);
  assert.equal(suite?.outcome === "not-verified" ? suite.cause : undefined, "suite");
  const [target] = await runLegacyFamilyAssertions(throwing(stop.control("adapterMember", "An adapter member")), {
    families: { resources: {} },
  } as never);
  assert.equal(target?.outcome === "not-verified" ? target.cause : undefined, "target");
  // A per-record legacy case that decided its run but gave a record no verdict has a suite defect.
  const plan = buildAssessmentPlan({ roles: ["client", "authorization-server", "resource-server"] });
  const sibling = "AS-26/P2-package-sibling-remains-readable";
  const recordOf = (aggregate: object) => {
    const typed = legacyAssertionResults(plan, [{ caseId: sibling, ...aggregate } as never]).find(
      ({ caseId }) => caseId === `${sibling}@P2-1`
    );
    return typed && legacyOutcome(typed);
  };
  const decided = recordOf({ outcome: "pass", evidence: [], byRecord: {} });
  assert.equal(decided?.outcome === "not-verified" ? decided.cause : undefined, "suite", JSON.stringify(decided));
  const blocked = recordOf({
    outcome: "not-run",
    reason: reason.fixture("adapter-fixture", "A target fixture"),
  });
  assert.equal(blocked?.outcome === "not-verified" ? blocked.cause : undefined, "target", JSON.stringify(blocked));
});
