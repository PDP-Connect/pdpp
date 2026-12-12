// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Oracle-discrimination proof for cases that need an adapter hook the bundled
// self-test adapter deliberately does not expose to the CLI run.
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
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { buildReport } from "../src/report/result.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import type { Defect } from "../src/targets/self-test-server.ts";
import { HOOKED_DISCRIMINATION_MATRIX } from "./fixtures/proof-registry.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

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
      const adapter: TargetAdapter = new SelfTestAdapter();
      adapter.authorizationPrivacyFixture = async () => matching;
      const clean = await runCase(conformanceCase, makeContext(adapter, []));
      assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
      adapter.authorizationPrivacyFixture = async () => altered;
      const violating = await runCase(conformanceCase, makeContext(adapter, []));
      assert.equal(legacyOutcomeName(violating.outcome), "fail", legacyDetail(violating));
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
      const adapter = new SelfTestAdapter() as TargetAdapter;
      const context = makeContext(adapter, []);
      assert.equal(legacyOutcomeName((await runCase(conformanceCase, context)).outcome), "not-verified");
      adapter.renderLocalizedConsent = async (input) => consentObservation(input);
      const clean = await runCase(conformanceCase, makeContext(adapter, []));
      assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
      adapter.renderLocalizedConsent = async (input) => mutate(input, consentObservation(input));
      const violating = await runCase(conformanceCase, makeContext(adapter, []));
      assert.equal(legacyOutcomeName(violating.outcome), "fail", legacyDetail(violating));
    });
  }

  it("an adapter's declared no-owner-preference drops the owner leg; the request and default legs decide", async () => {
    const conformanceCase = ALL_CASES.find(
      ({ caseId }) => caseId === "AS-34/localized-consent-selects-owner-request-or-default-language"
    );
    assert.ok(conformanceCase);
    const withoutPreference = (declare: boolean, language: keyof typeof DISPLAY_BY_LANGUAGE) => {
      const adapter = new SelfTestAdapter() as TargetAdapter;
      adapter.renderLocalizedConsent = (input) => {
        const review = consentObservation(input);
        return Promise.resolve(
          input.ownerLanguage
            ? {
                ...review,
                rendered: [DISPLAY_BY_LANGUAGE[language]],
                ...(declare && { ownerLanguagePreference: "unsupported" as const }),
              }
            : review
        );
      };
      return adapter;
    };
    // Declared absent: the owner leg is dropped, so the request and default legs decide and the case passes.
    const honoured = await runCase(conformanceCase, makeContext(withoutPreference(true, "es"), []));
    assert.equal(legacyOutcomeName(honoured.outcome), "pass", legacyDetail(honoured));
    // Whatever label the dropped owner leg rendered (even French) is not judged.
    const otherLabel = await runCase(conformanceCase, makeContext(withoutPreference(true, "fr"), []));
    assert.equal(legacyOutcomeName(otherLabel.outcome), "pass", legacyDetail(otherLabel));
    // Not declared: the owner leg is judged, and a wrong label fails.
    const silent = await runCase(conformanceCase, makeContext(withoutPreference(false, "fr"), []));
    assert.equal(legacyOutcomeName(silent.outcome), "fail", legacyDetail(silent));
    // Declared absent does not excuse a wrong request-language leg.
    const wrongRequest = new SelfTestAdapter() as TargetAdapter;
    wrongRequest.renderLocalizedConsent = (input) => {
      const review = consentObservation(input);
      return Promise.resolve(
        input.ownerLanguage
          ? { ...review, ownerLanguagePreference: "unsupported" as const }
          : input.uiLocales
            ? { ...review, rendered: [DISPLAY_BY_LANGUAGE.fr] }
            : review
      );
    };
    const failing = await runCase(conformanceCase, makeContext(wrongRequest, []));
    assert.equal(legacyOutcomeName(failing.outcome), "fail", legacyDetail(failing));
  });

  it("fails when a malformed locale is shortened to a supported language", async () => {
    const conformanceCase = ALL_CASES.find(
      ({ caseId }) => caseId === "AS-34/localized-consent-selects-owner-request-or-default-language"
    );
    assert.ok(conformanceCase);
    const adapter = new SelfTestAdapter() as TargetAdapter;
    adapter.renderLocalizedConsent = (input) => {
      const review = consentObservation(input);
      return Promise.resolve(
        input.uiLocales === "eo es-MX- en-US" ? { ...review, rendered: [DISPLAY_BY_LANGUAGE.es] } : review
      );
    };
    const result = await runCase(conformanceCase, makeContext(adapter, []));
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.ok(legacyDetail(result).includes("after a malformed request tag"), legacyDetail(result));
  });
});

it("RS-30 sparse-fieldset oracle catches a single-record response that drops the required floor", async () => {
  const conformanceCase = ALL_CASES.find(
    ({ caseId }) => caseId === "RS-30/sparse-fieldset-preserves-frozen-required-data"
  );
  assert.ok(conformanceCase);
  let omitRequired = false;
  let deliverEvidence = false;
  const record = { id: "item-a", instanceId: "instance-a", data: { name: "Notebook", tags: null, count: 3 } };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fixture.invalid");
    if (req.headers["pdpp-version"] === "0.1") {
      res.setHeader("PDPP-Version", "0.1");
    }
    const data = { tags: null, ...(omitRequired && url.pathname.endsWith("item-a") ? {} : { name: "Notebook" }) };
    const response = {
      object: "record",
      id: record.id,
      instance_id: record.instanceId,
      stream: "items",
      data,
      ...(deliverEvidence ? { evidence: [{ type: "synthetic", ref: "evidence-1" }] } : {}),
    };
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
    const fixture = new SelfTestAdapter();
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
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    omitRequired = true;
    const violating = await runCase(conformanceCase, context);
    assert.equal(legacyOutcomeName(violating.outcome), "fail", legacyDetail(violating));
    assert.ok(legacyDetail(violating).includes("single-record response"));
    // Core 449 projects evidence as it projects data: a sparse read that delivers an evidence item is not judged
    // from its data alone, so the case does not pass it.
    omitRequired = false;
    deliverEvidence = true;
    const withEvidence = await runCase(conformanceCase, context);
    assert.equal(legacyOutcomeName(withEvidence.outcome), "not-verified", legacyDetail(withEvidence));
  } finally {
    await closeLoopback(server);
  }
});

/** Exposes the reviewed grant of a staged request, read from its approval artifact. */
class ReviewReadingAdapter extends SelfTestAdapter {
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
class RefreshableAdapter extends SelfTestAdapter {
  override readonly capabilities = { ...new SelfTestAdapter().capabilities, refreshTokens: true };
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
      // AS-20 passes a clean target since a29aef9569 (Core 2536: invalid_grant, family tokens refused and inactive).
      assert.equal(legacyOutcomeName(clean.outcome), "pass", `${caseId} clean run: ${legacyDetail(clean)}`);

      const violating = await run(caseId, adapter, [defect]);
      assert.equal(
        legacyOutcomeName(violating.outcome),
        "fail",
        `${caseId} did not fail against defect "${defect}" (${violating.outcome}: ${legacyDetail(violating)}). The oracle cannot tell a conforming target from a violating one.`
      );
      assert.ok(legacyDetail(violating), `${caseId} failed without a reviewable detail`);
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
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));

    adapter.reviewedStreams = async (handle) =>
      (await read(handle))?.map((stream) => ({ ...stream, fields: stream.fields.slice(0, -1) })) ?? null;
    const partialReview = await runCase(conformanceCase, context);
    assert.equal(legacyOutcomeName(partialReview.outcome), "fail", legacyDetail(partialReview));
    assert.ok(legacyDetail(partialReview));
    assert.ok(legacyDetail(partialReview).startsWith("The owner review"));
    assert.ok(legacyDetail(partialReview).includes('Missing: ["tags"]'));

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
    assert.equal(legacyOutcomeName(partialGrant.outcome), "fail", legacyDetail(partialGrant));
    assert.ok(legacyDetail(partialGrant).includes('Missing: ["tags"]'));
    assert.equal(legacyOutcomeName((await runCase(conformanceCase, context)).outcome), "pass");

    const unverifiedStreams = streams.map(({ expectedUnnarrowedWildcardFields: _expected, ...stream }) => stream);
    const noControl = await runCase(conformanceCase, makeContext(adapter, unverifiedStreams));
    assert.equal(legacyOutcomeName(noControl.outcome), "not-verified", legacyDetail(noControl));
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
      const adapter: TargetAdapter = new SelfTestAdapter();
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
            // 28a106cfd9: uniqueness decides only on a grant with two or more stream rows. A one-stream grant cannot
            // break it, so it is Not verified unless the scenario says otherwise; the duplicate scenarios still fail it.
            const clean = id === uniquenessCase ? "not-verified" : "pass";
            assert.equal(legacyOutcomeName(result.outcome), outcomes?.[id] ?? clean, `${id}: ${legacyDetail(result)}`);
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
      assert.equal(legacyOutcomeName(as4?.caseOutcome), as4Outcome);

      const caseIds = new Set(cases.map(({ caseId }) => caseId));
      const linkedClauses = CLAUSE_MATRIX.filter((clause) => clause.caseIds.some((id) => caseIds.has(id)));
      const { must } = buildRequirementsReport(report, readSpecText(), linkedClauses);
      assert.deepEqual(
        must.filter(({ result }) => result === "fail").map(({ clauseId }) => clauseId),
        failedClauses ?? []
      );
      assert.equal(
        legacyOutcomeName(must.find(({ clauseId }) => clauseId === "6.13-1")?.result),
        reviewOutcome ?? "not-verified"
      );
      assert.equal(
        legacyOutcomeName(must.find(({ clauseId }) => clauseId === "7.2-18")?.result),
        outcomes?.[uniquenessCase] ?? "not-verified"
      );
      for (const clauseId of ["7.3-1", "7.3-2"]) {
        const clause = must.find((entry) => entry.clauseId === clauseId);
        const id = clauseId === "7.3-1" ? countCase : tokenCase;
        assert.deepEqual(clause?.role, ["authorization-server"]);
        assert.equal(
          legacyOutcomeName(clause?.cases.find(({ caseId }) => caseId === id)?.outcome),
          outcomes?.[id] ?? "pass"
        );
      }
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
        assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
        assert.equal(JSON.stringify(result).includes("synthetic-private-marker"), false);
      });
    }
  }

  it("fails a refusal that does not return invalid_grant", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 400, errorCode: "invalid_request" }));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("skips, not passes, a replay answered 500", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 500 }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("skips, not fails, a replay answered 404 (the token route is unavailable)", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 404 }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("passes a resource server that lags family revocation inside the 60-second ceiling", async () => {
    const adapter = new RefreshableAdapter(undefined, new Set<Defect>(["lag-revocation-within-ceiling"]));
    const conformanceCase = ALL_CASES.find((c) => c.caseId === CASE);
    assert.ok(conformanceCase);
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(conformanceCase, makeContext(adapter, streams));
      // A lag inside the ceiling is allowed; since a29aef9569 the case then passes once introspection reports inactive.
      assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    } finally {
      await adapter.teardown();
    }
  });

  it("skips a replay refusal that carries no status or code", async () => {
    const result = await runWithReplay(() => null);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
});

it("accepts repeated occurrences of exactly the chosen display version", async () => {
  const testCase = ALL_CASES.find(({ caseId }) => caseId === "AS-34/chosen-declaration-label-bound-and-retained");
  assert.ok(testCase);
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.renderLocalizedConsent = (input) => {
    const review = consentObservation(input);
    return Promise.resolve({ ...review, rendered: [...review.rendered, ...review.rendered] });
  };
  assert.equal(legacyOutcomeName((await runCase(testCase, makeContext(adapter, []))).outcome), "pass");
});
