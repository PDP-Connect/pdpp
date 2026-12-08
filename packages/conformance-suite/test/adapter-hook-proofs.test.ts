// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Oracle-discrimination proof for cases that need an adapter hook the bundled
// reference adapter deliberately does not expose to the CLI run.
//
// Protected risk: the same as `oracle-discrimination.test.ts` — an oracle that
// can never fail. AS-4 reads the reviewed grant through `reviewedStreams`, and
// AS-20 drives a refresh-token family through `issueRefreshableGrant` under a
// `refreshTokens` capability. Exposing either on the bundled target would turn
// a `skip`/`unsupported` into a `pass` in the published run, so the proof wraps
// the adapter instead. The server and its defects are the bundled ones; only
// the hook that lets the case observe them is added here.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type {
  AuthorizationPrivacyFixture,
  ConsentDisplayValue,
  GrantRequest,
  LocalizedConsentInput,
  LocalizedConsentReview,
  RefreshableGrant,
  RefreshRefusal,
  StagedApproval,
  TargetAdapter,
} from "../src/harness/adapter.ts";
import { PreconditionFailed } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { buildReport } from "../src/report/result.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES } from "../src/suite.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { ReferenceAsAdapter } from "../src/targets/reference-as-adapter.ts";
import type { Defect } from "../src/targets/reference-server.ts";
import { HOOKED_DISCRIMINATION_MATRIX } from "./fixtures/proof-registry.ts";

const LABEL_MEMBER = "streams.items.display.label";
const DISPLAY_BY_LANGUAGE = {
  en: { member: LABEL_MEMBER, language: "en", text: "Notebook entries" },
  es: { member: LABEL_MEMBER, language: "es", text: "Entradas del cuaderno" },
  fr: { member: LABEL_MEMBER, language: "FR", text: "Entrées du carnet" },
};

describe("authorization privacy oracles distinguish ordinary synthetic consent transcripts", () => {
  const approved = { sourceId: "https://fixture.invalid/source", stream: "notebooks", instanceId: "approved-a" };
  const tokenResponse = {
    authorization_details: [
      {
        type: "https://pdpp.dev/data-access",
        grant: {
          source: { id: approved.sourceId },
          streams: [{ name: approved.stream, instance_ids: [approved.instanceId] }],
        },
      },
    ],
  };
  const success = { approved, unapproved: ["fixture-unapproved-stream", "fixture-unapproved-instance"], tokenResponse };
  const denial = (state: string) => ({
    status: 302,
    headers: { Location: `https://client.invalid/callback?error=access_denied&state=${state}` },
    body: null,
    callback: { error: "access_denied", state },
    transactionStates: [{ state: "finished" }],
    requestState: state,
  });
  const matching = { declined: denial("decline-state"), ineligible: denial("ineligible-state"), successful: success };
  const cases: readonly { readonly id: string; readonly altered: AuthorizationPrivacyFixture }[] = [
    {
      id: "AS-54/private-ineligibility-looks-like-owner-decline",
      altered: {
        ...matching,
        ineligible: { ...matching.ineligible, transactionStates: [{ state: "private-source-unavailable" }] },
      },
    },
    {
      id: "AS-32/client-result-contains-only-approved-inventory",
      altered: {
        ...matching,
        successful: { ...success, tokenResponse: { ...tokenResponse, available: ["fixture-unapproved-instance"] } },
      },
    },
  ];
  for (const { id, altered } of cases) {
    it(`${id} passes the control and catches a private diagnostic outside the approved scope`, async () => {
      const conformanceCase = ALL_CASES.find(({ caseId }) => caseId === id);
      assert.ok(conformanceCase);
      const adapter: TargetAdapter = new ReferenceTargetAdapter();
      adapter.authorizationPrivacyFixture = async () => matching;
      const clean = await runCase(conformanceCase, makeContext(adapter, []));
      assert.equal(clean.outcome, "pass", clean.detail ?? "");
      adapter.authorizationPrivacyFixture = async () => altered;
      const violating = await runCase(conformanceCase, makeContext(adapter, []));
      assert.equal(violating.outcome, "fail", violating.detail ?? "");
    });
  }
});

const REQUEST_LABEL_SNAPSHOTS: Readonly<Record<string, ConsentDisplayValue>> = {
  "eo es-MX en-US": DISPLAY_BY_LANGUAGE.es,
  "eo es-MX- en-US": DISPLAY_BY_LANGUAGE.en,
  "es-MX": DISPLAY_BY_LANGUAGE.es,
};

function consentObservation(input: LocalizedConsentInput): LocalizedConsentReview {
  const byRequest = REQUEST_LABEL_SNAPSHOTS[input.uiLocales ?? ""] ?? DISPLAY_BY_LANGUAGE.fr;
  const label = input.ownerLanguage ? DISPLAY_BY_LANGUAGE.en : byRequest;
  return {
    rendered: [label],
    boundDisplay: [label],
    revisionDisplay: [label],
    approveAndReadRetainedDisplay: async () => [label],
  };
}

describe("localized approval oracles use render and retained evidence independently", () => {
  const cases = [
    {
      id: "AS-34/localized-consent-selects-owner-request-or-default-language",
      mutate: (input: LocalizedConsentInput, clean: LocalizedConsentReview) =>
        input.ownerLanguage ? { ...clean, rendered: [DISPLAY_BY_LANGUAGE.es] } : clean,
    },
    {
      id: "AS-34/chosen-declaration-label-bound-and-retained",
      mutate: (_input: LocalizedConsentInput, clean: LocalizedConsentReview) => ({
        ...clean,
        approveAndReadRetainedDisplay: async () => [
          { ...DISPLAY_BY_LANGUAGE.es, text: "Different text in audit evidence" },
        ],
      }),
    },
  ];
  for (const { id, mutate } of cases) {
    it(`${id} skips without a readback, passes matched evidence and fails a changed target observation`, async () => {
      const conformanceCase = ALL_CASES.find(({ caseId }) => caseId === id);
      assert.ok(conformanceCase);
      const adapter = new ReferenceTargetAdapter() as TargetAdapter;
      const context = makeContext(adapter, []);
      assert.equal((await runCase(conformanceCase, context)).outcome, "not-verified");
      adapter.renderLocalizedConsent = async (input) => consentObservation(input);
      const clean = await runCase(conformanceCase, makeContext(adapter, []));
      assert.equal(clean.outcome, "pass", clean.detail ?? "");
      adapter.renderLocalizedConsent = async (input) => mutate(input, consentObservation(input));
      const violating = await runCase(conformanceCase, makeContext(adapter, []));
      assert.equal(violating.outcome, "fail", violating.detail ?? "");
    });
  }

  it("fails when a malformed locale is shortened to a supported language", async () => {
    const conformanceCase = ALL_CASES.find(
      ({ caseId }) => caseId === "AS-34/localized-consent-selects-owner-request-or-default-language"
    );
    assert.ok(conformanceCase);
    const adapter = new ReferenceTargetAdapter() as TargetAdapter;
    adapter.renderLocalizedConsent = (input) => {
      const review = consentObservation(input);
      return Promise.resolve(
        input.uiLocales === "eo es-MX- en-US" ? { ...review, rendered: [DISPLAY_BY_LANGUAGE.es] } : review
      );
    };
    const result = await runCase(conformanceCase, makeContext(adapter, []));
    assert.equal(result.outcome, "fail");
    assert.ok(result.detail?.includes("after a malformed request tag"), result.detail ?? "");
  });
});

it("RS-30 sparse-fieldset oracle catches a single-record response that drops the required floor", async () => {
  const conformanceCase = ALL_CASES.find(
    ({ caseId }) => caseId === "RS-30/sparse-fieldset-preserves-frozen-required-data"
  );
  assert.ok(conformanceCase);
  let omitRequired = false;
  const record = { id: "item-a", instanceId: "instance-a", data: { name: "Notebook", tags: null, count: 3 } };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    if (req.headers["pdpp-version"] === "0.1") {
      res.setHeader("PDPP-Version", "0.1");
    }
    const data = { tags: null, ...(omitRequired && url.pathname.endsWith("item-a") ? {} : { name: "Notebook" }) };
    const response = { object: "record", id: record.id, instance_id: record.instanceId, stream: "items", data };
    if (url.searchParams.get("fields") !== "tags") {
      res.writeHead(400).end();
      return;
    }
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify(url.pathname.endsWith("item-a") ? response : { object: "list", data: [response], has_more: false })
    );
  });
  await listenLoopback(server);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const fixture = new ReferenceTargetAdapter();
    const adapter: TargetAdapter = Object.create(fixture, {
      baseUrl: { value: `http://127.0.0.1:${address.port}` },
      sparseProjectionFixture: {
        configurable: true,
        value: async () => ({
          record,
          stream: "items",
          requestedField: "tags",
          omittedField: "count",
          requiredFields: ["name"],
          grant: { accessToken: "synthetic-projection-token", grantId: "fixture-grant", streams: [] },
        }),
      },
    });
    const context = makeContext(adapter, []);
    const clean = await runCase(conformanceCase, context);
    assert.equal(clean.outcome, "pass", clean.detail ?? "");
    omitRequired = true;
    const violating = await runCase(conformanceCase, context);
    assert.equal(violating.outcome, "fail", violating.detail ?? "");
    assert.ok(violating.detail?.includes("single-record response"));
  } finally {
    await closeLoopback(server);
  }
});

/** Exposes the reviewed grant of a staged request, read from its approval artifact. */
class ReviewReadingAdapter extends ReferenceTargetAdapter {
  private readonly reviewed = new Map<string, readonly { name: string; fields: readonly string[] }[]>();

  override async setup() {
    const { streams } = await super.setup();
    // This synthetic declaration permits every declared field and its ordinary
    // approval selects the full requested scope without owner edits.
    return {
      streams: streams.map((stream) => ({ ...stream, expectedUnnarrowedWildcardFields: [...stream.fields] })),
    };
  }

  override async stageApproval(request: GrantRequest): Promise<StagedApproval | null> {
    const staged = await super.stageApproval(request);
    const artifact = (await staged?.approvalArtifact?.()) as
      | { streams: readonly { name: string; fields: readonly string[] }[] }
      | undefined;
    if (staged && artifact) {
      this.reviewed.set(
        staged.handle,
        artifact.streams.map((s) => ({ name: s.name, fields: [...s.fields] }))
      );
    }
    return staged;
  }

  reviewedStreams = async (handle: string) => this.reviewed.get(handle) ?? null;
}

/** Declares refresh-token support, which the bundled target does not. */
class RefreshableAdapter extends ReferenceTargetAdapter {
  override readonly capabilities = { ...new ReferenceTargetAdapter().capabilities, refreshTokens: true };
}

function build(kind: "review-reading" | "refreshable", defects: readonly Defect[]): TargetAdapter {
  const set = new Set(defects);
  return kind === "review-reading" ? new ReviewReadingAdapter(undefined, set) : new RefreshableAdapter(undefined, set);
}

async function run(caseId: string, kind: "review-reading" | "refreshable", defects: readonly Defect[]) {
  const conformanceCase = ALL_CASES.find((c) => c.caseId === caseId);
  assert.ok(conformanceCase, `No case with id ${caseId}`);
  const adapter = build(kind, defects);
  const { streams } = await adapter.setup();
  try {
    return await runCase(conformanceCase, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

describe("hook-gated oracles discriminate conforming from violating targets", () => {
  for (const { caseId, defect, adapter } of HOOKED_DISCRIMINATION_MATRIX) {
    it(`${caseId} distinguishes an ordinary reply from defect "${defect}"`, async () => {
      const clean = await run(caseId, adapter, []);
      const expected = caseId === "AS-20/refresh-reuse-revokes-the-family" ? "not-verified" : "pass";
      assert.equal(clean.outcome, expected, `${caseId} clean run: ${clean.detail ?? "(no detail)"}`);

      const violating = await run(caseId, adapter, [defect]);
      assert.equal(
        violating.outcome,
        "fail",
        `${caseId} did not fail against defect "${defect}" (${violating.outcome}: ${violating.detail ?? "no detail"}). The oracle cannot tell a conforming target from a violating one.`
      );
      assert.ok(violating.detail, `${caseId} failed without a reviewable detail`);
    });
  }
});

it("the wildcard review and OAuth delivery detect independently omitted fields", async () => {
  const conformanceCase = ALL_CASES.find(({ caseId }) => caseId === "AS-4/wildcard-fields-expanded-before-issuance");
  assert.ok(conformanceCase);
  const adapter = new ReviewReadingAdapter();
  const { streams } = await adapter.setup();
  try {
    const read = adapter.reviewedStreams;
    const context = makeContext(adapter, streams);
    const clean = await runCase(conformanceCase, context);
    assert.equal(clean.outcome, "pass", clean.detail ?? "");

    adapter.reviewedStreams = async (handle) =>
      (await read(handle))?.map((stream) => ({ ...stream, fields: stream.fields.slice(0, -1) })) ?? null;
    const partialReview = await runCase(conformanceCase, context);
    assert.equal(partialReview.outcome, "fail", partialReview.detail ?? "");
    assert.ok(partialReview.detail);
    assert.ok(partialReview.detail.startsWith("The owner review"));
    assert.ok(partialReview.detail.includes('Missing: ["tags"]'));

    adapter.reviewedStreams = read;
    const stage = adapter.stageApproval.bind(adapter);
    adapter.stageApproval = async (request) => {
      const staged = await stage(request);
      assert.ok(staged);
      return {
        ...staged,
        approveWithTokenResponse: async (revision) => {
          assert.ok(staged.approveWithTokenResponse);
          const observed = await staged.approveWithTokenResponse(revision);
          assert.ok(observed.grant);
          const body = structuredClone(observed.tokenResponseBody) as {
            authorization_details: [{ grant: { streams: [{ fields: string[] }] } }];
          };
          body.authorization_details[0].grant.streams[0].fields.pop();
          return { ...observed, tokenResponseBody: body };
        },
      };
    };
    const deliveryCase = ALL_CASES.find(
      ({ caseId }) => caseId === "AS-32/wildcard-token-grant-preserves-approved-fields"
    );
    assert.ok(deliveryCase);
    const partialGrant = await runCase(deliveryCase, context);
    assert.equal(partialGrant.outcome, "fail", partialGrant.detail ?? "");
    assert.ok(partialGrant.detail?.includes('Missing: ["tags"]'));
    assert.equal((await runCase(conformanceCase, context)).outcome, "pass");

    const unverifiedStreams = streams.map(({ expectedUnnarrowedWildcardFields: _expected, ...stream }) => stream);
    const noControl = await runCase(conformanceCase, makeContext(adapter, unverifiedStreams));
    assert.equal(noControl.outcome, "not-verified", noControl.detail ?? "");
  } finally {
    await adapter.teardown();
  }
});

describe("wildcard field checks attribute each defect to the observed surface", () => {
  const grantId = "fixture-grant";
  const fields = ["id", "title", "note"];
  const stream = { name: "notes", fields };
  const complete = { grant_id: grantId, streams: [stream] };
  const incomplete = { ...complete, streams: [{ ...stream, fields: ["id", "title"] }] };
  const duplicate = { ...complete, streams: [...complete.streams, ...incomplete.streams] };
  const oauth = (grant: unknown) => ({
    authorization_details: [{ type: "https://pdpp.dev/data-access", grant }],
  });
  const reviewCase = "AS-4/wildcard-fields-expanded-before-issuance";
  const approvalCase = "AS-4/approval-grant-freezes-expanded-wildcard-fields";
  const countCase = "AS-32/wildcard-token-response-carries-one-result";
  const tokenCase = "AS-32/wildcard-token-grant-preserves-approved-fields";
  const uniquenessCase = "AS-3/wildcard-grant-stream-names-are-unique";
  const verifiedCases = [reviewCase, approvalCase, countCase, tokenCase, uniquenessCase] as const;

  const scenarios: readonly {
    readonly name: string;
    readonly review?: "incomplete" | "unobserved";
    readonly issuanceBinding?: StagedApproval["issuanceBinding"];
    readonly rawGrant?: unknown;
    readonly tokenResponseBody?: unknown;
    readonly outcomes?: Partial<Record<(typeof verifiedCases)[number], "fail" | "not-verified">>;
    readonly failedClauses?: readonly string[];
  }[] = [
    {
      name: "complete review, approval and OAuth grant",
      rawGrant: complete,
      tokenResponseBody: oauth(complete),
    },
    {
      name: "only review omits a field",
      review: "incomplete",
      rawGrant: complete,
      tokenResponseBody: oauth(complete),
      outcomes: { [reviewCase]: "fail", [tokenCase]: "not-verified" },
      failedClauses: ["6.13-1"],
    },
    {
      name: "only OAuth grant omits a field",
      rawGrant: complete,
      tokenResponseBody: oauth(incomplete),
      outcomes: { [tokenCase]: "fail" },
      failedClauses: ["7.3-2"],
    },
    {
      name: "only approval grant omits a field",
      rawGrant: incomplete,
      tokenResponseBody: oauth(complete),
      outcomes: { [approvalCase]: "fail", [tokenCase]: "not-verified" },
    },
    {
      name: "OAuth delivers the same incomplete grant issued at approval",
      rawGrant: incomplete,
      tokenResponseBody: oauth(incomplete),
      // Owner review is the approved scope: the OAuth result omits a reviewed field whatever approval captured.
      outcomes: { [approvalCase]: "fail", [tokenCase]: "fail" },
      failedClauses: ["7.3-2"],
    },
    {
      name: "duplicate stream in the OAuth grant",
      rawGrant: complete,
      tokenResponseBody: oauth(duplicate),
      outcomes: { [tokenCase]: "not-verified", [uniquenessCase]: "fail" },
      failedClauses: ["7.2-18"],
    },
    {
      name: "duplicate stream in the approval grant",
      rawGrant: duplicate,
      tokenResponseBody: oauth(complete),
      outcomes: { [approvalCase]: "not-verified", [tokenCase]: "not-verified", [uniquenessCase]: "fail" },
      failedClauses: ["7.2-18"],
    },
    {
      name: "approval artifact belongs to a different grant",
      rawGrant: { ...complete, grant_id: "other-grant" },
      tokenResponseBody: oauth(complete),
      outcomes: { [approvalCase]: "not-verified" },
    },
    {
      name: "duplicate streams in an unrelated approval artifact are not attributed",
      rawGrant: { ...duplicate, grant_id: "other-grant" },
      outcomes: {
        [approvalCase]: "not-verified",
        [countCase]: "not-verified",
        [tokenCase]: "not-verified",
        [uniquenessCase]: "not-verified",
      },
    },
    {
      name: "OAuth approval grant without a token response capture",
      issuanceBinding: "oauth-rar",
      rawGrant: complete,
      outcomes: { [countCase]: "not-verified", [tokenCase]: "not-verified" },
    },
    {
      name: "non-OAuth approval grant without a token response",
      issuanceBinding: "non-oauth",
      rawGrant: complete,
      outcomes: { [countCase]: "not-verified", [tokenCase]: "not-verified" },
    },
    {
      name: "OAuth token grant without an independent issuance capture",
      tokenResponseBody: oauth(complete),
      outcomes: { [approvalCase]: "not-verified" },
    },
    {
      name: "approval and token response both unobserved",
      outcomes: {
        [approvalCase]: "not-verified",
        [countCase]: "not-verified",
        [tokenCase]: "not-verified",
        [uniquenessCase]: "not-verified",
      },
    },
    {
      name: "review unobserved",
      review: "unobserved",
      rawGrant: complete,
      tokenResponseBody: oauth(complete),
      outcomes: { [reviewCase]: "not-verified", [tokenCase]: "not-verified" },
    },
    {
      name: "OAuth response with no authorization details",
      rawGrant: complete,
      tokenResponseBody: {},
      outcomes: { [countCase]: "fail", [tokenCase]: "not-verified" },
      failedClauses: ["7.3-1"],
    },
    {
      name: "OAuth response carries a different grant",
      rawGrant: complete,
      tokenResponseBody: oauth({ ...complete, grant_id: "other-grant" }),
      outcomes: { [tokenCase]: "fail" },
      failedClauses: ["7.3-2"],
    },
  ];
  for (const { name, review, issuanceBinding, rawGrant, tokenResponseBody, outcomes, failedClauses } of scenarios) {
    it(name, async () => {
      const adapter: TargetAdapter = new ReferenceTargetAdapter();
      adapter.reviewedStreams = () => {
        if (review === "unobserved") {
          return Promise.resolve(null);
        }
        return Promise.resolve(review === "incomplete" ? incomplete.streams : complete.streams);
      };
      adapter.stageApproval = async () => ({
        handle: "fixture-review",
        ...(issuanceBinding === undefined ? {} : { issuanceBinding }),
        approve: async () => ({
          accessToken: "fixture-token",
          grantId,
          streams: [stream],
          rawGrant,
          tokenResponseBody,
        }),
      });
      const context = makeContext(adapter, [
        {
          ...stream,
          primaryKey: ["id"],
          recordCount: 0,
          semantics: "mutable_state",
          expectedUnnarrowedWildcardFields: fields,
        },
      ]);
      const streamCase = "AS-4/wildcard-stream-name-expanded-before-issuance";
      const cases = await Promise.all(
        ([...verifiedCases, streamCase] as const).map(async (id) => {
          const conformanceCase = ALL_CASES.find(({ caseId }) => caseId === id);
          assert.ok(conformanceCase, id);
          const result = await runCase(conformanceCase, context);
          if (id !== streamCase) {
            assert.equal(result.outcome, outcomes?.[id] ?? "pass", `${id}: ${result.detail ?? "No detail"}`);
          }
          return result;
        })
      );
      const report = buildReport({
        suite: { name: "wildcard", version: "0" },
        target: { id: "fixture", version: "0", baseUrl: adapter.baseUrl, roles: ["authorization-server"] },
        run: { startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:01Z", timestampsFixed: true },
        cases,
      });
      const as4 = report.requirements.find(({ requirement }) => requirement.id === "AS-4");
      const reviewOutcome = outcomes?.[reviewCase];
      const as4CaseOutcomes = [reviewOutcome, outcomes?.[approvalCase]];
      const as4Outcome =
        (["fail", "not-verified"] as const).find((outcome) => as4CaseOutcomes.includes(outcome)) ?? "pass";
      assert.equal(as4?.caseOutcome, as4Outcome);

      const caseIds = new Set(cases.map(({ caseId }) => caseId));
      const linkedClauses = CLAUSE_MATRIX.filter((clause) => clause.caseIds.some((id) => caseIds.has(id)));
      const { must } = buildRequirementsReport(report, readSpecText(), linkedClauses);
      assert.deepEqual(
        must.filter(({ result }) => result === "fail").map(({ clauseId }) => clauseId),
        failedClauses ?? []
      );
      assert.equal(must.find(({ clauseId }) => clauseId === "6.13-1")?.result, reviewOutcome ?? "not-verified");
      assert.equal(
        must.find(({ clauseId }) => clauseId === "7.2-18")?.result,
        outcomes?.[uniquenessCase] ?? "not-verified"
      );
      for (const clauseId of ["7.3-1", "7.3-2"]) {
        const clause = must.find((entry) => entry.clauseId === clauseId);
        const id = clauseId === "7.3-1" ? countCase : tokenCase;
        assert.deepEqual(clause?.role, ["authorization-server"]);
        assert.equal(clause?.cases.find(({ caseId }) => caseId === id)?.outcome, outcomes?.[id] ?? "pass");
      }
    });
  }

  const tokenOnlyCases = CLAUSE_MATRIX.filter(({ clauseId }) => clauseId === "7.3-1" || clauseId === "7.3-2");
  const wrongType = [{ type: "https://fixture.invalid/not-data-access", grant: complete }];
  const tokenScenarios: readonly {
    readonly name: string;
    readonly body: unknown;
    readonly failure?: "7.3-1" | "7.3-2";
    readonly precondition?: boolean;
    readonly usable?: boolean;
  }[] = [
    { name: "missing details", body: { access_token: "fixture-token" }, failure: "7.3-1" },
    // Core 7.3-1 judges successful token responses; an empty 200 is not a decoded decision.
    { name: "null token body", body: null, precondition: true },
    {
      name: "wrong type without a grant ID fallback",
      body: { access_token: "fixture-token", authorization_details: wrongType },
      failure: "7.3-2",
    },
    {
      name: "wrong type with a grant ID fallback",
      body: { access_token: "fixture-token", grant_id: grantId, authorization_details: wrongType },
      usable: true,
      failure: "7.3-2",
    },
    {
      name: "missing result grant ID",
      body: { access_token: "fixture-token", ...oauth({ ...complete, grant_id: undefined }) },
      failure: "7.3-2",
    },
    {
      name: "wrong result streams type",
      body: { access_token: "fixture-token", ...oauth({ ...complete, streams: "notes" }) },
      usable: true,
      failure: "7.3-2",
    },
    {
      name: "missing access token with valid result shape",
      body: oauth(complete),
    },
    {
      name: "valid result shape",
      body: { access_token: "fixture-token", ...oauth(complete) },
      usable: true,
    },
    { name: "refused approval", body: undefined },
  ];
  for (const { name, body, failure, precondition, usable } of tokenScenarios) {
    it(`reports ${name} from the reference AS with one reviewed stream`, async (t) => {
      const url = "https://as.fixture.invalid";
      const fetchMock = t.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
        const request = new URL(input);
        assert.equal(request.origin, url);
        switch (request.pathname) {
          case "/oauth/register":
            return Response.json({ client_id: "fixture-client" }, { status: 201 });
          case "/oauth/authorize":
            return Response.redirect(`${url}/consent?request_uri=urn:fixture:wildcard`, 302);
          case "/consent/review":
            return Response.json({
              approval_review: {
                version: "reference.approval-review.v1",
                client: { client_id: "fixture-client" },
                subject: { id: "fixture-owner" },
                resolved_streams: [{ name: stream.name }],
              },
              approval_review_revision: "fixture-revision",
            });
          case "/consent/approve":
            assert.deepEqual(await new Request(input, init).json(), {
              request_uri: "urn:fixture:wildcard",
              approval_review_revision: "fixture-revision",
            });
            return body === undefined
              ? Response.json({ error: "access_denied" }, { status: 403 })
              : Response.redirect(`${url}/callback?code=fixture-code`, 302);
          case "/oauth/token":
            assert.equal(new URLSearchParams(String(init?.body)).get("code"), "fixture-code");
            return Response.json(body);
          default:
            assert.fail(`Unexpected request to ${request.pathname}`);
        }
      });
      const adapter = new ReferenceAsAdapter({
        asUrl: url,
        rsUrl: url,
        roles: ["authorization-server"],
        capabilities: new ReferenceTargetAdapter().capabilities,
        dcrInitialAccessToken: "fixture-dcr",
        source: { kind: "connector", id: "https://source.fixture.invalid" },
        streams: [
          {
            ...stream,
            primaryKey: ["id"],
            recordCount: 0,
            semantics: "mutable_state",
            expectedUnnarrowedWildcardFields: fields,
          },
        ],
        subjectId: "fixture-owner",
        targetId: "fixture",
        targetVersion: "0",
      });
      const { streams } = await adapter.setup();
      const staged = await adapter.stageApproval({ streams: [{ name: stream.name, fields: ["*"] }] });
      assert.ok(staged);
      if (precondition) {
        await assert.rejects(() => staged.approve(staged.reviewRevision), PreconditionFailed);
        return;
      }
      const issued = await staged.approve(staged.reviewRevision);
      if (usable) {
        assert.equal(issued?.grantId, grantId);
        assert.equal(issued?.accessToken, "fixture-token");
      } else {
        assert.equal(issued, null);
      }

      const context = makeContext(adapter, streams);
      const cases = await Promise.all(
        [countCase, tokenCase].map((id) => {
          const conformanceCase = ALL_CASES.find(({ caseId }) => caseId === id);
          assert.ok(conformanceCase, id);
          return runCase(conformanceCase, context);
        })
      );
      const report = buildReport({
        suite: { name: "wildcard", version: "0" },
        target: { id: "fixture", version: "0", baseUrl: url, roles: ["authorization-server"] },
        run: { startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:01Z", timestampsFixed: true },
        cases,
      });
      const { must } = buildRequirementsReport(report, readSpecText(), tokenOnlyCases);
      assert.deepEqual(
        must.filter(({ result }) => result === "fail").map(({ clauseId }) => clauseId),
        failure ? [failure] : []
      );
      const countOutcome = failure === "7.3-1" ? "fail" : "pass";
      assert.equal(cases[0]?.outcome, body === undefined ? "not-verified" : countOutcome);
      assert.equal(cases[1]?.outcome, failure === "7.3-2" ? "fail" : "not-verified");
      const tokenCalls = fetchMock.mock.calls.filter(
        ({ arguments: [input] }) => new URL(String(input)).pathname === "/oauth/token"
      );
      assert.equal(tokenCalls.length, body === undefined ? 0 : 3);
    });
  }
});

describe("AS-20 reads the replay refusal as structured evidence", () => {
  const CASE = "AS-20/refresh-reuse-revokes-the-family";

  /** A refreshable adapter whose replay refusal is rewritten by `rewrite`. */
  async function runWithReplay(
    rewrite: (real: RefreshRefusal | null) => RefreshRefusal | null,
    firstRefusal?: RefreshRefusal
  ) {
    class Rewriting extends RefreshableAdapter {
      override async issueRefreshableGrant(request: GrantRequest): Promise<RefreshableGrant | null> {
        const grant = await super.issueRefreshableGrant(request);
        if (grant && firstRefusal) {
          return { ...grant, refresh: () => Promise.resolve(firstRefusal) };
        }
        const wrap = (inner: RefreshableGrant): RefreshableGrant => ({
          ...inner,
          refresh: async (token) => {
            const result = await inner.refresh(token);
            if (result && "refreshToken" in result) {
              return wrap(result);
            }
            return rewrite(result as RefreshRefusal | null);
          },
        });
        return grant ? wrap(grant) : null;
      }
    }
    const adapter = new Rewriting();
    const conformanceCase = ALL_CASES.find((c) => c.caseId === CASE);
    assert.ok(conformanceCase);
    const { streams } = await adapter.setup();
    try {
      return await runCase(conformanceCase, makeContext(adapter, streams));
    } finally {
      await adapter.teardown();
    }
  }

  for (const status of [408, 429, 500]) {
    for (const leg of ["first use", "replay"]) {
      it(`leaves HTTP ${status} non-decisions unverified on ${leg} without echoing the body`, async () => {
        const response = { refused: true, status, errorCode: "synthetic-private-marker" } as const;
        const result = await runWithReplay(() => response, leg === "first use" ? response : undefined);
        assert.equal(result.outcome, "not-verified", result.detail ?? "(no detail)");
        assert.equal(JSON.stringify(result).includes("synthetic-private-marker"), false);
      });
    }
  }

  it("fails a refusal that does not return invalid_grant", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 400, errorCode: "invalid_request" }));
    assert.equal(result.outcome, "fail", result.detail ?? "(no detail)");
  });

  it("skips, not passes, a replay answered 500", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 500 }));
    assert.equal(result.outcome, "not-verified", result.detail ?? "(no detail)");
  });

  it("skips, not fails, a replay answered 404 (the token route is unavailable)", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 404 }));
    assert.equal(result.outcome, "not-verified", result.detail ?? "(no detail)");
  });

  it("passes a resource server that lags family revocation inside the 60-second ceiling", async () => {
    const adapter = new RefreshableAdapter(undefined, new Set<Defect>(["lag-revocation-within-ceiling"]));
    const conformanceCase = ALL_CASES.find((c) => c.caseId === CASE);
    assert.ok(conformanceCase);
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(conformanceCase, makeContext(adapter, streams));
      assert.equal(result.outcome, "not-verified", result.detail ?? "(no detail)");
    } finally {
      await adapter.teardown();
    }
  });

  it("skips a replay refusal that carries no status or code", async () => {
    const result = await runWithReplay(() => null);
    assert.equal(result.outcome, "not-verified", result.detail ?? "(no detail)");
  });
});

it("accepts repeated occurrences of exactly the chosen display version", async () => {
  const testCase = ALL_CASES.find(({ caseId }) => caseId === "AS-34/chosen-declaration-label-bound-and-retained");
  assert.ok(testCase);
  const adapter: TargetAdapter = new ReferenceTargetAdapter();
  adapter.renderLocalizedConsent = (input) => {
    const review = consentObservation(input);
    return Promise.resolve({ ...review, rendered: [...review.rendered, ...review.rendered] });
  };
  assert.equal((await runCase(testCase, makeContext(adapter, []))).outcome, "pass");
});
