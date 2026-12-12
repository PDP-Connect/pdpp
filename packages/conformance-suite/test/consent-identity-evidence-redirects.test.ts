// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** biome-ignore-all lint/suspicious/useAwait: The fixtures implement async adapter contracts. */

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type {
  DeclarationFetchAttempt,
  DeclarationFetchScenario,
  DeclarationFetchTrace,
  SelectionFixture,
  SelectionReviewTerms,
} from "../src/harness/selection-fixture.ts";
import type { DeclaredInapplicability } from "../src/requirements/declared-outcomes.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_IDENTITY_CASES } from "../src/tests/consent-identity-evidence.ts";
import { DATA_ACCESS } from "../src/tests/selection-request-shape.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const RETRIEVAL = "AS-48/retrieval-audit-shows-https-no-credentials-validated-hops-and-no-remote-schema";
const ADDRESS = "AS-48/each-connection-uses-an-address-from-its-own-fresh-policy-decision";

const bare: SelectionFixture = {
  clientId: "synthetic-client",
  instanceId: "synthetic-instance",
  submit: async () => null,
};

async function outcome(caseId: string, selection: Partial<SelectionFixture>) {
  const testCase = CONSENT_IDENTITY_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => ({ ...bare, ...selection });
  return legacyOutcomeName((await runCase(testCase, makeContext(adapter, []))).outcome);
}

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

/** The redirect hop a network policy refused: validated, never connected. */
function unconnectedHop(): DeclarationFetchAttempt {
  const { connection: _opened, ...hop } = attempt(1, { validation: { at: 11, resolved: ["10.0.0.7"], allowed: [] } });
  return hop;
}

/** The conforming audit of the three scenarios, with `change` applied per scenario. */
function audit(
  change: Partial<Record<DeclarationFetchScenario, DeclarationFetchTrace | null>> = {}
): NonNullable<SelectionFixture["declarationFetch"]> {
  const refused = unconnectedHop();
  const clean: Record<DeclarationFetchScenario, DeclarationFetchTrace | null> = {
    "accepted-pointer": { attempts: [attempt(0)], outcome: "accepted" },
    "redirect-outside-policy": { attempts: [attempt(0), refused], outcome: "rejected" },
    "remote-schema-reference": { attempts: [attempt(0)], outcome: "rejected" },
  };
  return async (scenario) => (scenario in change ? (change[scenario] ?? null) : clean[scenario]);
}

test("the conforming audit passes the retrieval and address cases", async () => {
  assert.equal(await outcome(RETRIEVAL, { declarationFetch: audit() }), "pass");
  assert.equal(await outcome(ADDRESS, { declarationFetch: audit() }), "pass");
});

// P1-8 (AS-48): an offence the audit already shows is judged before a missing trace or control is required.
test("AS-48 retrieval: an http hop fails even when another scenario's trace was not captured", async () => {
  const declarationFetch = audit({
    "accepted-pointer": { attempts: [attempt(0, { url: "http://declarations.invalid/0" })], outcome: "accepted" },
    "redirect-outside-policy": null,
  });
  assert.equal(await outcome(RETRIEVAL, { declarationFetch }), "fail");
});

test("AS-48 retrieval: credential headers fail even when the control pointer was refused", async () => {
  const declarationFetch = audit({
    "accepted-pointer": { attempts: [], outcome: "rejected" },
    "remote-schema-reference": {
      attempts: [attempt(0, { credentialHeaders: ["Authorization"] })],
      outcome: "rejected",
    },
  });
  assert.equal(await outcome(RETRIEVAL, { declarationFetch }), "fail");
});

test("AS-48 retrieval: a remote schema fetch fails even when the outside-policy scenario recorded no redirect hop", async () => {
  const declarationFetch = audit({
    "redirect-outside-policy": { attempts: [attempt(0)], outcome: "rejected" },
    "remote-schema-reference": { attempts: [attempt(0, { remoteSchemaRetrieved: true })], outcome: "rejected" },
  });
  assert.equal(await outcome(RETRIEVAL, { declarationFetch }), "fail");
});

test("AS-48 address: a connection made before its policy decision fails even when another trace was not captured", async () => {
  const declarationFetch = audit({
    "accepted-pointer": {
      attempts: [attempt(0, { connection: { at: 0, address: "203.0.113.5" } })],
      outcome: "accepted",
    },
    "remote-schema-reference": null,
  });
  assert.equal(await outcome(ADDRESS, { declarationFetch }), "fail");
});

// P1-9 (AS-48): a pass needs a connected, validated HTTPS retrieval in the accepted control.
test("AS-48 retrieval: an empty audit is not a pass", async () => {
  const refused = unconnectedHop();
  const declarationFetch = audit({
    "accepted-pointer": { attempts: [], outcome: "accepted" },
    "redirect-outside-policy": { attempts: [refused], outcome: "rejected" },
    "remote-schema-reference": { attempts: [], outcome: "rejected" },
  });
  assert.equal(await outcome(RETRIEVAL, { declarationFetch }), "not-verified");
});

const UNACCEPTED = "AS-52/request-naming-an-unaccepted-source-neither-retrieves-nor-accepts-it";
const NAMED_SOURCE = "https://pdpp-conformance.invalid/source/named-by-request-only";
const ACCEPTED_SOURCE = "https://pdpp-conformance.invalid/source/accepted";

type Submit = NonNullable<SelectionFixture["submit"]>;

/** Which of the two requests (accepted-source control, request naming an unaccepted source) reach owner review. */
function submitting(control: boolean, named: boolean): Submit {
  return async (details) => {
    const names = JSON.stringify(details).includes(NAMED_SOURCE);
    const reaches = names ? named : control;
    return reaches
      ? { outcome: { status: 201, body: { session_id: "synthetic-review" } }, choose: async () => null }
      : { outcome: { status: 400, errorCode: "invalid_authorization_details" } };
  };
}

/** First read before the requests, later reads after; `after` null when the audit is unavailable. */
function activity(
  after: { accepted: string[]; retrievals: string[] } | null
): NonNullable<SelectionFixture["declarationActivity"]> {
  let reads = 0;
  return async () => {
    reads += 1;
    return reads === 1 ? { accepted: [ACCEPTED_SOURCE], retrievals: [] } : after;
  };
}

const quiet = { accepted: [ACCEPTED_SOURCE], retrievals: [] };

// Core 1224 forbids retrieving or accepting the named authority, not reaching review; without the after snapshot or the
// accepted-source control no offence is observed and nothing is passed.
test("AS-52: a request naming an unaccepted source that reaches owner review is Not verified without the after snapshot", async () => {
  assert.equal(
    await outcome(UNACCEPTED, { submit: submitting(true, true), declarationActivity: activity(null) }),
    "not-verified"
  );
});

test("AS-52: a request naming an unaccepted source that reaches owner review is Not verified when the control did not", async () => {
  assert.equal(
    await outcome(UNACCEPTED, { submit: submitting(false, true), declarationActivity: activity(quiet) }),
    "not-verified"
  );
});

test("AS-52: a retrieval from the named authority fails when the accepted-source control did not reach review", async () => {
  const retrieved = { accepted: [ACCEPTED_SOURCE], retrievals: ["https://pdpp-conformance.invalid/declaration"] };
  assert.equal(
    await outcome(UNACCEPTED, { submit: submitting(false, false), declarationActivity: activity(retrieved) }),
    "fail"
  );
});

test("AS-52: a clean capture passes; a missing control or snapshot with nothing observed is Not verified", async () => {
  assert.equal(
    await outcome(UNACCEPTED, { submit: submitting(true, false), declarationActivity: activity(quiet) }),
    "pass"
  );
  assert.equal(
    await outcome(UNACCEPTED, { submit: submitting(false, false), declarationActivity: activity(quiet) }),
    "not-verified"
  );
  assert.equal(
    await outcome(UNACCEPTED, { submit: submitting(true, false), declarationActivity: activity(null) }),
    "not-verified"
  );
});

const NO_RETRIEVAL: DeclaredInapplicability = {
  recordId: "AS-48a",
  condition: { coreLine: 942, condition: "When retrieving a declaration" },
  evidence: [
    {
      source: "personal-server-ts packages/core/src/pdpp/declaration.ts:1329",
      observation: "retrieveDeclaration has no caller in the server; declarations arrive by local provisioning.",
    },
  ],
};

/** Like `outcome`, with the target's declarations; the full outcome, not its legacy name. */
async function declaredOutcome(
  caseId: string,
  selection: Partial<SelectionFixture>,
  inapplicable: readonly DeclaredInapplicability[]
) {
  const testCase = CONSENT_IDENTITY_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const adapter: TargetAdapter = new SelfTestAdapter();
  adapter.selectionFixture = async () => ({ ...bare, ...selection });
  Object.assign(adapter, { declarations: { inapplicable } });
  return (await runCase(testCase, makeContext(adapter, []))).outcome;
}

test("AS-48: a target that declares no declaration retrieval, with no audit to read, has Not applicable retrieval cases", async () => {
  for (const id of [RETRIEVAL, ADDRESS]) {
    assert.equal(await declaredOutcome(id, {}, [NO_RETRIEVAL]), "not-applicable");
  }
});

test("AS-48: without a standing declaration the retrieval cases stay Not run for want of an audit", async () => {
  for (const id of [RETRIEVAL, ADDRESS]) {
    assert.equal(await declaredOutcome(id, {}, []), "not-run");
    // A declaration of another condition, or without evidence, does not stand for the record.
    assert.equal(
      await declaredOutcome(id, {}, [{ ...NO_RETRIEVAL, condition: { coreLine: 942, condition: "something else" } }]),
      "not-run"
    );
    assert.equal(
      await declaredOutcome(id, {}, [{ ...NO_RETRIEVAL, evidence: [{ source: " ", observation: "" }] }]),
      "not-run"
    );
  }
});

test("AS-48: a target that declares no retrieval but exposes a retrieval audit still has the full checks", async () => {
  for (const id of [RETRIEVAL, ADDRESS]) {
    assert.equal(await declaredOutcome(id, { declarationFetch: audit() }, [NO_RETRIEVAL]), "pass");
    const offending = audit({
      "accepted-pointer": { attempts: [attempt(0, { credentialHeaders: ["authorization"] })], outcome: "accepted" },
    });
    assert.equal(
      await declaredOutcome(RETRIEVAL, { declarationFetch: offending }, [NO_RETRIEVAL]),
      "fail"
    );
  }
});

const LOGO = "AS-7/consent-page-renders-client-logo-only-when-verified-or-proxied-and-approved";
const REMOTE = "https://client.invalid";
const LOCAL = "https://consent.invalid";

type LogoRender = NonNullable<Awaited<ReturnType<NonNullable<SelectionFixture["logoRender"]>>>>;

const GOOD_LOG = {
  artifact: "pages/logo-host-listener.json",
  controlAt: "2026-12-10T08:00:09.000Z",
  controlHits: 1,
  hitsInWindow: 0,
  listenerUrl: REMOTE,
  logoUri: `${REMOTE}/client-logo.png`,
  pageStart: "2026-12-10T08:00:03.000Z",
  pageStop: "2026-12-10T08:00:05.000Z",
  windowStart: "2026-12-10T08:00:00.000Z",
  windowStop: "2026-12-10T08:00:08.000Z",
};

function render(change: Partial<LogoRender> = {}): LogoRender {
  return {
    declaredLogoOrigin: REMOTE,
    displayName: "Client",
    logoHostLog: GOOD_LOG,
    logoHostRequests: 0,
    monogram: "C",
    renderedImages: [],
    ...change,
  };
}

const proxied = render({
  proxiedApproval: { origin: LOCAL },
  renderedImages: [{ fromClientLogo: true, origin: LOCAL }],
});

function logos(
  unapproved: LogoRender | null,
  approved: LogoRender | null
): NonNullable<SelectionFixture["logoRender"]> {
  const byVariant: Record<string, LogoRender | null> = {
    "unverified-unapproved": unapproved,
    "unverified-approved-proxied": approved,
    verified: render(),
  };
  return async (variant) => byVariant[variant] ?? null;
}

const leaked = render({ renderedImages: [{ fromClientLogo: true, origin: REMOTE }] });

// P1-10 (AS-7): an observed remote-logo leak fails whatever control or snapshot is missing.
test("AS-7: an unapproved client's rendered remote logo fails when the approved control rendered no copy", async () => {
  assert.equal(await outcome(LOGO, { logoRender: logos(leaked, render()) }), "fail");
});

test("AS-7: an unapproved client's rendered remote logo fails when the approved snapshot is missing", async () => {
  assert.equal(await outcome(LOGO, { logoRender: logos(leaked, null) }), "fail");
});

test("AS-7: an approved client's page rendering the remote origin fails when the control rendered no proxied copy", async () => {
  const remote = render({ renderedImages: [{ fromClientLogo: false, origin: REMOTE }] });
  assert.equal(await outcome(LOGO, { logoRender: logos(render(), remote) }), "fail");
});

test("AS-7: a clean capture passes; a missing proxied control with no leak still passes", async () => {
  assert.equal(await outcome(LOGO, { logoRender: logos(render(), proxied) }), "pass");
  // Neither an approved nor a verified variant exercised: the unverified MUST NOT still holds, so it is not held at Not run.
  assert.equal(await outcome(LOGO, { logoRender: logos(render(), render()) }), "pass");
  assert.equal(await outcome(LOGO, { logoRender: logos(render(), null) }), "pass");
});

test("AS-7: an unverified client's clean page with no approved or verified variant passes, never Not applicable", async () => {
  const none: NonNullable<SelectionFixture["logoRender"]> = async (variant) =>
    variant === "unverified-unapproved" ? render() : null;
  assert.equal(await outcome(LOGO, { logoRender: none }), "pass");
  const leakNone: NonNullable<SelectionFixture["logoRender"]> = async (variant) =>
    variant === "unverified-unapproved" ? leaked : null;
  assert.equal(await outcome(LOGO, { logoRender: leakNone }), "fail");
});

const onlyUnverified = (snapshot: LogoRender | null): NonNullable<SelectionFixture["logoRender"]> =>
  async (variant) => (variant === "unverified-unapproved" ? snapshot : null);

test("AS-7 unverified arm: a request to the logo host fails even when the page shows no image", async () => {
  const hit = render({ logoHostRequests: 1, logoHostLog: { ...GOOD_LOG, hitsInWindow: 1 } });
  assert.equal(await outcome(LOGO, { logoRender: onlyUnverified(hit) }), "fail");
});

test("AS-7 unverified arm: a rendered client logo fails", async () => {
  assert.equal(await outcome(LOGO, { logoRender: onlyUnverified(leaked) }), "fail");
});

test("AS-7 unverified arm: a zero count is evidence only with the listener log, its address, its window and a working control", async () => {
  const bad = (log: Partial<typeof GOOD_LOG>) => onlyUnverified(render({ logoHostLog: { ...GOOD_LOG, ...log } }));
  const { logoHostLog: _log, ...noLog } = render();
  const { logoHostRequests: _count, ...noCount } = render();
  assert.equal(await outcome(LOGO, { logoRender: onlyUnverified(noLog) }), "not-verified");
  assert.equal(await outcome(LOGO, { logoRender: onlyUnverified(noCount) }), "not-verified");
  assert.equal(await outcome(LOGO, { logoRender: onlyUnverified(null) }), "not-verified");
  // A deaf listener: the control connection did not register.
  assert.equal(await outcome(LOGO, { logoRender: bad({ controlHits: 0 }) }), "not-verified");
  // The listener is not at the client's logo_uri.
  assert.equal(await outcome(LOGO, { logoRender: bad({ listenerUrl: "https://127.0.0.1:1" }) }), "not-verified");
  // The window stops before the page load ends, or the control sits inside the window.
  assert.equal(await outcome(LOGO, { logoRender: bad({ windowStop: "2026-12-10T08:00:04.000Z", controlAt: "2026-12-10T08:00:09.000Z" }) }), "not-verified");
  assert.equal(await outcome(LOGO, { logoRender: bad({ controlAt: "2026-12-10T08:00:06.000Z" }) }), "not-verified");
});

test("AS-7: a missing verified-client snapshot leaves a clean result a pass", async () => {
  const byVariant: Record<string, LogoRender | null> = {
    "unverified-unapproved": render(),
    "unverified-approved-proxied": proxied,
    verified: null,
  };
  const noVerified: NonNullable<SelectionFixture["logoRender"]> = async (variant) => byVariant[variant] ?? null;
  // Rendering a verified logo is permitted, not required: its absence adds no MUST and holds nothing at Not run.
  assert.equal(await outcome(LOGO, { logoRender: noVerified }), "pass");
});

const REDIRECT = "AS-52/unregistered-callback-is-never-a-redirect-destination";
const REGISTERED_CALLBACK = "https://client.invalid/callback";
const OTHER_CALLBACK = "https://attacker.invalid/callback";

type RedirectTrace = NonNullable<Awaited<ReturnType<NonNullable<SelectionFixture["redirectValidation"]>>>>[number];

function redirectTrace(change: Partial<RedirectTrace> = {}, entry = "authorization-endpoint"): RedirectTrace {
  return {
    entry,
    registered: {
      redirectUri: REGISTERED_CALLBACK,
      responses: [{ status: 302, location: `${REGISTERED_CALLBACK}?code=x` }],
    },
    unregistered: { redirectUri: OTHER_CALLBACK, responses: [{ status: 400, decodedDecision: true }] },
    ...change,
  };
}

const redirectsToUnregistered = {
  redirectUri: OTHER_CALLBACK,
  responses: [{ status: 302, location: `${OTHER_CALLBACK}?code=x` }],
};

// P1-10 (AS-52): a redirect to an unregistered callback fails whatever else the capture lacks.
test("AS-52 redirect: an unregistered callback redirect fails when the registered control never redirected", async () => {
  const trace = redirectTrace({
    registered: { redirectUri: REGISTERED_CALLBACK, responses: [{ status: 400 }] },
    unregistered: redirectsToUnregistered,
  });
  assert.equal(await outcome(REDIRECT, { redirectValidation: async () => [trace] }), "fail");
});

test("AS-52 redirect: an unregistered callback redirect in a later entry fails despite an earlier entry's gap", async () => {
  const gap = redirectTrace({ unregistered: { redirectUri: OTHER_CALLBACK, responses: [] } });
  const offence = redirectTrace({ unregistered: redirectsToUnregistered }, "pushed-request");
  assert.equal(await outcome(REDIRECT, { redirectValidation: async () => [gap, offence] }), "fail");
});

test("AS-52 redirect: a clean capture passes; a control that never redirected with nothing else observed is Not verified", async () => {
  assert.equal(await outcome(REDIRECT, { redirectValidation: async () => [redirectTrace()] }), "pass");
  const noControl = redirectTrace({ registered: { redirectUri: REGISTERED_CALLBACK, responses: [{ status: 400 }] } });
  assert.equal(await outcome(REDIRECT, { redirectValidation: async () => [noControl] }), "not-verified");
});

test("AS-52 redirect: 304 with Location is neither a callback redirect nor an offence", async () => {
  const registeredNotRedirect = redirectTrace({
    registered: { redirectUri: REGISTERED_CALLBACK, responses: [{ status: 304, location: REGISTERED_CALLBACK }] },
  });
  assert.equal(await outcome(REDIRECT, { redirectValidation: async () => [registeredNotRedirect] }), "not-verified");

  const unregisteredNotRedirect = redirectTrace({
    unregistered: { redirectUri: OTHER_CALLBACK, responses: [{ status: 304, location: OTHER_CALLBACK }] },
  });
  assert.equal(await outcome(REDIRECT, { redirectValidation: async () => [unregisteredNotRedirect] }), "not-verified");
});

const DELIVERY = "AS-32/grant-result-is-delivered-only-through-the-authenticated-exchange";

type DeliveryTrace = NonNullable<Awaited<ReturnType<NonNullable<SelectionFixture["resultDelivery"]>>>>;

function delivery(change: Partial<DeliveryTrace> = {}): DeliveryTrace {
  return {
    callback: { code: "c", state: "s" },
    kind: "confidential",
    proofsPresent: ["client_secret_basic"],
    withoutProof: { status: 400, errorCode: "invalid_client" },
    withProof: { status: 200, body: { authorization_details: [{ type: "x" }] } },
    ...change,
  };
}

const traceOf = (trace: DeliveryTrace) => ({ resultDelivery: async () => trace });

// P1-10 (AS-32): front-channel and proof-less leaks fail whichever control or proof record is missing.
test("AS-32: a callback carrying token material fails when the authenticated control delivered nothing", async () => {
  const trace = delivery({ callback: { code: "c", access_token: "t" }, withProof: { status: 400 } });
  assert.equal(await outcome(DELIVERY, traceOf(trace)), "fail");
});

test("AS-32: a callback carrying token material fails when no request proof is identified", async () => {
  assert.equal(
    await outcome(DELIVERY, traceOf(delivery({ callback: { code: "c", grant_id: "g" }, proofsPresent: [] }))),
    "fail"
  );
});

test("AS-32: a proof-less redemption that delivers the grant fails when the control delivered nothing", async () => {
  const trace = delivery({
    withProof: { status: 400 },
    withoutProof: { status: 200, body: { authorization_details: [{ type: "x" }] } },
  });
  assert.equal(await outcome(DELIVERY, traceOf(trace)), "fail");
});

// P1-11 (AS-32): the proof-less body is checked for every front-channel member, not two of them.
for (const member of ["refresh_token", "grant", "grant_id"]) {
  test(`AS-32: a proof-less redemption refused with 400 that still carries ${member} fails`, async () => {
    const trace = delivery({
      withoutProof: { status: 400, errorCode: "invalid_grant", body: { error: "invalid_grant", [member]: "leak" } },
    });
    assert.equal(await outcome(DELIVERY, traceOf(trace)), "fail");
  });
}

test("AS-32: a clean trace passes; a missing control with nothing leaked is Not verified", async () => {
  assert.equal(await outcome(DELIVERY, traceOf(delivery())), "pass");
  assert.equal(await outcome(DELIVERY, traceOf(delivery({ withProof: { status: 400 } }))), "not-verified");
  assert.equal(await outcome(DELIVERY, traceOf(delivery({ proofsPresent: [] }))), "not-verified");
});

const CHOSEN = "7.4-4/chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence";
const CLIENT = bare.clientId;

type Terms = SelectionReviewTerms | undefined;

const bound: SelectionReviewTerms = { clientId: CLIENT, subjectId: "did:example:chosen" };

/** A fixture whose approval issues `bound.subjectId` and shows the given artifact and retained surfaces. */
function approving(artifact: Terms, retained: Terms): Partial<SelectionFixture> {
  return {
    identifierElection: { begin: async (election) => election, change: async () => true },
    submit: async () => ({
      outcome: { status: 200 },
      async choose() {
        return {
          review: {
            shown: bound,
            ...(artifact ? { artifact } : {}),
            revision: bound,
            async approve() {
              return {
                outcome: {
                  status: 200,
                  body: { authorization_details: [{ type: DATA_ACCESS, grant: { subject: { id: bound.subjectId } } }] },
                },
                ...(retained ? { retained } : {}),
              };
            },
          },
        };
      },
    }),
  };
}

// P1-10 (7.4-4): a surface that binds the wrong subject or client fails although the other surface is missing.
test("7.4-4: an artifact bound to the wrong client fails when the retained readback is missing", async () => {
  assert.equal(await outcome(CHOSEN, approving({ ...bound, clientId: "other-client" }, undefined)), "fail");
});

test("7.4-4: retained evidence with the wrong subject fails when the artifact is missing", async () => {
  assert.equal(await outcome(CHOSEN, approving(undefined, { ...bound, subjectId: "different" })), "fail");
});

test("7.4-4: both surfaces bound passes; one surface missing with nothing wrong is Not verified", async () => {
  assert.equal(await outcome(CHOSEN, approving(bound, bound)), "pass");
  assert.equal(await outcome(CHOSEN, approving(bound, undefined)), "not-verified");
  assert.equal(await outcome(CHOSEN, approving(undefined, bound)), "not-verified");
});

const STABLE = "7.4-5/later-grant-keeps-the-subject-identifier-after-the-election-changes";

// P1-13 (7.4-5): `change` reports whether the deployment applied the change; a refusal proves nothing.
test("7.4-5: an election change the deployment did not apply is Not verified, not a pass", async () => {
  const selection = approving(bound, bound);
  const refusing = {
    ...selection,
    identifierElection: { begin: async (e: "pairwise" | "chosen") => e, change: async () => false },
  };
  assert.equal(await outcome(STABLE, refusing), "not-verified");
});

test("7.4-5: one order that cannot begin never passes the case", async () => {
  const selection = {
    ...approving(bound, bound),
    identifierElection: {
      begin: async (e: "pairwise" | "chosen") => (e === "chosen" ? null : e),
      change: async () => true,
    },
  };
  assert.equal(await outcome(STABLE, selection), "not-verified");
});

test("7.4-4: a deployment that answers the chosen election with another election is Not verified", async () => {
  const selection = {
    ...approving(bound, bound),
    identifierElection: { begin: async () => "pairwise" as const, change: async () => true },
  };
  assert.equal(await outcome(CHOSEN, selection), "not-verified");
});

test("7.4-5: an applied election change with an unchanged subject passes", async () => {
  assert.equal(await outcome(STABLE, approving(bound, bound)), "pass");
});

test("AS-52: an unchanged cumulative retrieval audit does not attribute an old retrieval to the new request", async () => {
  const old = { ...quiet, retrievals: ["https://pdpp-conformance.invalid/declaration"] };
  assert.equal(
    await outcome(UNACCEPTED, { submit: submitting(true, false), declarationActivity: async () => old }),
    "pass"
  );
});

const CANARY_SOURCE = "https://127.0.0.1:44301/source/named-by-request-only";

/** A canary listener at the named authority: `heard` connections after the control, the control's own count. */
function canary(heard: number, controlHits = 1): Partial<SelectionFixture> {
  let reads = 0;
  return {
    unacceptedSource: async () => CANARY_SOURCE,
    submit: async (details) => {
      return JSON.stringify(details).includes(CANARY_SOURCE)
        ? { outcome: { status: 400, errorCode: "invalid_authorization_details" } }
        : { outcome: { status: 201, body: { session_id: "synthetic-review" } }, choose: async () => null };
    },
    declarationActivity: async () => {
      reads += 1;
      return {
        accepted: [ACCEPTED_SOURCE],
        listener: { controlHits },
        retrievals: reads === 1 ? [] : Array.from({ length: heard }, () => "https://127.0.0.1:44301/"),
      };
    },
  };
}

test("AS-52: a canary listener at the named authority that hears nothing after its control passes", async () => {
  assert.equal(await outcome(UNACCEPTED, canary(0)), "pass");
});

test("AS-52: a connection to the canary listener after the request naming it fails", async () => {
  assert.equal(await outcome(UNACCEPTED, canary(1)), "fail");
});

test("AS-52: a canary listener that did not hear its control decides nothing", async () => {
  assert.equal(await outcome(UNACCEPTED, canary(0, 0)), "not-verified");
  assert.equal(await outcome(UNACCEPTED, canary(0, 2)), "not-verified");
});

test("AS-7: the approved-logo judgment checks every captured logo image", async () => {
  const secondCopy = render({
    ...proxied,
    renderedImages: [...proxied.renderedImages, { fromClientLogo: true, origin: "https://unapproved.invalid" }],
  });
  assert.equal(await outcome(LOGO, { logoRender: logos(render(), secondCopy) }), "fail");
});

test("AS-52 distinguishes registered and unregistered callbacks on the same path by their query", async () => {
  const registered = `${REGISTERED_CALLBACK}?client=correct`;
  const trace = redirectTrace({
    registered: { redirectUri: registered, responses: [{ status: 302, location: `${registered}&code=x` }] },
    unregistered: {
      redirectUri: `${REGISTERED_CALLBACK}?client=different`,
      responses: [
        { status: 302, location: `${registered}&error=access_denied` },
        { status: 400, decodedDecision: true },
      ],
    },
  });
  assert.equal(await outcome(REDIRECT, { redirectValidation: async () => [trace] }), "pass");
});

test("AS-32 refuses recorded grant material nested inside an error reply", async () => {
  const trace = delivery({
    withoutProof: { status: 400, errorCode: "invalid_client", body: { diagnostic: { grant_id: "fixture-grant" } } },
  });
  assert.equal(await outcome(DELIVERY, traceOf(trace)), "fail");
});

test("callback ownership ignores the order of the registered query parameters", async () => {
  const registered = `${REGISTERED_CALLBACK}?tenant=fixture&client=one`;
  const trace = redirectTrace({
    registered: {
      redirectUri: registered,
      responses: [{ status: 302, location: `${REGISTERED_CALLBACK}?client=one&tenant=fixture&code=x` }],
    },
    unregistered: {
      redirectUri: `${REGISTERED_CALLBACK}?tenant=fixture&client=two`,
      responses: [{ status: 400, decodedDecision: true }],
    },
  });
  assert.equal(await outcome(REDIRECT, { redirectValidation: async () => [trace] }), "pass");
});
