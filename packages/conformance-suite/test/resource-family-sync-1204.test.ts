// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sync cases of the resources family: a missing resume token never hides what was seen, a control passes only on the body it should carry, and every tombstone is judged.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import type { Answer, Exchange } from "./fixtures/edit-proxy.ts";
import { bearer, beginsSync, behind, byId, json, parsed, rowsOf, sinceOf } from "./fixtures/resource-front.ts";

// ---- RS-21a

test("RS-21a does not pass when the first changes_since page serves no resume token, so the sync binding is never tried", async () => {
  await behind(
    {
      answer: (exchange) =>
        beginsSync(exchange)
          ? { status: 503, headers: { "content-type": "application/json" }, body: '{"error":{"code":"unavailable"}}' }
          : undefined,
    },
    async (family) => {
      const result = await runFamilyCase(byId("RS-21a"), { families: { resources: family } });
      assert.equal(result.outcome, "not-verified", JSON.stringify(result));
    }
  );
});

test("RS-21a still fails an observed binding failure when the sync branch cannot be tried", async () => {
  await behind(
    {
      answer: (exchange) =>
        beginsSync(exchange)
          ? { status: 503, headers: { "content-type": "application/json" }, body: '{"error":{"code":"unavailable"}}' }
          : undefined,
      forward: (exchange) => {
        const url = new URL(exchange.url);
        if (url.searchParams.has("cursor")) {
          url.searchParams.delete("fields");
        }
        return { ...exchange, url };
      },
    },
    async (family) => {
      const result = await runFamilyCase(byId("RS-21a"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

/**
 * Tracks the continuation the first reader was handed, so a test can name the one request that is the
 * same-context control: that token, that bearer, and no other change to the request.
 */
function continuations() {
  const issued: {
    sync?: { token: string; bearer: string | undefined };
    page?: { token: string; bearer: string | undefined };
  } = {};
  return {
    issued,
    learn(exchange: Exchange, answer: Answer) {
      const body = parsed(answer);
      if (beginsSync(exchange) && typeof body.next_changes_since === "string") {
        issued.sync ??= { token: body.next_changes_since, bearer: bearer(exchange) };
      }
      if (!(sinceOf(exchange) || exchange.url.searchParams.has("cursor")) && typeof body.next_cursor === "string") {
        issued.page ??= { token: body.next_cursor, bearer: bearer(exchange) };
      }
    },
    isSyncControl: (exchange: Exchange) =>
      issued.sync !== undefined &&
      sinceOf(exchange) === issued.sync.token &&
      bearer(exchange) === issued.sync.bearer &&
      !exchange.url.searchParams.has("fields") &&
      !exchange.url.searchParams.has("cursor"),
    isPageControl: (exchange: Exchange) =>
      issued.page !== undefined &&
      exchange.url.searchParams.get("cursor") === issued.page.token &&
      bearer(exchange) === issued.page.bearer &&
      !(exchange.url.searchParams.has("fields") || exchange.url.searchParams.has("order") || sinceOf(exchange)),
  };
}

test("RS-21a does not take an inert 200 for the same-context sync control", async () => {
  const seen = continuations();
  let controls = 0;
  await behind(
    {
      answer: (exchange) => {
        controls += seen.isSyncControl(exchange) ? 1 : 0;
        return seen.isSyncControl(exchange)
          ? { status: 200, headers: { "content-type": "text/html" }, body: "<html>ok</html>" }
          : undefined;
      },
      edit: (exchange, answer) => {
        seen.learn(exchange, answer);
        return answer;
      },
    },
    async (family) => {
      const result = await runFamilyCase(byId("RS-21a"), { families: { resources: family } });
      assert.equal(controls, 1);
      assert.equal(result.outcome, "not-verified", JSON.stringify(result));
    }
  );
});

test("RS-21a does not take a page cursor that repeats the first page for a continuation", async () => {
  const seen = continuations();
  let controls = 0;
  await behind(
    {
      forward: (exchange) => {
        if (!seen.isPageControl(exchange)) {
          return exchange;
        }
        controls += 1;
        const url = new URL(exchange.url);
        url.searchParams.delete("cursor");
        return { ...exchange, url };
      },
      edit: (exchange, answer) => {
        seen.learn(exchange, answer);
        return answer;
      },
    },
    async (family) => {
      const result = await runFamilyCase(byId("RS-21a"), { families: { resources: family } });
      assert.equal(controls, 1);
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

// ---- RS-20c beside RS-20d

/** Gives each client tombstone the owner-only `removal` member, and adds `extra` more such tombstones after it. */
const leaking = (answer: Answer, extra = 0): Answer => {
  const body = parsed(answer);
  const data = rowsOf(body).flatMap((row) =>
    row.deleted === true && !("removal" in row)
      ? [{ ...row, removal: "deleted" }, ...Array.from({ length: extra }, () => ({ ...row, removal: "deleted" }))]
      : [row]
  );
  return json(answer, { ...body, data });
};

/** A tombstone for the removed record that a client reads first, clean, with a leaking one after it. */
const cleanThenLeaking = (answer: Answer): Answer => {
  const body = parsed(answer);
  const rows = rowsOf(body);
  const gone = rows.find((row) => row.deleted === true);
  return gone ? json(answer, { ...body, data: [...rows, { ...gone, removal: "deleted" }] }) : answer;
};

const withoutOwner = ({ ownerToken: _owner, ...rest }: ResourcesFamily): ResourcesFamily => rest;

const clientSync = (peer: ResourcesFamily, exchange: Exchange) =>
  bearer(exchange) !== peer.ownerToken && sinceOf(exchange) !== null && sinceOf(exchange) !== "beginning";

const perRecord = async (family: ResourcesFamily) =>
  Object.fromEntries(
    (await runFamilyAssertions(byId("RS-20d"), { families: { resources: family } })).map((result) => [
      result.caseId.split("@")[1],
      result.outcome,
    ])
  );

test("a client tombstone that carries an owner-only member fails RS-20c when the family has no owner token", async () => {
  await behind(
    (peer) => ({ edit: (exchange, answer) => (clientSync(peer, exchange) ? leaking(answer) : answer) }),
    async (family) => {
      const results = await perRecord(withoutOwner(family));
      assert.deepEqual(results, { "RS-20d": "not-verified", "RS-20c": "fail" });
    }
  );
});

test("a clean first client tombstone does not hide a second one that carries an owner-only member", async () => {
  await behind(
    (peer) => ({ edit: (exchange, answer) => (clientSync(peer, exchange) ? cleanThenLeaking(answer) : answer) }),
    async (family) => {
      const results = await perRecord(family);
      assert.equal(results["RS-20c"], "fail", JSON.stringify(results));
    }
  );
});

test("the RS-20c case on its own needs no owner token to judge a client tombstone that carries an owner-only member", async () => {
  await behind(
    (peer) => ({ edit: (exchange, answer) => (clientSync(peer, exchange) ? leaking(answer) : answer) }),
    async (family) => {
      const result = await runFamilyCase(byId("RS-20c"), { families: { resources: withoutOwner(family) } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("RS-21b is not passed by sessions that served nothing, because an absent token is not an opaque one", async () => {
  await behind(
    {
      answer: (exchange) =>
        exchange.url.searchParams.has("changes_since") && !exchange.url.searchParams.has("expand[]")
          ? { status: 503, headers: { "content-type": "application/json" }, body: "{}" }
          : undefined,
    },
    async (family) => {
      const result = await runFamilyCase(byId("RS-21b"), { families: { resources: family } });
      assert.notEqual(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("RS-21b checks expand_limit as an independent sync parameter", async () => {
  await behind(
    {
      forward: (exchange) => {
        const url = new URL(exchange.url);
        if (beginsSync(exchange)) {
          url.searchParams.delete("expand_limit[folder]");
        }
        return { ...exchange, url };
      },
    },
    async (family) => {
      const result = await runFamilyCase(byId("RS-21b"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

test("RS-21b does not blame expansion behavior for a lost credential", async () => {
  await behind(
    {
      answer: (exchange) =>
        exchange.url.searchParams.has("expand[]")
          ? {
              status: 401,
              headers: { "content-type": "application/json" },
              body: '{"error":{"code":"invalid_token","type":"authentication_error"}}',
            }
          : undefined,
    },
    async (family) => {
      const result = await runFamilyCase(byId("RS-21b"), { families: { resources: family } });
      assert.equal(result.outcome, "not-verified", JSON.stringify(result));
    }
  );
});

test("RS-7b rejects a stale title in an otherwise complete resumed delta", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) => {
        if (!clientSync(peer, exchange)) {
          return answer;
        }
        const body = parsed(answer);
        const data = rowsOf(body).map((row) =>
          row.id === peer.fixture.cast.records.shared
            ? { ...row, data: { ...(row.data as Record<string, unknown>), title: "stale fixture title" } }
            : row
        );
        return json(answer, { ...body, data });
      },
    }),
    async (family) => {
      const result = await runFamilyCase(byId("RS-7b"), { families: { resources: family } });
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});
