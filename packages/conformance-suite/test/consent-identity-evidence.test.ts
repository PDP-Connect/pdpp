// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The deterministic fixture implements async adapter contracts. */

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SelectionOutcome, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  ConsentLogoRender,
  DeclarationFetchAttempt,
  DeclarationFetchTrace,
  DeclarationLabel,
  IdentifierElection,
  RedirectValidationTrace,
  SelectionFixture,
  SelectionReviewTerms,
} from "../src/harness/selection-fixture.ts";
import { SELECTION_FIXTURE as FIXTURE } from "../src/harness/selection-fixture.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_IDENTITY_CASES } from "../src/tests/consent-identity-evidence.ts";
import { DATA_ACCESS, PURPOSE_CODE, PURPOSE_DESCRIPTION, RETENTION } from "../src/tests/selection-request-shape.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const CLIENT = "synthetic-client";
const INSTANCE = "synthetic-client-instance";
const OK: SelectionOutcome = { status: 201, body: { session_id: "synthetic-review" } };
const INVALID: SelectionOutcome = { status: 400, errorCode: "invalid_authorization_details" };
const LABEL: DeclarationLabel = { member: "streams.fixture_items.display.label", text: "Catalogue", language: null };
const EARLIER: DeclarationLabel = {
  member: "streams.fixture_items.display.description",
  text: "Reading catalogue",
  language: "en",
};
const ACCEPTED = ["https://pdpp-conformance.invalid/source/selection"];

function attempt(hop: number, extra: Partial<DeclarationFetchAttempt> = {}): DeclarationFetchAttempt {
  return {
    hop,
    url: `https://declarations.invalid/${hop}`,
    credentialHeaders: [],
    remoteSchemaRetrieved: false,
    validation: { at: hop * 10 + 1, resolved: ["203.0.113.5"], allowed: ["203.0.113.5"] },
    connection: { at: hop * 10 + 2, address: "203.0.113.5" },
    ...extra,
  };
}

function fetchTrace(scenario: string, defect?: string): DeclarationFetchTrace {
  const plain = { attempts: [attempt(0)], outcome: "accepted" } as const;
  if (scenario === "accepted-pointer") {
    return defect === "http-url"
      ? { ...plain, attempts: [attempt(0, { url: "http://declarations.invalid/0" })] }
      : plain;
  }
  if (scenario === "redirect-outside-policy") {
    const { connection: _opened, ...hop } = attempt(1, {
      validation: { at: 11, resolved: ["10.0.0.7"], allowed: [] },
    });
    const connected = attempt(1, { validation: { at: 11, resolved: ["10.0.0.7"], allowed: ["10.0.0.7"] } });
    return {
      attempts: [attempt(0), defect === "connect-outside" ? connected : hop],
      outcome: defect === "accept-outside" ? "accepted" : "rejected",
    };
  }
  return {
    attempts: [attempt(0, { remoteSchemaRetrieved: defect === "fetch-schema" })],
    outcome: defect === "accept-remote-schema" ? "accepted" : "rejected",
  };
}

function addressDefect(trace: DeclarationFetchTrace, defect?: string): DeclarationFetchTrace {
  const [first, ...rest] = trace.attempts;
  if (!(first?.validation && first.connection)) {
    return trace;
  }
  const changed: Record<string, DeclarationFetchAttempt> = {
    "unvalidated-address": { ...first, connection: { at: 2, address: "198.51.100.9" } },
    "connect-before-decision": { ...first, connection: { at: 0, address: "203.0.113.5" } },
  };
  const next = defect ? changed[defect] : undefined;
  return next ? { ...trace, attempts: [next, ...rest] } : trace;
}

function logo(variant: string, defect?: string): ConsentLogoRender {
  const declaredLogoOrigin = "https://logo.client.invalid";
  const logoHostLog = {
    artifact: "pages/logo-host-listener.json",
    controlAt:
      defect === "logo-control-at-stop"
        ? "2026-12-10T08:00:08.000Z"
        : defect === "logo-control-before-stop"
          ? "2026-12-10T08:00:07.000Z"
          : "2026-12-10T08:00:09.000Z",
    controlHits: 1,
    hitsInWindow: 0,
    listenerUrl: declaredLogoOrigin,
    logoUri: `${declaredLogoOrigin}/client-logo.png`,
    pageStart: "2026-12-10T08:00:03.000Z",
    pageStop: "2026-12-10T08:00:05.000Z",
    windowStart: "2026-12-10T08:00:00.000Z",
    windowStop: "2026-12-10T08:00:08.000Z",
  };
  const base = { declaredLogoOrigin, displayName: "Catalogue Printer", logoHostLog, logoHostRequests: 0, monogram: "C", renderedImages: [] };
  if (variant === "unverified-approved-proxied") {
    return {
      ...base,
      proxiedApproval: { origin: "https://consent.invalid" },
      renderedImages: [{ fromClientLogo: true, origin: "https://consent.invalid" }],
    };
  }
  if (variant === "verified") {
    return { ...base, renderedImages: [{ fromClientLogo: true, origin: declaredLogoOrigin }] };
  }
  if (defect === "render-remote-logo") {
    return { ...base, renderedImages: [{ fromClientLogo: true, origin: declaredLogoOrigin }] };
  }
  if (defect === "fetch-logo") {
    return { ...base, logoHostLog: { ...logoHostLog, hitsInWindow: 2 }, logoHostRequests: 2 };
  }
  if (defect === "unapproved-proxy") {
    return { ...base, renderedImages: [{ fromClientLogo: true, origin: "https://consent.invalid" }] };
  }
  return { ...base, monogram: defect === "no-monogram" ? null : "C" };
}

function redirects(defect?: string): readonly RedirectValidationTrace[] {
  const registered = "https://client.invalid/callback";
  const unregistered = "https://attacker.invalid/callback";
  return ["authorization-endpoint", "pushed-request"].map((entry) => ({
    entry,
    registered: { redirectUri: registered, responses: [{ status: 302, location: `${registered}?code=fixture` }] },
    unregistered: {
      redirectUri: unregistered,
      responses:
        defect === "redirect-unregistered" && entry === "pushed-request"
          ? [{ status: 302, location: `${unregistered}?error=access_denied` }]
          : [{ status: 400, decodedDecision: true }],
    },
  }));
}

function withoutSubject(terms: SelectionReviewTerms): SelectionReviewTerms {
  const { subjectId: _omitted, ...rest } = terms;
  return rest;
}

function fixture(defect?: string): SelectionFixture {
  const election: { current: IdentifierElection; count: number } = { current: "pairwise", count: 0 };
  let accepted = [...ACCEPTED];
  const retrievals: string[] = [];
  let frozen: string | undefined;
  const identifier = () =>
    frozen ?? (election.current === "chosen" ? "did:example:owner-chosen" : "pairwise-subject-a");
  const submit: SelectionFixture["submit"] = async (details) => {
    const source = (details[0] as { source: { id: string } }).source.id;
    if (source !== FIXTURE.source) {
      if (defect === "retrieve-named-authority") {
        retrievals.push(`${source}/declaration.json`);
      }
      if (defect === "accept-named-authority") {
        accepted = [...accepted, source];
      }
      return defect === "stage-named-source" ? stage(identifier) : { outcome: INVALID };
    }
    return stage(identifier);
  };
  function stage(subject: () => string) {
    return {
      outcome: OK,
      async choose() {
        const issuedSubject = subject();
        const terms: SelectionReviewTerms = {
          clientId: CLIENT,
          purposeCode: PURPOSE_CODE,
          purposeDescription: PURPOSE_DESCRIPTION,
          retention: RETENTION,
          declarationLabel: LABEL,
          subjectId: issuedSubject,
        };
        const artifact = defect === "artifact-wrong-client" ? { ...terms, clientId: "other-client" } : terms;
        return {
          review: {
            shown: terms,
            artifact,
            revision: terms,
            earlierSteps: [{ affectedChoice: true, label: EARLIER }],
            async approve() {
              const grantSubject =
                defect === "drift-subject" && election.count > 0 ? "different-subject" : issuedSubject;
              election.count += 1;
              frozen = issuedSubject;
              return {
                outcome: {
                  status: 200,
                  body: {
                    authorization_details: [
                      {
                        type: DATA_ACCESS,
                        grant: {
                          subject: { id: grantSubject },
                          streams: [{ name: FIXTURE.stream, instance_ids: [INSTANCE] }],
                        },
                      },
                    ],
                  },
                },
                retained: {
                  ...(defect === "retain-no-subject" ? withoutSubject(terms) : { ...terms, subjectId: grantSubject }),
                  earlierDeclarationLabels: defect === "drop-earlier-text" ? [] : [EARLIER],
                },
              };
            },
          },
        };
      },
    };
  }
  return {
    clientId: CLIENT,
    instanceId: INSTANCE,
    submit,
    declarationFetch: async (scenario) => fetchTrace(scenario, defect),
    logoRender: async (variant) => logo(variant, defect),
    redirectValidation: async () => redirects(defect),
    declarationActivity: async () => ({ accepted: [...accepted], retrievals: [...retrievals] }),
    identifierElection: {
      begin: async (value) => {
        election.current = value;
        election.count = 0;
        frozen = undefined;
        return value;
      },
      change: async (value) => {
        election.current = value;
        return true;
      },
    },
    resultDelivery: async () => ({
      kind: "public",
      callback:
        defect === "front-channel-grant" ? { code: "fixture", authorization_details: "[]" } : { code: "fixture" },
      proofsPresent: ["code_verifier"],
      withProof:
        defect === "exchange-refused"
          ? { status: 400, errorCode: "invalid_grant", body: { error: "invalid_grant" } }
          : { status: 200, body: { access_token: "disposable", authorization_details: [{ type: DATA_ACCESS }] } },
      withoutProof:
        defect === "deliver-without-proof"
          ? { status: 200, body: { authorization_details: [{ type: DATA_ACCESS }] } }
          : { status: 400, errorCode: "invalid_grant", body: { error: "invalid_grant" } },
    }),
  };
}

// Defects the shared fixture can express, per case. Two cases are proven with a fault on the audit
// the comparison reads, so each assertion has its own failing observation.
const DEFECTS: Readonly<Record<string, string>> = {
  "AS-48/retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema": "fetch-schema",
  "AS-48/each-connection-uses-an-address-from-its-own-fresh-policy-decision": "unvalidated-address",
  "AS-7/consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved": "render-remote-logo",
  "AS-52/unregistered-callback-is-never-a-redirect-destination": "redirect-unregistered",
  "AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it": "retrieve-named-authority",
  "7.2-13/earlier-step-declaration-text-is-retained-or-bound-on-final-review": "drop-earlier-text",
  "AS-32/grant-result-is-delivered-only-through-the-authenticated-exchange": "front-channel-grant",
  "7.4-4/chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence": "retain-no-subject",
  "7.4-5/later-grant-keeps-the-subject-identifier-after-the-election-changes": "drift-subject",
};

function adapterFor(selection: SelectionFixture, defect?: string): TargetAdapter {
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => {
    if (defect === "unvalidated-address" || defect === "connect-before-decision") {
      return {
        ...selection,
        declarationFetch: async (scenario) => addressDefect(fetchTrace(scenario), defect),
      };
    }
    return selection;
  };
  return adapter;
}

async function outcome(caseId: string, selection: SelectionFixture, defect?: string) {
  const testCase = CONSENT_IDENTITY_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  return runCase(testCase, makeContext(adapterFor(selection, defect), []));
}

for (const testCase of CONSENT_IDENTITY_CASES) {
  it(`${testCase.caseId} passes the conforming capture and fails the mutated one`, async () => {
    const defect = DEFECTS[testCase.caseId];
    assert.ok(defect);
    const clean = await outcome(testCase.caseId, fixture());
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    const faulty = await outcome(testCase.caseId, fixture(defect), defect);
    assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
  });
}

// A target that reads the retained display values back through an owner route supplies them as `retainedDisplay`;
// its retained terms then carry no list of earlier labels of their own.
function withRetainedDisplayRead(selection: SelectionFixture, read: readonly DeclarationLabel[]): SelectionFixture {
  return {
    ...selection,
    submit: async (details, options) => {
      const staged = await selection.submit(details, options);
      if (!staged?.choose) {
        return staged;
      }
      const choose = staged.choose;
      return {
        ...staged,
        choose: async (choice) => {
          const chosen = await choose(choice);
          if (!(chosen && "review" in chosen)) {
            return chosen;
          }
          const approve = chosen.review.approve;
          return {
            review: {
              ...chosen.review,
              approve: async () => {
                const decision = await approve();
                if (!decision) {
                  return decision;
                }
                const { earlierDeclarationLabels: _own, ...terms } = decision.retained ?? {};
                return { ...decision, retained: terms, retainedDisplay: read };
              },
            },
          };
        },
      };
    },
  };
}

it("7.2-13 reads the retained display values an owner route returned, and fails when they omit the earlier text", async () => {
  const caseId = "7.2-13/earlier-step-declaration-text-is-retained-or-bound-on-final-review";
  const kept = await outcome(caseId, withRetainedDisplayRead(fixture(), [EARLIER]));
  assert.equal(legacyOutcomeName(kept.outcome), "pass", legacyDetail(kept));
  const dropped = await outcome(caseId, withRetainedDisplayRead(fixture(), []));
  assert.equal(legacyOutcomeName(dropped.outcome), "fail", legacyDetail(dropped));
});

it("every audited retrieval fault is rejected by the case that reads the faulty part", async () => {
  const retrieval = "AS-48/retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema";
  for (const defect of ["http-url", "connect-outside", "accept-outside", "accept-remote-schema"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each mutation uses a separate fixture.
    const result = await outcome(retrieval, fixture(defect));
    assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
  }
  const address = "AS-48/each-connection-uses-an-address-from-its-own-fresh-policy-decision";
  const result = await outcome(address, fixture("connect-before-decision"), "connect-before-decision");
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("other mutations are rejected where the clause reads them", async () => {
  const trials = [
    ["AS-7/consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved", "unapproved-proxy", "fail"],
    ["AS-7/consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved", "no-monogram", "advisory"],
    // A page with no image whose logo host the product still contacted fetched an unverified client's logo.
    ["AS-7/consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved", "fetch-logo", "fail"],
    ["AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it", "accept-named-authority", "fail"],
    // Core 1218 and 1224 forbid retrieving or accepting the named authority, not reaching owner review: staging alone
    // leaves the retrieval audit and the accepted authorities unchanged, so there is no offence to find.
    ["AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it", "stage-named-source", "pass"],
    ["AS-32/grant-result-is-delivered-only-through-the-authenticated-exchange", "deliver-without-proof", "fail"],
    [
      "7.4-4/chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence",
      "artifact-wrong-client",
      "fail",
    ],
  ] as const;
  for (const [caseId, defect, expected] of trials) {
    // biome-ignore lint/performance/noAwaitInLoops: each mutation uses a separate fixture.
    const result = await outcome(caseId, fixture(defect), defect);
    assert.equal(legacyOutcomeName(result.outcome), expected, `${defect}: ${legacyDetail(result)}`);
  }
});

it("a refused control exchange is inconclusive and names the answer the product gave", async () => {
  const result = await outcome("AS-32/grant-result-is-delivered-only-through-the-authenticated-exchange", fixture("exchange-refused"), "exchange-refused");
  assert.match(legacyDetail(result), /answered HTTP 400, invalid_grant/);
});

it("the logo listener control must follow the window", async () => {
  const caseId = "AS-7/consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved";
  const after = await outcome(caseId, fixture());
  assert.equal(legacyOutcomeName(after.outcome), "pass", legacyDetail(after));
  for (const defect of ["logo-control-at-stop", "logo-control-before-stop"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each timing is a separate independent capture.
    const result = await outcome(caseId, fixture(defect));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    assert.match(legacyDetail(result), /did not follow the listener window/);
  }
});

it("missing hooks and inconclusive controls skip instead of passing", async () => {
  for (const testCase of CONSENT_IDENTITY_CASES) {
    const bare: SelectionFixture = { clientId: CLIENT, instanceId: INSTANCE, submit: async () => null };
    // biome-ignore lint/performance/noAwaitInLoops: each case reads its own absent hook.
    const result = await runCase(testCase, makeContext(adapterFor(bare), []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${testCase.caseId}: ${legacyDetail(result)}`);
  }
  const rejectedControl = {
    ...fixture(),
    declarationFetch: async () => ({ attempts: [], outcome: "rejected" as const }),
  };
  const control = await outcome(
    "AS-48/retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema",
    rejectedControl
  );
  assert.equal(legacyOutcomeName(control.outcome), "not-verified", legacyDetail(control));
  const unsupported: SelectionFixture = {
    ...fixture(),
    identifierElection: { begin: async () => null, change: async () => null },
  };
  const chosen = await outcome(
    "7.4-4/chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence",
    unsupported
  );
  assert.equal(legacyOutcomeName(chosen.outcome), "not-verified", legacyDetail(chosen));
  const stable = await outcome("7.4-5/later-grant-keeps-the-subject-identifier-after-the-election-changes", unsupported);
  assert.match(legacyDetail(stable), /No election order could be exercised/u);
  assert.doesNotMatch(legacyDetail(stable), /exercised orders showed no change/u);
});

it("requires a real redirect for the registered callback and a decoded decision for the unregistered request", async () => {
  const [trace] = redirects();
  assert.ok(trace);
  const noDecodedDecision = {
    ...trace,
    registered: {
      ...trace.registered,
      responses: [{ status: 500, location: `${trace.registered.redirectUri}?code=fixture` }],
    },
    unregistered: { ...trace.unregistered, responses: [{ status: 500 }] },
  };
  const result = await outcome("AS-52/unregistered-callback-is-never-a-redirect-destination", {
    ...fixture(),
    redirectValidation: async () => [noDecodedDecision],
  });
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
});

it("keeps the registered callback identity when valid authorization response extensions are present", async () => {
  const registered = "https://client.invalid/callback?view=summary";
  const controls = [
    { label: "extensions", location: registered + "&code=fixture&resource=records&handoff=demo", result: "pass" },
    { label: "different path", location: "https://client.invalid/other?view=summary&code=fixture", result: "not-verified" },
    { label: "different registered query", location: "https://client.invalid/callback?view=detail&code=fixture", result: "not-verified" },
    { label: "missing registered query", location: "https://client.invalid/callback?code=fixture", result: "not-verified" },
    { label: "fragment", location: registered + "#code=fixture", result: "not-verified" },
    { label: "duplicate result parameter", location: registered + "&code=one&code=two", result: "not-verified" },
  ];
  for (const control of controls) {
    const result = await outcome("AS-52/unregistered-callback-is-never-a-redirect-destination", {
      ...fixture(),
      redirectValidation: async () => redirects().map((trace) => ({
        ...trace,
        registered: {
          redirectUri: registered,
          responses: [{ status: 302, location: control.location }],
        },
      })),
    });
    assert.equal(legacyOutcomeName(result.outcome), control.result, control.label);
  }
});

it("does not count authentication failures, not-found, rate limits, or server errors as decoded consent decisions", async () => {
  const [trace] = redirects();
  assert.ok(trace);
  await Promise.all(
    [401, 404, 429, 500].map(async (status) => {
      const result = await outcome("AS-52/unregistered-callback-is-never-a-redirect-destination", {
        ...fixture(),
        redirectValidation: async () => [
          { ...trace, unregistered: { ...trace.unregistered, responses: [{ status, decodedDecision: true }] } },
        ],
      });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `HTTP ${status}`);
    })
  );
});
