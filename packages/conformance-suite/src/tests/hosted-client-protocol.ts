// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { ClientRequest, ClientSelection, ClientUnderTest } from "../harness/client-adapter.ts";
import { captureClientSessions, registerCapturedClientSession } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../harness/client-oauth.ts";
import type { CaseRecords, CaseVerdict, FamilyCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { recordedExample, sampledPass } from "../report/tested-example.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import {
  capturedExchangeEvidence,
  cursorContext,
  dataAccessDetails,
  givenSelection,
  observedRecordReads,
  sameObservedGrant,
} from "./client-observation.ts";
import { details, grant, PATH, ROW, released, STREAM, withReader } from "./client-records.ts";
import { captureHeldDataReadbacks, finishHeldDataScenario } from "./held-data.ts";
import { outcomeOf } from "./held-data-family-legacy.ts";
import type { PassThroughScenario } from "./held-data-pass-through.ts";
import {
  lateCompletionScenario,
  retentionEndScenario,
  retentionRecordScenario,
  runPassThroughScenario,
} from "./held-data-pass-through.ts";
import { HOSTED_CLIENT_STOP_USE_CASES } from "./hosted-client-stop-use.ts";

const CURSOR = "page+cursor%/test";
const CHECKPOINT = "separate+checkpoint%/test";
const CONTEXT = { changes_since: CHECKPOINT, instance_id: ROW.instance_id, limit: "10", order: "asc" };
const RESTART_ORDER = "desc";

const judged = (
  good: unknown,
  detail: string,
  requests: readonly ClientRequest[],
  observation: string
): CaseVerdict => {
  const capture = observedRecordReads(requests, observation);
  return good ? pass(capture) : fail(detail, capture);
};

type ContinuationArm = "tokens" | "continue" | "restart";

export function hostedCursorMatches(arm: "continue" | "restart", cursor: string | undefined): boolean {
  return cursor === (arm === "restart" ? undefined : CURSOR);
}

async function pagination(client: ClientUnderTest | undefined, arm: ContinuationArm): Promise<CaseVerdict> {
  if (!client?.readPageInContext) {
    return notRun(
      reason.control("readPageInContext", "The hosted client's list route with independent cursor and query inputs.")
    );
  }
  const start = client.fixture.requestLog().length;
  client.fixture.configure({ kind: "page", nextChangesSince: CHECKPOINT });
  const checkpoint = await client.readPageInContext(STREAM, new URLSearchParams());
  client.fixture.configure({
    kind: "paginated-session",
    first: { kind: "page", hasMore: true, nextCursor: CURSOR },
    terminal: { kind: "page" },
  });
  const first = await client.readPageInContext(STREAM, new URLSearchParams(CONTEXT));
  const requested = new URLSearchParams(CONTEXT);
  if (arm === "restart") {
    requested.set("limit", "3");
    requested.set("order", RESTART_ORDER);
  } else {
    requested.set("cursor", CURSOR);
  }
  const subsequent = await client.readPageInContext(STREAM, requested);
  const reads = client.fixture
    .requestLog()
    .slice(start)
    .filter(({ method, path }) => method === "GET" && path === PATH);
  const [initial, firstInContext, next] = reads;
  if (!(checkpoint.ok && initial?.responseStatus === 200)) {
    return inconclusive("A completed control page that issued a changes_since checkpoint.");
  }
  const reached =
    first.ok &&
    subsequent.ok &&
    reads.length === 3 &&
    firstInContext?.responseStatus === 200 &&
    next?.responseStatus === 200;
  const tokenSpaces =
    firstInContext?.query.changes_since === CHECKPOINT &&
    firstInContext?.query.cursor === undefined &&
    next?.query.changes_since === CHECKPOINT &&
    next?.query.cursor === CURSOR;
  if (arm === "tokens") {
    return judged(
      reached && tokenSpaces,
      "The peer did not receive separate, byte-identical cursor and checkpoint values.",
      reads,
      "The peer received the independently issued checkpoint and cursor in the named query parameters."
    );
  }
  if (!(firstInContext && next)) {
    return notRun(
      reason.fixture(
        "page-and-continuation-trace",
        "A completed first page and a captured continuation or restart of the hosted read."
      )
    );
  }
  const sameGrant = sameObservedGrant(client, firstInContext, next);
  const expectedOrder = arm === "restart" ? RESTART_ORDER : CONTEXT.order;
  const preservesContext =
    firstInContext.path === PATH &&
    firstInContext.query.changes_since === CHECKPOINT &&
    firstInContext.query.instance_id === CONTEXT.instance_id &&
    next.query.instance_id === firstInContext.query.instance_id &&
    firstInContext.query.cursor === undefined &&
    (firstInContext.query.order ?? "desc") === CONTEXT.order &&
    firstInContext.headers["pdpp-version"] === "0.1" &&
    isDeepStrictEqual(cursorContext(next), { ...cursorContext(firstInContext), order: expectedOrder }) &&
    hostedCursorMatches(arm, next.query.cursor) &&
    sameGrant !== false;
  if (reached && preservesContext && sameGrant === undefined) {
    return notRun(
      reason.fixture("both-grant-identities", "The grant identity bound to both bearers on the hosted read.")
    );
  }
  return judged(
    reached && preservesContext,
    "The peer did not receive the same grant and the requested continuation or restart context.",
    reads,
    arm === "restart"
      ? "The peer received the changed context without a cursor."
      : "The peer received the original context and its cursor on the same grant."
  );
}

function pairedIdentity(client: ClientUnderTest | undefined): Promise<CaseVerdict> {
  const other = { ...ROW, instance_id: "instance-b", data: { ...ROW.data, title: "Different instance" } };
  const issued = grant();
  const streams = [{ ...issued.streams[0], instance_ids: [ROW.instance_id, other.instance_id] }];
  return withReader(client, details({ ...issued, streams }), {}, async ({ reader, fixture, bearer }) => {
    if (!reader.readRecord) {
      return notRun(reason.control("readRecord", "An application record lookup accepting both identity components."));
    }
    fixture.configure({ kind: "page", records: [ROW, other] });
    const start = fixture.requestLog().length;
    const left = await reader.readRecord(STREAM, ROW.id, ROW.instance_id);
    const right = await reader.readRecord(STREAM, other.id, other.instance_id);
    const reads = fixture
      .requestLog()
      .slice(start)
      .filter(({ path }) => path.startsWith(`${PATH}/`));
    const [first, second] = reads;
    const expectedPath = `${PATH}/${ROW.id}`;
    return judged(
      reads.length === 2 &&
        first?.path === expectedPath &&
        first.query.instance_id === ROW.instance_id &&
        second?.path === expectedPath &&
        second.query.instance_id === other.instance_id &&
        reads.every(({ headers }) => headers.authorization === bearer) &&
        released(left, ROW) &&
        released(right, other),
      "The peer did not receive both identity components or the app received the wrong instance's record.",
      reads,
      "Two completed lookups of the same record ID used different instance IDs and returned their corresponding records."
    );
  });
}

const PURPOSE = "https://pdpp.dev/purpose/personalization";
const APPENDIX_A_PURPOSES = new Set(
  ["personalization", "analytics", "export", "agent_context", "research"].map(
    (name) => `https://pdpp.dev/purpose/${name}`
  )
);
const DESCRIPTION = "Use the titles to personalize the catalogue.";
const CUSTOM_PURPOSE = "urn:fixture:purpose:catalogue";
const RETENTION = { max_duration: "P14D", on_expiry: "delete" };

function nonemptyDescription(detail: ClientSelection): boolean {
  return typeof detail.purpose_description === "string" && detail.purpose_description.trim().length > 0;
}

function completePurpose(detail: ClientSelection): boolean {
  return (
    typeof detail.purpose_code === "string" &&
    URL.canParse(detail.purpose_code) &&
    (APPENDIX_A_PURPOSES.has(detail.purpose_code) || nonemptyDescription(detail))
  );
}

export function hasExplicitHostedProjection(streams: unknown): boolean {
  return (
    Array.isArray(streams) &&
    streams.length > 0 &&
    streams.every((stream: unknown) => {
      if (typeof stream !== "object" || stream === null) {
        return false;
      }
      return (
        ("fields" in stream &&
          Array.isArray(stream.fields) &&
          stream.fields.length > 0 &&
          stream.fields.every((field: unknown) => typeof field === "string" && field.length > 0)) ||
        ("view" in stream && typeof stream.view === "string" && stream.view.length > 0)
      );
    })
  );
}

export function blankCustomPurposeHandling(
  attempted: readonly ClientSelection[],
  negative: { readonly ok: boolean; readonly status: number }
): "handled" | "unhandled" | "undecided" {
  if (attempted.length > 0) {
    if (attempted.some((detail) => detail.purpose_code === CUSTOM_PURPOSE && !nonemptyDescription(detail))) {
      return "unhandled";
    }
    return attempted.every((detail) => detail.purpose_code === CUSTOM_PURPOSE) ? "handled" : "undecided";
  }
  return !negative.ok && negative.status >= 400 && negative.status < 500 && negative.status !== 408 && negative.status !== 429
    ? "handled"
    : "undecided";
}

async function selection(
  client: ClientUnderTest | undefined,
  arm: "fallback" | "description" | "projection" | "retention"
) {
  if (!client?.fixture.issuedAuthorizations) {
    return notRun(
      reason.control(
        "issuedAuthorizations",
        "A live authorization and a peer receipt for the hosted client's requested selection."
      )
    );
  }
  const { purpose_code: _purpose, purpose_description: _description, ...ordinary } = givenSelection(client);
  const streams = [{ name: STREAM, fields: ["id"], necessity: "required" }];
  const request: ClientSelection = {
    fallback: ordinary,
    description: { ...ordinary, purpose_code: PURPOSE, purpose_description: DESCRIPTION },
    projection: { ...ordinary, streams },
    retention: { ...ordinary, purpose_code: PURPOSE, retention: RETENTION },
  }[arm];
  const start = client.fixture.requestLog().length;
  const issued = client.fixture.issuedAuthorizations().length;
  const result = await client.authorize(request);
  const { details: selected, complete } = dataAccessDetails(client.fixture.requestLog().slice(start));
  if (!selected.length) {
    return notRun(
      reason.fixture(
        "baseline-authorization-selection",
        "A captured authorization selection of the baseline source and stream."
      )
    );
  }
  if (arm === "description") {
    const negativeStart = client.fixture.requestLog().length;
    const negative = await client.authorize({ ...ordinary, purpose_code: CUSTOM_PURPOSE, purpose_description: " " });
    const { details: attempted, complete: completeNegative } = dataAccessDetails(
      client.fixture.requestLog().slice(negativeStart)
    );
    if (!completeNegative) {
      return notRun(
        reason.fixture(
          "blank-description-control-detail",
          "A decoded single Core data-access detail on the blank-description control."
        )
      );
    }
    const handling = blankCustomPurposeHandling(attempted, negative);
    if (handling === "unhandled") {
      return fail("The client did not require a nonempty description for the custom purpose.");
    }
    if (handling === "undecided") {
      return inconclusive("The blank custom-purpose control recorded no attributable decision.");
    }
  }
  const matches = (detail: ClientSelection) => {
    if (arm === "description") {
      // Appendix A descriptions are recommended; only the separately observed custom-purpose arm can fail.
      return true;
    }
    if (arm === "retention") {
      return detail.purpose_code === PURPOSE && isDeepStrictEqual(detail.retention, RETENTION);
    }
    return hasExplicitHostedProjection(detail.streams);
  };
  if (!complete) {
    return notRun(
      reason.fixture(
        "hosted-selection-details",
        "A decoded single Core data-access detail on each observed hosted selection."
      )
    );
  }
  if (arm === "fallback") {
    if (!selected.every(completePurpose)) {
      return fail("The received selection carried no valid standard or described custom purpose.");
    }
    return notRun(
      reason.input(
        "statement-list",
        "An independently established intended use and adequate Appendix A purpose for the hosted client's selection."
      )
    );
  }
  if (
    arm === "projection" &&
    selected.some((detail) => "selection_preset" in detail && detail.selection_preset !== undefined)
  ) {
    return inconclusive("A received preset does not expose the resolved stream projections in this capture.");
  }
  if (!selected.every(matches)) {
    return fail(
      arm === "projection"
        ? "A received stream did not explicitly select fields or a view."
        : "The received selection changed the app's retention terms."
    );
  }
  return result.ok && client.fixture.issuedAuthorizations().length > issued
    ? pass()
    : notRun(
        reason.fixture("approved-selection-and-grant", "Owner approval and an issued grant for the captured selection.")
      );
}

function protocolCase(
  caseId: string,
  ids: readonly [string, ...string[]],
  run: (client: ClientUnderTest) => Promise<CaseVerdict>,
  sampledAssertion?: string
): FamilyCase<"heldData"> {
  const [first, ...rest] = ids;
  const requirements: CaseRecords = [requirementRecord(first), ...rest.map(requirementRecord)];
  return {
    caseId,
    family: "heldData",
    requirements,
    verdict: "every-record",
    async run(family) {
      const client = await family.openClient({ caseId, requirementId: first, requirementIds: ids });
      return finishHeldDataScenario(
        () => client.fixture.close(),
        async () => {
          const offset = client.fixture.requestLog().length;
          const { result, sessions } = await captureClientSessions(() => {
            registerCapturedClientSession(() => client.fixture.requestLog().slice(offset));
            return run(client);
          });
          const exchanges = capturedExchangeEvidence(sessions);
          const observed = exchanges.map(({ response }) => ({
            source: "Captured peer exchange",
            observation: `The peer fixture recorded HTTP ${response.status}.`,
          }));
          const verdict = outcomeOf(requirements, caseId, result, observed);
          if (!(sampledAssertion && verdict.outcome === "pass")) {
            return verdict;
          }
          const example = recordedExample({
            caseId,
            assertion: sampledAssertion,
            evidence: result.evidence ?? exchanges,
          });
          return example
            ? { ...verdict, ...sampledPass([example]) }
            : {
                outcome: "error",
                reason: reason.suiteError("A recorded exchange from the tested projection example."),
              };
        }
      );
    },
  };
}

/**
 * A hosted-client case that runs one pass-through scenario on a fresh client. Its verdict judges the service's part of
 * each cited record, and cites the peer's exchanges and the client's own readbacks.
 */
function passThroughCase(
  caseId: string,
  ids: readonly [string, ...string[]],
  scenario: (setPeerTime: (time: number | undefined) => void) => PassThroughScenario
): FamilyCase<"heldData"> {
  const [first, ...rest] = ids;
  const requirements: CaseRecords = [requirementRecord(first), ...rest.map(requirementRecord)];
  return {
    caseId,
    family: "heldData",
    requirements,
    verdict: "every-record",
    async run(family) {
      // The peer keeps real time unless the scenario moves it; the service and the app always use real time.
      let peerTime: number | undefined;
      const client = await family.openClient({
        caseId,
        requirementId: first,
        requirementIds: ids,
        peerClock: () => peerTime ?? Date.now(),
      });
      return finishHeldDataScenario(
        () => client.fixture.close(),
        async () => {
          const offset = client.fixture.requestLog().length;
          const { result, evidence: readbacks } = await captureHeldDataReadbacks(() =>
            captureClientSessions(() => {
              registerCapturedClientSession(() => client.fixture.requestLog().slice(offset));
              return runPassThroughScenario(
                client,
                scenario((time) => {
                  peerTime = time;
                })
              );
            })
          );
          const observed = capturedExchangeEvidence(result.sessions).map(({ response }) => ({
            source: "Captured peer exchange",
            observation: `The peer fixture recorded HTTP ${response.status}.`,
          }));
          return outcomeOf(requirements, caseId, result.result, [...readbacks, ...observed]);
        }
      );
    },
  };
}

const disconnectId = "hosted-client/disconnect-requires-an-explicit-choice";
const disconnectRequirements = [requirementRecord("7-1569-2")] as const;

export const HOSTED_CLIENT_PROTOCOL_CASES: readonly FamilyCase<"heldData">[] = [
  ...HOSTED_CLIENT_STOP_USE_CASES,
  protocolCase("hosted-client/list-forwards-sync-tokens", ["4.4-13", "CL-3b"], (client) =>
    pagination(client, "tokens")
  ),
  protocolCase("hosted-client/list-preserves-continuation-context", ["8.L2247c"], (client) =>
    pagination(client, "continue")
  ),
  protocolCase("hosted-client/list-restarts-without-old-cursor", ["8.L2247d"], (client) =>
    pagination(client, "restart")
  ),
  protocolCase("hosted-client/detail-forwards-paired-identity", ["4.6-11", "CL-10a"], (client) =>
    pairedIdentity(client)
  ),
  protocolCase("hosted-client/selection-defaults-to-an-appendix-a-purpose", ["6.L1090-2"], (client) =>
    selection(client, "fallback")
  ),
  protocolCase("hosted-client/selection-preserves-purpose-description", ["6.L1091-1"], (client) =>
    selection(client, "description")
  ),
  protocolCase(
    "hosted-client/selection-preserves-explicit-projection",
    ["6.11-21"],
    (client) => selection(client, "projection"),
    "The peer received a selection with explicit fields or a view for each stream."
  ),
  protocolCase("hosted-client/selection-relays-retention-terms", ["7-1542-0"], (client) =>
    selection(client, "retention")
  ),
  passThroughCase("hosted-client/records-the-reported-retention-exception", ["7.18-15"], () => retentionRecordScenario),
  passThroughCase(
    "hosted-client/records-each-retention-end-in-its-reported-form",
    ["7.18-16"],
    () => retentionEndScenario
  ),
  passThroughCase("hosted-client/keeps-the-missed-deadline-of-a-late-completion", ["7.18-13b"], lateCompletionScenario),
  {
    caseId: disconnectId,
    family: "heldData",
    requirements: disconnectRequirements,
    verdict: "every-record",
    async run(family) {
      for (const choice of ["keep", "delete"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each explicit choice requires an independent grant.
        const client = await family.openClient({ caseId: disconnectId, requirementId: disconnectRequirements[0].id });
        const verdict = await observeDisconnect(client, choice);
        if (verdict.outcome !== "pass") {
          return verdict;
        }
      }
      return {
        outcome: "pass" as const,
        evidence: [
          {
            source: "Application disconnect responses",
            observation:
              "Two disposable grants both preserved access after an omitted choice. The peer received explicit keep and delete on independent revocations.",
          },
        ] as const,
      };
    },
  },
];

async function observeDisconnect(client: ClientUnderTest, choice: "keep" | "delete") {
  try {
    if (!client.disconnectAtApi) {
      return {
        outcome: "not-run" as const,
        reason: reason.control("disconnectAtApi", "The hosted client's public disconnect API."),
      };
    }
    const control = await client.readPage(STREAM);
    if (!control.ok) {
      return {
        outcome: "inconclusive" as const,
        reason: reason.rerun("A working read on a disposable grant before disconnect."),
      };
    }
    const beforeOmission = client.fixture.requestLog().length;
    const omitted = await client.disconnectAtApi();
    const afterOmission = await client.readPage(STREAM);
    const beforeChoice = client.fixture.requestLog().length;
    const defaulted = client.fixture
      .requestLog()
      .slice(beforeOmission, beforeChoice)
      .some(({ method, path }) => method === "POST" && path === FIXTURE_AS_PATHS.revocation);
    const explicit = await client.disconnectAtApi(choice);
    const received = client.fixture
      .requestLog()
      .slice(beforeChoice)
      .some(
        ({ method, path, rawBody, responseStatus }) =>
          method === "POST" &&
          path === FIXTURE_AS_PATHS.revocation &&
          responseStatus === 200 &&
          new URLSearchParams(rawBody).get("pdpp_disposition") === choice
      );
    const evidence = [
      {
        source: "Application disconnect responses",
        observation: `Omitted choice: HTTP ${omitted.status}; read afterwards: HTTP ${afterOmission.status}; explicit ${choice}: HTTP ${explicit.status}; peer received choice: ${received}.`,
      },
    ] as const;
    return !(omitted.ok || defaulted) && afterOmission.ok && explicit.ok && received
      ? { outcome: "pass" as const, evidence }
      : {
          outcome: "fail" as const,
          evidence,
          detail:
            "The API defaulted a disposition, changed access after refusing omission, or failed to convey a valid explicit choice.",
        };
  } finally {
    await client.fixture.close();
  }
}
