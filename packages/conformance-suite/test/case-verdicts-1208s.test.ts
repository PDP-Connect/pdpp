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
import { test } from "node:test";
import { redactCredentials } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { listsResource } from "../src/tests/resource-protected-sources.ts";
import { SELECTION_REQUEST_SHAPE_CASES } from "../src/tests/selection-request-shape.ts";
import type { Answer, Exchange } from "./fixtures/edit-proxy.ts";
import { behind, json, parsed } from "./fixtures/resource-front.ts";

const PATTERN_1 = /accepted invalid request 8 \(of 8\)/u;
const PATTERN_2 = /retained consent evidence.*\(target\)/u;
const PATTERN_3 = /rendered final owner review.*\(target\)/u;
const PATTERN_4 = /time explanation of the final owner review.*\(target\)/u;
const PATTERN_5 = /phrasing the suite samples.*\(suite\)/u;
const PATTERN_6 = /omits a field the unprojected read carries/u;
const PATTERN_7 = /A valid minimum reaches review/u;
const PATTERN_8 = /A valid control the target accepts: the target refused valid control 7 \(of 8\).*\(target\)/u;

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
const byRecord = (results: readonly AssertionResult[]) =>
  Object.fromEntries(results.map((result) => [result.caseId.split("@").at(-1) ?? result.caseId, result]));

async function authorization(caseId: string, wrap: (family: Family) => Family = (family) => family) {
  const family = wrap(createAuthorizationStandIn(undefined, {}) as unknown as Family);
  return byRecord(await runFamilyAssertions(authorizationCase(caseId), { families: { authorization: family } }));
}

const outcome = (result: AssertionResult | undefined) => result?.outcome;
const missing = (result: AssertionResult | undefined) =>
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

const streamsOf = (details: unknown[]) =>
  details.flatMap((detail) => ((detail as { streams?: unknown[] }).streams ?? []) as Record<string, unknown>[]);
// The typed-time-bounds control that names the untimed stream with no time_range, and the probe that adds one.
const untimedControl = (details: unknown[]) =>
  streamsOf(details).some((row) => row.name === FIXTURE.optional && row.time_range === undefined);
const untimedProbe = (details: unknown[]) =>
  streamsOf(details).some((row) => row.name === FIXTURE.optional && row.time_range !== undefined);
const refusedAsInvalidRequest = () => Response.json({ error: "invalid_request" }, { status: 400 });
const acceptedPar = () => Response.json({ request_uri: "urn:fixture:accepted", expires_in: 60 }, { status: 201 });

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
    answering(
      (details) => untimedControl(details) || untimedProbe(details),
      () => acceptedPar()
    )
  );
  assert.equal(outcome(results["6.11-14"]), "fail", missing(results["6.11-14"]));
  assert.match(JSON.stringify(results["6.11-14"]), PATTERN_1);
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

test("AS-12 is Not verified when the valid view is not admitted, and fails when the outside view is", async () => {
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
  assert.ok("outcome" in refusesAll && refusesAll.outcome === "not-verified", JSON.stringify(refusesAll));
  const admitsOutside = await run((document) => (view(document) === "outside" ? "accepted" : "rejected"), undefined);
  assert.ok("outcome" in admitsOutside && admitsOutside.outcome === "fail", JSON.stringify(admitsOutside));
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

test("a legacy minimum case is Not verified when its valid control does not reach owner review", async () => {
  const refusedVariants = legacyFixture(() => ({
    outcome: { status: 400, errorCode: "invalid_authorization_details", body: "{}" },
  }));
  const verdict = await legacyCase(MINIMA).run({
    adapter: { selectionFixture: () => Promise.resolve(refusedVariants) },
  } as never);
  assert.equal(verdict.outcome, "not-verified", JSON.stringify(verdict));
  assert.equal("cause" in verdict && verdict.cause, "target");
  const reviewedVariants = legacyFixture(() => ({
    outcome: { status: 201, body: JSON.stringify({ request_uri: "urn:fixture" }) },
    choose: () => Promise.resolve(null),
  }));
  const failed = await legacyCase(MINIMA).run({
    adapter: { selectionFixture: () => Promise.resolve(reviewedVariants) },
  } as never);
  assert.equal(failed.outcome, "fail", JSON.stringify(failed));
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
  for (const id of ["6.16-9", "6.16-10", "6.16-11", "6.16-12", "AS-31b"]) {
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

const REVIEWED_TIME = "AS-28a/authorization-family-reviewed-time-meaning-and-bounds";
const withExplanation = (timeExplanation: string | undefined) =>
  withoutReviewInputs((review) => ({ shown: review.shown && { ...review.shown, timeExplanation } }));

test("the reviewed time records are Not verified when the review shows no time explanation", async () => {
  const results = await authorization(REVIEWED_TIME, withExplanation(undefined));
  for (const id of ["AS-28a", "AS-28c", "AS-28d"]) {
    assert.match(missing(results[id]), PATTERN_4, id);
  }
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
  let results: Record<string, AssertionResult> = {};
  await behind(edit, async (family) => {
    results = byRecord(await runFamilyAssertions(resourceCase(caseId), { families: { resources: family } }));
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

test("a legacy failure keeps its assertion text through credential redaction", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const failed = legacyAssertionResults(plan, [
    {
      caseId: MINIMA,
      outcome: "fail",
      detail: "A variant reached owner review.",
      assertion: legacyCase(MINIMA).assertion,
      evidence: [],
    } as never,
  ]).find((result) => result.outcome === "fail");
  assert.ok(failed && failed.outcome === "fail");
  assert.match(redactCredentials(failed.detail), PATTERN_7);
});
