// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// P1a for an AS that gives one credential for two grants and advertises no package endpoint: the client's ordinary
// revocation of the refresh token carries the owner's delete (Core 2781, 2783).

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { PdppResponse } from "../src/harness/http.ts";
import type { LifecycleFixture, LifecycleGrantFixture, RevocationOptions } from "../src/harness/lifecycle-deployment.ts";
import { interruptedFamilyDelete, packageDeleteIncludesEndedChild } from "../src/tests/lifecycle-durability.ts";

type Defect = "skips-ended" | "moves-ending" | "says-done" | "half-ending" | "new-instruction" | "never-completes" | "no-retry-after" | "status-only";
interface Held { ended?: number; erasure?: { id: string; at: number } }

const DAY = 86_400_000;
const iso = (at: number) => new Date(at).toISOString();
let metadataUrl = "";
const server = createServer((_request, response) => {
  response.setHeader("content-type", "application/json");
  response.end("{}");
});
before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  metadataUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/metadata`;
});
after(() => server.close());

/** An AS that keeps the endings of one request in one transaction, with one optional defect. */
function product(defect?: Defect) {
  const held: Record<"a" | "b", Held> = { a: {}, b: {} };
  let armed = false;
  let failed = false;
  let serial = 0;
  const child = (grantId: "a" | "b"): LifecycleGrantFixture => ({ accessToken: "shared", clientId: "c", expiresAt: Number.POSITIVE_INFINITY, grantId, tokenExpiresAt: Number.POSITIVE_INFINITY });
  const erase = (grant: Held) => {
    if (!grant.erasure || defect === "new-instruction") grant.erasure = { id: `i${++serial}`, at: Date.now() };
  };
  const fixture = {
    metadataUrl,
    ownerEnd: async ([id]: readonly ["a"]) => {
      held[id].ended = Date.now();
      return { acknowledged: true, status: 200 };
    },
    failNextChildWrite: async () => {
      armed = true;
    },
    observeChildWriteInterruption: async () => (failed ? { grantId: "b", precedingGrantId: null, instanceId: "1" } : null),
    revokeToken: async (_token: string, _hint: string, options?: RevocationOptions) => {
      // A kit that returns only a status hands no headers over.
      const headers = new Headers(armed && defect !== "no-retry-after" ? { "retry-after": "5" } : {});
      if (defect !== "status-only") options?.observeHeaders?.(headers);
      if (armed) {
        armed = false;
        failed = true;
        if (defect === "half-ending") held.b.ended = Date.now();
        return defect === "says-done" ? 200 : 503;
      }
      if (failed && defect === "never-completes") return 200;
      held.b.ended ??= Date.now();
      erase(held.b);
      if (defect === "moves-ending") held.a.ended = Date.now();
      if (defect !== "skips-ended") erase(held.a);
      return 200;
    },
  } as unknown as LifecycleFixture;
  const query = async (grant: LifecycleGrantFixture) => {
    const { ended, erasure } = held[grant.grantId as "a" | "b"];
    const row = {
      grant_id: grant.grantId,
      assessed_at: iso(Date.now()),
      read_state: ended === undefined ? "active" : "revoked",
      held_data: erasure ? "erase" : "permitted",
      ...(ended !== undefined && { ended_at: iso(ended) }),
      ...(erasure && { erasure: { instruction_id: erasure.id, accepted_at: iso(erasure.at), effective_at: iso(erasure.at), stop_use_by: iso(erasure.at + 2 * DAY) } }),
    };
    return { status: 200, json: { grants: [row] } } as unknown as PdppResponse;
  };
  return { fixture, query, bundle: { accessToken: "shared", refreshToken: "renew", children: [child("a"), child("b")] as const } };
}

const completed = async (defect?: Defect) => {
  const { fixture, query, bundle } = product(defect);
  return (await packageDeleteIncludesEndedChild(fixture, query, bundle)).outcome;
};
const interrupted = async (defect?: Defect) => {
  const { fixture, query, bundle } = product(defect);
  return (await interruptedFamilyDelete(fixture, query, bundle)).outcome;
};

describe("a client's delete for a credential that covers two grants", { concurrency: true }, () => {
  it("covers the grant that had already ended and keeps its first ending", async () => {
    assert.deepEqual(await Promise.all([completed(), completed("skips-ended"), completed("moves-ending")]), ["pass", "fail", "fail"]);
  });

  it("is refused while one write fails, then completes without a change of what was recorded", async () => {
    const defects = [undefined, "says-done", "half-ending", "skips-ended", "moves-ending", "new-instruction", "never-completes"] as const;
    assert.deepEqual(await Promise.all(defects.map(interrupted)), ["pass", "fail", "fail", "fail", "fail", "fail", "fail"]);
  });

  it("needs Retry-After on that refusal, and stays undecided where the answer's headers are not handed over", async () => {
    assert.deepEqual(await Promise.all([interrupted("no-retry-after"), interrupted("status-only")]), ["fail", "not-run"]);
  });

  it("is not run without a refresh token or a witness of the failed write", async () => {
    const { fixture, query, bundle } = product();
    assert.equal((await interruptedFamilyDelete(fixture, query, { ...bundle, refreshToken: undefined as unknown as string })).outcome, "not-run");
    const unseen = product();
    const blind = { ...unseen.fixture, observeChildWriteInterruption: async () => null } as LifecycleFixture;
    assert.equal((await interruptedFamilyDelete(blind, unseen.query, unseen.bundle)).outcome, "not-run");
  });
});
