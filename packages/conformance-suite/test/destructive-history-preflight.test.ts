// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { lifecycleMembersFromRoutes } from "../src/harness/families/flip-life-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { LifecycleDeployment } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES, observeCompactionRecord } from "../src/tests/lifecycle-erasure-evidence.ts";
import { targetWith } from "./fixtures/lifecycle-decided.ts";

const fixtureKit = (scoped: boolean, missing: boolean): KitRun => ({
  bases: { as: "https://issuer.example" },
  secrets: { OWNER: "synthetic-owner-session" },
  parameters: {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    identities: { owner: { credential: "${OWNER}", presentation: { kind: "bearer" } } },
    routes: {
      ownerTokenMint: { as: "owner", method: "POST", url: "{as}/mint/{sourceAlias}", returns: { token: "$.token" } },
      ...(!missing && { lifecycleHistory: {
        as: "owner", method: "GET", url: "{as}/history", ...(scoped && { headers: { "X-Owner-Scope": "{ownerToken}" } })
      } }),
      lifecycleReestablish: { as: "owner", method: "POST", url: "{as}/repair" },
    },
  },
} as unknown as KitRun);

test("a degraded-history route asks the bootstrap credential first, and its 401 stands when the product mints no token", async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    paths.push(url.pathname);
    return Response.json({}, { status: 401 });
  });
  const from = (scoped: boolean, missing: boolean) =>
    lifecycleMembersFromRoutes({ run: fixtureKit(scoped, missing), issueGrant: async () => null });
  assert.equal(from(true, false).readRestoreHistory, undefined);
  assert.equal(from(false, true).readRestoreHistory, undefined);
  const supplied = from(false, false);
  assert.ok(supplied.readRestoreHistory);
  assert.equal((await supplied.readRestoreHistory()).status, 401);
  assert.equal(paths[0], "/history");
  assert.equal(paths.filter((path) => path === "/history").length, 1);
  assert.equal(paths.filter((path) => path.startsWith("/mint/")).length, 1);
});

test("a degraded-history read that refuses the bootstrap credential is asked once more under a token minted for that read", async (t) => {
  let minted = 0;
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const sent = new Request(input, init);
    const bearer = sent.headers.get("authorization") ?? "";
    if (new URL(sent.url).pathname.startsWith("/mint/")) {
      assert.equal(bearer, "Bearer synthetic-owner-session");
      minted += 1;
      return Response.json({ token: `synthetic-minted-${minted}` });
    }
    reads.push(bearer);
    // Only the newest token is alive, as after a restart that ended the earlier ones.
    return bearer === `Bearer synthetic-minted-${minted}` && minted > 0
      ? Response.json({ current: false })
      : Response.json({}, { status: 401 });
  });
  const { readRestoreHistory } = lifecycleMembersFromRoutes({ run: fixtureKit(false, false), issueGrant: async () => null });
  assert.ok(readRestoreHistory);
  assert.equal((await readRestoreHistory()).status, 200);
  assert.equal((await readRestoreHistory()).status, 200);
  assert.deepEqual(reads, [
    "Bearer synthetic-owner-session", "Bearer synthetic-minted-1",
    "Bearer synthetic-owner-session", "Bearer synthetic-minted-2",
  ]);
});

for (const missing of ["read", "recovery", "not-current"] as const) {
  test(`D4 and compaction do not touch shared state without hand-back preflight: ${missing}`, async () => {
    // Use the same disposable target family as the lifecycle decision tests.
    const base = targetWith(() => ({}));
    const deployment = base.lifecycleDeployment;
    assert.ok(deployment);
    const writes: string[] = [];
    const guarded: LifecycleDeployment = {
      ...deployment,
      async open(now) {
        const fixture = await deployment.open(now);
        if (!fixture) return fixture;
        const { readRestoreHistory, restoreAuthoritativeHistory, reestablishHistory, ...rest } = fixture;
        return {
          ...rest,
          captureMain: async () => { writes.push("capture"); return "fixture-snapshot"; },
          restoreMain: async () => { writes.push("restore"); },
          loseHistory: async () => { writes.push("lose"); },
          compactLifecycleHistory: async () => { writes.push("compact"); },
          ...(missing !== "read" && {
            readRestoreHistory: missing === "not-current" ? async () => ({ status: 200, body: { current: false } }) : readRestoreHistory ?? (async () => ({ status: 200, body: { current: true } })),
          }),
          ...(missing !== "recovery" && { restoreAuthoritativeHistory: async () => {
            writes.push("repair");
            await restoreAuthoritativeHistory?.();
          } }),
          ...(missing !== "recovery" && reestablishHistory && { reestablishHistory }),
        };
      },
    };
    const target = { ...base, lifecycleDeployment: guarded };
    // Declared detected: without that, a deployment with no way to give the history back leaves D4 at its declaration.
    const detecting = { ...base, lifecycleDeployment: { ...guarded, detectedRestorePaths: ["history-loss"] as const } };
    const d4 = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId.endsWith("/D4-history-loss-pends-owner-action-and-fails-closed"));
    const compaction = LIFECYCLE_ERASURE_EVIDENCE_CASES.find(({ caseId }) => caseId.endsWith("/resolved-compaction-preserves-rollback-enforcement"));
    assert.ok(d4 && compaction);
    const first = await runCase(d4, makeContext(detecting, []));
    const second = await runCase(compaction, makeContext(target, []));
    const exact = await observeCompactionRecord(guarded);
    assert.deepEqual([first.outcome, second.outcome, exact.outcome], ["not-run", "not-run", "not-run"]);
    assert.deepEqual(writes, []);
  });
}
