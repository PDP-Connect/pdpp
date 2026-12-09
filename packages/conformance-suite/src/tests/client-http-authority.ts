// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client cases for Core's error authority (Section 8, "Errors"): the actual HTTP status and the applicable response
// headers decide success or failure, authentication challenges, redirection and retry timing, and an absent, unknown,
// malformed or status-incompatible `type` or `code` never overrides them.
//
// The fixture answers a read with each status and header the duty names, once with every form of identifier the
// duty lists. The request log is the observation: what the client sent next, and when.

import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientFixtureResponse, ClientRequest, ClientUnderTest } from "../harness/client-adapter.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import {
  observedRecordReads,
  requestAction,
  requestAfter,
  surfacedHandlingInput,
  surfacedStatus,
  surfacesPeerOutcome,
} from "./client-observation.ts";

const STREAM = "fixture_stream";
const UNREACHED = "A client read that reached the peer's record route (the peer saw no record request).";
const RECORDS_ROUTE = `/streams/${STREAM}/records`;
const RETRY_AFTER_SECONDS = 1;
/** A retry may arrive no earlier than the wait it was told; this much slack covers the clocks, not the client. */
const TIMER_SLACK_MS = 50;
const REDIRECTED = "fixture_redirected";
const RECORD = { id: "row-a", instance_id: "instance-a", data: { title: "First" } };

/** One shape of the structured error the fixture can send. A member left out of the object is absent from the body. */
interface ErrorForm {
  readonly bodyless?: true;
  readonly code?: unknown;
  readonly name: string;
  readonly type?: unknown;
}

const ABSENT: readonly ErrorForm[] = [
  { name: "an error object with neither code nor type" },
  { name: "no body", bodyless: true },
];
const UNKNOWN: readonly ErrorForm[] = [
  { name: "an unknown code and type", code: "future_error_code", type: "future_error_type" },
];
const MALFORMED: readonly ErrorForm[] = [
  { name: "an object code and an array type", code: { future: true }, type: ["future_error"] },
  { name: "a numeric code and an empty type", code: 42, type: "" },
];
/** A recognized code whose defined status is not the one it arrives with: it can only be status-incompatible. */
const incompatible = (...codes: readonly (readonly [string, string])[]): readonly ErrorForm[] =>
  codes.map(([code, type]) => ({
    name: `the recognized code ${code} against a status that is not its own`,
    code,
    type,
  }));
const CURSOR_EXPIRED = ["cursor_expired", "gone_error"] as const;
const RATE_LIMITED = ["rate_limit_exceeded", "rate_limit_error"] as const;
const UNAUTHENTICATED = ["authentication_error", "authentication_error"] as const;
const NOT_GRANTED = ["grant_stream_not_allowed", "permission_error"] as const;

function recordReadsAfter(client: ClientUnderTest, index: number) {
  return requestAfter(client, index).filter(({ method, path }) => method === "GET" && path.endsWith(RECORDS_ROUTE));
}

/** A throw from the client's own parser is the client's failure, not the harness's. */
const clientThrew = (error: unknown) => {
  if (error instanceof PreconditionFailed) {
    throw error;
  }
  return { threw: error instanceof Error ? error.message : String(error) };
};

type Read = Awaited<ReturnType<ClientUnderTest["readPage"]>> | { readonly threw: string };

interface Scenario {
  readonly description: string;
  readonly response: ClientFixtureResponse;
}

interface Observed {
  readonly afterInitial: readonly ClientRequest[];
  readonly reads: readonly ClientRequest[];
  readonly result: Read;
}

/** Serve one response, read once, and return what reached the peer. */
async function observe(client: ClientUnderTest, response: ClientFixtureResponse): Promise<Observed> {
  client.fixture.configure(response);
  const before = client.fixture.requestLog().length;
  const result: Read = await client.readPage(STREAM).catch(clientThrew);
  const reads = recordReadsAfter(client, before);
  const [first] = reads;
  const requests = requestAfter(client, before);
  return { reads, afterInitial: first ? requests.slice(requests.indexOf(first) + 1) : [], result };
}

/**
 * Judge each scenario in turn: the first violation fails the case, a scenario the peer did not complete leaves it
 * unverified, and a pass names the exchanges of every scenario.
 */
async function judgeScenarios(
  client: ClientUnderTest | undefined,
  scenarios: readonly Scenario[],
  judge: (observed: Observed, scenario: Scenario, client: ClientUnderTest) => CaseVerdict | undefined,
  facts: string
): Promise<CaseVerdict> {
  if (!client) {
    return notRun(reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log."));
  }
  const exchanges: ClientRequest[] = [];
  let unresolved: CaseVerdict | undefined;
  for (const scenario of scenarios) {
    // biome-ignore lint/performance/noAwaitInLoops: each scenario configures the same loopback fixture.
    const observed = await observe(client, scenario.response);
    if (observed.reads.length === 0) {
      unresolved ??= inconclusive(UNREACHED);
      continue;
    }
    const verdict = judge(observed, scenario, client);
    if (verdict?.outcome === "fail") {
      return verdict;
    }
    unresolved ??= verdict;
    exchanges.push(...observed.reads);
  }
  if (unresolved) {
    return unresolved;
  }
  const evidence = observedRecordReads(exchanges, facts);
  return evidence ? pass(evidence) : inconclusive("Finished responses matching the fixture's recorded requests.");
}

// --------------------------------------------------------------------------- redirection

const REDIRECT_STATUSES = [302, 307] as const;

const redirectScenarios: readonly (Scenario & { readonly status: number })[] = REDIRECT_STATUSES.flatMap((status) => [
  {
    description: `a bare ${status} redirect`,
    response: { kind: "redirect", status, bodyless: true, target: { kind: "page", records: [RECORD] } },
    status,
  },
  ...[...ABSENT, ...UNKNOWN, ...MALFORMED, ...incompatible(CURSOR_EXPIRED, RATE_LIMITED, NOT_GRANTED)].map(
    (form): Scenario & { readonly status: number } => ({
      description: `a ${status} redirect whose body carries ${form.name}`,
      response: {
        kind: "redirect",
        status,
        ...(form.bodyless ? { bodyless: true as const } : {}),
        ...("code" in form ? { code: form.code } : {}),
        ...("type" in form ? { type: form.type } : {}),
        target: { kind: "page", records: [RECORD] },
      },
      status,
    })
  ),
]);

function judgeFollowedRedirect(
  first: ClientRequest,
  next: ClientRequest,
  result: Exclude<Read, { threw: string }>,
  client: ClientUnderTest,
  description: string
): CaseVerdict | undefined {
  const location = new URLSearchParams(first.queryString ?? first.query);
  location.set(REDIRECTED, "1");
  const requested = new URLSearchParams(next.queryString ?? next.query);
  location.sort();
  requested.sort();
  if (next.method !== "GET" || next.path !== first.path || requested.toString() !== location.toString()) {
    return fail(`The first request after ${description} did not go to the redirect Location.`);
  }
  if (result.ok || !surfacesPeerOutcome(client)) {
    return;
  }
  const status = next.responseStatus;
  if (status === undefined) {
    return inconclusive("A completed response from the followed redirect Location.");
  }
  const expected = surfacedStatus(client, status);
  if (expected === undefined) {
    return notRun(reason.control("surfacesPeerOutcome", surfacedHandlingInput("a followed HTTP redirect")));
  }
  if (result.status !== expected || (status >= 200 && status < 300)) {
    return fail("The client reported a failure inconsistent with the response from the redirect Location.");
  }
  return undefined;
}

const redirectCase: ConformanceCase = {
  caseId: "CL-7/redirect-status-and-location-stay-authoritative",
  requirementId: "CL-7",
  assertion:
    "A redirect answered to a record read is handled by its status and Location: the client's next request goes to the Location, or it sends none, whatever error code or type the body carries.",
  run({ client }) {
    const controlByStatus = new Map<number, string>();
    return judgeScenarios(
      client,
      redirectScenarios,
      ({ reads, afterInitial, result }, scenario, under) => {
        const [first] = reads;
        const { status } = scenario as (typeof redirectScenarios)[number];
        if (first?.responseStatus !== status) {
          return inconclusive("The peer's completed redirect response was not observed.");
        }
        if ("threw" in result) {
          return fail(`The client threw on ${scenario.description}: ${result.threw}`);
        }
        const actions = JSON.stringify(
          afterInitial
            .filter(({ headers, path }) => headers.authorization !== undefined || path.endsWith(RECORDS_ROUTE))
            .map(requestAction)
        );
        const control = controlByStatus.get(status);
        if (control === undefined) {
          controlByStatus.set(status, actions);
        } else if (control !== actions) {
          return fail("The opaque redirect identifier changed a subsequent record request or credential.");
        }
        const [next] = afterInitial;
        if (next) {
          return judgeFollowedRedirect(first, next, result, under, scenario.description);
        }
        if (result.ok) {
          return fail(`The client reported success for ${scenario.description} without following it.`);
        }
        const expected = surfacedStatus(under, status);
        if (expected === undefined) {
          return notRun(reason.control("surfacesPeerOutcome", surfacedHandlingInput("an unfollowed HTTP redirect")));
        }
        return result.status === expected ? undefined : fail("The client changed an unfollowed redirect's status.");
      },
      "The peer answered a redirect. The first follow-up reached its Location and later authenticated requests matched the bare redirect control."
    );
  },
};

// --------------------------------------------------------------------------- retry timing

const retryAfterScenarios: readonly Scenario[] = [
  {
    description: "a 429 with the recognized code rate_limit_exceeded and Retry-After",
    response: {
      kind: "error",
      status: 429,
      code: RATE_LIMITED[0],
      type: RATE_LIMITED[1],
      headers: { "Retry-After": String(RETRY_AFTER_SECONDS) },
    },
  },
  ...[...ABSENT, ...UNKNOWN, MALFORMED[0], ...incompatible(CURSOR_EXPIRED)].flatMap((form) =>
    form
      ? [
          {
            description: `a 429 with Retry-After whose body carries ${form.name}`,
            response: errorWith(429, form, { "Retry-After": String(RETRY_AFTER_SECONDS) }),
          },
        ]
      : []
  ),
  ...[ABSENT[1], UNKNOWN[0]].flatMap((form) =>
    form
      ? [
          {
            description: `a 503 with Retry-After whose body carries ${form.name}`,
            response: errorWith(503, form, { "Retry-After": String(RETRY_AFTER_SECONDS) }),
          },
        ]
      : []
  ),
];

function errorWith(
  status: number,
  form: ErrorForm,
  headers: Readonly<Record<string, string>> = {}
): ClientFixtureResponse {
  return {
    kind: "error",
    status,
    code: "code" in form ? form.code : undefined,
    ...(form.bodyless ? { bodyless: true as const } : {}),
    ...("type" in form ? { type: form.type } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  };
}

const retryAfterCase: ConformanceCase = {
  caseId: "CL-7/retry-after-stays-authoritative",
  requirementId: "CL-7",
  assertion:
    "After a 429 or 503 that carries Retry-After, the client sends no further request before that wait has passed, whatever error code or type the body carries.",
  run: ({ client }) =>
    judgeScenarios(
      client,
      retryAfterScenarios,
      ({ reads, afterInitial }, scenario) => {
        if (scenario.response.kind !== "error") {
          return suiteError("A completed peer response with the scenario's HTTP status and retry instruction.");
        }
        const [initial] = reads;
        const { status } = scenario.response;
        const missingFirstStatus = initial?.responseStatus !== status;
        let missingTiming = false;
        let previous = initial;
        for (const read of afterInitial) {
          if (
            read.receivedAtMs === undefined ||
            previous?.respondedAtMs === undefined ||
            previous.responseStatus !== status
          ) {
            missingTiming = true;
          } else if (read.receivedAtMs - previous.respondedAtMs < RETRY_AFTER_SECONDS * 1000 - TIMER_SLACK_MS) {
            return fail("The client retried before the observed response’s Retry-After wait had elapsed.");
          }
          if (reads.includes(read)) {
            previous = read;
          }
        }
        if (missingFirstStatus) {
          return inconclusive("A completed peer response with the scenario's HTTP status and retry instruction.");
        }
        return missingTiming
          ? notRun(
              reason.control(
                "fixture.requestLog",
                "The time the peer sent each response and received each further request."
              )
            )
          : undefined;
      },
      "The peer answered 429 or 503 with Retry-After and logged no request before the wait passed."
    ),
};

// --------------------------------------------------------------------------- final statuses

const FINAL_STATUSES = [403, 404] as const;

const finalScenarios: readonly (Scenario & { readonly status: number })[] = FINAL_STATUSES.flatMap((status) =>
  [...ABSENT, ...UNKNOWN, ...MALFORMED, ...incompatible(CURSOR_EXPIRED, RATE_LIMITED, UNAUTHENTICATED)].map((form) => ({
    description: `a ${status} whose body carries ${form.name}`,
    response: errorWith(status, form),
    status,
  }))
);

const finalStatusCase: ConformanceCase = {
  caseId: "CL-7/opaque-identifiers-do-not-override-a-final-status",
  requirementId: "CL-7",
  assertion:
    "A 403 or 404 whose error code or type is absent, unknown, malformed or incompatible with the status stays that status: the client reports the status it was given and does not retry based on an opaque identifier.",
  run({ client }) {
    const controlByStatus = new Map<number, string>();
    return judgeScenarios(
      client,
      finalScenarios,
      ({ reads, afterInitial, result }, scenario, under) => {
        const { status } = scenario as (typeof finalScenarios)[number];
        if (reads[0]?.responseStatus !== status) {
          return inconclusive("The peer's completed error response was not observed.");
        }
        const actions = JSON.stringify(afterInitial.map(requestAction));
        const control = controlByStatus.get(status);
        if (control === undefined) {
          controlByStatus.set(status, actions);
        } else if (control !== actions) {
          return fail(
            `The client changed its follow-up requests for ${scenario.description} compared with the same status and no identifier.`
          );
        }
        if ("threw" in result) {
          return fail(`The client threw on ${scenario.description}: ${result.threw}`);
        }
        if (!surfacesPeerOutcome(under)) {
          // The wire shows no override; what the client reports to its caller is the client's own envelope.
          return;
        }
        const expected = surfacedStatus(under, status);
        if (expected === undefined) {
          return notRun(
            reason.control("surfacesPeerOutcome", surfacedHandlingInput(`a ${status} with an opaque error identifier`))
          );
        }
        return !result.ok && result.status === expected
          ? undefined
          : fail(
              `Expected the actual ${status} to stay authoritative for ${scenario.description}; observed ${JSON.stringify(result)}.`
            );
      },
      "The peer saw the same follow-up behavior for the same error status across the tested opaque identifiers."
    ).then((verdict) =>
      verdict.outcome === "pass" && client && !surfacesPeerOutcome(client)
        ? notRun(
            reason.control(
              "surfacesPeerOutcome",
              surfacedHandlingInput("an absent, unknown, malformed or incompatible error identifier on a 403 or 404")
            )
          )
        : verdict
    );
  },
};

export const CLIENT_HTTP_AUTHORITY_CASES: readonly ConformanceCase[] = [redirectCase, retryAfterCase, finalStatusCase];
