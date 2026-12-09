// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { CaseContext, CaseVerdict } from "../src/harness/runner.ts";
import { interimLegacyCaseVerdict } from "../src/report/interim-legacy.ts";
import { ownerOf } from "../src/report/verdict.ts";
import { EVIDENCE_BINDING_CASES } from "../src/tests/evidence-binding.ts";
import { LEGACY_TRAINING_REFUSAL } from "../src/tests/legacy-training-refusal.ts";
import { PROVIDER_ACTION_CASES } from "../src/tests/provider-action.ts";
import { RETENTION_FORMAT_CASES } from "../src/tests/retention-format.ts";

function context(adapter: Partial<CaseContext["adapter"]>, streams: CaseContext["streams"] = []): CaseContext {
  return {
    adapter: adapter as CaseContext["adapter"],
    streams,
    streamWith: () => undefined,
    path: () => assert.fail("A passive diagnostic test must not prepare a request"),
    wellKnownPath: () => assert.fail("A passive diagnostic test must not run discovery"),
  };
}

function developerReason(verdict: CaseVerdict, code: string) {
  assert.ok("reason" in verdict);
  assert.equal(verdict.reason.code, code);
  assert.equal(ownerOf(verdict.reason.code), "developer");
  const legacy = interimLegacyCaseVerdict(verdict);
  assert.equal(legacy.outcome, "not-verified");
  assert.ok("cause" in legacy);
  assert.equal(legacy.cause, "target");
}

test("a missing provider operation is a binding the maker must supply", async () => {
  const [provider] = PROVIDER_ACTION_CASES;
  assert.ok(provider);
  const result = await provider.run(context({}));
  assert.equal(result.outcome, "not-run");
  developerReason(result, "control:openProviderAction");
});

test("an evidence binding and a bound operation with no seeded evidence are distinct", async () => {
  const [binding] = EVIDENCE_BINDING_CASES;
  assert.ok(binding);
  const noBinding = await binding.run(context({}));
  assert.equal(noBinding.outcome, "not-run");
  developerReason(noBinding, "control:evidenceBindingFixture");

  let openings = 0;
  const noSample = await binding.run(
    context({
      evidenceBindingFixture: () => {
        openings += 1;
        return Promise.resolve(null);
      },
    })
  );
  assert.equal(openings, 1);
  assert.equal(noSample.outcome, "not-run");
  developerReason(noSample, "fixture:composed-record-with-pinned-evidence");
});

test("a stopped positive control distinguishes service failure from an observed refusal", async () => {
  const [retention] = RETENTION_FORMAT_CASES;
  for (const [status, verdict, code] of [
    [403, "not-run", "product-answered:submitRetentionSelection"],
    [503, "inconclusive", "rerun"],
  ] as const) {
    let observations = 0;
    const fixture: CaseContext["streams"][number] = {
      name: "source.fixture",
      fields: ["id", "label"],
      primaryKey: ["id"],
      recordCount: 1,
      semantics: "append_only",
    };
    // biome-ignore lint/performance/noAwaitInLoops: each passive adapter reads one independent sample.
    const stopped = await retention.run(
      context(
        {
          submitRetentionSelection: () => {
            observations += 1;
            assert.equal(observations, 1, "An undecided positive control must end the case");
            return Promise.resolve({ status } as NonNullable<
              Awaited<ReturnType<NonNullable<CaseContext["adapter"]["submitRetentionSelection"]>>>
            >);
          },
        },
        [fixture]
      )
    );
    assert.equal(observations, 1);
    assert.equal(stopped.outcome, verdict);
    developerReason(stopped, code);
  }
});

test("unbound client observation remains undecided without opening a training run", async () => {
  const result = await LEGACY_TRAINING_REFUSAL.run(context({}));
  assert.equal(result.outcome, "not-run");
  developerReason(result, "control:observeLegacyTraining");
});
