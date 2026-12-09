// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { TargetAdapter } from "../../src/harness/adapter.ts";
import type { LifecycleFixture } from "../../src/harness/lifecycle-deployment.ts";
import type { ConformanceCase } from "../../src/harness/runner.ts";
import { makeContext, runCase } from "../../src/harness/runner.ts";
import type { LifecycleDefect } from "../../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../../src/harness/standins/lifecycle-deployment.ts";
import type { ReestablishMember } from "../../src/tests/lifecycle-reestablish.ts";
import { legacyOutcomeName } from "../legacy-outcome-kit.ts";

export interface Reply {
  readonly body: unknown;
  readonly status: number;
}
export type Patch = (
  fixture: LifecycleFixture,
  afterRestore: () => boolean
) => (Partial<LifecycleFixture> & ReestablishMember) | Promise<Partial<LifecycleFixture> & ReestablishMember>;

export function targetWith(patch: Patch, defect?: LifecycleDefect): TargetAdapter {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-decided-refusal",
    targetVersion: "1",
    roles: ["authorization-server"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: true,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: true,
      views: false,
    },
    lifecycleDeployment: {
      ...deployment,
      async open(now) {
        const fixture = await deployment.open(now);
        if (!fixture) {
          return fixture;
        }
        let restored = false;
        const { restoreMain } = fixture;
        return {
          ...fixture,
          ...(restoreMain && {
            restoreMain: async (snapshot: string) => {
              await restoreMain(snapshot);
              restored = true;
            },
          }),
          ...(await patch(fixture, () => restored)),
        };
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
}

export const outcome = async (found: ConformanceCase | undefined, target: TargetAdapter) => {
  assert.ok(found);
  return legacyOutcomeName((await runCase(found, makeContext(target, []))).outcome);
};

/** Every row opens its own test service, so the rows can run together; each reports its own label. */
export async function expectOutcomes(
  rows: readonly (readonly [
    label: string,
    found: ConformanceCase | undefined,
    target: TargetAdapter,
    expected: string,
  ])[]
) {
  const actual = await Promise.all(rows.map(([, found, target]) => outcome(found, target)));
  rows.forEach(([label, , , expected], index) => {
    assert.equal(actual[index], expected, label);
  });
}
