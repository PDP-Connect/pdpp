// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { MIXED_INVENTED_FIELD, type ResourcesFamily } from "../src/harness/families/resources.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { PRE_LOCK_READER_CASE } from "../src/tests/resource-family-introspection.ts";
import { legacyOutcomeName, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const records = ["8.L2431a", "8.L2431b"] as const;

function registeredCase(id: string) {
  // Since 7f9a92058c the co-located stored-state reader case also cites 8.L2419a; these tests judge the failure-probe case.
  const registered = FAMILY_CASES.resources?.find(
    (row) => row !== PRE_LOCK_READER_CASE && row.requirements.some((record) => record.id === id)
  );
  assert.ok(registered, `${id} must have a registered case`);
  assert.equal(registered.requirements.length, 1, "Each refusal duty is decided independently.");
  return registered;
}

function decide(id: string, family: ResourcesFamily) {
  return runLegacyFamilyCase(registeredCase(id), { families: { resources: family } });
}

function decideTyped(id: string, family: ResourcesFamily) {
  return runFamilyCase(registeredCase(id), { families: { resources: family } });
}

for (const id of records) {
  test(`${id}: the HTTP 429 a bounded burst of reads draws decides only its own duty`, async () => {
    const clean = await startResourceStandIn(undefined, undefined, { readLimit: 3 });
    const broken = await startResourceStandIn(undefined, undefined, { readLimit: 3, failureFault: id });
    try {
      const sibling = id === "8.L2431a" ? "8.L2431b" : "8.L2431a";
      const good = await decide(id, clean);
      assert.equal(good.outcome, "pass", JSON.stringify(good));
      const bad = await decide(id, broken);
      assert.equal(bad.outcome, "fail", JSON.stringify(bad));
      const other = await decide(sibling, broken);
      assert.equal(other.outcome, "pass", JSON.stringify(other));
    } finally {
      await Promise.all([clean.close(), broken.close()]);
    }
  });
}

test("a product that never answers HTTP 429 in a bounded burst is Not run under Core 2431, awaiting its declaration", async () => {
  const unlimited = await startResourceStandIn();
  try {
    for (const id of records) {
      const result = await decideTyped(id, unlimited);
      assert.equal(result.outcome, "not-run", JSON.stringify(result));
      if (result.outcome === "not-run") {
        assert.equal(result.reason.code, "control:capability:rate-limit");
        assert.match(result.reason.text, /does not rule out a limit above 150/u);
        assert.ok("evidence" in result && result.evidence?.some(({ observation }) => observation.includes("none was answered HTTP 429")));
      }
    }
  } finally {
    await unlimited.close();
  }
});

const storageSiblings = {
  "8.L2419a": "8.L2432a",
  "RS-32b": "8.L2420b",
  // 8.L2427a is out of the run by the maintainers' decision (Core 288 has no machine-readable channel).
  "8.L2430a": "8.L2432a",
  "8.L2432a": "8.L2430a",
  "7.10-3": "8.L2430a",
} as const;

for (const [id, sibling] of Object.entries(storageSiblings) as [keyof typeof storageSiblings, string][]) {
  test(`${id}: the correlated target condition and refusal distinguish the seeded behavior`, async (t) => {
    const clean = await startResourceStandIn();
    t.after(clean.close);
    const broken = await startResourceStandIn(undefined, undefined, { failureFault: id });
    t.after(broken.close);
    const good = await decide(id, clean);
    assert.equal(good.outcome, "pass", JSON.stringify(good));
    const bad = await decide(id, broken);
    assert.equal(bad.outcome, "fail", JSON.stringify(bad));
    const other = await decide(sibling, broken);
    assert.equal(other.outcome, "pass", JSON.stringify(other));

    const { openFailureProbe: _open, ...withoutControl } = clean;
    const missing = await decide(id, withoutControl);
    assert.equal(legacyOutcomeName(missing.outcome), "not-verified");
    if (missing.outcome === "not-verified") {
      assert.equal(missing.cause, "target");
      // Since 50773a18cc RS-32b without the probe reads the order from ordinary exchanges (field-refusal-order-1204), and
      // names the control read that route lacks on this stand-in.
      const named = id === "RS-32b" ? "absent record that answers 404 not_found" : "openFailureProbe";
      assert.ok(missing.missingInput.includes(named), missing.missingInput);
    }
  });
}

// Core 2420: the message names exactly the requested ungranted fields. The lookup order is not visible on the wire,
// so the stand-in's lookup fault and a missing probe control no longer decide this record.
test("8.L2420b: the refusal message must name exactly the requested ungranted fields", async (t) => {
  const clean = await startResourceStandIn();
  t.after(clean.close);
  const { openFailureProbe: _open, ...withoutControl } = clean;
  const good = await decide("8.L2420b", withoutControl);
  assert.equal(good.outcome, "pass", JSON.stringify(good));
  const { origin, pathname } = new URL(clean.queryBase);
  const decideWithMessage = async (change: (message: string) => string) => {
    const proxy = createServer((request, response) => {
      void (async () => {
        const upstream = await fetch(`${origin}${request.url}`, {
          headers: { authorization: request.headers.authorization ?? "" },
        });
        const body = (await upstream.json()) as { error?: { code?: string; message?: unknown } };
        if (body?.error?.code === "field_not_granted" && typeof body.error.message === "string") {
          body.error.message = change(body.error.message);
        }
        response
          .writeHead(upstream.status, { "Content-Type": "application/json", "PDPP-Version": "0.1" })
          .end(JSON.stringify(body));
      })();
    });
    await listenLoopback(proxy);
    try {
      const address = proxy.address();
      assert.ok(address && typeof address !== "string");
      return await decide("8.L2420b", { ...clean, queryBase: `http://127.0.0.1:${address.port}${pathname}` });
    } finally {
      await closeLoopback(proxy);
    }
  };
  const named = await decideWithMessage((message) => message);
  assert.equal(named.outcome, "pass", JSON.stringify(named));
  for (const [fault, change] of [
    ["names a granted field", (message: string) => `${message} (title)`],
    ["names another field", (message: string) => `${message} (other_field)`],
    ["omits the invented field", (message: string) => message.replaceAll(MIXED_INVENTED_FIELD, "")],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each fault gets its own proxy.
    const bad = await decideWithMessage(change);
    assert.equal(bad.outcome, "fail", `${fault}: ${JSON.stringify(bad)}`);
  }
});

test("an HTTP 500 without the matching storage fault trace leaves the error envelope unverified", async (t) => {
  const clean = await startResourceStandIn();
  t.after(clean.close);
  const open = clean.openFailureProbe;
  assert.ok(open);
  const noTrace: ResourcesFamily = {
    ...clean,
    async openFailureProbe(kind) {
      const fixture = await open(kind);
      return { ...fixture, traceFor: async () => null };
    },
  };
  const result = await decide("8.L2432a", noTrace);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  if (result.outcome === "not-verified") {
    assert.equal(result.cause, "target");
    assert.ok(result.missingInput.includes("Request-Id-correlated internal-fault trace"));
  }
});

for (const [id, coreLine, prohibition] of [
  ["8.L2421a", 2421, /2239 reject client expansion/u],
  ["8.L2423a", 2423, /2234 reject client predicate filters/u],
] as const) {
  test(`${id}: the trigger is inapplicable on the verified Core 0.1 contract`, async (t) => {
    const clean = await startResourceStandIn();
    t.after(clean.close);
    const result = await decide(id, clean);
    assert.equal(result.outcome, "not-applicable", JSON.stringify(result));
    if (result.outcome === "not-applicable") {
      assert.equal(result.condition.coreLine, coreLine);
      assert.ok(result.evidence.some(({ observation }) => prohibition.test(observation)));
      // The control read and the refused client request are the product replies the absence rests on.
      const statuses = (result.exchanges ?? []).map(({ response }) => response.status);
      assert.deepEqual(statuses, [200, 400], JSON.stringify(result.exchanges));
    }

    // A grant control that throws is the adapter's error, not a missing input.
    const absent = await decideTyped(id, {
      ...clean,
      grant: () => Promise.reject(new Error("Fixture has no client grant.")),
    });
    assert.equal(absent.outcome, "error");
    if (absent.outcome === "error") {
      assert.equal(absent.reason.code, "adapter-error");
      assert.ok(absent.reason.text.includes("grant threw"), absent.reason.text);
    }
  });
}

// A target that writes no per-request trace of its refusal is judged on the differential: the same bearer served before the
// installation and refused after it, with a second, untouched grant still served.
test("8.L2419a: with no per-request trace the refusal is judged on the before and after of the same bearer", async (t) => {
  const withoutTrace = (family: ResourcesFamily): ResourcesFamily => ({
    ...family,
    openFailureProbe: async (kind) => {
      const probe = await family.openFailureProbe!(kind);
      return Object.assign(Object.create(probe), { traceFor: async () => null });
    },
  });
  const clean = await startResourceStandIn();
  t.after(clean.close);
  const broken = await startResourceStandIn(undefined, undefined, { failureFault: "8.L2419a" });
  t.after(broken.close);
  const good = await decide("8.L2419a", withoutTrace(clean));
  assert.equal(good.outcome, "pass", JSON.stringify(good));
  const bad = await decide("8.L2419a", withoutTrace(broken));
  assert.equal(bad.outcome, "fail", JSON.stringify(bad));
});

test("8.L2430a: with no expiry probe and no isolated horizon clock, a run's whole-store backup loses the history instead", async (t) => {
  const clean = await startResourceStandIn();
  t.after(clean.close);
  const { openFailureProbe: _probe, openSyncHistory: _history, ...bare } = clean;
  const before = await decide("8.L2430a", bare);
  assert.equal(legacyOutcomeName(before.outcome), "not-verified", JSON.stringify(before));
  assert.ok(before.outcome === "not-verified" && before.missingInput.includes("openFailureProbe"), JSON.stringify(before));
  // With the run's whole-store backup the case no longer stops for the missing probe: it copies, writes, reads a checkpoint,
  // restores the copy and judges the read after it. This stand-in keeps no history to lose, so the read is HTTP 200 and the
  // verdict is a failure of the envelope; a product that loses the history answers 410 (the stand-in's own probe path above).
  let steps = 0;
  const wholeStoreBackup = { capture: async () => { steps++; return "copy-1"; }, restore: async () => void steps++ };
  const after = await decide("8.L2430a", { ...bare, wholeStoreBackup });
  assert.equal(steps, 2, "the case took the copy and put it back");
  assert.notEqual(legacyOutcomeName(after.outcome), "not-verified", JSON.stringify(after).slice(0, 400));
});
