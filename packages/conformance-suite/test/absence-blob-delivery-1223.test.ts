// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { decideAbsence, type ProbeWorld } from "../src/run/absence-3.ts";

const declaration = {
  roles: ["resource-server"],
  items: { "signed-blob-redirect": { answer: false, source: "repo:src/blobs.ts#L1" } },
};
const blobFetchUrl = "https://fixture.invalid/blob";
const blobMediaType = "application/octet-stream";
const readRepoFile = () => "direct delivery";

test("D10 distinguishes direct fixture bytes, actual redirects, and incomplete responses", async () => {
  const world = (status: number, headers: Record<string, string>, body: string): ProbeWorld => ({
    addresses: {},
    arrangement: { blobFetchUrl, blobMediaType },
    async send({ method, url }) {
      assert.equal(method, "GET");
      assert.equal(url, blobFetchUrl);
      return { status, headers, body };
    },
  });
  const direct = await decideAbsence(declaration, { world: world(200, { "content-type": blobMediaType }, "seeded bytes"), readRepoFile });
  assert.ok(direct.inapplicable.some(({ recordId }) => recordId === "RS-18e"));
  const redirect = await decideAbsence(declaration, { world: world(307, { Location: "https://media.fixture.invalid/redirect?fixture=hidden" }, ""), readRepoFile });
  assert.equal(redirect.contradictions.length, 1);
  assert.equal(redirect.inapplicable.length, 0);
  assert.doesNotMatch(JSON.stringify(redirect.rows), /fixture=hidden/u);
  const incomplete = await decideAbsence(declaration, { world: world(307, {}, ""), readRepoFile });
  assert.equal(incomplete.notRun.length, 1);
  assert.equal(incomplete.inapplicable.length, 0);
});
