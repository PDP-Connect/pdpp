// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1814: a restore case judges only a restore path the deployment declares detected. A path left out of the
// declared list is Not applicable, and a deployment that declares no list leaves the case Not run naming the input.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { RestorePath } from "../src/controls/v1.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../src/tests/lifecycle-issuance.ts";
import { targetWith } from "./fixtures/lifecycle-decided.ts";

const CASES = [
  "D1a-restored-token-cannot-authenticate-lifecycle-write",
  "D1a-refresh-cannot-revive-revoked-grant",
  "D1a-no-second-code-redemption-or-single-use-window",
] as const;

/** The restore path each case takes. */
const PATH_OF: Record<(typeof CASES)[number], RestorePath> = {
  "D1a-restored-token-cannot-authenticate-lifecycle-write": "database-only",
  "D1a-refresh-cannot-revive-revoked-grant": "database-only",
  "D1a-no-second-code-redemption-or-single-use-window": "database-only",
};

function declaring(paths: readonly RestorePath[] | undefined): TargetAdapter {
  const target = targetWith(() => ({}));
  const { detectedRestorePaths: _declared, ...rest } = target.lifecycleDeployment ?? ({} as never);
  return {
    ...target,
    lifecycleDeployment: { ...rest, ...(paths && { detectedRestorePaths: paths }) } as never,
  };
}

async function run(suffix: string, paths: readonly RestorePath[] | undefined) {
  const found = LIFECYCLE_ISSUANCE_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  return runCase(found, makeContext(declaring(paths), []));
}

for (const suffix of CASES) {
  it(`${suffix}: a restore path the deployment declares detected is judged`, async () => {
    const result = await run(suffix, [PATH_OF[suffix]]);
    assert.equal(result.outcome, "pass");
  });

  it(`${suffix}: a deployment that declares backup restore undetected is Not applicable under Core 1814`, async () => {
    for (const paths of [[], ["stale-replica", "history-loss"]] as const) {
      const result = await run(suffix, paths);
      assert.equal(result.outcome, "not-applicable", JSON.stringify(paths));
      assert.match(JSON.stringify(result), /1814/u);
      assert.match(JSON.stringify(result), /detectedRestorePaths/u);
      assert.ok(result.outcome === "not-applicable" && result.applicability?.declaredAbsentPath?.path.endsWith("restore path"), JSON.stringify(result));
    }
  });

  it(`${suffix}: no declared list is Not run naming the input`, async () => {
    const result = await run(suffix, undefined);
    assert.equal(result.outcome, "not-run");
    assert.match(JSON.stringify(result), /detected-restore-paths/u);
  });
}
