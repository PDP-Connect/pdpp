// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The erasure instruction, receipt stage and delete statements the owner's grant list shows, read through the kit's decoder.
// Protected risk: the lifecycle cases stopped "No independent instruction record, owner view" on a kit that declares where
// the owner's list keeps those facts; or the suite filled in a fact the decoder never named.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { erasureEvidenceFromKit, ownerErasureConfirmationFromKit, ownerReceiptViewFromKit } from "../src/harness/families/flip-owner-evidence.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const ACCEPTED = "2026-12-18T10:00:00.000Z";
const LIST = {
  grants: [
    {
      grant_id: "grt_1",
      lifecycle: {
        erasure: {
          latest_stage: "receipt_reported",
          deletion_due_by: "2027-01-17T10:00:00.000Z",
          statements: ["The app must stop using the data and delete it.", "This is not proof of remote deletion."],
          stages: {
            requested_at: ACCEPTED,
            sent_at: "2026-12-18T10:00:05.000Z",
            receipt_reported: { reported_at: "2026-12-18T10:00:06.000Z" },
            completion_reported: { reported_at: "2026-12-18T10:00:08.000Z" },
            exceptions: [{ reported_at: "2026-12-18T10:00:07.000Z", retained_until: { kind: "unknown" }, retention_basis: "obligation", retention_scope: "invoices" }],
          },
        },
      },
    },
    { grant_id: "grt_2", lifecycle: {} },
    { grant_id: "grt_3", lifecycle: { erasure: { statements: ["Deletion requested.", "Reader has agreed to do this. It is not proof of deletion."] } } },
    { grant_id: "grt_4", lifecycle: { erasure: { statements: ["Deletion requested.", "The app deleted your data."] } } },
  ],
};

const fact = (path: string) => ({ path, optional: true as const });
const decoder = (extra: Record<string, unknown> = {}) => ({
  url: "{as}/grants",
  grants: {
    path: "grants",
    facts: {
      grantId: "grant_id",
      stage: fact("lifecycle.erasure.latest_stage"),
      acceptedAt: fact("lifecycle.erasure.stages.requested_at"),
      firstReturnedAt: fact("lifecycle.erasure.stages.sent_at"),
      receipt: fact("lifecycle.erasure.stages.receipt_reported.reported_at"),
      completionReportedAt: fact("lifecycle.erasure.stages.completion_reported.reported_at"),
      deletionDate: fact("lifecycle.erasure.deletion_due_by"),
      exceptions: fact("lifecycle.erasure.stages.exceptions"),
      ...extra,
    },
  },
});

async function product(facts: Record<string, unknown> = { statements: fact("lifecycle.erasure.statements") }) {
  const server = createServer((_in, out) => out.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(LIST)));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = runFor(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const run: KitRun = {
    ...base,
    parameters: {
      ...base.parameters,
      routes: { ...base.parameters.routes, ownerGrants: { method: "GET", url: "{as}/grants", as: "owner" } },
      ownerLifecycleView: [decoder(facts)],
    },
  };
  return { run, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("the owner's erasure instruction as the grant list declares it", () => {
  it("offers the source value read only where the suite can read records (a query base) and the kit declares an ingest route", async () => {
    const p = await product();
    try {
      const ingest = { method: "POST" as const, url: "{as}/ingest", as: "owner" as const };
      const withIngest: KitRun = { ...p.run, parameters: { ...p.run.parameters, routes: { ...p.run.parameters.routes, ingest } } };
      assert.equal(erasureEvidenceFromKit(withIngest)?.readSourceSentinel, undefined, "no query base: no read through a grant");
      assert.equal(typeof erasureEvidenceFromKit(withIngest, "http://127.0.0.1:1/v1")?.readSourceSentinel, "function");
      const { ingest: _dropped, ...routes } = p.run.parameters.routes ?? {};
      const without: KitRun = { ...p.run, parameters: { ...p.run.parameters, routes } };
      assert.equal(erasureEvidenceFromKit(without, "http://127.0.0.1:1/v1")?.readSourceSentinel, undefined, "no ingest route: nothing to seed");
    } finally {
      await p.close();
    }
  });

  it("reads the instruction's distinct times and its exception under Core's names", async () => {
    const p = await product();
    try {
      const evidence = erasureEvidenceFromKit(p.run);
      assert.ok(evidence);
      assert.deepEqual(await evidence.instruction("grt_1"), {
        acceptedAt: Date.parse(ACCEPTED),
        firstReturnedAt: Date.parse(ACCEPTED) + 5000,
        receiptAt: Date.parse(ACCEPTED) + 6000,
        completedAt: Date.parse(ACCEPTED) + 8000,
        exceptions: [{ retainedUntil: "unknown", reportedAt: Date.parse(ACCEPTED) + 7000, basis: "obligation", scope: "invoices" }],
      });
      assert.equal(await evidence.instruction("grt_2"), null);
      assert.equal(await evidence.instruction("grt_missing"), null);
    } finally {
      await p.close();
    }
  });

  it("reads the receipt stage, receipt time and deletion date, and no stage as no view", async () => {
    const p = await product();
    try {
      const view = ownerReceiptViewFromKit(p.run);
      assert.deepEqual(await view?.("grt_1"), { stage: "receipt-reported", receiptAt: Date.parse(ACCEPTED) + 6000, deletionDate: Date.parse("2027-01-17T10:00:00.000Z") });
      assert.equal(await view?.("grt_2"), null);
    } finally {
      await p.close();
    }
  });

  it("reads the delete statements for the duties and the unproven remote deletion", async () => {
    const p = await product();
    try {
      assert.deepEqual(await ownerErasureConfirmationFromKit(p.run)?.("grt_1"), { clientDutiesShown: true, remoteDeletionUnproven: true });
      assert.deepEqual(await ownerErasureConfirmationFromKit(p.run)?.("grt_3"), { clientDutiesShown: false, remoteDeletionUnproven: true }, "words no kit declares");
      const worded = { ...p.run, parameters: { ...p.run.parameters, clientDutyWords: ["has agreed to do this", " "] } };
      assert.deepEqual(await ownerErasureConfirmationFromKit(worded)?.("grt_3"), { clientDutiesShown: true, remoteDeletionUnproven: true });
      assert.deepEqual(await ownerErasureConfirmationFromKit(worded)?.("grt_4"), { clientDutiesShown: false, remoteDeletionUnproven: false });
      assert.deepEqual(await ownerErasureConfirmationFromKit(p.run)?.("grt_4"), { clientDutiesShown: false, remoteDeletionUnproven: false });
    } finally {
      await p.close();
    }
  });

  it("answers no confirmation when the kit's decoder names no statements (broken twin)", async () => {
    const p = await product({});
    try {
      assert.equal(await ownerErasureConfirmationFromKit(p.run)?.("grt_1"), null);
    } finally {
      await p.close();
    }
  });

  it("offers no member when the kit declares no owner grant list", () => {
    const run = runFor("http://127.0.0.1:1");
    assert.equal(erasureEvidenceFromKit(run), undefined);
    assert.equal(ownerReceiptViewFromKit(run), undefined);
    assert.equal(ownerErasureConfirmationFromKit(run), undefined);
  });
});
