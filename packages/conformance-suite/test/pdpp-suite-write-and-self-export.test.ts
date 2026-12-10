// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { behind, json, parsed, rowsOf } from "./fixtures/resource-front.ts";

test("the self-export recommendation follows observed owner reads despite a negative adapter hint", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId === "RS-13/owner-reads-records-without-a-grant");
  assert.ok(probe);
  const resource = await startResourceStandIn();
  try {
    assert.ok(resource.introspection);
    const resources: ResourcesFamily = {
      ...resource,
      introspection: { ...resource.introspection, ownerSelfExport: false },
    };
    const results = () => runFamilyAssertions(probe, { families: { resources } });
    const clean = (await results()).find(({ caseId }) => caseId.endsWith("@8.L2030b"));
    assert.equal(clean?.outcome, "pass");
    resource.fault("RS-13");
    const broken = (await results()).find(({ caseId }) => caseId.endsWith("@8.L2030b"));
    assert.equal(broken?.outcome, "fail");
  } finally {
    await resource.close();
  }
});

test("record reads preserve independently seeded case and Unicode spellings", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId === "4.6-5b/record-keys-used-exactly-as-stored");
  assert.ok(probe);
  const resource = await startResourceStandIn();
  try {
    const [clean] = await runFamilyAssertions(probe, { families: { resources: resource } });
    assert.equal(clean?.outcome, "pass", JSON.stringify(clean));
    resource.fault("4.6-5b");
    const [broken] = await runFamilyAssertions(probe, { families: { resources: resource } });
    assert.equal(broken?.outcome, "fail", JSON.stringify(broken));
  } finally {
    await resource.close();
  }
});

test("self-export does not assume a stored second instance is authorized for this owner", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId === "RS-13/owner-reads-records-without-a-grant");
  assert.ok(probe);
  await behind(
    (peer) => ({
      edit: ({ url }, answer) => {
        const { records, streams } = peer.fixture.cast;
        if (!url.pathname.endsWith(`/streams/${streams.primary}/records`) || answer.status !== 200) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, { ...body, data: rowsOf(body).filter(({ id }) => id !== records.secondOnly) });
      },
    }),
    async (family) => {
      const { records, streams } = family.fixture.cast;
      const scoped: ResourcesFamily = {
        ...family,
        fixture: {
          ...family.fixture,
          ownerExportRecords: { [streams.primary]: [records.shared] },
        },
      };
      const [result] = await runFamilyAssertions(probe, { families: { resources: scoped } });
      assert.equal(result?.outcome, "pass");
      assert.ok(result.testedOn?.length);
    }
  );
});

test("the owner export may need a continuation to reach its authorized record witnesses", async () => {
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId === "RS-13/owner-reads-records-without-a-grant");
  assert.ok(probe);
  await behind(
    (peer) => ({
      forward: (exchange) => {
        const url = new URL(exchange.url);
        if (exchange.headers.authorization === `Bearer ${peer.ownerToken}` && url.pathname.endsWith("/records")) {
          url.searchParams.set("limit", "1");
        }
        return { ...exchange, url };
      },
    }),
    async (family) => {
      const [result] = await runFamilyAssertions(probe, { families: { resources: family } });
      assert.equal(result?.outcome, "pass");
    }
  );
});
