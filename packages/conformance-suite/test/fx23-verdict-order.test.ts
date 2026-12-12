// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { behind, byId } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const LIST_ROUTE = /\/streams\/[^/]+\/records$/u;
const BLOB_ROUTE = /\/blobs\/[^/]+$/u;

test("Core duties that need separate observations have separate triggers", () => {
  assert.notEqual(requirementRecord("5.R942-3a").trigger, requirementRecord("5.R942-3b").trigger);
  assert.notEqual(requirementRecord("6.R1090-5a").trigger, requirementRecord("6.R1090-5b").trigger);
  assert.notEqual(requirementRecord("6.11-1a").trigger, requirementRecord("6.11-1b").trigger);
  assert.ok(requirementRecord("RS-15b").trigger.kind === "core-condition");
  assert.ok(requirementRecord("RS-15c").trigger.kind === "core-condition");
});

// Since 2376c47d39 the reference-history case has no fresh control: it ends Not run when no whole-store backup exists.
// A redelivery failure it already observed must still be decided before that Not run.
test("reference-history redelivery failure is decided before the missing history-loss control", () => {
  const code = source("../src/tests/record-sync.ts");
  const redeliveryFailure = code.indexOf(
    '"The next session did not redeliver the resolved row that its previous page served with a redaction."'
  );
  const controlUnavailable = code.indexOf("return notRun(historyLossControl);", redeliveryFailure);
  assert.ok(redeliveryFailure >= 0 && controlUnavailable > redeliveryFailure);
});

test("an unavailable resource list cannot supply the URL of a fixture blob", async () => {
  let blobRequests = 0;
  await behind(
    {
      edit: ({ url }, answer) => {
        if (BLOB_ROUTE.test(url.pathname)) {
          blobRequests += 1;
        }
        return LIST_ROUTE.test(url.pathname) ? { ...answer, status: 503 } : answer;
      },
    },
    async (resources) => {
      const result = await runFamilyCase(byId("RS-1"), { families: { resources } });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified");
      assert.equal(blobRequests, 0);
    }
  );
});

test("an unavailable blob reply does not decide whether the server delivered the known bytes", async () => {
  await behind(
    {
      edit: ({ url }, answer) =>
        BLOB_ROUTE.test(url.pathname) ? { ...answer, status: 503, body: "not the fixture blob" } : answer,
    },
    async (resources) => {
      const result = await runFamilyCase(byId("RS-1"), { families: { resources } });
      assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    }
  );
});

test("a signed blob handoff is recognized before generic redirect non-decisions", () => {
  const code = source("../src/tests/resource-server.ts");
  const signedHandoff = code.indexOf("const signedHandoff =");
  const delivery = code.indexOf("response.status === 200 || signedHandoff", signedHandoff);
  const nonDecision = code.indexOf("isNonDecision(response.status)", delivery);
  assert.ok(signedHandoff >= 0 && delivery > signedHandoff && nonDecision > delivery);
});
