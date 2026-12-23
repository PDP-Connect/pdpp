// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A passing case cites the request the target's adapter made, and only that. The in-process reference
// adapter decides these in its own process and sends no request, so each case passes bare; an adapter
// that does send one gets it cited, with no body text and no header value.

import assert from "node:assert/strict";
import test from "node:test";
import type {
  DeclarationOutcome,
  GrantRequest,
  IssuedGrant,
  StagedApproval,
  TargetAdapter,
  UrlHostedClientOutcome,
} from "../src/harness/adapter.ts";
import type { CapturedRequest } from "../src/harness/http-evidence-shape.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ALL_CASES } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SECRET = "tok_live_SECRET_VALUE";
/**
 * Since 69d81ec621 a case also cites the requests its adapter made while it ran, so the self-test stand-in's own
 * loopback token call (fetchTokenResponse) appears. What these tests pin is the request the adapter hook reports,
 * so the stand-in's loopback calls are left out.
 */
const hookSent = <E extends { request: { url: string } }>(evidence: readonly E[] | undefined): E[] =>
  (evidence ?? []).filter(({ request }) => !request.url.startsWith("http://127.0.0.1"));
const LABELS = ["declaration:", "offer:", "artifact", "resolved grant"];
const sent = (path: string, headerNames: readonly string[] = ["content-type"]): CapturedRequest => ({
  method: "POST",
  url: `https://as.example${path}`,
  headerNames,
});

/** The self-test stand-in, with the request each of these hooks would have sent over HTTP. */
class SendingAdapter extends SelfTestAdapter {
  override async submitDeclarationDocument(document: Readonly<Record<string, unknown>>) {
    const outcome = await super.submitDeclarationDocument(document);
    return outcome && ({ ...outcome, request: sent("/par", ["authorization", "content-type"]) } as DeclarationOutcome);
  }

  override async submitDeclaration(declaration: Parameters<SelfTestAdapter["submitDeclaration"]>[0]) {
    return { ...(await super.submitDeclaration(declaration)), request: sent("/par") };
  }

  override async offerUrlHostedClientIdentity(offer: Parameters<SelfTestAdapter["offerUrlHostedClientIdentity"]>[0]) {
    const outcome: UrlHostedClientOutcome = await super.offerUrlHostedClientIdentity(offer);
    return { ...outcome, request: sent("/par") };
  }

  override async stageApproval(request: GrantRequest): Promise<StagedApproval | null> {
    const staged = await super.stageApproval(request);
    if (!staged) {
      return staged;
    }
    const refuse = staged.approveWithTokenResponse;
    return {
      ...staged,
      approveWithTokenResponse: async (revision) => {
        const result = await refuse?.(revision);
        return result?.approvalRefusal
          ? { ...result, approvalRefusal: { ...result.approvalRefusal, request: sent("/par") } }
          : (result ?? { grant: null });
      },
    };
  }

  override async issueGrant(request: GrantRequest): Promise<IssuedGrant | null> {
    const issued = await super.issueGrant(request);
    return issued && { ...issued, rawGrantExchange: { request: sent("/par"), status: 200 } };
  }
}

async function run(caseId: string, adapter: SelfTestAdapter) {
  const found = ALL_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  const { streams } = await adapter.setup();
  try {
    return await runCase(found, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

const CASES = [
  "AS-22/unknown-stream-semantics-refused",
  "AS-22/unknown-source-kind-refused",
  "AS-22/invalid-declaration-locale-refused",
  "AS-27/nonboolean-consent-period-flag-refused",
  "AS-27/nonstring-consent-time-field-refused",
  "AS-15/approval-requires-the-issued-revision",
  "AS-16/provider-native-source-id-mismatch-refused",
  "AS-16/key-field-not-declared-in-schema-refused",
  "AS-15/rendered-client-claims-bound-with-attribution",
  "AS-3/client-claims-stay-outside-the-resolved-grant",
] as const;

for (const caseId of CASES) {
  test(`${caseId} passes bare when no request was sent, and cites the request that was`, async () => {
    const bare = await run(caseId, new SelfTestAdapter());
    assert.equal(legacyOutcomeName(bare.outcome), "pass");
    assert.deepEqual(hookSent(bare.evidence), [], "an in-process decision cites no request");

    const sending: TargetAdapter = new SendingAdapter();
    sending.reviewExchange = () => ({ request: sent("/par"), status: 200 });
    const cited = await run(caseId, sending as SelfTestAdapter);
    assert.equal(legacyOutcomeName(cited.outcome), "pass");
    assert.ok(hookSent(cited.evidence).length, "the sent request is cited");
    for (const exchange of hookSent(cited.evidence)) {
      assert.equal(exchange.request.method, "POST");
      assert.ok(exchange.request.url.startsWith("<target-origin>/"), exchange.request.url);
      assert.ok(Number.isInteger(exchange.response.status));
      assert.ok(!JSON.stringify(exchange).includes(SECRET));
      for (const label of LABELS) {
        assert.ok(!exchange.request.url.includes(label), `${label} is a label, not a request`);
      }
    }
  });
}

// The grant-integrity cases cite the review read, the approval that returned the grant and the token
// call, each only where the adapter recorded it.
const STREAM = { name: "notes", fields: ["id", "title", "note"] };
// AS-3 judges name uniqueness only on a grant that holds two or more streams.
const SECOND_STREAM = { name: "tasks", fields: ["id", "title"] };

function wildcardAdapter(recorded: boolean, streams: { name: string; fields: string[] }[] = [STREAM]): TargetAdapter {
  const GRANT = { grant_id: "fixture-grant", streams };
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.reviewedStreams = () => Promise.resolve(streams);
  if (recorded) {
    adapter.reviewExchange = () => ({
      request: { method: "GET", url: "https://ps.example/pdpp/v1/authorize/s/review", headerNames: ["authorization"] },
      status: 200,
    });
  }
  adapter.stageApproval = () =>
    Promise.resolve({
      handle: "fixture-review",
      approve: () =>
        Promise.resolve({
          accessToken: "fixture-token",
          grantId: "fixture-grant",
          streams,
          rawGrant: GRANT,
          tokenResponseBody: { authorization_details: [{ type: "https://pdpp.dev/data-access", grant: GRANT }] },
          ...(recorded && {
            rawGrantExchange: {
              request: {
                method: "POST",
                url: "https://ps.example/pdpp/v1/authorize/s/approve",
                headerNames: ["authorization"],
              },
              status: 200,
            },
            tokenRequest: { method: "POST", url: "https://ps.example/pdpp/v1/token", headerNames: ["content-type"] },
            tokenResponseStatus: 200,
          }),
        }),
    });
  return adapter;
}

for (const [caseId, method] of [
  ["AS-4/wildcard-fields-expanded-before-issuance", "GET"],
  ["AS-4/approval-grant-freezes-expanded-wildcard-fields", "POST"],
  ["AS-32/wildcard-token-response-carries-one-result", "POST"],
  ["AS-3/wildcard-grant-stream-names-are-unique", "POST"],
] as const) {
  test(`${caseId} cites the review, approval or token request the adapter recorded`, async () => {
    const found = ALL_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(found, caseId);
    for (const recorded of [false, true]) {
      const adapter = wildcardAdapter(recorded, caseId.startsWith("AS-3/") ? [STREAM, SECOND_STREAM] : [STREAM]);
      const context = makeContext(adapter, [
        {
          ...STREAM,
          primaryKey: ["id"],
          recordCount: 0,
          semantics: "mutable_state",
          expectedUnnarrowedWildcardFields: STREAM.fields,
        },
      ]);
      // biome-ignore lint/performance/noAwaitInLoops: each mode owns its adapter
      const result = await runCase(found, context);
      assert.equal(legacyOutcomeName(result.outcome), "pass", caseId);
      if (!recorded) {
        assert.deepEqual(result.evidence ?? [], [], "no recorded request, nothing cited");
        continue;
      }
      assert.ok(result.evidence?.length);
      assert.ok(result.evidence?.some((exchange) => exchange.request.method === method));
      for (const exchange of result.evidence ?? []) {
        assert.ok(exchange.request.url.startsWith("<target-origin>/"));
        assert.ok(!JSON.stringify(exchange.response.body).includes("fixture-grant"), "body is shape only");
        assert.ok(!JSON.stringify(exchange.response.body).includes("title"), "field names are not copied");
      }
    }
  });
}

/**
 * Since 01a46394b4 the artifact case compares the artifact with the grant the same staged approval issues, and is Not run
 * without one. The self-test stand-in publishes no grant body here, so give approval one built from the artifact's own
 * resolved values: the case then still finds what the incomplete artifact leaves out.
 */
function exposingGrant<A extends SelfTestAdapter>(adapter: A): A {
  const stage = adapter.stageApproval.bind(adapter);
  adapter.stageApproval = async (request: GrantRequest) => {
    const staged = await stage(request);
    return (
      staged && {
        ...staged,
        approve: async (...args: Parameters<StagedApproval["approve"]>) => {
          const issued = await staged.approve(...args);
          const artifact = (await staged.approvalArtifact?.()) as Record<string, unknown> | undefined;
          if (!(issued && artifact)) {
            return issued;
          }
          const streams = (artifact.streams as Record<string, unknown>[] | undefined) ?? [];
          return {
            ...issued,
            rawGrant: {
              grant_id: issued.grantId,
              purpose_code: artifact.purpose,
              client: artifact.client,
              streams: streams.map(({ name, instance_ids, resources }) => ({ name, instance_ids, resources })),
            },
          };
        },
      }
    );
  };
  return adapter;
}

test("the incomplete reference approval artifact fails with its recorded exchange", async () => {
  const caseId = "AS-15/final-approval-artifact-carries-resolved-terms";
  // The artifact is incomplete by the target's own defect: a conforming one states every resolved fact (Core 1411).
  const thin = new Set(["thin-approval-artifact" as const]);
  const bare = await run(caseId, exposingGrant(new SelfTestAdapter(undefined, thin)));
  assert.equal(legacyOutcomeName(bare.outcome), "fail");
  assert.deepEqual(hookSent(bare.evidence), []);
  const adapter: TargetAdapter = exposingGrant(new SendingAdapter(undefined, thin));
  adapter.reviewExchange = () => ({ request: sent("/par"), status: 200 });
  const cited = await run(caseId, adapter as SelfTestAdapter);
  assert.equal(legacyOutcomeName(cited.outcome), "fail");
  assert.ok(cited.evidence?.some(({ request }) => request.method === "POST"));
});

for (const caseId of [
  "AS-50/valid-url-hosted-client-identity-accepted",
  "AS-50/malformed-url-hosted-client-identity-refused",
]) {
  test(`${caseId} cites the observed HTTP exchange while requiring an HTTPS fixture`, async () => {
    const bare = await run(caseId, new SelfTestAdapter());
    assert.equal(legacyOutcomeName(bare.outcome), "not-verified");
    // The stand-in fetches the document in process; the run keeps that fetch as an added row, and cites no AS request.
    assert.deepEqual(
      (bare.evidence ?? []).filter((row) => !row.appended),
      []
    );
    const cited = await run(caseId, new SendingAdapter());
    assert.equal(legacyOutcomeName(cited.outcome), "not-verified");
    assert.ok(cited.evidence?.some(({ request }) => request.method === "POST"));
    assert.ok(cited.evidence?.every(({ request }) => request.url.startsWith("<target-origin>/")));
  });
}
