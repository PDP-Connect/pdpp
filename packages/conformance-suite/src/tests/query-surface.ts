// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Query-surface conformance cases: pagination, cursors, incremental sync, single
// record reads, and the non-fatal warning channel.
//
// These cover the half of Section 8 that the grant-enforcement oracles do not
// touch. Enforcement asks "may this caller see this?"; these ask "when the answer
// is yes, does the response obey the contract a client was written against?" Both
// matter, and the second is where an interoperability defect hides: a server can
// enforce every grant perfectly and still hand a client a shape it cannot page
// through or resume from.
//
// Cases that require destructive setup run only on adapter-declared disposable records.

import { isDeepStrictEqual } from "node:util";

import type { IssuedGrant, SeededStream, TargetAdapter } from "../harness/adapter.ts";
import { isStop, stopEvidence, stopOutcomeOf } from "../harness/case-stop.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isCursorExpired, isNonDecision, requestCore } from "../harness/http.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, stopVerdict, suiteError } from "../harness/runner.ts";
import { cannotDecideFromWire } from "../harness/verdict-policy.ts";
import type { Evidence } from "../report/result.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import type { ConsentTimeFormat } from "../source/consent-time.ts";
import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";
import { clientSyncCheckpointContext } from "./record-context.ts";
import { object, rows } from "./record-wire.ts";
import { observedFrozenWindow, resolvedFieldAllowlist } from "./resolved-grant.ts";

interface ListBody {
  data?: { id?: string; instance_id?: string; data?: Record<string, unknown>; deleted?: boolean }[];
  has_more?: boolean;
  meta?: { warnings?: { code?: string }[] };
  next_changes_since?: string;
  next_cursor?: string;
  object?: string;
}

/**
 * Page budget for draining a sync session.
 *
 * A bound rather than "until has_more is false" because a target whose cursor
 * does not advance would otherwise hang the suite. Generous enough that no
 * honest fixture reaches it.
 */
const MAX_SYNC_HOPS = 50;

function asList(json: unknown): ListBody | undefined {
  return typeof json === "object" && json !== null ? (json as ListBody) : undefined;
}

/** Scans the stream's list pages for one instance's record with an id, within MAX_SYNC_HOPS pages: present, absent (scan completed) or unproven. */
async function idAbsentFromInstance(
  baseUrl: string,
  recordsPath: string,
  token: string,
  instanceId: string,
  id: string
): Promise<"present" | "absent" | "unproven"> {
  let cursor: string | undefined;
  for (let hop = 0; hop < MAX_SYNC_HOPS; hop += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page's cursor comes from the previous page.
    const page = await requestCore(baseUrl, recordsPath, {
      token,
      query: { limit: "100", ...(cursor ? { cursor } : {}) },
    });
    const body = asList(page.json);
    if (page.status !== 200 || !Array.isArray(body?.data)) {
      return "unproven";
    }
    if (body.data.some((row) => row.id === id && row.instance_id === instanceId)) {
      return "present";
    }
    if (body.has_more === false) {
      return "absent";
    }
    if (body.has_more !== true || typeof body.next_cursor !== "string") {
      return "unproven";
    }
    cursor = body.next_cursor;
  }
  return "unproven";
}

type ListedRecord = NonNullable<ListBody["data"]>[number];

/**
 * Looks through a stream's list pages for the record whose id is the canonical serialization of the seeded
 * key components, or whose primary-key data equals them: the first record is not assumed to be the seeded one.
 * "unproven" when a page cannot be read or the page budget runs out before the list ends.
 */
async function findCompoundRecord(
  baseUrl: string,
  recordsPath: string,
  token: string,
  first: PdppResponse,
  primaryKey: readonly string[],
  key: readonly string[]
): Promise<{ kind: "done"; record?: ListedRecord } | { kind: "unproven" }> {
  const expected = JSON.stringify(key);
  let page = first;
  for (let hop = 0; hop < MAX_SYNC_HOPS; hop += 1) {
    const body = asList(page.json);
    if (page.status !== 200 || !Array.isArray(body?.data)) {
      return { kind: "unproven" };
    }
    const match = body.data.find(
      (row) =>
        row.id === expected ||
        (row.data &&
          isDeepStrictEqual(
            primaryKey.map((f) => row.data?.[f]),
            [...key]
          ))
    );
    if (match) {
      return { kind: "done", record: match };
    }
    if (body.has_more === false) {
      return { kind: "done" };
    }
    if (body.has_more !== true || typeof body.next_cursor !== "string") {
      return { kind: "unproven" };
    }
    // biome-ignore lint/performance/noAwaitInLoops: each page's cursor comes from the previous page.
    page = await requestCore(baseUrl, recordsPath, { token, query: { cursor: body.next_cursor } });
  }
  return { kind: "unproven" };
}

/** The `id` of every record a list body carries. */
function listIds(json: unknown): string[] {
  const data = asList(json)?.data;
  return Array.isArray(data)
    ? data.flatMap((row) => {
        const id = typeof row === "object" && row !== null ? (row as { id?: unknown }).id : undefined;
        return typeof id === "string" ? [id] : [];
      })
    : [];
}

/** A 200 that decodes to no list envelope shows no page: a failed read, not a fixture that is too short. */
const MALFORMED_PAGE =
  "returned 200 but no decoded list envelope (a `data` array), so no page of the seeded stream was observed.";

/** Why a read is no page of a list, or undefined when it is one. */
function unreadablePage(response: PdppResponse, what: string): string | undefined {
  if (response.status !== 200) {
    return `${what} returned ${response.status}.`;
  }
  return Array.isArray(asList(response.json)?.data) ? undefined : `${what} ${MALFORMED_PAGE}`;
}

function isSyncList(body: ListBody | undefined): body is ListBody & Required<Pick<ListBody, "data" | "has_more">> {
  return body !== undefined && typeof body.has_more === "boolean" && Array.isArray(body.data);
}

function isPresentToken(token: unknown): token is string {
  return typeof token === "string" && token.length > 0;
}

function prematureSyncToken(body: ListBody, page: number): string | undefined {
  if (Object.hasOwn(body, "next_changes_since")) {
    return `Non-terminal synchronization page ${page} exposed next_changes_since.`;
  }
  return undefined;
}

/**
 * Follow a sync session's `next_cursor` to its terminal page, collecting the
 * record ids the later pages delivered and the resume token the session ends
 * on.
 *
 * Extracted from the 8.9-14 case so that case reads as its three steps — open,
 * write, drain — rather than interleaving pagination bookkeeping with the
 * assertion. `evidence` is appended in place because every page fetched is part
 * of the record. An optional page check reports a violation separately
 * from a walk that the caller could not complete.
 */
async function drainSyncSession(options: {
  adapter: Parameters<ConformanceCase["run"]>[0]["adapter"];
  recordsPath: string;
  token: string;
  cursor: string;
  /** The `changes_since` value the session was opened with; a page cursor is bound to it. */
  changesSince: string;
  limit?: string;
  evidence: Evidence[];
  checkPage?: (body: ListBody, page: number) => string | undefined;
}): Promise<
  | { terminalToken: string | undefined }
  | { fail: string; violatedCheck?: true }
  | { refused: string }
  | { unavailable: string }
> {
  const { adapter, recordsPath, token, evidence, limit, checkPage, changesSince } = options;
  const followed = new Set<string>();
  let { cursor } = options;

  for (let hop = 0; hop < MAX_SYNC_HOPS; hop += 1) {
    if (followed.has(cursor)) {
      return { fail: "A cursor repeated within the same synchronization session." };
    }
    followed.add(cursor);
    // biome-ignore lint/performance/noAwaitInLoops: pagination is inherently sequential.
    const next = await requestCore(adapter.baseUrl, recordsPath, {
      token,
      // Core Section 8: a page cursor is bound to the query context of the first
      // page, including its `changes_since` token, and a client MUST follow a
      // `next_cursor` with the same context that produced it. So the follow-up
      // repeats the session's `changes_since` alongside the cursor.
      query: { changes_since: changesSince, limit, cursor },
    });
    evidence.push(next.evidence);
    if (isCursorExpired(next)) {
      return {
        unavailable: "The continuation reported 410 cursor_expired; the remaining sync pages were not observed.",
      };
    }
    if (cannotDecideFromWire(next.status)) {
      return { unavailable: `HTTP ${next.status} did not decide the resumed sync.` };
    }
    if (next.status !== 200) {
      // The follow-up repeats the first page's context (Core Section 8), so a stable refusal of it is the
      // product's answer, not a request-shape gap. It is its own outcome, not a failed page assertion: only a case
      // whose assertion covers continuation may score it, and no page here showed anything about early tokens.
      return {
        refused: `Following next_cursor within a changes_since session, repeating the changes_since it was issued under, returned ${next.status}.`,
      };
    }
    const body = asList(next.json);
    if (!isSyncList(body)) {
      return { fail: "A continuation did not carry a list with data and has_more." };
    }
    const violation = checkPage?.(body, hop + 2);
    if (violation) {
      return { fail: violation, violatedCheck: true };
    }
    if (!body.has_more) {
      return { terminalToken: body.next_changes_since };
    }
    if (!isPresentToken(body.next_cursor)) {
      return { fail: "A non-terminal synchronization page did not carry next_cursor." };
    }
    cursor = body.next_cursor;
  }
  return { fail: `The synchronization session did not finish within ${MAX_SYNC_HOPS} continuation requests.` };
}

function issueStreamGrant(adapter: TargetAdapter, stream: SeededStream) {
  return adapter.issueGrant({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
}

/** Obtain a grant over the first seeded stream, or a reason the case must read Not verified. */
async function grantForFirstStream(
  adapter: Parameters<ConformanceCase["run"]>[0]["adapter"],
  streams: Parameters<ConformanceCase["run"]>[0]["streams"]
) {
  const [stream] = streams;
  if (!stream) {
    return { need: reason.fixture("seeded-streams", "The adapter seeded no streams.") };
  }
  const grant = await issueStreamGrant(adapter, stream);
  if (!grant) {
    return { need: reason.control("issueGrant", "The target could not issue a grant for a seeded stream.") };
  }
  return { grant, stream };
}

/** Open and drain a beginning session, applying the same check to each observed page. */
async function walkBeginningSync(
  options: Omit<Parameters<typeof drainSyncSession>[0], "cursor" | "limit" | "changesSince">
): Promise<
  | { paged: boolean; terminalToken: string | undefined }
  | { fail: string; violatedCheck?: true }
  | { refused: string }
  | { unavailable: string }
> {
  const { adapter, recordsPath, token, evidence, checkPage } = options;
  try {
    const response = await requestCore(adapter.baseUrl, recordsPath, {
      token,
      query: { changes_since: "beginning", limit: "1" },
    });
    evidence.push(response.evidence);
    const first = asList(response.json);
    if (response.status !== 200 || !isSyncList(first)) {
      return { fail: "Opening the synchronization session did not return a valid list page." };
    }
    const violation = checkPage?.(first, 1);
    if (violation) {
      return { fail: violation, violatedCheck: true };
    }
    if (!first.has_more) {
      return { paged: false, terminalToken: first.next_changes_since };
    }
    if (!isPresentToken(first.next_cursor)) {
      return { fail: "The opening synchronization page did not carry a usable next_cursor." };
    }
    const drained = await drainSyncSession({
      ...options,
      cursor: first.next_cursor,
      changesSince: "beginning",
      limit: "1",
    });
    return "terminalToken" in drained ? { paged: true, terminalToken: drained.terminalToken } : drained;
  } catch (error) {
    if (isStop(error)) {
      evidence.push(...stopEvidence(error));
      return { unavailable: error.message };
    }
    throw error;
  }
}

function checkpointPlacementGap(paged: boolean, inventoryKnown: boolean, terminalToken: unknown): string | undefined {
  if (!paged) {
    return "No non-terminal synchronization page was returned at limit 1.";
  }
  if (!inventoryKnown) {
    return "The observed pages omitted early checkpoints, but an independent record inventory for this grant was unavailable.";
  }
  if (!isPresentToken(terminalToken)) {
    return "The terminal page did not supply the expected checkpoint control.";
  }
  return undefined;
}

function markDeliveredRecords(page: ListBody, stream: string, missing: Set<string>): void {
  for (const record of rows(page) ?? []) {
    if (record.stream === stream && record.deleted !== true && object(record.data)) {
      missing.delete(JSON.stringify([record.instance_id, record.id]));
    }
  }
}

async function checkStreamBeginningSync(
  { adapter, path }: Parameters<ConformanceCase["run"]>[0],
  { stream, grant }: { stream: SeededStream; grant: IssuedGrant },
  obligation: "checkpoint-placement" | "record-enumeration"
): Promise<CaseVerdict> {
  const evidence: Evidence[] = [];
  const incomplete = (detail: string): CaseVerdict => inconclusive(detail, evidence);
  const { beginningSyncInventory, accessToken: token } = grant;
  const inventory = beginningSyncInventory?.stream === stream.name ? beginningSyncInventory.records : [];
  const missing = new Set(
    inventory
      .filter(({ id, instanceId }) => id && instanceId)
      .map(({ id, instanceId }) => JSON.stringify([instanceId, id]))
  );
  const inventoryKnown = missing.size > 0 && missing.size === inventory.length;
  if (!inventoryKnown && obligation === "record-enumeration") {
    return incomplete("Requires an independent record inventory for the chosen stream and grant.");
  }

  const checkPage = (page: ListBody, number: number) => {
    markDeliveredRecords(page, stream.name, missing);
    return obligation === "checkpoint-placement" && page.has_more ? prematureSyncToken(page, number) : undefined;
  };
  const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
  const walk = await walkBeginningSync({ adapter, recordsPath, token, evidence, checkPage });
  if ("unavailable" in walk) {
    return incomplete(walk.unavailable);
  }
  if ("refused" in walk) {
    // RS-7 (record-enumeration) covers a correct continuation being served, so a stable refusal fails it. RS-8
    // judges early checkpoint issuance, and every delivered page was already checked: none carried one. The walk
    // cannot go further because the product refused a correct continuation, which RS-7 judges, so RS-8 is not run.
    return obligation === "record-enumeration"
      ? fail(walk.refused, evidence)
      : notRun(
          reason.productAnswered(
            "records.next_cursor-continuation-refused",
            `The walk was blocked by the product's refusal of a correct continuation, which RS-7 beginning-sync judges. ${walk.refused} The delivered pages carried no early checkpoint.`
          ),
          evidence
        );
  }
  if ("fail" in walk) {
    return walk.violatedCheck ? fail(walk.fail, evidence) : incomplete(walk.fail);
  }
  const { paged, terminalToken } = walk;

  if (inventoryKnown && missing.size > 0) {
    const checkpoint = isPresentToken(terminalToken) ? " and supplied a checkpoint" : "";
    const detail = `Beginning sync marked page ${evidence.length} terminal${checkpoint} with ${missing.size} of ${inventory.length} independently known visible records still missing.`;
    return obligation === "checkpoint-placement" ? incomplete(detail) : fail(detail, evidence);
  }
  const gap =
    obligation === "checkpoint-placement" ? checkpointPlacementGap(paged, inventoryKnown, terminalToken) : undefined;
  return gap ? incomplete(gap) : pass(evidence);
}

async function checkCheckpointPlacement(context: Parameters<ConformanceCase["run"]>[0]): Promise<CaseVerdict> {
  const first = await grantForFirstStream(context.adapter, context.streams);
  return "need" in first ? notRun(first.need) : checkStreamBeginningSync(context, first, "checkpoint-placement");
}

async function checkStreamEnumeration(
  context: Parameters<ConformanceCase["run"]>[0],
  stream: SeededStream
): Promise<CaseVerdict> {
  try {
    const grant = await issueStreamGrant(context.adapter, stream);
    return grant
      ? await checkStreamBeginningSync(context, { grant, stream }, "record-enumeration")
      : notRun(reason.control("issueGrant", "The target could not issue a grant for this stream."));
  } catch (error) {
    if (isStop(error)) {
      return stopVerdict(stopOutcomeOf(error), stopEvidence(error));
    }
    throw error;
  }
}

async function checkRecordEnumeration(context: Parameters<ConformanceCase["run"]>[0]): Promise<CaseVerdict> {
  if (!context.streams.length) {
    return notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."));
  }
  const evidence: Evidence[] = [];
  let failure: string | undefined;
  let incomplete: CaseVerdict | undefined;
  for (const stream of context.streams) {
    // biome-ignore lint/performance/noAwaitInLoops: Each stream gets its own grant and beginning session on the shared fixture.
    const result = await checkStreamEnumeration(context, stream);
    evidence.push(...(result.evidence ?? []));
    if (result.outcome === "fail") {
      failure ??= `Stream "${stream.name}": ${result.detail}`;
    } else if (isUndecidedOutcome(result)) {
      const detail = `Stream "${stream.name}": ${result.reason.text}`;
      // Keep each verdict tied to its own reason type.
      switch (result.outcome) {
        case "inconclusive":
          incomplete ??= { ...result, reason: { ...result.reason, text: detail } };
          break;
        case "not-run":
          if ("violation" in result) {
            incomplete ??= { ...result, reason: { ...result.reason, text: detail } };
          } else {
            incomplete ??= { ...result, reason: { ...result.reason, text: detail } };
          }
          break;
        case "error":
          incomplete ??= { ...result, reason: { ...result.reason, text: detail } };
          break;
        default:
          break;
      }
    }
  }
  if (failure) {
    return fail(failure, evidence);
  }
  return incomplete ? { ...incomplete, evidence } : pass(evidence);
}

/**
 * Whether the seeded inventory contains a `mutable_state` stream.
 *
 * Cases requiring record mutations use this predicate. Baseline sync and
 * terminal-page behavior apply to both stream semantics.
 */
function hasMutableStateStream(streams: Parameters<ConformanceCase["run"]>[0]["streams"]): boolean {
  return streams.some((s) => s.semantics === "mutable_state");
}

/**
 * Obtain a grant over a `mutable_state` stream specifically, or a reason the
 * case must read Not verified. Expiry fixtures advance the horizon by writing an existing
 * record, which requires a mutable_state stream.
 */
async function grantForMutableStream(
  adapter: Parameters<ConformanceCase["run"]>[0]["adapter"],
  streams: Parameters<ConformanceCase["run"]>[0]["streams"]
) {
  const stream = streams.find((s) => s.semantics === "mutable_state");
  if (!stream) {
    return { need: reason.fixture("seeded-stream:mutable_state", "The adapter seeded no mutable_state stream.") };
  }
  const grant = await adapter.issueGrant({
    streams: [{ name: stream.name, fields: [...stream.fields] }],
  });
  if (!grant) {
    return { need: reason.control("issueGrant", "The target could not issue a grant for the mutable_state stream.") };
  }
  return { grant, stream };
}

/**
 * Judge the status of an owner DELETE sent to a record the adapter itself declared disposable.
 *
 * Core Section 8 "Delete a record" locks success to 204 No Content. A 2xx with
 * another code is a demonstrated wrong success code, so it fails and never lets
 * the deletion count as working delete behavior. A refusal or a missing
 * endpoint leaves this case without a working delete control. The passive
 * RS-1 endpoint case assesses independently valid requests.
 */
function judgeOwnerDelete(
  response: Awaited<ReturnType<typeof requestCore>>,
  what: string,
  evidence: readonly Evidence[] = [response.evidence]
): CaseVerdict | undefined {
  if (response.status === 204) {
    // 204 No Content carries no body: Core Section 8 "Delete a record" locks the success response to it.
    return response.body.length === 0
      ? undefined
      : fail(
          `Deleting ${what} returned 204 No Content with a ${response.body.length}-byte body; Core Section 8 "Delete a record" allows no body on that response.`,
          evidence
        );
  }
  if (isNonDecision(response.status)) {
    return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
  }
  if (response.status >= 200 && response.status < 300) {
    return fail(
      `Deleting ${what} succeeded with ${response.status}, but Core Section 8 "Delete a record" locks the success response to 204 No Content.`,
      evidence
    );
  }
  return notRun(
    reason.productAnswered(
      "owner-delete-record",
      `Deleting ${what} returned ${response.status}, so this deployment gave this case no working owner delete to observe.`
    )
  );
}

/**
 * Core Section 8 "Delete a record" permanently removes the record: a fresh detail read of it is not found and a fresh
 * list read to the end of the stream no longer carries it. Returns a verdict only when a read shows the record still
 * there or the reads cannot decide; undefined means both reads show it gone.
 */
async function judgeRecordGone(
  { adapter, path }: Parameters<ConformanceCase["run"]>[0],
  armed: ArmedTombstone,
  evidence: readonly Evidence[]
): Promise<CaseVerdict | undefined> {
  const { owner, recordsPath, stream, victimId, victimInstanceId } = armed;
  const ownerQuery = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};
  const detail = await requestCore(
    adapter.baseUrl,
    path(`/streams/${encodeURIComponent(stream.name)}/records/${encodeURIComponent(victimId)}`),
    { token: owner, query: { ...ownerQuery, instance_id: victimInstanceId } }
  );
  if (detail.status === 200) {
    return fail(
      `A detail read of the deleted record "${victimId}" still returned 200; Core Section 8 "Delete a record" permanently removes it.`,
      [...evidence, detail.evidence]
    );
  }
  if (detail.status !== 404) {
    return inconclusive(`HTTP ${detail.status} did not decide whether the deleted record is still readable.`, [
      detail.evidence,
    ]);
  }
  let cursor: string | undefined;
  for (let page = 0; page < MAX_SYNC_HOPS; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page's cursor comes from the previous page.
    const listed = await requestCore(adapter.baseUrl, recordsPath, {
      token: owner,
      query: { ...ownerQuery, ...(cursor ? { cursor } : {}) },
    });
    const body = asList(listed.json);
    if (listed.status !== 200 || !body) {
      return inconclusive(`HTTP ${listed.status} did not decide whether the deleted record is still listed.`, [
        listed.evidence,
      ]);
    }
    if (body.data?.some((row) => row.id === victimId && row.instance_id === victimInstanceId && row.deleted !== true)) {
      return fail(`A list read after the delete still carried the deleted record "${victimId}" as live.`, [
        ...evidence,
        listed.evidence,
      ]);
    }
    if (body.has_more !== true) {
      return undefined;
    }
    cursor = typeof body.next_cursor === "string" ? body.next_cursor : undefined;
    if (!cursor) {
      return inconclusive("A list page reported more records but carried no next_cursor to read them.", [
        listed.evidence,
      ]);
    }
  }
  return suiteError(
    `The stream lists more than ${MAX_SYNC_HOPS} pages, so absence of the deleted record is not shown.`
  );
}

/** What `armTombstone` hands the case once a record has been deleted. */
interface ArmedTombstone {
  deleted: Evidence;
  owner: string;
  recordsPath: string;
  resumeToken: string;
  stream: Parameters<ConformanceCase["run"]>[0]["streams"][number];
  syncQuery: Record<string, string>;
  victimId: string;
  victimInstanceId: string;
}

/** The owner DELETE, removal signal and complete tombstone envelope are different observations. */
function sparseTombstoneResult(overall: CaseVerdict, emitted: CaseVerdict, deletion: CaseVerdict): CaseVerdict {
  return {
    ...overall,
    byRecord: {
      "4.4-4": emitted,
      "8.14-1": deletion,
      "8.14-2": suiteError(
        "No check in this suite sends the DELETE with an owner instance selector or a canonical-key alternative, so this case cannot judge this record."
      ),
    },
  };
}

/**
 * The arrangement both tombstone cases share: open a sync session on a
 * `mutable_state` stream, take the resume token from its terminal page, then
 * delete one live record. Everything after that is the case's own assertion.
 *
 * Extracted from RS-7/deletion-surfaces-as-a-tombstone so the sparse-`fields`
 * case reuses the same round trip rather than inventing a second arrangement.
 * A returned verdict means the arrangement itself decided the case (a Not verified result, or
 * a failure to open the session at all).
 */
async function armTombstone(
  { adapter, streams, path }: Parameters<ConformanceCase["run"]>[0],
  sparseFields = false
): Promise<CaseVerdict | ArmedTombstone> {
  // Owner token: deletion is an owner operation, and the sync leg must run
  // as the same principal so the two cursors share a scope.
  const owner = await adapter.ownerToken();
  if (!owner) {
    return notRun(
      reason.control("ownerToken", "The target issues no owner token, so no record can be deleted to observe.")
    );
  }
  // Only a record the adapter itself declared disposable may be deleted:
  // visibility to the owner token says nothing about who else depends on a record.
  // Prefer a later stream so deletions do not disturb the other cases' controls.
  const stream = streams.findLast((entry) => entry.recordCount > 0 && (entry.disposableOwnerRecords?.length ?? 0) > 0);
  if (!stream?.disposableOwnerRecords) {
    return notRun(
      reason.fixture(
        "seeded-streams",
        "No seeded stream declares disposableOwnerRecords, and a record is never deleted just because the owner token can see it."
      )
    );
  }
  const { disposableOwnerRecords } = stream;
  const ownerQuery = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};
  const narrow = stream.fields.find((field) => !stream.primaryKey.includes(field));
  if (sparseFields && !narrow) {
    return notRun(
      reason.fixture("owner-sparse-projection", "The stream has no non-key field for an owner sparse projection.")
    );
  }
  const syncQuery = { ...ownerQuery, ...(sparseFields && narrow ? { fields: narrow } : {}) };
  const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);

  // 1. Open a sync session and take the resume token from its terminal page.
  const opened = await requestCore(adapter.baseUrl, recordsPath, {
    token: owner,
    query: { ...syncQuery, changes_since: "beginning" },
  });
  if (cannotDecideFromWire(opened.status)) {
    return inconclusive(`HTTP ${opened.status} did not decide this resource-server check.`, [opened.evidence]);
  }
  if (opened.status !== 200) {
    return fail(
      `Every stream must support changes_since (RS-7), but opening a sync session returned ${opened.status}.`,
      [opened.evidence]
    );
  }
  const openedBody = asList(opened.json);
  const openedRows = rows(opened.json);
  if (sparseFields && (openedBody?.object !== "list" || openedBody.has_more !== false || !openedRows)) {
    return inconclusive("A decoded terminal opening owner list for the sparse sync.", [opened.evidence]);
  }
  if (openedBody?.has_more === true) {
    return suiteError(
      "The first sync page was not terminal, and this case does not page to the end; the resume token is only defined on the terminal page."
    );
  }
  const resumeToken = openedBody?.next_changes_since;
  if (typeof resumeToken !== "string" || resumeToken.length === 0) {
    return inconclusive(
      "The terminal page carried no next_changes_since, so there is no cursor to resume from. RS-8 covers that requirement directly."
    );
  }
  const victim = openedRows?.find(
    (record) =>
      record.deleted !== true &&
      (!sparseFields || (record.object === "record" && record.stream === stream.name && object(record.data))) &&
      disposableOwnerRecords.some((entry) => entry.id === record.id && entry.instanceId === record.instance_id)
  );
  if (!(typeof victim?.id === "string" && victim.id && typeof victim.instance_id === "string" && victim.instance_id)) {
    return notRun(
      reason.fixture(
        "disposable-owner-records",
        "The sync session returned no live record matching a declared disposableOwnerRecords id and instance."
      )
    );
  }

  // 2. Delete exactly that record in exactly that instance.
  const deleted = await requestCore(
    adapter.baseUrl,
    path(`/streams/${encodeURIComponent(stream.name)}/records/${encodeURIComponent(victim.id)}`),
    { token: owner, method: "DELETE", query: { ...ownerQuery, instance_id: victim.instance_id } }
  );
  const refusedDelete = judgeOwnerDelete(deleted, "a declared disposable record");
  if (refusedDelete) {
    return sparseFields
      ? sparseTombstoneResult(
          refusedDelete,
          inconclusive("A completed owner delete followed by a resumed visibility observation."),
          refusedDelete
        )
      : refusedDelete;
  }
  return {
    deleted: deleted.evidence,
    owner,
    syncQuery,
    recordsPath,
    resumeToken,
    stream,
    victimId: victim.id,
    victimInstanceId: victim.instance_id,
  };
}

type SyncRecord = NonNullable<ListBody["data"]>[number];

function outsideGrantFields(records: readonly SyncRecord[], allowlist: readonly string[]): readonly string[] {
  const fields = records.flatMap((record) => (record?.deleted === true ? [] : Object.keys(object(record?.data) ?? {})));
  return [...new Set(fields.filter((field) => !allowlist.includes(field)))];
}

function projectionDisclosure(extra: readonly string[], evidence: readonly Evidence[]): CaseVerdict {
  return fail(`The resumed list disclosed fields outside the resolved grant: ${extra.join(", ")}.`, evidence);
}

function findUnambiguousWritableRecord(records: readonly SyncRecord[]): SyncRecord | undefined {
  const countsById = new Map<string, number>();
  for (const record of records) {
    if (typeof record?.id === "string") {
      countsById.set(record.id, (countsById.get(record.id) ?? 0) + 1);
    }
  }
  return records.find(
    (record) =>
      record?.id && !record.deleted && typeof record.instance_id === "string" && countsById.get(record.id) === 1
  );
}

function inspectHiddenWriteDelta(
  result: Awaited<ReturnType<typeof requestCore>>,
  isSameRecord: (record: SyncRecord) => boolean,
  allowlist: readonly string[],
  recordId: string,
  hiddenField: string,
  evidence: readonly Evidence[]
): CaseVerdict | undefined {
  const hiddenBody = asList(result.json);
  if (result.status !== 200 || !Array.isArray(hiddenBody?.data)) {
    return fail(
      `Resuming a valid next_changes_since after a write outside the grant returned ${result.status === 200 ? "a 200 that is not a list page" : result.status}, so the delta that would show a leak could not be read.`,
      evidence
    );
  }
  const extra = outsideGrantFields(hiddenBody.data, allowlist);
  if (extra.length > 0) {
    return projectionDisclosure(extra, evidence);
  }
  if (hiddenBody.data.some(isSameRecord)) {
    return fail(
      `Record '${recordId}' appeared in the delta after a write to '${hiddenField}', a field outside the grant. Its authorized projection did not change.`,
      evidence
    );
  }
  if (hiddenBody.has_more !== false) {
    return inconclusive("The hidden-write delta was not terminal.");
  }
  return undefined;
}

function verifyResumedProjection(
  result: Awaited<ReturnType<typeof requestCore>>,
  isSameRecord: (record: SyncRecord) => boolean,
  allowlist: readonly string[],
  changedField: string,
  expectedValue: string,
  evidence: readonly Evidence[]
): CaseVerdict {
  const visibleBody = asList(result.json);
  if (result.status !== 200 || !Array.isArray(visibleBody?.data)) {
    return fail(
      `Resuming a valid next_changes_since after an authorized write returned ${result.status === 200 ? "a 200 that is not a list page" : result.status}, so the positive control did not deliver the change.`,
      evidence
    );
  }
  const extra = outsideGrantFields(visibleBody.data, allowlist);
  if (extra.length > 0) {
    return projectionDisclosure(extra, evidence);
  }
  const [updated, ...duplicates] = visibleBody.data.filter(isSameRecord);
  if (!updated) {
    return visibleBody.has_more === false
      ? fail(`The terminal delta omitted the expected record after an authorized write to '${changedField}'.`, evidence)
      : inconclusive("The visible-write delta was not terminal.");
  }
  const projection = object(updated.data);
  if (duplicates.length > 0 || !projection || updated.deleted === true) {
    return fail("The visible write did not return one live record with a data projection.", evidence);
  }
  if (projection[changedField] !== expectedValue) {
    return fail("The resumed record did not contain the exact committed value of the granted field.", evidence);
  }
  return visibleBody.has_more === false ? pass(evidence) : inconclusive("The visible-write delta was not terminal.");
}

export const QUERY_SURFACE_CASES: readonly ConformanceCase[] = [
  // --------------------------------------------------------------- RS-10 ---
  // Section 8 "List records": a limit above the maximum is the canonical
  // non-fatal case. The RS returns the bounded page AND a `limit_clamped`
  // warning — not an error, and not a silent truncation. Silent truncation is
  // the defect worth catching: a client asking for 500 and receiving 100 with no
  // signal concludes the stream ended.
  {
    caseId: "RS-10/oversized-limit-clamped-with-warning",
    requirementId: "RS-10",
    assertion:
      "A limit above the maximum returns a bounded page with a limit_clamped warning, not an error and not a silent truncation.",
    async run({ adapter, streams, path }) {
      const got = await grantForFirstStream(adapter, streams);
      if ("need" in got) {
        return notRun(got.need);
      }
      const response = await requestCore(
        adapter.baseUrl,
        path(`/streams/${encodeURIComponent(got.stream.name)}/records`),
        {
          token: got.grant.accessToken,
          query: { limit: "500" },
        }
      );
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(
          `Expected 200 with a clamped page for limit=500, got ${response.status}. Section 8 makes an oversized limit non-fatal: "the RS returns the bounded page and a limit_clamped warning rather than silently dropping the excess or returning an error".`,
          [response.evidence]
        );
      }
      const body = asList(response.json);
      if (!Array.isArray(body?.data)) {
        return fail("The clamped response was a 200 that did not carry a list page with a data array.", [
          response.evidence,
        ]);
      }
      const records = body.data;
      if (records.length > 100) {
        return fail(`A request for limit=500 returned ${records.length} records. Section 8 caps a page at 100.`, [
          response.evidence,
        ]);
      }
      const warnings = body?.meta?.warnings ?? [];
      if (!warnings.some((w) => w.code === "limit_clamped")) {
        return fail(
          `The page was bounded but carried no limit_clamped warning (meta.warnings: ${JSON.stringify(warnings)}). Without it a client cannot distinguish a clamped page from the end of the stream.`,
          [response.evidence]
        );
      }
      return pass([response.evidence]);
    },
  },

  // --------------------------------------------------------------- RS-6 ----
  // Section 8 error table: a malformed or unrecognized cursor is 400
  // `invalid_cursor`. A 500 here is not a cosmetic difference — 5xx tells a
  // client the server is broken and the request should be retried unchanged,
  // which will fail identically forever, where 400 tells it to restart
  // pagination without the cursor.
  {
    caseId: "RS-6/malformed-cursor-rejected",
    requirementId: "RS-6",
    assertion: "A malformed pagination cursor is rejected with 400 invalid_cursor.",
    async run({ adapter, streams, path }) {
      const got = await grantForFirstStream(adapter, streams);
      if ("need" in got) {
        return notRun(got.need);
      }
      const response = await requestCore(
        adapter.baseUrl,
        path(`/streams/${encodeURIComponent(got.stream.name)}/records`),
        {
          token: got.grant.accessToken,
          // Not a token this server could have minted, and not valid base64url
          // of any cursor shape.
          query: { cursor: "pdpp-conformance-not-a-cursor" },
        }
      );
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status === 200) {
        return fail(
          "A malformed cursor was accepted and a page served. Section 8 defines invalid_cursor (400) for a cursor that is malformed or unrecognized; silently ignoring it can return the wrong page.",
          [response.evidence]
        );
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status >= 500) {
        return fail(
          `A malformed cursor produced ${response.status}. Section 8's error table maps it to 400 invalid_cursor. A 5xx tells a client the server failed and the request should be retried unchanged, which will fail identically; a 400 tells it to restart pagination without the cursor.`,
          [response.evidence]
        );
      }
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 400) {
        return fail(`Expected 400 for a malformed cursor, got ${response.status}.`, [response.evidence]);
      }
      const error = errorBody(response);
      if (error?.code !== "invalid_cursor") {
        return fail(`Expected error code invalid_cursor, got ${error?.code ?? "no structured error"}.`, [
          response.evidence,
        ]);
      }
      return pass([response.evidence]);
    },
  },

  // ----------------------------------------------------------------- 8.9-13 ---
  // Core Section 8: "Eligibility for `changes_since` MUST be computed on the
  // grant-authorized projection, not on the unprojected record. Returning a
  // record whose authorized projection is unchanged is a protocol violation
  // because it leaks that hidden fields changed."
  //
  // The leak is not a field value — the returned record carries only authorized
  // fields, so a case comparing the payload against the projection sees nothing
  // wrong. What leaks is the FACT that something the client may not read has
  // changed, which it learns from the record's mere presence in the delta.
  // Repeated over time that is a side channel on the hidden fields' edit
  // history: who changed, and when, without ever being allowed to see what.
  {
    caseId: "RS-7/sync-eligibility-computed-on-the-authorized-projection",
    requirementId: "RS-7",
    appliesWhen: (_adapter, streams) => streams.length === 0 || hasMutableStateStream(streams),
    assertion:
      "A change confined to fields outside the grant's projection does not surface the record in that grant's changes_since delta, while a change inside the projection does.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((s) => s.semantics === "mutable_state");
      if (!stream) {
        return notRun(reason.fixture("seeded-stream:mutable_state", "The adapter seeded no mutable_state stream."));
      }
      if (!adapter.writeRecordField) {
        return notRun(
          reason.control(
            "writeRecordField",
            "The adapter has no writeRecordField hook, so no change can be confined to a single field and the projection/unprojected distinction this clause turns on cannot be constructed."
          )
        );
      }
      // A narrowed grant: at least one field in, at least one field out. With
      // the whole schema granted there is no such thing as an out-of-projection
      // change, and the case would be vacuous.
      //
      // Both fields must be outside the primary key. A write to a key field is
      // not an update to the record — it identifies a different one — so using
      // one as the positive control asks the target to do something incoherent
      // and reads the resulting no-op as a missing delta.
      // Leave sort and consent time unchanged so the write only tests projection.
      const writable = stream.fields.filter(
        (field) =>
          !stream.primaryKey.includes(field) && field !== stream.cursorField && field !== stream.consentTimeField
      );
      const metadata = stream.expectedOwnerMetadata;
      const fieldType = (field: string) => metadata?.schemaFieldTypes?.[field] ?? "string";
      const inProjection = writable.find((field) => fieldType(field) === "string");
      if (!inProjection || writable.length < 2) {
        return notRun(
          reason.fixture(
            "seeded-stream:mutable_state",
            `Stream '${stream.name}' declares fewer than two non-primary-key fields, so no grant can both include and exclude one and the clause has nothing to act on.`
          )
        );
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: [inProjection] }] });
      if (!grant) {
        return notRun(reason.control("issueGrant", `The target issued no narrowed grant over '${stream.name}'.`));
      }
      // The hidden field comes from the complement of the RESOLVED allowlist,
      // not of the request. Schema-required fields are added to every resolved
      // allowlist (Core Section 7), so a field the request left out may be one
      // the grant legitimately covers; a change to it is then rightly in the
      // delta and would be reported as a leak.
      const allowlist = await resolvedFieldAllowlist(adapter, grant, stream.name);
      if (!allowlist) {
        return inconclusive(
          "The resolved field allowlist is not observable (no grant body and no introspection route), so a field outside it cannot be chosen."
        );
      }
      const hidden = writable.filter((field) => !allowlist.includes(field));
      const outOfProjection =
        hidden.find((field) => fieldType(field) === "string") ??
        hidden.find((field) => fieldType(field) === "array" && metadata?.schemaFieldItemTypes?.[field] === "string");
      if (!(outOfProjection && allowlist.includes(inProjection))) {
        return notRun(
          reason.fixture(
            "seeded-stream:mutable_state",
            `The resolved field list (${allowlist.join(", ")}) leaves no suitable writable field pair for the projection controls.`
          )
        );
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);

      const opened = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { changes_since: "beginning" },
      });
      if (isNonDecision(opened.status)) {
        return inconclusive(`HTTP ${opened.status} did not decide this resource-server check.`, [opened.evidence]);
      }
      if (opened.status !== 200) {
        return fail(`Opening a changes_since session on a mutable_state stream returned ${opened.status}.`, [
          opened.evidence,
        ]);
      }
      const openedBody = asList(opened.json);
      if (openedBody?.has_more !== false || !Array.isArray(openedBody.data)) {
        return inconclusive(
          "Requires a complete, terminal opening sync page to select an unambiguous writable record."
        );
      }
      const resumeToken = openedBody.next_changes_since;
      if (typeof resumeToken !== "string" || resumeToken.length === 0) {
        return inconclusive(
          "The terminal page carried no next_changes_since, so no delta can be taken. RS-8 covers that."
        );
      }
      const subject = findUnambiguousWritableRecord(openedBody.data);
      if (!subject?.id) {
        return notRun(
          reason.fixture(
            "disposable-owner-records",
            "The opening sync session returned no live record with an observed instance and unique writable ID."
          )
        );
      }
      const isSameRecord = (item: SyncRecord) => item?.id === subject.id && item.instance_id === subject.instance_id;

      // Write a field the grant does NOT cover. Nothing the client is entitled
      // to see has changed, so the record must not appear.
      const hiddenMarker = `pdpp-conformance-hidden-${Date.now()}`;
      const wroteHidden = await adapter.writeRecordField(
        stream.name,
        subject.id,
        outOfProjection,
        fieldType(outOfProjection) === "array" ? [hiddenMarker] : hiddenMarker
      );
      if (!wroteHidden) {
        return notRun(
          reason.control(
            "writeRecordField",
            `The target could not write field '${outOfProjection}' of record '${subject.id}'.`
          )
        );
      }
      const afterHidden = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { changes_since: resumeToken },
      });
      const evidence = [opened.evidence, afterHidden.evidence];
      const hiddenFinding = inspectHiddenWriteDelta(
        afterHidden,
        isSameRecord,
        allowlist,
        subject.id,
        outOfProjection,
        evidence
      );
      if (hiddenFinding) {
        return hiddenFinding;
      }

      // The positive control, and it is essential: a target that returned an
      // empty delta for every request would satisfy the assertion above while
      // implementing no incremental sync at all. A change INSIDE the projection
      // must surface the record.
      const visibleValue = `pdpp-conformance-visible-${Date.now()}`;
      const wroteVisible = await adapter.writeRecordField(stream.name, subject.id, inProjection, visibleValue);
      if (!wroteVisible) {
        return notRun(
          reason.control(
            "writeRecordField",
            `The target could not write field '${inProjection}', so there is no positive control.`
          )
        );
      }
      const afterVisible = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { changes_since: resumeToken },
      });
      evidence.push(afterVisible.evidence);
      return verifyResumedProjection(afterVisible, isSameRecord, allowlist, inProjection, visibleValue, evidence);
    },
  },

  // ----------------------------------------------------------------- 8.9-14 ---
  // Session anchoring. Core Section 8: "If a `changes_since` response is
  // paginated, all pages in that session MUST be anchored to the same session
  // horizon selected on the first page. New writes arriving after page 1 MUST
  // NOT appear in later pages of that same session; they surface in the next
  // session via the terminal-page `next_changes_since`."
  //
  // The damage from getting this wrong is not a duplicate record — it is a
  // record that is never delivered at all. A write arriving mid-session shows
  // up in a later page of that session, and the terminal page then hands back a
  // horizon at or past it, so the next session skips it too. The client's copy
  // is silently wrong and nothing reports the gap.
  {
    caseId: "RS-7/paginated-sync-session-anchored-to-one-horizon",
    requirementId: "RS-7",
    appliesWhen: (_adapter, streams) => streams.length === 0 || hasMutableStateStream(streams),
    assertion:
      "A write arriving after page 1 of a paginated changes_since session does not appear in later pages of that session, and is delivered by the next session instead.",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the ordered page requests are one session oracle; splitting them would hide which response supplies each checkpoint.
    async run({ adapter, streams, path }) {
      const stream = streams.find((s) => s.semantics === "mutable_state");
      if (!stream) {
        return notRun(reason.fixture("seeded-stream:mutable_state", "The adapter seeded no mutable_state stream."));
      }
      if (!adapter.writeRecordField) {
        return notRun(
          reason.control(
            "writeRecordField",
            "The adapter has no writeRecordField hook, so no write can be made to arrive mid-session and the anchoring rule has nothing to act on."
          )
        );
      }
      if (stream.recordCount < 2) {
        return notRun(
          reason.fixture(
            "seeded-stream:mutable_state",
            `Stream '${stream.name}' seeds ${stream.recordCount} record(s); a session must paginate for this clause to bind, which needs at least two.`
          )
        );
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
      if (!grant) {
        return notRun(reason.control("issueGrant", `The target issued no grant over '${stream.name}'.`));
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const field = stream.fields.find((f) => f !== "id") ?? stream.fields[0];
      if (!field) {
        return notRun(
          reason.fixture("seeded-stream:mutable_state", `Stream '${stream.name}' declares no writable field.`)
        );
      }

      // Page 1 of a sync session, deliberately short so the session paginates.
      const page1 = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { changes_since: "beginning", limit: "1" },
      });
      if (isNonDecision(page1.status)) {
        return inconclusive(`HTTP ${page1.status} did not decide this resource-server check.`, [page1.evidence]);
      }
      if (page1.status !== 200) {
        return fail(`Opening a paginated changes_since session returned ${page1.status}.`, [page1.evidence]);
      }
      const page1Body = asList(page1.json);
      const nextCursor = page1Body?.next_cursor;
      if (page1Body?.has_more !== true || typeof nextCursor !== "string" || nextCursor.length === 0) {
        return inconclusive(
          "The opening sync page was already terminal, so this session never paginates and the anchoring rule does not bind it."
        );
      }
      const onPage1 = new Set((page1Body.data ?? []).map((record) => record.id));

      // Drain the session to its terminal page, recording every record it
      // delivered and the resume token it ends on. The mid-session write goes
      // in BEFORE the last hop, so it is genuinely "after page 1".
      //
      // A single record is written, and the assertion is about where it is
      // allowed to appear: not in this session (its horizon predates the
      // write), and necessarily in the NEXT one (opened from the terminal
      // token). Checking only the first half would pass a server that dropped
      // the write entirely, which is the more damaging failure.
      // The write goes in HERE — after page 1 was served and before any later
      // page is fetched — which is exactly "arriving after page 1". Placing it
      // before the drain loop rather than inside keeps the loop a plain
      // pagination walk.
      //
      // The subject is a record page 1 already delivered, so the only way it
      // can appear again within this session is a re-read clock.
      const [writtenRecordId] = [...onPage1];
      if (writtenRecordId === undefined) {
        return notRun(
          reason.fixture(
            "disposable-owner-records",
            "The opening sync page returned no identifiable record to write to."
          )
        );
      }
      const wrote = await adapter.writeRecordField(
        stream.name,
        writtenRecordId,
        field,
        `pdpp-conformance-midsession-${Date.now()}`
      );
      if (!wrote) {
        return notRun(
          reason.control(
            "writeRecordField",
            `The target could not write field '${field}' of record '${writtenRecordId}'.`
          )
        );
      }

      const evidence = [page1.evidence];
      const drained = await drainSyncSession({
        adapter,
        limit: "1",
        recordsPath,
        token: grant.accessToken,
        cursor: nextCursor,
        changesSince: "beginning",
        evidence,
        checkPage: (page) =>
          page.data?.some(({ id }) => id === writtenRecordId)
            ? `Record '${writtenRecordId}' was delivered on page 1 and then delivered AGAIN in a later page of the same changes_since session, after a write that arrived mid-session. Core Section 8 requires every page to stay on the first page's horizon.`
            : undefined,
      });
      if ("unavailable" in drained) {
        return inconclusive(drained.unavailable, evidence);
      }
      if ("refused" in drained) {
        return fail(drained.refused, evidence);
      }
      if ("fail" in drained) {
        return fail(drained.fail, evidence);
      }
      const { terminalToken } = drained;
      if (typeof terminalToken !== "string" || terminalToken.length === 0) {
        return inconclusive(
          "The session's terminal page carried no next_changes_since, so the next session cannot be opened."
        );
      }

      // The other half: the write must be delivered by the NEXT session. A
      // server that simply lost it would satisfy the assertion above while
      // leaving the client's copy permanently stale.
      const nextSession = await requestCore(adapter.baseUrl, recordsPath, {
        token: grant.accessToken,
        query: { changes_since: terminalToken },
      });
      evidence.push(nextSession.evidence);
      if (isCursorExpired(nextSession) || cannotDecideFromWire(nextSession.status)) {
        return inconclusive(`HTTP ${nextSession.status} did not decide the resumed resource-server check.`, evidence);
      }
      if (nextSession.status !== 200) {
        return fail(`Opening the next changes_since session returned ${nextSession.status}.`, evidence);
      }
      const surfacedNext = (asList(nextSession.json)?.data ?? []).some((record) => record.id === writtenRecordId);
      if (!surfacedNext) {
        return fail(
          `The mid-session write to record '${writtenRecordId}' was correctly withheld from later pages of its own session, but the NEXT session — opened with the terminal page's next_changes_since — did not deliver it either. Core Section 8 says such writes "surface in the next session via the terminal-page next_changes_since". Withholding it from both means the client never receives the change and has no way to discover it is missing.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // ------------------------------------------------------------------ 4.5-1 ---
  // The locked spec requires string-valued primary keys. An independent
  // seeded witness also catches normalization applied to both data and id.
  {
    caseId: "RS-1/compound-primary-key-canonically-encoded",
    requirementId: "RS-1",
    appliesWhen: (_adapter, streams) => streams.length === 0 || streams.some((s) => s.primaryKey.length > 1),
    assertion:
      "A compound primary key is served as a canonical JSON array of original string components and matched after one URL-path decode.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((s) => s.primaryKey.length > 1);
      if (!stream) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "No seeded stream declares a compound primary key, so the array encoding this clause governs has nothing to act on."
          )
        );
      }
      // Core 402/404: components are used exactly as stored, with no normalization. A key derived only from
      // the served record cannot show that, since normalizing both the data and the id would agree.
      if (!stream.expectedCompoundKey) {
        return notRun(
          reason.fixture(
            "expectedCompoundKey",
            `The adapter supplied no independently seeded key components for '${stream.name}', so a served key cannot be compared with the stored originals.`
          )
        );
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
      if (!grant) {
        return notRun(reason.control("issueGrant", `The target issued no grant over '${stream.name}'.`));
      }
      const response = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), {
        token: grant.accessToken,
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(`Reading '${stream.name}' returned ${response.status}.`, [response.evidence]);
      }
      if (!Array.isArray(asList(response.json)?.data)) {
        return fail(`Reading '${stream.name}' ${MALFORMED_PAGE}`, [response.evidence]);
      }
      const expected = JSON.stringify(stream.expectedCompoundKey);
      const found = await findCompoundRecord(
        adapter.baseUrl,
        path(`/streams/${encodeURIComponent(stream.name)}/records`),
        grant.accessToken,
        response,
        stream.primaryKey,
        stream.expectedCompoundKey
      );
      if (found.kind === "unproven") {
        return inconclusive(
          `The listed pages of '${stream.name}' could not be scanned to completion for the seeded compound key.`,
          [response.evidence]
        );
      }
      const { record } = found;
      if (!record?.data) {
        return fail(
          "No listed record carried the seeded compound key as its id, so the stored key components were not served as stored.",
          [response.evidence]
        );
      }
      const components = stream.primaryKey.map((field) => record.data?.[field]);
      if (!components.every((value) => typeof value === "string" && value.length > 0)) {
        return fail("The served compound record lacked a nonempty string in a declared primary-key field.", [
          response.evidence,
        ]);
      }
      if (JSON.stringify(components) !== expected || record.id !== expected) {
        return fail(
          "The compound record id or key data differed from the canonical serialization of the original key components.",
          [response.evidence]
        );
      }
      if (typeof record.instance_id !== "string") {
        return fail("The compound record lacked instance_id for single-record lookup.", [response.evidence]);
      }
      const single = await requestCore(
        adapter.baseUrl,
        path(`/streams/${encodeURIComponent(stream.name)}/records/${encodeURIComponent(expected)}`),
        { token: grant.accessToken, query: { instance_id: record.instance_id } }
      );
      const body = object(single.json);
      return single.status === 200 && body?.id === expected && body.instance_id === record.instance_id
        ? pass([response.evidence, single.evidence])
        : fail("The percent-encoded compound key did not select the same record in single-record readback.", [
            response.evidence,
            single.evidence,
          ]);
    },
  },

  // ------------------------------------------------------------------ 4.3-2 ---
  // Core Section 4 "Cursor expiry": expiring historical version data is a MAY,
  // but a server that DOES expire a cursor "MUST return HTTP 410 Gone with
  // error code `cursor_expired`", and the client "MUST perform a full re-sync".
  //
  // The status code is the whole obligation, and it is load-bearing. A 400
  // reads as a malformed request and invites a retry with a corrected token —
  // which cannot exist, because the token was never malformed, only old. Only
  // the 410 tells the client the one thing it can act on: the baseline is
  // unrecoverable, start over. A client that never learns this silently stops
  // syncing and keeps serving data that drifts further from the source.
  {
    caseId: "RS-7/expired-sync-cursor-reported-as-gone",
    requirementId: "RS-7",
    appliesWhen: (_adapter, streams) => streams.length === 0 || hasMutableStateStream(streams),
    assertion:
      "An expired changes_since cursor is answered with 410 cursor_expired, while a live cursor from the same session still resumes.",
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the expired and live cursor controls must stay adjacent to preserve their shared-session comparison.
    async run({ adapter, streams, path }) {
      const got = await grantForMutableStream(adapter, streams);
      if ("need" in got) {
        return notRun(got.need);
      }
      if (!adapter.expireSyncCursor) {
        return notRun(
          reason.control(
            "expireSyncCursor",
            "The adapter has no expireSyncCursor hook, so no cursor can be aged. Sleeping out a real retention period is not a test, and faking the clock tests the fake — so the target has to be asked to retire a token it issued."
          )
        );
      }
      const recordsPath = path(`/streams/${encodeURIComponent(got.stream.name)}/records`);

      // Advance the stream before opening the session this case will expire.
      //
      // Cases share one target by design (see runCases), so this one must not
      // retire a cursor another case is still holding. A sync token names a
      // position in the stream's history, and two sessions opened with nothing
      // in between name the SAME position — so expiring "this case's token"
      // would expire the identical token any later case obtains. Found exactly
      // that way: the tombstone case began failing with "Resuming a sync from a
      // valid next_changes_since returned 410".
      //
      // Writing first moves the position, so the token opened below is this
      // case's alone. A target that cannot write reads Not verified rather than
      // damaging the rest of the run.
      const writable = got.stream.fields.find((f) => !got.stream.primaryKey.includes(f));
      if (!(adapter.writeRecordField && writable)) {
        return notRun(
          reason.control(
            "writeRecordField",
            "This case needs writeRecordField and a non-primary-key field, so it can open a sync session at a position no other case shares. Without that, expiring its cursor would retire the identical token a later case obtains, and this case would corrupt the run rather than test it."
          )
        );
      }
      const opening = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { changes_since: "beginning" },
      });
      const unreadable = unreadablePage(opening, "Opening a changes_since session");
      if (unreadable) {
        return fail(unreadable, [opening.evidence]);
      }
      const seed = asList(opening.json)?.data?.find((r) => typeof r.id === "string" && !r.deleted)?.id;
      if (seed === undefined) {
        return notRun(
          reason.fixture(
            "disposable-owner-records",
            "The opening sync session returned no record to advance the stream with."
          )
        );
      }
      const advanced = await adapter.writeRecordField(
        got.stream.name,
        seed,
        writable,
        `pdpp-conformance-expiry-${Date.now()}`
      );
      if (!advanced) {
        return notRun(
          reason.control(
            "writeRecordField",
            `The target could not write field '${writable}', so this case cannot isolate its own cursor.`
          )
        );
      }

      const opened = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { changes_since: "beginning" },
      });
      if (isNonDecision(opened.status)) {
        return inconclusive(`HTTP ${opened.status} did not decide this resource-server check.`, [opened.evidence]);
      }
      if (opened.status !== 200) {
        return fail(`Opening a changes_since session returned ${opened.status}.`, [opened.evidence]);
      }
      const openedBody = asList(opened.json);
      if (openedBody?.has_more === true) {
        return suiteError("The opening sync page was not terminal, and this case does not page to the end.");
      }
      const resumeToken = openedBody?.next_changes_since;
      if (typeof resumeToken !== "string" || resumeToken.length === 0) {
        return inconclusive(
          "The terminal page carried no next_changes_since, so there is no cursor to expire. RS-8 covers that."
        );
      }

      // The positive control FIRST, while the token is still live. Without it,
      // a target that refused every changes_since request would satisfy the
      // negative below while implementing no resumption at all.
      const live = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { changes_since: resumeToken },
      });
      // A control passes only on a decoded list page: a 200 with a malformed body is not a resumed
      // session, and a later 410 could not then be attributed to expiry.
      if (isNonDecision(live.status)) {
        return inconclusive(`HTTP ${live.status} did not decide this resource-server check.`, [live.evidence]);
      }
      if (live.status !== 200 || !isSyncList(asList(live.json))) {
        return fail(
          live.status === 200
            ? "Resuming with a freshly issued cursor returned 200 but not a list page with data and has_more, so the session was not resumed and a later 410 could not be attributed to expiry."
            : `Resuming with a freshly issued cursor returned ${live.status}. Core Section 8 has a valid next_changes_since resume the session, so a refusal here means a later 410 could not be attributed to expiry.`,
          [opened.evidence, live.evidence]
        );
      }

      const expired = await adapter.expireSyncCursor(got.stream.name, resumeToken);
      if (!expired) {
        return inconclusive(
          "This deployment does not expire sync cursors. Core makes expiry a MAY, so declining to retire historical version data is conforming and there is no obligation to observe."
        );
      }
      const response = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { changes_since: resumeToken },
      });
      const evidence = [opened.evidence, live.evidence, response.evidence];

      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      const expiration =
        response.status === 410 && errorBody(response)?.code === "cursor_expired"
          ? pass(evidence)
          : fail(
              `The expired changes_since token returned HTTP ${response.status} and ${errorBody(response)?.code ?? "no structured error"} instead of 410 cursor_expired.`,
              evidence
            );
      const byRecord = { "8.L2226c": expiration };
      if (expiration.outcome === "fail") {
        return { ...expiration, byRecord };
      }

      // Leave the stream past the position that was just retired.
      //
      // A sync token names a position in the stream's history, so a later case
      // opening a session while the stream sits where it does now would be
      // handed the very token this case expired — and would see a 410 it has no
      // way to explain. Advancing once restores a usable position for everyone
      // after us. Cases share one target by design (runCases), and a case that
      // retires a cursor owes the run this cleanup.
      await adapter.writeRecordField(got.stream.name, seed, writable, `pdpp-conformance-expiry-done-${Date.now()}`);
      return { ...expiration, byRecord };
    },
  },

  // ---------------------------------------------------------------- RS-8 ---
  // Section 9 RS item 8: the terminal page of every `changes_since` response
  // carries `next_changes_since`. Without it a client has no way to resume and
  // must full-resync every session, which is the cost incremental sync exists to
  // avoid.
  {
    caseId: "RS-8/terminal-page-carries-next-changes-since",
    requirementId: "RS-8",
    assertion:
      "The terminal page of a changes_since response carries next_changes_since so the next session can resume.",
    async run({ adapter, streams, path }) {
      const got = await grantForFirstStream(adapter, streams);
      if ("need" in got) {
        return notRun(got.need);
      }
      const recordsPath = path(`/streams/${encodeURIComponent(got.stream.name)}/records`);
      const token = got.grant.accessToken;
      const response = await requestCore(adapter.baseUrl, recordsPath, {
        token,
        query: { changes_since: "beginning" },
      });
      const evidence = [response.evidence];
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(
          `Core requires changes_since on every stream, but the beginning request returned ${response.status}.`,
          [response.evidence]
        );
      }
      const body = asList(response.json);
      if (!isSyncList(body)) {
        return fail("The synchronization response did not carry a list with data and has_more.", evidence);
      }
      let terminalToken = body.next_changes_since;
      if (body.has_more) {
        if (!body.next_cursor) {
          return fail("A non-terminal synchronization page did not carry next_cursor.", evidence);
        }
        const drained = await drainSyncSession({
          adapter,
          recordsPath,
          token,
          cursor: body.next_cursor,
          changesSince: "beginning",
          evidence,
        });
        if ("unavailable" in drained) {
          return inconclusive(drained.unavailable, evidence);
        }
        if ("refused" in drained) {
          return fail(drained.refused, evidence);
        }
        if ("fail" in drained) {
          return fail(drained.fail, evidence);
        }
        ({ terminalToken } = drained);
      }
      if (!isPresentToken(terminalToken)) {
        return fail(
          "The terminal page of a changes_since response carried no next_changes_since. Section 9 RS item 8 requires it on every terminal page; without it a client cannot resume and must full-resync each session.",
          evidence
        );
      }
      return pass(evidence);
    },
  },
  {
    caseId: "RS-8/no-sync-token-before-terminal-page",
    requirementId: "RS-8",
    assertion: "Every non-terminal page in a complete synchronization walk omits next_changes_since.",
    run: checkCheckpointPlacement,
  },
  {
    caseId: "RS-7/beginning-sync-returns-known-visible-records",
    requirementId: "RS-7",
    assertion: "A completed beginning synchronization returns every independently known visible record for the grant.",
    run: checkRecordEnumeration,
  },

  // ---------------------------------------------------------------- RS-6 ---
  // Section 8 "Stable sort" (clause 8.9-11): "Page cursors are direction-bound:
  // a client MUST follow a `next_cursor` with the same `order` value that
  // produced it. ... Resource servers MUST reject order-mismatched page cursors
  // as `invalid_cursor`."
  //
  // Distinct from RS-6/malformed-cursor-rejected, which sends a string no
  // server could have minted. This cursor is entirely valid — the server issued
  // it moments earlier — and only the direction it is replayed under is wrong.
  // A server that validates cursor SYNTAX passes that case and fails this one.
  //
  // The defect is silent and it corrupts the client's data, not its error
  // handling. A cursor encodes a position in `(cursor_field, primary_key)`
  // order; reading it under the opposite direction walks away from the records
  // between that position and the end the client already consumed. Those
  // records are never returned and never reported missing, so a client that
  // flips `order` mid-pagination — the exact mistake this clause exists to make
  // impossible — silently syncs a partial stream and has no way to detect it.
  {
    caseId: "RS-6/order-mismatched-cursor-rejected",
    requirementId: "RS-6",
    assertion:
      "A valid page cursor replayed with the opposite order value is rejected with 400 invalid_cursor, while the same cursor under its original order still pages.",
    async run({ adapter, streams, path }) {
      const got = await grantForFirstStream(adapter, streams);
      if ("need" in got) {
        return notRun(got.need);
      }
      const recordsPath = path(`/streams/${encodeURIComponent(got.stream.name)}/records`);

      // Page once under an EXPLICIT order, so the direction the cursor was
      // produced under is a fact of the request rather than a server default
      // this case would be assuming.
      const first = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { limit: "1", order: "desc" },
      });
      if (isNonDecision(first.status)) {
        return inconclusive(`HTTP ${first.status} did not decide this resource-server check.`, [first.evidence]);
      }
      if (first.status !== 200) {
        return fail(`Paging a granted stream with order=desc returned ${first.status}.`, [first.evidence]);
      }
      if (!Array.isArray(asList(first.json)?.data)) {
        return fail(`Paging a granted stream with order=desc ${MALFORMED_PAGE}`, [first.evidence]);
      }
      const cursor = asList(first.json)?.next_cursor;
      if (typeof cursor !== "string" || cursor.length === 0) {
        return notRun(
          reason.fixture(
            "disposable-owner-records",
            "The seeded stream is too short to produce a page cursor, so there is no valid cursor to replay under the opposite order."
          )
        );
      }

      // Positive control FIRST: the same cursor under the order that produced
      // it must still page. Without this, a server that rejects every cursor —
      // or every request carrying `order` — satisfies the assertion below while
      // being unable to paginate at all.
      const sameOrder = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { limit: "1", order: "desc", cursor },
      });
      if (isNonDecision(sameOrder.status)) {
        return inconclusive(`HTTP ${sameOrder.status} did not decide this resource-server check.`, [
          sameOrder.evidence,
        ]);
      }
      if (sameOrder.status !== 200) {
        return fail(
          `A cursor replayed under the same order value that produced it was refused (${sameOrder.status}). Section 8 binds a cursor to its direction, not against it: following next_cursor with an unchanged order is the ordinary pagination path.`,
          [first.evidence, sameOrder.evidence]
        );
      }
      // A 200 is not yet a page: the control passes only on a decoded list envelope and, where the
      // fixture seeded a second record, on a record the first page did not serve.
      const continued = asList(sameOrder.json);
      const firstIds = new Set(listIds(first.json));
      const continuedIds = listIds(sameOrder.json);
      if (
        !(Array.isArray(continued?.data) && typeof continued.has_more === "boolean") ||
        (got.stream.recordCount >= 2 && !continuedIds.some((id) => !firstIds.has(id)))
      ) {
        return fail(
          "A cursor replayed under the same order value that produced it returned 200 but not the next page of the seeded stream (a list envelope carrying a record the first page did not serve). The ordinary pagination control did not hold, so a refusal of the flipped order cannot be attributed to the order binding.",
          [first.evidence, sameOrder.evidence]
        );
      }

      const flipped = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { limit: "1", order: "asc", cursor },
      });
      if (isNonDecision(flipped.status)) {
        return inconclusive(`HTTP ${flipped.status} did not decide this resource-server check.`, [flipped.evidence]);
      }
      if (flipped.status === 200) {
        return fail(
          "A page cursor produced under order=desc was accepted when replayed with order=asc. Section 8 requires resource servers to reject order-mismatched page cursors as invalid_cursor: a cursor encodes a position in the (cursor_field, primary_key) ordering, so reading it under the opposite direction skips every record between that position and the end the client already consumed — silently, with has_more and next_cursor still looking well-formed.",
          [first.evidence, flipped.evidence]
        );
      }
      if (isNonDecision(flipped.status)) {
        return inconclusive(`HTTP ${flipped.status} did not decide this resource-server check.`, [flipped.evidence]);
      }
      if (flipped.status !== 400) {
        return fail(
          `Expected 400 invalid_cursor for an order-mismatched cursor, got ${flipped.status}. A 5xx tells a client the server failed and the request should be retried unchanged; a 400 invalid_cursor tells it to restart pagination without the cursor, which is the recovery Section 8 specifies.`,
          [first.evidence, flipped.evidence]
        );
      }
      const error = errorBody(flipped);
      if (error?.code !== "invalid_cursor") {
        return fail(
          `The order-mismatched cursor was refused with 400 but classified as "${error?.code ?? "no structured error"}" rather than invalid_cursor. Section 8 names that code as the signal to restart pagination; a client cannot recover from a refusal it cannot classify.`,
          [first.evidence, flipped.evidence]
        );
      }
      return pass([first.evidence, sameOrder.evidence, flipped.evidence]);
    },
  },

  // ---------------------------------------------------------------- CL-3 ---
  // Section 9 Client item 3 tells a CLIENT that cursor and changes_since are
  // distinct token spaces. The server-side obligation this case checks is the
  // one that makes that rule enforceable: a server that accepts a page cursor
  // where a sync cursor belongs silently returns the wrong records, and the
  // client's mistake never surfaces.
  {
    caseId: "RS-6/cursor-not-accepted-as-changes-since",
    requirementId: "RS-6",
    assertion:
      "A page cursor presented as changes_since is rejected rather than silently accepted (distinct token spaces).",
    async run({ adapter, streams, path }) {
      const got = await grantForFirstStream(adapter, streams);
      if ("need" in got) {
        return notRun(got.need);
      }
      const recordsPath = path(`/streams/${encodeURIComponent(got.stream.name)}/records`);

      // Obtain a real page cursor, if the stream is long enough to produce one.
      const first = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { limit: "1" },
      });
      if (isNonDecision(first.status)) {
        return inconclusive(`HTTP ${first.status} did not decide this resource-server check.`, [first.evidence]);
      }
      if (first.status !== 200) {
        return fail(`Reading a granted stream at limit 1 returned ${first.status}.`, [first.evidence]);
      }
      if (!Array.isArray(asList(first.json)?.data)) {
        return fail(`Reading a granted stream at limit 1 ${MALFORMED_PAGE}`, [first.evidence]);
      }
      const pageCursor = asList(first.json)?.next_cursor;
      if (typeof pageCursor !== "string" || pageCursor.length === 0) {
        return notRun(
          reason.fixture(
            "disposable-owner-records",
            "The seeded stream is too short to produce a page cursor, so the two token spaces cannot be confused in this run."
          )
        );
      }

      const response = await requestCore(adapter.baseUrl, recordsPath, {
        token: got.grant.accessToken,
        query: { changes_since: pageCursor },
      });
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 400 || errorBody(response)?.code !== "invalid_cursor") {
        return fail(
          `A page cursor used as changes_since must return 400 invalid_cursor, got ${response.status} ${errorBody(response)?.code ?? ""}.`,
          [first.evidence, response.evidence]
        );
      }
      return pass([first.evidence, response.evidence]);
    },
  },

  // ---------------------------------------------------------------- RS-1 ---
  // Section 8 "Get a single record". Listed under RS-1 because item 1 is the
  // requirement to implement the endpoint set; this case checks the member that
  // the list-records cases never reach.
  {
    caseId: "RS-1/single-record-read",
    requirementId: "RS-1",
    assertion:
      "GET /streams/{stream}/records/{id} returns the record a list response advertised, and 404 for an unknown id.",
    async run({ adapter, streams, path }) {
      const got = await grantForFirstStream(adapter, streams);
      if ("need" in got) {
        return notRun(got.need);
      }
      const base = path(`/streams/${encodeURIComponent(got.stream.name)}/records`);

      const list = await requestCore(adapter.baseUrl, base, {
        token: got.grant.accessToken,
        query: { limit: "1" },
      });
      if (isNonDecision(list.status)) {
        return inconclusive(`HTTP ${list.status} did not decide this resource-server check.`, [list.evidence]);
      }
      if (list.status !== 200) {
        return fail(`Reading a granted stream at limit 1 returned ${list.status}.`, [list.evidence]);
      }
      if (!Array.isArray(asList(list.json)?.data)) {
        return fail(`Reading a granted stream at limit 1 ${MALFORMED_PAGE}`, [list.evidence]);
      }
      const [record] = asList(list.json)?.data ?? [];
      if (!record?.id) {
        return notRun(
          reason.fixture("disposable-owner-records", "The seeded stream returned no record to fetch by id.")
        );
      }

      if (typeof record.instance_id !== "string" || record.instance_id.length === 0) {
        return fail("The listed record has no instance_id to identify it for a single-record read.", [list.evidence]);
      }
      const query = { instance_id: record.instance_id };
      const single = await requestCore(adapter.baseUrl, `${base}/${encodeURIComponent(record.id)}`, {
        token: got.grant.accessToken,
        query,
      });
      if (isNonDecision(single.status)) {
        return inconclusive(`HTTP ${single.status} did not decide this resource-server check.`, [single.evidence]);
      }
      if (single.status !== 200) {
        return fail(
          `A record the list endpoint returned (id ${record.id}) could not be fetched individually: got ${single.status}.`,
          [list.evidence, single.evidence]
        );
      }

      const item = single.json as
        | { id?: unknown; instance_id?: unknown; object?: unknown; stream?: unknown; data?: unknown }
        | undefined;
      if (
        item?.object !== "record" ||
        item.id !== record.id ||
        item.instance_id !== record.instance_id ||
        item.stream !== got.stream.name ||
        !isDeepStrictEqual(item.data, record.data)
      ) {
        return fail("The single-record response did not carry the requested record and instance identity.", [
          list.evidence,
          single.evidence,
        ]);
      }
      const missingId =
        got.stream.primaryKey.length > 1
          ? JSON.stringify(got.stream.primaryKey.map((_, index) => `missing-${index}`))
          : "pdpp-conformance-no-such-record";
      const missing = await requestCore(adapter.baseUrl, `${base}/${encodeURIComponent(missingId)}`, {
        token: got.grant.accessToken,
        query,
      });
      if (isNonDecision(missing.status)) {
        return inconclusive(`HTTP ${missing.status} did not decide this resource-server check.`, [missing.evidence]);
      }
      // The probe id is a guess. Only a scan of the instance shows it is really unknown, and only a 200 can
      // hide a held id behind a wrong answer; any other non-404 status is wrong whether or not the id is held.
      if (missing.status !== 404 && missing.status !== 200) {
        return fail(
          `An unknown record id returned ${missing.status}; Section 8's error table maps a missing record to 404 not_found.`,
          [single.evidence, missing.evidence]
        );
      }
      const absent = await idAbsentFromInstance(
        adapter.baseUrl,
        base,
        got.grant.accessToken,
        record.instance_id,
        missingId
      );
      if (absent === "present") {
        return notRun(
          reason.fixture(
            "disposable-owner-records",
            "The probe id for the unknown-record check exists in the seeded stream."
          )
        );
      }
      if (absent === "unproven") {
        return inconclusive(
          `The probe id returned ${missing.status}, and the stream could not be scanned to show it absent.`,
          [single.evidence, missing.evidence]
        );
      }
      if (missing.status !== 404 || errorBody(missing)?.code !== "not_found") {
        return fail(
          `An unknown record id returned ${missing.status}; Section 8's error table maps a missing record to 404 not_found.`,
          [single.evidence, missing.evidence]
        );
      }
      return pass([list.evidence, single.evidence, missing.evidence]);
    },
  },

  // ---------------------------------------------------------------- RS-2 ---
  // Time-constraint enforcement, the one grant dimension the existing RS-2 cases
  // do not exercise. A grant frozen to a window must not return records outside
  // it, and the RS may not re-derive the window from anything current.
  {
    caseId: "RS-2/time-constraint-enforced",
    requirementId: "RS-2",
    assertion: "Records outside a grant's frozen time_constraint are not returned.",
    async run({ adapter, streams, path }) {
      const stream = streams.find((entry) => entry.consentTimeField && entry.consentTimeFieldFormat);
      const field = stream?.consentTimeField;
      const format = stream?.consentTimeFieldFormat;
      if (!(stream && field && format)) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "No seeded stream declares a consent_time_field with a known temporal format."
          )
        );
      }
      // Core 1508: a record without a valid frozen-field value fails the filter, but nothing requires the
      // result to disclose that field. The bound can only be read off records when the grant discloses it.
      if (!stream.fields.includes(field)) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            `The seeded ${stream.name} field list omits ${field}, so a bounded result cannot be checked against the frozen bound.`
          )
        );
      }
      const requested = { streams: [{ name: stream.name, fields: [...stream.fields] }] };
      const control = await adapter.issueGrant(requested);
      if (!control) {
        return notRun(reason.control("issueGrant", "No comparable unrestricted grant could be arranged."));
      }
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const before = await requestCore(adapter.baseUrl, recordsPath, { token: control.accessToken });
      const visible = asList(before.json)?.data ?? [];
      if (before.status !== 200) {
        return inconclusive(`The unrestricted read returned ${before.status}.`);
      }
      // The exclusive bound is one a visible record sits on, so the unrestricted
      // read shows a record before it and a record at or after it. A fixed
      // bound earlier than every seeded record would leave the bounded read
      // empty, and a server that always answered an empty page would pass.
      const times = visible.flatMap((record) => {
        const value = record.data?.[field];
        return typeof value === "string" && compareConsentTimes(value, value, format) === 0 ? [value] : [];
      });
      const bound = times.find((candidate) =>
        times.some((other) => {
          const order = compareConsentTimes(other, candidate, format);
          return order !== undefined && order < 0;
        })
      );
      if (bound === undefined) {
        return notRun(
          reason.fixture(
            "disposable-consent-time-pair",
            `The seeded ${stream.name} records show no two distinct ${field} values, so no exclusive time bound has a visible record before it and one at or after it.`
          )
        );
      }

      const timeConstraint = { field, to: bound };
      const grant = await adapter.issueGrant({ ...requested, timeConstraint });
      if (!grant) {
        return notRun(
          reason.control("issueGrant", "The target could not issue a grant with the requested frozen time constraint.")
        );
      }
      if (!(await observedFrozenWindow(adapter, grant, stream.name, format, timeConstraint))) {
        return inconclusive(
          "Issued grant or active introspection did not confirm the requested frozen field, type and time bounds."
        );
      }
      const response = await requestCore(adapter.baseUrl, recordsPath, { token: grant.accessToken });
      const evidence = [before.evidence, response.evidence];
      if (isNonDecision(response.status)) {
        return inconclusive(`HTTP ${response.status} did not decide this resource-server check.`, [response.evidence]);
      }
      if (response.status !== 200) {
        return fail(`A time-constrained grant did not permit reading its stream: got ${response.status}.`, evidence);
      }
      const records = asList(response.json)?.data;
      if (!Array.isArray(records)) {
        return fail("The bounded response did not carry a records array.", evidence);
      }
      if (
        records.some((record) => {
          const order = compareConsentTimes(record.data?.[field], bound, format);
          return order === undefined || order >= 0;
        })
      ) {
        return fail(`A record was returned with no valid ${field} before the exclusive bound ${bound}.`, evidence);
      }
      if (records.length === 0) {
        // A record before the bound is visible to the unrestricted read, so the window is not empty.
        return asList(response.json)?.has_more === true
          ? inconclusive(
              "The bounded first page was empty but declared more pages; its window was not read to the end."
            )
          : fail(
              `The bounded read returned no record, though a record with ${field} before the exclusive bound ${bound} is visible to an unrestricted read.`,
              evidence
            );
      }
      return pass(evidence);
    },
  },

  // ----------------------------------------------------------------- RS-7 ---
  // Section 9 RS item 7 and Core Section 4 "Tombstones": when a record is deleted
  // from a `mutable_state` stream, an incremental sync whose cursor predates the
  // deletion MUST carry a tombstone for it.
  //
  // This is the requirement that makes incremental sync safe to build on. Without
  // it, deletion is invisible to a syncing client: the record simply stops
  // appearing in changes, so a client that mirrors the stream keeps serving data
  // the owner deleted, indefinitely and with no way to notice. "Absent from the
  // next page" and "deleted" are indistinguishable without an explicit signal.
  //
  // The oracle is the full round trip — sync to a terminal page, delete, resume
  // from the stored token — because only that ordering proves the tombstone is
  // reported to a cursor that predates the deletion.
  {
    caseId: "RS-7/deletion-surfaces-as-a-tombstone",
    requirementId: "RS-7",
    assertion:
      "When the owner resumes sync, a record deleted after the owner received the cursor appears as a tombstone.",
    async run(context) {
      const { adapter } = context;
      const armed = await armTombstone(context);
      if ("outcome" in armed) {
        return armed;
      }
      const { deleted, owner, syncQuery, recordsPath, resumeToken, victimId, victimInstanceId } = armed;
      const victim = { id: victimId };
      // 3. Resume from the cursor that predates the deletion.
      const resumed = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...syncQuery, changes_since: resumeToken },
      });
      if (isNonDecision(resumed.status)) {
        return inconclusive(`HTTP ${resumed.status} did not decide this resource-server check.`, [resumed.evidence]);
      }
      if (resumed.status !== 200) {
        return fail(`Resuming a sync from a valid next_changes_since returned ${resumed.status}.`, [resumed.evidence]);
      }
      const tombstone = asList(resumed.json)?.data?.find(
        (record) => record.id === victim.id && record.instance_id === victimInstanceId
      );
      if (!tombstone) {
        return fail(
          `The record "${victim.id}" was deleted after the cursor was issued, but resuming that cursor did not report it at all. Section 9 RS item 7 requires a tombstone: without one, deletion is invisible to a syncing client, which keeps serving data the owner deleted because "absent from this page" and "deleted" look identical.`,
          [deleted, resumed.evidence]
        );
      }
      if (tombstone.deleted !== true) {
        return fail(
          `The deleted record "${victim.id}" reappeared in the incremental sync without deleted: true, so a client reads it as a live record rather than a removal.`,
          [resumed.evidence]
        );
      }
      // Core Section 4: a tombstone carries no `data`. Returning the record's
      // contents alongside the deletion marker leaks exactly what deletion was
      // meant to withdraw.
      if (tombstone.data !== undefined) {
        return fail(
          `The tombstone for "${victim.id}" carried a data field. Core Section 4 specifies no data on tombstones: a deletion notice that still contains the record hands back the content the owner deleted.`,
          [resumed.evidence]
        );
      }
      return (await judgeRecordGone(context, armed, [deleted, resumed.evidence])) ?? pass([deleted, resumed.evidence]);
    },
  },

  // Owner timestamps and removal reason belong to the envelope. The same sparse
  // fields are present at the start and when the owner resumes the session.
  {
    caseId: "RS-7/tombstone-envelope-survives-sparse-fields",
    requirementId: "RS-7",
    assertion: "An owner tombstone retains its identity, removal reason and timestamps under a sparse sync projection.",
    async run(context) {
      const { adapter } = context;
      const armed = await armTombstone(context, true);
      if ("outcome" in armed) {
        const missing = notRun(
          reason.fixture(
            "disposable-owner-records",
            "A live disposable record at an initial owner horizon and an observed DELETE."
          )
        );
        return armed.byRecord ? armed : sparseTombstoneResult(armed, missing, missing);
      }
      const { deleted, owner, syncQuery, recordsPath, resumeToken, stream, victimId, victimInstanceId } = armed;
      const deletion = pass([deleted]);
      const missing = (detail: string, exchanges: readonly Evidence[] = []) => {
        const unavailable = inconclusive(detail, exchanges);
        return sparseTombstoneResult(unavailable, unavailable, deletion);
      };
      let resumed: PdppResponse;
      try {
        resumed = await requestCore(adapter.baseUrl, recordsPath, {
          token: owner,
          query: { ...syncQuery, changes_since: resumeToken },
        });
      } catch (error) {
        if (isStop(error)) {
          return missing(error.message, stopEvidence(error));
        }
        throw error;
      }
      const evidence = [deleted, resumed.evidence];
      if (cannotDecideFromWire(resumed.status) || isCursorExpired(resumed)) {
        return missing("The resumed owner horizon returned no visibility decision.", [resumed.evidence]);
      }
      if (resumed.status !== 200) {
        return sparseTombstoneResult(
          fail(`Resuming the sparse owner sync returned ${resumed.status}.`, evidence),
          inconclusive("A decoded resumed owner page to observe whether the known record left visibility.", evidence),
          deletion
        );
      }
      const decoded = object(resumed.json);
      const records = decoded?.object === "list" ? rows(resumed.json) : undefined;
      const tombstone = records?.find(
        (record) =>
          record.object === "record" &&
          record.id === victimId &&
          record.instance_id === victimInstanceId &&
          record.stream === stream.name &&
          record.deleted === true
      );
      if (!tombstone) {
        if (!records || decoded?.has_more !== false) {
          return missing("A complete decoded resumed owner page without the known tombstone.", [resumed.evidence]);
        }
        const absent = fail("The complete sparse owner delta did not emit a tombstone for the known record.", evidence);
        return sparseTombstoneResult(absent, absent, deletion);
      }
      const emitted = pass(evidence);
      const envelope =
        tombstone.removal === "deleted" &&
        isConsentTimeValue(tombstone.deleted_at, "date-time") &&
        isConsentTimeValue(tombstone.emitted_at, "date-time") &&
        !Object.hasOwn(tombstone, "data")
          ? pass(evidence)
          : fail("The owner tombstone lost its deletion reason or timestamps, or returned record data.", evidence);
      return sparseTombstoneResult(envelope, emitted, deletion);
    },
  },

  // --------------------------------------------------------------- RS-1 ----
  // Owner sparse reads use the schema-required fields of the current declaration.
  //
  // The required set comes from the adapter's own record of what it declared
  // (`expectedOwnerMetadata.schemaRequired`), never from the metadata endpoint
  // under test. The unrestricted read is the control: only a required field the
  // record actually carries can be missing from the sparse read.
  {
    caseId: "RS-1/owner-sparse-fields-keep-required-fields",
    requirementId: "RS-1",
    appliesWhen: (adapter) => adapter.capabilities.ownerTokens,
    assertion:
      "An owner-token list read narrowed with fields= still includes the schema-required fields the record carries.",
    async run({ adapter, streams, path }) {
      const owner = await adapter.ownerToken();
      if (!owner) {
        return notRun(reason.control("ownerToken", "The target issues no owner token."));
      }
      const stream = streams.find((s) => {
        const required = s.expectedOwnerMetadata?.schemaRequired ?? [];
        return required.length > 0 && s.fields.some((field) => !required.includes(field)) && s.recordCount > 0;
      });
      const required = stream?.expectedOwnerMetadata?.schemaRequired;
      if (!(stream && required)) {
        return notRun(
          reason.fixture(
            "seeded-streams",
            "No seeded stream declares schemaRequired alongside a non-required field and a record, so there is nothing a sparse read could wrongly drop."
          )
        );
      }
      const narrow = stream.fields.find((field) => !required.includes(field));
      const ownerQuery = adapter.ownerReadParams ? { ...adapter.ownerReadParams } : {};
      const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const baseline = await requestCore(adapter.baseUrl, recordsPath, { token: owner, query: { ...ownerQuery } });
      const sparse = await requestCore(adapter.baseUrl, recordsPath, {
        token: owner,
        query: { ...ownerQuery, fields: narrow },
      });
      const evidence = [baseline.evidence, sparse.evidence];
      if (baseline.status !== 200 || sparse.status !== 200) {
        return fail(
          `Owner list reads returned ${baseline.status} (unrestricted) and ${sparse.status} (fields=${narrow}); both must be 200.`,
          evidence
        );
      }
      // A 200 that is no list is a failed control read, not a record that lacks the required field.
      if (!(Array.isArray(asList(baseline.json)?.data) && Array.isArray(asList(sparse.json)?.data))) {
        return fail(
          `The owner list reads returned 200 but not both a decoded list envelope (unrestricted: ${Array.isArray(asList(baseline.json)?.data)}, fields=${narrow}: ${Array.isArray(asList(sparse.json)?.data)}), so the required-field control was not observed.`,
          evidence
        );
      }
      const control = asList(baseline.json)?.data?.find((record) => record.data !== undefined);
      const sameRecord = asList(sparse.json)?.data?.find(
        (record) => record.id === control?.id && record.instance_id === control?.instance_id
      );
      const carried = required.filter((field) => control?.data && field in control.data);
      if (!control || carried.length === 0) {
        return inconclusive("The unrestricted owner read returned no record carrying a schema-required field.");
      }
      if (!sameRecord?.data) {
        return fail(`The sparse read did not return record "${control.id}" with data.`, evidence);
      }
      const dropped = carried.filter((field) => !(field in (sameRecord.data as Record<string, unknown>)));
      if (dropped.length > 0) {
        return fail(
          `With fields=${narrow} the owner read dropped schema-required field(s) ${dropped.join(", ")} from record "${control.id}". Core Section 8: "Schema-required fields are always included."`,
          evidence
        );
      }
      return pass(evidence);
    },
  },

  // --------------------------------------------------------------- RS-10 ---
  // Clause 8.9-7: unsupported query shapes MUST be rejected with 400. A `limit`
  // that is not a plain integer is one. An assessed implementation coerced
  // them: `abc` and `-1` fell back to the default page size, `1.5` and `1junk`
  // became 1 -- each answering a question the client did not ask. Not asserted:
  // `limit=0`, which the spec text leaves undefined. The over-max clamp
  // (RS-10/oversized-limit-clamped-with-warning) is a different, documented
  // behaviour and is unchanged.
  {
    caseId: "RS-10/malformed-limit-rejected",
    requirementId: "RS-10",
    assertion: "A limit that is not an integer (abc, -1, 1.5, 1junk) is rejected with 400, not coerced.",
    async run({ adapter, streams, path }) {
      const got = await grantForFirstStream(adapter, streams);
      if ("need" in got) {
        return notRun(got.need);
      }
      const recordsPath = path(`/streams/${encodeURIComponent(got.stream.name)}/records`);
      const evidence: Evidence[] = [];
      const wrong: string[] = [];
      const missing: string[] = [];
      for (const limit of ["abc", "-1", "1.5", "1junk"]) {
        // biome-ignore lint/performance/noAwaitInLoops: four probes, kept sequential so evidence stays ordered.
        const response = await requestCore(adapter.baseUrl, recordsPath, {
          token: got.grant.accessToken,
          query: { limit },
        });
        evidence.push(response.evidence);
        if (cannotDecideFromWire(response.status)) {
          missing.push(`limit=${limit} -> ${response.status}`);
        } else if (response.status !== 400) {
          wrong.push(`limit=${limit} -> ${response.status}`);
        }
      }
      if (wrong.length > 0) {
        return fail(
          `Core Section 8 requires unsupported query shapes to be rejected with HTTP 400, but: ${wrong.join("; ")}.`,
          evidence
        );
      }
      return missing.length > 0
        ? inconclusive(`No deciding malformed-limit response for: ${missing.join("; ")}.`, evidence)
        : pass(evidence);
    },
  },
];

function recordsStraddlingWindow(
  records: readonly Record<string, unknown>[],
  field: string,
  format: ConsentTimeFormat
) {
  const timed = records
    .flatMap((row) => {
      const value = object(row.data)?.[field];
      if (!(typeof row.id === "string" && typeof row.instance_id === "string" && isConsentTimeValue(value, format))) {
        return [];
      }
      return [{ id: row.id, instance: row.instance_id, value }];
    })
    .sort((left, right) => compareConsentTimes(left.value, right.value, format) ?? 0);
  const [outside] = timed;
  if (!outside) {
    return;
  }
  const inside = timed.find((row) => {
    const order = compareConsentTimes(row.value, outside.value, format);
    return row.instance === outside.instance && row.id !== outside.id && order !== undefined && order > 0;
  });
  return inside ? { outside, inside } : undefined;
}

function windowTombstoneResult(
  verdict: CaseVerdict,
  deletion: CaseVerdict,
  presence: CaseVerdict,
  omission: CaseVerdict,
  shape: CaseVerdict
): CaseVerdict {
  return {
    ...verdict,
    byRecord: { "4.4-4": presence, "4.4-5": omission, "8.14-1": deletion, "RS-20c": shape },
  };
}

function judgeWindowTombstones(
  delta: Awaited<ReturnType<typeof requestCore>>,
  expected: { readonly id: string; readonly instance_id: string },
  outsideId: string,
  evidence: Evidence[],
  deletion: CaseVerdict
): CaseVerdict {
  evidence.push(delta.evidence);
  const changed = rows(delta.json);
  if (isNonDecision(delta.status) || delta.status !== 200 || !changed || object(delta.json)?.has_more !== false) {
    const unknown = inconclusive("A terminal changes list after the two deletions", [delta.evidence]);
    const overall = isNonDecision(delta.status)
      ? unknown
      : fail("Resuming from the valid checkpoint did not return a terminal changes list.", evidence);
    return windowTombstoneResult(overall, deletion, unknown, unknown, unknown);
  }

  // An emitted tombstone and its exact client shape are different observations (Core 313, 325–337).
  const tombstones = changed.filter(
    (row) => row.id === expected.id && row.instance_id === expected.instance_id && row.deleted === true
  );
  const presence =
    tombstones.length > 0
      ? pass(evidence)
      : fail("The previously visible deletion did not produce a tombstone.", evidence);
  const omission = changed.some(
    (row) => row.id === outsideId && row.instance_id === expected.instance_id && row.deleted === true
  )
    ? fail("A record that was never visible produced a tombstone.", evidence)
    : pass(evidence);
  const closed = (row: Record<string, unknown>) =>
    Object.keys(row).length === Object.keys(expected).length &&
    Object.entries(expected).every(([key, value]) => row[key] === value);
  let shape: CaseVerdict;
  if (tombstones.length === 0) {
    shape = notRun(
      reason.fixture("disposable-owner-records", "An emitted client tombstone whose shape can be checked"),
      evidence
    );
  } else {
    shape = tombstones.every(closed)
      ? pass(evidence)
      : fail("An emitted client tombstone was not in the closed client shape.", evidence);
  }

  let overall = pass(evidence);
  if (changed.some((row) => row.id === outsideId)) {
    overall = fail("The deletion of a never-visible record appeared in the client delta.", evidence);
  } else if (
    changed.filter((row) => row.id === expected.id).length !== 1 ||
    tombstones.length !== 1 ||
    shape.outcome !== "pass"
  ) {
    overall = fail(
      "The previously visible record did not appear exactly once in the closed client tombstone shape.",
      evidence
    );
  }
  return windowTombstoneResult(overall, deletion, presence, omission, shape);
}

/** Run destructive fixture cases after the read-only and pagination controls. */
export const SYNC_VISIBILITY_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
    requirementId: "RS-21",
    assertion:
      "A valid client sync checkpoint resumes under its original grant, fields, order and stream, and fails with invalid_cursor under another grant, fieldset, order or stream.",
    run: clientSyncCheckpointContext,
  },
  {
    caseId: "RS-20/time-window-tombstones-only-for-visible-records",
    requirementId: "RS-20",
    assertion:
      "Deleting one record inside a client's time window and one outside it yields only the visible record's exact client tombstone.",
    async run({ adapter, streams, path }) {
      const stream = streams.find(
        (entry) =>
          entry.consentTimeField && entry.consentTimeFieldFormat && (entry.disposableOwnerRecords?.length ?? 0) >= 2
      );
      const field = stream?.consentTimeField;
      const format = stream?.consentTimeFieldFormat;
      const owner = await adapter.ownerToken();
      const disposable = stream?.disposableOwnerRecords;
      if (!(stream && field && format && owner && disposable)) {
        return notRun(
          reason.control(
            "seed",
            "Requires an owner token and two independently provisioned disposableOwnerRecords with a known consent-time format."
          )
        );
      }
      const endpoint = path(`/streams/${encodeURIComponent(stream.name)}/records`);
      const ownerQuery = adapter.ownerReadParams ?? {};
      const inventory = await requestCore(adapter.baseUrl, endpoint, {
        token: owner,
        query: { ...ownerQuery, limit: "100" },
      });
      if (inventory.status !== 200 || object(inventory.json)?.has_more !== false) {
        return notRun(
          reason.fixture(
            "disposable-owner-records",
            "The owner control could not read the complete disposable stream on one page."
          )
        );
      }
      const seededRows = rows(inventory.json)?.filter((row) =>
        disposable.some((record) => row.id === record.id && row.instance_id === record.instanceId)
      );
      const pair = recordsStraddlingWindow(seededRows ?? [], field, format);
      if (!pair) {
        return notRun(
          reason.fixture(
            "disposable-owner-records",
            "Requires two records in one instance with different valid consent-time values."
          )
        );
      }
      const { outside, inside } = pair;
      const timeConstraint = { field, from: inside.value };
      const grant = await adapter.issueGrant({
        streams: [{ name: stream.name, fields: stream.fields }],
        timeConstraint,
      });
      if (!grant) {
        return notRun(
          reason.control(
            "issueGrant",
            "The adapter could not issue a disposable grant starting between the two seeded record times."
          )
        );
      }
      if (!(await observedFrozenWindow(adapter, grant, stream.name, format, timeConstraint))) {
        return inconclusive(
          "Issued grant or active introspection did not confirm the requested frozen field, type and time bounds."
        );
      }
      const read = (changesSince: string) =>
        requestCore(adapter.baseUrl, endpoint, {
          token: grant.accessToken,
          query: { changes_since: changesSince, limit: "100" },
        });
      const opened = await read("beginning");
      const evidence = [inventory.evidence, opened.evidence];
      const baseline = object(opened.json);
      const checkpoint = baseline?.next_changes_since;
      if (isNonDecision(opened.status)) {
        return inconclusive(`HTTP ${opened.status} did not decide this resource-server check.`, [opened.evidence]);
      }
      if (opened.status !== 200) {
        const stopped = fail(
          `Opening a changes_since session on the time-bounded grant returned ${opened.status}.`,
          evidence
        );
        const unobserved = notRun(
          reason.fixture("owner-delete-and-client-checkpoint", "An opening client checkpoint and two owner deletions"),
          evidence
        );
        return windowTombstoneResult(stopped, unobserved, unobserved, unobserved, unobserved);
      }
      const initial = rows(opened.json) ?? [];
      // A disclosed outside record is an observed failure whatever else the opening page lacks.
      if (initial.some((row) => row.id === outside.id)) {
        const stopped = fail("The exclusive outside record was already disclosed before deletion.", evidence);
        const unobserved = inconclusive(
          "Deletion and a resumed session after a correctly bounded initial read",
          evidence
        );
        return windowTombstoneResult(stopped, unobserved, unobserved, unobserved, unobserved);
      }
      if (baseline?.has_more !== false || typeof checkpoint !== "string") {
        return inconclusive("The opening client session did not produce a terminal checkpoint.");
      }
      const visible = initial.find((row) => row.id === inside.id && row.deleted !== true);
      if (!visible || typeof visible.instance_id !== "string") {
        return inconclusive("The time-bounded grant did not expose the in-window control record.");
      }
      const deleteEvidence: Evidence[] = [];
      for (const row of [outside, inside]) {
        // biome-ignore lint/performance/noAwaitInLoops: both owner deletions must finish before resuming the client session.
        const erased = await requestCore(adapter.baseUrl, `${endpoint}/${encodeURIComponent(row.id)}`, {
          method: "DELETE",
          token: owner,
          query: { ...ownerQuery, instance_id: row.instance },
        });
        evidence.push(erased.evidence);
        deleteEvidence.push(erased.evidence);
        const refusedDelete = judgeOwnerDelete(erased, `disposable record ${row.id}`, deleteEvidence);
        if (refusedDelete) {
          const unobserved = inconclusive("Successful owner deletions before the resumed client session", evidence);
          return windowTombstoneResult(refusedDelete, refusedDelete, unobserved, unobserved, unobserved);
        }
      }
      const expected = {
        deleted: true,
        id: inside.id,
        instance_id: visible.instance_id,
        object: "record",
        stream: stream.name,
      };
      const delta = await read(checkpoint);
      return judgeWindowTombstones(delta, expected, outside.id, evidence, pass(deleteEvidence));
    },
  },
];
