// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2562 (AS-46b): the decommission review "warns about each delete that no client has received". The cases read the
// product's own warning words, not just that some text is present, and check the contrast arm: no such warning on a
// grant with no delete or whose delete was reported received.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { LifecycleOwnerView } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";

realExpiry.lifetimeMs = 3200;
realExpiry.marginMs = 600;

const SHOWS = "P9-decommission-shows-undelivered-erasure";
const STAGES = "P9-decommission-distinguishes-four-disposition-stages";

type Row = LifecycleOwnerView["grants"][number];

const run = async (suffix: string, reword: (row: Row) => Row | Row[]) => {
  const found = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found);
  const result = await runCase(
    found,
    makeContext(
      lifecycleTarget((fixture) => {
        const { ownerReview } = fixture;
        assert.ok(ownerReview);
        return {
          async ownerReview(...args) {
            const review = await ownerReview(...args);
            return { ...review, grants: review.grants.flatMap(reword) };
          },
        };
      }),
      []
    )
  );
  return { outcome: legacyOutcomeName(result.outcome), detail: legacyDetail(result) };
};

const keep = (row: Row) => row;
const withWarning = (stages: readonly string[], text: string | undefined) => (row: Row) => {
  if (!stages.includes(row.stage ?? "")) return row;
  const { deliveryWarning: _kept, ...rest } = row;
  return text === undefined ? rest : { ...rest, deliveryWarning: text };
};

const UNRELATED = "Please review these grants carefully before you continue.";
const UNDELIVERED =
  "No app has received this deletion request yet. Once your server stops answering, the app cannot learn of it.";

it("AS-46b: the product's own undelivered-delete warning passes both cases unchanged", async () => {
  assert.equal((await run(SHOWS, keep)).outcome, "pass");
  assert.equal((await run(STAGES, keep)).outcome, "pass");
});

it("AS-46b: text that is present but does not warn of an undelivered delete no longer passes", async () => {
  // The old check only required non-empty text on the recorded row; it passed on this reply.
  const shows = await run(SHOWS, withWarning(["recorded"], UNRELATED));
  assert.equal(shows.outcome, "not-verified", shows.detail);
  const stages = await run(STAGES, withWarning(["recorded", "sent"], UNRELATED));
  assert.equal(stages.outcome, "not-verified", stages.detail);
});

it("AS-46b: a warning that says the delete was already delivered fails", async () => {
  const text = "The deletion request was already delivered to the app.";
  assert.equal((await run(SHOWS, withWarning(["recorded"], text))).outcome, "fail");
  assert.equal((await run(STAGES, withWarning(["sent"], text))).outcome, "fail");
});

it("AS-46b: no warning on a delete the client has not received still fails, on each of recorded and sent", async () => {
  assert.equal((await run(SHOWS, withWarning(["recorded"], undefined))).outcome, "fail");
  assert.equal((await run(STAGES, withWarning(["recorded"], undefined))).outcome, "fail");
  assert.equal((await run(STAGES, withWarning(["sent"], undefined))).outcome, "fail");
});

it("AS-46b: an undelivered-delete warning on a grant with no delete, or a receipt-reported one, fails", async () => {
  const offered = await run(SHOWS, withWarning(["offered"], UNDELIVERED));
  assert.equal(offered.outcome, "fail", offered.detail);
  const stages = await run(STAGES, withWarning(["offered"], UNDELIVERED));
  assert.equal(stages.outcome, "fail", stages.detail);
  const received = await run(STAGES, withWarning(["receipt-reported"], UNDELIVERED));
  assert.equal(received.outcome, "fail", received.detail);
});

// Audit finding 4: a duplicate row for a grant is shown to the owner too, so its warning words count.
const twice = (stage: string, second: (row: Row) => Row) => (row: Row) => (row.stage === stage ? [row, second(row)] : row);
const unwarned = (row: Row): Row => {
  const { deliveryWarning: _dropped, ...rest } = row;
  return rest;
};

it("AS-46b: a second row for a recorded grant that carries no warning fails", async () => {
  const stages = await run(STAGES, twice("recorded", unwarned));
  assert.equal(stages.outcome, "fail", stages.detail);
});

it("AS-46b: a second row for a grant with no delete that carries the undelivered warning fails", async () => {
  const stages = await run(STAGES, twice("offered", (row) => ({ ...row, deliveryWarning: UNDELIVERED })));
  assert.equal(stages.outcome, "fail", stages.detail);
});
