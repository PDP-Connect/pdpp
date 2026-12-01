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
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ALL_CASES } from "../src/suite.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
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
      assert.equal((await runCase(conformanceCase, context)).outcome, "skip");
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
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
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
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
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
    it(`${caseId} passes a clean target and fails one with defect "${defect}"`, async () => {
      const clean = await run(caseId, adapter, []);
      assert.equal(clean.outcome, "pass", `${caseId} clean run: ${clean.detail ?? "(no detail)"}`);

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

it("AS-4 fails when the wildcard review or issued grant omits one permitted field", async () => {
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
        approve: async (revision) => {
          const grant = await staged.approve(revision);
          assert.ok(grant);
          const body = structuredClone(grant.tokenResponseBody) as {
            authorization_details: [{ grant: { streams: [{ fields: string[] }] } }];
          };
          body.authorization_details[0].grant.streams[0].fields.pop();
          return { ...grant, tokenResponseBody: body };
        },
      };
    };
    const partialGrant = await runCase(conformanceCase, context);
    assert.equal(partialGrant.outcome, "fail", partialGrant.detail ?? "");
    assert.ok(partialGrant.detail);
    assert.ok(partialGrant.detail.startsWith("The issued grant"));
    assert.ok(partialGrant.detail.includes('Missing: ["tags"]'));

    const unverifiedStreams = streams.map(({ expectedUnnarrowedWildcardFields: _expected, ...stream }) => stream);
    const noControl = await runCase(conformanceCase, makeContext(adapter, unverifiedStreams));
    assert.equal(noControl.outcome, "skip", noControl.detail ?? "");
  } finally {
    await adapter.teardown();
  }
});

describe("AS-4 reads the frozen wildcard selection on each available issuance surface", () => {
  const grantId = "fixture-grant";
  const fields = ["id", "title", "note"];
  const stream = { name: "notes", fields };
  const complete = { grant_id: grantId, streams: [stream] };
  const incomplete = { ...complete, streams: [{ ...stream, fields: ["id", "title"] }] };
  const duplicate = { ...complete, streams: [...complete.streams, ...incomplete.streams] };
  const tokenBody = (grant: typeof complete) => ({
    authorization_details: [{ type: "https://pdpp.dev/data-access", grant }],
  });

  const scenarios: readonly {
    readonly name: string;
    readonly issuanceBinding?: StagedApproval["issuanceBinding"];
    readonly rawGrant?: unknown;
    readonly tokenResponseBody?: unknown;
    readonly outcome: "pass" | "fail" | "skip";
    readonly diagnostic?: readonly string[];
  }[] = [
    {
      name: "a complete approval grant and complete token grant",
      rawGrant: complete,
      tokenResponseBody: tokenBody(complete),
      outcome: "pass",
    },
    {
      name: "a complete approval grant and incomplete token grant",
      rawGrant: complete,
      tokenResponseBody: tokenBody(incomplete),
      outcome: "fail",
      diagnostic: ["§7.3", 'Missing: ["note"]'],
    },
    {
      name: "an incomplete approval grant and complete token grant",
      rawGrant: incomplete,
      tokenResponseBody: tokenBody(complete),
      outcome: "fail",
      diagnostic: ["approval", 'Missing: ["note"]'],
    },
    {
      name: "a complete token row followed by an incomplete duplicate",
      rawGrant: complete,
      tokenResponseBody: tokenBody(duplicate),
      outcome: "fail",
      diagnostic: ["§7.3", "2 rows"],
    },
    {
      name: "a complete approval row followed by an incomplete duplicate",
      rawGrant: duplicate,
      tokenResponseBody: tokenBody(complete),
      outcome: "fail",
      diagnostic: ["approval", "2 rows"],
    },
    {
      name: "an OAuth approval grant with no token response capture",
      issuanceBinding: "oauth-rar",
      rawGrant: complete,
      outcome: "skip",
    },
    {
      name: "a non-OAuth approval grant with no OAuth token response",
      issuanceBinding: "non-oauth",
      rawGrant: complete,
      outcome: "pass",
    },
    {
      name: "a complete approval grant from an unidentified binding",
      rawGrant: complete,
      outcome: "skip",
    },
    {
      name: "a captured OAuth response without authorization details",
      issuanceBinding: "oauth-rar",
      rawGrant: complete,
      tokenResponseBody: {},
      outcome: "fail",
      diagnostic: ["§7.3", "one data-access result"],
    },
    {
      name: "a token result for a different grant",
      rawGrant: complete,
      tokenResponseBody: tokenBody({ ...complete, grant_id: "other-grant" }),
      outcome: "fail",
      diagnostic: ["§7.3", "one data-access result"],
    },
  ];
  for (const { name, issuanceBinding, rawGrant, tokenResponseBody, outcome, diagnostic } of scenarios) {
    it(`reports ${outcome} for ${name}`, async () => {
      const conformanceCase = ALL_CASES.find(
        ({ caseId }) => caseId === "AS-4/wildcard-fields-expanded-before-issuance"
      );
      assert.ok(conformanceCase);
      const adapter: TargetAdapter = new ReferenceTargetAdapter();
      adapter.reviewedStreams = async () => [stream];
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
      const result = await runCase(
        conformanceCase,
        makeContext(adapter, [
          {
            ...stream,
            primaryKey: ["id"],
            recordCount: 0,
            semantics: "mutable_state",
            expectedUnnarrowedWildcardFields: fields,
          },
        ])
      );
      assert.equal(result.outcome, outcome, result.detail ?? "No detail");
      for (const text of diagnostic ?? []) {
        assert.ok(result.detail?.includes(text), result.detail ?? "No detail");
      }
    });
  }
});

describe("AS-20 reads the replay refusal as structured evidence", () => {
  const CASE = "AS-20/refresh-reuse-revokes-the-family";

  /** A refreshable adapter whose replay refusal is rewritten by `rewrite`. */
  async function runWithReplay(rewrite: (real: RefreshRefusal | null) => RefreshRefusal | null) {
    class Rewriting extends RefreshableAdapter {
      override async issueRefreshableGrant(request: GrantRequest): Promise<RefreshableGrant | null> {
        const grant = await super.issueRefreshableGrant(request);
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

  it("fails a refusal that does not return invalid_grant", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 400, errorCode: "invalid_request" }));
    assert.equal(result.outcome, "fail", result.detail ?? "(no detail)");
  });

  it("skips, not passes, a replay answered 500", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 500 }));
    assert.equal(result.outcome, "skip", result.detail ?? "(no detail)");
  });

  it("skips, not fails, a replay answered 404 (the token route is unavailable)", async () => {
    const result = await runWithReplay(() => ({ refused: true, status: 404 }));
    assert.equal(result.outcome, "skip", result.detail ?? "(no detail)");
  });

  it("passes a resource server that lags family revocation inside the 60-second ceiling", async () => {
    const adapter = new RefreshableAdapter(undefined, new Set<Defect>(["lag-revocation-within-ceiling"]));
    const conformanceCase = ALL_CASES.find((c) => c.caseId === CASE);
    assert.ok(conformanceCase);
    const { streams } = await adapter.setup();
    try {
      const result = await runCase(conformanceCase, makeContext(adapter, streams));
      assert.equal(result.outcome, "pass", result.detail ?? "(no detail)");
    } finally {
      await adapter.teardown();
    }
  });

  it("skips a replay refusal that carries no status or code", async () => {
    const result = await runWithReplay(() => null);
    assert.equal(result.outcome, "skip", result.detail ?? "(no detail)");
  });
});
