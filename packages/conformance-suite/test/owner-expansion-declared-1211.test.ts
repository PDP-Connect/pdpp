// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner half of Core 2334 (8.L2334c): an owner single-record read expands a relation the owner's own metadata
// declares. A deployment that declares none is asked, through its declaration route, for one. The bundled stand-in
// serves the expansion itself, so these tests put a front in front of the stream the case reads that behaves as a deployment
// would once its declaration route has published one relation ("children") on that stream.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { ownerSingleExpansion } from "../src/tests/resource-family-access.ts";
import type { Answer, Exchange } from "./fixtures/edit-proxy.ts";
import { bearer, behind, json, parsed } from "./fixtures/resource-front.ts";

/** The owner half only: the client half of 8.L2334c needs a stream-withdrawal control the stand-in does not offer. */
const outcomeOf = (family: ResourcesFamily) => ownerSingleExpansion(family);

interface Front {
  /** Whether the deployment has published its relation. */
  published: boolean;
  /** How an owner read of the declared relation is answered. */
  expands: boolean;
}

const front = (state: Front) => (peer: ResourcesFamily) => ({
  edit: (exchange: Exchange, answer: Answer): Answer => {
    if (bearer(exchange) !== peer.ownerToken) {
      return answer;
    }
    // The stream the case reads: since ffb29b3faa the stand-in seeds an owner-expansion stream, else the primary one.
    const primary = peer.fixture.ownerQuery?.expansion?.stream ?? peer.fixture.cast.streams.primary;
    if (exchange.url.pathname.endsWith(`/streams/${primary}`)) {
      const body = parsed(answer);
      const query = (typeof body.query === "object" && body.query ? body.query : {}) as Record<string, unknown>;
      const { expand: _hidden, ...rest } = query;
      return json(answer, {
        ...body,
        query: state.published ? { ...rest, expand: [{ name: "children", default_limit: 10, max_limit: 20 }] } : rest,
      });
    }
    const relation = exchange.url.searchParams.get("expand[]");
    if (relation === null || !exchange.url.pathname.includes(`/streams/${primary}/records/`)) {
      return answer;
    }
    if (relation === "children" && state.published && state.expands) {
      return json({ ...answer, status: 200 }, { object: "record", id: "x", stream: primary, data: {}, expanded: { children: [] } });
    }
    return json(
      { ...answer, status: 400 },
      { error: { type: "invalid_request_error", code: "invalid_expand", message: "Relation is not declared as expandable." } }
    );
  },
});

test("8.L2334c's owner half is not passed for a deployment that declares no expansion and offers no way to publish one", async () => {
  await behind(front({ published: false, expands: true }), async (family) => {
    const result = await outcomeOf(family);
    assert.equal(result.outcome, "not-run", JSON.stringify(result));
  });
});

test("8.L2334c's owner half is read once the deployment's declaration route publishes an expandable relation", async () => {
  const state: Front = { published: false, expands: true };
  await behind(front(state), async (family) => {
    const result = await outcomeOf({
      ...family,
      declareExpansion: async () => {
        state.published = true;
        return { relation: "children" };
      },
    });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });
});

test("8.L2334c's owner half stays Not run when the declaration route refuses the relation", async () => {
  await behind(front({ published: false, expands: true }), async (family) => {
    const result = await outcomeOf({ ...family, declareExpansion: async () => null });
    assert.equal(result.outcome, "not-run", JSON.stringify(result));
  });
});

test("8.L2334c's owner half fails when an owner read of the declared relation is not expanded", async () => {
  const state: Front = { published: false, expands: false };
  await behind(front(state), async (family) => {
    const result = await outcomeOf({
      ...family,
      declareExpansion: async () => {
        state.published = true;
        return { relation: "children" };
      },
    });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
});
