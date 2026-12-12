// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 1826/1828 (D4 history loss): the owner's review read while history is lost is part of what the verdict rests
// on, as the read after restore is. Its exchange is kept as the deciding exchange, not as added context.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, it } from "node:test";
import { installExchangeRecorder } from "../src/harness/case-exchanges.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";

realExpiry.lifetimeMs = 3200;
realExpiry.marginMs = 600;

type Row = { appended?: boolean; wire?: { request?: { target?: string } } };

const server = createServer((_request, response) => {
  response.setHeader("content-type", "application/json");
  response.end("{}");
});
let baseUrl = "";
before(async () => {
  installExchangeRecorder();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

it("D4: the owner review read during history loss is kept as a deciding exchange, like the read after restore", async () => {
  const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/D4-history-loss-pends-owner-action-and-fails-closed")
  );
  assert.ok(scenario);
  let restored = false;
  const result = await runCase(
    scenario,
    makeContext(
      lifecycleTarget((fixture) => {
        const { ownerReview, restoreAuthoritativeHistory } = fixture;
        assert.ok(ownerReview && restoreAuthoritativeHistory);
        return {
          async restoreAuthoritativeHistory() {
            await restoreAuthoritativeHistory();
            restored = true;
          },
          async ownerReview(...args) {
            await fetch(`${baseUrl}/${restored ? "owner-review-after-restore" : "owner-review-during-loss"}`);
            return await ownerReview(...args);
          },
        };
      }),
      []
    )
  );
  const rows = ((result as { evidence?: readonly Row[] }).evidence ?? []);
  const named = (target: string) => rows.find((row) => row.wire?.request?.target === target);
  for (const target of ["/owner-review-during-loss", "/owner-review-after-restore"]) {
    assert.ok(named(target), `${target} was recorded: ${JSON.stringify(rows.map((row) => row.wire?.request?.target))}`);
    assert.ok(!named(target)?.appended, `${target} was marked added context`);
  }
});
