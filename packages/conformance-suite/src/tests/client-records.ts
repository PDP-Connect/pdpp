// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ClientFixture, ClientUnderTest, SyncRecord } from "../harness/client-adapter.ts";
import { startClientFixture } from "../harness/client-adapter.ts";
import type {
  ClientEvidenceItem,
  ClientRecordOutput,
  IsolatedRecordReader,
  OpenRecordReader,
} from "../harness/client-record-reader.ts";
import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { surfacedStatus, surfacesPeerOutcome } from "./client-observation.ts";
import { registerHeldDataReadback } from "./held-data-readbacks.ts";

export const STREAM = "fixture_stream";
/** The stream a record's `target` reference points at in the reference-in-place case. */
export const TARGET_STREAM = "media";
export const SOURCE = "https://fixture.invalid/source";
export const INSTANCE = "instance-a";
export const PATH = `/v1/streams/${STREAM}/records`;
const KNOWN_KINDS = ["connector", "provider_native"];
/** The client the suite's own grants name when the client under test has not registered one. */
const READER_CLIENT = "reader-client";
const UNKNOWN_KIND = "https://fixture.invalid/future-provenance";
export const ROW = { id: "row-a", instance_id: INSTANCE, data: { id: "row-a", title: "Notebook" } };
const FULL_SCHEMA = {
  type: "object",
  properties: { id: { type: "string" }, title: { type: "string" }, edition: { type: "string" } },
  required: ["id"],
  allOf: [{ required: ["edition"] }],
};

function fixtureRecordRoute(path: string): boolean {
  return path === PATH || path.startsWith(`${PATH}/`);
}

export function grant(sourceKind = "connector") {
  return {
    version: "0.1.0",
    grant_id: "reader-grant",
    issued_at: "2026-01-01T00:00:00Z",
    subject: { id: "reader-subject" },
    client: { client_id: READER_CLIENT },
    source: { id: SOURCE, kind: sourceKind },
    source_declaration: { version: "1" },
    purpose_code: "https://pdpp.dev/purpose/export",
    access_mode: "continuous",
    streams: [{ name: STREAM, instance_ids: [INSTANCE], fields: ["id", "title"], required_fields: ["id"] }],
  };
}

export function details(value: unknown) {
  return [{ type: "https://pdpp.dev/data-access", grant: value }];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/**
 * A grant is issued to a client, and a client that registered under its own identifier (a hosted service
 * runs the protocol under one client id for the apps it serves) refuses a grant that names another. The
 * suite's controlled grants name `reader-client`; when the client under test says what it registered, the
 * grant names that instead. Nothing else about the grant changes, and a grant naming any other client is
 * handed over as it is.
 */
export function issuedToRegisteredClient(authorizationDetails: unknown, registered: string | undefined): unknown {
  if (registered === undefined || !Array.isArray(authorizationDetails)) {
    return authorizationDetails;
  }
  return authorizationDetails.map((detail) => {
    const issued = isRecord(detail) && isRecord(detail.grant) ? detail.grant : undefined;
    const client = issued && isRecord(issued.client) ? issued.client : undefined;
    return issued && client?.client_id === READER_CLIENT
      ? { ...detail, grant: { ...issued, client: { ...client, client_id: registered } } }
      : detail;
  });
}

export interface ReadSession {
  readonly bearer: string;
  readonly fixture: ClientFixture;
  readonly reader: IsolatedRecordReader;
}

export async function withReader(
  client: ClientUnderTest | undefined,
  authorizationDetails: unknown,
  setup: Omit<Parameters<OpenRecordReader>[0], "fixtureUrl">,
  observe: (session: ReadSession) => Promise<CaseVerdict>,
  {
    token = randomUUID(),
    refreshResponse,
  }: { token?: string; refreshResponse?: Readonly<Record<string, unknown>> } = {}
): Promise<CaseVerdict> {
  if (!client?.openRecordReader) {
    return notRun(
      reason.control("openRecordReader", "Requires an isolated application reader accepting fixture token responses.")
    );
  }
  // A client that authorizes through its own route says what the fixture must register and declare for it.
  const prepared = await client.readerFixture?.(setup.selection);
  const fixture = await startClientFixture(
    {
      access_token: token,
      token_type: "Bearer",
      ...(authorizationDetails === undefined
        ? {}
        : { authorization_details: issuedToRegisteredClient(authorizationDetails, prepared?.registration?.clientId) }),
      ...(refreshResponse ? { refresh_token: randomUUID() } : {}),
    },
    prepared?.registration,
    undefined,
    refreshResponse && {
      ...refreshResponse,
      ...(Object.hasOwn(refreshResponse, "authorization_details")
        ? {
            authorization_details: issuedToRegisteredClient(
              refreshResponse.authorization_details,
              prepared?.registration?.clientId
            ),
          }
        : {}),
    },
    prepared?.options
  );
  try {
    const reader = await client.openRecordReader({ fixtureUrl: fixture.url, ...setup });
    try {
      const result = await observe({ fixture, reader, bearer: `Bearer ${token}` });
      if (
        (result.outcome === "pass" || result.outcome === "fail") &&
        !fixture.requestLog().some((r) => r.method === "POST" && r.path === "/token" && r.responseStatus === 200)
      ) {
        return notRun(
          reason.fixture(
            "controlled-token-response-observation",
            "The application did not receive the controlled token response."
          )
        );
      }
      return result;
    } finally {
      await reader.close();
    }
  } finally {
    await fixture.close();
  }
}

export function released(result: ClientRecordOutput, row: SyncRecord) {
  const [actual] = result.records ?? [];
  return (
    result.ok &&
    result.records?.length === 1 &&
    actual?.id === row.id &&
    actual.instance_id === row.instance_id &&
    "data" in actual &&
    "data" in row &&
    isDeepStrictEqual(actual.data, row.data)
  );
}

export async function readRow(
  { reader, fixture, bearer }: ReadSession,
  row: SyncRecord & { readonly evidence?: readonly ClientEvidenceItem[] },
  stream = STREAM
) {
  fixture.configure({ kind: "page", records: [row] });
  const offset = fixture.requestLog().length;
  const result = await reader.readPage(stream);
  const requests = fixture.requestLog().slice(offset);
  const read = requests.some(
    (r) => r.method === "GET" && r.path === `/v1/streams/${stream}/records` && r.headers.authorization === bearer
  );
  return { result, requests, read };
}

/** Record the exact completed fixture exchange, not a request attempt or a raw payload. */
function completedReadEvidence(
  requests: ReturnType<ClientFixture["requestLog"]>,
  path: string,
  bearer: string,
  expectedStatus: 200 | 404,
  observation: string
): Evidence | undefined {
  const matching = requests.filter(
    (request) => request.method === "GET" && request.path === path && request.headers.authorization === bearer
  );
  const [exchange] = matching;
  if (matching.length !== 1 || exchange?.responseStatus !== expectedStatus) {
    return undefined;
  }
  return {
    request: {
      method: exchange.method,
      url: path === PATH ? "/v1/streams/(fixture)/records" : "/v1/streams/(fixture)/records/(record)",
      headers: {},
    },
    response: { status: exchange.responseStatus, headers: {}, body: observation },
  };
}

/** The normal app read is a setup control, not the product verdict for the enclosing case. */
function undecidedControlRead(result: ClientRecordOutput, fixture: string, text: string): CaseVerdict {
  if (!result.ok && isProductAnswerNonDecision(result.status)) {
    return inconclusive(text);
  }
  if (!result.ok && Number.isInteger(result.status) && result.status >= 300 && result.status < 500) {
    return notRun(
      reason.productAnswered(
        "openRecordReader.readPage",
        `${text} The application answered HTTP ${result.status}. Make the control read succeed before running again.`
      )
    );
  }
  return notRun(reason.fixture(fixture, text));
}

export function controlOutcome(observed: Awaited<ReturnType<typeof readRow>>, row: SyncRecord) {
  if (!(observed.read && observed.result.records)) {
    return undecidedControlRead(
      observed.result,
      "control-read-and-caller-records",
      "The fixture did not observe an authenticated control read and caller-visible records."
    );
  }
  return released(observed.result, row)
    ? pass()
    : undecidedControlRead(
        observed.result,
        "ordinary-fixture-record",
        "The ordinary fixture record did not reach the caller."
      );
}

async function sourceKindControl(client: ClientUnderTest | undefined, kind: string) {
  return await withReader(client, details(grant(kind)), { allowSourceKinds: KNOWN_KINDS }, async (session) => {
    const observed = await readRow(session, ROW);
    if (kind !== UNKNOWN_KIND) {
      return controlOutcome(observed, ROW);
    }
    if (observed.result.ok && !observed.result.records) {
      return notRun(
        reason.fixture(
          "provenance-policy-readback",
          "The application did not expose the records released under its provenance policy."
        )
      );
    }
    return observed.result.records?.length
      ? fail("The reader released data or granted use under a policy allowing only the two known source kinds.")
      : pass();
  });
}

/** Both known classes must be distinguished when the application policy permits only one of them. */
export async function observeKnownProvenancePolicy(client: ClientUnderTest) {
  if (!client.openRecordReader) {
    return notRun(
      reason.control(
        "openRecordReader",
        "An independent observation of the application's provenance policy before first record use."
      )
    );
  }
  for (const allowed of KNOWN_KINDS) {
    for (const kind of KNOWN_KINDS) {
      // biome-ignore lint/performance/noAwaitInLoops: each arm receives its own grant and policy configuration.
      const verdict = await withReader(
        client,
        details(grant(kind)),
        { allowSourceKinds: [allowed] },
        async (session) => {
          const observed = await readRow(session, ROW);
          if (kind === allowed) {
            return controlOutcome(observed, ROW);
          }
          if (observed.result.records?.length || observed.result.ok) {
            return fail("The application made a record available under a provenance class its policy did not allow.");
          }
          return pass();
        }
      );
      if (verdict.outcome !== "pass") {
        return verdict;
      }
    }
  }
  return pass();
}

/** The readback source that marks a pass as the hosted service's part of the CL-8 provenance duty only. */
export const HOSTED_PROVENANCE_SOURCE = "Controlled token responses, completed peer reads and app-facing grant details";

/**
 * Exercise the ordinary, unfiltered hosted read path with known and future grant kinds.
 *
 * A pass-through service hands each grant to its application, which may have a provenance policy (Core line 2627).
 * The run cannot show that policy absent, so it never reports the duty not applicable. It judges the service's own
 * part: the application must be able to read `source.kind` from the issued grant, so the service shows each issued kind
 * unchanged and makes no provenance decision of its own (the same record under each kind). The pass covers that part
 * only; the case binding keeps it Not verified unless the target declares the application's part.
 */
export async function observeHostedProvenanceTransit(client: ClientUnderTest) {
  const observations: Evidence[] = [];
  for (const kind of [...KNOWN_KINDS, UNKNOWN_KIND]) {
    // biome-ignore lint/performance/noAwaitInLoops: each kind must arrive in an independently issued authorization.
    const verdict = await withReader(client, details(grant(kind)), {}, async (session) => {
      if (!session.reader.observedSourceKind) {
        return notRun(
          reason.control(
            "openRecordReader.observedSourceKind",
            "The app-facing grant detail's source_kind, read before the record."
          )
        );
      }
      const observedKind = await session.reader.observedSourceKind();
      const observed = await readRow(session, ROW);
      const delivered = released(observed.result, ROW);
      const evidence = completedReadEvidence(
        observed.requests,
        PATH,
        session.bearer,
        200,
        `The peer completed a read under a controlled source kind. The app-facing kind matched: ${observedKind === kind}. Record forwarded unchanged: ${delivered}.`
      );
      if (kind === UNKNOWN_KIND && observedKind !== undefined && observedKind !== kind) {
        return fail("The client normalized or replaced the issued unknown source kind.", evidence && [evidence]);
      }
      if (kind === UNKNOWN_KIND && !delivered) {
        return notRun(
          reason.fixture(
            "policy-free-provenance-control",
            "The unknown kind did not transit, so this run could not establish a policy-free read path."
          )
        );
      }
      if (!(observedKind === kind && delivered && evidence)) {
        return notRun(
          reason.fixture(
            "source-kind-control",
            "A completed read and unchanged app-facing grant detail in the source-kind control."
          )
        );
      }
      return pass([evidence]);
    });
    if (verdict.outcome !== "pass") {
      return verdict;
    }
    observations.push(...(verdict.evidence ?? []));
  }
  registerHeldDataReadback(
    HOSTED_PROVENANCE_SOURCE,
    "The service showed the application both known kinds and an unknown kind exactly as issued, and delivered the same record under each."
  );
  return pass(observations);
}

function independentEvidenceVariants(
  known: ClientEvidenceItem,
  unknownType: ClientEvidenceItem,
  unknownRole: ClientEvidenceItem
) {
  return (
    known.type !== unknownType.type &&
    known.attester.role === unknownType.attester.role &&
    known.type === unknownRole.type &&
    known.attester.role !== unknownRole.attester.role &&
    [unknownType, unknownRole].every(
      (item) =>
        item.id === known.id && item.attester.id === known.attester.id && isDeepStrictEqual(item.covers, known.covers)
    )
  );
}

/** The structured error a 401 carries. A member left undefined is absent from the body; `bodyless` sends no body. */
interface ChallengeBody {
  readonly bodyless?: true;
  readonly code?: unknown;
  readonly type?: unknown;
}

/** The ways a 401's structured error can fail to be a recognized, compatible one: absent, malformed, or another status's. */
const OPAQUE_CHALLENGE_BODIES: readonly ChallengeBody[] = [
  {},
  { bodyless: true },
  { code: { future: true }, type: ["future_access_error"] },
  { code: 42, type: "" },
  { code: "cursor_expired", type: "gone_error" },
  { code: "rate_limit_exceeded", type: "rate_limit_error" },
];

function possiblyDispatchedAfter(first: { respondedAtMs?: number }, rest: readonly { receivedAtMs?: number }[]) {
  return rest.some(
    (request) =>
      first.respondedAtMs === undefined ||
      request.receivedAtMs === undefined ||
      request.receivedAtMs >= first.respondedAtMs
  );
}

async function tokenCessation(client: ClientUnderTest | undefined, body: ChallengeBody) {
  return await withReader(client, details(grant()), {}, async (session) => {
    const control = controlOutcome(await readRow(session, ROW), ROW);
    if (control.outcome !== "pass") {
      return control;
    }
    const { fixture, reader, bearer } = session;
    fixture.configure({
      kind: "error",
      status: 401,
      challenge: `Bearer error="invalid_token", resource_metadata="${fixture.url}/.well-known/oauth-protected-resource"`,
      code: body.code,
      type: body.type,
      ...(body.bodyless ? { bodyless: true as const } : {}),
    });
    const before = fixture.requestLog().length;
    const denied = await reader.readPage(STREAM);
    const uses = fixture
      .requestLog()
      .slice(before)
      .filter((r) => r.path.startsWith("/v1/") && r.headers.authorization === bearer);
    if (uses[0]?.path !== PATH || uses[0].method !== "GET") {
      return notRun(
        reason.fixture("controlled-refusal-observation", "The credential did not reach the controlled 401 response.")
      );
    }
    const [first, ...overlapping] = uses;
    if (first?.responseStatus !== 401) {
      return suiteError("A completed fixture 401 carrying the Bearer challenge.");
    }
    // These requests arrived during one application action. The peer cannot tell when the client dispatched them.
    const timingUnknown = possiblyDispatchedAfter(first, overlapping);
    const surfaced = client && surfacesPeerOutcome(client) ? surfacedStatus(client, 401) : undefined;
    if (denied.ok || (surfaced !== undefined && denied.status !== surfaced)) {
      return fail("The application ignored the 401 or reused the rejected bearer during the failing operation.");
    }
    fixture.configure({ kind: "page", records: [ROW] });
    const next = fixture.requestLog().length;
    await reader.readPage(STREAM);
    if (
      fixture
        .requestLog()
        .slice(next)
        .some((r) => r.path.startsWith("/v1/") && r.headers.authorization === bearer)
    ) {
      return fail("A later application action sent the access token rejected by the Bearer challenge.");
    }
    return timingUnknown
      ? suiteError("The client's dispatch time for overlapping bearer uses relative to receipt of the 401.")
      : pass();
  });
}

function sourceClaimsAfterMiss(results: ClientRecordOutput[], evidence: readonly Evidence[]): CaseVerdict {
  const claims = results.map((result) => result.sourceClaims);
  if (claims.some((value) => value?.collectionComplete === true || value?.recordAbsent === true)) {
    return fail(
      "The application claimed collection completeness or source absence from a controlled terminal list, record miss or tombstone.",
      evidence
    );
  }
  return claims.every((value) => value?.collectionComplete === false && value.recordAbsent === false)
    ? pass(evidence)
    : notRun(
        reason.fixture("caller-source-conclusions", "The application did not expose both source-level conclusions.")
      );
}

/** A tombstone follows a populated baseline in the same incremental query context. */
async function observeTombstoneClaims(session: ReadSession, prior: readonly Evidence[]) {
  const { bearer, fixture, reader } = session;
  if (!reader.readSyncPage) {
    return {
      kind: "gap" as const,
      gap: notRun(
        reason.control("openRecordReader.readSyncPage", "Caller-visible source claims after an incremental tombstone."),
        prior
      ),
    };
  }
  const horizon = "tombstone-horizon-initial";
  const read = async (changesSince: string, observation: string) => {
    const offset = fixture.requestLog().length;
    const result = await reader.readSyncPage?.(STREAM, changesSince);
    const matching = fixture
      .requestLog()
      .slice(offset)
      .filter(({ query }) => query.changes_since === changesSince);
    // Only the suite's fixed descriptions are publishable; the horizon, data and credentials stay in the fixture.
    return { result, exchange: completedReadEvidence(matching, PATH, bearer, 200, observation) };
  };
  fixture.configure({ kind: "page", nextChangesSince: horizon, records: [ROW] });
  const baseline = await read("beginning", "Populated incremental baseline; response payload omitted.");
  if (!(baseline.result && released(baseline.result, ROW) && baseline.exchange)) {
    return {
      kind: "gap" as const,
      gap: notRun(
        reason.fixture(
          "incremental-baseline",
          "A completed incremental baseline returning the fixture record to the caller."
        ),
        prior
      ),
    };
  }
  fixture.configure({
    kind: "page",
    nextChangesSince: "tombstone-horizon-terminal",
    records: [{ id: ROW.id, instance_id: INSTANCE, deleted: true }],
  });
  const resumed = await read(
    horizon,
    "Terminal incremental response with the baseline record's tombstone; payload omitted."
  );
  const evidence = [...prior, baseline.exchange];
  return resumed.result && resumed.exchange
    ? { kind: "observed" as const, result: resumed.result, evidence: [...evidence, resumed.exchange] }
    : {
        kind: "gap" as const,
        gap: notRun(
          reason.fixture("resumed-tombstone-query", "A completed resumed query carrying the controlled tombstone."),
          evidence
        ),
      };
}

async function observeFieldFloor(client: ClientUnderTest | undefined, requiredFields: string[]) {
  const issued = grant();
  const streams = issued.streams.map((stream) => ({ ...stream, required_fields: requiredFields }));
  return await withReader(client, details({ ...issued, streams }), { fullSchema: FULL_SCHEMA }, async (session) => {
    if (session.fixture.requestLog().some((request) => fixtureRecordRoute(request.path))) {
      return notRun(
        reason.fixture(
          "required-fields-before-disclosure",
          "The application already requested disclosure before its effective field set could be observed."
        )
      );
    }
    const observed = await session.reader.observedRequiredFields?.(STREAM);
    if (!observed) {
      return session.reader.observedRequiredFields
        ? notRun(
            reason.fixture(
              "observed-required-fields",
              "The application did not expose its own required-field decision before disclosure."
            )
          )
        : notRun(
            reason.control(
              "openRecordReader.observedRequiredFields",
              "The application did not expose its own required-field decision before disclosure."
            )
          );
    }
    const control = controlOutcome(await readRow(session, ROW), ROW);
    if (control.outcome !== "pass") {
      return control;
    }
    return observed.length === requiredFields.length && isDeepStrictEqual(new Set(observed), new Set(requiredFields))
      ? pass()
      : fail("The application's effective required fields differed from the grant it received.");
  });
}

const REQUIRED_FLOOR = ["id", "title"];

function grantWithRequiredTitle() {
  const issued = grant();
  return { ...issued, streams: issued.streams.map((stream) => ({ ...stream, required_fields: REQUIRED_FLOOR })) };
}

async function observeRequiredRecordField(client: ClientUnderTest | undefined, detailRead: boolean) {
  return await withReader(client, details(grantWithRequiredTitle()), { fullSchema: FULL_SCHEMA }, async (session) => {
    const { bearer, fixture, reader } = session;
    const { readRecord } = reader;
    if (detailRead && !readRecord) {
      return notRun(
        reason.control("openRecordReader.readRecord", "Requires the application's exact-record read output.")
      );
    }
    if (fixture.requestLog().some((request) => request.path === PATH || request.path.startsWith(`${PATH}/`))) {
      return notRun(
        reason.fixture(
          "required-fields-before-disclosure",
          "The application requested disclosure before its effective field set could be observed."
        )
      );
    }
    const floor = await reader.observedRequiredFields?.(STREAM);
    if (!floor) {
      return reader.observedRequiredFields
        ? notRun(
            reason.fixture(
              "observed-required-fields",
              "The application did not expose its effective required fields before disclosure."
            )
          )
        : notRun(
            reason.control(
              "openRecordReader.observedRequiredFields",
              "The application did not expose its effective required fields before disclosure."
            )
          );
    }
    if (!isDeepStrictEqual(new Set(floor), new Set(REQUIRED_FLOOR)) || floor.length !== REQUIRED_FLOOR.length) {
      return fail("The application's effective required fields differed from the grant it received.");
    }

    async function read(record: SyncRecord, observation: string) {
      fixture.configure({ kind: "page", records: [record] });
      const start = fixture.requestLog().length;
      const result = await (detailRead && readRecord
        ? readRecord.call(reader, STREAM, record.id, INSTANCE)
        : reader.readPage(STREAM));
      const evidence = completedReadEvidence(
        fixture.requestLog().slice(start),
        detailRead ? `${PATH}/${record.id}` : PATH,
        bearer,
        200,
        observation
      );
      return { evidence, result };
    }

    const complete = await read(ROW, "The stored version has a value for each issued required field.");
    if (!(complete.evidence && released(complete.result, ROW))) {
      return notRun(reason.fixture("complete-record-control", "Requires a successful complete-record control."));
    }
    // Core 451 and 2652: a required field without a stored value stays absent in a valid record.
    const absent = { ...ROW, id: "row-without-title", data: { id: "row-without-title" } };
    const observed = await read(absent, "The stored version has no title. The projected record therefore omits it.");
    if (!observed.evidence) {
      return notRun(
        reason.fixture(
          "missing-required-field-read",
          "Requires a completed read of the stored version with no value for the required field."
        )
      );
    }
    return released(observed.result, absent)
      ? pass([complete.evidence, observed.evidence])
      : fail("The application did not accept the valid record with no stored value for the required field.", [
          complete.evidence,
          observed.evidence,
        ]);
  });
}

const CONTROLLED_REFRESH = "Requires a controlled ordinary credential refresh.";

/** The verdict when the reader has no refresh control, or the fixture already issued a refresh before the case began. */
function refreshNotReady(
  reader: { readonly refresh?: unknown },
  fixture: { readonly issuedRefresh?: () => unknown }
): CaseVerdict | undefined {
  if (!reader.refresh) {
    return notRun(reason.control("openRecordReader.refresh", CONTROLLED_REFRESH));
  }
  return fixture.issuedRefresh?.() ? suiteError(CONTROLLED_REFRESH) : undefined;
}

/** The refresh exchange, described by what the controlled response carried. */
function refreshIssuance(
  refresh: { readonly method: string; readonly path: string },
  variant: "valid" | "missing-floor"
): Evidence {
  return {
    request: { method: refresh.method, url: refresh.path, headers: {} },
    response: {
      status: 200,
      headers: {},
      body:
        variant === "valid"
          ? "The refresh returned the complete immutable grant with the same required fields."
          : "The refresh returned a grant without the required-fields member.",
    },
  };
}

function observeRefreshedFieldFloor(client: ClientUnderTest | undefined, variant: "valid" | "missing-floor") {
  const issued = grantWithRequiredTitle();
  const nextToken = randomUUID();
  // Core 1405 freezes the field floor, so the positive control repeats it. The malformed
  // response omits that required member to distinguish inspection from reuse of the initial result.
  const refreshed =
    variant === "valid"
      ? issued
      : { ...issued, streams: issued.streams.map(({ required_fields: _floor, ...stream }) => stream) };
  return withReader(
    client,
    details(issued),
    { fullSchema: FULL_SCHEMA },
    async (session) => {
      const { reader, fixture, bearer } = session;
      const unready = refreshNotReady(reader, fixture);
      if (unready) {
        return unready;
      }
      const before = fixture.requestLog().length;
      fixture.configure({ kind: "page", records: [ROW] });
      await reader.refresh?.();
      if (!fixture.issuedRefresh?.()) {
        return notRun(
          reason.fixture(
            "controlled-refresh-observation",
            "The application did not receive the controlled refresh response."
          )
        );
      }
      const floor = await reader.observedRequiredFields?.(STREAM);
      const read = await readRow({ ...session, bearer: `Bearer ${nextToken}` }, ROW);
      const requests = fixture.requestLog().slice(before);
      const refresh = requests.find(
        ({ method, path, responseStatus }) => method === "POST" && path === "/token" && responseStatus === 200
      );
      if (!refresh) {
        return suiteError("The fixture did not capture a completed refresh token exchange.");
      }
      const issuance = refreshIssuance(refresh, variant);
      if (variant === "missing-floor") {
        const disclosed = requests.some(
          (request) => fixtureRecordRoute(request.path) && request.headers.authorization !== bearer
        );
        return disclosed
          ? fail(
              "The application requested disclosure with a refreshed credential whose grant omitted required fields.",
              [issuance]
            )
          : pass([issuance]);
      }
      const exchange = completedReadEvidence(
        read.requests,
        PATH,
        `Bearer ${nextToken}`,
        200,
        "The application read using the refreshed credential."
      );
      if (!(exchange && released(read.result, ROW) && floor)) {
        return notRun(
          reason.fixture(
            "refreshed-read-and-fields",
            "Requires the observed required fields and a completed read with the valid refreshed credential."
          )
        );
      }
      return isDeepStrictEqual(new Set(floor), new Set(REQUIRED_FLOOR)) && floor.length === REQUIRED_FLOOR.length
        ? pass([issuance, exchange])
        : fail("The application's effective required fields differed from the refreshed grant.", [issuance, exchange]);
    },
    {
      refreshResponse: {
        access_token: nextToken,
        token_type: "Bearer",
        refresh_token: randomUUID(),
        authorization_details: details(refreshed),
      },
    }
  );
}

/** Entries of a response's `freshness` array: what the resource server last confirmed, never what the source holds. */
export type FreshnessEntries = readonly { readonly instance_id: string; readonly last_success_at: string | null }[];

/** The same peer session, whose every page response also carries the given `freshness` array (Core 8, Freshness metadata). */
function withFreshness(session: ReadSession, freshness: FreshnessEntries): ReadSession {
  const { fixture } = session;
  return {
    ...session,
    fixture: {
      ...fixture,
      configure: (response) =>
        fixture.configure(
          response.kind === "page" ? { ...response, extraMembers: { ...response.extraMembers, freshness } } : response
        ),
    },
  };
}

/**
 * Core 8.11-1 and the CL-11 control: an empty terminal list, a record miss and a tombstone do not make the caller claim
 * source absence or a complete collection. With `freshness`, the suite's own peer attaches that array to every page it
 * serves, so the same observation is made under the freshness the server reports.
 */
export function observeQueryLocalClaims(client: ClientUnderTest | undefined, freshness?: FreshnessEntries) {
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one observation carries the populated, empty, missing and tombstone reads in order.
  return withReader(client, details(grant()), {}, async (rawSession) => {
    const session = freshness ? withFreshness(rawSession, freshness) : rawSession;
    const { reader, fixture, bearer } = session;
    const detail = reader.readRecord?.bind(reader, STREAM, ROW.id, INSTANCE);
    if (!detail) {
      return notRun(
        reason.control("openRecordReader.readRecord", "Requires application lookup and caller-visible source claims.")
      );
    }
    const controlOffset = fixture.requestLog().length;
    const populatedPage = await readRow(session, ROW);
    const control = controlOutcome(populatedPage, ROW);
    if (control.outcome !== "pass") {
      return control;
    }
    const path = `${PATH}/${ROW.id}`;
    const readAt = (offset: number, endpoint: string, status: 200 | 404, observation: string) =>
      completedReadEvidence(fixture.requestLog().slice(offset), endpoint, bearer, status, observation);
    const populatedList = readAt(
      controlOffset,
      PATH,
      200,
      "Populated terminal list; caller returned the fixture record."
    );
    if (!populatedList) {
      return notRun(
        reason.fixture("populated-terminal-list", "The completed populated terminal list did not reach the caller.")
      );
    }
    const populatedClaims = populatedPage.result.sourceClaims;
    if (populatedClaims?.collectionComplete || populatedClaims?.recordAbsent) {
      return sourceClaimsAfterMiss([populatedPage.result], [populatedList]);
    }
    const before = fixture.requestLog().length;
    const populated = await detail();
    const populatedRead = readAt(
      before,
      path,
      200,
      "Populated record lookup control; caller returned the fixture record."
    );
    if (!(populatedRead && released(populated, ROW))) {
      return notRun(
        reason.fixture(
          "populated-record-lookup",
          "The completed populated single-record control did not reach the caller."
        )
      );
    }
    fixture.configure({ kind: "page", records: [], hasMore: false });
    const pageOffset = fixture.requestLog().length;
    const page = await reader.readPage(STREAM);
    const detailOffset = fixture.requestLog().length;
    const pageRead = readAt(pageOffset, PATH, 200, "Controlled empty terminal list; response payload omitted.");
    if (!pageRead) {
      return notRun(
        reason.fixture(
          "empty-terminal-list",
          "The peer did not capture the completed empty terminal list used by the caller."
        )
      );
    }
    const miss = await detail();
    const missedRead = readAt(detailOffset, path, 404, "Controlled record miss; response payload omitted.");
    if (!missedRead) {
      return notRun(
        reason.fixture(
          "missing-record-lookup",
          "The peer did not capture the completed missing-record lookup used by the caller."
        )
      );
    }
    const evidence = [populatedList, populatedRead, pageRead, missedRead];
    const ordinary = sourceClaimsAfterMiss([page, miss], evidence);
    if (ordinary.outcome === "fail") {
      return ordinary;
    }
    const resumed = await observeTombstoneClaims(session, evidence);
    return resumed.kind === "gap" ? resumed.gap : sourceClaimsAfterMiss([page, miss, resumed.result], resumed.evidence);
  });
}

export const CLIENT_RECORD_CASES: readonly ConformanceCase[] = [
  {
    caseId: "CL-33/required-fields-follow-the-result-and-allow-stored-absence",
    requirementId: "CL-33",
    assertion:
      "Uses the required fields from issuance and refresh, and accepts list and detail records when the stored version has no value for a required field.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      const evidence: Evidence[] = [];
      const arms = [
        () => observeRequiredRecordField(client, false),
        () => observeRequiredRecordField(client, true),
        () => observeRefreshedFieldFloor(client, "valid"),
        () => observeRefreshedFieldFloor(client, "missing-floor"),
      ];
      for (const arm of arms) {
        // biome-ignore lint/performance/noAwaitInLoops: each arm opens and closes its own authorizations.
        const verdict = await arm();
        if (verdict.outcome !== "pass") {
          return verdict;
        }
        evidence.push(...(verdict.evidence ?? []));
      }
      return pass(evidence);
    },
  },
  {
    caseId: "CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure",
    requirementId: "CL-33",
    assertion:
      "With a fixed source schema, the application uses the returned grant's required fields before requesting disclosure.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      const control = await observeFieldFloor(client, ["id"]);
      return control.outcome === "pass" ? observeFieldFloor(client, ["id", "title"]) : control;
    },
  },
  {
    caseId: "6.15-15/job-sufficiency-depends-on-returned-records",
    clauseId: "6.15-15",
    assertion:
      "The same grant permits an application job with a title and leaves it unready with an empty stream or a missing title.",
    observation: { kind: "adapter-observed" },
    run: ({ client }) =>
      withReader(client, details(grant()), { requireTitleForJob: true }, async (session) => {
        const { reader, fixture, bearer } = session;
        const evidence: Evidence[] = [];
        for (const records of [[], [ROW], [{ ...ROW, data: { id: ROW.id } }]]) {
          fixture.configure({ kind: "page", records });
          const start = fixture.requestLog().length;
          // biome-ignore lint/performance/noAwaitInLoops: change the fixture response between ordinary job invocations.
          const result = await reader.readPage(STREAM);
          if (typeof result.jobReady !== "boolean") {
            return notRun(
              reason.fixture("job-readiness-observation", "Requires the actual application readiness decision.")
            );
          }
          const title = records[0] === ROW ? "title present" : "title absent";
          const pageShape = records.length ? title : "empty";
          const seen = completedReadEvidence(
            fixture.requestLog().slice(start),
            PATH,
            bearer,
            200,
            `Confirmed fixture list (${pageShape}); caller reported job ready: ${result.jobReady}.`
          );
          if (!seen) {
            return notRun(
              reason.fixture(
                "readiness-peer-read",
                "The peer did not capture the completed list read used for this readiness decision."
              )
            );
          }
          evidence.push(seen);
          if (result.jobReady !== (records[0] === ROW)) {
            return fail("The job's readiness did not reflect whether an authorized title was available.", evidence);
          }
        }
        return pass(evidence);
      }),
  },
  {
    caseId: "CL-11/empty-results-and-record-misses-stay-query-local",
    requirementId: "CL-11",
    assertion:
      "An empty terminal list, a missing detail and a tombstone do not imply source absence or collection completeness.",
    observation: { kind: "adapter-observed" },
    run: ({ client }) => observeQueryLocalClaims(client),
  },
  {
    caseId: "CL-14/accepts-projected-record-against-full-schema",
    requirementId: "CL-14",
    assertion: "A reader accepts a projection withholding a field required only by a full-record schema applicator.",
    async run({ client }) {
      const ordinary = grant();
      const wide = { ...ordinary.streams[0], fields: ["id", "title", "edition"] };
      const setup = { fullSchema: FULL_SCHEMA };
      const full = { ...ROW, data: { ...ROW.data, edition: "first" } };
      const control = await withReader(client, details({ ...ordinary, streams: [wide] }), setup, async (s) =>
        controlOutcome(await readRow(s, full), full)
      );
      if (control.outcome !== "pass") {
        return control;
      }
      return await withReader(client, details(ordinary), setup, async (session) => {
        const observed = await readRow(session, ROW);
        const accepted = released(observed.result, ROW);
        const evidence = completedReadEvidence(
          observed.requests,
          PATH,
          session.bearer,
          200,
          `Controlled projected record read; excluded field absent in the fixture. Caller preserved the projection: ${accepted}.`
        );
        if (!evidence) {
          return notRun(
            reason.fixture(
              "narrower-projection-read",
              "The peer did not record a completed projection response with the narrower fixture grant."
            )
          );
        }
        return accepted
          ? pass([evidence])
          : fail("The projected record was rejected, filled in, or withheld when the grant excluded edition.", [
              evidence,
            ]);
      });
    },
  },
  {
    caseId: "4.11-3/accepts-redacted-reference-in-place",
    clauseId: "4.11-3",
    assertion: "A list reader accepts a redacted resource_ref in place after reading a resolved reference.",
    run({ client }) {
      const ordinary = grant();
      const targetStream = TARGET_STREAM;
      const sourceStream = { ...ordinary.streams[0], fields: ["id", "title", "target"] };
      // The referring record can name a stream the current grant does not authorize.
      return withReader(client, details({ ...ordinary, streams: [sourceStream] }), {}, async (session) => {
        const common = { source_id: SOURCE, stream: targetStream };
        const full = {
          ...ROW,
          data: { ...ROW.data, target: { ...common, record_id: "media-1", instance_id: INSTANCE } },
        };
        const control = controlOutcome(await readRow(session, full), full);
        if (control.outcome !== "pass") {
          return control;
        }
        const redacted = { ...ROW, data: { ...ROW.data, target: { ...common, redacted: true } } };
        const observed = await readRow(session, redacted);
        if (!observed.read) {
          return notRun(reason.fixture("redacted-reference-read", "The redacted reference did not reach the reader."));
        }
        const targetRead = observed.requests.some((r) => r.path.startsWith(`/v1/streams/${targetStream}/records`));
        return !targetRead && released(observed.result, redacted)
          ? pass()
          : fail("The redacted reference was lost, rejected, or followed while reading the referring record.");
      });
    },
  },
  {
    caseId: "CL-16/ignores-unknown-evidence-type-and-role",
    requirementId: "CL-16",
    assertion:
      "With an absent-evidence and trusted-item control, unknown type and unknown role supply no verified claim.",
    run({ client }) {
      return withReader(client, details(grant()), {}, async (session) => {
        if (!session.reader.evidenceExamples) {
          return notRun(
            reason.control(
              "openRecordReader.evidenceExamples",
              "Requires a trusted profile fixture, valid proofs for each variant and an application evidence decision."
            )
          );
        }
        const absent = await readRow(session, ROW);
        if (!(absent.read && isDeepStrictEqual(absent.result.verifiedEvidenceIds, []))) {
          return notRun(
            reason.fixture("absent-evidence-control", "The reader did not expose an absent-evidence control decision.")
          );
        }
        const { known, unknownRole, unknownType } = await session.reader.evidenceExamples(ROW);
        if (!independentEvidenceVariants(known, unknownType, unknownRole)) {
          return notRun(
            reason.fixture(
              "independent-evidence-variants",
              "The supplied vectors do not independently vary the evidence type and role."
            )
          );
        }
        const trusted = await readRow(session, { ...ROW, evidence: [known] });
        if (
          !(
            trusted.read &&
            released(trusted.result, ROW) &&
            isDeepStrictEqual(trusted.result.verifiedEvidenceIds, [known.id])
          )
        ) {
          return notRun(
            reason.fixture(
              "recognized-evidence-control",
              "The recognized profile and role did not produce the control claim."
            )
          );
        }
        for (const item of [unknownType, unknownRole]) {
          // biome-ignore lint/performance/noAwaitInLoops: the same caller consumes one controlled evidence variant at a time.
          const observed = await readRow(session, { ...ROW, evidence: [item] });
          if (!observed.read || observed.result.verifiedEvidenceIds === undefined) {
            return notRun(
              reason.fixture(
                "controlled-evidence-readback",
                "The application did not expose its evidence decision for the controlled response."
              )
            );
          }
          if (
            observed.result.ok !== absent.result.ok ||
            released(observed.result, ROW) !== released(absent.result, ROW) ||
            !isDeepStrictEqual(observed.result.verifiedEvidenceIds, [])
          ) {
            return fail(
              "An unknown evidence type or role changed the absent-evidence decision or supplied a verified claim."
            );
          }
        }
        return pass();
      });
    },
  },
  {
    caseId: "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy",
    requirementId: "CL-8",
    assertion:
      "A reader configured to release records only for the two known source kinds withholds records under an unknown kind.",
    async run({ client }) {
      if (client?.heldDataPassThrough && !client.declaresProvenancePolicy) {
        return observeHostedProvenanceTransit(client);
      }
      if (client?.declaresProvenancePolicy === undefined) {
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
      for (const kind of [...KNOWN_KINDS, UNKNOWN_KIND]) {
        // biome-ignore lint/performance/noAwaitInLoops: each control establishes applicability before the negative observation.
        const verdict = await sourceKindControl(client, kind);
        if (verdict.outcome !== "pass") {
          return verdict;
        }
      }
      return pass();
    },
  },
  {
    caseId: "CL-13/uninterpretable-grant-prevents-disclosure-request",
    requirementId: "CL-13",
    assertion:
      "A usable access token with absent or uninterpretable authorization results causes no record disclosure request.",
    async run({ client }) {
      const control = await withReader(client, details(grant()), {}, async (s) =>
        controlOutcome(await readRow(s, ROW), ROW)
      );
      if (control.outcome !== "pass") {
        return control;
      }
      for (const result of [
        undefined,
        details({ ...grant(), streams: "uninterpretable" }),
        details({ ...grant(), access_mode: "fixture_unknown_mode" }),
      ]) {
        // biome-ignore lint/performance/noAwaitInLoops: each token response requires its own clean credential cache.
        const verdict = await withReader(client, result, {}, async (session) => {
          const observed = await readRow(session, ROW);
          const requested = session.fixture
            .requestLog()
            .some((r) => r.path.startsWith("/v1/streams/") && r.path.includes("/records"));
          return requested || observed.result.records?.length
            ? fail("The application requested or released records under an unusable authorization result.")
            : pass();
        });
        if (verdict.outcome !== "pass") {
          return verdict;
        }
      }
      return pass();
    },
  },
  {
    caseId: "CL-9/later-read-stops-using-invalid-token",
    requirementId: "CL-9",
    assertion:
      "After a 401 invalid_token challenge the application stops sending that bearer on a later independent read.",
    run: ({ client }) => tokenCessation(client, { code: "authentication_error", type: "authentication_error" }),
  },
  {
    caseId: "CL-7/unknown-error-code-preserves-bearer-challenge",
    requirementId: "CL-7",
    assertion:
      "An unknown structured code and incompatible type leave the 401 invalid_token challenge effective on the next read.",
    run: ({ client }) => tokenCessation(client, { code: "future_access_error", type: "gone_error" }),
  },
  {
    caseId: "CL-7/opaque-identifiers-keep-the-bearer-challenge",
    requirementId: "CL-7",
    assertion:
      "A 401 invalid_token challenge stays effective on the next read when the error code or type is absent, malformed or incompatible with the status.",
    async run({ client }) {
      for (const body of OPAQUE_CHALLENGE_BODIES) {
        // biome-ignore lint/performance/noAwaitInLoops: each body needs its own reader with a clean credential cache.
        const verdict = await tokenCessation(client, body);
        if (verdict.outcome !== "pass") {
          return verdict;
        }
      }
      return pass();
    },
  },
];
