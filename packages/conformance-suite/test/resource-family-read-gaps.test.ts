// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RECORD_READ_CASES } from "../src/tests/resource-family-record-reads.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const SINGLE_INSTANCE_COVERAGE = /does not cover both fixture instances/u;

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
    // No controlled clock is needed since 854deae (real elapsed pause); the write control is.
    missing: ({ controls: _controls, ...family }) => family,
    input: /operator control for a hidden field/u,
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

test("RS-23f takes each context's instance coverage from its own list read, not from the fixture", async () => {
  const clean = await startResourceStandIn();
  try {
    const wrapRecordReads = (change: (family: ResourcesFamily) => ResourcesFamily): ResourcesFamily => ({
      ...clean,
      openRecordReads: async () => {
        const disposable = await clean.openRecordReads?.();
        assert.ok(disposable);
        return { ...disposable, family: change(disposable.family) };
      },
    });
    // A declared owner inventory is no longer read: without it a conforming product still passes.
    const undeclared = await run(
      wrapRecordReads(({ fixture: { ownerAuthorizedInstances: _inventory, ...fixture }, ...family }) => ({
        ...family,
        fixture,
      })),
      "RS-23f"
    );
    assert.equal(undeclared.outcome, "pass", JSON.stringify(undeclared));
    // A product that issues the client one instance lawfully answers 200 without a selector: that is not a failure.
    const single = await run(
      wrapRecordReads((family) => ({
        ...family,
        grant: (streams) =>
          family.grant(streams.map((stream) => ({ ...stream, instanceIds: stream.instanceIds?.slice(0, 1) }))),
      })),
      "RS-23f"
    );
    assert.equal(single.outcome, "not-verified", JSON.stringify(single));
    assert.match(single.outcome === "not-verified" ? JSON.stringify(single) : "", SINGLE_INSTANCE_COVERAGE);
  } finally {
    await clean.close();
  }
});

test("RS-23b reads the foreign target with a bearer for that source alone, and judges a product that redacts same-source links", async () => {
  const clean = await startResourceStandIn();
  const redacting = await startResourceStandIn(undefined, undefined, { readFault: "owner-redacts-same-source" });
  let opened: Awaited<ReturnType<NonNullable<typeof clean.openRecordReads>>> | undefined;
  try {
    opened = await clean.openRecordReads?.();
    assert.ok(opened);
    const { fixture, ownerToken } = opened.family;
    const cross = fixture.ownerQuery?.crossSourceReference;
    assert.ok(cross && ownerToken);
    // Two bearers, one per source, as on Vana: the foreign one is not the primary one.
    assert.notEqual(cross.ownerToken, ownerToken);
    const target = `${opened.family.queryBase}/streams/${encodeURIComponent(cross.stream)}/records/${encodeURIComponent(cross.id)}?instance_id=${encodeURIComponent(cross.instanceId)}`;
    const read = (token: string) => fetch(target, { headers: { authorization: `Bearer ${token}` } });
    assert.equal((await read(cross.ownerToken)).status, 200);
    assert.notEqual((await read(ownerToken)).status, 200);
    const ok = await run(clean, "RS-23b");
    assert.equal(ok.outcome, "pass", JSON.stringify(ok));
    const bad = await run(redacting, "RS-23b");
    assert.equal(bad.outcome, "fail", JSON.stringify(bad));
  } finally {
    // The disposable opened above is its own stand-in; leaving it open keeps the process alive.
    await Promise.all([clean.close(), redacting.close(), opened?.close()]);
  }
});

test("8.L2247a does not apply its range-cursor leg when the owner read refuses a declared range filter", async () => {
  // Core 2234 makes declared owner range filters optional to serve. The stand-in's metadata still declares
  // query.range_filters on the primary stream, but its owner reads refuse every filter[...] with 400 invalid_request.
  const refusing = await startResourceStandIn();
  try {
    refusing.fault("owner-filters-not-offered");
    const result = await run(refusing, "8.L2247a");
    assert.equal(result.outcome, "pass", JSON.stringify(result));
    assert.match(JSON.stringify(result), /The range filter leg does not apply: the owner metadata of /u);
  } finally {
    await refusing.close();
  }
});
