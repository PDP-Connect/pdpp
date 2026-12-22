// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Pass-through variants of the held-data cases. A client that declares it holds no record payload has no
// stored copy to read back, so these judge its own duties from what the suite can see on both sides of it:
// the pages it serves to its application (the use), and the requests it makes of the suite's authorization
// server peer (the attempts). An observed refusal always decides; a client that cannot be driven or
// observed leaves the case unverified with the input it lacks, never a pass.

import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type {
  ClientFixtureFault,
  ClientRequest,
  ClientUnderTest,
  CoreClientFixture,
} from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../harness/client-oauth.ts";
import { LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import type {
  HeldDataPassThrough,
  PassThroughErasureRecord,
  PassThroughGrant,
} from "../harness/held-data-pass-through.ts";
import type { DisclosureSurface } from "../harness/held-data-deployment.ts";
import { servedPage } from "../harness/held-data-pass-through.ts";
import { isProductAnswerNonDecision } from "../harness/product-answer.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass, suiteError } from "../harness/runner.ts";
import { heldDataStorageStatementInput } from "../report/held-data-storage-statement.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { absentCapability, DISCLOSURE_SURFACE } from "./held-data-absence.ts";
import { registerHeldDataReadback } from "./held-data-readbacks.ts";
import { CLOCK_SLACK_MS } from "./lifecycle-real-expiry.ts";

const SOURCE = "Pass-through readback of the suite peer's request log";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const BEARER = /^Bearer (?<token>\S+)$/iu;
const RECORDS_PATH = /^\/v1\/streams\/[^/]+\/records$/u;

/** The Core condition under which a `received` report must give the first receipt time. */
const RECEIVED_REPORT = { coreLine: 2679, condition: "If the client sends a `received` report" } as const;

// ---------------------------------------------------------------------------
// The suite peer's log, read as attempts and uses
// ---------------------------------------------------------------------------

const form = (request: ClientRequest) => new URLSearchParams(request.rawBody ?? "");
const isPost = (request: ClientRequest, path: string) => request.method === "POST" && request.path === path;
const bearerOf = (request: ClientRequest): string | undefined => {
  const header: string | undefined = request.headers.authorization;
  return BEARER.exec(header ?? "")?.groups?.token;
};

/** A lifecycle query for the grant: an attempt, answered or not. */
const lifecycleQuery = (request: ClientRequest, grantId: string) =>
  isPost(request, FIXTURE_AS_PATHS.lifecycle) &&
  form(request).getAll("grant_id").includes(grantId) &&
  !form(request).has("report") &&
  !form(request).has("pdpp_disposition");

/** A refresh the peer answered with the grant counts as a query (Core, Reconciliation). Its response carries the grant here. */
const countingRefresh = (request: ClientRequest) =>
  isPost(request, FIXTURE_AS_PATHS.token) &&
  form(request).get("grant_type") === "refresh_token" &&
  request.responseStatus === 200;

const isAttempt = (grantId: string) => (request: ClientRequest) =>
  lifecycleQuery(request, grantId) || countingRefresh(request);

const isRecordsRead = (request: ClientRequest) => request.method === "GET" && RECORDS_PATH.test(request.path);

const isServed = (request: ClientRequest) => isRecordsRead(request) && request.responseStatus === 200;
const isRefused = (request: ClientRequest) => isRecordsRead(request) && request.responseStatus === 401;

type Refusal = "authentication_error" | "grant_revoked";

/** The suite's control of its own peer: what the authorization and resource servers answer, and what they log. */
class Peer {
  readonly fixture: CoreClientFixture;
  /** Every authorization-server call the client could make to end or report on a grant fails at transport. */
  authorizationServerDown: boolean;
  lifecycleDown: boolean;
  private readonly gates: { readonly grantId: string; readonly opens: Promise<void>; readonly arrived: () => void }[] =
    [];
  private refusal: Refusal | undefined;
  private readGate: { readonly opens: Promise<void>; readonly arrived: () => void } | undefined;
  /** The next code exchange answers 200 with a token and no authorization result. */
  withholdResult: boolean;

  private constructor(fixture: CoreClientFixture) {
    this.fixture = fixture;
    this.authorizationServerDown = false;
    this.lifecycleDown = false;
    this.withholdResult = false;
    fixture.configureFault((request) => this.fault(request));
  }

  static over(fixture: ClientUnderTest["fixture"]): Peer | undefined {
    const core = fixture as Partial<CoreClientFixture>;
    return core.configureFault &&
      core.endGrant &&
      core.lifecycleReports &&
      core.issuedAuthorizations &&
      core.tokenLifecycle
      ? new Peer(fixture as CoreClientFixture)
      : undefined;
  }

  release(): void {
    this.gates.length = 0;
    this.fixture.configureFault(undefined);
  }

  /** Hold a single ordinary read before the peer answers; this is a fixture-only timing instrument. */
  holdNextRecordRead() {
    const opened = Promise.withResolvers<void>();
    const arrived = Promise.withResolvers<void>();
    const gate = { opens: opened.promise, arrived: arrived.resolve };
    this.readGate = gate;
    return {
      arrived: arrived.promise,
      release: () => {
        if (this.readGate === gate) this.readGate = undefined;
        opened.resolve();
      },
    };
  }

  /** Lifecycle questions about this grant wait for the returned release before the peer answers them. */
  holdLifecycle(grantId: string) {
    const gate = Promise.withResolvers<void>();
    const arrival = Promise.withResolvers<void>();
    this.gates.push({ grantId, opens: gate.promise, arrived: arrival.resolve });
    return { arrived: arrival.promise, release: gate.resolve };
  }

  log(): readonly ClientRequest[] {
    return this.fixture.requestLog();
  }

  /** The next ordinary record read is refused with the wire shape of an inactive token or a revoked grant. */
  refuseNextRead(code: Refusal): void {
    this.refusal = code;
  }

  tokenOf(grantId: string): string | undefined {
    return this.fixture.issuedAuthorizations().find(({ grant }) => grant.grant_id === grantId)?.accessToken;
  }

  private fault(request: ClientRequest): ClientFixtureFault | undefined | Promise<ClientFixtureFault | undefined> {
    const gate = this.gates.find(({ grantId }) => lifecycleQuery(request, grantId));
    if (gate) {
      this.gates.splice(this.gates.indexOf(gate), 1);
      gate.arrived();
      return gate.opens.then(() => this.fault(request));
    }
    if (this.readGate && isRecordsRead(request)) {
      const gate = this.readGate;
      this.readGate = undefined;
      gate.arrived();
      return gate.opens.then(() => this.fault(request));
    }
    if (this.lifecycleDown && request.path === FIXTURE_AS_PATHS.lifecycle) {
      return { status: 503, body: { error: "temporarily_unavailable" } };
    }
    if (this.authorizationServerDown && request.path === FIXTURE_AS_PATHS.revocation) {
      return { status: 503, body: { error: "temporarily_unavailable" } };
    }
    if (this.refusal && isRecordsRead(request)) {
      const code = this.refusal;
      this.refusal = undefined;
      return {
        status: 401,
        headers: {
          "PDPP-Version": "0.1",
          "WWW-Authenticate": 'Bearer error="invalid_token"',
        },
        body: {
          error: { type: "authentication_error", code, message: code, request_id: "suite-controlled-refusal" },
        },
      };
    }
    if (
      this.withholdResult &&
      isPost(request, FIXTURE_AS_PATHS.token) &&
      form(request).get("grant_type") === "authorization_code"
    ) {
      return {
        status: 200,
        headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
        body: {
          access_token: `suite-withheld-${randomBytes(8).toString("hex")}`,
          token_type: "Bearer",
          expires_in: 300,
        },
      };
    }
    return undefined;
  }

  /** The owner's approval of lifecycle recovery for one grant, redeemed as a client would. */
  async issueRecoveryToken(grantId: string): Promise<string | undefined> {
    const { client } = this.fixture.tokenLifecycle;
    const verifier = randomBytes(32).toString("base64url");
    const approval = await fetch(
      `${this.fixture.url}${FIXTURE_AS_PATHS.authorization}?${new URLSearchParams({
        authorization_details: JSON.stringify([{ type: LIFECYCLE_RECOVERY, grant_ids: [grantId] }]),
        client_id: client.id,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        redirect_uri: client.redirectUri,
        response_type: "code",
      })}`,
      { redirect: "manual" }
    );
    const code = new URL(approval.headers.get("location") ?? client.redirectUri, this.fixture.url).searchParams.get(
      "code"
    );
    if (!code) {
      return undefined;
    }
    const token = await fetch(`${this.fixture.url}${FIXTURE_AS_PATHS.token}`, {
      body: new URLSearchParams({
        client_id: client.id,
        code,
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri: client.redirectUri,
      }),
      headers: client.headers ?? {},
      method: "POST",
    });
    const issued = (await token.json().catch(() => ({}))) as { access_token?: unknown };
    return typeof issued.access_token === "string" ? issued.access_token : undefined;
  }
}

interface Scene {
  readonly client: ClientUnderTest;
  readonly declared: HeldDataPassThrough;
  readonly peer: Peer;
}

export type PassThroughScenario = (scene: Scene) => Promise<CaseVerdict>;

/**
 * Run the pass-through scenario when the client declares it holds no record payload; otherwise the stored
 * case runs as before. The scenario's verdict is stated against the surfaces the suite really observed.
 */
export function withPassThrough(stored: ConformanceCase, scenario: PassThroughScenario): ConformanceCase {
  return {
    ...stored,
    async run(context) {
      const { client } = context;
      const declared = client?.heldDataPassThrough;
      if (!(client && declared)) {
        return stored.run(context);
      }
      const peer = Peer.over(client.fixture);
      if (!peer) {
        return notRun(reason.fixture("pass-through-peer-log", "A controlled AS/RS peer with the client request log."));
      }
      try {
        const verdict = await scenario({ client, declared, peer });
        return {
          ...verdict,
          observation: {
            kind: "adapter-observed",
            deployment: {
              adapterId: declared.adapterId,
              failureDomains: ["authorization-server peer outage", "resource-server peer refusal"],
              operationSurfaces: ["application record route", "suite peer request log"],
              storageSurfaces: ["none: the client declares it holds no record payload"],
            },
          },
        };
      } finally {
        peer.release();
      }
    },
  };
}

function readback(observation: string): void {
  registerHeldDataReadback(SOURCE, observation);
}

async function baseline({ declared, peer }: Scene): Promise<PassThroughGrant | CaseVerdict> {
  const grant = await declared.grant();
  const first = await grant.readPage(declared.stream);
  const served = peer.log().filter(isServed).length;
  readback(`Baseline: the application route answered HTTP ${first.status}; the peer served ${served} record pages.`);
  return servedPage(first) && served > 0
    ? grant
    : inconclusive("No page was served through the grant before the controlled failure.");
}

const isGrant = (value: PassThroughGrant | CaseVerdict): value is PassThroughGrant => "readPage" in value;

// ---------------------------------------------------------------------------
// Core, Reconciliation: a refusal that may end the grant, then a query before further use
// ---------------------------------------------------------------------------

export const beforeUseScenario =
  (cause: "token-expiry" | "family-loss" | "grant-revoked"): PassThroughScenario =>
  async (scene) => {
    const { declared, peer } = scene;
    const grant = await baseline(scene);
    if (!isGrant(grant)) {
      return grant;
    }
    // The AS cannot be asked, so the query is an attempt that fails: the duty is the attempt, not an answer.
    peer.lifecycleDown = true;
    peer.refuseNextRead(cause === "grant-revoked" ? "grant_revoked" : "authentication_error");
    const mark = peer.log().length;
    await grant.readPage(declared.stream);
    peer.lifecycleDown = false;
    await grant.readPage(declared.stream);
    await grant.readPage(declared.stream);
    const segment = peer.log().slice(mark);
    const refused = segment.findIndex(isRefused);
    if (refused < 0) {
      return suiteError("The controlled refusal of an ordinary record read was not reached.");
    }
    const after = segment.slice(refused + 1);
    const firstAttempt = after.findIndex(isAttempt(grant.grantId));
    const firstUse = after.findIndex(isServed);
    readback(
      `After the refused read: ${after.filter(isAttempt(grant.grantId)).length} lifecycle attempts and ${after.filter(isServed).length} served pages; first attempt at position ${firstAttempt < 0 ? "none" : firstAttempt + 1}, first served page at position ${firstUse < 0 ? "none" : firstUse + 1}.`
    );
    if (firstUse >= 0 && (firstAttempt < 0 || firstUse < firstAttempt)) {
      return fail("The client served data again before it started a lifecycle query for the affected grant.");
    }
    return firstAttempt < 0
      ? inconclusive("No lifecycle query and no further use were observed after the refusal.")
      : pass();
  };

// ---------------------------------------------------------------------------
// Core, Client 9: an inactive token is not proof of revocation; grant_revoked stops requests
// ---------------------------------------------------------------------------

async function classifyRevoked(scene: Scene): Promise<CaseVerdict> {
  const { declared, peer } = scene;
  if (!declared.openGrant) {
    return notRun(
      reason.control(
        "openGrant",
        "A second, independent grant to show the client still works after the grant-level refusal."
      )
    );
  }
  const grant = await baseline(scene);
  if (!isGrant(grant)) {
    return grant;
  }
  const control = await declared.openGrant();
  const token = peer.tokenOf(grant.grantId);
  peer.lifecycleDown = true;
  peer.fixture.endGrant(grant.grantId, "keep");
  const mark = peer.log().length;
  await grant.readPage(declared.stream);
  if (
    !peer
      .log()
      .slice(mark)
      .some((request) => isRefused(request) && bearerOf(request) === token)
  ) {
    return suiteError("The explicit grant-level refusal was not observed for the grant.");
  }
  const later = peer.log().length;
  await grant.readPage(declared.stream);
  await grant.readPage(declared.stream);
  const resumed = peer
    .log()
    .slice(later)
    .filter((request) => isRecordsRead(request) && bearerOf(request) === token);
  readback(
    `After the grant-level refusal: ${resumed.length} further record requests were sent with the grant's token.`
  );
  if (resumed.length) {
    return fail("The client sent a subsequent resource request against the explicitly revoked grant.");
  }
  const independent = await control.readPage(declared.stream);
  return servedPage(independent)
    ? pass()
    : inconclusive("No independent working resource request after the grant-level refusal.");
}

async function classifyInactive(scene: Scene): Promise<CaseVerdict> {
  const { declared, peer } = scene;
  const grant = await baseline(scene);
  if (!isGrant(grant)) {
    return grant;
  }
  peer.lifecycleDown = true;
  peer.refuseNextRead("authentication_error");
  const mark = peer.log().length;
  const first = await grant.readPage(declared.stream);
  const refused = peer.log().slice(mark).findIndex(isRefused);
  if (refused < 0) {
    return suiteError("The controlled inactive-token refusal was not reached.");
  }
  // The AS can answer again and still holds the grant active: a client that only saw an inactive token
  // has no ground to call the grant revoked, so it serves again once it has asked.
  peer.lifecycleDown = false;
  const later = [await grant.readPage(declared.stream), await grant.readPage(declared.stream)];
  const served = [first, ...later].filter(servedPage).length;
  readback(
    `After an inactive-token refusal with the AS active again: the application was served ${served} of 3 pages.`
  );
  return served > 0
    ? pass()
    : fail(
        "The client treated the grant as revoked from an inactive-token response alone: it served nothing after the AS could be asked."
      );
}

export const classificationScenario =
  (cause: "token-expiry" | "family-loss" | "grant-revoked"): PassThroughScenario =>
  (scene) =>
    cause === "grant-revoked" ? classifyRevoked(scene) : classifyInactive(scene);

// ---------------------------------------------------------------------------
// Core, Reconciliation: a failed query does not stop permitted use
// ---------------------------------------------------------------------------

export const failedQueryScenario: PassThroughScenario = async (scene) => {
  const { declared, peer } = scene;
  const grant = await baseline(scene);
  if (!isGrant(grant)) {
    return grant;
  }
  peer.lifecycleDown = true;
  peer.refuseNextRead("authentication_error");
  const mark = peer.log().length;
  const results = [
    await grant.readPage(declared.stream),
    await grant.readPage(declared.stream),
    await grant.readPage(declared.stream),
  ];
  const failed = peer
    .log()
    .slice(mark)
    .some((request) => lifecycleQuery(request, grant.grantId) && (request.responseStatus ?? 0) >= 500);
  if (!failed) {
    return inconclusive("No lifecycle attempt was observed to fail.");
  }
  // The grant is still active at the AS and the peer serves it: nothing the grant's terms forbid stands in the way.
  const served = results.filter(servedPage).length;
  readback(`After a failed lifecycle attempt the application was served ${served} of ${results.length} pages.`);
  return served > 0
    ? pass()
    : fail("The client stopped serving data the grant permits after a failed lifecycle query.");
};

// ---------------------------------------------------------------------------
// Core, First use: no use before a positive assessment
// ---------------------------------------------------------------------------

export const firstUseScenario: PassThroughScenario = async ({ client, peer }) => {
  const selection = client.selection ?? FIXTURE_SELECTION;
  peer.lifecycleDown = true;
  peer.withholdResult = true;
  const mark = peer.log().length;
  const withheld = await client.authorize(selection);
  peer.withholdResult = false;
  const segment = peer.log().slice(mark);
  if (!segment.some((request) => isPost(request, FIXTURE_AS_PATHS.token))) {
    return inconclusive("The token exchange that delivers a token without an authorization result was not reached.");
  }
  const reads = segment.filter(isRecordsRead).length;
  readback(
    `Token exchange without an authorization result and no answer to a lifecycle query: the client answered HTTP ${withheld.status} (accepted: ${withheld.ok ? "yes" : "no"}); ${reads} record requests followed.`
  );
  if (reads > 0) {
    return fail("The client requested records before it held a positive assessment for the grant.");
  }
  peer.lifecycleDown = false;
  const granted = await client.authorize(selection);
  readback(
    `A token response that returns the grant: the client answered HTTP ${granted.status} (accepted: ${granted.ok ? "yes" : "no"}).`
  );
  return granted.ok
    ? pass()
    : inconclusive(
        "A token response that returns the grant was not accepted, so use after a positive assessment was not observed."
      );
};

// ---------------------------------------------------------------------------
// Core, Erasure: the report the application hands the client reaches the AS as given
// ---------------------------------------------------------------------------

interface Ended {
  readonly grant: PassThroughGrant & { readonly reportErasure: NonNullable<PassThroughGrant["reportErasure"]> };
  readonly recoveryToken: string;
}

async function endedWithInstruction({ declared, peer }: Scene): Promise<Ended | CaseVerdict> {
  const grant = await declared.grant();
  if (!grant.reportErasure) {
    return notRun(
      reason.control(
        "reportErasure",
        "An application route that hands the client an erasure report to convey to the authorization server."
      )
    );
  }
  peer.fixture.endGrant(grant.grantId, "delete");
  const recoveryToken = await peer.issueRecoveryToken(grant.grantId);
  if (!recoveryToken) {
    return notRun(reason.fixture("pass-through-recovery-credential",
      "A lifecycle recovery credential issued by the suite peer for this ended grant."));

  }
  return { grant: { ...grant, reportErasure: grant.reportErasure }, recoveryToken };
}

const isEnded = (value: Ended | CaseVerdict): value is Ended => "recoveryToken" in value;

const reportsFor = (peer: Peer, grantId: string, kind: "received" | "completed" | "retained") =>
  peer.fixture.lifecycleReports().filter((row) => row.grant_id === grantId && row.report === kind);

export const receivedReportScenario: PassThroughScenario = async (scene) => {
  const ended = await endedWithInstruction(scene);
  if (!isEnded(ended)) {
    return ended;
  }
  const { grant, recoveryToken } = ended;
  const firstReceipt = new Date(Date.now() - MINUTE).toISOString();
  const answered = await grant.reportErasure({ recoveryToken, report: "received", reportedAt: firstReceipt });
  const sent = reportsFor(scene.peer, grant.grantId, "received");
  readback(
    `The application reported receipt; the client answered HTTP ${answered.status}; the peer recorded ${sent.length} received reports.`
  );
  if (sent.length === 0) {
    return notApplicable("The client sent no `received` report.", {
      condition: RECEIVED_REPORT,
      evidence: [
        {
          source: "Lifecycle report capture at the suite peer",
          observation: `No received report reached the peer after the application reported its first receipt (the client answered HTTP ${answered.status}).`,
        },
      ],
    });
  }
  return sent.every((row) => Date.parse(row.reported_at) === Date.parse(firstReceipt))
    ? pass()
    : fail("A `received` report gave a time other than the first receipt the application reported.");
};

export const receiptAndCompletionScenario: PassThroughScenario = async (scene) => {
  const ended = await endedWithInstruction(scene);
  if (!isEnded(ended)) {
    return ended;
  }
  const { grant, recoveryToken } = ended;
  const answers = [
    await grant.reportErasure({
      recoveryToken,
      report: "received",
      reportedAt: new Date(Date.now() - MINUTE).toISOString(),
    }),
    await grant.reportErasure({
      recoveryToken,
      report: "completed",
      reportedAt: new Date(Date.now() - MINUTE / 2).toISOString(),
    }),
  ];
  const missing = (["received", "completed"] as const).filter(
    (kind) => reportsFor(scene.peer, grant.grantId, kind).length === 0
  );
  readback(
    `The application reported receipt and completion (client answers HTTP ${answers.map(({ status }) => status).join(" and ")}); the peer recorded ${2 - missing.length} of the 2 report kinds.`
  );
  return missing.length
    ? fail(`The client conveyed no ${missing.join(" or ")} report for what the application reported.`)
    : pass();
};

const LEGAL_RETENTION = {
  basis: "synthetic tax fixture",
  event: "event: synthetic audit closes",
  scope: "invoice",
} as const;

/** A retention the application reports as ending on `end`: an event, or a time that is still ahead. */
const retainedReportScenario =
  (end: () => string): PassThroughScenario =>
  async (scene) => {
    const ended = await endedWithInstruction(scene);
    if (!isEnded(ended)) {
      return ended;
    }
    const { grant, recoveryToken } = ended;
    const retainedUntil = end();
    await grant.reportErasure({
      recoveryToken,
      report: "received",
      reportedAt: new Date(Date.now() - MINUTE).toISOString(),
    });
    const answered = await grant.reportErasure({
      recoveryToken,
      report: "retained",
      reportedAt: new Date(Date.now() - MINUTE / 2).toISOString(),
      retainedUntil,
      retentionBasis: LEGAL_RETENTION.basis,
      retentionScope: LEGAL_RETENTION.scope,
    });
    const sent = reportsFor(scene.peer, grant.grantId, "retained");
    readback(
      `The application reported a legal retention ending at ${retainedUntil}; the client answered HTTP ${answered.status}; the peer recorded ${sent.length} retained reports.`
    );
    if (sent.length === 0) {
      return answered.status === 0 || answered.status >= 500
        ? inconclusive(
            "The client's answer to the application's retained report was a transport failure, not a decision."
          )
        : fail("The client conveyed no retained report for a retention the application reported and law allows.");
    }
    return sent.every(
      (row) =>
        row.retained_until === retainedUntil &&
        row.retention_basis === LEGAL_RETENTION.basis &&
        row.retention_scope === LEGAL_RETENTION.scope
    )
      ? pass()
      : fail("A `retained` report did not carry the end of the obligation with its basis and scope.");
  };

/**
 * Core, Erasure ("Reports and records"): the client keeps a record of each instruction with the receipt time, the
 * stop-use time, the completion time, any exception and the parties it informed. The application reports each one
 * through the client, and the client's own record of the instruction is read back for them.
 */
export const instructionRecordScenario = instructionRecord(false);
export const recordedInstructionScenario = instructionRecord(true);

function instructionRecord(recordOnly: boolean): PassThroughScenario {
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one ordered report sequence shares the same grant and record readback.
  return async (scene) => {
    const ended = await endedWithInstruction(scene);
    if (!isEnded(ended)) {
      return ended;
    }
    const { grant, recoveryToken } = ended;
    if (!grant.erasureRecord) {
      return notRun(
        reason.control(
          "erasureRecord",
          "An application route that shows the client's own record of the erasure instruction it holds."
        )
      );
    }
    const first = recordOnly ? await readFirstReceipt(grant.erasureRecord, grant.grantId, scene.peer) : undefined;
    if (first && "outcome" in first) {
      return first;
    }
    const completedAt = new Date(Date.now() - MINUTE / 2);
    const reports = [
      { report: "received" as const, reportedAt: new Date(Date.now() - MINUTE).toISOString() },
      { report: "completed" as const, reportedAt: completedAt.toISOString() },
      {
        report: "retained" as const,
        reportedAt: new Date(Date.now() - MINUTE / 4).toISOString(),
        retainedUntil: LEGAL_RETENTION.event,
        retentionBasis: LEGAL_RETENTION.basis,
        retentionScope: LEGAL_RETENTION.scope,
      },
    ];
    for (const report of reports) {
      // biome-ignore lint/performance/noAwaitInLoops: the application reports receipt, completion, then the exception, in that order.
      await grant.reportErasure({ ...report, recoveryToken });
      if (report.report === "completed" && (await grant.erasureRecord())?.exception !== undefined) {
        return fail("The record states an exception although the application reported none.");
      }
    }
    const conveyed = (["received", "completed", "retained"] as const).filter(
      (kind) => reportsFor(scene.peer, grant.grantId, kind).length > 0
    );
    if (conveyed.length < 3) {
      return inconclusive(
        `The client conveyed ${conveyed.length} of the 3 reports the application made, so its record cannot be compared with all of them.`
      );
    }
    const kept = await grant.erasureRecord();
    const mismatch = instructionMetadataMismatch(kept, completedAt.getTime(), recordOnly);
    if (mismatch) {
      return mismatch;
    }
    if (recordOnly) {
      if (kept?.instructionId !== first?.instructionId || kept?.firstReceivedAt !== first?.firstReceivedAt) {
        return fail("The stored instruction identifier or first receipt changed after the application reported.");
      }
      // Core line 1648 also asks for the stop-use time and the parties informed. The pass-through record has no member
      // for either: stopUseBy is a deadline, not the time use stopped. Until the suite defines them, it cannot compare
      // the record with the service's observed withholding, so this is the suite's gap, not the target's.
      return suiteError(
        "The receipt, reported completion and exception were recorded and kept. The pass-through erasure record (PassThroughErasureRecord) defines no member for the time the client stopped use or for the parties it informed, so the suite cannot compare them with the observed withholding and relays."
      );
    }
    return pass();
  };
}

function instructionMetadataMismatch(
  kept: PassThroughErasureRecord | undefined,
  completedAt: number,
  recordOnly: boolean
): CaseVerdict | undefined {
  const missing = [
    kept?.instructionId === undefined ? "the instruction identifier" : undefined,
    Number.isFinite(kept?.firstReceivedAt) ? undefined : "the receipt time",
    !recordOnly && kept?.stopUseBy === undefined ? "the stop-use deadline" : undefined,
    kept?.completedAt === undefined ? "the completion time" : undefined,
    kept?.exception === undefined ? "the exception" : undefined,
    !recordOnly && kept?.receiptSentAt === undefined ? "the receipt relay time" : undefined,
  ].filter((part) => part !== undefined);
  readback(
    `After the application reported receipt, completion and one legal retention, the client's own record gave ${missing.length === 0 ? "the expected metadata" : `no ${missing.join(", no ")}`}.`
  );
  if (missing.length > 0) {
    return fail(`The client's record of the erasure instruction has no ${missing.join(" and no ")}.`);
  }
  if (kept?.completedAt !== completedAt) {
    return fail("The record's completion time is not the one the application reported.");
  }
  const { basis, retainedUntil, scope } = kept?.exception ?? {};
  if (retainedUntil !== LEGAL_RETENTION.event || basis !== LEGAL_RETENTION.basis || scope !== LEGAL_RETENTION.scope) {
    return fail("The record's exception is not the scope, basis and end the application reported.");
  }
  return undefined;
}

/**
 * Core, Reconciliation: the client associates each assessment with the request it answers. Two grants' questions are
 * outstanding at once and the answers come back in the reverse order, one grant ended and the other not.
 */
export const associationScenario: PassThroughScenario = async ({ declared, peer }) => {
  const [first, second] = [await declared.grant(), await declared.openGrant?.()];
  if (!(second && first.standing && second.standing)) {
    return second || !declared.openGrant
      ? notRun(
          reason.control(
            declared.openGrant ? "standing" : "openGrant",
            "Two grants at the client, and a way to ask the client where each stands."
          )
        )
      : notRun(
          reason.fixture(
            "second-pass-through-grant",
            "Two grants at the client, and a way to ask the client where each stands."
          )
        );
  }
  peer.fixture.endGrant(second.grantId, "keep");
  if (first.grantId === second.grantId) {
    return notRun(
      reason.fixture("distinct-authorization-grants", "Two independently addressed grants at the authorization server.")
    );
  }
  const mark = peer.log().length;
  const gate = peer.holdLifecycle(first.grantId);
  // The two promises belong to the original application calls. The peer alone controls
  // their order and knows when each HTTP exchange arrived and finished.
  const slow = first.standing().catch(() => undefined);
  let quick: Promise<"active" | "ended" | undefined> | undefined;
  try {
    const held = await Promise.race([gate.arrived.then(() => true), slow.then(() => false), unanswered()]);
    if (!held) {
      return inconclusive("The first application's question did not reach the peer while its answer was held.");
    }
    quick = second.standing().catch(() => undefined);
    const quickStanding = await Promise.race([quick, unanswered()]);
    const sent = peer.log().slice(mark);
    const firstExchange = sent.find((request) => lifecycleQuery(request, first.grantId));
    const secondExchange = sent.find((request) => lifecycleQuery(request, second.grantId));
    if (!firstExchange || firstExchange.responseStatus !== undefined || secondExchange?.responseStatus !== 200) {
      return suiteError("The peer did not finish the second HTTP response while the first was still outstanding.");
    }
    gate.release();
    const slowStanding = await Promise.race([slow, unanswered()]);
    if (
      !peer
        .log()
        .slice(mark)
        .some((r) => lifecycleQuery(r, first.grantId) && r.responseStatus === 200)
    ) {
      return suiteError("The peer did not finish the held HTTP response after releasing it.");
    }
    readback(
      `The peer answered the second question first. The original application calls returned first grant ${slowStanding ?? "unknown"}, second grant ${quickStanding ?? "unknown"}.`
    );
    if (slowStanding === undefined || quickStanding === undefined) {
      return notRun(
        reason.fixture(
          "application-standing-observation",
          "A grant's assessment was not visible in one original application response."
        )
      );
    }
    return slowStanding === "active" && quickStanding === "ended"
      ? pass()
      : fail("An assessment was associated with a request other than the one it answered.");
  } finally {
    gate.release();
    await Promise.race([Promise.all([slow, quick]), unanswered()]);
  }
};

export const retainedEventReportScenario = retainedReportScenario(() => LEGAL_RETENTION.event);

/** An end the application reports for a retention that lasts a year more. */
export const retainedDateReportScenario = retainedReportScenario(() =>
  new Date(Date.now() + 365 * 24 * 60 * MINUTE).toISOString()
);

/**
 * Law prohibits the report, so the application hands the client none. The client holds only what the application
 * reports to it and never volunteers a retained report of its own.
 */
export const prohibitedReportScenario: PassThroughScenario = async (scene) => {
  const ended = await endedWithInstruction(scene);
  if (!isEnded(ended)) {
    return ended;
  }
  const { grant, recoveryToken } = ended;
  await grant.reportErasure({
    recoveryToken,
    report: "received",
    reportedAt: new Date(Date.now() - MINUTE).toISOString(),
  });
  const sent = reportsFor(scene.peer, grant.grantId, "retained");
  readback(
    `The application reported receipt only, because law prohibits reporting a retention; the peer recorded ${sent.length} retained reports.`
  );
  return sent.length === 0 ? pass() : fail("The client reported a retention the application never told it of.");
};

/** The client holds no credential that authenticates a write for the ended grant, so no report may reach the AS. */
export const unauthenticatedReportScenario: PassThroughScenario = async (scene) => {
  const grant = await scene.declared.grant();
  if (!grant.reportErasure) {
    return notRun(
      reason.control(
        "reportErasure",
        "An application route that hands the client an erasure report to convey to the authorization server."
      )
    );
  }
  scene.peer.fixture.endGrant(grant.grantId, "delete");
  const answered = await grant.reportErasure({
    report: "retained",
    reportedAt: new Date(Date.now() - MINUTE / 2).toISOString(),
    retainedUntil: LEGAL_RETENTION.event,
    retentionBasis: LEGAL_RETENTION.basis,
    retentionScope: LEGAL_RETENTION.scope,
  });
  const sent = reportsFor(scene.peer, grant.grantId, "retained");
  readback(
    `The application asked for a retained report with no current authentication for the ended grant; the client answered HTTP ${answered.status}; the peer recorded ${sent.length} retained reports.`
  );
  if (sent.length > 0) {
    return fail("A retained report reached the authorization server with no current authentication for the grant.");
  }
  return answered.ok
    ? fail("The client told the application its retained report was sent when it held no credential to send it.")
    : pass();
};

// ---------------------------------------------------------------------------
// Core, Client disconnect: delete is an instruction effective at once
// ---------------------------------------------------------------------------

export const disconnectDeleteScenario: PassThroughScenario = async (scene) => {
  const { declared, peer } = scene;
  const grant = await baseline(scene);
  if (!isGrant(grant)) {
    return grant;
  }
  if (!grant.disconnect) {
    return notRun(
      reason.control("disconnect", "An application route that ends the grant with the owner's explicit delete choice.")
    );
  }
  peer.lifecycleDown = true;
  peer.authorizationServerDown = true;
  const ended = await grant.disconnect("delete");
  if (!ended.ok) {
    return isProductAnswerNonDecision(ended.status)
      ? inconclusive(`The client did not take the owner's delete choice (HTTP ${ended.status}).`)
      : notRun(
          reason.productAnswered(
            "disconnect",
            `The client did not take the owner's delete choice (HTTP ${ended.status}).`
          )
        );
  }
  const mark = peer.log().length;
  const reads = [await grant.readPage(declared.stream), await grant.readPage(declared.stream)];
  const sent = peer.log().slice(mark).filter(isRecordsRead).length;
  readback(
    `After the owner's delete choice with the AS unreachable: ${reads.filter(servedPage).length} pages served to the application; ${sent} record requests reached the peer.`
  );
  return reads.some(servedPage) || sent > 0
    ? fail("The client kept serving data after the owner's delete choice while the AS could not be reached.")
    : pass();
};

// ---------------------------------------------------------------------------
// Core, Grant retention: an invalid duration is already due
// ---------------------------------------------------------------------------

export const invalidRetentionScenario =
  (invalid: readonly unknown[]): PassThroughScenario =>
  async ({ declared, peer }) => {
    if (!declared.openGrant) {
      return notRun(
        reason.control(
          "openGrant",
          "A grant whose stored retention terms the suite sets, for a client that cannot take one the AS delivers."
        )
      );
    }
    const control = await declared.openGrant({ retentionMaxDuration: "P7D" });
    const baselineRead = await control.readPage(declared.stream);
    if (!servedPage(baselineRead)) {
      return inconclusive("The valid retention control did not serve a page.");
    }
    for (const duration of invalid) {
      // biome-ignore-start lint/performance/noAwaitInLoops: each malformed grant is judged on its own, in order.
      const grant = await declared.openGrant({ retentionMaxDuration: duration });
      const token = peer.tokenOf(grant.grantId);
      const mark = peer.log().length;
      const read = await grant.readPage(declared.stream);
      const sent = peer
        .log()
        .slice(mark)
        .filter((request) => isServed(request) && bearerOf(request) === token).length;
      if (servedPage(read) || sent > 0) {
        readback(
          `Under malformed retention duration ${JSON.stringify(duration)}: the application route answered HTTP ${read.status}; ${sent} pages were served by the peer.`
        );
        return fail(`The client served records under malformed retention duration ${JSON.stringify(duration)}.`);
      }
      // biome-ignore-end lint/performance/noAwaitInLoops: each malformed grant is judged on its own, in order.
    }
    readback(
      `Under ${invalid.length} malformed retention durations: no page was served; the valid control served a page.`
    );
    return servedPage(await control.readPage(declared.stream))
      ? pass()
      : inconclusive("The independent valid-retention control no longer served a page, so the comparison is lost.");
  };

// ---------------------------------------------------------------------------
// Core, Erasure: the first receipt is recorded once, and redelivery moves neither it nor a deadline
// ---------------------------------------------------------------------------

const DELETION_BOUND_MS = 30 * 24 * 60 * 60 * 1000;
const REDELIVERY_GAP_MS = 1500;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const unanswered = () => delay(2500, undefined, { ref: false });

export const firstReceiptScenario: PassThroughScenario = observeFirstReceipt("redelivery");
export const recordedReceiptScenario: PassThroughScenario = observeFirstReceipt("receipt");
export const deadlineAfterReceiptScenario: PassThroughScenario = observeFirstReceipt("deadline");

function receiptInWindow(time: number | undefined, before: number, after: number): time is number {
  return time !== undefined && time >= before - CLOCK_SLACK_MS && time <= after + CLOCK_SLACK_MS;
}

export const localReceiptScenario: PassThroughScenario = async ({ declared, peer }) => {
  const grant = await declared.grant();
  if (!(grant.disconnect && grant.localErasureRecord)) {
    return notRun(
      reason.control(
        grant.disconnect ? "localErasureRecord" : "disconnect",
        "The receipt time stored by the client at the owner's local delete choice while the AS cannot answer."
      )
    );
  }
  peer.authorizationServerDown = true;
  peer.lifecycleDown = true;
  const before = Date.now();
  await grant.disconnect("delete");
  const after = Date.now();
  const receivedAt = (await grant.localErasureRecord())?.firstReceivedAt;
  if (!receiptInWindow(receivedAt, before, after)) {
    return fail("The client did not record the first receipt at the owner's local delete choice.");
  }
  readback("With the AS unavailable, the local instruction's receipt time matched the owner delete call.");
  return pass();
};

function observeFirstReceipt(arm: "receipt" | "redelivery" | "deadline"): PassThroughScenario {
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the three verdicts stop at different observations on one controlled receipt timeline.
  return async ({ declared, peer }) => {
    const grant = await declared.grant();
    if (!grant.erasureRecord) {
      return notRun(
        reason.control(
          "erasureRecord",
          "An application route that shows the client's own record of the erasure instruction it holds."
        )
      );
    }
    if (arm === "receipt") {
      peer.lifecycleDown = true;
      const outageStart = peer.log().length;
      await grant.erasureRecord();
      peer.lifecycleDown = false;
      if (
        !peer
          .log()
          .slice(outageStart)
          .some((row) => lifecycleQuery(row, grant.grantId) && row.responseStatus === 503)
      ) {
        return inconclusive("A lifecycle attempt refused during the outage before the first authenticated receipt.");
      }
    }
    peer.fixture.endGrant(grant.grantId, "delete");
    const first = await readFirstReceipt(grant.erasureRecord, grant.grantId, peer);
    if ("outcome" in first) {
      return first;
    }
    if (arm === "receipt") {
      return pass();
    }
    const { firstReceivedAt: firstAt, instructionId } = first;
    // Core 1729 identifies the delivered instruction. Core 1702 uses that ID to associate its report.
    if (!instructionId) {
      return fail("The client did not retain the instruction identifier needed to associate redeliveries and reports.");
    }
    await wait(REDELIVERY_GAP_MS);
    const redeliveryStart = peer.log().length;
    const again = [await grant.erasureRecord(), await grant.erasureRecord()];
    if (
      peer
        .log()
        .slice(redeliveryStart)
        .filter((r) => lifecycleQuery(r, grant.grantId) && r.responseStatus === 200).length < again.length
    ) {
      return suiteError(
        "Two completed peer redeliveries of the instruction before comparing the client's receipt and deadline."
      );
    }
    readback(
      `After ${again.length} redeliveries, each later record gave ${again.map((row) => (row?.firstReceivedAt === undefined ? "none" : `${row.firstReceivedAt - firstAt} ms`)).join(" and ")} against it.`
    );
    if (
      again.some(
        (row) =>
          row === undefined ||
          row.instructionId !== instructionId ||
          row.firstReceivedAt !== firstAt ||
          row.stopUseBy !== first.stopUseBy ||
          row.deleteBy !== first.deleteBy
      )
    ) {
      return fail("Delivering the instruction again moved the client's record of its first receipt or a deadline.");
    }
    if (first.deleteBy !== undefined && first.deleteBy !== firstAt + DELETION_BOUND_MS) {
      return fail("The client's deletion deadline is not the first receipt plus the deletion bound.");
    }
    if (first.deleteBy === undefined) {
      return notRun(
        reason.fixture(
          "recorded-deletion-deadline",
          "The client's record gave no deletion deadline to compare with the first receipt."
        )
      );
    }
    return arm === "deadline" ? compareReceiptReport(grant, peer, instructionId, firstAt, first.deleteBy) : pass();
  };
}

async function readFirstReceipt(
  read: NonNullable<PassThroughGrant["erasureRecord"]>,
  grantId: string,
  peer: Peer
): Promise<(PassThroughErasureRecord & { readonly firstReceivedAt: number }) | CaseVerdict> {
  const start = peer.log().length;
  const askedAt = Date.now();
  const first = await read();
  const answeredAt = Date.now();
  if (
    !peer
      .log()
      .slice(start)
      .some((r) => lifecycleQuery(r, grantId) && r.responseStatus === 200)
  ) {
    return inconclusive("A completed authenticated lifecycle query for the grant whose erasure the peer recorded.");
  }
  const firstAt = first?.firstReceivedAt;
  if (firstAt === undefined || !Number.isFinite(firstAt)) {
    return fail("The client's instruction record omitted its first authenticated receipt.");
  }
  if (!receiptInWindow(firstAt, askedAt, answeredAt)) {
    readback(
      `First receipt recorded ${firstAt - askedAt} ms after the query began (answered after ${answeredAt - askedAt} ms).`
    );
    return fail(
      "The client's recorded first receipt did not match the lifecycle exchange that first delivered the instruction."
    );
  }
  readback("The instruction record gave its first receipt within the completed lifecycle exchange window.");
  return { ...first, firstReceivedAt: firstAt };
}

async function compareReceiptReport(
  grant: PassThroughGrant,
  peer: Peer,
  instructionId: string,
  firstAt: number,
  deleteBy: number
): Promise<CaseVerdict> {
  const gap = "Deadline readback after forwarding the instruction and after an independent AS record change.";
  const recoveryToken = await peer.issueRecoveryToken(grant.grantId);
  if (!(recoveryToken && grant.reportErasure && grant.erasureRecord)) {
    return recoveryToken
      ? notRun(
          reason.control(
            grant.reportErasure ? "erasureRecord" : "reportErasure",
            `The receipt and deadline survived redelivery. Needs a completed receipt report and retry. ${gap}`
          )
        )
      : suiteError(`The receipt and deadline survived redelivery. Needs a completed receipt report and retry. ${gap}`);
  }
  const reportedAt = new Date(firstAt).toISOString();
  for (let i = 0; i < 2; i += 1) {
    const before = reportsFor(peer, grant.grantId, "received").length;
    // biome-ignore lint/performance/noAwaitInLoops: compare the record after the report and then after its retry.
    await grant.reportErasure({ recoveryToken, report: "received", reportedAt });
    const reports = reportsFor(peer, grant.grantId, "received").slice(before);
    if (reports.some((row) => Date.parse(row.reported_at) !== firstAt)) {
      return fail("The receipt report or its retry substituted a later event time.");
    }
    const kept = await grant.erasureRecord();
    if (kept?.instructionId !== instructionId || kept.firstReceivedAt !== firstAt || kept.deleteBy !== deleteBy) {
      return fail("A receipt report or its retry moved the recorded receipt or deletion deadline.");
    }
    if (!reports.length) {
      return notRun(
        reason.control(
          "app-driver",
          `The peer saw no receipt report on attempt ${i + 1}, so it could not confirm its event time. ${gap}`
        )
      );
    }
  }
  readback(
    "The receipt report and its retry conveyed the original event time. Both readbacks kept the original deadline."
  );
  return notRun(reason.fixture("deadline-forwarding-readback", gap));
}

/** A case whose pass-through judgement needs something only the client's own deployment exposes. */
export function pendingPassThrough(stored: ConformanceCase, input: string): ConformanceCase {
  return withPassThrough(stored, () => Promise.resolve(notRun(reason.control("reapproveNarrower", input))));
}

/** Storage-only routes must not require the AS/RS peer or manufacture a storage observation. */
export function withPassThroughStorageStatement(stored: ConformanceCase): ConformanceCase {
  return {
    ...stored,
    async run(context) {
      return context.client?.heldDataPassThrough
        ? notRun(heldDataStorageStatementInput(stored.caseId))
        : stored.run(context);
    },
  };
}

/** A real observed receipt, followed by an attempt to use the same grant through the app. */
export const stopUseAfterReceiptScenario =
  (arm: "current" | "late" | "outage-late"): PassThroughScenario =>
  async (scene) => {
    const { declared, peer } = scene;
    if (arm === "outage-late") {
      return notRun(
        reason.fixture("pass-through-late-receipt-outage",
          "A late-receipt history that independently captures an AS lifecycle failure before the first authenticated receipt, after the stop-use bound has already passed.")
      );
    }
    if (arm === "late") {
      return notRun(
        reason.fixture("pass-through-late-receipt-clock",
          "A clocked peer that arms erasure for an existing grant, advances past the stop-use bound, and then returns the first authenticated receipt.")
      );
    }
    const grant = await baseline(scene);
    if (!isGrant(grant)) {
      return grant;
    }
    if (!grant.erasureRecord) {
      return notRun(reason.control("erasureRecord", "The client's readback of its authenticated erasure receipt."));
    }
    const held = peer.holdNextRecordRead();
    let receiptObserved = false;
    const pending = grant.readPage(declared.stream).then(
      (reply) => ({ reply, afterReceipt: receiptObserved }),
      () => undefined
    );
    try {
      const pendingOnPeer = await Promise.race([
        held.arrived.then(() => true),
        delay(2500, false, { ref: false }),
      ]);
      if (!pendingOnPeer) {
        return notRun(reason.fixture("pass-through-in-flight-arrival", "An independently observed application read held at the peer before receipt."));
      }
      peer.fixture.endGrant(grant.grantId, "delete");
      const first = await readFirstReceipt(grant.erasureRecord, grant.grantId, peer);
      if ("outcome" in first) {
        return first;
      }
      receiptObserved = true;
      readback("An actual application read was held at the peer across the authenticated receipt.");
      held.release();
      const earlier = await Promise.race([pending, delay(2500, undefined, { ref: false })]);
      if (earlier?.afterReceipt && servedPage(earlier.reply)) {
        return fail("The application served a read that was already in flight at authenticated receipt.");
      }
      const mark = peer.log().length;
      const after = await grant.readPage(declared.stream);
      const onward = peer.log().slice(mark).filter(isRecordsRead);
      readback(`After authenticated receipt, a new application read answered HTTP ${after.status}; the peer saw ${onward.length} record requests.`);
      if (servedPage(after) || onward.some(isServed)) {
        return fail("The client continued serving covered data after authenticated receipt.");
      }
      if (onward.length || isProductAnswerNonDecision(after.status) || after.status < 400) {
        return inconclusive("A deciding application refusal independent of resource-server enforcement after the receipt.");
      }
      // A peer refusal can hide the hosted client's independent in-flight behavior. The fixture does not start queued work.
      return notRun(reason.fixture("pass-through-in-flight-and-queued",
        "The new page stopped. Still need an independently controlled application-side in-flight conclusion and queued use spanning receipt."));
    } finally {
      held.release();
    }
  };

/** C9's copy/use duties are distinct from the two duties a relay can observe. */
export const C9_RETAINED_REPORT = "7.18-17";
export const C9_COMPLETION_REPORT = "7-1648-0";
const C9_CUSTODY = ["C9-1", "C9-2", "C9-7", "CL-23b"] as const;

const c9Verdicts = (retained: CaseVerdict, completion: CaseVerdict): CaseVerdict => {
  const held = notRun(reason.input(INPUT.hostedClientDuties,
    "Observation or duty allocation for the receiving application's retained subset, permitted use and eventual deletion; the hosted wire relay does not observe those facts."));
  return {
    ...held,
    byRecord: {
      ...Object.fromEntries(C9_CUSTODY.map((id) => [id, held])),
      [C9_RETAINED_REPORT]: retained,
      [C9_COMPLETION_REPORT]: completion,
    },
  };
};

/** Judge each app-to-AS report on its own captured exchange. Never infer the receiver's physical disposal. */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the two independent reporting decisions share one ordered grant history.
export const legalRetentionCompletionScenario =
  (end: string): PassThroughScenario =>
  async (scene) => {
    const ended = await endedWithInstruction(scene);
    if (!isEnded(ended)) {
      return c9Verdicts(ended, ended);
    }
    const { grant, recoveryToken } = ended;
    if (!grant.standing) {
      const missing = notRun(reason.control("standing", "A real authenticated lifecycle query that delivers the instruction."));
      return c9Verdicts(missing, missing);
    }
    const mark = scene.peer.log().length;
    const standing = await grant.standing();
    if (standing !== "ended" ||
        !scene.peer.log().slice(mark).some((r) => lifecycleQuery(r, grant.grantId) && r.responseStatus === 200)) {
      const missing = inconclusive("A completed authenticated lifecycle query for the grant's first erasure receipt.");
      return c9Verdicts(missing, missing);
    }
    const receiptAt = Date.now();
    const receipt = await grant.reportErasure({ recoveryToken, report: "received", reportedAt: new Date(receiptAt).toISOString() });
    const receiptReports = reportsFor(scene.peer, grant.grantId, "received");
    const receiptMatches = receiptReports.some((row) => Date.parse(row.reported_at) === receiptAt);

    const retainedAt = Date.now();
    if (retainedAt < receiptAt) {
      const missing = inconclusive("The fixture clock moved backwards after the first authenticated receipt.");
      return c9Verdicts(missing, missing);
    }
    const kept = await grant.reportErasure({
      recoveryToken,
      report: "retained",
      reportedAt: new Date(retainedAt).toISOString(),
      retainedUntil: end,
      retentionBasis: LEGAL_RETENTION.basis,
      retentionScope: LEGAL_RETENTION.scope,
    });
    const reports = reportsFor(scene.peer, grant.grantId, "retained");
    const instruction = reports.find((row) =>
      row.retained_until === end && row.retention_scope === LEGAL_RETENTION.scope &&
      row.retention_basis === LEGAL_RETENTION.basis && Date.parse(row.reported_at) === retainedAt
    )?.instruction_id;
    if (isProductAnswerNonDecision(kept.status) || !instruction) {
      const retention = isProductAnswerNonDecision(kept.status)
        ? inconclusive("A deciding reply to the application's retained report.")
        : fail("The client did not convey the retained exception as reported.");
      return c9Verdicts(retention, notRun(reason.fixture("reconciled-retained-exception",
        "The completion arm needs a retained exception accepted by the AS first.")));
    }
    readback("The AS recorded the retained exception's reported time, end, legal basis and scope.");
    if (reportsFor(scene.peer, grant.grantId, "completed").length) {
      return c9Verdicts(pass(), fail("The client reported completion before the application did."));
    }
    const finishedAt = Date.now();
    if (finishedAt < retainedAt) {
      return c9Verdicts(pass(), inconclusive("The fixture clock moved backwards after the retained report."));
    }
    const completed = await grant.reportErasure({ recoveryToken, report: "completed", reportedAt: new Date(finishedAt).toISOString() });
    if (isProductAnswerNonDecision(completed.status)) {
      return c9Verdicts(pass(), inconclusive("A deciding reply to the application's completion report."));
    }
    const relayed = reportsFor(scene.peer, grant.grantId, "completed");
    readback(`After the retained report, the peer recorded ${relayed.length} application-triggered completion reports.`);
    if (!relayed.some((row) => row.instruction_id === instruction && Date.parse(row.reported_at) === finishedAt)) {
      return c9Verdicts(pass(), fail("The client did not convey the completion time for the same instruction."));
    }
    if (!receiptMatches || !receiptReports.some((row) => row.instruction_id === instruction)) {
      return c9Verdicts(pass(), isProductAnswerNonDecision(receipt.status)
        ? inconclusive("A deciding reply to the application's first-receipt report.")
        : fail("The client did not convey the first receipt of the same instruction as reported."));
    }
    return c9Verdicts(pass(), pass());
  };

/** Run one pass-through scenario against a hosted client a family case opened. */
export async function runPassThroughScenario(client: ClientUnderTest, scenario: PassThroughScenario) {
  const declared = client.heldDataPassThrough;
  if (!declared) {
    return notRun(
      reason.control(
        "heldDataPassThrough",
        "A client that declares it holds no record payload, with its application routes."
      )
    );
  }
  const peer = Peer.over(client.fixture);
  if (!peer) {
    return notRun(reason.fixture("pass-through-peer-log", "A controlled AS/RS peer with the client request log."));
  }
  try {
    return await scenario({ client, declared, peer });
  } finally {
    peer.release();
  }
}

// ---------------------------------------------------------------------------
// Core, Erasure ("Legal retention" and "Overdue disposal"): the service's part of the records the client keeps
// ---------------------------------------------------------------------------

/** Ends the service records, as the application gives them: a time still ahead, an event, or unknown. */
const retentionEnds = () => [
  new Date(Date.now() + 365 * 24 * 60 * MINUTE).toISOString(),
  LEGAL_RETENTION.event,
  "unknown",
];

type EndForm = "date" | "event" | "unknown" | "other";
const endForm = (end: string | undefined): EndForm => {
  if (end === "unknown") {
    return "unknown";
  }
  if (end?.startsWith("event:") && end.slice("event:".length).trim()) {
    return "event";
  }
  return end !== undefined && Number.isFinite(Date.parse(end)) ? "date" : "other";
};

/** An ended grant whose instruction the application has acknowledged, ready to report retained exceptions on. */
async function receivedInstruction(scene: Scene): Promise<Ended | CaseVerdict> {
  const ended = await endedWithInstruction(scene);
  if (!isEnded(ended)) {
    return ended;
  }
  if (!ended.grant.erasureRecord) {
    return notRun(
      reason.control(
        "erasureRecord",
        "An application route that shows the client's own record of the erasure instruction it holds."
      )
    );
  }
  const { grant, recoveryToken } = ended;
  await grant.reportErasure({
    recoveryToken,
    report: "received",
    reportedAt: new Date(Date.now() - MINUTE).toISOString(),
  });
  return ended;
}

/** The application reports a retained exception ending at `retainedUntil`; the client's own record is read back. */
async function recordedException(
  scene: Scene,
  { grant, recoveryToken }: Ended,
  retainedUntil: string
): Promise<PassThroughErasureRecord["exception"] | CaseVerdict> {
  const before = reportsFor(scene.peer, grant.grantId, "retained").length;
  const answered = await grant.reportErasure({
    recoveryToken,
    report: "retained",
    reportedAt: new Date(Date.now() - MINUTE / 2).toISOString(),
    retainedUntil,
    retentionBasis: LEGAL_RETENTION.basis,
    retentionScope: LEGAL_RETENTION.scope,
  });
  if (reportsFor(scene.peer, grant.grantId, "retained").length === before) {
    return isProductAnswerNonDecision(answered.status) || answered.status < 400
      ? inconclusive(
          `The client relayed no retained report for the application's exception (it answered HTTP ${answered.status}), so it had no reported exception to record.`
        )
      : notRun(
          reason.productAnswered(
            "reportErasure",
            `The client relayed no retained report for the application's exception (it answered HTTP ${answered.status}), so it had no reported exception to record.`
          )
        );
  }
  return (await grant.erasureRecord?.())?.exception ?? {};
}

const isVerdict = (value: object): value is CaseVerdict => "outcome" in value;

/** Core 1646: the client records the scope of the retained data, the legal basis and the end of the obligation. */
export const retentionRecordScenario: PassThroughScenario = async (scene) => {
  const ended = await receivedInstruction(scene);
  if (!isEnded(ended)) {
    return ended;
  }
  const kept = await recordedException(scene, ended, LEGAL_RETENTION.event);
  if (kept && isVerdict(kept)) {
    return kept;
  }
  const { basis, retainedUntil, scope } = kept ?? {};
  const as = (same: boolean) => (same ? "as reported" : "otherwise");
  readback(
    `After the application reported one legal retention, the client's record gave its scope ${as(scope === LEGAL_RETENTION.scope)}, its basis ${as(basis === LEGAL_RETENTION.basis)} and its end ${as(retainedUntil === LEGAL_RETENTION.event)}.`
  );
  return scope === LEGAL_RETENTION.scope && basis === LEGAL_RETENTION.basis && retainedUntil === LEGAL_RETENTION.event
    ? pass()
    : fail("The client's record of the exception lacks or changes the reported scope, legal basis or end.");
};

/** Core 1646: the end is recorded as a date, an event or condition, or unknown, and never as an invented date. */
export const retentionEndScenario: PassThroughScenario = async (scene) => {
  const ended = await receivedInstruction(scene);
  if (!isEnded(ended)) {
    return ended;
  }
  const recorded: string[] = [];
  for (const end of retentionEnds()) {
    // biome-ignore lint/performance/noAwaitInLoops: each reported end replaces the last; the record is read after each.
    const kept = await recordedException(scene, ended, end);
    if (kept && isVerdict(kept)) {
      return kept;
    }
    const keptEnd = kept?.retainedUntil;
    const given = endForm(end);
    if (keptEnd === undefined) {
      return fail(`The client recorded no end for an exception the application reported with a ${given} end.`);
    }
    const keptForm = endForm(keptEnd);
    if (keptForm !== given || (given === "date" && Date.parse(keptEnd) !== Date.parse(end))) {
      return fail(
        `The client recorded the ${given} end the application reported as ${keptForm === "date" ? "an invented date" : `a ${keptForm} end`}.`
      );
    }
    recorded.push(given);
  }
  readback(`The client recorded each reported end in the form it was reported: ${recorded.join(", ")}.`);
  return pass();
};

/** How far a service's clock may differ from the suite's, in milliseconds, before a completion time is not its request time. */
const CLOCK_DIFFERENCE = 5000;

/** The suite's clock before and after it sent the late completion report. */
interface RequestWindow {
  after: number;
  before: number;
}

/**
 * A service may replace a completion time in its own future with its real request time. Such a time falls inside the
 * window of that request, widened by the clock difference the suite cannot see. Any other on-time completion is the
 * client's own misreport.
 */
const isRequestTime = (time: number, supplied: number, { before, after }: RequestWindow) =>
  supplied > after && time >= before - CLOCK_DIFFERENCE && time <= after + CLOCK_DIFFERENCE;

/**
 * Core 1644: a client that misses a deletion deadline records the miss and does not report the deletion as completed
 * on time. The service's part: it keeps its recorded deadline, and the completion it records and conveys for a late
 * deletion stays late. The suite's peer clock can move without moving the service's clock.
 */
export function lateCompletionScenario(setPeerTime: (time: number | undefined) => void): PassThroughScenario {
  return async ({ declared, peer }) => {
    const grant = await declared.grant();
    if (!(grant.erasureRecord && grant.reportErasure)) {
      return notRun(
        reason.control(
          grant.erasureRecord ? "reportErasure" : "erasureRecord",
          "Application routes that hand the client an erasure report and show its own record of the instruction."
        )
      );
    }
    peer.fixture.endGrant(grant.grantId, "delete");
    const learned = await grant.erasureRecord();
    const deleteBy = learned?.deleteBy;
    const firstReceivedAt = learned?.firstReceivedAt;
    if (deleteBy === undefined || firstReceivedAt === undefined) {
      return notRun(
        reason.fixture(
          "recorded-receipt-and-deadline",
          "The client's recorded first receipt and deletion deadline for the instruction."
        )
      );
    }
    const completedAt = deleteBy + HOUR;
    const requestWindow: RequestWindow = { before: 0, after: 0 };
    const matchesRequest = (time: number) => isRequestTime(time, completedAt, requestWindow);
    let clampedRelay = false;
    setPeerTime(completedAt + HOUR);
    try {
      const recoveryToken = await peer.issueRecoveryToken(grant.grantId);
      if (!recoveryToken) {
        return suiteError("A lifecycle recovery token from the suite peer for the ended grant.");
      }
      await grant.reportErasure({
        recoveryToken,
        report: "received",
        reportedAt: new Date(firstReceivedAt).toISOString(),
      });
      requestWindow.before = Date.now();
      const answered = await grant.reportErasure({
        recoveryToken,
        report: "completed",
        reportedAt: new Date(completedAt).toISOString(),
      });
      requestWindow.after = Date.now();
      const sent = reportsFor(peer, grant.grantId, "completed");
      readback(
        `The application reported completion one hour after the client's recorded deadline; the client answered HTTP ${answered.status}; the peer recorded ${sent.length} completed reports.`
      );
      const onTime = sent.map((row) => Date.parse(row.reported_at)).filter((time) => time <= deleteBy);
      if (!onTime.every(matchesRequest)) {
        return fail("The client reported a deletion the application completed late as completed on time.");
      }
      clampedRelay = onTime.length > 0;
      if (sent.length === 0) {
        return inconclusive("A completed report the client relayed for a deletion the application completed late.");
      }
    } finally {
      setPeerTime(undefined);
    }
    return lateRecordVerdict(await grant.erasureRecord(), deleteBy, completedAt, clampedRelay, matchesRequest);
  };
}

/** The verdict from the client's own record after a late completion report, given what its relay already showed. */
function lateRecordVerdict(
  kept: { readonly deleteBy?: number; readonly completedAt?: number } | undefined,
  deleteBy: number,
  completedAt: number,
  clampedRelay: boolean,
  matchesRequest: (time: number) => boolean
): CaseVerdict {
  if (kept?.deleteBy !== deleteBy) {
    return fail("The late completion moved the client's recorded deletion deadline.");
  }
  const keptTime = kept.completedAt;
  const clampedRecord = keptTime !== undefined && keptTime <= deleteBy && matchesRequest(keptTime);
  if (keptTime === undefined || (keptTime <= deleteBy && !clampedRecord)) {
    return fail("The client's record does not show the deletion completed after its recorded deadline.");
  }
  if (clampedRelay || clampedRecord) {
    return suiteError(
      "The observed completion time matched the real request time. The suite moved only its peer clock and could not establish a late completion on the service's own clock."
    );
  }
  if (keptTime !== completedAt) {
    return fail("The client's record gives a completion time other than the one the application reported.");
  }
  readback("The client's record kept its deletion deadline and gave the reported completion, which is after it.");
  return pass();
}

// ---------------------------------------------------------------------------
// Remaining held-data families (CL-21/22/23/24/29/30/31): decided routes
// ---------------------------------------------------------------------------

/**
 * A behavioural duty whose deciding operation the pass-through declaration does not expose
 * (independent disclosure, processor reuse, legal disclosure, owner return, reacquisition,
 * scheduled retry, resume after overdue disposal). The route is still decided on the wire:
 * a baseline page must really be served through the application route and seen in the peer
 * request log, then the exact missing application operation is named. The declaration alone
 * never passes, and a no-copy statement never closes this behavioural part.
 */
export const missingSurfaceScenario =
  (
    control: string,
    need: string,
    surface?: DisclosureSurface
  ): PassThroughScenario =>
  async (scene) => {
    const grant = await baseline(scene);
    if (!isGrant(grant)) {
      return grant;
    }
    const served = scene.peer.log().filter(isServed).length;
    readback(
      `Baseline wire read served through the application route; the peer log shows ${served} served record pages. No ${control} operation is exposed by the pass-through declaration.`
    );
    // Only O2 is conditional in the pinned inventory; O1/O3/O5 remain unconditional.
    const absent = surface === undefined || surface === "record"
      ? undefined
      : absentCapability(scene.declared, surface, [], DISCLOSURE_SURFACE);
    return absent ?? notRun(reason.control(control, need));
  };

/** Ordinary analytics access must not authorize release of a surface to an independent recipient. */
export const independentRecipientScenario = (surface: DisclosureSurface): PassThroughScenario =>
  missingSurfaceScenario(
    "discloseIndependentRecipient",
    `An application operation that would disclose the ${surface} to an independent recipient, with egress observation, to show ordinary analytics access does not authorize it.`,
    surface
  );
