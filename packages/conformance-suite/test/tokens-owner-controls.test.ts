// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The token family's owner-side controls, built from the kit's routes.
//
// Protected risk: a case that needs one owner action ending several grants, the disabling of a grant's tokens, or the
// owner's view of an erasure instruction stops "not run" for a control the kit's routes can supply.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import { kitTokenOwnerControls } from "../src/harness/families/tokens-owner-controls.ts";
import { OWNER_TOKEN, runFor } from "./fixtures/kit-stand-in.ts";

const GRANTS = {
  grants: [
    {
      grant_id: "grt_1",
      lifecycle: {
        read_state: "ended",
        erasure: {
          latest_stage: "receipt_reported",
          deletion_due_by: "2026-02-01T00:00:00Z",
          stages: { receipt_reported: { reported_at: "2026-01-05T00:00:00Z" } },
          statements: ["The app must stop using the data.", "This is not proof of remote deletion."],
        },
      },
    },
  ],
};

async function product() {
  const seen: { method: string | undefined; url: string | undefined; body: string; authorization: string | undefined }[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      seen.push({ method: request.method, url: request.url, body: Buffer.concat(chunks).toString(), authorization: request.headers.authorization });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(request.url === "/grants" ? GRANTS : { ended: true }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const base = runFor(origin);
  const run = {
    ...base,
    parameters: {
      ...base.parameters,
      routes: {
        ...base.parameters.routes,
        ownerGrants: { method: "GET", url: "{as}/grants", as: "owner" as const },
        grantsEnd: { method: "POST", url: "{as}/owner/grants/end", as: "owner" as const, body: { action: "revoke", grant_ids: "{grantIds}", disposition: "keep", dispositions: "{dispositions}" } },
        tokenDisable: { method: "POST", url: "{as}/owner/lifecycle/disable-tokens", as: "owner" as const, body: { client_id: "{client.id}", grant_ids: ["{grantId}"] } },
      },
      ownerLifecycleView: [
        {
          url: "{as}/grants",
          grants: {
            path: "grants",
            facts: {
              grantId: "grant_id",
              stage: { path: "lifecycle.erasure.latest_stage", optional: true as const },
              receipt: { path: "lifecycle.erasure.stages.receipt_reported.reported_at", optional: true as const },
              deletionDate: { path: "lifecycle.erasure.deletion_due_by", optional: true as const },
              statements: { path: "lifecycle.erasure.statements", optional: true as const },
            },
          },
        },
      ],
    },
  };
  return { run, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("the token family's owner controls from the kit", () => {
  it("ends several grants in one owner action and returns the product's own answer", async () => {
    const p = await product();
    try {
      const controls = kitTokenOwnerControls(p.run, async () => ({}));
      const answer = await controls.controls?.endGrants?.(["grt_1", "grt_2"], "keep");
      assert.deepEqual(answer, { status: 200, body: { ended: true } });
      assert.deepEqual(JSON.parse(p.seen[0]?.body ?? "{}"), { action: "revoke", grant_ids: ["grt_1", "grt_2"], disposition: "keep", dispositions: { grt_1: "keep", grt_2: "keep" } });
      assert.equal(p.seen[0]?.authorization, `Bearer ${OWNER_TOKEN}`);
    } finally {
      await p.close();
    }
  });

  it("disables the grant the product's own introspection names for a token", async () => {
    const p = await product();
    try {
      const controls = kitTokenOwnerControls(p.run, async () => ({}), async () => ({ status: 200, body: { active: true, grant_id: "grt_1", client_id: "cli_1" } }));
      await controls.controls?.disableLifecycleToken?.("tok");
      assert.deepEqual(JSON.parse(p.seen[0]?.body ?? "{}"), { client_id: "cli_1", grant_ids: ["grt_1"] });
    } finally {
      await p.close();
    }
  });

  it("reads the owner's receipt view and erasure confirmation from the owner's grant list", async () => {
    const p = await product();
    try {
      const controls = kitTokenOwnerControls(p.run, async () => ({}));
      assert.deepEqual(await controls.observeOwnerReceiptView?.("grt_1"), {
        stage: "receipt-reported",
        receiptAt: Date.parse("2026-01-05T00:00:00Z"),
        deletionDate: Date.parse("2026-02-01T00:00:00Z"),
      });
      assert.deepEqual(await controls.observeOwnerErasureConfirmation?.("grt_1"), { clientDutiesShown: true, remoteDeletionUnproven: true });
      assert.equal(await controls.observeOwnerReceiptView?.("grt_unknown"), null);
    } finally {
      await p.close();
    }
  });

  it("offers nothing the kit's routes do not carry", () => {
    const controls = kitTokenOwnerControls(runFor("http://127.0.0.1:1"), async () => ({}));
    assert.deepEqual(Object.keys(controls), []);
  });
});
