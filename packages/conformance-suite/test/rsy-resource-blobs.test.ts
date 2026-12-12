// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-18a (a blob is served only through a readable reference) and RS-12b (the subject identifier never
// reaches a client): what each case must refuse to credit.
//
// Protected risk: RS-18a passed a server whose blob URL any caller could fetch without a token, or that
// served the wrong bytes to the grant that reads the reference, because every leg presented a token and the
// positive leg checked only the status. RS-12b passed a server that disclosed the subject on a record
// detail, a stream's metadata or an error, because it scanned two surfaces for one literal key name.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { collapsedFamilyCase } from "./family-collapse.ts";
import type { Answer, Edit, Exchange } from "./fixtures/edit-proxy.ts";
import { startEditProxy } from "./fixtures/edit-proxy.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const byId = (id: string) => {
  const found = RESOURCE_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(found, id);
  return found;
};

const BLOB = /\/blobs\//u;
const RECORD_DETAIL = /\/streams\/[^/]+\/records\/[^/]+$/u;
const STREAM_METADATA = /\/streams\/[^/]+$/u;

async function judge(
  id: string,
  edit: Edit,
  adjust: (family: Awaited<ReturnType<typeof startResourceStandIn>>) => Record<string, unknown> = () => ({})
) {
  const peer = await startResourceStandIn();
  const proxy = await startEditProxy(new URL(peer.queryBase).origin, edit);
  try {
    const family = {
      ...peer,
      ...adjust(peer),
      queryBase: `${proxy.origin}/v1`,
      resource: proxy.origin,
    } as typeof peer;
    return await collapsedFamilyCase(byId(id), { families: { resources: family } });
  } finally {
    await proxy.close();
    await peer.close();
  }
}

/** A target that serves a blob to a caller with no bearer: the last bearer seen on a blob read stands in. */
function servesBlobsWithoutToken(): Edit {
  let bearer: string | undefined;
  return {
    forward: (exchange: Exchange) => {
      if (!BLOB.test(exchange.url.pathname)) {
        return exchange;
      }
      if (exchange.headers.authorization) {
        bearer = exchange.headers.authorization;
        return exchange;
      }
      return { ...exchange, headers: { ...exchange.headers, ...(bearer ? { authorization: bearer } : {}) } };
    },
  };
}

describe("RS-18a", () => {
  it("passes the conforming stand-in", async () => {
    const result = await judge("RS-18a", {});
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });

  it("fails a blob URL that any caller can fetch without a token", async () => {
    const result = await judge("RS-18a", servesBlobsWithoutToken());
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });

  it("fails the wrong bytes served to the grant that reads the reference", async () => {
    const wrong = (exchange: Exchange, answer: Answer): Answer =>
      BLOB.test(exchange.url.pathname) && answer.status === 200 ? { ...answer, body: "not the stored bytes" } : answer;
    const result = await judge("RS-18a", { edit: wrong });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });

  it("is not verified when the store names no witness bytes for the blob", async () => {
    const result = await judge("RS-18a", {}, (peer) => ({
      fixture: { ...peer.fixture, blobs: peer.fixture.blobs.map(({ bytes: _bytes, ...rest }) => rest) },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
  });

  it("fails an observed blob leak even when no witness bytes exist", async () => {
    const result = await judge("RS-18a", servesBlobsWithoutToken(), (peer) => ({
      fixture: { ...peer.fixture, blobs: peer.fixture.blobs.map(({ bytes: _bytes, ...rest }) => rest) },
    }));
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
});

/** Adds a member to every JSON object reply a path matches. */
function adds(match: (exchange: Exchange, answer: Answer) => boolean, member: Record<string, unknown>): Edit {
  return {
    edit: (exchange, answer) => {
      if (!match(exchange, answer)) {
        return answer;
      }
      const body = JSON.parse(answer.body) as Record<string, unknown>;
      return { ...answer, body: JSON.stringify({ ...body, ...member }) };
    },
  };
}

describe("RS-18a, a failure already observed", () => {
  it("is not discarded when a later grant cannot be issued", async () => {
    let issued = 0;
    const result = await judge("RS-18a", servesBlobsWithoutToken(), (peer) => ({
      grant: (streams: Parameters<typeof peer.grant>[0]) => {
        issued += 1;
        return issued > 1 ? Promise.reject(new Error("the second review failed")) : peer.grant(streams);
      },
    }));
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
});

describe("RS-12b, a failure already observed", () => {
  it("is not discarded when the record list is not served", async () => {
    const result = await judge("RS-12b", {
      edit: (exchange, answer) => {
        if (exchange.url.pathname.endsWith("/streams")) {
          return { ...answer, body: JSON.stringify({ ...JSON.parse(answer.body), owner_id: "subject-of-the-owner" }) };
        }
        return exchange.url.pathname.endsWith("/records") ? { ...answer, status: 500, body: "{}" } : answer;
      },
    });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
});

describe("RS-12b", () => {
  it("passes the conforming stand-in", async () => {
    const result = await judge("RS-12b", {});
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });

  const surfaces: readonly [string, (exchange: Exchange, answer: Answer) => boolean][] = [
    ["a record detail", ({ url }, answer) => RECORD_DETAIL.test(url.pathname) && answer.status === 200],
    [
      "a stream's metadata",
      ({ url }, answer) =>
        STREAM_METADATA.test(url.pathname) && !url.pathname.endsWith("/streams") && answer.status === 200,
    ],
    ["a record's not-found error", ({ url }, answer) => RECORD_DETAIL.test(url.pathname) && answer.status === 404],
  ];
  const keys = ["subject_id", "subjectId", "owner_id", "sub"];
  for (const [label, match] of surfaces) {
    for (const key of keys) {
      it(`fails a ${key} on ${label}`, async () => {
        const result = await judge("RS-12b", adds(match, { [key]: "subject-of-the-owner" }));
        assert.equal(result.outcome, "fail", JSON.stringify(result));
      });
    }
  }

  it("fails a subject nested under another member of the stream listing", async () => {
    const result = await judge(
      "RS-12b",
      adds(({ url }) => url.pathname.endsWith("/streams"), { meta: { owner: { ownerId: "subject-of-the-owner" } } })
    );
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
});
