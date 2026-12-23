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
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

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
      const [result] = await runFamilyAssertions(byId("RS-21a"), { families: { resources: family } });
      assert.equal(legacyOutcomeName(result?.outcome), "not-verified", JSON.stringify(result));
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
      const [result] = await runFamilyAssertions(byId("RS-21a"), { families: { resources: family } });
      assert.equal(result?.outcome, "fail", JSON.stringify(result));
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
      const [result] = await runFamilyAssertions(byId("RS-21a"), { families: { resources: family } });
      assert.equal(controls, 1);
      assert.equal(legacyOutcomeName(result?.outcome), "not-verified", JSON.stringify(result));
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
      const [result] = await runFamilyAssertions(byId("RS-21a"), { families: { resources: family } });
      assert.equal(controls, 1);
      assert.equal(legacyOutcomeName(result?.outcome), "not-verified", JSON.stringify(result));
      const outcomes = await runFamilyAssertions(byId("RS-21a"), { families: { resources: family } });
      assert.equal(outcomes.find(({ caseId }) => caseId.endsWith("@8.L2253a"))?.outcome, "pass");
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

test("a deleted record in a resumed delta must be a tombstone", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) =>
        clientSync(peer, exchange)
          ? json(answer, {
              ...parsed(answer),
              data: rowsOf(parsed(answer)).map((row) =>
                row.deleted === true ? { ...row, deleted: false, data: { title: "deleted" } } : row
              ),
            })
          : answer,
    }),
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-7b"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2226a"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2251a"))?.outcome, "pass");
    }
  );
});

test("the terminal-page check requires a nonempty checkpoint", async () => {
  await behind(
    {
      edit: (exchange, answer) => {
        const body = parsed(answer);
        return beginsSync(exchange) && body.has_more === false
          ? json(answer, { ...body, next_changes_since: "" })
          : answer;
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-8"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@4.4-14"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@4.4-15"))?.outcome, "pass");
    }
  );
});

test("an unavailable opening sync page leaves the delta checks unverified", async () => {
  await behind(
    {
      edit: (exchange, answer) => (beginsSync(exchange) ? { ...answer, status: 503, body: "{}" } : answer),
    },
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-7b"), { families: { resources: family } });
      assert.deepEqual(new Set(results.map(({ outcome }) => outcome)), new Set(["inconclusive"]));
    }
  );
});

/** The RS-20c record of the tombstone case, which states its records apart. */
async function rs20c(family: ResourcesFamily) {
  const results = await runFamilyAssertions(byId("RS-20c"), { families: { resources: family } });
  const result = results.find(({ caseId }) => caseId.endsWith("@RS-20c"));
  assert.ok(result, JSON.stringify(results));
  return result;
}

test("the client tombstone case needs no checkpoint from the owner", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) =>
        beginsSync(exchange) && bearer(exchange) === peer.ownerToken ? { ...answer, status: 503, body: "{}" } : answer,
    }),
    async (family) => {
      const result = await rs20c(family);
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  );
});

test("RS-20c rejects a tombstone with the right key but the wrong instance", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) =>
        clientSync(peer, exchange)
          ? json(answer, {
              ...parsed(answer),
              data: rowsOf(parsed(answer)).map((row) =>
                row.deleted === true ? { ...row, instance_id: peer.fixture.cast.instances.second } : row
              ),
            })
          : answer,
    }),
    async (family) => {
      const result = await rs20c(family);
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    }
  );
});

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
      assert.deepEqual(results, { "RS-20d": "not-run", "RS-20c": "fail" });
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
      const result = await rs20c(withoutOwner(family));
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

test("an owner tombstone must name the same instance as the owner's original record", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) => {
        if (bearer(exchange) !== peer.ownerToken || !sinceOf(exchange) || beginsSync(exchange)) {
          return answer;
        }
        const page = parsed(answer);
        return json(answer, {
          ...page,
          data: rowsOf(page).map((row) =>
            row.deleted === true ? { ...row, instance_id: "another-instance", data: {} } : row
          ),
        });
      },
    }),
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-20d"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-20d"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-20c"))?.outcome, "pass");
    }
  );
});

test("a terminal sync checkpoint must work when the client starts its next session", async () => {
  await behind(
    {
      edit: (exchange, answer) => {
        const page = parsed(answer);
        return beginsSync(exchange) && typeof page.next_changes_since === "string"
          ? json(answer, { ...page, next_changes_since: "unissued-checkpoint" })
          : answer;
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-8"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-8"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@4.4-14"))?.outcome, "pass");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@4.4-15"))?.outcome, "pass");
    }
  );
});

test("readable token offsets fail the opacity row without deciding session order", async () => {
  await behind(
    {
      edit: (exchange, answer) => {
        const page = parsed(answer);
        return beginsSync(exchange) && typeof page.next_changes_since === "string"
          ? json(answer, { ...page, next_changes_since: "offset=42" })
          : answer;
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-21b"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@4.4-1"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-21b"))?.outcome, "pass");
    }
  );
});

// Core 2247 asks for `invalid_cursor` and names no type; Core 2402 to 2403 make a wrong type opaque. RS-6 judges the type.
test("a changed cursor context is judged on its invalid_cursor code, not on a type", async () => {
  await behind(
    {
      edit: (exchange, answer) => {
        if (!exchange.url.searchParams.has("order") || answer.status !== 400) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, { ...body, error: { ...(body.error as object), type: "permission_error" } });
      },
    },
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-21a"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2247e"))?.outcome, "pass");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2253a"))?.outcome, "pass");
    }
  );
});

test("an owner departure from a range must produce a left_query tombstone with no deletion times", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) => {
        if (
          bearer(exchange) !== peer.ownerToken ||
          !exchange.url.searchParams.has("filter[created_at][gte]") ||
          !sinceOf(exchange) ||
          beginsSync(exchange)
        ) {
          return answer;
        }
        const body = parsed(answer);
        return json(answer, {
          ...body,
          data: rowsOf(body).map((row) =>
            row.deleted === true ? { ...row, deleted_at: "2026-01-01T00:00:00Z" } : row
          ),
        });
      },
    }),
    async (family) => {
      const result = await perRecord(family);
      assert.equal(result["RS-20d"], "fail");
      assert.equal(result["RS-20c"], "pass");
    }
  );
});

test("a cursor from the primary stream must be refused on another stream of the same grant", async () => {
  let attempted = 0;
  await behind(
    (peer) => ({
      forward: (exchange) => {
        const url = new URL(exchange.url);
        const { primary, related } = peer.fixture.cast.streams;
        if (url.pathname.endsWith(`/streams/${related}/records`) && url.searchParams.has("cursor")) {
          attempted += 1;
          url.pathname = url.pathname.replace(`/streams/${related}/records`, `/streams/${primary}/records`);
        }
        return { ...exchange, url };
      },
    }),
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-21a"), { families: { resources: family } });
      assert.equal(attempted, 1);
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2247e"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@8.L2253a"))?.outcome, "pass");
    }
  );
});

test("a malformed session page fails the checkpoint probe after a proved grant", async () => {
  await behind(
    {
      edit: (exchange, answer) =>
        beginsSync(exchange) && parsed(answer).has_more === false ? json(answer, {}) : answer,
    },
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-8"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-8"))?.outcome, "fail");
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@4.4-15"))?.outcome, "pass");
    }
  );
});

test("an owner stream that declares no range filter keeps the deletion tombstone as an observed pass and leaves the rest to a statement", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) =>
        bearer(exchange) === peer.ownerToken && exchange.url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`)
          ? json(answer, { ...parsed(answer), query: {} })
          : answer,
    }),
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-20d"), { families: { resources: family } });
      const owner = results.find(({ caseId }) => caseId.endsWith("@RS-20d"));
      assert.equal(owner?.outcome, "not-run", JSON.stringify(owner));
      assert.equal(owner && "observedPass" in owner && owner.observedPass, true, JSON.stringify(owner));
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-20c"))?.outcome, "pass");
    }
  );
});

test("an owner stream that declares no range filter still fails the owner tombstone when it is malformed", async () => {
  await behind(
    (peer) => ({
      edit: (exchange, answer) => {
        if (bearer(exchange) === peer.ownerToken && exchange.url.pathname.endsWith(`/streams/${peer.fixture.cast.streams.primary}`)) {
          return json(answer, { ...parsed(answer), query: {} });
        }
        if (bearer(exchange) !== peer.ownerToken || !sinceOf(exchange) || beginsSync(exchange)) {
          return answer;
        }
        const page = parsed(answer);
        return json(answer, {
          ...page,
          data: rowsOf(page).map((row) => (row.deleted === true ? { ...row, removal: "left_query" } : row)),
        });
      },
    }),
    async (family) => {
      const results = await runFamilyAssertions(byId("RS-20d"), { families: { resources: family } });
      assert.equal(results.find(({ caseId }) => caseId.endsWith("@RS-20d"))?.outcome, "fail");
    }
  );
});

// ---- a product that refuses `order` on a changes_since session (Core 2220 makes `desc` the default and names no refusal)

const refusesOrderOnSession = {
  answer: (exchange: Exchange) =>
    exchange.url.searchParams.has("changes_since") && exchange.url.searchParams.has("order")
      ? {
          status: 400,
          headers: { "content-type": "application/json" },
          body: '{"error":{"code":"invalid_request","type":"invalid_request_error","message":"order is not supported with changes_since"}}',
        }
      : undefined,
};

test("a product that refuses order on a session still has its sync horizon records decided, and the refusal is judged once", async () => {
  await behind(refusesOrderOnSession, async (family) => {
    const horizon = await runFamilyAssertions(byId("8.L2255a"), { families: { resources: family } });
    for (const id of ["8.L2255a", "8.12-17", "8.L2255d", "8.L2255e", "8.L2255f"]) {
      const outcome = horizon.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
      assert.ok(outcome === "pass" || outcome === "fail", `${id} was decided: ${String(outcome)}`);
    }
    const shape = await runFamilyAssertions(byId("RS-21b"), { families: { resources: family } });
    assert.equal(shape.find(({ caseId }) => caseId.endsWith("@RS-21b"))?.outcome, "fail");
  });
});

// ---- 8.12-27 asks the relation the fixture declares expandable

test("8.12-27 asks to expand the relation the fixture declares, not a name no declaration holds", async () => {
  const asked: string[] = [];
  const watcher = {
    answer: (exchange: Exchange) => {
      for (const [name] of exchange.url.searchParams) {
        if (name.startsWith("expand")) asked.push(name);
      }
      return undefined;
    },
  };
  await behind(watcher, async (family) => {
    const primary = family.fixture.cast.streams.primary;
    const declaring: ResourcesFamily = {
      ...family,
      fixture: {
        ...family.fixture,
        streams: family.fixture.streams.map((stream) =>
          stream.name === primary
            ? { ...stream, expectedOwnerMetadata: { query: { expand: [{ name: "folders" }] }, relationships: [], views: [] } }
            : stream
        ),
      },
    };
    await runFamilyAssertions(byId("RS-21b"), { families: { resources: declaring } });
  });
  assert.ok(asked.includes("expand[]") && asked.includes("expand_limit[folders]"), asked.join(","));
  assert.ok(!asked.includes("expand_limit[folder]"), asked.join(","));
});
