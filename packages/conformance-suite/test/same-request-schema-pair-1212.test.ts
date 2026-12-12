// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 4.7-18 is decided by the same request under two current schemas, never by two differently named requests.

import assert from "node:assert/strict";
import { test } from "node:test";
import { MIXED_INVENTED_FIELD } from "../src/harness/families/resources.ts";
import { startEditProxy } from "./fixtures/edit-proxy.ts";
import { behind, byId, json, parsed } from "./fixtures/resource-front.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

type Edit = Parameters<typeof startEditProxy>[1];
type Family = Parameters<Parameters<typeof behind>[1]>[0];

/** The failure probe is its own target; route it through the same edit as the ordinary reads. */
const outcomes = async (edit: Edit) => {
  let found: Record<string, string> = {};
  await behind(edit, async (family) => {
    const open = family.openFailureProbe;
    assert.ok(open);
    const proxied: typeof family = {
      ...family,
      openFailureProbe: async (kind) => {
        const probe = await open(kind);
        const front = await startEditProxy(probe.queryBase, edit);
        return {
          ...probe,
          queryBase: `${front.origin}/v1`,
          resource: front.origin,
          close: async () => {
            await front.close();
            await probe.close();
          },
        };
      },
    };
    const results = await runLegacyFamilyAssertions(byId("RS-32a"), { families: { resources: proxied } });
    found = Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@")[1] ?? caseId, outcome]));
  });
  return found;
};

test("the clean stand-in passes 4.7-18 on the same request under two current schemas", async () => {
  const found = await outcomes({ edit: (_exchange, response) => response });
  assert.equal(found["4.7-18"], "pass");
  assert.equal(found["RS-32a"], "pass");
});

test("a refusal that changes once the denied field is declared fails 4.7-18 only", async () => {
  let seen = 0;
  const found = await outcomes({
    edit: (exchange, response) => {
      if (response.status !== 403 || !exchange.url.searchParams.get("fields")?.includes(MIXED_INVENTED_FIELD)) {
        return response;
      }
      seen += 1;
      return seen === 1 ? response : json(response, { ...parsed(response), schema_hint: "declared" });
    },
  });
  assert.equal(found["4.7-18"], "fail");
  assert.equal(found["RS-32a"], "pass");
});

/** The fallback path: the probe has no field setter, so the case withdraws and restores the whole stream declaration. */
const withdrawOutcomes = async (
  edit: Edit,
  withdraw: (
    real: NonNullable<Family["withdrawStream"]>,
    stream: string,
    withdrawn: boolean
  ) => Promise<readonly string[] | null>
) => {
  let found: Record<string, string> = {};
  await behind(edit, async (family) => {
    const open = family.openFailureProbe;
    const real = family.withdrawStream;
    assert.ok(open && real);
    const proxied: Family = {
      ...family,
      openFailureProbe: async (kind) => {
        const { setLookupField: _unused, ...probe } = await open(kind);
        return probe;
      },
      withdrawStream: (stream, withdrawn) => withdraw(real, stream, withdrawn),
    };
    const results = await runLegacyFamilyAssertions(byId("RS-32a"), { families: { resources: proxied } });
    found = Object.fromEntries(results.map(({ caseId, outcome }) => [caseId.split("@")[1] ?? caseId, outcome]));
  });
  return found;
};

const unedited: Edit = { edit: (_exchange, response) => response };

test("without a field setter, the whole-stream withdrawal decides 4.7-18 only when the reply is unchanged and restored", async () => {
  // The stand-in answers a request on a withdrawn stream differently, so a front replays the declared-stream refusal to
  // model a product whose reply does not change.
  let withdrawnNow = false;
  let declaredReply: Parameters<typeof json>[0] | undefined;
  const replaying: Edit = {
    edit: (exchange, response) => {
      if (exchange.url.searchParams.get("fields") !== "title,body") {
        return response;
      }
      if (!withdrawnNow) {
        declaredReply = response;
        return response;
      }
      return declaredReply ?? response;
    },
  };
  const tracked =
    (
      calls: boolean[],
      restore: (real: NonNullable<Family["withdrawStream"]>, stream: string) => Promise<readonly string[] | null>
    ) =>
    async (real: NonNullable<Family["withdrawStream"]>, stream: string, withdrawn: boolean) => {
      calls.push(withdrawn);
      const answer = withdrawn ? await real(stream, true) : await restore(real, stream);
      withdrawnNow = withdrawn;
      return answer;
    };
  const calls: boolean[] = [];
  const clean = await withdrawOutcomes(
    replaying,
    tracked(calls, (real, stream) => real(stream, false))
  );
  assert.deepEqual(calls, [true, false]);
  assert.equal(clean["4.7-18"], "pass");

  // A restore the product does not confirm leaves the fixture unknown, so the pair does not pass.
  const unconfirmed: boolean[] = [];
  const unrestored = await withdrawOutcomes(
    replaying,
    tracked(unconfirmed, async (real, stream) => {
      await real(stream, false);
      return null;
    })
  );
  assert.deepEqual(unconfirmed, [true, false]);
  assert.equal(unrestored["4.7-18"], "not-verified");

  // A withdrawal that changes the declaration and then throws is still restored.
  const restoredAfterThrow: boolean[] = [];
  await withdrawOutcomes(unedited, async (real, stream, withdrawn) => {
    restoredAfterThrow.push(withdrawn);
    const answer = await real(stream, withdrawn);
    if (withdrawn) {
      throw new Error("withdrawal answered badly after changing the declaration");
    }
    return answer;
  });
  assert.deepEqual(restoredAfterThrow, [true, false]);
});

test("a reply that changes once the whole stream is withdrawn is not attributed to the denied name", async () => {
  // The stand-in answers a request on a withdrawn stream differently; that is not a fail of 4.7-18.
  const found = await withdrawOutcomes(unedited, (real, stream, withdrawn) => real(stream, withdrawn));
  assert.equal(found["4.7-18"], "not-verified");
});

test("a failed refusal sample decides RS-32a and leaves the unmeasured 4.7-18 pair not run", async () => {
  const found = await outcomes({
    edit: (exchange, response) =>
      response.status === 403 && exchange.url.searchParams.get("fields") === "title,zzzzzz"
        ? json(response, { ...parsed(response), error: { ...(parsed(response).error as object), param: "other" } })
        : response,
  });
  assert.equal(found["RS-32a"], "fail");
  assert.equal(found["4.7-18"], "not-verified");
});
