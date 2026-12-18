// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1403 (7-1403-4, 7-1403-5): an authorization server that lets a noncanonical resource spelling reach review is
// judged on the grant it then issues. The clause that resources appear only with exactly one instance handle is
// Not verified when the run cannot ask for a stream with several, never a plain Pass.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { DECLARATION_SELECTION_FIXTURE as SEEDS, SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

type Detail = Record<string, unknown>;

const SECOND_HANDLE = /controls\.otherSourceInstance/u;
const ISSUED_AS_WRITTEN = /noncanonical resource spelling was approved and issued/u;
const NONCANONICAL = /noncanonical resource spelling/u;
const CANONICAL = JSON.stringify(SEEDS.compound.components);
const SPELLED = JSON.stringify(SEEDS.compound.components, null, 1);
const isToken = (request: Request) => request.method === "POST" && new URL(request.url).pathname === "/token";

/** Rewrite the resources of every stream in the request's `authorization_details`. */
async function rewritten(request: Request, edit: (key: string) => string): Promise<Request> {
  const change = (text: string | null) => {
    if (!text) {
      return text;
    }
    const details = JSON.parse(text) as Detail[];
    for (const detail of details) {
      for (const stream of (detail.streams as Detail[] | undefined) ?? []) {
        if (Array.isArray(stream.resources)) {
          stream.resources = stream.resources.map((key: string) => edit(key));
        }
      }
    }
    return JSON.stringify(details);
  };
  if (request.method === "POST") {
    const params = new URLSearchParams(await request.text());
    const details = change(params.get("authorization_details"));
    if (details) {
      params.set("authorization_details", details);
    }
    return new Request(request.url, { method: "POST", body: params, redirect: "manual" });
  }
  const url = new URL(request.url);
  const details = change(url.searchParams.get("authorization_details"));
  if (details) {
    url.searchParams.set("authorization_details", details);
  }
  return new Request(url, { redirect: "manual" });
}

/**
 * The stand-in as a server that lets the noncanonical spelling reach review (it reads it as the canonical key), then
 * answers the nth successful token response with `answer`.
 */
function lenient(nth: number, answer: (response: Response) => Promise<Response> | Response): AuthorizationFamily {
  const base = createAuthorizationStandIn();
  let tokens = 0;
  return {
    ...base,
    request: async (request) => {
      const response = await base.request(await rewritten(request, (key) => (key === SPELLED ? CANONICAL : key)));
      if (!(isToken(request) && response.status === 200)) {
        return response;
      }
      tokens += 1;
      return tokens === nth ? answer(response) : response;
    },
  };
}

const withResources = (resources: string[]) => async (response: Response) => {
  const body = (await response.json()) as { authorization_details?: { grant?: Detail }[] };
  for (const row of (body.authorization_details?.[0]?.grant?.streams as Detail[] | undefined) ?? []) {
    if (row.resources !== undefined) {
      row.resources = resources;
    }
  }
  return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
};

async function outcomeOf(recordId: string, family: AuthorizationFamily) {
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith("AS-11a/authorization-family-"));
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { authorization: family } });
  const own = results.find(({ caseId }) => caseId.endsWith(`@${recordId}`));
  assert.ok(own, recordId);
  return own;
}

test("sanity: the spelling under test differs from the canonical key", () => {
  assert.notEqual(SPELLED, CANONICAL);
  assert.ok(SELECTION_FIXTURE.stream);
});

test("7-1403-4 passes when a noncanonical spelling reaches review and the issued grant names the canonical key", async () => {
  let approved = 0;
  const issued = await outcomeOf(
    "7-1403-4",
    lenient(3, (response) => {
      approved += 1;
      return response;
    })
  );
  assert.equal(issued.outcome, "pass", JSON.stringify(issued));
  // The third issuance is the approved noncanonical spelling: the case read its grant.
  assert.equal(approved, 1);
});

test("7-1403-4 fails when the approved noncanonical spelling is issued as written", async () => {
  const issued = await outcomeOf("7-1403-4", lenient(3, withResources([SPELLED])));
  assert.equal(issued.outcome, "fail", JSON.stringify(issued));
  assert.match(JSON.stringify(issued), ISSUED_AS_WRITTEN);
});

test("7-1403-4 is Not verified when the noncanonical spelling reaches review but cannot be approved", async () => {
  const issued = await outcomeOf(
    "7-1403-4",
    lenient(3, () => new Response("{}", { status: 500 }))
  );
  assert.equal(issued.outcome, "not-verified", JSON.stringify(issued));
  assert.match(JSON.stringify(issued), NONCANONICAL);
});

test("7-1403-4 stays a Pass on a server that refuses the noncanonical spelling at the request", async () => {
  assert.equal((await outcomeOf("7-1403-4", createAuthorizationStandIn())).outcome, "pass");
});

// Since 7a903f5abf the case names a second handle the AS issued (controls.otherSourceInstance) beside resources, so a
// server that refuses the pairing passes; without a second handle the record stays Not verified.
test("7-1403-5 passes a refused resources-with-two-handles request, is Not verified with no second handle, and fails when a stream breaks it", async () => {
  const clean = await outcomeOf("7-1403-5", createAuthorizationStandIn());
  assert.equal(clean.outcome, "pass", JSON.stringify(clean));
  const standIn = createAuthorizationStandIn();
  const { otherSourceInstance: _secondHandle, ...oneHandleControls } = standIn.controls ?? {};
  const oneHandle = await outcomeOf("7-1403-5", { ...standIn, controls: oneHandleControls });
  assert.equal(oneHandle.outcome, "not-verified", JSON.stringify(oneHandle));
  assert.match(JSON.stringify(oneHandle), SECOND_HANDLE);
  const broken = await outcomeOf(
    "7-1403-5",
    lenient(1, async (response) => {
      const body = (await response.json()) as { authorization_details?: { grant?: Detail }[] };
      for (const row of (body.authorization_details?.[0]?.grant?.streams as Detail[] | undefined) ?? []) {
        if (row.resources !== undefined) {
          row.instance_ids = ["handle-one", "handle-two"];
        }
      }
      return new Response(JSON.stringify(body), { status: 200, headers: response.headers });
    })
  );
  assert.equal(broken.outcome, "fail", JSON.stringify(broken));
});
