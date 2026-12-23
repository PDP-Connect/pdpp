// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-12b judges that the subject identifier never reaches a client. A surface
// that answered 200 with an empty or undecodable body, or an envelope for the
// wrong record or stream, shows nothing to disclose: it is not a clean
// observation, so the case cannot pass on it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import type { Answer, Edit, Exchange } from "./fixtures/edit-proxy.ts";
import { startEditProxy } from "./fixtures/edit-proxy.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const RECORD_DETAIL = /\/streams\/[^/]+\/records\/[^/]+$/u;
const STREAM_METADATA = /\/streams\/[^/]+$/u;
const STREAM_LISTING = /\/streams$/u;
const RECORD_LISTING = /\/streams\/[^/]+\/records$/u;

const found = RESOURCE_CASES.find(({ requirements }) => requirements[0]?.id === "RS-12b");

async function judge(edit: Edit) {
  assert.ok(found);
  const peer = await startResourceStandIn();
  const proxy = await startEditProxy(new URL(peer.queryBase).origin, edit);
  try {
    const family = { ...peer, queryBase: `${proxy.origin}/v1`, resource: proxy.origin } as typeof peer;
    return await runFamilyCase(found, { families: { resources: family } });
  } finally {
    await proxy.close();
    await peer.close();
  }
}

const replacing = (match: (exchange: Exchange, answer: Answer) => boolean, body: string, status?: number): Edit => ({
  edit: (exchange, answer) => (match(exchange, answer) ? { ...answer, body, status: status ?? answer.status } : answer),
});

describe("RS-12b needs decoded envelopes for the surfaces it calls clean", () => {
  it("passes the conforming stand-in", async () => {
    const result = await judge({});
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });

  const hollow: readonly [string, (exchange: Exchange, answer: Answer) => boolean, string][] = [
    [
      "a record detail that is an empty object",
      ({ url }, a) => RECORD_DETAIL.test(url.pathname) && a.status === 200,
      "{}",
    ],
    ["a record detail with no body", ({ url }, a) => RECORD_DETAIL.test(url.pathname) && a.status === 200, ""],
    [
      "a record detail for another record",
      ({ url }, a) => RECORD_DETAIL.test(url.pathname) && a.status === 200,
      JSON.stringify({ object: "record", id: "other", data: { id: "other" } }),
    ],
    [
      "a stream's metadata that is an empty object",
      ({ url }, a) => STREAM_METADATA.test(url.pathname) && !STREAM_LISTING.test(url.pathname) && a.status === 200,
      "{}",
    ],
    [
      "a stream's metadata that is not JSON",
      ({ url }, a) => STREAM_METADATA.test(url.pathname) && !STREAM_LISTING.test(url.pathname) && a.status === 200,
      "not json",
    ],
    [
      "a stream listing that is an empty object",
      ({ url }, a) => STREAM_LISTING.test(url.pathname) && a.status === 200,
      "{}",
    ],
    ["a not-found refusal with no body", ({ url }, a) => RECORD_DETAIL.test(url.pathname) && a.status === 404, ""],
  ];
  for (const [label, match, body] of hollow) {
    it(`is not verified on ${label}`, async () => {
      const result = await judge(replacing(match, body));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", JSON.stringify(result));
    });
  }

  it("still fails a disclosure seen on a surface before the hollow one", async () => {
    const result = await judge({
      edit: (exchange, answer) => {
        if (STREAM_LISTING.test(exchange.url.pathname)) {
          return {
            ...answer,
            body: JSON.stringify({ ...JSON.parse(answer.body), subject_id: "subject-of-the-owner" }),
          };
        }
        return RECORD_DETAIL.test(exchange.url.pathname) && answer.status === 200 ? { ...answer, body: "{}" } : answer;
      },
    });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });

  it("does not treat a granted field value containing the text subject_id as a subject disclosure", async () => {
    const result = await judge({
      edit: (exchange, answer) => {
        if (!RECORD_LISTING.test(exchange.url.pathname) || answer.status !== 200) {
          return answer;
        }
        const body = JSON.parse(answer.body) as { data?: { data?: Record<string, unknown> }[] };
        const first = body.data?.[0]?.data;
        if (first && Object.hasOwn(first, "title")) {
          first.title = "subject_id";
        }
        return { ...answer, body: JSON.stringify(body) };
      },
    });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });
});
