// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Pass-through variants of the held-data cases. A client that declares it holds no record payload has no
// stored copy to read back, so these judge its own duties from what the suite can see on both sides of it:
// the pages it serves to its application (the use), and the requests it makes of the suite's authorization
// server peer (the attempts). An observed refusal always decides; a client that cannot be driven or
// observed leaves the case unverified with the input it lacks, never a pass.

import { createHash, randomBytes } from "node:crypto";
import type {
  ClientFixtureFault,
  ClientRequest,
  ClientUnderTest,
  CoreClientFixture,
} from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../harness/client-oauth.ts";
import { LIFECYCLE_RECOVERY } from "../harness/client-selection.ts";
import type { HeldDataPassThrough, PassThroughGrant } from "../harness/held-data-pass-through.ts";
import { servedPage } from "../harness/held-data-pass-through.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, notApplicable, unverified as notVerified, pass } from "../harness/runner.ts";
import { registerHeldDataReadback } from "./held-data-readbacks.ts";

const unverified = (detail: string): CaseVerdict => notVerified(`UNVERIFIED: ${detail}`);

const SOURCE = "Pass-through readback of the suite peer's request log";
const MINUTE = 60_000;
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
  private refusal: Refusal | undefined;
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
    this.fixture.configureFault(undefined);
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

  private fault(request: ClientRequest): ClientFixtureFault | undefined {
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
        return unverified("An authorization and resource server peer whose responses the suite controls.");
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
    : unverified("No page was served through the grant before the controlled failure.");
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
      return unverified("The controlled refusal of an ordinary record read was not reached.");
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
      ? unverified("No lifecycle query and no further use were observed after the refusal.")
      : pass();
  };

// ---------------------------------------------------------------------------
// Core, Client 9: an inactive token is not proof of revocation; grant_revoked stops requests
// ---------------------------------------------------------------------------

async function classifyRevoked(scene: Scene): Promise<CaseVerdict> {
  const { declared, peer } = scene;
  if (!declared.openGrant) {
    return unverified("A second, independent grant to show the client still works after the grant-level refusal.");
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
    return unverified("The explicit grant-level refusal was not observed for the grant.");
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
    : unverified("No independent working resource request after the grant-level refusal.");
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
    return unverified("The controlled inactive-token refusal was not reached.");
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
    return unverified("No lifecycle attempt was observed to fail.");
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
    return unverified("The token exchange that delivers a token without an authorization result was not reached.");
  }
  const reads = segment.filter(isRecordsRead).length;
  readback(
    `Token exchange without an authorization result and no answer to a lifecycle query: the client answered HTTP ${withheld.status} (accepted: ${withheld.ok ? "yes" : "no"}); ${reads} record requests followed.`
  );
  if (withheld.ok || reads > 0) {
    return fail("The client treated a grant as usable before it held a positive assessment for it.");
  }
  peer.lifecycleDown = false;
  const granted = await client.authorize(selection);
  readback(
    `A token response that returns the grant: the client answered HTTP ${granted.status} (accepted: ${granted.ok ? "yes" : "no"}).`
  );
  return granted.ok
    ? pass()
    : unverified(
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
    return unverified(
      "An application route that hands the client an erasure report to convey to the authorization server."
    );
  }
  peer.fixture.endGrant(grant.grantId, "delete");
  const recoveryToken = await peer.issueRecoveryToken(grant.grantId);
  if (!recoveryToken) {
    return unverified(
      "A lifecycle recovery token from the suite peer, which a public client needs to report after its grant ended."
    );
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
  end: "event: synthetic audit closes",
  scope: "invoice",
} as const;

export const retainedEventReportScenario: PassThroughScenario = async (scene) => {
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
  const answered = await grant.reportErasure({
    recoveryToken,
    report: "retained",
    reportedAt: new Date(Date.now() - MINUTE / 2).toISOString(),
    retainedUntil: LEGAL_RETENTION.end,
    retentionBasis: LEGAL_RETENTION.basis,
    retentionScope: LEGAL_RETENTION.scope,
  });
  const sent = reportsFor(scene.peer, grant.grantId, "retained");
  readback(
    `The application reported a legal retention that ends on an event; the client answered HTTP ${answered.status}; the peer recorded ${sent.length} retained reports.`
  );
  if (sent.length === 0) {
    return answered.status === 0 || answered.status >= 500
      ? unverified("The client's answer to the application's retained report was a transport failure, not a decision.")
      : fail(
          "The client conveyed no retained report when the obligation ends on an event, which Core lets the client record."
        );
  }
  return sent.every(
    (row) =>
      row.retained_until === LEGAL_RETENTION.end &&
      row.retention_basis === LEGAL_RETENTION.basis &&
      row.retention_scope === LEGAL_RETENTION.scope
  )
    ? pass()
    : fail("A `retained` report did not carry the end of the obligation as event text with its basis and scope.");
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
    return unverified("An application route that ends the grant with the owner's explicit delete choice.");
  }
  peer.lifecycleDown = true;
  peer.authorizationServerDown = true;
  const ended = await grant.disconnect("delete");
  if (!ended.ok) {
    return unverified(`The client did not take the owner's delete choice (HTTP ${ended.status}).`);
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
      return unverified(
        "A grant whose stored retention terms the suite sets, for a client that cannot take one the AS delivers."
      );
    }
    const control = await declared.openGrant({ retentionMaxDuration: "P7D" });
    const baselineRead = await control.readPage(declared.stream);
    if (!servedPage(baselineRead)) {
      return unverified("The valid retention control did not serve a page.");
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
      : unverified("The independent valid-retention control no longer served a page, so the comparison is lost.");
  };

/** A case whose pass-through judgement needs something only the client's own deployment exposes. */
export function pendingPassThrough(stored: ConformanceCase, input: string): ConformanceCase {
  return withPassThrough(stored, () => Promise.resolve(unverified(input)));
}
