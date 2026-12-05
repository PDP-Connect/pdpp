// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Blob negatives: a blob is served only through a readable reference.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { resourceFront } from "./fixtures/resource-front.ts";

const BLOB_TEXT = "PDPP resource blob\n";
const BLOB_PATH = /\/blobs\//u;

const byId = (id: string) => {
  const found = RESOURCE_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(found, id);
  return found;
};

async function judge(id: string, edit: Parameters<typeof resourceFront>[1]) {
  const peer = await startResourceStandIn();
  const front = await resourceFront(peer, edit);
  try {
    return await runFamilyCase(byId(id), { families: { resources: front.family } });
  } finally {
    await front.close();
    await peer.close();
  }
}

test("RS-18a passes on the clean stand-in", async () => {
  const result = await judge("RS-18a", {});
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

// ---- RS-18a: the blob is fetched with no token and served only the stored bytes.

test("RS-18a fails a blob URL that anyone can fetch without a token", async () => {
  const result = await judge("RS-18a", {
    request: (url, _method, authorization) =>
      BLOB_PATH.test(url.pathname) && authorization === ""
        ? new Response(BLOB_TEXT, { status: 200, headers: { "content-type": "application/octet-stream" } })
        : undefined,
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

for (const served of ["wrong bytes\n", ""]) {
  test(`RS-18a fails a full grant whose blob read returns 200 with ${served === "" ? "no" : "different"} bytes`, async () => {
    const result = await judge("RS-18a", {
      reply: (body, url) => (BLOB_PATH.test(url.pathname) && body === BLOB_TEXT ? served : body),
    });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
}

test("RS-18a keeps a recorded refusal failure when the fixture holds no bytes to compare", async () => {
  const peer = await startResourceStandIn();
  const front = await resourceFront(peer, {
    request: (url, _method, authorization) =>
      BLOB_PATH.test(url.pathname) && authorization === "" ? new Response(BLOB_TEXT, { status: 200 }) : undefined,
  });
  try {
    const blind = {
      ...front.family,
      fixture: { ...peer.fixture, blobs: peer.fixture.blobs.map(({ bytes: _bytes, ...rest }) => rest) },
    };
    const result = await runFamilyCase(byId("RS-18a"), { families: { resources: blind } });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  } finally {
    await front.close();
    await peer.close();
  }
});

test("RS-18a is not verified when the fixture holds no known bytes to compare", async () => {
  const peer = await startResourceStandIn();
  try {
    const blind = {
      ...peer,
      fixture: { ...peer.fixture, blobs: peer.fixture.blobs.map(({ bytes: _bytes, ...rest }) => rest) },
    };
    const result = await runFamilyCase(byId("RS-18a"), { families: { resources: blind } });
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  } finally {
    await peer.close();
  }
});

