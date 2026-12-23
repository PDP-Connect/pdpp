// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resource-server stand-in's protected resource metadata tells the truth: its owner token reads the client query
// endpoints with no client grant, so the metadata lists the owner kind and declares self-export. One case holds the
// token-kind list (8.L2045a) and the self-export flag (8.L2046a) against observed reads; each seeded lie fails only its
// own record, the clean stand-in passes both, and the plan no longer reports either record as a suite gap.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { assertionId } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { protectedResourceMetadataUrl } from "../src/tests/resource-family-access.ts";
import { FAMILY_AUDIT_PROOFS } from "./fixtures/proof-registry.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const CASE_ID = "8.L2045a/metadata-token-kinds-and-self-export-match-reads";
const RECORDS = ["8.L2045a", "8.L2046a"] as const;

/** The resource-server suite gaps at this change's base commit (02cbfc11d6). */
const RESOURCE_SERVER_GAPS_BEFORE = 191;

const theCase = () => {
  const testCase = RESOURCE_CASES.find((entry) => entry.caseId === CASE_ID);
  assert.ok(testCase, `${CASE_ID} is registered`);
  return testCase;
};

async function outcomes(fault?: ResourceFault) {
  const testCase = theCase();
  const peer = await startResourceStandIn();
  try {
    peer.fault(fault);
    const results = await runLegacyFamilyAssertions(testCase, { families: { resources: peer } });
    const byRecord = Object.fromEntries(
      RECORDS.map((id) => {
        const record = testCase.requirements.find((entry) => entry.id === id);
        assert.ok(record, `${CASE_ID} cites ${id}`);
        const result = results.find((entry) => entry.caseId === assertionId(testCase, record));
        assert.ok(result, `${id} has a result`);
        return [id, result];
      })
    );
    return { byRecord, secrets: [peer.ownerToken ?? ""] };
  } finally {
    await peer.close();
  }
}

test("the stand-in's metadata lists the owner kind and declares self-export", async () => {
  const peer = await startResourceStandIn();
  try {
    const response = await fetch(protectedResourceMetadataUrl(peer.resource));
    const document = (await response.json()) as Record<string, unknown>;
    assert.equal(response.status, 200);
    assert.deepEqual(new Set(document.pdpp_token_kinds_supported as string[]), new Set(["client", "owner"]));
    assert.equal(document.pdpp_self_export_supported, true);
  } finally {
    await peer.close();
  }
});

test("one per-record case judges both records", () => {
  const testCase = theCase();
  assert.equal(testCase.verdict, "per-record");
  for (const id of RECORDS) {
    assert.ok(
      testCase.requirements.some((record) => record.id === id),
      `${CASE_ID} cites ${id}`
    );
    assert.equal(testCase.unjudged?.[id], undefined, `${CASE_ID} judges ${id}`);
  }
});

test("the plan no longer reports either record as a suite gap", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of RECORDS) {
    const entry = plan.entries.find((planned) => planned.record.id === id);
    assert.ok(entry, `${id} is in the resource-server plan`);
    assert.equal(entry.kind, "cases", `${id} is planned with a case`);
  }
  const gaps = plan.entries.filter((entry) => entry.kind === "gap" && entry.cause === "suite").length;
  assert.ok(gaps <= RESOURCE_SERVER_GAPS_BEFORE - RECORDS.length, `${gaps} suite gaps remain`);
});

test("the clean stand-in passes both records on captured evidence that carries no token", async () => {
  const { byRecord, secrets } = await outcomes();
  for (const id of RECORDS) {
    const result = byRecord[id];
    assert.equal(result?.outcome, "pass", `${id}: ${JSON.stringify(result)}`);
    assert.ok(result?.outcome === "pass" && result.evidence.length > 1, `${id} cites a captured exchange`);
    const text = JSON.stringify(result);
    for (const secret of secrets) {
      assert.ok(secret.length > 0 && !text.includes(secret), `${id} evidence carries no owner token`);
    }
  }
});

test("each seeded lie fails only its own record", async () => {
  const kinds = await outcomes("8.L2045a");
  assert.equal(kinds.byRecord["8.L2045a"]?.outcome, "fail", "a client-only kind list fails 8.L2045a");
  assert.equal(kinds.byRecord["8.L2046a"]?.outcome, "pass", "a client-only kind list leaves 8.L2046a passing");
  const selfExport = await outcomes("8.L2046a");
  assert.equal(selfExport.byRecord["8.L2046a"]?.outcome, "fail", "a false self-export flag fails 8.L2046a");
  assert.equal(selfExport.byRecord["8.L2045a"]?.outcome, "pass", "a false self-export flag leaves 8.L2045a passing");
});

test("an unimplemented advertised token kind fails without affecting self-export", async () => {
  const proof = FAMILY_AUDIT_PROOFS.tokenKindMetadata;
  const { byRecord } = await outcomes(proof.defect);
  assert.equal(byRecord["8.L2046a"]?.outcome, "pass");
  assert.equal(byRecord[proof.record]?.outcome, "fail", JSON.stringify(byRecord[proof.record]));
});

test("profile support is unverified when the deployment inventory was not observed", async () => {
  const peer = await startResourceStandIn();
  try {
    const { profileTokenKindProbes: _missing, ...resources } = peer;
    const results = await runLegacyFamilyAssertions(theCase(), { families: { resources } });
    const selfExport = results.find(({ caseId }) => caseId.endsWith("@8.L2046a"));
    const kinds = results.find(({ caseId }) => caseId.endsWith("@8.L2045a"));
    assert.equal(selfExport?.outcome, "pass");
    assert.equal(kinds?.outcome, "not-verified");
    assert.ok(kinds.missingInput.includes("inventory of profile token kinds"));
  } finally {
    await peer.close();
  }
});

for (const [status, advertised, outcome] of [
  [403, false, "pass"],
  [403, true, "fail"],
  [401, false, "inconclusive"],
  [200, false, "fail"],
] as const) {
  test(`a token kind of another resource, answered ${status} and ${advertised ? "" : "not "}advertised here, is ${outcome}`, async () => {
    const peer = await startResourceStandIn();
    const target = new URL(peer.resource);
    const front = createServer(async (req, res) => {
      if (req.url?.endsWith("/other-kind")) {
        res.writeHead(req.headers.authorization === "Bearer other" ? status : 401, { "content-type": "application/json" });
        res.end("{}");
        return;
      }
      const reply = await fetch(new URL(req.url ?? "/", target), {
        headers: Object.fromEntries(Object.entries(req.headers).filter(([name]) => name !== "host")) as Record<string, string>,
      });
      const text = await reply.text();
      res.writeHead(reply.status, { "content-type": reply.headers.get("content-type") ?? "application/json" });
      res.end(advertised && req.url?.includes("oauth-protected-resource") ? text.replace(/"pdpp_token_kinds_supported":\s*\[/u, '$&"other",') : text);
    });
    front.listen(0, "127.0.0.1");
    await once(front, "listening");
    const base = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
    const moved = (url: string) => url.replace(target.origin, base);
    try {
      const resources = {
        ...peer,
        resource: moved(peer.resource),
        queryBase: moved(peer.queryBase),
        protectedUrl: moved(peer.protectedUrl),
        profileTokenKindProbes: [{ kind: "other", otherResource: true as const, path: "/other-kind", token: "other" }],
      };
      const results = await runLegacyFamilyAssertions(theCase(), { families: { resources } });
      const kinds = results.find(({ caseId }) => caseId.endsWith("@8.L2045a"));
      assert.equal(kinds?.outcome === "not-verified" ? "inconclusive" : kinds?.outcome, outcome, JSON.stringify(kinds));
    } finally {
      front.close();
      await peer.close();
    }
  });
}
