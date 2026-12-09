// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Blob and subject-privacy negatives: a blob is served only through a readable reference, and a subject identifier
// reaches a client on no surface.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { collapsedFamilyCase } from "./family-collapse.ts";
import { resourceFront } from "./fixtures/resource-front.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const BLOB_TEXT = "PDPP resource blob\n";
const BLOB_PATH = /\/blobs\//u;
const LIST_PATH = /\/streams\/[^/]+\/records$/u;
const STREAM_PATH = /\/streams\/[^/]+$/u;

const byId = (id: string) => {
  const found = RESOURCE_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(found, id);
  return found;
};

async function judge(id: string, edit: Parameters<typeof resourceFront>[1]) {
  const peer = await startResourceStandIn();
  const front = await resourceFront(peer, edit);
  try {
    return await collapsedFamilyCase(byId(id), { families: { resources: front.family } });
  } finally {
    await front.close();
    await peer.close();
  }
}

const withMember = (body: string, member: Record<string, unknown>) =>
  JSON.stringify({ ...JSON.parse(body), ...member });

test("RS-18a and RS-12b pass on the clean stand-in", async () => {
  for (const id of ["RS-18a", "RS-12b"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one store at a time
    const result = await judge(id, {});
    assert.equal(result.outcome, "pass", `${id}: ${JSON.stringify(result)}`);
  }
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
    const result = await collapsedFamilyCase(byId("RS-18a"), { families: { resources: blind } });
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
    const result = await collapsedFamilyCase(byId("RS-18a"), { families: { resources: blind } });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  } finally {
    await peer.close();
  }
});

// ---- RS-12b: the subject identifier is absent from every client surface, under any key.

for (const [surface, path, member] of [
  ["a stream's metadata", STREAM_PATH, { subjectId: "subject-of-the-owner" }],
  ["the stream listing", /\/streams$/u, { owner_id: "subject-of-the-owner" }],
  ["a stream's metadata", STREAM_PATH, { sub: "subject-of-the-owner" }],
  ["a stream's metadata", STREAM_PATH, { subject_id: "subject-of-the-owner" }],
  ["the record list", LIST_PATH, { ownerId: "subject-of-the-owner" }],
] as const) {
  test(`RS-12b fails when ${surface} carries ${Object.keys(member)[0]}`, async () => {
    const result = await judge("RS-12b", {
      reply: (body, url) => (path.test(url.pathname) ? withMember(body, member) : body),
    });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
}

test("RS-12b does not read a record field called subject as a disclosure", async () => {
  const result = await judge("RS-12b", {
    reply: (body, url) => {
      if (!LIST_PATH.test(url.pathname)) {
        return body;
      }
      const page = JSON.parse(body) as { data: { data: Record<string, unknown> }[] };
      return JSON.stringify({
        ...page,
        data: page.data.map((row) => ({ ...row, data: { ...row.data, subject: "Re: lunch" } })),
      });
    },
  });
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("RS-12b keeps a recorded disclosure when the record list is not served", async () => {
  const result = await judge("RS-12b", {
    request: (url) =>
      LIST_PATH.test(url.pathname) ? Response.json({ error: "unavailable" }, { status: 503 }) : undefined,
    reply: (body, url) =>
      url.pathname.endsWith("/streams") ? withMember(body, { subject_id: "subject-of-the-owner" }) : body,
  });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

for (const [surface, path] of [["stream metadata", STREAM_PATH]] as const) {
  test(`RS-12b does not pass when the ${surface} was never served`, async () => {
    const result = await judge("RS-12b", {
      request: (url) =>
        path.test(url.pathname) ? Response.json({ error: "unavailable" }, { status: 503 }) : undefined,
    });
    assert.notEqual(result.outcome, "pass", JSON.stringify(result));
  });
}

for (const [label, status, body, expected] of [
  ["status-only refusal", 401, null, "fail"],
  ["transient control", 503, { error: { code: "unavailable" } }, "inconclusive"],
  ["wrong-shaped success", 200, { fallback: "not a blob" }, "fail"],
] as const) {
  test(`RS-18a reports ${expected} for a ${label}`, async () => {
    const result = await judge("RS-18a", {
      request: (url, _method, authorization) => {
        if (!BLOB_PATH.test(url.pathname) || authorization !== "") {
          return;
        }
        return body === null ? new Response(null, { status }) : Response.json(body, { status });
      },
    });
    assert.equal(result.outcome, expected);
  });
}
