// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-19 and AS-10 pass only on evidence that settles the question. A positive control is a decoded
// record list, not a status. The propagation ceiling is Core's 60 seconds, with a final read sent at
// the deadline. A transient 429 or 5xx during propagation is not the refusal, so polling goes on.
// An AS-10 refusal counts only as a client-error decision, not an outage or a throttle.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { GRANT_LIFECYCLE_CASES, REVOCATION_TIMING } from "../src/tests/grant-lifecycle.ts";
import { outcomeForRecord } from "./fixtures/legacy-record-outcomes.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

interface Served {
  readonly headers?: Record<string, string>;
  readonly json?: unknown;
  readonly status: number;
}
interface Read {
  /** Reads of this token before this one, counting only reads after its revocation. */
  readonly afterRevoke: number;
  readonly role: "subject" | "independent" | "active" | "expired";
  /** Milliseconds since the subject grant's revocation was acknowledged, when it was. */
  readonly sinceRevokeMs: number | undefined;
}
type Policy = (read: Read) => Served;

const LIST: Served = {
  status: 200,
  json: { object: "list", data: [{ id: "r1", data: { id: "r1" } }], has_more: false },
};
const REVOKED: Served = {
  status: 401,
  headers: { "www-authenticate": 'Bearer error="invalid_token"' },
  json: { error: { type: "authentication_error", code: "grant_revoked" } },
};
const EXPIRED: Served = {
  status: 401,
  headers: { "www-authenticate": 'Bearer error="invalid_token"' },
  json: { error: { type: "authentication_error", code: "grant_expired" } },
};
const GENERIC: Served = {
  ...EXPIRED,
  json: {
    error: {
      type: "authentication_error",
      code: "authentication_error",
      message: "The access token is inactive.",
      request_id: "fixture-inactive",
    },
  },
};
const conforming: Policy = ({ role, sinceRevokeMs }) => {
  if (role === "expired") {
    return EXPIRED;
  }
  return role === "subject" && sinceRevokeMs !== undefined ? REVOKED : LIST;
};

const STREAM = {
  fields: ["id"],
  name: "s",
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "append_only",
} as const;

interface Rig {
  adapter: TargetAdapter;
  close: () => Promise<void>;
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function rig(policy: Policy, revokeDelayMs = 0): Promise<Rig> {
  let revokedAt: number | undefined;
  const roles = new Map<string, Read["role"]>();
  const afterRevoke = new Map<string, number>();
  const server = createServer((req, res) => {
    const token = (req.headers.authorization ?? "").replace("Bearer ", "");
    const role = roles.get(token) ?? "active";
    const count = afterRevoke.get(token) ?? 0;
    if (revokedAt !== undefined) {
      afterRevoke.set(token, count + 1);
    }
    const answer = policy({
      afterRevoke: count,
      role,
      sinceRevokeMs: revokedAt === undefined ? undefined : Date.now() - revokedAt,
    });
    res.writeHead(answer.status, { "content-type": "application/json", "pdpp-version": "0.1", ...answer.headers });
    res.end(answer.json === undefined ? "" : JSON.stringify(answer.json));
  });
  const { port } = await listenLoopback(server);
  let issued = 0;
  const adapter: TargetAdapter = {
    baseUrl: `http://127.0.0.1:${port}`,
    targetId: "grant-lifecycle-decided",
    targetVersion: "1",
    roles: ["resource-server"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: false,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: true,
      views: false,
    },
    issueGrant: () => {
      issued += 1;
      const accessToken = `token-${issued}`;
      roles.set(accessToken, issued === 1 ? "subject" : "independent");
      return Promise.resolve({ accessToken, grantId: `grant-${issued}`, streams: [{ name: "s", fields: ["id"] }] });
    },
    expiredGrantToken: () => {
      roles.set("expired-token", "expired");
      return Promise.resolve("expired-token");
    },
    ownerToken: () => Promise.resolve(null),
    revokeGrant: async () => {
      await sleep(revokeDelayMs);
      revokedAt = Date.now();
    },
    setup: () => Promise.resolve({ streams: [STREAM] }),
    teardown: () => Promise.resolve(),
  };
  return { adapter, close: () => closeLoopback(server) };
}

const caseOf = (caseId: string) => {
  const found = GRANT_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  return found;
};
async function run(caseId: string, policy: Policy, options: { revokeDelayMs?: number } = {}) {
  const { adapter, close } = await rig(policy, options.revokeDelayMs);
  try {
    return await runCase(caseOf(caseId), makeContext(adapter, [STREAM]));
  } finally {
    await close();
  }
}

/** The subject grant is served until `ms` after its revocation, then refused. */
const refusesSubjectAfter =
  (ms: number): Policy =>
  (read) => {
    if (read.role !== "subject") {
      return conforming(read);
    }
    return (read.sinceRevokeMs ?? 0) >= ms ? REVOKED : LIST;
  };

const REVOKED_CASE = "RS-19/revoked-grant-refused";
const EXPIRED_CASE = "RS-19/expired-grant-refused";
const BLANK: Served = { status: 200, json: {} };

describe("RS-19 positive controls are decoded record lists", () => {
  it("does not decide the expired-token duty on a temporary endpoint answer", async () => {
    const result = await run(EXPIRED_CASE, (read) =>
      read.role === "expired" ? { status: 429, json: { error: { code: "too_many_requests" } } } : conforming(read)
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
  it("the conforming server passes", async () => {
    assert.equal(legacyOutcomeName((await run(REVOKED_CASE, conforming)).outcome), "pass");
    assert.equal(legacyOutcomeName((await run(EXPIRED_CASE, conforming)).outcome), "pass");
  });

  it("accepts Core's generic inactive-token code after observed expiry or revocation", async () => {
    const generic: Policy = (read) => {
      const reply = conforming(read);
      return reply === EXPIRED || reply === REVOKED ? GENERIC : reply;
    };
    const expired = await run(EXPIRED_CASE, generic);
    const revoked = await run(REVOKED_CASE, generic);
    assert.equal(legacyOutcomeName(outcomeForRecord(expired, "RS-19-expired")?.outcome), "pass");
    assert.equal(legacyOutcomeName(outcomeForRecord(revoked, "RS-19-revoked")?.outcome), "pass");
  });

  it("attributes wrong expired and revoked codes to their own records", async () => {
    const expiryRecords = ["RS-19-expired", "8.L2424a"];
    const revocationRecords = ["RS-19-revoked", "8.L2425a"];
    const check = (result: Awaited<ReturnType<typeof run>>, ids: readonly string[], expected: string) => {
      for (const id of ids) {
        assert.equal(legacyOutcomeName(outcomeForRecord(result, id)?.outcome), expected, id);
      }
    };
    const wrongExpired: Policy = (read) => (read.role === "expired" ? REVOKED : conforming(read));
    check(await run(EXPIRED_CASE, wrongExpired), expiryRecords, "fail");
    check(await run(REVOKED_CASE, wrongExpired), revocationRecords, "pass");
    const wrongRevoked: Policy = (read) =>
      read.role === "subject" && read.sinceRevokeMs !== undefined ? EXPIRED : conforming(read);
    check(await run(REVOKED_CASE, wrongRevoked), revocationRecords, "fail");
    check(await run(EXPIRED_CASE, wrongRevoked), expiryRecords, "pass");
  });

  it("a blank 200 before the revocation is not a working read", async () => {
    const result = await run(REVOKED_CASE, (read) =>
      read.role === "subject" && read.sinceRevokeMs === undefined ? BLANK : conforming(read)
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("a blank 200 for the independently active grant does not validate the denial", async () => {
    const result = await run(REVOKED_CASE, (read) => (read.role === "independent" ? BLANK : conforming(read)));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("a blank 200 for the active control does not validate an expired-grant denial", async () => {
    const result = await run(EXPIRED_CASE, (read) => (read.role === "subject" ? BLANK : conforming(read)));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("a wrong refusal fails even when the independent control cannot be read", async () => {
    const result = await run(REVOKED_CASE, (read) => {
      if (read.role === "independent") {
        return BLANK;
      }
      return read.role === "subject" && read.sinceRevokeMs !== undefined ? { status: 403 } : conforming(read);
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
});

describe("RS-19 revocation timing", () => {
  const saved = { ...REVOCATION_TIMING };
  before(() => {
    REVOCATION_TIMING.ceilingMs = 1000;
    REVOCATION_TIMING.pollIntervalMs = 700;
    REVOCATION_TIMING.slowPollAfterMs = 5000;
  });
  after(() => {
    Object.assign(REVOCATION_TIMING, saved);
  });

  it("the ceiling is the Core 60-second bound, with no slack", () => {
    assert.equal(saved.ceilingMs, 60_000);
  });

  it("a server that refuses just inside the ceiling passes even when no poll lands in the last interval", async () => {
    const result = await run(REVOKED_CASE, (read) =>
      read.role === "subject" && (read.sinceRevokeMs ?? 0) >= 900
        ? REVOKED
        : conforming({ ...read, sinceRevokeMs: undefined })
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("a server still serving after the ceiling fails, whenever the refusal finally arrives", async () => {
    const result = await run(REVOKED_CASE, refusesSubjectAfter(1300));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("the clock starts when the revoke call returns, so a slow revoke call is not counted against the server", async () => {
    const result = await run(REVOKED_CASE, refusesSubjectAfter(800), { revokeDelayMs: 600 });
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  });

  it("a transient 429 or 5xx during propagation does not fail a server that then refuses correctly", async () => {
    for (const status of [429, 500, 503]) {
      // biome-ignore lint/performance/noAwaitInLoops: Each run opens and closes a separate test service.
      const result = await run(REVOKED_CASE, (read) => {
        if (read.role !== "subject" || read.sinceRevokeMs === undefined) {
          return conforming(read);
        }
        return read.afterRevoke === 0 ? { status } : REVOKED;
      });
      assert.equal(legacyOutcomeName(result.outcome), "pass", `${status}: ${legacyDetail(result)}`);
    }
  });

  it("only transient answers until the ceiling decide nothing", async () => {
    const result = await run(REVOKED_CASE, (read) =>
      read.role === "subject" && read.sinceRevokeMs !== undefined ? { status: 503 } : conforming(read)
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  it("a persistent wrong refusal still fails", async () => {
    const result = await run(REVOKED_CASE, (read) =>
      read.role === "subject" && read.sinceRevokeMs !== undefined ? { status: 404 } : conforming(read)
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
});

describe("AS-10 counts only a client-error refusal of the consumed grant", () => {
  const evidence = (status: number) => ({
    request: { method: "ISSUE", url: "synthetic same-grant access-token issuance", headers: {} },
    response: { status, headers: {}, body: JSON.stringify({ result: "grant_consumed" }) },
  });
  async function single(status: number | undefined) {
    const { adapter, close } = await rig(conforming);
    const patched: TargetAdapter = {
      ...adapter,
      reissueAgainstConsumedGrant: (grantId) =>
        Promise.resolve(
          status === undefined
            ? {
                kind: "refused",
                grantId,
                evidence: { request: evidence(403).request, response: { status: 200, headers: {}, body: "" } },
              }
            : { kind: "refused", grantId, evidence: evidence(status) }
        ),
    };
    try {
      return await runCase(caseOf("AS-10/single-use-grant-consumed"), makeContext(patched, [STREAM]));
    } finally {
      await close();
    }
  }

  it("a 400, 401 or 403 refusal passes", async () => {
    for (const status of [400, 401, 403]) {
      // biome-ignore lint/performance/noAwaitInLoops: Each run opens and closes a separate test service.
      assert.equal(legacyOutcomeName((await single(status)).outcome), "pass", `${status}`);
    }
  });

  // Only the bundled self-test target may decide this without a request; a deployed adapter's in-process flag is not evidence.
  it("an in-process refusal from an adapter other than the bundled self-test target is not verified; an in-process issuance is not verified; a wire decision with no request does not pass", async () => {
    const { adapter, close } = await rig(conforming);
    const decide = async (
      make: (grantId: string) => Awaited<ReturnType<NonNullable<TargetAdapter["reissueAgainstConsumedGrant"]>>>
    ) => {
      const patched: TargetAdapter = {
        ...adapter,
        reissueAgainstConsumedGrant: (grantId) => Promise.resolve(make(grantId)),
      };
      return await runCase(caseOf("AS-10/single-use-grant-consumed"), makeContext(patched, [STREAM]));
    };
    try {
      const refused = await decide((grantId) => ({ kind: "refused", grantId, inProcess: true }));
      assert.equal(legacyOutcomeName(refused.outcome), "not-verified", legacyDetail(refused));
      assert.deepEqual(refused.evidence ?? [], []);
      const issued = await decide((grantId) => ({ kind: "issued", grantId, accessToken: "another", inProcess: true }));
      // An adapter's own claim that it issued a second token is no more evidence than its claim that it refused.
      assert.equal(legacyOutcomeName(issued.outcome), "not-verified", legacyDetail(issued));
      const bare = await decide(
        (grantId) =>
          ({ kind: "refused", grantId }) as unknown as Awaited<
            ReturnType<NonNullable<TargetAdapter["reissueAgainstConsumedGrant"]>>
          >
      );
      assert.equal(legacyOutcomeName(bare.outcome), "not-verified");
    } finally {
      await close();
    }
  });

  it("a throttle, an outage or a success status is not a refusal of the consumed grant", async () => {
    for (const status of [429, 500, 503, 408, undefined]) {
      // biome-ignore lint/performance/noAwaitInLoops: Each run opens and closes a separate test service.
      assert.equal(legacyOutcomeName((await single(status)).outcome), "not-verified", `${status}`);
    }
  });
});

describe("AS-10 measured on the owner's grant list when the AS has no way to aim issuance at the consumed grant", () => {
  async function listed(singleUseStatus: string, controlStatus = "active") {
    const { adapter, close } = await rig(conforming);
    const { reissueAgainstConsumedGrant: _hook, ...withoutReissue } = adapter;
    const patched: TargetAdapter = {
      ...withoutReissue,
      stageApproval: (request) => {
        const status = request.accessMode === "single_use" ? singleUseStatus : controlStatus;
        return Promise.resolve({
          handle: "h",
          approve: () => Promise.resolve({ grantId: "g", accessToken: "t", streams: [] }),
          storedGrant: async () => {
            await fetch(`${adapter.baseUrl}/grants`);
            return { rawGrant: { grant_id: "g", status } };
          },
        });
      },
    };
    try {
      return await runCase(caseOf("AS-10/single-use-grant-consumed"), makeContext(patched, [STREAM]));
    } finally {
      await close();
    }
  }

  it("consumed passes, and a list that shows the read state, or a control that is not active, decides nothing", async () => {
    assert.equal(legacyOutcomeName((await listed("consumed")).outcome), "pass");
    // Core 1726: a single_use grant reads active until its read window ends.
    assert.equal(legacyOutcomeName((await listed("active")).outcome), "not-verified");
    assert.notEqual(legacyOutcomeName((await listed("consumed", "consumed")).outcome), "pass");
  });
});
