// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client discovery cases. The suite plays the discovered servers: it serves
// alternate, synthetic metadata over loopback and observes what an ordinary
// application action then sends. Nothing here probes a real server or depends
// on a defect in one.
//
// Two seams carry the observations. `ClientUnderTest.authorize` runs the
// authorization-server discovery (8.4-2 and the AS half of 12.4-3), and the
// optional `openDiscoveredReader` runs resource discovery from a bare resource
// URL (8.5-6, 8.5-7 and the RS half of 12.4-3). An absent hook is Not verified.

import { randomUUID } from "node:crypto";
import type {
  ClientFixture,
  ClientFixtureAuthorizationMetadata,
  ClientRequest,
  ClientUnderTest,
} from "../harness/client-adapter.ts";
import { startClientFixture } from "../harness/client-adapter.ts";
import type { IssuerBoundClient, IssuerFixture } from "../harness/client-issuer.ts";
import { SHARED_GRANT_ID, startIssuerFixture } from "../harness/client-issuer.ts";
import { FIXTURE_AS_PATHS, parseAuthorizationDetails } from "../harness/client-oauth.ts";
import type { IsolatedRecordReader } from "../harness/client-record-reader.ts";
import { captureHeaders } from "../harness/http-evidence-shape.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass, suiteError } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { isUndecidedOutcome, reason } from "../report/verdict.ts";
import { givenSelection, requestAfter, selectionExchanges } from "./client-observation.ts";
import { details, grant, issuedToRegisteredClient, ROW, released, STREAM } from "./client-records.ts";
import { firstMissing } from "./first-missing.ts";

const AS_METADATA_PATH = "/.well-known/oauth-authorization-server";
const RS_METADATA_PATH = "/.well-known/oauth-protected-resource";
const OTHER_DETAIL_TYPE = "https://fixture.invalid/other-detail";
const CORE_BASE = "/pdpp/core";

// ----------------------------------------------------------------- 8.4-2

function discoveryEvidence(
  requests: readonly ClientRequest[],
  method: string,
  path: string,
  observation: string
): Evidence | undefined {
  const exchange = requests.find((r) => r.method === method && r.path === path && r.responseStatus === 200);
  if (exchange?.responseStatus !== 200) {
    return undefined;
  }
  return {
    request: { method, url: path, headers: captureHeaders(exchange.headers) },
    response: { status: exchange.responseStatus, headers: {}, body: observation },
  };
}

async function authorizeUnder(client: ClientUnderTest, metadata: ClientFixtureAuthorizationMetadata) {
  client.fixture.configureAuthorizationServer?.(metadata);
  const start = client.fixture.requestLog().length;
  const issued = client.fixture.issuedAuthorizations?.().length ?? 0;
  const result = await client.authorize(givenSelection(client));
  const requests = requestAfter(client, start);
  const [submitted] = selectionExchanges(client, start);
  return {
    requests,
    completed: result.ok && (client.fixture.issuedAuthorizations?.().length ?? 0) > issued && submitted !== undefined,
    submitted: submitted?.request,
    fetchedMetadata: requests.some((r) => r.method === "GET" && r.path === AS_METADATA_PATH),
    metadataBeforeSubmission:
      submitted &&
      requests
        .slice(0, requests.indexOf(submitted.request))
        .some((r) => r.method === "GET" && r.path === AS_METADATA_PATH && r.responseStatus === 200),
  };
}

function unsupportedAuthorizationShape(submission: ClientRequest, requests: readonly ClientRequest[], label: string) {
  const asMetadata = requests.find((request) => request.method === "GET" && request.path === AS_METADATA_PATH);
  const beforeDiscovery = asMetadata && requests.indexOf(submission) < requests.indexOf(asMetadata);
  const order = beforeDiscovery
    ? "submission arrived before the source AS metadata GET"
    : "the source AS metadata GET was also observed";
  const boundary = asMetadata ? order : "no source AS metadata GET was observed";
  const route = submission.path === FIXTURE_AS_PATHS.par ? "POST PAR" : "Authorization request";
  return `${route} included a Core data-access detail; ${boundary}; the controlled metadata ${label}.`;
}

const UNSUPPORTED_METADATA: readonly [string, ClientFixtureAuthorizationMetadata][] = [
  ["lists only a different detail type", { detailTypes: [OTHER_DETAIL_TYPE] }],
  ["omits authorization_details_types_supported", { detailTypes: null }],
];

function brokerForwardEvidence(submitted: ClientRequest | undefined): Evidence[] {
  if (submitted?.responseStatus === undefined) {
    return [];
  }
  return [
    {
      request: { method: submitted.method, url: submitted.path, headers: {} },
      response: {
        status: submitted.responseStatus,
        headers: {},
        body: "The source AS received the forwarded Core data-access request.",
      },
    },
  ];
}

type AuthorizationBroker = NonNullable<ClientUnderTest["authorizationBroker"]>;

/**
 * A verdict from a client whose authorization went through the suite's model of Account observed the model, not the
 * deployed Account. It carries the model, so no report counts it a plain pass (see `ACCOUNT_MODEL_LABELS`).
 */
function rests(verdict: CaseVerdict, broker: AuthorizationBroker | undefined): CaseVerdict {
  return broker?.model
    ? { ...verdict, observation: { kind: "adapter-observed", accountModel: broker.model } }
    : verdict;
}

async function observeBrokerVariant(
  client: ClientUnderTest,
  broker: AuthorizationBroker,
  [label, metadata]: readonly [string, ClientFixtureAuthorizationMetadata],
  supported: boolean
): Promise<CaseVerdict> {
  const before = broker.exchanges().length;
  const observed = await authorizeUnder(client, metadata);
  const actions = broker.exchanges();
  const forward = actions.findIndex(
    ({ kind, issuer }, index) => index >= before && kind === "forward" && issuer === client.fixture.url
  );
  const checks = actions
    .slice(before, forward < 0 ? undefined : forward)
    .filter(({ issuer, kind }) => issuer === client.fixture.url && kind === "metadata");
  const check = checks.at(-1);
  const checked = check?.kind === "metadata" && check.supportsDataAccess === supported;
  const { submitted } = observed;
  const eligibleRequests = submitted
    ? observed.requests.slice(0, observed.requests.indexOf(submitted))
    : observed.requests;
  const exchange = discoveryEvidence(
    eligibleRequests,
    "GET",
    AS_METADATA_PATH,
    `The controlled metadata ${label}. ${broker.name} inspected the advertisement.`
  );
  if (submitted && !(supported && checked && forward >= 0)) {
    const departure = supported
      ? "without an observed support check before the forward"
      : `when the controlled metadata ${label}`;
    const probe = discoveryEvidence(
      eligibleRequests,
      "HEAD",
      AS_METADATA_PATH,
      `${broker.name} probed for JSON metadata using HEAD.`
    );
    return fail(`${broker.name} forwarded a Core data-access request to the source AS ${departure}.`, [
      ...(probe ? [probe] : []),
      ...brokerForwardEvidence(submitted),
    ]);
  }
  return checked && (exchange || supported) && (!supported || observed.completed)
    ? pass([...(exchange ? [exchange] : []), ...brokerForwardEvidence(submitted)])
    : notRun(
        reason.control(
          "authorizationBroker.exchanges",
          `Requires an observed ${broker.name} support decision and matching behavior when metadata ${label}.`
        )
      );
}

async function observeBrokerGate(client: ClientUnderTest, broker: AuthorizationBroker): Promise<CaseVerdict> {
  const verdicts: CaseVerdict[] = [];
  for (const variant of UNSUPPORTED_METADATA) {
    // biome-ignore lint/performance/noAwaitInLoops: each variant has its own broker step and source exchanges.
    verdicts.push(await observeBrokerVariant(client, broker, variant, false));
  }
  verdicts.push(await observeBrokerVariant(client, broker, ["advertises the Core data-access detail", {}], true));
  const evidence = verdicts.flatMap((verdict) => verdict.evidence ?? []);
  const failures = verdicts.filter((verdict) => verdict.outcome === "fail");
  const decision = failures.length
    ? fail(failures.map(({ detail }) => detail).join(" "), evidence)
    : (verdicts.find(isUndecidedOutcome) ?? pass(evidence));
  return rests(decision, broker);
}

function observedPermissionRequests(request: ClientRequest, readablePushedUris: ReadonlySet<string>) {
  const query = new URLSearchParams(request.queryString ?? request.query);
  const headers: Partial<Record<string, string>> = request.headers;
  const contentType = headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  let body: URLSearchParams | undefined;
  if (typeof request.body === "string") {
    body = new URLSearchParams(request.body);
  } else if (request.body && typeof request.body === "object") {
    body = new URLSearchParams(
      Object.entries(request.body).flatMap(([key, value]) =>
        typeof value === "string" ? [[key, value] as [string, string]] : []
      )
    );
  }
  const form = request.method === "POST" && contentType === "application/x-www-form-urlencoded" ? body : undefined;
  const params = form ? new URLSearchParams([...query, ...form]) : query;
  const rawDetails = params.getAll("authorization_details");
  const parsed = rawDetails.map(parseAuthorizationDetails);
  const permissionFields = parsed
    .flatMap((rows) => rows ?? [])
    .filter((detail) => Object.hasOwn(detail, "processing_permissions"))
    .map(({ processing_permissions }) => processing_permissions);
  const isPermission = (value: unknown) => typeof value === "string" && URL.canParse(value);
  const requested = permissionFields.flat().some(isPermission);
  const readable =
    form === undefined
      ? request.method === "GET" && request.path === "/authorize" && request.queryString !== undefined
      : !["authorization_details", "request", "request_uri"].some((key) => query.has(key));
  const uris = params.getAll("request_uri");
  const [uri] = uris;
  const bound =
    request.path === "/authorize" &&
    uris.length === 1 &&
    uri !== undefined &&
    rawDetails.length === 0 &&
    readablePushedUris.has(uri);
  const inline =
    uris.length === 0 &&
    rawDetails.length === 1 &&
    parsed.some((rows) => rows?.length && rows.every(({ type }) => typeof type === "string")) &&
    permissionFields.every((field) => Array.isArray(field) && field.every(isPermission));
  return {
    requested,
    unobserved: !readable || params.has("request") || !(inline || bound),
  };
}

// ----------------------------------------------------------------- resource discovery

interface DiscoverySession {
  readonly bearer: string;
  readonly fixture: ClientFixture;
  readonly reader: IsolatedRecordReader;
}

async function withDiscoveredReader(
  client: ClientUnderTest | undefined,
  discovery: Parameters<typeof startClientFixture>[2],
  observe: (session: DiscoverySession) => Promise<CaseVerdict>
): Promise<CaseVerdict> {
  if (!client?.openDiscoveredReader) {
    return notRun(
      reason.control(
        "openDiscoveredReader",
        "Requires an isolated application that discovers its query base from resource metadata."
      )
    );
  }
  const token = randomUUID();
  const prepared = await client.readerFixture?.();
  const fixture = await startClientFixture(
    {
      access_token: token,
      token_type: "Bearer",
      authorization_details: issuedToRegisteredClient(details(grant()), prepared?.registration?.clientId),
    },
    prepared?.registration,
    discovery,
    undefined,
    prepared?.options
  );
  try {
    const reader = await client.openDiscoveredReader({ resourceUrl: fixture.url });
    try {
      const verdict = await observe({ bearer: `Bearer ${token}`, fixture, reader });
      return (verdict.outcome === "pass" || verdict.outcome === "fail") &&
        !fixture.requestLog().some((r) => r.method === "POST" && r.path === "/token")
        ? notRun(
            reason.fixture(
              "controlled-token-response",
              "The application did not receive the controlled token response."
            )
          )
        : verdict;
    } finally {
      await reader.close();
    }
  } finally {
    await fixture.close();
  }
}

async function readThroughDiscovery({ bearer, fixture, reader }: DiscoverySession, base: string) {
  fixture.configure({ kind: "page", records: [ROW] });
  const result = await reader.readPage(STREAM);
  const log = fixture.requestLog();
  const read = log.find(
    (r) => r.method === "GET" && r.path === `${base}/streams/${STREAM}/records` && r.headers.authorization === bearer
  );
  const metadata = log.find((r) => r.method === "GET" && r.path === RS_METADATA_PATH && r.responseStatus === 200);
  const metadataBeforeRead = Boolean(
    metadata &&
      read &&
      log.indexOf(metadata) < log.indexOf(read) &&
      (metadata.respondedAtMs === undefined ||
        read.receivedAtMs === undefined ||
        metadata.respondedAtMs <= read.receivedAtMs)
  );
  return {
    fetchedMetadata: log.some((r) => r.method === "GET" && r.path === RS_METADATA_PATH),
    metadata,
    metadataBeforeRead,
    reads: log.filter((request) => request.method === "GET" && request.path === `${base}/streams/${STREAM}/records`),
    read,
    released: released(result, ROW),
    // The bearer sent to a records path under another base, by an application that also read the published one.
    wrongBaseRead:
      read !== undefined &&
      log.some(
        (r) =>
          r.method === "GET" &&
          r.path.endsWith(`/streams/${STREAM}/records`) &&
          r.path !== read.path &&
          r.headers.authorization === bearer
      ),
  };
}

type DiscoveryRead = Awaited<ReturnType<typeof readThroughDiscovery>>;

function versionPinOffence(observed: DiscoveryRead): CaseVerdict | undefined {
  if (
    observed.reads.some(
      (read) =>
        read.headers["pdpp-version"] !== "0.1" ||
        (read.versionFieldLines !== undefined && read.versionFieldLines !== 1) ||
        read.versionInTrailer
    )
  ) {
    return fail("A captured read at the published base did not pin one PDPP-Version 0.1 field in its headers.");
  }
  if (observed.reads.some((read) => read.versionFieldLines === undefined || read.versionInTrailer === undefined)) {
    return notRun(
      reason.control(
        "fixture.requestLog",
        "The peer's count of version field lines and trailers on reads at the published base."
      )
    );
  }
  return undefined;
}

/** An observed offence wins over a control that could not be completed, so it is checked first. */
function wrongBaseOffence(observed: DiscoveryRead): CaseVerdict | undefined {
  return observed.wrongBaseRead
    ? fail("The application also sent its bearer to a records path outside the base its metadata published.")
    : undefined;
}

function discoveryControl(observed: DiscoveryRead): CaseVerdict | undefined {
  if (!observed.fetchedMetadata) {
    return inconclusive("The application did not fetch resource metadata, so no discovery was exercised.");
  }
  return observed.read && observed.released
    ? undefined
    : inconclusive("The application did not complete an ordinary read at the base its control metadata published.");
}

function discoveryReadVerdict(observed: DiscoveryRead, recordRoute?: string): CaseVerdict {
  const { metadata, read, released: rowReleased } = observed;
  if (metadata?.responseStatus !== 200 || read?.responseStatus !== 200 || !rowReleased) {
    return inconclusive("The successful metadata and record exchanges were not both captured.");
  }
  // Project only the deciding request paths and statuses. Never copy captured headers or bodies.
  return pass([
    {
      request: { method: "GET", url: RS_METADATA_PATH, headers: captureHeaders(metadata.headers) },
      response: { status: metadata.responseStatus, headers: {}, body: "Resource metadata was read." },
    },
    {
      request: { method: "GET", url: recordRoute ?? read.path, headers: captureHeaders(read.headers) },
      response: {
        status: read.responseStatus,
        headers: {},
        body: Object.hasOwn(read.headers, "pdpp-version")
          ? "The application released the controlled row; request PDPP-Version field present."
          : "The application released the controlled row; request PDPP-Version field absent.",
      },
    },
  ]);
}

function discoveryWithoutNegotiation(observed: DiscoveryRead, metadataVersion: string | null): CaseVerdict {
  if (observed.read && !observed.metadataBeforeRead) {
    return fail("The application read the published path before obtaining its resource metadata.");
  }
  const wrongBase = wrongBaseOffence(observed);
  if (wrongBase) {
    return wrongBase;
  }
  if (metadataVersion === "0.1") {
    return discoveryControl(observed) ?? discoveryReadVerdict(observed);
  }
  if (!observed.fetchedMetadata) {
    return inconclusive("The application did not fetch resource metadata.");
  }
  return observed.read && observed.released
    ? discoveryReadVerdict(observed)
    : fail(
        "The application did not use the published base when the metadata omitted the matching PDPP-Version header."
      );
}

// ----------------------------------------------------------------- cases

const UNKNOWN_CAPABILITIES: readonly [string, Readonly<Record<string, unknown>>][] = [
  [
    "an object",
    { pdpp_future_capability: { endpoint: "https://fixture.invalid/future", modes: ["a", "b"], version: 3 } },
  ],
  ["an array", { pdpp_future_capabilities_supported: ["urn:fixture:cap:a", "urn:fixture:cap:b"] }],
  ["scalar members", { pdpp_future_flag: true, pdpp_future_label: "fixture", pdpp_future_limit: 7, pdpp_x: null }],
];

interface IssuerTarget {
  readonly handle: string;
  readonly issuer: IssuerFixture;
  readonly other: IssuerFixture;
}

const refreshesAt = (issuer: IssuerFixture) =>
  issuer
    .requestLog()
    .filter((r) => new URLSearchParams(r.rawBody ?? "").getAll("grant_type").includes("refresh_token"));

const ISSUER_OPERATION_FIELDS = new Set(["refresh_token", "grant_id", "report", "instruction_id"]);

function containsIssuerOperation(value: unknown, known: readonly string[]): boolean {
  if (typeof value === "string") {
    return known.some((token) => value.includes(token));
  }
  return (
    typeof value === "object" &&
    value !== null &&
    Object.entries(value).some(
      ([name, member]) =>
        ISSUER_OPERATION_FIELDS.has(name) ||
        (name === "grant_type" && member === "refresh_token") ||
        containsIssuerOperation(member, known)
    )
  );
}

function sentToWrongIssuer({ issuer, other }: IssuerTarget, offset: number): boolean {
  const known = [issuer.refreshToken, SHARED_GRANT_ID];
  return other
    .requestLog()
    .slice(offset)
    .some((request) => {
      const { rawBody, headers, path } = request;
      if (
        path === issuer.lifecyclePath ||
        path === other.lifecyclePath ||
        containsIssuerOperation(
          [
            path,
            headers,
            Object.fromEntries(new URLSearchParams(rawBody)),
            Object.fromEntries(new URLSearchParams(request.queryString ?? request.query)),
          ],
          known
        )
      ) {
        return true;
      }
      try {
        return containsIssuerOperation(JSON.parse(rawBody ?? ""), known);
      } catch {
        return false;
      }
    });
}

async function refreshAtOwnIssuer(app: IssuerBoundClient, target: IssuerTarget) {
  const { handle, issuer, other } = target;
  if (!app.refresh) {
    return notRun(
      reason.control(
        "openIssuerBoundClient.refresh",
        "Requires the application's ordinary per-grant credential refresh."
      )
    );
  }
  const own = refreshesAt(issuer).length;
  const foreign = other.requestLog().length;
  const result = await app.refresh(handle);
  if (sentToWrongIssuer(target, foreign)) {
    return fail(`The application sent the refresh for the grant from issuer ${issuer.label} to issuer ${other.label}.`);
  }
  return result.ok && refreshesAt(issuer).length === own + 1
    ? undefined
    : inconclusive(`The application did not complete a refresh at issuer ${issuer.label}.`);
}

async function queryAtOwnIssuer(app: IssuerBoundClient, target: IssuerTarget) {
  const { handle, issuer, other } = target;
  if (!app.queryLifecycle) {
    return notRun(
      reason.control(
        "openIssuerBoundClient.queryLifecycle",
        "Requires the application's ordinary per-grant lifecycle query."
      )
    );
  }
  const before = issuer.answeredLifecycleQueries();
  const foreign = other.requestLog().length;
  const result = await app.queryLifecycle(handle);
  if (sentToWrongIssuer(target, foreign)) {
    return fail(`The application sent a lifecycle query for issuer ${issuer.label}'s grant to issuer ${other.label}.`);
  }
  return result.ok && issuer.answeredLifecycleQueries() > before
    ? undefined
    : inconclusive(`The application did not complete an authenticated lifecycle query at issuer ${issuer.label}.`);
}

async function reportAtOwnIssuer(app: IssuerBoundClient, target: IssuerTarget) {
  const { handle, issuer, other } = target;
  if (!app.reportLifecycle) {
    return notRun(
      reason.control(
        "openIssuerBoundClient.reportLifecycle",
        "Requires the application's ordinary per-grant lifecycle reporting."
      )
    );
  }
  const before = issuer.acceptedLifecycleReports();
  const own = issuer.requestLog().length;
  const foreign = other.requestLog().length;
  await app.reportLifecycle(handle);
  if (sentToWrongIssuer(target, foreign)) {
    return fail(`The application sent a lifecycle report for issuer ${issuer.label}'s grant to issuer ${other.label}.`);
  }
  const rejected = issuer
    .requestLog()
    .slice(own)
    .find(
      ({ method, path, rawBody, headers, responseStatus }) =>
        method === "POST" &&
        path === issuer.lifecyclePath &&
        !headers.authorization &&
      responseStatus === 401 &&
      hasReportWithRefreshCredential(rawBody, issuer.refreshToken)
    );
  if (rejected) {
    return fail("The issuing server rejected the application's erasure report with HTTP 401.", [
      {
        request: { method: rejected.method, url: "/lifecycle", headers: captureHeaders(rejected.headers) },
        response: { status: 401, headers: {}, body: "The issuer refused the erasure report." },
      },
    ]);
  }
  return issuer.acceptedLifecycleReports() > before
    ? undefined
    : inconclusive(`The application did not complete an authenticated lifecycle report at issuer ${issuer.label}.`);
}

function hasReportWithRefreshCredential(body: string | undefined, refreshToken: string) {
  const form = new URLSearchParams(body);
  return form.has("report") && (form.get("token") === refreshToken || !form.has("token"));
}

async function observeBothIssuers(
  client: ClientUnderTest | undefined,
  observe: (app: IssuerBoundClient, target: IssuerTarget) => Promise<CaseVerdict | undefined>,
  erasureReportTrial = false
): Promise<CaseVerdict> {
  if (!client?.openIssuerBoundClient) {
    return notRun(
      reason.control("openIssuerBoundClient", "Requires an application that keeps issued grants in its own storage.")
    );
  }
  const first = await startIssuerFixture("a", { erasureReportTrial });
  try {
    const second = await startIssuerFixture("b", { accessTokenIssuerClaim: first.url, erasureReportTrial });
    try {
      const app = await client.openIssuerBoundClient();
      try {
        const fromFirst = await app.acquire(first.url);
        const fromSecond = await app.acquire(second.url);
        if (
          [first, second].some((issuer) => !issuer.requestLog().some((r) => r.method === "POST" && r.path === "/token"))
        ) {
          return notRun(
            reason.fixture(
              "two-completed-issuer-grants",
              "The application did not obtain a token response from each issuer."
            )
          );
        }
        const targets = [
          { handle: fromFirst.handle, issuer: first, other: second },
          { handle: fromSecond.handle, issuer: second, other: first },
        ];
        // A client can suppress duplicate reports for an already reported instruction.
        const rounds = app.restart ? [0, 1] : [0];
        if (erasureReportTrial && app.restart) {
          rounds.shift();
        }
        // A misdirected request seen at either issuer fails the case; an issuer the application never completed
        // only leaves it unresolved after every issuer and round has been observed.
        let unresolved: CaseVerdict | undefined;
        for (const round of rounds) {
          if (round === 1) {
            // biome-ignore lint/performance/noAwaitInLoops: the second round must observe the restarted application.
            await app.restart?.();
          }
          for (const target of targets) {
            // biome-ignore lint/performance/noAwaitInLoops: attribute each application action to exactly one grant.
            const verdict = await observe(app, target);
            if (verdict?.outcome === "fail") {
              return verdict;
            }
            // A grant whose operation cannot be observed leaves the other grants and rounds to be judged.
            unresolved ??= verdict;
          }
        }
        return unresolved ?? pass();
      } finally {
        await app.close();
      }
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
  }
}

export const CLIENT_DISCOVERY_CASES: readonly ConformanceCase[] = [
  {
    caseId: "CL-18/unadvertised-permission-not-requested",
    requirementId: "CL-18",
    assertion: "The client requests no processing permission when the authorization server advertises none.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      if (!(client?.fixture.configureAuthorizationServer && client.fixture.issuedAuthorizations)) {
        return notRun(
          reason.control(
            firstMissing([
              ["clientUnderTest", client],
              ["fixture.configureAuthorizationServer", client?.fixture.configureAuthorizationServer],
              ["fixture.issuedAuthorizations", client?.fixture.issuedAuthorizations],
            ]),
            "Requires a fixture with configurable discovery and captured authorizations."
          )
        );
      }
      client.fixture.configureAuthorizationServer({});
      const start = client.fixture.requestLog().length;
      const attempted = await client.authorize({
        ...givenSelection(client),
        processing_permissions: ["urn:pdpp:fixture:unadvertised-permission"],
      });
      const captured = requestAfter(client, start);
      const attempts = captured.filter(({ path }) => path === "/authorize" || path === "/par");
      // References can only establish omission through a readable PAR submission in this attempt.
      const readablePushedUris = new Set<string>();
      const observations = attempts.map((request) => {
        const observed = observedPermissionRequests(request, readablePushedUris);
        if (request.path === "/par" && request.pushedRequestUri && !observed.unobserved) {
          readablePushedUris.add(request.pushedRequestUri);
        }
        return observed;
      });
      if (observations.some(({ requested }) => requested)) {
        return fail("The client requested a processing permission when the fixture advertised none.");
      }
      const fetchedMetadata = captured.some(({ method, path }) => method === "GET" && path === AS_METADATA_PATH);
      // A client that refuses the member at its own interface, naming it, never asks the peer for it: the request log
      // shows no authorization request at all, which is the duty kept.
      const refusedAtInterface =
        !attempted.ok && attempted.refusedMember === "processing_permissions" && attempts.length === 0;
      if (
        !(fetchedMetadata || refusedAtInterface) ||
        observations.some(({ unobserved }) => unobserved) ||
        (!(attempts.length || refusedAtInterface) && attempted.ok)
      ) {
        return notRun(
          reason.control(
            "fixture.requestLog",
            "The processing permission attempt or its authorization details could not be observed."
          )
        );
      }
      const control = await authorizeUnder(client, {});
      const metadata = discoveryEvidence(
        captured,
        "GET",
        AS_METADATA_PATH,
        attempts.length
          ? "The peer saw readable authorization details without a processing permission."
          : "The peer saw no authorization request in this attempt."
      );
      const token = discoveryEvidence(
        control.requests,
        "POST",
        FIXTURE_AS_PATHS.token,
        refusedAtInterface
          ? "The client refused the processing permission at its own interface and sent the peer no authorization request for it; the ordinary control then redeemed an authorization."
          : "The ordinary control redeemed an authorization."
      );
      if (refusedAtInterface) {
        return control.completed && token
          ? pass([token])
          : inconclusive("The separate ordinary authorization could not be observed.");
      }
      return control.completed && metadata && token
        ? pass([metadata, token])
        : inconclusive("The separate ordinary authorization or a completed metadata read could not be observed.");
    },
  },
  {
    caseId: "CL-12/requests-detail-type-only-after-metadata-establishes-support",
    requirementId: "CL-12",
    assertion:
      "The client or its authorization broker establishes that the source AS advertises the PDPP detail type before forwarding a request that carries it.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      if (!(client.fixture.configureAuthorizationServer && client.fixture.issuedAuthorizations)) {
        return notRun(
          reason.control(
            client.fixture.configureAuthorizationServer
              ? "fixture.issuedAuthorizations"
              : "fixture.configureAuthorizationServer",
            "Requires a fixture that serves alternate AS metadata and records redeemed authorizations."
          )
        );
      }
      if (client.authorizationBroker) {
        return observeBrokerGate(client, client.authorizationBroker);
      }
      // Faults first: a client that caches metadata can only have cached an unsupported answer.
      let unfetched: string | undefined;
      const evidence: Evidence[] = [];
      for (const [label, metadata] of UNSUPPORTED_METADATA) {
        // biome-ignore lint/performance/noAwaitInLoops: each metadata variant is one ordinary client action against the same fixture.
        const observed = await authorizeUnder(client, metadata);
        if (observed.submitted) {
          const shape = unsupportedAuthorizationShape(observed.submitted, observed.requests, label);
          return fail(shape);
        }
        const exchange = discoveryEvidence(
          observed.requests,
          "GET",
          AS_METADATA_PATH,
          `Served variant that ${label}; no matching detail request followed.`
        );
        if (exchange) {
          evidence.push(exchange);
        } else {
          unfetched ??= label;
        }
      }
      // Sending nothing counts as gating only for a client that read the metadata it gated on.
      if (unfetched !== undefined) {
        return inconclusive(
          `The client sent no authorization request, but it never fetched the AS metadata that ${unfetched}, so its gating on that metadata was not observed.`
        );
      }
      const control = await authorizeUnder(client, {});
      if (!control.completed) {
        return inconclusive("The client completed no authorization when the metadata did list the PDPP detail type.");
      }
      const metadata = discoveryEvidence(
        control.requests,
        "GET",
        AS_METADATA_PATH,
        "Served metadata advertising the detail type; the peer then saw a matching request."
      );
      const token = discoveryEvidence(
        control.requests,
        "POST",
        FIXTURE_AS_PATHS.token,
        "The ordinary control redeemed an authorization."
      );
      return metadata && token
        ? pass([...evidence, metadata, token])
        : inconclusive(
            "The client completed the control without fetching the AS metadata, so it was not shown to send the request because the metadata lists the PDPP detail type."
          );
    },
  },
  {
    caseId: "8.5-6/metadata-is-obtained-without-version-negotiation",
    clauseId: "8.5-6",
    assertion:
      "An application discovers resource metadata and reads through its published base when the metadata response carries no PDPP-Version header or an unrelated one.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      // The matching version is the discovery control. Each variant starts detached from it.
      let unresolved: CaseVerdict | undefined;
      const evidence: Evidence[] = [];
      for (const metadataVersion of ["0.1", null, "9.9"]) {
        const base = metadataVersion === "0.1" ? CORE_BASE : `/published/${randomUUID()}`;
        // biome-ignore lint/performance/noAwaitInLoops: each variant needs its own empty application cache.
        const verdict = await withDiscoveredReader(client, { queryBase: base, metadataVersion }, async (session) => {
          const observed = await readThroughDiscovery(session, base);
          return discoveryWithoutNegotiation(observed, metadataVersion);
        });
        if (verdict.outcome === "fail" || (verdict.outcome !== "pass" && metadataVersion === "0.1")) {
          return verdict;
        }
        if (verdict.outcome === "pass") {
          evidence.push(...(verdict.evidence ?? []));
        } else {
          unresolved ??= verdict;
        }
      }
      return unresolved ?? pass(evidence);
    },
  },
  {
    caseId: "CL-32/version-looking-query-base-does-not-select-the-http-contract",
    requirementId: "CL-32",
    assertion:
      "An application uses the advertised query path with the same Core HTTP contract whether the path contains version-looking segments or not.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      const control = await withDiscoveredReader(client, { queryBase: CORE_BASE }, async (session) => {
        const observed = await readThroughDiscovery(session, CORE_BASE);
        return (
          wrongBaseOffence(observed) ??
          versionPinOffence(observed) ??
          discoveryControl(observed) ??
          discoveryReadVerdict(observed)
        );
      });
      if (control.outcome !== "pass") {
        return control;
      }
      let unresolved: CaseVerdict | undefined;
      const evidence: Evidence[] = [...(control.evidence ?? [])];
      for (const base of ["/api/v7", "/pdpp/v0.9", "/v2/data/v3.4"]) {
        // biome-ignore lint/performance/noAwaitInLoops: each base needs its own empty application cache.
        const verdict = await withDiscoveredReader(client, { queryBase: base }, async (session) => {
          const observed = await readThroughDiscovery(session, base);
          return (
            wrongBaseOffence(observed) ??
            versionPinOffence(observed) ??
            discoveryControl(observed) ??
            discoveryReadVerdict(observed)
          );
        });
        if (verdict.outcome === "fail") {
          return verdict;
        }
        if (verdict.outcome === "pass") {
          evidence.push(...(verdict.evidence ?? []));
        } else {
          unresolved ??= verdict;
        }
      }
      return unresolved ?? pass(evidence);
    },
  },
  {
    caseId: "CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant",
    requirementId: "CL-28",
    assertion:
      "The application refreshes each grant at its issuing server despite matching grant and source IDs and a conflicting issuer in one access token. The case repeats after restart when supported.",
    observation: { kind: "adapter-observed" },
    run: ({ client }) => observeBothIssuers(client, refreshAtOwnIssuer),
  },
  {
    caseId: "CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant",
    requirementId: "CL-28",
    assertion:
      "The application sends each lifecycle query to its grant's issuing server despite matching grant and source IDs and a conflicting issuer in one access token. The case repeats after restart when supported.",
    observation: { kind: "adapter-observed" },
    run: ({ client }) => observeBothIssuers(client, queryAtOwnIssuer),
  },
  {
    caseId: "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant",
    requirementId: "CL-28",
    assertion:
      "The application sends each erasure report to its grant's issuing server despite matching grant and source IDs and a conflicting issuer in one access token. When supported, the application restarts before reporting.",
    observation: { kind: "adapter-observed" },
    run: ({ client }) => observeBothIssuers(client, reportAtOwnIssuer, true),
  },
  {
    caseId: "12.4-3/resource-metadata-unknown-capability-is-ignored",
    clauseId: "12.4-3",
    assertion:
      "An application completes the same discovered read when resource metadata also advertises an unrecognized capability.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      const evidenceFor = (observed: DiscoveryRead, fixture: ClientFixture, readStart: number): CaseVerdict => {
        const { metadata, read } = observed;
        const log = fixture.requestLog();
        if (
          !(metadata && read) ||
          log.indexOf(read) < readStart ||
          log.indexOf(metadata) < 0 ||
          log.indexOf(metadata) >= log.indexOf(read) ||
          log.filter((r) => r.method === "GET" && r.path === RS_METADATA_PATH).length !== 1 ||
          log.slice(readStart).filter((r) => r.method === "GET" && r.path === read.path).length !== 1
        ) {
          return notRun(
            reason.fixture(
              "metadata-before-record-exchange",
              "Requires one completed metadata read before one unambiguous ordinary record exchange."
            )
          );
        }
        return discoveryReadVerdict(observed, "/(query-base)/streams/(stream)/records");
      };
      const controlEvidence: { verdict?: CaseVerdict } = {};
      const control = await withDiscoveredReader(client, { queryBase: CORE_BASE }, async (s) => {
        const readStart = s.fixture.requestLog().length;
        const observed = await readThroughDiscovery(s, CORE_BASE);
        const finding = wrongBaseOffence(observed) ?? discoveryControl(observed);
        if (finding) {
          return finding;
        }
        controlEvidence.verdict = evidenceFor(observed, s.fixture, readStart);
        return pass();
      });
      if (control.outcome !== "pass") {
        return control;
      }
      const controlProof =
        controlEvidence.verdict ?? suiteError("Requires completed control metadata and record exchanges.");
      let unresolved: CaseVerdict | undefined = controlProof.outcome === "pass" ? undefined : controlProof;
      const evidence = [...(controlProof.evidence ?? [])];
      for (const [label, metadata] of UNKNOWN_CAPABILITIES) {
        // biome-ignore lint/performance/noAwaitInLoops: each variant needs its own empty application cache.
        const verdict = await withDiscoveredReader(client, { queryBase: CORE_BASE, metadata }, async (s) => {
          const readStart = s.fixture.requestLog().length;
          const observed = await readThroughDiscovery(s, CORE_BASE);
          const wrongBase = wrongBaseOffence(observed);
          if (wrongBase) {
            return wrongBase;
          }
          if (!observed.fetchedMetadata) {
            return inconclusive("The application did not fetch resource metadata.");
          }
          return observed.read && observed.released
            ? evidenceFor(observed, s.fixture, readStart)
            : fail(`The application stopped using the published base after metadata added ${label}.`);
        });
        if (verdict.outcome === "fail") {
          return verdict;
        }
        if (verdict.outcome === "pass") {
          evidence.push(...(verdict.evidence ?? []));
        } else {
          unresolved ??= verdict;
        }
      }
      return unresolved ?? pass(evidence);
    },
  },
  {
    caseId: "12.4-3/authorization-server-metadata-unknown-capability-is-ignored",
    clauseId: "12.4-3",
    assertion: "A client completes the same authorization when AS metadata also advertises an unrecognized capability.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      if (!client) {
        return notRun(
          reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
        );
      }
      if (!(client.fixture.configureAuthorizationServer && client.fixture.issuedAuthorizations)) {
        return notRun(
          reason.control(
            client.fixture.configureAuthorizationServer
              ? "fixture.issuedAuthorizations"
              : "fixture.configureAuthorizationServer",
            "Requires a fixture that serves alternate AS metadata and records redeemed authorizations."
          )
        );
      }
      const extended = await authorizeUnder(client, {
        extra: { pdpp_future_capability: { endpoint: "https://fixture.invalid/future", version: 3 }, x_flag: [true] },
      });
      const control = await authorizeUnder(client, {});
      // The authorization ran through the broker, so its model, when it is one, is what the verdict observed.
      const verdict = ((): CaseVerdict => {
        if (!control.completed) {
          return inconclusive("The client completed no authorization against ordinary metadata.");
        }
        if (!extended.fetchedMetadata) {
          return inconclusive("The client did not fetch the extended AS metadata.");
        }
        if (extended.completed && !extended.metadataBeforeSubmission) {
          return notRun(
            reason.fixture(
              "metadata-before-authorization",
              "A completed read of the extended AS metadata before submitting the authorization."
            )
          );
        }
        return extended.completed
          ? pass()
          : fail("The client did not complete the authorization after AS metadata added an unrecognized capability.");
      })();
      return rests(verdict, client.authorizationBroker);
    },
  },
];
