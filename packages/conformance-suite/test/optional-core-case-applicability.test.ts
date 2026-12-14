// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { createServer } from "node:http";
import type { PdppResponse } from "../src/harness/http.ts";
import { request } from "../src/harness/http.ts";
import { runFamilyAssertions, type CaseContext } from "../src/harness/runner.ts";
import { parseApplicabilityDeclarations } from "../src/requirements/applicability.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_ADMISSION_CASES } from "../src/tests/authorization-family-admission.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { processingIssuanceAvailability } from "../src/tests/processing-profiles.ts";
import { REPRESENTATIVE_APPROVAL_CASES } from "../src/tests/representative-approval.ts";

// The metadata is fetched from a real local server, as the case fetches it from the target: the published evidence
// URL is redacted to a placeholder origin, so only the wire URL says which request was sent.
async function served<T>(
  json: (origin: string) => Record<string, unknown>,
  use: (get: (path: string) => Promise<PdppResponse>, origin: string) => Promise<T>
): Promise<T> {
  const server = createServer((_, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(json(`http://127.0.0.1:${(server.address() as { port: number }).port}`)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    return await use((path) => request(origin, path), origin);
  } finally {
    server.close();
  }
}

test("AS-37 reports sourced absence on every issuance duty; malformed or foreign input is not absence", async () => {
  for (const extra of [{}, { pdpp_processing_permissions_supported: [] }]) {
    await served(
      (origin) => ({ issuer: `${origin}/tenant`, ...extra }),
      async (get, origin) => {
        const metadataUrl = `${origin}/.well-known/oauth-authorization-server/tenant`;
        const response = await get("/.well-known/oauth-authorization-server/tenant");
        assert.notEqual(response.evidence.request.url, metadataUrl, "the published URL is redacted");
        const result = processingIssuanceAvailability(response, metadataUrl);
        assert.equal(result?.outcome, "not-applicable");
        for (const id of ["AS-37a", "AS-37b", "AS-37c", "AS-37d", "AS-37e"]) {
          const { trigger } = requirementRecord(id);
          assert.notEqual(trigger.kind, "unconditional");
          if (trigger.kind === "unconditional") throw new Error("Expected the processing condition");
          const verdict: object | undefined = result?.byRecord?.[id];
          type Declared = { readonly condition?: unknown; readonly evidence?: readonly { readonly source?: string }[] };
          const declared: Declared | undefined =
            verdict && "applicability" in verdict ? (verdict.applicability as Declared | undefined) : undefined;
          assert.deepEqual(declared?.condition, { coreLine: trigger.coreLine, condition: trigger.condition });
          assert.equal(declared?.evidence?.[0]?.source, metadataUrl);
        }
      }
    );
  }
  await served(
    () => ({ issuer: "https://other.example/tenant" }),
    async (get, origin) => {
      const response = await get("/.well-known/oauth-authorization-server/tenant");
      const metadataUrl = `${origin}/.well-known/oauth-authorization-server/tenant`;
      assert.equal(processingIssuanceAvailability(response, metadataUrl)?.outcome, "not-run");
    }
  );
  await served(
    (origin) => ({ issuer: `${origin}/tenant`, pdpp_processing_permissions_supported: false }),
    async (get, origin) => {
      const response = await get("/.well-known/oauth-authorization-server/tenant");
      const metadataUrl = `${origin}/.well-known/oauth-authorization-server/tenant`;
      assert.equal(processingIssuanceAvailability(response, metadataUrl)?.outcome, "not-run");
    }
  );
  // Metadata read from another URL than the one the assessed server publishes decides nothing.
  await served(
    (origin) => ({ issuer: `${origin}/tenant` }),
    async (get, origin) => {
      const response = await get("/other-metadata");
      const metadataUrl = `${origin}/.well-known/oauth-authorization-server/tenant`;
      assert.equal(processingIssuanceAvailability(response, metadataUrl)?.outcome, "not-run");
    }
  );
});

test("AS-37 rejects the contradictory profile inventory and allows the existing case on observed support", async () => {
  await served(
    (origin) => ({ issuer: `${origin}/tenant` }),
    async (get, origin) => {
      const response = await get("/.well-known/oauth-authorization-server/tenant");
      const metadataUrl = `${origin}/.well-known/oauth-authorization-server/tenant`;
      assert.equal(
        processingIssuanceAvailability(response, metadataUrl, {
          source: "Assessed deployment's profile inventory",
          profiles: ["urn:example:profile"],
        })?.outcome,
        "fail"
      );
    }
  );
  await served(
    (origin) => ({ issuer: `${origin}/tenant`, pdpp_processing_permissions_supported: ["urn:example:processing"] }),
    async (get, origin) => {
      const response = await get("/.well-known/oauth-authorization-server/tenant");
      assert.equal(
        processingIssuanceAvailability(response, `${origin}/.well-known/oauth-authorization-server/tenant`),
        undefined
      );
    }
  );
});

const asCaptured = (supported: boolean, observedSupported: boolean) => {
  const document = JSON.stringify({ "security-ending": observedSupported });
  return {
    supported, observedSupported, kind: "role-manifest" as const,
    source: "Assessed deployment manifest",
    sha256: createHash("sha256").update(document, "utf8").digest("hex"),
    document,
  };
};

test("P7-1 gates only on a digest-matched captured declaration, never an exercised denial", async () => {
  const probe = OWNER_ENDING_CASES.find(({ caseId }) => caseId.startsWith("P7-1/"));
  assert.ok(probe);
  let opened = 0;
  const family = {
    kind: "tokens",
    openOwnerLifecycle() { opened++; throw new Error("Disposable fixture not included in this unit test"); },
  } as unknown as TokenLifecycleFamily;
  const outcomesOf = (securityEnding: ReturnType<typeof asCaptured>) =>
    runFamilyAssertions(probe, { families: { tokens: family }, applicability: { securityEnding } });
  const checked = async (securityEnding: ReturnType<typeof asCaptured>) =>
    (await outcomesOf(securityEnding)).find(({ caseId }) => caseId.endsWith("@P7-1"));
  // A declared absence is not an observation: every record of Core's P7 row is Not run with that reason.
  const everyRecord = await outcomesOf(asCaptured(false, false));
  for (const id of ["P7-1", "P7-2", "P7-3"]) {
    const outcome = everyRecord.find(({ caseId }) => caseId.endsWith(`@${id}`));
    assert.equal(outcome?.outcome, "not-run", id);
    if (outcome?.outcome === "not-run") assert.equal(outcome.reason.code, "input:capability:security-ending", id);
  }
  // 7.15-4b (Core 1572, any ending the owner did not ask for) has a case of its own, so a declaration about the security reason
  // never reaches it: the same declared absence leaves it Not run too, with the same reason, and never as a pass.
  const unrequested = OWNER_ENDING_CASES.find(({ caseId }) => caseId.startsWith("7.15-4b/"));
  assert.ok(unrequested);
  const unrequestedOutcomes = await runFamilyAssertions(unrequested, {
    families: { tokens: family },
    applicability: { securityEnding: asCaptured(false, false) },
  });
  assert.equal(unrequestedOutcomes.length, 1);
  assert.equal(unrequestedOutcomes[0]?.outcome, "not-run");
  assert.equal(opened, 0);
  assert.equal((await checked({ ...asCaptured(false, false), source: "" }))?.outcome, "not-run");
  assert.equal((await checked({ ...asCaptured(false, false), sha256: "0".repeat(64) }))?.outcome, "not-run");
  assert.equal((await checked(asCaptured(false, true)))?.outcome, "fail");
  assert.equal(opened, 0);
  assert.equal(parseApplicabilityDeclarations({ securityEnding: asCaptured(false, false) }).securityEnding?.supported, false);
  assert.throws(() => parseApplicabilityDeclarations({ securityEnding: { ...asCaptured(false, false), document: "{}" } }));
  await checked(asCaptured(true, true));
  assert.equal(opened, 1);
});

const representative = {
  supported: false, observedSupported: false, kind: "role-manifest" as const,
  source: "Assessed deployment manifest", sha256: "a".repeat(64),
};
const applicability = parseApplicabilityDeclarations({ approvalCapabilities: { "representative-approval": representative } });

test("legacy AS-23 still projects declared absence onto the exact Core records", async () => {
  const [probe] = REPRESENTATIVE_APPROVAL_CASES;
  assert.ok(probe);
  const run = (adapter: object) => probe.run({ adapter: adapter as TargetAdapter } as CaseContext);
  const absent = await run({ applicability });
  assert.equal(absent.outcome, "not-applicable");
  for (const id of ["AS-23a", "AS-23b", "AS-23c"]) {
    const { trigger } = requirementRecord(id);
    assert.notEqual(trigger.kind, "unconditional");
    if (trigger.kind === "unconditional") throw new Error("Expected the representative condition");
    assert.equal(absent.byRecord?.[id]?.outcome, "not-applicable");
    assert.deepEqual(absent.byRecord?.[id]?.applicability?.condition, {
      coreLine: trigger.coreLine, condition: trigger.condition,
    });
  }
  assert.equal((await run({
    applicability: { approvalCapabilities: { "representative-approval": { ...representative, source: "" } } },
  })).outcome, "not-run");
  assert.equal((await run({
    applicability,
    selectionFixture: async () => ({
      representativeApproval: async () => ({ grant: { grantors: [{ id: "representative" }] } }),
    }),
  })).outcome, "fail");
  let exercised = 0;
  await run({
    applicability: { approvalCapabilities: {
      "representative-approval": { ...representative, supported: true, observedSupported: true },
    } },
    selectionFixture: async () => { exercised++; return null; },
  });
  assert.equal(exercised, 1);
});

test("the AS-23 family path reads the same declaration", async () => {
  const probe = AUTHORIZATION_ADMISSION_CASES.find(({ caseId }) => caseId.includes("same-revision-representative-approval"));
  assert.ok(probe);
  const family = { kind: "authorization", client: { id: "fixture" } } as unknown as AuthorizationFamily;
  const outcomes = await runFamilyAssertions(probe, { families: { authorization: family }, applicability });
  assert.equal(outcomes.find(({ caseId }) => caseId.endsWith("@AS-23a"))?.outcome, "not-applicable");
});
