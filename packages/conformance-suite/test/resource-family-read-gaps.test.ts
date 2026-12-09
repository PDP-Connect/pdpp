// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RECORD_READ_CASES } from "../src/tests/resource-family-record-reads.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

async function run(family: ResourcesFamily, record: string) {
  const probe = RECORD_READ_CASES.find(({ requirements }) => requirements[0]?.id === record);
  assert.ok(probe, record);
  const [result] = await runLegacyFamilyAssertions(probe, { families: { resources: family } });
  assert.ok(result, record);
  return result;
}

type ReadFault = NonNullable<Parameters<typeof startResourceStandIn>[2]>["readFault"];

const proofs: readonly {
  record: string;
  fault?: ReadFault;
  resourceFault?: ResourceFault;
  sibling: string;
  missing: (family: ResourcesFamily) => ResourcesFamily;
  input: RegExp;
}[] = [
  {
    record: "RS-21c",
    fault: "checkpoint-equality-follows-store-revision",
    sibling: "RS-20b",
    missing: ({ openSyncHistory: _operation, ...family }) => family,
    input: /controlled clock/u,
  },
  {
    record: "RS-23b",
    fault: "owner-resolves-cross-source",
    sibling: "RS-7c",
    missing: ({ fixture: { ownerQuery: _query, ...fixture }, ...family }) => ({ ...family, fixture }),
    input: /foreign-source reference witnesses/u,
  },
  {
    record: "8.L2362a",
    fault: "owner-blob-ignores-read-operation",
    sibling: "RS-7c",
    missing: ({ fixture: { ownerQuery: _query, ...fixture }, ...family }) => ({ ...family, fixture }),
    input: /independently bound owner blob scope/u,
  },
  {
    record: "RS-7a",
    fault: "omit-stream-tombstone",
    sibling: "RS-20b",
    missing: ({ openSyncHistory: _operation, ...family }) => family,
    input: /independent stream inventory/u,
  },
  {
    record: "RS-20b",
    fault: "discard-unexpired-horizon",
    sibling: "RS-7a",
    missing: ({ openSyncHistory: _operation, ...family }) => family,
    input: /horizon-retention controls/u,
  },
  {
    record: "8.L2247a",
    fault: "page-cursor-ignores-view",
    sibling: "RS-7c",
    missing: ({ controls: _controls, ...family }) => family,
    input: /eligible expansion parents/u,
  },
  {
    record: "RS-23f",
    fault: "delete-selector-code",
    sibling: "RS-30d",
    missing: ({ ownerToken: _owner, ...family }) => family,
    input: /owner credential/u,
  },
  {
    record: "RS-30d",
    fault: "floor-tombstone-data",
    sibling: "RS-7c",
    missing: ({ controls: _controls, ...family }) => family,
    input: /editing and removing/u,
  },
  {
    record: "RS-7c",
    resourceFault: "8.L2251c",
    sibling: "RS-23f",
    missing: ({ controls: _controls, ...family }) => family,
    input: /individual stored fields/u,
  },
  {
    record: "8.L2373a",
    fault: "unsigned-location",
    sibling: "RS-18e",
    missing: ({ openSeparatedResources: _operation, ...family }) => family,
    input: /separated redirect fixture/u,
  },
  {
    record: "RS-18e",
    fault: "redirect-deadline-from-receipt",
    sibling: "8.L2373a",
    missing: ({ openSeparatedResources: _operation, ...family }) => family,
    input: /separated redirect fixture/u,
  },
];

for (const { record, fault, resourceFault, sibling, missing, input } of proofs) {
  test(`${record} passes clean traffic, discriminates one serving fault and names missing target input`, async () => {
    const clean = await startResourceStandIn();
    const faulty = await startResourceStandIn(undefined, undefined, fault === undefined ? {} : { readFault: fault });
    try {
      faulty.fault(resourceFault);
      const ok = await run(clean, record);
      assert.equal(ok.outcome, "pass", JSON.stringify(ok));
      if (record === "RS-21c") {
        assert.equal(ok.outcome === "pass" && ok.testedOn?.length, 8);
      }
      const missingInput: ResourcesFamily = {
        ...clean,
        openRecordReads: async () => {
          const disposable = await clean.openRecordReads?.();
          assert.ok(disposable);
          return { ...disposable, family: missing(disposable.family) };
        },
      };
      const absent = await run(missingInput, record);
      assert.equal(absent.outcome, "not-verified", JSON.stringify(absent));
      assert.equal(absent.outcome === "not-verified" && absent.cause, "target");
      assert.match(absent.outcome === "not-verified" ? absent.missingInput : "", input);
      const bad = await run(faulty, record);
      assert.equal(bad.outcome, "fail", JSON.stringify(bad));
      const isolated = await startResourceStandIn(
        undefined,
        undefined,
        fault === undefined ? {} : { readFault: fault }
      );
      try {
        isolated.fault(resourceFault);
        const control = await run(isolated, sibling);
        assert.equal(control.outcome, "pass", JSON.stringify(control));
      } finally {
        await isolated.close();
      }
    } finally {
      await Promise.all([clean.close(), faulty.close()]);
    }
  });
}
