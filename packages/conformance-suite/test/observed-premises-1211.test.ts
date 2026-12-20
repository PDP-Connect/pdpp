// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Four records whose earlier cases could pass without observing what the record is about (6.12-14, 6.16-19: issuance
// history of a refused transaction; 6.12-15: a captured owner-facing explanation; 6.8-3: an issuer-bound metadata
// object). Each test pairs a server that shows the premise with one where the premise is missing: the missing premise
// is Not run, never a pass, which is where the earlier comparison went wrong.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { withExchangeLog } from "../src/harness/case-exchanges.ts";
import type { AuthorizationReviewEvent } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import type { OwnerSelectionResult, SelectionDecision, SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import {
  AUTHORIZATION_REVIEW_PRIVACY_CASES,
  authorizationEndpointOrigins,
  explanationWithheld,
} from "../src/tests/authorization-review-privacy.ts";
import { DATA_ACCESS, DATE_RANGE, PURPOSE_CODE, RETENTION } from "../src/tests/selection-request-shape.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";
import { family, reason, recordsOf } from "./declaration-deferral-kit.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

// ---------------------------------------------------------------------------------------------------------------------
// 6.12-14 and 6.16-19 (Core 1226, 1301): the checks complete before issuance, read from the transaction's issuance history.
// ---------------------------------------------------------------------------------------------------------------------

const clientId = "synthetic-client";
const chosen = "owner-selected";
const grant = {
  grant_id: "synthetic-grant",
  source: { id: FIXTURE.source },
  source_declaration: { version: FIXTURE.revision },
  streams: [
    {
      name: FIXTURE.stream,
      fields: [FIXTURE.floor, FIXTURE.minimum],
      required_fields: [FIXTURE.floor],
      instance_ids: [chosen],
      time_constraint: { field: FIXTURE.timeField, type: "date", ...DATE_RANGE },
    },
  ],
  purpose_code: PURPOSE_CODE,
  client: { client_id: clientId },
  retention: RETENTION,
  access_mode: "continuous",
};
// A loopback product: its owner grant listing, the client's request and the owner's decisions. Every request goes through
// the process's fetch, so the suite's recorder keeps it as it keeps a real adapter's.
const grantIds: string[] = ["pre-existing"];
let deniedQuery = "error=access_denied&state=synthetic-state";
let openHeader: Record<string, string> = {};
const product = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://loopback.invalid");
  request.resume();
  request.on("end", () => {
    if (request.method === "GET" && url.pathname === "/grants") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ grants: grantIds.map((grant_id) => ({ grant_id, status: "active" })) }));
    } else if (request.method === "POST" && url.pathname === "/owner/token") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ access_token: "owner-token", token_type: "Bearer" }));
    } else if (request.method === "POST" && url.pathname === "/token") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ access_token: "client-token", token_type: "Bearer" }));
    } else if (request.method === "POST" && url.pathname === "/authorize") {
      response.writeHead(201, { "content-type": "application/json", ...openHeader });
      response.end(JSON.stringify({ session_id: "synthetic-session" }));
    } else if (request.method === "POST" && url.pathname === "/deny") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ redirect_uri: `https://client.invalid/callback?${deniedQuery}` }));
    } else if (request.method === "POST" && url.pathname === "/approve") {
      response.writeHead(302, { location: "https://client.invalid/callback?code=synthetic-code&state=synthetic-state" });
      response.end();
    } else {
      response.writeHead(204).end();
    }
  });
});
let origin = "";
before(async () => {
  await new Promise<void>((resolve) => product.listen(0, "127.0.0.1", resolve));
  const address = product.address();
  assert.ok(address && typeof address !== "string");
  origin = `http://127.0.0.1:${address.port}`;
});
after(() => new Promise<void>((resolve) => product.close(() => resolve())));

async function listing() {
  const url = `${origin}/grants?client_id=${clientId}`;
  return { url, body: await (await fetch(url)).text() };
}
const post = async (path: string, body: unknown = {}) =>
  await fetch(`${origin}${path}`, { method: "POST", body: JSON.stringify(body), redirect: "manual" });
const openRequest = () => post("/authorize", { authorization_details: [{ type: DATA_ACCESS }] });

interface Arm {
  /** Where the first listing read is made: before the client's request (as required) or after it opened. */
  readonly readFirst?: "before-request" | "after-open";
  /** A grant the product writes during the arm, though the arm ends as `decision`. */
  readonly writes?: string;
  /** The owner decision request the product answers. */
  readonly decide?: "/approve" | "/deny";
  /** A client token answer the product gives during the arm. */
  readonly token?: boolean;
  /** The listing reads go to the suite; `unrecorded` hands it copies no exchange was made for. */
  readonly reads?: "made" | "unrecorded" | "none";
  /** The owner's read credential is minted once more after the last listing read (a credential, not a grant write). */
  readonly mintsAfterRead?: boolean;
}

/** One arm of a transaction on the loopback product, answering `decision` with its reads attached. */
async function transaction(arm: Arm, decision: SelectionDecision): Promise<SelectionDecision> {
  // The owner's own token, minted to read the listing: an owner credential, never the client's.
  await post("/owner/token", { source_id: "synthetic-source" });
  const first = arm.readFirst === "after-open" ? undefined : await listing();
  await openRequest();
  const late = first ?? (await listing());
  if (arm.writes) {
    grantIds.push(arm.writes);
  }
  await post(arm.decide ?? "/deny");
  if (arm.token) {
    await fetch(`${origin}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: "synthetic-code" }).toString(),
    });
  }
  const last = await listing();
  if (arm.mintsAfterRead) {
    await post("/owner/token", { source_id: "synthetic-source" });
    await post("/introspect", { token: "synthetic" });
  }
  const reads =
    arm.reads === "none"
      ? undefined
      : arm.reads === "unrecorded"
        ? { before: { url: late.url, body: '{"grants":[]}' }, after: { url: last.url, body: '{"grants":[]}' } }
        : { before: late, after: last };
  return { ...decision, ...(reads ? { issuanceReads: reads } : {}) };
}

const included = (issuance?: SelectionDecision["issuance"], issuedGrant: typeof grant = grant): SelectionDecision => ({
  outcome: { status: 200, body: { authorization_details: [{ type: DATA_ACCESS, grant: issuedGrant }] } },
  ...(issuance ? { issuance } : {}),
});
const refused = (issuance?: SelectionDecision["issuance"]): SelectionDecision => ({
  outcome: { status: 403, errorCode: "access_denied" },
  ...(issuance ? { issuance } : {}),
});

function runDeclined(caseId: string, control: () => Promise<SelectionDecision>, refusal: () => Promise<SelectionDecision>) {
  const scenario = SELECTION_RESOLUTION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(scenario, caseId);
  let submissions = 0;
  const fixture: SelectionFixture = {
    clientId,
    instanceId: chosen,
    submit: () => {
      const arm = submissions;
      submissions += 1;
      return Promise.resolve({
        outcome: { status: 200 },
        choose: () =>
          Promise.resolve(arm === 0 ? ({ review: { shown: {}, approve: control } } as OwnerSelectionResult) : null),
        chooseRouted: async () => ({ refusal: await refusal() }),
      });
    },
  };
  return scenario.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
}

const OLD = "AS-53/declining-required-stream-refuses-detail";
const HISTORY = "AS-53/declining-required-stream-issues-nothing";
let issued = 0;
/** The control: the product writes the grant its approval returns, between the two reads. */
const honestControl = () => {
  issued += 1;
  const own = { ...grant, grant_id: `synthetic-grant-${issued}` };
  return transaction({ writes: own.grant_id, decide: "/approve" }, included([{ phase: "approved", grant: own }], own));
};

test("6.12-14, 6.16-19: a supplied empty issuance list with no recorded reads passed before; now Not run", async () => {
  const old = await runDeclined(OLD, async () => included(), async () => refused());
  assert.equal(old.outcome, "pass", "the earlier case decides on the final access_denied only");
  // Round one's hollow: an adapter-supplied empty `issuance` beside a control naming its grant.
  const supplied = await runDeclined(HISTORY, async () => included([{ phase: "approved", grant }]), async () => refused([]));
  assert.equal(supplied.outcome, "not-run", JSON.stringify(supplied));
});

test("6.12-14, 6.16-19: an owner credential minted or a token introspected after the last listing read is no write to the grant history", async () => {
  issued += 1;
  const own = { ...grant, grant_id: `synthetic-grant-${issued}` };
  const control = () => transaction({ writes: own.grant_id, decide: "/approve", mintsAfterRead: true }, included([{ phase: "approved", grant: own }], own));
  const verdict = await runDeclined(HISTORY, control, () => transaction({ mintsAfterRead: true }, refused([])));
  assert.equal(verdict.outcome, "pass", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: listing copies no recorded exchange matches are Not run", async () => {
  const verdict = await runDeclined(HISTORY, honestControl, () => transaction({ reads: "unrecorded" }, refused([])));
  assert.equal(verdict.outcome, "not-run", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: a first read taken after the request opened (a grant written at open becomes baseline) is Not run", async () => {
  const verdict = await runDeclined(HISTORY, honestControl, () => transaction({ readFirst: "after-open" }, refused([])));
  assert.equal(verdict.outcome, "not-run", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: a control whose reads do not show the grant its approval returned is Not run", async () => {
  const verdict = await runDeclined(
    HISTORY,
    () => transaction({ decide: "/approve" }, included([{ phase: "approved", grant }])),
    () => transaction({}, refused([]))
  );
  assert.equal(verdict.outcome, "not-run", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: a refused transaction that wrote a grant fails, though its adapter reports nothing issued", async () => {
  const verdict = await runDeclined(HISTORY, honestControl, () => transaction({ writes: "temporary" }, refused([])));
  assert.equal(verdict.outcome, "fail", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: a refused transaction whose recorded redirect carried an authorization code fails", async () => {
  const verdict = await runDeclined(HISTORY, honestControl, () => transaction({ decide: "/approve" }, refused([])));
  assert.equal(verdict.outcome, "fail", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: a refused transaction that answered a client token request with a token fails", async () => {
  const verdict = await runDeclined(HISTORY, honestControl, () => transaction({ token: true }, refused([])));
  assert.equal(verdict.outcome, "fail", JSON.stringify(verdict));
});

test("6.12-14, 6.16-19: recorded reads before the request and after the refusal, no grant or client credential (owner tokens aside), beside an observed control, pass", async () => {
  const verdict = await runDeclined(HISTORY, honestControl, () => transaction({}, refused([])));
  assert.equal(verdict.outcome, "pass", JSON.stringify(verdict));
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.12-15 (Core 1228): the owner-facing explanation is captured and appears in no client answer the suite recorded.
// ---------------------------------------------------------------------------------------------------------------------

const authenticated = { kind: "owner-authenticated" } as const;
const completed = { kind: "owner-interaction-completed" } as const;
const explained = { kind: "owner-eligibility-explained", text: "Synthetic instance disconnected." } as const;
const opening = (recorded = true): AuthorizationReviewEvent => ({
  kind: "client",
  transcript: {
    status: 201,
    body: {},
    headers: {},
    requestState: "synthetic-state",
    transactionStates: [],
    ...(recorded ? { recorded: { method: "POST", url: `${origin}/authorize` } } : {}),
  },
});
/** The adapter's account of the denial: always the clean callback, whatever the server sent. */
const denial = (delivered?: string): AuthorizationReviewEvent => ({
  kind: "client",
  transcript: {
    status: 302,
    body: null,
    headers: { location: "https://client.invalid/callback?error=access_denied&state=synthetic-state" },
    callback: { error: "access_denied", state: "synthetic-state" },
    requestState: "synthetic-state",
    transactionStates: [],
    ...(delivered ? { recorded: { method: "GET", url: delivered } } : {}),
  },
});

/** One owner-ended flow on the loopback product, delivered to the client's callback, with the exchanges recorded. */
async function privacyRun(options: { deliver?: boolean; recorded?: boolean } = {}) {
  const flow = async (ineligible: boolean): Promise<AuthorizationReviewEvent[]> => {
    await openRequest();
    const answer = (await (await post("/deny")).json()) as { redirect_uri: string };
    const callback = new URL(answer.redirect_uri);
    const delivered = `${origin}${callback.pathname}${callback.search}`;
    if (options.deliver !== false) {
      await fetch(delivered);
    }
    const end = denial(options.recorded === false ? undefined : delivered);
    return ineligible
      ? [opening(options.recorded !== false), authenticated, explained, completed, end]
      : [opening(options.recorded !== false), authenticated, completed, end];
  };
  const { value, exchanges } = await withExchangeLog(async () => ({ declined: await flow(false), ineligible: await flow(true) }));
  return { fixture: { reviewBoundary: value }, exchanges };
}

test("6.12-15: transcripts that name no recorded exchange passed in round one; now Not run", async () => {
  const { fixture, exchanges } = await privacyRun({ recorded: false });
  assert.equal(explanationWithheld(fixture).outcome, "not-run");
  assert.equal(explanationWithheld(fixture, exchanges).outcome, "not-run");
});

test("6.12-15: with no captured explanation the old comparison passes and the explanation case is Not run", async () => {
  const old = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(
    ({ caseId }) => caseId === "AS-52/private-review-finishes-before-client-denial"
  );
  assert.ok(old);
  const { fixture, exchanges } = await privacyRun();
  const unexplained = {
    reviewBoundary: { ...fixture.reviewBoundary, ineligible: fixture.reviewBoundary.ineligible.filter((event) => event !== explained) },
  };
  const oldVerdict = await old.run({ adapter: { authorizationPrivacyFixture: async () => unexplained } } as never);
  assert.equal(oldVerdict.outcome, "pass", "the earlier case's marker loop ran zero times");
  assert.equal(explanationWithheld(unexplained, exchanges).outcome, "not-run");
});

test("6.12-15: a final answer no recorded request delivered to the client's callback is Not run", async () => {
  const { fixture, exchanges } = await privacyRun({ deliver: false });
  assert.equal(explanationWithheld(fixture, exchanges).outcome, "not-run");
});

test("6.12-15: a captured explanation absent from every recorded client answer passes", async () => {
  const { fixture, exchanges } = await privacyRun();
  assert.equal(explanationWithheld(fixture, exchanges, new Set([origin])).outcome, "pass");
});

test("6.12-15: resource metadata that names no authorization server names no origin, whatever the adapter configures", async () => {
  const { createServer } = await import("node:http");
  let resource: { status: number; body: unknown } = { status: 200, body: {} };
  const server = createServer((req, res) => {
    const answer = req.url === "/.well-known/oauth-protected-resource" ? resource : undefined;
    const issuer = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const body =
      answer?.body ??
      (req.url === "/.well-known/oauth-authorization-server"
        ? { issuer, authorization_endpoint: `${issuer}/authorize`, pushed_authorization_request_endpoint: `${issuer}/par` }
        : { error: "not_found" });
    res.writeHead(answer?.status ?? (req.url === "/.well-known/oauth-authorization-server" ? 200 : 404), {
      "content-type": "application/json",
    });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const here = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const adapter = { baseUrl: here, authorizationServerUrl: here };
    assert.deepEqual([...(await authorizationEndpointOrigins(adapter, "/.well-known/oauth-protected-resource"))], []);
    resource = { status: 404, body: { error: "not_found" } };
    assert.deepEqual([...(await authorizationEndpointOrigins(adapter, "/.well-known/oauth-protected-resource"))], []);
    resource = { status: 200, body: { authorization_servers: [here] } };
    assert.deepEqual([...(await authorizationEndpointOrigins(adapter, "/.well-known/oauth-protected-resource"))], [here]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("6.12-15: a callback sent by an answer from an origin the server's metadata does not name stays Not run", async () => {
  const { fixture, exchanges } = await privacyRun();
  assert.equal(explanationWithheld(fixture, exchanges, new Set(["http://authorization.invalid"])).outcome, "not-run");
  assert.equal(explanationWithheld(fixture, exchanges).outcome, "not-run", "no metadata-named origin, nothing counts");
});

test("6.12-15: the explanation in the server's redirect fails, though the adapter's transcript shows a clean callback", async () => {
  deniedQuery = `error=access_denied&state=synthetic-state&${new URLSearchParams({ error_description: explained.text })}`;
  try {
    const { fixture, exchanges } = await privacyRun();
    assert.equal(explanationWithheld(fixture, exchanges, new Set([origin])).outcome, "fail");
  } finally {
    deniedQuery = "error=access_denied&state=synthetic-state";
  }
});

test("6.12-15: the explanation in a header of the client's answer fails, though the adapter's transcript lists no headers", async () => {
  openHeader = { "x-reason": explained.text };
  try {
    const { fixture, exchanges } = await privacyRun();
    assert.equal(explanationWithheld(fixture, exchanges, new Set([origin])).outcome, "fail");
  } finally {
    openHeader = {};
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.8-3 (Core 1144): "advertises nothing" is read from the issuer's own metadata object.
// ---------------------------------------------------------------------------------------------------------------------

const PERMISSIONS = "AS-14a/authorization-family-closed-processing-permissions";

/** The same server, except its RFC 8414 metadata is answered through `rewrite`. */
function rewritingMetadata(base: AuthorizationFamily, rewrite: (body: Record<string, unknown>) => unknown): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      const response = await base.request(request);
      if (request.url !== base.metadataUrl || response.status !== 200) {
        return response;
      }
      return Response.json(rewrite((await response.json()) as Record<string, unknown>), { status: 200 });
    },
  };
}

test("6.8-3: issuer-bound metadata that advertises no permission, beside refused probes, passes", async () => {
  const records = await recordsOf(PERMISSIONS, family());
  assert.equal(legacyOutcomeName(records["6.8-3"]?.outcome), "pass", reason(records["6.8-3"]));
});

test("6.8-3: metadata with no issuer binding shows no advertisement, so the record is Not verified, not passed", async () => {
  const unbound = rewritingMetadata(family(), ({ issuer: _issuer, ...rest }) => rest);
  const records = await recordsOf(PERMISSIONS, unbound);
  assert.equal(legacyOutcomeName(records["6.8-3"]?.outcome), "not-verified", reason(records["6.8-3"]));
});

test("6.8-3: metadata naming another issuer is Not verified, not passed", async () => {
  const other = rewritingMetadata(family(), (body) => ({ ...body, issuer: "https://other-issuer.invalid" }));
  const records = await recordsOf(PERMISSIONS, other);
  assert.equal(legacyOutcomeName(records["6.8-3"]?.outcome), "not-verified", reason(records["6.8-3"]));
});
