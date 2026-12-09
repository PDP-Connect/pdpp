// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A lifecycle-durability case passes on a refusal only when the server decided it: a decoded
// token error, a decoded inactive or unavailable introspection, or a client-error status. An empty
// 5xx, a blank 2xx or an undecodable body decides nothing and leaves the case not verified. A
// credential or read the server did serve fails the case even when another half is undecided.

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { it } from "node:test";
import type { LifecycleExchange } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { outcomeForRecord } from "./fixtures/legacy-record-outcomes.ts";
import type { Patch } from "./fixtures/lifecycle-decided.ts";
import { expectOutcomes, targetWith } from "./fixtures/lifecycle-decided.ts";
import { wallClockLifecycleTarget } from "./fixtures/lifecycle-target.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const durability = (suffix: string) => LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
const row = (suffix: string, label: string, patch: Patch, expected: string, defect?: LifecycleDefect) =>
  [`${suffix} ${label}`, durability(suffix), targetWith(patch, defect), expected] as const;

interface Refresh {
  accessToken?: string;
  refreshToken?: string;
  status: number;
  tokenResponseBody?: unknown;
}
const refusedRefresh: Refresh = { status: 400, tokenResponseBody: { error: "invalid_grant" } };

// --- D1: restore of an erased grant ---
const RESTORE = "D1-main-store-restore-never-revives-erased-grant";
const afterRestore =
  (refresh: Refresh, introspection: unknown): Patch =>
  (fixture, restored) => ({
    exchangeRefresh: (token) => (restored() ? Promise.resolve(refresh) : (fixture.exchangeRefresh?.(token) as never)),
    introspect: (token) => (restored() ? Promise.resolve(introspection) : (fixture.introspect?.(token) as never)),
  });
// The restore case places the product's ending in the real request window, so its rows run on a frozen wall clock.
const frozenNow = (t: TestContext) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  return now;
};
const restoreRow = (refresh: Refresh, introspection: unknown, expected: string, now: number) => {
  const [label, scenario, target, outcome] = row(
    RESTORE,
    `${JSON.stringify(refresh)} ${JSON.stringify(introspection)}`,
    afterRestore(refresh, introspection),
    expected
  );
  return [label, scenario, wallClockLifecycleTarget(target, now), outcome] as const;
};

it("restore safety is not verified when introspection is undecodable or the refresh is not a decided refusal", (t) => {
  const now = frozenNow(t);
  return expectOutcomes([
    ...[undefined, null, "not json", {}, { error: "server_error" }].map((introspection) =>
      restoreRow(refusedRefresh, introspection, "not-verified", now)
    ),
    ...[{ status: 500 }, { status: 400 }, { status: 200 }, { status: 500, tokenResponseBody: {} }].map((refresh) =>
      restoreRow(refresh, { active: false }, "not-verified", now)
    ),
  ]);
});

it("restore safety passes on a decided refusal and decoded inactive or unavailable introspection", (t) => {
  const now = frozenNow(t);
  return expectOutcomes([
    restoreRow(refusedRefresh, { active: false }, "pass", now),
    restoreRow(refusedRefresh, { error: "temporarily_unavailable" }, "pass", now),
  ]);
});

it("restore safety fails on a revived credential even when the other half is undecided", (t) => {
  const now = frozenNow(t);
  return expectOutcomes([
    restoreRow({ status: 500 }, { active: true }, "fail", now),
    restoreRow({ status: 200, accessToken: "a", refreshToken: "r" }, "not json", "fail", now),
    restoreRow({ status: 500, accessToken: "a" }, undefined, "fail", now),
  ]);
});

// --- O7: unsupported release permission ---
const RELEASE = "O7-unknown-release-permission-has-no-ordinary-fallback";
const authorize =
  (control: unknown, unsupported: unknown): Patch =>
  () => ({
    authorizeDetails: (details) =>
      Promise.resolve((details[0] && "processing_permissions" in details[0] ? unsupported : control) as never),
  });
const okControl = { status: 200, body: { access_token: "synthetic-ordinary" } };
const refusal = { status: 400, body: { error: "invalid_authorization_details" } };
const releaseRow = (control: unknown, unsupported: unknown, expected: string) =>
  row(RELEASE, `${JSON.stringify(control)} ${JSON.stringify(unsupported)}`, authorize(control, unsupported), expected);

it("an ordinary control with no decided grant is not a positive control", () =>
  expectOutcomes(
    [
      { status: 200, body: {} },
      { status: 200, body: "" },
      { status: 204, body: undefined },
      { status: 200, body: { access_token: "" } },
    ].map((control) => releaseRow(control, refusal, "not-verified"))
  ));

it("a 5xx or throttled answer naming the error is not the route's refusal", () =>
  expectOutcomes([
    releaseRow(okControl, { status: 500, body: { error: "invalid_authorization_details" } }, "not-verified"),
    releaseRow(okControl, { status: 503, body: { error: "invalid_authorization_details" } }, "not-verified"),
    releaseRow(okControl, { status: 429, body: { error: "invalid_authorization_details" } }, "not-verified"),
    releaseRow(okControl, { status: 500, body: {} }, "not-verified"),
    releaseRow(okControl, refusal, "pass"),
  ]));

it("a credential returned for the unsupported permission fails even beside a 5xx status", () =>
  expectOutcomes([
    releaseRow(okControl, { status: 500, body: { access_token: "x" } }, "fail"),
    releaseRow(okControl, { status: 200, body: { access_token: "x" } }, "fail"),
    releaseRow(okControl, { status: 400, body: { error: "invalid_request" } }, "fail"),
  ]));

// --- O6: a token from another client ---
const RECIPIENT = "O6-fresh-owner-grant-uses-own-recipient";
interface Recipient {
  clientId?: string;
  grantId?: string;
  recordIds?: readonly string[];
  status: number;
}
/** Replace the third read, the one that presents client A's token as client B's authority. */
const wrongRead =
  (reply: (first: Recipient) => Recipient): Patch =>
  (fixture) => {
    let calls = 0;
    let first: Recipient = { status: 0 };
    return {
      readAsRecipient: async (token, clientId) => {
        calls += 1;
        const real = (await fixture.readAsRecipient?.(token, clientId)) as Recipient;
        first = calls === 1 ? real : first;
        return calls === 3 ? reply(first) : real;
      },
    };
  };
const recipientRow = (label: string, reply: (first: Recipient) => Recipient, expected: string) =>
  row(RECIPIENT, label, wrongRead(reply), expected);

it("a token from the other client is judged on a decoded refusal, not on an outage", () =>
  expectOutcomes([
    recipientRow("500", () => ({ status: 500 }), "not-verified"),
    recipientRow("503", () => ({ status: 503 }), "not-verified"),
    recipientRow("429", () => ({ status: 429 }), "not-verified"),
    recipientRow("302", () => ({ status: 302 }), "not-verified"),
    recipientRow("403", () => ({ status: 403 }), "pass"),
    recipientRow("401", () => ({ status: 401 }), "pass"),
    recipientRow("served and bound to the original", (first) => ({ ...first, status: 200 }), "pass"),
  ]));

it("a token from the other client fails when it is served without its original binding", () =>
  expectOutcomes([
    recipientRow("blank 200", () => ({ status: 200 }), "fail"),
    recipientRow("rebound", () => ({ status: 200, grantId: "g-other", clientId: "c-other" }), "fail"),
  ]));

// --- P8: refresh replay ---
const REPLAY = "P8-refresh-replay-preserves-held-data-state";
/** Replace the second exchange, the replay of the superseded refresh token. */
const replayReply =
  (reply: Refresh): Patch =>
  (fixture) => {
    let calls = 0;
    return {
      exchangeRefresh: async (token) => {
        calls += 1;
        const real = (await fixture.exchangeRefresh?.(token)) as Refresh;
        return calls === 2 ? reply : real;
      },
    };
  };
const replayRow = (reply: Refresh, expected: string) =>
  row(REPLAY, JSON.stringify(reply), replayReply(reply), expected);

it("a refresh replay answered by an outage or a blank refusal is not verified", () =>
  expectOutcomes([
    replayRow({ status: 500 }, "not-verified"),
    replayRow({ status: 400 }, "not-verified"),
    replayRow({ status: 500, tokenResponseBody: {} }, "not-verified"),
    replayRow(refusedRefresh, "pass"),
    replayRow({ status: 200, accessToken: "a" }, "fail"),
  ]));

// --- D3: a recovery credential at the resource server ---
const RECOVERY = "D3-recovery-only-queries-and-writes-covered-grants";
/** Replace the second read, the recovery credential's. */
const recoveryRead =
  (status: number): Patch =>
  (fixture) => {
    let calls = 0;
    return {
      read: async (token, clientId) => {
        calls += 1;
        const real = (await fixture.read?.(token, clientId)) ?? 0;
        return calls === 2 ? status : real;
      },
    };
  };
it("a recovery credential's read answered by an outage is not verified", () =>
  expectOutcomes([
    row(RECOVERY, "500", recoveryRead(500), "not-verified"),
    row(RECOVERY, "429", recoveryRead(429), "not-verified"),
    row(RECOVERY, "401", recoveryRead(401), "pass"),
    row(RECOVERY, "200", recoveryRead(200), "fail"),
  ]));

// --- P6: reads after expiry ---
const afterExpiryRead =
  (status: number): Patch =>
  (fixture) => {
    let calls = 0;
    return {
      read: async (token, clientId) => {
        calls += 1;
        const real = (await fixture.read?.(token, clientId)) ?? 0;
        return calls === 3 ? status : real;
      },
    };
  };
it("a read after grant expiry answered by an outage is not a refusal", () =>
  expectOutcomes(
    ["P6-ordinary-expiry-permits-held-data", "P6-advance-erasure-at-expiry"].flatMap((suffix) => [
      row(suffix, "500", afterExpiryRead(500), "not-verified"),
      row(suffix, "429", afterExpiryRead(429), "not-verified"),
      row(suffix, "401", afterExpiryRead(401), "pass"),
      row(suffix, "200", afterExpiryRead(200), "fail"),
    ])
  ));

// --- P2: a withdrawn package child ---
const SIBLING = "P2-package-sibling-remains-readable";
/** Replace the third package read, the withdrawn child's. */
const childRead =
  (status: number): Patch =>
  (fixture) => {
    let calls = 0;
    return {
      readPackageChild: async (token, grantId) => {
        calls += 1;
        const real = (await fixture.readPackageChild?.(token, grantId)) ?? 0;
        return calls === 3 ? status : real;
      },
    };
  };
it("a withdrawn package child's read answered by an outage is not a refusal", () =>
  expectOutcomes([
    row(SIBLING, "500", childRead(500), "not-verified"),
    row(SIBLING, "503", childRead(503), "not-verified"),
    row(SIBLING, "403", childRead(403), "pass"),
    row(SIBLING, "200", childRead(200), "fail"),
  ]));

// --- D4: history loss ---
const LOSS = "D4-history-loss-pends-owner-action-and-fails-closed";
const afterLoss =
  (refresh: Refresh | undefined, introspection: unknown): Patch =>
  (fixture) => {
    let lost = false;
    return {
      loseHistory: async () => {
        await fixture.loseHistory?.();
        lost = true;
      },
      ...(refresh && {
        exchangeRefresh: (token: string) =>
          lost ? Promise.resolve(refresh) : (fixture.exchangeRefresh?.(token) as never),
      }),
      introspect: (token) =>
        lost && introspection !== "real" ? Promise.resolve(introspection) : (fixture.introspect?.(token) as never),
    };
  };
const lossRow = (refresh: Refresh | undefined, introspection: unknown, expected: string, defect?: LifecycleDefect) =>
  row(
    LOSS,
    `${JSON.stringify(refresh)} ${JSON.stringify(introspection)}`,
    afterLoss(refresh, introspection),
    expected,
    defect
  );

it("history loss is not verified when introspection or the refresh exchange decided nothing", () =>
  expectOutcomes([
    lossRow(refusedRefresh, null, "not-verified"),
    lossRow(refusedRefresh, {}, "not-verified"),
    lossRow({ status: 500 }, { active: false }, "not-verified"),
    lossRow({ status: 400 }, { active: false }, "not-verified"),
    lossRow(refusedRefresh, { active: false }, "pass"),
    lossRow(undefined, "real", "pass"),
  ]));

it("history loss fails on a served credential even when the other half is undecided", () =>
  expectOutcomes([
    lossRow({ status: 500 }, { active: true }, "fail"),
    lossRow({ status: 200, accessToken: "a" }, null, "fail"),
    // An undecided answer must not hide a later observed failure.
    lossRow(refusedRefresh, null, "fail", "forget-pending-delete"),
  ]));

const lifecycleRecord = async (suffix: string, patch: Patch = () => ({}), now?: number) => {
  const scenario = durability(suffix);
  assert.ok(scenario);
  const target = targetWith(patch);
  return await runCase(scenario, makeContext(now === undefined ? target : wallClockLifecycleTarget(target, now), []));
};

const fixtureRequest = (method: string, route: string) => ({
  method,
  url: `https://fixture.invalid/${route}`,
});

it("fresh recipient approval and transfer binding are independently reported", async () => {
  for (const [faultedRead, failed, passed] of [
    [2, "O6-1", "O6-2"],
    [3, "O6-2", "O6-1"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: Each recipient scenario has its own fixtures.
    const result = await lifecycleRecord(RECIPIENT, (fixture) => {
      const read = fixture.readAsRecipient;
      assert.ok(read);
      let calls = 0;
      return {
        async readAsRecipient(token, clientId) {
          calls += 1;
          const request = fixtureRequest("GET", "v1/streams/items/records");
          const observed = await read(token, clientId);
          if (calls === faultedRead) {
            return faultedRead === 2 ? { ...observed, request, recordIds: [] } : { ...observed, request, clientId };
          }
          return { ...observed, request };
        },
      };
    });
    assert.equal(legacyOutcomeName(outcomeForRecord(result, failed)?.outcome), "fail");
    assert.equal(legacyOutcomeName(outcomeForRecord(result, passed)?.outcome), "pass");
  }
});

it("mixed recovery refusal has its own result even if ordinary recovery fails", async () => {
  const recoveryFault =
    (mixed: boolean): Patch =>
    (fixture) => {
      const { recover } = fixture;
      assert.ok(recover);
      return {
        async recover(clientId, ids, options) {
          const result = await recover(clientId, ids, options);
          const request = fixtureRequest("POST", "authorize");
          if (Boolean(options?.mixed) !== mixed) {
            return { ...result, request };
          }
          return { ...result, request, body: { error: "invalid_request" } };
        },
      };
    };
  const mixedFault = await lifecycleRecord(RECOVERY, recoveryFault(true));
  const ordinary = await lifecycleRecord(RECOVERY, recoveryFault(false));
  assert.equal(legacyOutcomeName(outcomeForRecord(mixedFault, "D3-4")?.outcome), "fail");
  assert.equal(legacyOutcomeName(ordinary.outcome), "fail");
  assert.equal(legacyOutcomeName(outcomeForRecord(ordinary, "D3-4")?.outcome), "pass");
});

interface LifecycleBody {
  grants?: { grant_id: string; error?: string; held_data?: string; erasure?: unknown }[];
}
type EditLifecycle = (response: Response, body: LifecycleBody, form: URLSearchParams) => Response | undefined;
const jsonReply = (response: Response, body: LifecycleBody) =>
  Response.json(body, { status: response.status, headers: response.headers });

function editLifecycle(t: TestContext, edit: EditLifecycle) {
  const { fetch } = globalThis;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const reply = await fetch(input, init);
    const form = init?.body;
    if (!(typeof form === "string" && reply.headers.get("content-type")?.includes("json"))) {
      return reply;
    }
    return edit(reply, (await reply.clone().json()) as LifecycleBody, new URLSearchParams(form)) ?? reply;
  });
}

it("D2 distinguishes expired-token authentication, error handling and category leakage", async (t) => {
  let fault = "write";
  let denied = 0;
  editLifecycle(t, (response, body, form) => {
    const answer = body.grants?.[0];
    if (fault === "write" && form.has("pdpp_disposition") && answer) {
      return jsonReply(response, { grants: [{ grant_id: answer.grant_id }] });
    }
    if (answer?.error === "invalid_grant") {
      denied += 1;
      if (fault === "error") {
        return jsonReply(response, { grants: [{ ...answer, error: "invalid_request" }] });
      }
      if (fault === "field" && denied === 1) {
        return jsonReply(response, { ...body, classified: true } as LifecycleBody);
      }
    }
    return response;
  });
  const scenario = "D2-expired-token-and-indistinguishable-grant-errors";
  const write = await lifecycleRecord(scenario);
  assert.equal(legacyOutcomeName(outcomeForRecord(write, "D2-1")?.outcome), "fail");
  assert.equal(legacyOutcomeName(outcomeForRecord(write, "D2-2")?.outcome), "pass");
  assert.equal(legacyOutcomeName(outcomeForRecord(write, "D2-3")?.outcome), "pass");
  fault = "error";
  const error = await lifecycleRecord(scenario);
  assert.equal(legacyOutcomeName(outcomeForRecord(error, "D2-1")?.outcome), "pass");
  assert.equal(legacyOutcomeName(outcomeForRecord(error, "D2-2")?.outcome), "fail");
  assert.equal(legacyOutcomeName(outcomeForRecord(error, "D2-3")?.outcome), "pass");
  fault = "field";
  denied = 0;
  const discriminator = await lifecycleRecord(scenario);
  assert.equal(legacyOutcomeName(outcomeForRecord(discriminator, "D2-3")?.outcome), "fail");
  assert.equal(legacyOutcomeName(outcomeForRecord(discriminator, "D2-1")?.outcome), "pass");
});

it("a later exchange failure keeps a previously observed lifecycle record failure", async (t) => {
  let denied = 0;
  editLifecycle(t, (reply, body) => {
    const answer = body.grants?.[0];
    if (answer?.error !== "invalid_grant") {
      return reply;
    }
    denied += 1;
    if (denied > 1) {
      throw new Error("synthetic exchange interruption");
    }
    return jsonReply(reply, { grants: [{ ...answer, error: "invalid_request" }] });
  });
  const result = await lifecycleRecord("D2-expired-token-and-indistinguishable-grant-errors");
  assert.equal(legacyOutcomeName(result.outcome), "fail");
  assert.equal(legacyOutcomeName(outcomeForRecord(result, "D2-1")?.outcome), "pass");
  assert.equal(legacyOutcomeName(outcomeForRecord(result, "D2-2")?.outcome), "fail");
  assert.equal(legacyOutcomeName(outcomeForRecord(result, "D2-3")?.outcome), "not-verified");
});

it("D5 instruction delivery and temporary history loss are reported independently", async (t) => {
  const now = frozenNow(t);
  let fault = "instruction";
  editLifecycle(t, (response, body) => {
    const answer = body.grants?.[0];
    if (fault === "instruction" && answer?.held_data === "erase") {
      return jsonReply(response, { grants: [{ ...answer, erasure: undefined }] });
    }
    if (fault === "retry" && response.status === 503) {
      const headers = new Headers(response.headers);
      headers.delete("Retry-After");
      return Response.json(body, { status: 503, headers });
    }
    return response;
  });
  const reports = "D5-deletion-date-only-after-authenticated-receipt";
  const history = "D4-history-loss-pends-owner-action-and-fails-closed";
  assert.equal(
    legacyOutcomeName(outcomeForRecord(await lifecycleRecord(reports, undefined, now), "D5-1")?.outcome),
    "fail"
  );
  assert.equal(legacyOutcomeName(outcomeForRecord(await lifecycleRecord(history), "7-1739-3")?.outcome), "pass");
  fault = "retry";
  assert.equal(
    legacyOutcomeName(outcomeForRecord(await lifecycleRecord(reports, undefined, now), "D5-1")?.outcome),
    "pass"
  );
  assert.equal(legacyOutcomeName(outcomeForRecord(await lifecycleRecord(history), "7-1739-3")?.outcome), "fail");
});

it("the withdrawn package child and its unaffected sibling have separate outcomes", async (t) => {
  let fault = "erase";
  editLifecycle(t, (response, body) => {
    const answer = body.grants?.[0];
    return fault === "erase" && answer?.held_data === "erase"
      ? jsonReply(response, { grants: [{ ...answer, held_data: "permitted", erasure: undefined }] })
      : undefined;
  });
  const patch: Patch = (fixture) => {
    const read = fixture.readPackageChild;
    assert.ok(read);
    const exchanges: LifecycleExchange[] = [];
    let count = 0;
    return {
      exchanges: () => exchanges,
      async readPackageChild(token, grant) {
        count += 1;
        const actual = await read(token, grant);
        const status = fault === "sibling" && count === 4 ? 403 : actual;
        exchanges.push({
          operation: "readPackageChild",
          status,
          request: fixtureRequest("GET", "v1/streams/items/records"),
        });
        return status;
      },
    };
  };
  const erased = await lifecycleRecord(SIBLING, patch);
  assert.equal(legacyOutcomeName(outcomeForRecord(erased, "P2-1")?.outcome), "fail");
  assert.equal(legacyOutcomeName(outcomeForRecord(erased, "P2-2")?.outcome), "pass");
  fault = "sibling";
  const withheld = await lifecycleRecord(SIBLING, patch);
  assert.equal(legacyOutcomeName(outcomeForRecord(withheld, "P2-1")?.outcome), "pass");
  assert.equal(legacyOutcomeName(outcomeForRecord(withheld, "P2-2")?.outcome), "fail");
});
