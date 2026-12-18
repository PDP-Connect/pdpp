// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The AS-52 retrieval measurement a kit's `sourceAcceptance` route gives.
// Protected risk: the case ended "Requires the disposable OAuth/RAR selectionFixture with this observation hook"; a listener
// that cannot hear taken as proof of no retrieval; or a retrieval or an acceptance the product made going unseen.

import assert from "node:assert/strict";
import { connect } from "node:net";
import { describe, it } from "node:test";
import { createRetrievalCanary } from "../src/harness/seed/retrieval-canary.ts";

describe("the retrieval canary", () => {
  it("hears its own control once, hears no retrieval, and reports the source unaccepted when the product answers 404", async () => {
    const canary = createRetrievalCanary(async () => false);
    try {
      const named = await canary.source();
      assert.match(named, /^https:\/\/127\.0\.0\.1:\d+\/source\/named-by-request-only$/u);
      assert.deepEqual(await canary.activity(), { accepted: [], retrievals: [], listener: { controlHits: 1 } });
    } finally {
      await canary.close();
    }
  });

  it("sees a connection the product made to the named authority, and an authority the product accepted (broken twin)", async () => {
    let accepts = false;
    const canary = createRetrievalCanary(async () => accepts);
    try {
      const named = new URL(await canary.source());
      const before = await canary.activity();
      assert.deepEqual(before.retrievals, []);
      await new Promise<void>((resolve) => {
        const socket = connect({ host: named.hostname, port: Number(named.port) }, () => {
          socket.destroy();
          resolve();
        });
      });
      accepts = true;
      await new Promise((resolve) => setTimeout(resolve, 100));
      const after = await canary.activity();
      assert.equal(after.retrievals.length, 1);
      assert.deepEqual(after.accepted, [named.href]);
      assert.equal(after.listener?.controlHits, 1);
    } finally {
      await canary.close();
    }
  });
});
