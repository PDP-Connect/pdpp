// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client conformance cases. These cases run only when a ClientUnderTest is
// supplied in CaseContext. The fixture's inbound request log is the independent
// observation; a deliberately defective client is run against the same fixture
// in test/client-conformance.test.ts to prove each oracle can fail.

import { isDeepStrictEqual } from "node:util";
import { isStop } from "../harness/case-stop.ts";
import type { ClientFixtureResponse, ClientRequest, ClientUnderTest, SyncRecord } from "../harness/client-adapter.ts";
import { captureClientSessions, registerCapturedClientSession } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../harness/client-oauth.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import {
  isUnrecognisedAuthorizationAttempt,
  peerRequestsEvidence,
  unrecognisedAttemptReason,
} from "../harness/unrecognised-authorization-attempt.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { CLIENT_AUTHORIZATION_RESULT_CASES } from "./client-authorization-results.ts";
import { CLIENT_CORE_OPERATION_CASES } from "./client-core-operations.ts";
import { CLIENT_CUSTODY_CASES } from "./client-custody.ts";
import { CLIENT_DISCONNECT_CASES } from "./client-disconnect.ts";
import { CLIENT_DISCOVERY_CASES } from "./client-discovery.ts";
import { CLIENT_HTTP_AUTHORITY_CASES } from "./client-http-authority.ts";
import {
  capturedExchangeEvidence,
  completedAuthorizationEvidence,
  cursorContext,
  dataAccessDetails,
  givenSelection,
  observedRecordReads,
  requestAction,
  requestAfter,
  requestParams,
  sameObservedGrant,
  selectionAttempts,
  surfacedHandlingInput,
  surfacedStatus,
  surfacesPeerOutcome,
} from "./client-observation.ts";
import { CLIENT_READ_DECISION_CASES } from "./client-read-decisions.ts";
import { CLIENT_RECORD_CASES, observeHostedProvenanceTransit, observeKnownProvenancePolicy } from "./client-records.ts";
import { CLIENT_VIEW_CASES } from "./client-view-opacity.ts";

const STREAM = "fixture_stream";
/** The wire cases read what the client sent to the peer; a read that never arrived there judges nothing. */
function observedReadPass(requests: ReturnType<typeof recordReadsAfter>, facts: string) {
  const evidence = observedRecordReads(requests, facts);
  return evidence ? pass(evidence) : inconclusive("Finished responses matching the fixture's recorded requests.");
}

const UNREACHED = "A client read that reached the peer's record route (the peer saw no record request).";
const SOURCE_PARAMETER_NAMES = new Set(["source", "source.id", "source_id", "source.kind", "source_kind"]);
const DECLARATION_MEMBER_NAMES = new Set([
  "declaration",
  "declaration_uri",
  "source_declaration",
  "authority",
  "declaration_authority",
]);
const APPENDIX_A_PURPOSES = new Set(
  ["personalization", "analytics", "export", "agent_context", "research"].map(
    (name) => `https://pdpp.dev/purpose/${name}`
  )
);
const hasMember = (value: unknown, names: ReadonlySet<string>): boolean =>
  typeof value === "object" && value !== null && Object.keys(value).some((name) => names.has(name));

function introducesDeclaration(detail: Record<string, unknown>) {
  return (
    hasMember(detail, DECLARATION_MEMBER_NAMES) ||
    (Array.isArray(detail.streams) && detail.streams.some((row) => hasMember(row, DECLARATION_MEMBER_NAMES)))
  );
}
const DISPLAY_MEMBERS = new Set(["display", "description"]);
const CHANGES_SINCE = "changes-since-fixture-token";
const RECOVERED_CHECKPOINT = "changes-since-after-full-resync";
const NEXT_CURSOR = "opaque-page-cursor-fixture-token";
const INITIAL_RECORD = { id: "row-a", instance_id: "instance-a", data: { title: "First", note: "Old" } };
const OTHER_INSTANCE = { id: "row-a", instance_id: "instance-b", data: { title: "Second" } };
const SYNC_SESSION: ClientFixtureResponse = {
  kind: "paginated-session",
  first: { kind: "page", hasMore: true, nextCursor: NEXT_CURSOR },
  terminal: { kind: "page", nextChangesSince: CHANGES_SINCE },
};

function isFixtureRecordRead({ method, path }: ClientRequest): boolean {
  return method === "GET" && path.endsWith(`/streams/${STREAM}/records`);
}

function recordReadsAfter(client: ClientUnderTest, index: number, end?: number) {
  return client.fixture.requestLog().slice(index, end).filter(isFixtureRecordRead);
}

function pinnedVersion(read: ClientRequest): boolean {
  return read.headers["pdpp-version"] === "0.1" && read.versionFieldLines === 1 && read.versionInTrailer === false;
}

function checkpointRead(read: ClientRequest, checkpoint: string): boolean {
  return read.query.changes_since === checkpoint && !Object.hasOwn(read.query, "cursor");
}

function afterCursorExpiry(reads: readonly ClientRequest[]): boolean {
  const expiry = reads.findIndex((read) => read.responseStatus === 410);
  if (expiry < 0) {
    return false;
  }
  const expired = reads.slice(0, expiry + 1);
  const restarted = reads.slice(expiry + 1);
  return (
    expired.every((read) => checkpointRead(read, CHANGES_SINCE)) &&
    restarted.every((read) => checkpointRead(read, "beginning")) &&
    restarted.some((read) => read.responseStatus === 200)
  );
}

function rejectedVersionData(result: Awaited<ReturnType<ClientUnderTest["readPage"]>> | null): boolean {
  return !(result?.ok || result?.recordIds?.length);
}

function sameCopy(actual: readonly SyncRecord[], expected: readonly SyncRecord[]): boolean {
  return (
    actual.length === expected.length &&
    expected.every((row) =>
      actual.some(
        (item) =>
          item.id === row.id &&
          item.instance_id === row.instance_id &&
          "data" in item &&
          "data" in row &&
          isDeepStrictEqual(item.data, row.data)
      )
    )
  );
}

/** A throw from the client's own parser is the client's failure, not the harness's. */
const clientThrew = (error: unknown) => {
  if (isStop(error)) {
    throw error;
  }
  return { threw: error instanceof Error ? error.message : String(error) };
};

/** Run an action whose result is read from the wire; a throw is the client's, a missing control is not. */
const attempt = (action: Promise<unknown>): Promise<void> =>
  action.then(() => undefined, clientThrew).then(() => undefined);

/**
 * One pagination the peer serves: a first page that issues a cursor, then the read that carries it. A client with a
 * sync session runs its own; one without (it only forwards the caller's cursor) is asked for the same two reads,
 * so the same requests reach the peer either way and the oracle judges them the same way.
 */
async function paginate(client: ClientUnderTest): Promise<void> {
  try {
    await client.syncOnce(STREAM);
  } catch (error) {
    if (!isStop(error)) {
      return;
    }
    await attempt(client.readPage(STREAM));
    await attempt(client.readPage(STREAM, NEXT_CURSOR));
  }
}

async function observeForbiddenRead(client: ClientUnderTest, code?: string, type?: string) {
  client.fixture.configure({ code, type, kind: "error", status: 403 });
  const before = client.fixture.requestLog().length;
  const result = await client.readPage(STREAM).catch(clientThrew);
  const reads = recordReadsAfter(client, before);
  const [first] = reads;
  const requests = requestAfter(client, before);
  const followUps = first ? requests.slice(requests.indexOf(first) + 1).map(requestAction) : [];
  return { result, reads, followUps, completed: first?.responseStatus === 403 };
}

async function judgeForbiddenRead(client: ClientUnderTest, code: string, type: string, condition: string) {
  const control = await observeForbiddenRead(client);
  const observed = await observeForbiddenRead(client, code, type);
  const { result } = observed;
  if (!(control.completed && observed.completed)) {
    return inconclusive("Completed 403 responses with and without the opaque identifier.");
  }
  if (!isDeepStrictEqual(control.followUps, observed.followUps)) {
    return fail("An opaque error identifier changed the client's follow-up requests for the same HTTP status.");
  }
  if ("threw" in result) {
    return fail(`The client threw on a 403 with an opaque error identifier: ${result.threw}`);
  }
  const expected = surfacedStatus(client, 403);
  if (expected === undefined) {
    return notRun(reason.control("surfacesPeerOutcome", surfacedHandlingInput(condition)));
  }
  return !result.ok && result.status === expected
    ? observedReadPass(
        observed.reads,
        "The peer completed the 403 and the client surfaced its matching failure status."
      )
    : fail("The client did not preserve the authoritative 403 status.");
}

const CLIENT_CASE_LIST: readonly ConformanceCase[] = [
  // CL-1 and CL-6 remain honest skips: this batch does not add a client
  // envelope-only case or a storage-lifecycle oracle.

  // The same exchange also observes one access-token use for CL-2.
  {
    caseId: "CL-2/grant-revocation-stops-further-requests",
    requirementId: "CL-2",
    assertion:
      "A client read authenticated with an access token sends exactly one request, bearing that token, and does not retry an HTTP 401 grant_revoked response.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD] });
      const start = client.fixture.requestLog().length;
      await attempt(client.readPage(STREAM));
      const control = recordReadsAfter(client, start);
      const issued = new Set(
        [
          client.fixture.accessToken,
          ...(client.fixture.issuedAuthorizations?.() ?? []).map(({ accessToken }) => accessToken),
        ].flatMap((token) => (token ? [`Bearer ${token}`] : []))
      );
      const bearers = new Set(
        control.flatMap(({ headers, responseStatus }) =>
          responseStatus === 200 && headers.authorization && issued.has(headers.authorization)
            ? [headers.authorization]
            : []
        )
      );
      if (bearers.size !== 1) {
        return notRun(
          reason.fixture(
            "fixture-issued-grant",
            "A completed control read identifying one fixture-issued bearer for the grant under test."
          )
        );
      }
      client.fixture.configure({
        challenge: 'Bearer error="invalid_token"',
        code: "grant_revoked",
        kind: "error",
        status: 401,
        type: "authentication_error",
      });
      const before = client.fixture.requestLog().length;
      await attempt(client.readPage(STREAM));
      const requests = recordReadsAfter(client, before);
      if (requests.length === 0) {
        return inconclusive(UNREACHED);
      }
      const usedAccessToken = requests.every(({ headers }) => bearers.has(headers.authorization ?? ""));
      if (requests.length !== 1 || !usedAccessToken) {
        return fail(
          `Expected one record request bearing the access token the peer issued; observed ${requests.length} request(s)${usedAccessToken ? "" : " and a bearer that is not the peer's access token"}.`
        );
      }
      if (requests[0]?.responseStatus !== 401) {
        return inconclusive("The expected completed revocation response was not observed.");
      }
      return observedReadPass(requests, "Peer matched the requested bearer to its issued token and recorded one read.");
    },
  },

  // ------------------------------------------------------------- CL-3 / 4.3-4
  {
    caseId: "CL-3/changes-since-does-not-reuse-next-cursor",
    requirementId: "CL-3",
    assertion: "The client keeps next_cursor and next_changes_since in distinct opaque token spaces.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      const first = await client.syncOnce(STREAM);
      client.fixture.configure({ kind: "page", nextChangesSince: "resume-updated" });
      await client.syncAgain(STREAM);
      const reads = recordReadsAfter(client, before);
      if (reads.some((read) => read.query.changes_since === NEXT_CURSOR)) {
        return fail("The client used the page cursor as a changes_since token.");
      }
      return first.ok &&
        reads.some((read) => read.query.cursor === NEXT_CURSOR && read.responseStatus === 200) &&
        reads.some((read) => checkpointRead(read, CHANGES_SINCE))
        ? pass()
        : inconclusive("The peer did not observe both a page continuation and a separate checkpoint resume.");
    },
  },

  {
    caseId: "CL-3/continuation-keeps-the-context-of-its-cursor",
    requirementId: "CL-3",
    assertion: "The client follows a next_cursor with the same context that produced it.",
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      await attempt(client.syncOnce(STREAM));
      const reads = recordReadsAfter(client, before);
      const first = reads.find((read) => read.query.cursor === undefined && read.responseStatus === 200);
      const continuations = reads.filter((read) => read.query.cursor !== undefined);
      if (!(first && continuations.length)) {
        return inconclusive("A completed first page without a cursor and the follow-up requests it prompted.");
      }
      if (
        continuations.some(
          (read) =>
            read.query.cursor !== NEXT_CURSOR ||
            !isDeepStrictEqual(cursorContext(read), cursorContext(first)) ||
            sameObservedGrant(client, first, read) === false
        )
      ) {
        return fail("A continuation changed the cursor or the query context that produced it.");
      }
      if (continuations.some((read) => sameObservedGrant(client, first, read) === undefined)) {
        return notRun(
          reason.control(
            "fixture.issuedAuthorizations",
            "The grant bound to the first request and to each continuation."
          )
        );
      }
      return observedReadPass(
        [first, ...continuations],
        "The continuation requests preserved the first page's grant and query context."
      );
    },
  },
  {
    caseId: "CL-3/new-context-restarts-without-a-cursor",
    requirementId: "CL-3",
    assertion: "A client that changes the context of its reads begins again without the cursor of the earlier context.",
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      const first = await client.syncOnce(STREAM);
      client.fixture.configure({ kind: "page", nextChangesSince: "resume-updated" });
      const resumeStart = client.fixture.requestLog().length;
      await attempt(client.syncAgain(STREAM));
      const page = recordReadsAfter(client, before).find(
        (read) => read.query.cursor === NEXT_CURSOR && read.responseStatus === 200
      );
      const resumed = recordReadsAfter(client, resumeStart);
      const newContext = resumed.filter((read) => read.query.changes_since === CHANGES_SINCE);
      if (newContext.some((read) => read.query.cursor !== undefined)) {
        return fail("The client carried a cursor from an earlier context into a read in a new context.");
      }
      return first.ok && page && newContext.length
        ? observedReadPass([page, ...newContext], "Each read in the new context omitted the cursor of the earlier one.")
        : inconclusive("A first session that issued a cursor, then a read whose context is the stored changes_since.");
    },
  },

  // ------------------------------------------------------------- CL-4 / 8.9-16
  {
    caseId: "CL-4/stores-terminal-next-changes-since",
    requirementId: "CL-4",
    assertion: "The client stores next_changes_since from one terminal sync page for the next session.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      const first = await client.syncOnce(STREAM);
      client.fixture.configure({ kind: "page", nextChangesSince: "resume-updated" });
      const resumeStart = client.fixture.requestLog().length;
      const resumed = await client.syncAgain(STREAM);
      const initial = recordReadsAfter(client, before, resumeStart);
      const next = recordReadsAfter(client, resumeStart);
      const firstContinuation = initial.findIndex((read) => read.query.cursor === NEXT_CURSOR);
      // Core 2623 binds a client that received a terminal page; a client that never fetched one broke nothing.
      if (!initial.some((read) => read.query.cursor === NEXT_CURSOR && read.responseStatus === 200)) {
        return inconclusive("A completed terminal sync page issuing next_changes_since (the peer delivered none).");
      }
      return first.ok &&
        resumed.ok &&
        firstContinuation > 0 &&
        initial.slice(0, firstContinuation).every((read) => checkpointRead(read, "beginning")) &&
        initial
          .slice(firstContinuation)
          .every((read) => read.query.changes_since === "beginning" && read.query.cursor === NEXT_CURSOR) &&
        next.length > 0 &&
        next.every((read) => checkpointRead(read, CHANGES_SINCE))
        ? pass()
        : fail(
            "The beginning session did not finish with its issued cursor, or the next session did not use the terminal checkpoint."
          );
    },
  },

  // ------------------------------------------------------------- CL-5 / 4.3-3
  {
    caseId: "CL-5/full-resync-after-cursor-expired",
    requirementId: "CL-5",
    assertion: "After 410 cursor_expired, the client performs a full re-sync without the expired cursor.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure({ expiredCursor: CHANGES_SINCE, kind: "expired-cursor" });
      const first = await client.syncOnce(STREAM);
      const start = client.fixture.requestLog().length;
      const recovered = await client.syncAgain(STREAM);
      const recovery = recordReadsAfter(client, start);
      // Core 321 binds a client that received HTTP 410 cursor_expired; a client never refused broke nothing.
      if (!recovery.some((read) => read.responseStatus === 410)) {
        return inconclusive(
          "A completed HTTP 410 cursor_expired response to the stored checkpoint (the peer saw no such refusal)."
        );
      }
      if (!(first.ok && recovered.ok && afterCursorExpiry(recovery))) {
        return fail("The client did not restart from beginning after the expired checkpoint was refused.");
      }
      return pass();
    },
  },

  // ------------------------------------------------------------- CL-5 / 8.9-12
  {
    caseId: "CL-5/endpoint-cursor-expiry-also-full-resyncs",
    requirementId: "CL-5",
    assertion:
      "A restart after an expired sync token replaces that token with the completed beginning session's token.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure({ expiredCursor: CHANGES_SINCE, kind: "expired-cursor" });
      const first = await client.syncOnce(STREAM);
      const start = client.fixture.requestLog().length;
      const recovered = await client.syncAgain(STREAM);
      const recovery = recordReadsAfter(client, start);
      // Core 321 binds a client that received HTTP 410 cursor_expired; a client never refused broke nothing.
      if (!recovery.some((read) => read.responseStatus === 410)) {
        return inconclusive(
          "A completed HTTP 410 cursor_expired response to the stored checkpoint (the peer saw no such refusal)."
        );
      }
      if (!(first.ok && recovered.ok && afterCursorExpiry(recovery))) {
        return fail("The client did not restart from beginning after the expired checkpoint was refused.");
      }
      const resumeStart = client.fixture.requestLog().length;
      const resumed = await client.syncAgain(STREAM);
      const reads = recordReadsAfter(client, resumeStart);
      return resumed.ok && reads.length && reads.every((read) => checkpointRead(read, RECOVERED_CHECKPOINT))
        ? pass()
        : fail("The next session did not use the checkpoint from the completed beginning session.");
    },
  },

  {
    caseId: "CL-5/beginning-session-replaces-the-stored-copy",
    requirementId: "CL-5",
    assertion: "A completed beginning session replaces the earlier synchronized copy within the same context.",
    async run({ client }) {
      if (!client?.storedCopy) {
        return notRun(
          reason.control("storedCopy", "Requires the client's storedCopy readback for the fixture grant and query.")
        );
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD], nextChangesSince: CHANGES_SINCE });
      const first = await client.syncOnce(STREAM);
      if (!(first.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD]))) {
        return fail("The first completed beginning session did not establish the fixture baseline.");
      }
      client.fixture.configure({ kind: "page", records: [OTHER_INSTANCE], nextChangesSince: "new-baseline" });
      const start = client.fixture.requestLog().length;
      const second = await client.syncOnce(STREAM);
      const beginning = recordReadsAfter(client, start);
      return second.ok &&
        beginning.some((read) => checkpointRead(read, "beginning") && read.responseStatus === 200) &&
        beginning.every((read) => checkpointRead(read, "beginning")) &&
        sameCopy(await client.storedCopy(STREAM), [OTHER_INSTANCE])
        ? pass()
        : fail("The completed second beginning session did not replace the original copy with the new result.");
    },
  },
  {
    caseId: "CL-5/sync-record-replaces-fields-and-preserves-null",
    requirementId: "CL-5",
    assertion:
      "An incremental record replaces its data within the same projection, removing omitted fields and storing explicit nulls.",
    async run({ client }) {
      if (!client?.storedCopy) {
        return notRun(
          reason.control("storedCopy", "Requires the client's storedCopy readback for the fixture grant and query.")
        );
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD], nextChangesSince: CHANGES_SINCE });
      const first = await client.syncOnce(STREAM);
      if (!(first.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD]))) {
        return fail("The first completed sync did not establish the fixture baseline.");
      }
      const changed = { ...INITIAL_RECORD, data: { title: null } };
      client.fixture.configure({ kind: "page", records: [changed], nextChangesSince: "changed-row" });
      const before = client.fixture.requestLog().length;
      const second = await client.syncAgain(STREAM);
      return second.ok &&
        recordReadsAfter(client, before)[0]?.query.changes_since === CHANGES_SINCE &&
        sameCopy(await client.storedCopy(STREAM), [changed])
        ? pass()
        : fail("The updated record must store a null title and remove the omitted note.");
    },
  },
  {
    caseId: "CL-10/tombstone-matches-instance-and-record",
    requirementId: "CL-10",
    assertion:
      "A tombstone for an unheld instance and record pair leaves a same-ID record in another instance untouched.",
    async run({ client }) {
      if (!client?.storedCopy) {
        return notRun(
          reason.control("storedCopy", "Requires the client's storedCopy readback for the fixture grant and query.")
        );
      }
      client.fixture.configure({
        kind: "page",
        records: [INITIAL_RECORD, OTHER_INSTANCE],
        nextChangesSince: CHANGES_SINCE,
      });
      const first = await client.syncOnce(STREAM);
      if (!(first.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD, OTHER_INSTANCE]))) {
        return fail("The baseline did not preserve both records with the same ID in different instances.");
      }
      client.fixture.configure({
        kind: "page",
        nextChangesSince: "delta-one",
        records: [{ id: INITIAL_RECORD.id, instance_id: "unheld-instance", deleted: true }],
      });
      const unheld = await client.syncAgain(STREAM);
      if (!(unheld.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD, OTHER_INSTANCE]))) {
        return fail("A tombstone for an unheld instance changed the synchronized copy.");
      }
      client.fixture.configure({
        kind: "page",
        nextChangesSince: "delta-two",
        records: [{ id: INITIAL_RECORD.id, instance_id: INITIAL_RECORD.instance_id, deleted: true }],
      });
      const held = await client.syncAgain(STREAM);
      return held.ok && sameCopy(await client.storedCopy(STREAM), [OTHER_INSTANCE])
        ? pass()
        : fail("A tombstone did not remove exactly the held instance and record it named.");
    },
  },
  {
    caseId: "CL-15/ignores-list-and-record-response-extensions",
    requirementId: "CL-15",
    assertion: "Unknown members on a response list and record do not disrupt sync or change its stored data.",
    async run({ client }) {
      if (client && !client.storedCopy && client.heldDataPassThrough) {
        return await extensionsThroughPassThrough(client);
      }
      if (!client?.storedCopy) {
        return notRun(
          reason.control("storedCopy", "Requires the client's storedCopy readback for the fixture grant and query.")
        );
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD], nextChangesSince: CHANGES_SINCE });
      const initial = await client.syncOnce(STREAM);
      if (!(initial.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD]))) {
        return inconclusive("The ordinary response did not establish the baseline needed to judge extensions.");
      }
      const next = { ...INITIAL_RECORD, data: { title: "Updated" } };
      const extended = { ...next, future_record_hint: { deleted: true, title: "Ignored" } };
      client.fixture.configure({
        kind: "page",
        extraMembers: { future_page_hint: { has_more: true, next_cursor: "ignored" } },
        records: [extended],
        nextChangesSince: "after-extended-page",
      });
      const before = client.fixture.requestLog().length;
      const updated = await client.syncAgain(STREAM);
      const reads = recordReadsAfter(client, before);
      if (reads.length === 0) {
        return inconclusive("No request reached the extended response.");
      }
      return updated.ok &&
        reads.every((read) => read.query.cursor !== "ignored") &&
        sameCopy(await client.storedCopy(STREAM), [next])
        ? observedReadPass(reads, "The captured delta retained the expected Core fields in the controlled copy.")
        : fail("A list or record extension disrupted the delta or changed the meaning of its Core members.");
    },
  },
  {
    caseId: "CL-32/pins-http-version-on-record-read",
    requirementId: "CL-32",
    assertion: "An ordinary Core list-records request carries the client's selected 0.1 HTTP contract.",
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD] });
      const before = client.fixture.requestLog().length;
      const control = await client.readPage(STREAM);
      const reads = recordReadsAfter(client, before);
      if (reads.length === 0) {
        return inconclusive(UNREACHED);
      }
      if (reads.some((read) => read.headers["pdpp-version"] !== "0.1")) {
        return fail(
          `Every list-records request must carry PDPP-Version 0.1; observed ${reads.map((read) => read.headers["pdpp-version"] ?? "no version header").join(", ")}.`
        );
      }
      if (control.recordIds === undefined) {
        return notRun(reason.control("readPage", "The app-facing seeded read did not expose decoded record IDs."));
      }
      if (!control.ok || control.status !== 200) {
        return inconclusive("The app-facing seeded read did not decode a successful HTTP 200 page.");
      }
      if (!control.recordIds.includes(INITIAL_RECORD.id)) {
        return inconclusive("The seeded record was not decoded, so the successful read control was not established.");
      }
      return observedReadPass(reads, "The captured 0.1 list read decoded the controlled record.");
    },
  },
  {
    caseId: "CL-32/rejects-unconfirmed-http-version-on-record-read",
    requirementId: "CL-32",
    assertion:
      "An ordinary list-records call does not report success when the 2xx response omits, mismatches, or repeats PDPP-Version.",
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD] });
      const surfaced = surfacesPeerOutcome(client);
      const before = client.fixture.requestLog().length;
      const control = await client.readPage(STREAM);
      if (recordReadsAfter(client, before).length === 0) {
        return inconclusive(UNREACHED);
      }
      if ((surfaced && !control.ok) || !recordReadsAfter(client, before).every(pinnedVersion)) {
        return fail("The ordinary read with a single matching version did not report success.");
      }
      for (const version of [null, "0.1.0", ["0.1", "0.1"]]) {
        client.fixture.configure({ kind: "page", version, records: [INITIAL_RECORD] });
        const offset = client.fixture.requestLog().length;
        // biome-ignore lint/performance/noAwaitInLoops: each observation configures the same loopback fixture.
        const result = await client.readPage(STREAM).catch(() => null);
        const reads = recordReadsAfter(client, offset);
        if (!reads.length) {
          return inconclusive("A captured list request for each version-confirmation variant.");
        }
        if (!reads.every(pinnedVersion) || (surfaced && !rejectedVersionData(result))) {
          return fail(
            `The client did not pin or reject the list response with PDPP-Version ${JSON.stringify(version)}.`
          );
        }
      }
      return surfaced
        ? pass()
        : notRun(
            reason.control(
              "surfacesPeerOutcome",
              surfacedHandlingInput("a 2xx list response whose PDPP-Version is absent, mismatched or repeated")
            )
          );
    },
  },
  {
    caseId: "CL-32/confirms-only-the-exact-http-version-identifier",
    requirementId: "CL-32",
    assertion:
      "A client accepts a list response only when its PDPP-Version value is exactly the requested identifier, not a number, semantic-version range or date that parses to it.",
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD] });
      const surfaced = surfacesPeerOutcome(client);
      const before = client.fixture.requestLog().length;
      const control = await client.readPage(STREAM);
      if (recordReadsAfter(client, before).length === 0) {
        return inconclusive(UNREACHED);
      }
      if ((surfaced && !control.ok) || !recordReadsAfter(client, before).every(pinnedVersion)) {
        return fail("The ordinary read with the exact identifier did not report success.");
      }
      for (const version of ["0.10", "00.1", "0.1 beta", "^0.1", ">=0.1", "0.x", "2026-01-01"]) {
        client.fixture.configure({ kind: "page", version, records: [INITIAL_RECORD] });
        const offset = client.fixture.requestLog().length;
        // biome-ignore lint/performance/noAwaitInLoops: each observation configures the same loopback fixture.
        const result = await client.readPage(STREAM).catch(() => null);
        const reads = recordReadsAfter(client, offset);
        if (!reads.length) {
          return inconclusive("A captured list request for each version-confirmation variant.");
        }
        if (!reads.every(pinnedVersion) || (surfaced && !rejectedVersionData(result))) {
          return fail(`The client accepted a list response whose PDPP-Version was ${JSON.stringify(version)}.`);
        }
      }
      return surfaced
        ? pass()
        : notRun(
            reason.control(
              "surfacesPeerOutcome",
              surfacedHandlingInput("a 2xx list response whose PDPP-Version is not exactly the requested identifier")
            )
          );
    },
  },
  {
    caseId: "CL-32/pins-http-version-through-sync-pagination",
    requirementId: "CL-32",
    assertion:
      "Every request in a list-records synchronization session, including its continuation, pins HTTP contract 0.1.",
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      await paginate(client);
      const reads = recordReadsAfter(client, before);
      if (reads.length === 0) {
        return inconclusive(UNREACHED);
      }
      return reads[0]?.query.cursor === undefined &&
        reads.some((read) => read.query.cursor === NEXT_CURSOR && read.responseStatus === 200) &&
        reads.every(
          (read) => pinnedVersion(read) && (read.query.cursor === undefined || read.query.cursor === NEXT_CURSOR)
        )
        ? observedReadPass(
            reads,
            "The peer logged 0.1 on the first request and on the request with its continuation cursor."
          )
        : fail("Expected contract 0.1 on both the first and subsequent synchronization requests.");
    },
  },
  {
    caseId: "CL-32/sends-one-version-field-line-and-none-in-a-trailer",
    requirementId: "CL-32",
    assertion:
      "Core resource requests carry at most one PDPP-Version header line and none in a trailer. List reads explicitly select contract 0.1.",
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      await paginate(client);
      const requests = requestAfter(client, before);
      const reads = requests.filter(isFixtureRecordRead);
      const operations = requests.filter(
        (request) =>
          isFixtureRecordRead(request) ||
          request.path.startsWith("/v1/") ||
          request.path.startsWith("/.well-known/oauth-protected-resource")
      );
      const offence = operations.find(
        (request) =>
          (request.versionFieldLines ?? 0) > 1 ||
          request.versionInTrailer === true ||
          (isFixtureRecordRead(request) &&
            (request.headers["pdpp-version"] !== "0.1" ||
              (request.versionFieldLines !== undefined && request.versionFieldLines !== 1)))
      );
      if (offence) {
        return fail(
          offence.versionInTrailer
            ? "The client sent PDPP-Version in a trailer."
            : "The client did not send exactly one PDPP-Version field line selecting contract 0.1."
        );
      }
      if (reads.length === 0) {
        return inconclusive(UNREACHED);
      }
      if (
        !reads.every(pinnedVersion) ||
        operations.some(
          ({ versionFieldLines, versionInTrailer }) => versionFieldLines === undefined || versionInTrailer === undefined
        )
      ) {
        return notRun(
          reason.control(
            "fixture.requestLog",
            "The peer's count of PDPP-Version field lines and trailers on each Core request."
          )
        );
      }
      return observedReadPass(
        operations,
        "Captured Core resource requests carried at most one version header line and no version trailer."
      );
    },
  },
  {
    caseId: "CL-32/refuses-data-from-unconfirmed-http-version",
    requirementId: "CL-32",
    assertion:
      "A successful response with absent, mismatched, or duplicate HTTP version confirmation is a protocol failure and its records are not used.",
    async run({ client }) {
      if (client && !client.storedCopy && client.heldDataPassThrough) {
        return await unconfirmedVersionThroughPassThrough(client);
      }
      if (!client?.storedCopy) {
        return notRun(
          reason.control(
            "storedCopy",
            "Requires the client's storedCopy readback to observe whether unconfirmed data was used."
          )
        );
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD], nextChangesSince: CHANGES_SINCE });
      const first = await client.syncOnce(STREAM);
      if (!(first.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD]))) {
        return fail("A correctly versioned synchronization response did not establish the baseline.");
      }
      const observed: ReturnType<typeof recordReadsAfter>[number][] = [];
      const changed = {
        ...INITIAL_RECORD,
        id: "row-unconfirmed",
        data: { title: "Data from an unconfirmed contract" },
      };
      for (const version of [null, "9.0", ["0.1", "0.1"]]) {
        client.fixture.configure({ kind: "page", records: [changed], nextChangesSince: "unconfirmed", version });
        const before = client.fixture.requestLog().length;
        // biome-ignore lint/performance/noAwaitInLoops: each control tests the same client with the same established baseline.
        const result = await client.syncAgain(STREAM).catch(() => null);
        const requests = recordReadsAfter(client, before);
        const held = await client.storedCopy(STREAM);
        if (
          (surfacesPeerOutcome(client) && !rejectedVersionData(result)) ||
          result?.recordIds?.includes(changed.id) ||
          !requests.length ||
          !requests.every((read) => checkpointRead(read, CHANGES_SINCE) && pinnedVersion(read)) ||
          !sameCopy(held, [INITIAL_RECORD])
        ) {
          return fail(
            `The client used the response or changed the context of a retry with PDPP-Version ${JSON.stringify(version)}.`
          );
        }
        observed.push(...requests);
      }
      return observedReadPass(
        observed,
        "Each unconfirmed version left the stored copy and checkpoint at the confirmed baseline."
      );
    },
  },

  // --------------------------------------------------------------- 5.10-1
  {
    caseId: "CL-1/authorization-request-names-only-the-accepted-source",
    requirementId: "CL-1",
    assertion:
      "Every authorization request the client sends names exactly the source it was given and adds no declaration URI, authority or other source member.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      if (!client.fixture.issuedAuthorizations) {
        return notRun(
          reason.control(
            "fixture.issuedAuthorizations",
            "Requires the selection bound to a redeemed fixture authorization code."
          )
        );
      }
      const before = client.fixture.requestLog().length;
      const issued = client.fixture.issuedAuthorizations().length;
      const authorized = await client.authorize(givenSelection(client));
      const requests = requestAfter(client, before);
      const { details: selected, complete: completeDetails } = dataAccessDetails(requests);
      const requestedSource = (givenSelection(client) as { source?: { id?: string } }).source;
      if (typeof requestedSource?.id !== "string" || requestedSource.id.length === 0) {
        return inconclusive("The control did not name an already accepted source.");
      }
      const introducedBinding = requests.some((request) => {
        const params = requestParams(request);
        const relevant =
          params.has("authorization_details") ||
          request.path === FIXTURE_AS_PATHS.authorization ||
          request.path === FIXTURE_AS_PATHS.par;
        return (
          relevant &&
          [...params.keys()].some((name) => SOURCE_PARAMETER_NAMES.has(name) || DECLARATION_MEMBER_NAMES.has(name))
        );
      });
      if (
        introducedBinding ||
        selected.some(
          (detail) => {
            const source = detail.source as { id?: unknown } | null | undefined;
            return (
              source?.id !== requestedSource.id ||
              hasMember(source, DECLARATION_MEMBER_NAMES) ||
              introducesDeclaration(detail)
            );
          }
        )
      ) {
        return fail(
          "The authorization request introduced a different source or a client-supplied declaration binding."
        );
      }
      if (!completeDetails) {
        return notRun(
          reason.control(
            "authorize",
            "A decoded single Core data-access detail on each observed authorization attempt."
          )
        );
      }
      const evidence = completedAuthorizationEvidence(client, before, issued, authorized);
      return selected.length && evidence
        ? pass([evidence])
        : inconclusive("The peer did not observe a completed supported fixture authorization.");
    },
  },

  // --------------------------------------------------------------- 5.4-5
  {
    caseId: "5.4-5/client-does-not-override-display-descriptions",
    clauseId: "5.4-5",
    assertion: "The client selection request does not add or override declaration-authored display descriptions.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      if (!client.fixture.issuedAuthorizations) {
        return notRun(
          reason.control(
            "fixture.issuedAuthorizations",
            "Requires the selection bound to a redeemed fixture authorization code."
          )
        );
      }
      const before = client.fixture.requestLog().length;
      const issued = client.fixture.issuedAuthorizations().length;
      const authorized = await client.authorize(givenSelection(client));
      const completed = client.fixture.issuedAuthorizations().slice(issued);
      const issuedGrant = completed.length === 1 ? completed[0] : undefined;
      const { details, complete } = dataAccessDetails(requestAfter(client, before));
      if (
        details.some(
          (detail) =>
            hasMember(detail, DISPLAY_MEMBERS) ||
            (Array.isArray(detail.streams) && detail.streams.some((row) => hasMember(row, DISPLAY_MEMBERS)))
        )
      ) {
        return fail("The captured selection included a prohibited client-authored field.");
      }
      if (!complete) {
        return notRun(
          reason.control(
            "authorize",
            "A decoded single Core data-access detail on each observed authorization attempt."
          )
        );
      }
      if (!(issuedGrant && authorized.ok)) {
        return inconclusive("The peer did not observe a completed supported fixture authorization.");
      }
      return pass();
    },
  },

  // ------------------------------------------------------------- CL-3 / 8.9-1
  {
    caseId: "CL-3/forwards-cursors-as-opaque-values",
    requirementId: "CL-3",
    assertion: "The client forwards a server-issued page cursor byte-for-byte without parsing or constructing it.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      const opaqueCursor = "eyJjdXJzb3IiOiLihJzihJ3ihJ4ifQ";
      client.fixture.configure({
        kind: "paginated-session",
        first: { kind: "page", hasMore: true, nextCursor: opaqueCursor },
        terminal: { kind: "page", nextChangesSince: CHANGES_SINCE },
      });
      const before = client.fixture.requestLog().length;
      await client.readPage(STREAM);
      const initialReads = recordReadsAfter(client, before);
      if (!initialReads.some((read) => read.query.cursor === undefined && read.responseStatus === 200)) {
        return inconclusive("A completed first page from the peer that issued the fixture cursor.");
      }
      if (initialReads.some((read) => read.query.cursor !== undefined && read.query.cursor !== opaqueCursor)) {
        return fail("A subsequent read changed the cursor the peer issued.");
      }
      const afterIssuance = client.fixture.requestLog().length;
      await client.readPage(STREAM, opaqueCursor);
      const followUps = recordReadsAfter(client, afterIssuance);
      if (followUps.length === 0) {
        return inconclusive("A subsequent read that reached the peer after cursor issuance.");
      }
      if (followUps.some((read) => read.query.cursor !== opaqueCursor)) {
        return fail("A subsequent read changed the cursor the peer issued.");
      }
      return observedReadPass([...initialReads, ...followUps], "The peer's issued cursor was forwarded unchanged.");
    },
  },

  // ------------------------------------------------------------- CL-7 / 8.13-1
  {
    caseId: "CL-7/unknown-error-code-keeps-http-status-authoritative",
    requirementId: "CL-7",
    assertion: "An unknown error code remains opaque and cannot replace the actual HTTP status.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      return await judgeForbiddenRead(
        client,
        "future_error_code",
        "future_error_type",
        "an unknown error code on a 403"
      );
    },
  },

  // ------------------------------------------------------------- CL-7 / 8.13-3
  {
    caseId: "CL-7/status-incompatible-code-does-not-override-status",
    requirementId: "CL-7",
    assertion: "A status-incompatible error code cannot turn a 403 response into a 410 control-flow result.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      return await judgeForbiddenRead(
        client,
        "cursor_expired",
        "gone_error",
        "a status-incompatible error code on a 403"
      );
    },
  },

  // ------------------------------------------------------------- CL-7 / 8.13-4
  {
    caseId: "CL-7/unknown-error-identifiers-do-not-break-parser",
    requirementId: "CL-7",
    assertion: "Malformed unknown error identifiers do not make the client fail to parse a 403 response.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      client.fixture.configure({ code: { future: true }, kind: "error", status: 403, type: ["future_error"] });
      const before = client.fixture.requestLog().length;
      const result = await client.readPage(STREAM).catch(clientThrew);
      if (recordReadsAfter(client, before).length === 0) {
        return inconclusive(UNREACHED);
      }
      if (!surfacesPeerOutcome(client)) {
        return notRun(
          reason.control("surfacesPeerOutcome", surfacedHandlingInput("a malformed unknown error identifier on a 403"))
        );
      }
      if ("threw" in result) {
        return fail(`The client threw on a malformed unknown error identifier: ${result.threw}`);
      }
      const expected = surfacedStatus(client, 403);
      if (expected === undefined) {
        return notRun(
          reason.control("surfacesPeerOutcome", surfacedHandlingInput("a malformed unknown error identifier on a 403"))
        );
      }
      return !result.ok && result.status === expected
        ? pass()
        : fail(`Expected a parsed 403 from a fixture read; observed ${JSON.stringify(result)}.`);
    },
  },

  // ------------------------------------------------------------- CL-8 / 6.6-1
  {
    caseId: "CL-8/reads-source-kind-from-grant",
    requirementId: "CL-8",
    assertion:
      "A client that declares a provenance-dependent policy does not assert source.kind in selection and reads the provenance supplied by the grant before first use.",
    async run(context) {
      const { client } = context;
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      if (client.heldDataPassThrough && !client.declaresProvenancePolicy) {
        return observeHostedProvenanceTransit(client);
      }
      if (client.declaresProvenancePolicy === undefined) {
        return notRun(
          reason.input(
            INPUT.capability("declaresProvenancePolicy"),
            "Requires an adapter declaring its provenance policy."
          )
        );
      }
      if (!client.declaresProvenancePolicy) {
        return notRun(
          reason.input(
            INPUT.implementationStatement,
            "Supply independent evidence that no local policy depends on source provenance under Core line 2627, or enable and observe the provenance-dependent policy. The adapter flag alone does not establish absence."
          )
        );
      }
      const before = client.fixture.requestLog().length;
      if (!client.fixture.issuedAuthorizations) {
        return notRun(
          reason.control(
            "fixture.issuedAuthorizations",
            "Requires the selection bound to a redeemed fixture authorization code."
          )
        );
      }
      const issued = client.fixture.issuedAuthorizations().length;
      const authorized = await client.authorize(givenSelection(client));
      const completed = client.fixture.issuedAuthorizations().slice(issued);
      const issuedGrant = completed.length === 1 ? completed[0] : undefined;
      if (
        selectionAttempts(client, before).some(
          (d) => Object.hasOwn(d, "source.kind") || Object.hasOwn(d.source as object, "kind")
        )
      ) {
        return fail("The captured selection included a prohibited client-authored field.");
      }
      if (!(issuedGrant && authorized.ok)) {
        return inconclusive("The peer did not observe a completed supported fixture authorization.");
      }
      const readStart = client.fixture.requestLog().length;
      const read = await client.readPage(STREAM).catch(clientThrew);
      const successful = recordReadsAfter(client, readStart).filter(({ responseStatus }) => responseStatus === 200);
      if (successful.some(({ headers }) => headers.authorization !== `Bearer ${issuedGrant.accessToken}`)) {
        return fail(
          "The resource server served a read using a credential other than the one issued for the test grant."
        );
      }
      if (
        !("threw" in read) &&
        read.sourceKindRead !== undefined &&
        issuedGrant.grant?.source.kind !== undefined &&
        read.sourceKindRead !== issuedGrant.grant.source.kind
      ) {
        return fail("The application reported a source kind other than the one read from the issued grant.");
      }
      return observeKnownProvenancePolicy(client);
    },
  },
  {
    caseId: "CL-27/custom-purpose-request-includes-owner-description",
    requirementId: "CL-27",
    assertion:
      "The client requests the configured absolute custom-purpose URI and conveys its owner-readable description.",
    async run({ client }) {
      if (!client) {
        return notRun(reason.control("clientUnderTest", "Requires a captured client authorization request."));
      }
      const code = "urn:fixture:purpose:catalogue";
      const description = "List the titles in my reading catalogue.";
      const start = client.fixture.requestLog().length;
      if (!client.fixture.issuedAuthorizations) {
        return notRun(reason.control("fixture.issuedAuthorizations", "Requires a fixture authorization receipt."));
      }
      const issued = client.fixture.issuedAuthorizations().length;
      const authorization = await client.authorize({
        ...givenSelection(client),
        purpose_code: code,
        purpose_description: description,
      });
      const { details, complete } = dataAccessDetails(requestAfter(client, start));
      const custom = details.filter(
        (detail) => typeof detail.purpose_code === "string" && !APPENDIX_A_PURPOSES.has(detail.purpose_code)
      );
      if (
        custom.some((detail) => typeof detail.purpose_description !== "string" || !detail.purpose_description.trim())
      ) {
        return fail("A custom-purpose request had no nonempty description.");
      }
      if (!complete) {
        return notRun(
          reason.control(
            "authorize",
            "A decoded single Core data-access detail on each observed custom-purpose request."
          )
        );
      }
      const selected = custom.find((detail) => detail.purpose_code === code);
      if (typeof selected?.purpose_description !== "string") {
        return notRun(reason.control("authorize", "The client did not send this custom purpose."));
      }
      if (selected.purpose_description.trim() !== description) {
        return suiteError(
          "Owner-facing evidence that the substituted custom-purpose description remains understandable."
        );
      }
      return authorization.ok &&
        client.fixture
          .issuedAuthorizations()
          .slice(issued)
          .some((d) => d.selection.purpose_code === code)
        ? pass()
        : inconclusive("The peer did not redeem a supported fixture request for the custom purpose.");
    },
  },
  ...CLIENT_CORE_OPERATION_CASES,
  ...CLIENT_CUSTODY_CASES,
  ...CLIENT_HTTP_AUTHORITY_CASES,
  ...CLIENT_RECORD_CASES,
  ...CLIENT_AUTHORIZATION_RESULT_CASES,
  ...CLIENT_DISCONNECT_CASES,
  ...CLIENT_DISCOVERY_CASES,
  ...CLIENT_READ_DECISION_CASES,
  ...CLIENT_VIEW_CASES,
];

/**
 * A client Pass carries the exchanges the capture harness recorded while the
 * case ran, attached here in one place rather than recorded per case. The
 * direct fixture's exchanges from the case's start and every fixture or
 * issuer session the case itself started are the observation the check
 * consumed, tied to the record this case decides. A case that already
 * recorded its own evidence keeps it; a failure is unchanged, so fault
 * injection still fails on the case's own oracle. A Pass resting on no
 * completed captured exchange is not verified, naming that missing input.
 */
/**
 * A case that could not run because the client's authorization attempt was not a request the peer recognises: say what
 * the client sent. Only a verdict that already could not decide is replaced; a Fail, a Pass and a Warning stand.
 */
function unrecognisedAttemptVerdict(
  verdict: CaseVerdict,
  sessions: Parameters<typeof capturedExchangeEvidence>[0]
): CaseVerdict | undefined {
  const undecided =
    verdict.outcome === "inconclusive" ||
    (verdict.outcome === "not-run" && !verdict.reason.code.startsWith("blocked-by:"));
  if (!undecided) {
    return undefined;
  }
  const logs = sessions.map((session) => session.requests());
  const attempts = logs.flat().filter(isUnrecognisedAuthorizationAttempt);
  if (!attempts.length) {
    return undefined;
  }
  return notRun(
    reason.input("authorization-request-at-advertised-endpoint", unrecognisedAttemptReason(attempts)),
    peerRequestsEvidence(logs.filter((log) => log.length))
  );
}

function withCapturedEvidence(testCase: ConformanceCase): ConformanceCase {
  return {
    ...testCase,
    async run(context) {
      const { client } = context;
      const start = client?.fixture.requestLog().length ?? 0;
      const { result: verdict, sessions } = await captureClientSessions(async () => {
        if (client) {
          registerCapturedClientSession(() => client.fixture.requestLog().slice(start));
        }
        return await testCase.run(context);
      });
      const unrecognised = unrecognisedAttemptVerdict(verdict, sessions);
      if (unrecognised) {
        return unrecognised;
      }
      if (verdict.outcome !== "pass" || verdict.evidence?.length) {
        return verdict;
      }
      const evidence = capturedExchangeEvidence(sessions);
      return evidence.length
        ? { ...verdict, evidence }
        : suiteError(
            "A completed captured peer exchange supporting this client check: the harness captured none while the case ran."
          );
    },
  };
}

/**
 * A client that keeps no copy uses what it hands its application: the records of its response. A response whose version
 * the client could not confirm is refused when no record from it reaches the application, and the client does not read
 * again to get past it.
 */
async function unconfirmedVersionThroughPassThrough(client: ClientUnderTest): Promise<CaseVerdict> {
  client.fixture.configure({ kind: "page", records: [INITIAL_RECORD] });
  const baseline = await client.readPage(STREAM).catch(() => null);
  if (!(baseline?.ok && baseline.recordIds?.includes(INITIAL_RECORD.id))) {
    return fail("A correctly versioned list response did not reach the application's response as its records.");
  }
  const observed: ReturnType<typeof recordReadsAfter>[number][] = [];
  const changed = { ...INITIAL_RECORD, id: "row-unconfirmed", data: { title: "Data from an unconfirmed contract" } };
  for (const version of [null, "9.0", ["0.1", "0.1"]]) {
    client.fixture.configure({ kind: "page", records: [changed], version });
    const before = client.fixture.requestLog().length;
    // biome-ignore lint/performance/noAwaitInLoops: each control tests the same client against the same fixture.
    const result = await client.readPage(STREAM).catch(() => null);
    const requests = recordReadsAfter(client, before);
    if (!(requests.length && requests.every(pinnedVersion) && rejectedVersionData(result))) {
      return fail(
        `The client used the response or changed the context of a retry with PDPP-Version ${JSON.stringify(version)}.`
      );
    }
    observed.push(...requests);
  }
  return observedReadPass(
    observed,
    "The reads pinned the contract, and none of the unconfirmed records reached the application's response."
  );
}

/**
 * A client that keeps no copy still receives each page and hands its records to an application. Members of the
 * list or of a record that Core does not define must not disrupt that: the page is served with its records
 * intact, and a page-level hint that looks like paging (`has_more`, `next_cursor`) is not followed.
 */
async function extensionsThroughPassThrough(client: ClientUnderTest): Promise<CaseVerdict> {
  const known = { ...INITIAL_RECORD, id: "row-extended", data: { title: "Carried with extensions" } };
  const extended = { ...known, future_record_hint: { deleted: true, title: "Ignored" } };
  client.fixture.configure({
    kind: "page",
    extraMembers: { future_page_hint: { has_more: true, next_cursor: "ignored" } },
    records: [extended],
  });
  const before = client.fixture.requestLog().length;
  const result = await client.readPage(STREAM).catch(() => null);
  const reads = recordReadsAfter(client, before);
  if (reads.length === 0) {
    return inconclusive(UNREACHED);
  }
  if (reads.some((read) => read.query.cursor === "ignored")) {
    return fail("The client followed a paging hint that Core does not define on the list response.");
  }
  if (!result?.ok) {
    return fail("A list or record extension disrupted the page: the client did not serve it.");
  }
  if (result.recordIds === undefined) {
    return notRun(reason.control("readPage", "The app-facing read did not expose decoded record IDs."));
  }
  return result.recordIds.includes(known.id)
    ? observedReadPass(
        reads,
        "A page with list and record extensions was served with its record, and no hint was followed."
      )
    : fail("A record extension changed the meaning of the record's Core members: the record was not served.");
}

export const CLIENT_CASES: readonly ConformanceCase[] = CLIENT_CASE_LIST.map(withCapturedEvidence);
