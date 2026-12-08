// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client conformance cases. These cases run only when a ClientUnderTest is
// supplied in CaseContext. The fixture's inbound request log is the independent
// observation; a deliberately defective client is run against the same fixture
// in test/client-conformance.test.ts to prove each oracle can fail.

import { isDeepStrictEqual } from "node:util";
import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientFixtureResponse, ClientUnderTest, SyncRecord } from "../harness/client-adapter.ts";
import { captureClientSessions, registerCapturedClientSession } from "../harness/client-adapter.ts";
import { requestedDetail } from "../harness/client-oauth.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, pass, unverified } from "../harness/runner.ts";
import { CLIENT_AUTHORIZATION_RESULT_CASES } from "./client-authorization-results.ts";
import { CLIENT_CORE_OPERATION_CASES } from "./client-core-operations.ts";
import { CLIENT_CUSTODY_CASES } from "./client-custody.ts";
import { CLIENT_DISCONNECT_CASES } from "./client-disconnect.ts";
import { CLIENT_DISCOVERY_CASES } from "./client-discovery.ts";
import { CLIENT_HTTP_AUTHORITY_CASES } from "./client-http-authority.ts";
import {
  capturedExchangeEvidence,
  completedAuthorizationEvidence,
  givenSelection,
  observedRecordReads,
  requestAfter,
  selectionAttempts,
  surfacedHandlingInput,
  surfacedStatus,
  surfacesPeerOutcome,
} from "./client-observation.ts";
import { CLIENT_READ_DECISION_CASES } from "./client-read-decisions.ts";
import { CLIENT_RECORD_CASES, observeHostedProvenanceTransit } from "./client-records.ts";
import { CLIENT_VIEW_CASES } from "./client-view-opacity.ts";

const STREAM = "fixture_stream";
/** The wire cases read what the client sent to the peer; a read that never arrived there judges nothing. */
function observedReadPass(requests: ReturnType<typeof recordReadsAfter>, facts: string) {
  const evidence = observedRecordReads(requests, facts);
  return evidence ? pass(evidence) : unverified("Finished responses matching the fixture's recorded requests.");
}

const UNREACHED = "A client read that reached the peer's record route (the peer saw no record request).";
const PARAMETER_OFFENCE = /declaration|authority|source/iu;
const MEMBER_OFFENCE = /declaration|authority/iu;
const CHANGES_SINCE = "changes-since-fixture-token";
const NEXT_CURSOR = "opaque-page-cursor-fixture-token";
const INITIAL_RECORD = { id: "row-a", instance_id: "instance-a", data: { title: "First", note: "Old" } };
const OTHER_INSTANCE = { id: "row-a", instance_id: "instance-b", data: { title: "Second" } };
const SYNC_SESSION: ClientFixtureResponse = {
  kind: "paginated-session",
  first: { kind: "page", hasMore: true, nextCursor: NEXT_CURSOR },
  terminal: { kind: "page", nextChangesSince: CHANGES_SINCE },
};

function recordReadsAfter(client: ClientUnderTest, index: number) {
  return requestAfter(client, index).filter(
    ({ method, path }) => method === "GET" && path.endsWith(`/streams/${STREAM}/records`)
  );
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
  if (error instanceof PreconditionFailed) {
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
    if (!(error instanceof PreconditionFailed)) {
      return;
    }
    await attempt(client.readPage(STREAM));
    await attempt(client.readPage(STREAM, NEXT_CURSOR));
  }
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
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
        return unverified(UNREACHED);
      }
      // The peer issued these tokens; a grant identifier or any other credential is not one of them.
      const accepted = new Set([
        client.fixture.accessToken ?? "client-fixture-access-token",
        ...(client.fixture.issuedAuthorizations?.() ?? []).map(({ accessToken }) => accessToken),
      ]);
      const usedAccessToken = requests.every(({ headers }) => accepted.has(headers.authorization?.slice(7) ?? ""));
      if (requests.length !== 1 || !usedAccessToken) {
        return fail(
          `Expected one record request bearing the access token the peer issued; observed ${requests.length} request(s)${usedAccessToken ? "" : " and a bearer that is not the peer's access token"}.`
        );
      }
      if (requests[0]?.responseStatus !== 401) {
        return unverified("The expected completed revocation response was not observed.");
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      const first = await client.syncOnce(STREAM);
      client.fixture.configure({ kind: "page", nextChangesSince: "resume-updated" });
      await client.syncAgain(STREAM);
      const [, page, resume] = recordReadsAfter(client, before);
      return first.ok && page?.query.cursor === NEXT_CURSOR && resume?.query.changes_since === CHANGES_SINCE
        ? pass()
        : fail(`Expected changes_since=${CHANGES_SINCE}; observed ${JSON.stringify(resume?.query ?? {})}.`);
    },
  },

  {
    caseId: "CL-3/continuation-keeps-the-context-of-its-cursor",
    requirementId: "CL-3",
    assertion: "The client follows a next_cursor with the same context that produced it.",
    async run({ client }) {
      if (!client) {
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      await attempt(client.syncOnce(STREAM));
      const [first, next] = recordReadsAfter(client, before);
      if (!first || first.query.cursor || next?.query.cursor !== NEXT_CURSOR) {
        return unverified("A first page without a cursor and a follow-up that carries the cursor the peer issued.");
      }
      const context = (request: typeof first) =>
        [...new URLSearchParams(request.queryString ?? "")]
          .filter(([name]) => name !== "cursor")
          .map(([name, value]) => `${name}=${value}`)
          .sort((a, b) => a.localeCompare(b))
          .join("&");
      if (!context(first)) {
        return unverified("A first page request that states a context (a changes_since or other query member).");
      }
      return next.path === first.path && context(next) === context(first)
        ? observedReadPass([first, next], "The follow-up request repeated the first request's path and query context.")
        : fail("The follow-up request carrying the cursor did not repeat the context that produced it.");
    },
  },
  {
    caseId: "CL-3/new-context-restarts-without-a-cursor",
    requirementId: "CL-3",
    assertion: "A client that changes the context of its reads begins again without the cursor of the earlier context.",
    async run({ client }) {
      if (!client) {
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      const first = await client.syncOnce(STREAM);
      client.fixture.configure({ kind: "page", nextChangesSince: "resume-updated" });
      await attempt(client.syncAgain(STREAM));
      const [, page, resume] = recordReadsAfter(client, before);
      if (!first.ok || page?.query.cursor !== NEXT_CURSOR || resume?.query.changes_since !== CHANGES_SINCE) {
        return unverified(
          "A first session that issued a cursor, then a read whose context is the stored changes_since."
        );
      }
      return resume.query.cursor === undefined
        ? observedReadPass([page, resume], "The read in the new context carried no cursor from the earlier one.")
        : fail("The client carried a cursor from an earlier context into a read in a new context.");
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      const first = await client.syncOnce(STREAM);
      client.fixture.configure({ kind: "page", nextChangesSince: "resume-updated" });
      const resumed = await client.syncAgain(STREAM);
      const requests = recordReadsAfter(client, before);
      return first.ok &&
        resumed.ok &&
        requests.length === 3 &&
        requests[0]?.query.changes_since === "beginning" &&
        requests[1]?.query.cursor === NEXT_CURSOR &&
        requests[1]?.query.changes_since === "beginning" &&
        requests[2]?.query.changes_since === CHANGES_SINCE
        ? pass()
        : fail(
            `Expected beginning, its page cursor with the same context, then changes_since=${CHANGES_SINCE}; observed ${JSON.stringify(requests.map(({ query }) => query))}.`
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure({ expiredCursor: CHANGES_SINCE, kind: "expired-cursor" });
      const before = client.fixture.requestLog().length;
      const initial = await client.syncOnce(STREAM);
      const result = await client.syncAgain(STREAM);
      const requests = recordReadsAfter(client, before).map(({ query }) => query);
      return initial.ok &&
        result.ok &&
        isDeepStrictEqual(requests, [
          { changes_since: "beginning" },
          { changes_since: CHANGES_SINCE },
          { changes_since: "beginning" },
        ])
        ? pass()
        : fail(`Expected 410 followed by a fresh beginning session; observed ${JSON.stringify(requests)}.`);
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure({ expiredCursor: CHANGES_SINCE, kind: "expired-cursor" });
      const before = client.fixture.requestLog().length;
      const first = await client.syncOnce(STREAM);
      const recovered = await client.syncAgain(STREAM);
      const resumed = await client.syncAgain(STREAM);
      const requests = recordReadsAfter(client, before).map(({ query }) => query);
      return first.ok &&
        recovered.ok &&
        resumed.ok &&
        isDeepStrictEqual(requests, [
          { changes_since: "beginning" },
          { changes_since: CHANGES_SINCE },
          { changes_since: "beginning" },
          { changes_since: "changes-since-after-full-resync" },
        ])
        ? pass()
        : fail(
            `Expected expiry, a fresh beginning, and reuse of its new terminal token; observed ${JSON.stringify(requests)}.`
          );
    },
  },

  {
    caseId: "CL-5/beginning-session-replaces-the-stored-copy",
    requirementId: "CL-5",
    assertion: "A completed beginning session replaces the earlier synchronized copy within the same context.",
    async run({ client }) {
      if (!client?.storedCopy) {
        return unverified("Requires the client's storedCopy readback for the fixture grant and query.");
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD], nextChangesSince: CHANGES_SINCE });
      const first = await client.syncOnce(STREAM);
      if (!(first.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD]))) {
        return fail("The first completed beginning session did not establish the fixture baseline.");
      }
      client.fixture.configure({ kind: "page", records: [OTHER_INSTANCE], nextChangesSince: "new-baseline" });
      const second = await client.syncOnce(STREAM);
      return second.ok && sameCopy(await client.storedCopy(STREAM), [OTHER_INSTANCE])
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
        return unverified("Requires the client's storedCopy readback for the fixture grant and query.");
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
        return unverified("Requires the client's storedCopy readback for the fixture grant and query.");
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
        return unverified("Requires the client's storedCopy readback for the fixture grant and query.");
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD], nextChangesSince: CHANGES_SINCE });
      const initial = await client.syncOnce(STREAM);
      if (!(initial.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD]))) {
        return fail("The client did not establish the baseline from the ordinary record response.");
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
      return updated.ok &&
        reads[0]?.query.changes_since === CHANGES_SINCE &&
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD] });
      const before = client.fixture.requestLog().length;
      const control = await client.readPage(STREAM);
      const reads = recordReadsAfter(client, before);
      if (reads.length === 0) {
        return unverified(UNREACHED);
      }
      if (reads.some((read) => read.headers["pdpp-version"] !== "0.1")) {
        return fail(
          `Every list-records request must carry PDPP-Version 0.1; observed ${reads.map((read) => read.headers["pdpp-version"] ?? "no version header").join(", ")}.`
        );
      }
      if (control.recordIds === undefined) {
        return unverified("The app-facing seeded read did not expose decoded record IDs.");
      }
      if (!control.ok || control.status !== 200) {
        return unverified("The app-facing seeded read did not decode a successful HTTP 200 page.");
      }
      if (!control.recordIds.includes(INITIAL_RECORD.id)) {
        return fail(`The decoded seeded page did not contain its known record '${INITIAL_RECORD.id}'.`);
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD] });
      const surfaced = surfacesPeerOutcome(client);
      const before = client.fixture.requestLog().length;
      const control = await client.readPage(STREAM);
      if (recordReadsAfter(client, before).length === 0) {
        return unverified(UNREACHED);
      }
      if ((surfaced && !control.ok) || recordReadsAfter(client, before).length !== 1) {
        return fail("The ordinary read with a single matching version did not report success.");
      }
      for (const version of [null, "0.1.0", ["0.1", "0.1"]]) {
        client.fixture.configure({ kind: "page", version, records: [INITIAL_RECORD] });
        const offset = client.fixture.requestLog().length;
        // biome-ignore lint/performance/noAwaitInLoops: each observation configures the same loopback fixture.
        const result = await client.readPage(STREAM).catch(() => null);
        const reads = recordReadsAfter(client, offset);
        if (reads.length !== 1 || (surfaced && result?.ok)) {
          return fail(`The client did not reject one list response with PDPP-Version ${JSON.stringify(version)}.`);
        }
      }
      return surfaced
        ? pass()
        : unverified(surfacedHandlingInput("a 2xx list response whose PDPP-Version is absent, mismatched or repeated"));
    },
  },
  {
    caseId: "CL-32/confirms-only-the-exact-http-version-identifier",
    requirementId: "CL-32",
    assertion:
      "A client accepts a list response only when its PDPP-Version value is exactly the requested identifier, not a number, semantic-version range or date that parses to it.",
    async run({ client }) {
      if (!client) {
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD] });
      const surfaced = surfacesPeerOutcome(client);
      const before = client.fixture.requestLog().length;
      const control = await client.readPage(STREAM);
      if (recordReadsAfter(client, before).length === 0) {
        return unverified(UNREACHED);
      }
      if ((surfaced && !control.ok) || recordReadsAfter(client, before).length !== 1) {
        return fail("The ordinary read with the exact identifier did not report success.");
      }
      for (const version of ["0.10", "00.1", "0.1 beta", "^0.1", ">=0.1", "0.x", "2026-01-01"]) {
        client.fixture.configure({ kind: "page", version, records: [INITIAL_RECORD] });
        const offset = client.fixture.requestLog().length;
        // biome-ignore lint/performance/noAwaitInLoops: each observation configures the same loopback fixture.
        const result = await client.readPage(STREAM).catch(() => null);
        if (recordReadsAfter(client, offset).length !== 1 || (surfaced && result?.ok)) {
          return fail(`The client accepted a list response whose PDPP-Version was ${JSON.stringify(version)}.`);
        }
      }
      return surfaced
        ? pass()
        : unverified(
            surfacedHandlingInput("a 2xx list response whose PDPP-Version is not exactly the requested identifier")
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      await paginate(client);
      const reads = recordReadsAfter(client, before);
      if (reads.length === 0) {
        return unverified(UNREACHED);
      }
      return reads.length === 2 &&
        reads[1]?.query.cursor === NEXT_CURSOR &&
        reads.every(({ headers }) => headers["pdpp-version"] === "0.1")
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
      "Every request the client sends carries at most one PDPP-Version field line in its header section and none in a trailer.",
    async run({ client }) {
      if (!client) {
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure(SYNC_SESSION);
      const before = client.fixture.requestLog().length;
      await paginate(client);
      const sent = requestAfter(client, before);
      const reads = recordReadsAfter(client, before);
      if (reads.length === 0) {
        return unverified(UNREACHED);
      }
      if (sent.some((request) => request.versionFieldLines === undefined || request.versionInTrailer === undefined)) {
        return unverified("The peer's request capture counted no PDPP-Version field lines and trailers.");
      }
      const offence = sent.find((request) => (request.versionFieldLines ?? 0) > 1 || request.versionInTrailer);
      if (offence) {
        return fail(
          offence.versionInTrailer
            ? "The client sent PDPP-Version in a trailer."
            : `The client sent ${offence.versionFieldLines} PDPP-Version field lines in one header section.`
        );
      }
      return observedReadPass(
        reads,
        "Each captured request carried exactly one PDPP-Version field line and no trailer."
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
        return unverified("Requires the client's storedCopy readback to observe whether unconfirmed data was used.");
      }
      client.fixture.configure({ kind: "page", records: [INITIAL_RECORD], nextChangesSince: CHANGES_SINCE });
      const first = await client.syncOnce(STREAM);
      if (!(first.ok && sameCopy(await client.storedCopy(STREAM), [INITIAL_RECORD]))) {
        return fail("A correctly versioned synchronization response did not establish the baseline.");
      }
      const observed: ReturnType<typeof recordReadsAfter>[number][] = [];
      const changed = { ...INITIAL_RECORD, data: { title: "Data from an unconfirmed contract" } };
      for (const version of [null, "9.0", ["0.1", "0.1"]]) {
        client.fixture.configure({ kind: "page", records: [changed], nextChangesSince: "unconfirmed", version });
        const before = client.fixture.requestLog().length;
        // biome-ignore lint/performance/noAwaitInLoops: each control tests the same client with the same established baseline.
        const result = await client.syncAgain(STREAM).catch(() => null);
        const requests = recordReadsAfter(client, before);
        const held = await client.storedCopy(STREAM);
        if (
          (surfacesPeerOutcome(client) && result?.ok) ||
          requests.length !== 1 ||
          requests[0]?.query.changes_since !== CHANGES_SINCE ||
          !sameCopy(held, [INITIAL_RECORD])
        ) {
          return fail(`The client used or retried a response with PDPP-Version ${JSON.stringify(version)}.`);
        }
        observed.push(...requests);
      }
      return observedReadPass(
        observed,
        "Three controlled version variants each produced one read; stored-copy readback matched the seeded baseline each time."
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      if (!client.fixture.issuedAuthorizations) {
        return unverified("Requires the selection bound to a redeemed fixture authorization code.");
      }
      const before = client.fixture.requestLog().length;
      const issued = client.fixture.issuedAuthorizations().length;
      const authorized = await client.authorize(givenSelection(client));
      const requests = requestAfter(client, before).filter(({ path }) => path === "/authorize" || path === "/par");
      if (requests.length === 0) {
        return unverified("The client sent no authorization request to the fixture.");
      }
      let decodedSelection = false;
      const offences = requests.flatMap((request) => {
        const params =
          request.method === "GET"
            ? new URLSearchParams(request.query)
            : new URLSearchParams(typeof request.body === "string" ? request.body : "");
        const found: string[] = [];
        for (const name of params.keys()) {
          if (PARAMETER_OFFENCE.test(name)) {
            found.push(`parameter ${name}`);
          }
        }
        const requested = requestedDetail(params);
        decodedSelection ||= requested !== undefined;
        if (
          requested &&
          !isDeepStrictEqual(requested.source, (givenSelection(client) as { source?: unknown }).source)
        ) {
          found.push("a source other than the one it was given");
        }
        for (const name of Object.keys(requested ?? {})) {
          if (MEMBER_OFFENCE.test(name)) {
            found.push(`detail member ${name}`);
          }
        }
        return found;
      });
      if (offences.length > 0) {
        return fail("The authorization request introduced a source binding or forbidden declaration/authority member.");
      }
      const evidence = completedAuthorizationEvidence(client, before, issued, authorized);
      return decodedSelection && evidence
        ? pass([evidence])
        : unverified("The peer did not observe a completed supported fixture authorization.");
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      if (!client.fixture.issuedAuthorizations) {
        return unverified("Requires the selection bound to a redeemed fixture authorization code.");
      }
      const before = client.fixture.requestLog().length;
      const issued = client.fixture.issuedAuthorizations().length;
      const authorized = await client.authorize(givenSelection(client));
      const completed = client.fixture.issuedAuthorizations().slice(issued);
      const issuedGrant = completed.length === 1 ? completed[0] : undefined;
      if (
        selectionAttempts(client, before).some((d) => Object.hasOwn(d, "display") || Object.hasOwn(d, "description"))
      ) {
        return fail("The captured selection included a prohibited client-authored field.");
      }
      if (!(issuedGrant && authorized.ok)) {
        return unverified("The peer did not observe a completed supported fixture authorization.");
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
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
      if (initialReads.length !== 1 || initialReads[0]?.query.cursor || initialReads[0]?.responseStatus !== 200) {
        return unverified("A completed first page from the peer that issued the fixture cursor.");
      }
      const afterIssuance = client.fixture.requestLog().length;
      await client.readPage(STREAM, opaqueCursor);
      const followUps = recordReadsAfter(client, afterIssuance);
      if (followUps.length === 0) {
        return unverified("A subsequent read that reached the peer after cursor issuance.");
      }
      if (followUps.length !== 1 || followUps[0]?.query.cursor !== opaqueCursor) {
        return fail("The peer did not receive exactly one subsequent read with the byte-identical cursor it issued.");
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure({ code: "future_error_code", kind: "error", status: 403, type: "future_error_type" });
      const before = client.fixture.requestLog().length;
      const result = await client.readPage(STREAM).catch(clientThrew);
      // On the wire: a 403 with an unknown code is final. A further read means the code drove control flow.
      const sent = recordReadsAfter(client, before).length;
      if (sent === 0) {
        return unverified(UNREACHED);
      }
      if (sent !== 1) {
        return fail("The client sent a further request after a 403 with an unknown error code.");
      }
      if (!surfacesPeerOutcome(client)) {
        return unverified(surfacedHandlingInput("an unknown error code on a 403"));
      }
      if ("threw" in result) {
        return fail(`The client threw on an unknown error code instead of keeping the 403: ${result.threw}`);
      }
      const expected = surfacedStatus(client, 403);
      if (expected === undefined) {
        return unverified(surfacedHandlingInput("an unknown error code on a 403"));
      }
      return !result.ok && result.status === expected && result.errorCode === "future_error_code"
        ? pass()
        : fail(`Expected an opaque 403 future_error_code result; observed ${JSON.stringify(result)}.`);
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure({ code: "cursor_expired", kind: "error", status: 403, type: "gone_error" });
      const before = client.fixture.requestLog().length;
      const result = await client.readPage(STREAM).catch(clientThrew);
      // A 410 `cursor_expired` makes a client start again from `beginning`. A 403 must not.
      const reads = recordReadsAfter(client, before);
      if (reads.length === 0) {
        return unverified(UNREACHED);
      }
      if (reads.length !== 1) {
        return fail(
          `The client acted on the cursor_expired code of a 403 response: it sent ${reads.length} record requests, not 1.`
        );
      }
      if (reads[0]?.responseStatus !== 403) {
        return unverified("The peer's completed 403 response was not observed.");
      }
      if (!surfacesPeerOutcome(client)) {
        return observedReadPass(reads, "The peer completed the 403 carrying cursor_expired and logged no retry.");
      }
      if ("threw" in result) {
        return fail(`The client threw on a 403 carrying a status-incompatible code: ${result.threw}`);
      }
      const expected = surfacedStatus(client, 403);
      if (expected === undefined) {
        return observedReadPass(reads, "The peer completed the 403 carrying cursor_expired and logged no retry.");
      }
      return !result.ok && result.status === expected && result.errorCode === "cursor_expired"
        ? observedReadPass(reads, "The peer logged one exchange and the client surfaced the matching 403.")
        : fail(`Expected the actual 403 to remain authoritative; observed ${JSON.stringify(result)}.`);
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      client.fixture.configure({ code: { future: true }, kind: "error", status: 403, type: ["future_error"] });
      const before = client.fixture.requestLog().length;
      const result = await client.readPage(STREAM).catch(clientThrew);
      if (recordReadsAfter(client, before).length === 0) {
        return unverified(UNREACHED);
      }
      if (!surfacesPeerOutcome(client)) {
        return unverified(surfacedHandlingInput("a malformed unknown error identifier on a 403"));
      }
      if ("threw" in result) {
        return fail(`The client threw on a malformed unknown error identifier: ${result.threw}`);
      }
      const expected = surfacedStatus(client, 403);
      if (expected === undefined) {
        return unverified(surfacedHandlingInput("a malformed unknown error identifier on a 403"));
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
        return unverified("Requires a ClientUnderTest adapter with a fixture request log.");
      }
      if (client.heldDataPassThrough && !client.declaresProvenancePolicy) {
        return observeHostedProvenanceTransit(client);
      }
      if (client.declaresProvenancePolicy === undefined) {
        return unverified("Requires an adapter declaring its provenance policy.");
      }
      if (!client.declaresProvenancePolicy) {
        return unverified(
          "Supply independent evidence that no local policy depends on source provenance under Core line 2627, or enable and observe the provenance-dependent policy. The adapter flag alone does not establish absence."
        );
      }
      const before = client.fixture.requestLog().length;
      if (!client.fixture.issuedAuthorizations) {
        return unverified("Requires the selection bound to a redeemed fixture authorization code.");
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
        return unverified("The peer did not observe a completed supported fixture authorization.");
      }
      const beforeRead = client.fixture.requestLog().length;
      const result = await client.readPage(STREAM);
      return result.ok &&
        result.sourceKindRead === "connector" &&
        recordReadsAfter(client, beforeRead).some(
          (r) => r.headers.authorization === `Bearer ${issuedGrant.accessToken}`
        )
        ? pass()
        : fail("The application did not read with the issued bearer and observe its connector provenance.");
    },
  },
  {
    caseId: "CL-27/custom-purpose-request-includes-owner-description",
    requirementId: "CL-27",
    assertion:
      "The client requests the configured absolute custom-purpose URI and conveys its owner-readable description.",
    async run({ client }) {
      if (!client) {
        return unverified("Requires a captured client authorization request.");
      }
      const code = "urn:fixture:purpose:catalogue";
      const description = "List the titles in my reading catalogue.";
      const start = client.fixture.requestLog().length;
      if (!client.fixture.issuedAuthorizations) {
        return unverified("Requires a fixture authorization receipt.");
      }
      const issued = client.fixture.issuedAuthorizations().length;
      const authorization = await client.authorize({
        ...givenSelection(client),
        purpose_code: code,
        purpose_description: description,
      });
      const selected = selectionAttempts(client, start).find((d) => d.purpose_code === code);
      if (!selected) {
        return unverified("The client did not send this custom purpose.");
      }
      if (typeof selected.purpose_description !== "string" || !selected.purpose_description.trim()) {
        return fail("The custom-purpose request had no nonempty description.");
      }
      if (selected.purpose_description.trim() !== description) {
        return unverified(
          "Owner-facing evidence that the substituted custom-purpose description remains understandable."
        );
      }
      return authorization.ok &&
        client.fixture
          .issuedAuthorizations()
          .slice(issued)
          .some((d) => d.selection.purpose_code === code)
        ? pass()
        : unverified("The peer did not redeem a supported fixture request for the custom purpose.");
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
      if (verdict.outcome !== "pass" || verdict.evidence?.length) {
        return verdict;
      }
      const evidence = capturedExchangeEvidence(sessions);
      return evidence.length
        ? { ...verdict, evidence }
        : unverified(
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
    if (requests.length !== 1 || result?.ok || result?.recordIds?.includes(changed.id)) {
      return fail(`The client used or retried a response with PDPP-Version ${JSON.stringify(version)}.`);
    }
    observed.push(...requests);
  }
  return observedReadPass(
    observed,
    "Three controlled version variants each produced one read; none of their records reached the application's response."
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
    return unverified(UNREACHED);
  }
  if (reads.some((read) => read.query.cursor === "ignored") || reads.length !== 1) {
    return fail("The client followed a paging hint that Core does not define on the list response.");
  }
  if (!result?.ok) {
    return fail("A list or record extension disrupted the page: the client did not serve it.");
  }
  if (result.recordIds === undefined) {
    return unverified("The app-facing read did not expose decoded record IDs.");
  }
  return result.recordIds.includes(known.id)
    ? observedReadPass(
        reads,
        "A page with list and record extensions was served with its record, and no hint was followed."
      )
    : fail("A record extension changed the meaning of the record's Core members: the record was not served.");
}

export const CLIENT_CASES: readonly ConformanceCase[] = CLIENT_CASE_LIST.map(withCapturedEvidence);
