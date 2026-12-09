// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const LIFECYCLE = "7-1720-0/token-family-lifecycle-answer-shape-and-first-ending";
const RECOVERY_OPEN = "7-1717-0/token-family-recovery-open-after-token-disable";
const CLOCK = Date.parse("2026-12-01T00:00:00Z");
const confidential = { clientId: "fixture-client", clientSecret: "synthetic + secret" };

async function run(caseId: string, tokens: TokenLifecycleFamily) {
  const targetCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(targetCase, caseId);
  const rows = await runFamilyAssertions(targetCase, { families: { tokens } });
  return rows.map((row) => legacyOutcomeName(row.outcome));
}

test("a public client's one-grant shape check does not need a second issued grant", async () => {
  const fixture = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => CLOCK });
  try {
    const family = fixture.tokenLifecycle;
    if (family.client.authentication !== "public") {
      return; // the stand-in registered a confidential client; nothing to assert
    }
    const { approve } = family;
    assert.ok(approve);
    let approvals = 0;
    const oneGrantOnly: TokenLifecycleFamily = {
      ...family,
      approve: (url, choice) => (++approvals > 1 ? Promise.resolve(null) : approve(url, choice)),
    };
    const outcomes = await runFamilyAssertions(
      TOKEN_LIFECYCLE_CASES.find((c) => c.caseId === LIFECYCLE) as (typeof TOKEN_LIFECYCLE_CASES)[number],
      { families: { tokens: oneGrantOnly } }
    );
    const shape = outcomes.find((row) => row.caseId.endsWith("@7-1720-0"));
    assert.equal(legacyOutcomeName(shape?.outcome), "pass");
  } finally {
    await fixture.close();
  }
});

test("recovery after disable is not judged unless the disable and the grant ending were both observed", async () => {
  const fixture = await startClientFixture(undefined, confidential, undefined, undefined, { clock: () => CLOCK });
  try {
    const { controls } = fixture.tokenLifecycle;
    assert.ok(controls);
    const clean = await run(RECOVERY_OPEN, fixture.tokenLifecycle);
    assert.notEqual(clean[0], "not-verified", "the clean stand-in observes both postconditions");

    const noDisable = await run(RECOVERY_OPEN, {
      ...fixture.tokenLifecycle,
      controls: { ...controls, disableLifecycleToken: () => Promise.resolve() },
    });
    assert.deepEqual(noDisable, ["not-verified"]);

    const noEnd = await run(RECOVERY_OPEN, {
      ...fixture.tokenLifecycle,
      controls: { ...controls, endGrant: () => Promise.resolve() },
    });
    assert.deepEqual(noEnd, ["not-verified"]);
  } finally {
    await fixture.close();
  }
});
