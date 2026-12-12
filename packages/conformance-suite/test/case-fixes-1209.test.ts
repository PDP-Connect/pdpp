// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Four cases that failed a server for behavior Core requires or allows. Each test pairs a server that does what Core
// says (it must not fail) with a server that has the real defect (it must still fail on its own evidence).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { DECLARATION_SELECTION_FIXTURE as SEEDS } from "../src/harness/selection-fixture.ts";
import { GRANT_INTEGRITY_CASES } from "../src/tests/grant-integrity.ts";
import {
  acceptingProbes,
  family,
  OWNER,
  PRIVACY_EQUIVALENCE,
  reason,
  recordsOf,
  refusing,
  withoutAcceptance,
} from "./declaration-deferral-kit.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const REFUSED_CONTROL = /valid control the target accepts/u;
const ADVERTISED_RESERVED = /advertised the reserved AI-training identifier/u;
const TARGET_CAUSE = /"cause":"target"/u;
const LIFECYCLE = "https://pdpp.dev/grant-lifecycle";
const IAD = "invalid_authorization_details";

/** The detail list an authorization request carries, on either entry point. */
async function detailsOf(request: Request): Promise<string> {
  const url = new URL(request.url);
  if (request.method === "POST" && url.pathname === "/par") {
    return String((await request.clone().formData()).get("authorization_details") ?? "");
  }
  if (request.method === "GET" && url.pathname === "/authorize" && !url.searchParams.has("request_uri")) {
    return url.searchParams.get("authorization_details") ?? "";
  }
  return "";
}

// ---------------------------------------------------------------------------------------------------------------------
// AS-33 and 7.22-1: Core 1806 requires the AS to refuse a recovery for a grant it never issued to this client.
// ---------------------------------------------------------------------------------------------------------------------

const METADATA = "AS-33/authorization-family-detail-metadata";

/**
 * Core 1804 and 1806: the AS advertises the lifecycle type, takes a recovery request for a grant it issued, and refuses
 * with invalid_authorization_details one that names a grant it never issued to the client.
 */
function recoversOnlyIssuedGrants(base: AuthorizationFamily): AuthorizationFamily {
  const issued = new Set<string>();
  return {
    ...base,
    request: async (request: Request) => {
      const details = await detailsOf(request);
      if (details.includes(LIFECYCLE) && !details.includes("misplaced")) {
        const named = (JSON.parse(details) as { grant_ids?: string[] }[]).flatMap((detail) => detail.grant_ids ?? []);
        if (named.some((id) => !issued.has(id))) {
          return Response.json({ error: IAD }, { status: 400 });
        }
      }
      const response = await base.request(request);
      if (request.method === "POST" && new URL(request.url).pathname === "/token" && response.status === 200) {
        const body = (await response.clone().json()) as { authorization_details?: { grant?: { grant_id?: string } }[] };
        for (const element of body.authorization_details ?? []) {
          if (element.grant?.grant_id) {
            issued.add(element.grant.grant_id);
          }
        }
      }
      return response;
    },
  };
}

test("AS-33 and 7.22-1: a server that advertises the lifecycle type and recovers a grant it issued passes, though it refuses a grant it never issued (Core 1806)", async () => {
  const records = await recordsOf(METADATA, recoversOnlyIssuedGrants(family()));
  assert.equal(legacyOutcomeName(records["7.22-1"]?.outcome), "pass", reason(records["7.22-1"]));
  assert.equal(legacyOutcomeName(records["AS-33"]?.outcome), "pass", reason(records["AS-33"]));
});

test("AS-33 and 7.22-1: a server that refuses a recovery for a grant it issued still fails both", async () => {
  const refusesEveryRecovery = refusing(family(), (details) => details.includes(LIFECYCLE));
  const records = await recordsOf(METADATA, refusesEveryRecovery);
  assert.equal(legacyOutcomeName(records["7.22-1"]?.outcome), "fail", reason(records["7.22-1"]));
  assert.equal(legacyOutcomeName(records["AS-33"]?.outcome), "fail", reason(records["AS-33"]));
});

test("AS-33 and 7.22-1: a server that cannot show an issued grant leaves the recovery legs Not verified and the advertisement still decides", async () => {
  // Without the owner's approval no grant is issued, so a recovery for an issued grant cannot be sent.
  const { review: _review, observeReviewEntry: _entry, ...noOwner } = family();
  const records = await recordsOf(METADATA, noOwner);
  assert.equal(legacyOutcomeName(records["7.22-1"]?.outcome), "not-verified", reason(records["7.22-1"]));
  assert.equal(legacyOutcomeName(records["AS-33"]?.outcome), "not-verified", reason(records["AS-33"]));
  // The metadata records do not depend on a grant.
  assert.equal(legacyOutcomeName(records["8.4-1"]?.outcome), "pass", reason(records["8.4-1"]));
  assert.equal(legacyOutcomeName(records["7-1692-0"]?.outcome), "pass", reason(records["7-1692-0"]));
});

// ---------------------------------------------------------------------------------------------------------------------
// AS-11a and AS-11c: Core 1190 and 1222 put the declaration-dependent key check after sign-in for an owner-scoped declaration.
// ---------------------------------------------------------------------------------------------------------------------

const KEYS = "AS-11a/authorization-family-canonical-resource-keys";
// The compound key the fixture declares has two components; a one-component key has the wrong arity.
const WRONG_ARITY_KEY = JSON.stringify([SEEDS.compound.components[0]]);
const keysIn = (details: string): string[] =>
  (JSON.parse(details || "[]") as { streams?: { resources?: string[] }[] }[]).flatMap((detail) =>
    (detail.streams ?? []).flatMap((stream) => stream.resources ?? [])
  );

// The noncanonical spelling of a valid key is a value-grammar error, and a key with a component that is not a string breaks
// Core 402 (every key component is a non-empty string): both are public invalidity (Core 1222), so the server refuses them to
// the client whoever owns the declaration. Only the arity check, which needs the declared primary_key, waits for the owner's review.
const SPELLING = (details: string): boolean =>
  keysIn(details).some(
    (key) =>
      JSON.stringify(JSON.parse(key)) !== key ||
      (JSON.parse(key) as unknown[]).some((component) => typeof component !== "string")
  );

test("AS-11a and AS-11c: an owner-scoped server that refuses the spelling in public and checks key arity in review is not failed for it", async () => {
  const records = await recordsOf(KEYS, refusing(family(OWNER), SPELLING));
  assert.equal(legacyOutcomeName(records["AS-11c"]?.outcome), "pass", reason(records["AS-11c"]));
  assert.equal(legacyOutcomeName(records["AS-11a"]?.outcome), "not-verified", reason(records["AS-11a"]));
  assert.match(reason(records["AS-11a"]), PRIVACY_EQUIVALENCE);
});

test("AS-11c: an owner-scoped server that leaves the noncanonical spelling for owner review fails", async () => {
  const records = await recordsOf(KEYS, family(OWNER));
  assert.equal(legacyOutcomeName(records["AS-11c"]?.outcome), "fail", reason(records["AS-11c"]));
});

test("AS-11a and AS-11c: an owner-scoped server that answers the key arity with a client-visible declaration error before review fails", async () => {
  const leaking = family({ ...OWNER, acceptanceFault: "leaks-error" });
  const records = await recordsOf(KEYS, leaking);
  assert.equal(legacyOutcomeName(records["AS-11a"]?.outcome), "fail", reason(records["AS-11a"]));
});

test("AS-11a and AS-11c: an owner-scoped server that issues a code for a key of the wrong arity fails", async () => {
  const issuing = acceptingProbes(family(OWNER), (details) => keysIn(details).includes(WRONG_ARITY_KEY));
  const records = await recordsOf(KEYS, issuing);
  assert.equal(legacyOutcomeName(records["AS-11a"]?.outcome), "fail", reason(records["AS-11a"]));
});

test("AS-11a and AS-11c: a server whose declaration acceptance is public passes when it refuses each bad key", async () => {
  const records = await recordsOf(KEYS, family());
  assert.equal(legacyOutcomeName(records["AS-11a"]?.outcome), "pass", reason(records["AS-11a"]));
  assert.equal(legacyOutcomeName(records["AS-11c"]?.outcome), "pass", reason(records["AS-11c"]));
});

test("AS-11a and AS-11c: a server that states no declaration acceptance leaves the declaration-dependent keys Not verified, not failed", async () => {
  const records = await recordsOf(KEYS, refusing(withoutAcceptance(family()), SPELLING));
  assert.equal(legacyOutcomeName(records["AS-11a"]?.outcome), "not-verified", reason(records["AS-11a"]));
  assert.equal(legacyOutcomeName(records["AS-11c"]?.outcome), "pass", reason(records["AS-11c"]));
});

/** A server whose pushed request for a public-invalid key answers a redirect that decides nothing (a sign-in hop). */
function undecidedSpelling(base: AuthorizationFamily): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      const url = new URL(request.url);
      if (
        request.method === "POST" &&
        url.pathname === "/par" &&
        SPELLING(String((await request.clone().formData()).get("authorization_details") ?? ""))
      ) {
        return new Response(null, { status: 307, headers: { Location: new URL("/sign-in", url).href } });
      }
      return base.request(request);
    },
  };
}

test("4.6-7a: issued keys kept exactly as sent pass even when a refusal probe has not reached a deciding answer", async () => {
  const records = await recordsOf(KEYS, undecidedSpelling(family()));
  assert.equal(legacyOutcomeName(records["4.6-7a"]?.outcome), "pass", reason(records["4.6-7a"]));
  assert.notEqual(legacyOutcomeName(records["AS-11c"]?.outcome), "pass", reason(records["AS-11c"]));
});

// ---------------------------------------------------------------------------------------------------------------------
// AS-14a, AS-14c, 6.8-1, 6.9-7, 6.9-7-mn: a refused valid control cannot tell the probes apart.
// ---------------------------------------------------------------------------------------------------------------------

const PERMISSIONS = "AS-14a/authorization-family-closed-processing-permissions";
const DETAIL_METADATA = METADATA;
const EMPTY_SET = '"processing_permissions":[]';
const refusesEmptySet = (base: AuthorizationFamily) => refusing(base, (details) => details.includes(EMPTY_SET));

test("AS-14a, AS-14c, 6.8-1: a server that refuses the empty permission set but refuses every probe correctly is Not verified, not failed", async () => {
  const records = await recordsOf(PERMISSIONS, refusesEmptySet(family()));
  for (const id of ["AS-14a", "AS-14c", "6.8-1"]) {
    assert.equal(legacyOutcomeName(records[id]?.outcome), "not-verified", reason(records[id]));
    assert.match(reason(records[id]), REFUSED_CONTROL);
    assert.match(reason(records[id]), TARGET_CAUSE);
  }
});

test("6.9-7 and 6.9-7-mn: a server that refuses the empty permission set but refuses the reserved identifier is Not verified, not failed", async () => {
  const records = await recordsOf(DETAIL_METADATA, refusesEmptySet(family()));
  for (const id of ["6.9-7", "6.9-7-mn"]) {
    assert.equal(legacyOutcomeName(records[id]?.outcome), "not-verified", reason(records[id]));
    assert.match(reason(records[id]), REFUSED_CONTROL);
  }
});

test("AS-14a, AS-14c, 6.8-1: a refused control does not excuse an accepted probe", async () => {
  const acceptsDuplicate = acceptingProbes(refusesEmptySet(family()), (details) =>
    details.includes('"processing_permissions":["relative"]')
  );
  const records = await recordsOf(PERMISSIONS, acceptsDuplicate);
  for (const id of ["AS-14a", "AS-14c", "6.8-1"]) {
    assert.equal(legacyOutcomeName(records[id]?.outcome), "fail", reason(records[id]));
  }
});

test("6.9-7 and 6.9-7-mn: a refused control does not excuse an accepted request for the reserved identifier", async () => {
  const acceptsReserved = acceptingProbes(refusesEmptySet(family()), (details) =>
    details.includes("https://pdpp.dev/processing/ai_training")
  );
  const records = await recordsOf(DETAIL_METADATA, acceptsReserved);
  for (const id of ["6.9-7", "6.9-7-mn"]) {
    assert.equal(legacyOutcomeName(records[id]?.outcome), "fail", reason(records[id]));
  }
});

/** The target, except that its metadata lists the reserved AI-training identifier as a supported permission. */
function advertisingReserved(base: AuthorizationFamily): AuthorizationFamily {
  return {
    ...base,
    request: async (request: Request) => {
      const response = await base.request(request);
      if (request.url === base.metadataUrl && response.status === 200) {
        const metadata = (await response.clone().json()) as Record<string, unknown>;
        return Response.json({
          ...metadata,
          pdpp_processing_permissions_supported: ["https://pdpp.dev/processing/ai_training"],
        });
      }
      return response;
    },
  };
}

test("6.9-7 and 6.9-7-mn: advertising the reserved identifier fails, beside an accepted control and beside a refused one", async () => {
  const targets = [advertisingReserved(family()), advertisingReserved(refusesEmptySet(family()))];
  const results = await Promise.all(targets.map((target) => recordsOf(DETAIL_METADATA, target)));
  for (const records of results) {
    for (const id of ["6.9-7", "6.9-7-mn"]) {
      assert.equal(legacyOutcomeName(records[id]?.outcome), "fail", reason(records[id]));
      assert.match(reason(records[id]), ADVERTISED_RESERVED);
    }
  }
});

test("AS-14a, AS-14c, 6.8-1: a server that accepts the control and refuses every probe still passes", async () => {
  const records = await recordsOf(PERMISSIONS, family());
  for (const id of ["AS-14a", "AS-14c", "6.8-1"]) {
    assert.equal(legacyOutcomeName(records[id]?.outcome), "pass", reason(records[id]));
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// 6.13-1: a wildcard is expanded against the retained declaration, not the streams the suite seeded.
// ---------------------------------------------------------------------------------------------------------------------

const WILDCARD = "AS-4/wildcard-stream-name-expanded-before-issuance";
const seeded = (name: string): SeededStream => ({
  name,
  fields: ["id"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "mutable_state",
});
const SEEDED = ["repositories", "starred"].map(seeded);
const DECLARED = ["repositories", "starred", "conformance_attachments", "conformance_private_attachments"];

function expanding(reviewed: readonly string[], declared?: readonly string[]): TargetAdapter {
  return {
    baseUrl: "http://127.0.0.1:1",
    capabilities: {},
    stageApproval: () => Promise.resolve({ handle: "h" }),
    reviewedStreams: () => Promise.resolve(reviewed.map((name) => ({ name, fields: ["id"] }))),
    ...(declared === undefined ? {} : { declaredStreams: () => Promise.resolve(declared) }),
  } as unknown as TargetAdapter;
}

async function wildcardOutcome(adapter: TargetAdapter, streams: readonly SeededStream[] = SEEDED) {
  const testCase = GRANT_INTEGRITY_CASES.find(({ caseId }) => caseId === WILDCARD);
  assert.ok(testCase);
  return await runCase(testCase, makeContext(adapter, streams));
}

test("6.13-1: a wildcard expanded to every stream the retained declaration names passes, though the suite seeded fewer", async () => {
  // This retained declaration is the test's input, not an inventory inferred from the returned review.
  const declarationFields = DECLARED.map((name) => ({ name, fields: ["id"] }));
  const adapter = Object.assign(expanding(DECLARED, DECLARED), {
    declaredStreamFields: () => Promise.resolve(declarationFields),
  });
  const result = await wildcardOutcome(adapter);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

test("6.13-1: a wildcard expanded beyond the seeded streams is Not verified until the adapter states the retained declaration", async () => {
  const result = await wildcardOutcome(expanding(DECLARED));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

test("6.13-1: a wildcard that leaves a declared stream out fails", async () => {
  const result = await wildcardOutcome(expanding(DECLARED.slice(0, 3), DECLARED));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("6.13-1: a wildcard expanded to a stream the declaration does not name fails", async () => {
  const result = await wildcardOutcome(expanding([...DECLARED, "invented_stream"], DECLARED));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("6.13-1: a wildcard still named in review fails", async () => {
  const result = await wildcardOutcome(expanding(["*"], DECLARED));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("6.13-1: a wildcard still named in review fails when the adapter states no declaration", async () => {
  const result = await wildcardOutcome(expanding([...SEEDED.map(({ name }) => name), "*"]));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("6.13-1: a review that repeats a declared stream fails", async () => {
  const result = await wildcardOutcome(expanding([...DECLARED, "starred"], DECLARED));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

test("6.13-1: a wildcard expanded to exactly the seeded streams still passes when the adapter states no declaration", async () => {
  // The two seeded declarations each permit the id field independent of the review.
  const seededDeclarations = SEEDED.map((stream) => ({ ...stream, expectedUnnarrowedWildcardFields: ["id"] }));
  const result = await wildcardOutcome(expanding(SEEDED.map(({ name }) => name)), seededDeclarations);
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

// A server that compares a key with its canonical form only when the string starts with "[" accepts the same key with
// whitespace before the array: well formed, noncanonical (Core 2524, AS item 11), and refused by no other check.
test("AS-11c: a server that accepts a noncanonical key with leading whitespace fails", async () => {
  const refusesOnlyBracketKeys = (details: string): boolean =>
    keysIn(details).some(
      (key) =>
        key.startsWith("[") &&
        (JSON.stringify(JSON.parse(key)) !== key ||
          (JSON.parse(key) as unknown[]).some((component) => typeof component !== "string"))
    );
  const records = await recordsOf(KEYS, refusing(family(OWNER), refusesOnlyBracketKeys));
  assert.equal(legacyOutcomeName(records["AS-11c"]?.outcome), "fail", reason(records["AS-11c"]));
});
