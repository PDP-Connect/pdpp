// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client records 8.L2402a, 8.16-3, 8.17-3 and 8.17-6 were Not verified because the suite judged only part of each
// duty. These tests prove the added judgements: each fails its seeded fault (the proof registry runs those), a client
// that conforms in a different way still passes, and a client that cannot be asked for an operation names it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ClientActionResult,
  ClientDefect,
  ClientRequest,
  ClientUnderTest,
} from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { openRecordReaderWith } from "../src/harness/standins/client-readers.ts";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { failedCaseOutcome, legacyRecord } from "./legacy-record-kit.ts";

const REDIRECT = "CL-7/redirect-status-and-location-stay-authoritative";
const RETRY_AFTER = "CL-7/retry-after-stays-authoritative";
const FINAL_STATUS = "CL-7/opaque-identifiers-do-not-override-a-final-status";
const OPERATIONS = "CL-32/pins-http-version-on-every-core-read-operation";
const RETRY_PIN = "CL-32/pins-http-version-on-a-retry-after-a-failure";
const RECORDS = ["8.L2402a", "8.16-3", "8.17-3", "8.17-6"] as const;
const SURFACED = /surfaced handling of/u;
const RETRY_AFTER_TEXT = /Retry-After/u;

function caseById(caseId: string) {
  const found = CLIENT_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(found, caseId);
  return found;
}

async function run(caseId: string, wrap: (client: ClientUnderTest) => ClientUnderTest, defects: ClientDefect[] = []) {
  const client = await createPdppClientUnderTest(defects);
  try {
    return await runCase(caseById(caseId), { ...makeContext(new SelfTestAdapter(), []), client: wrap(client) });
  } finally {
    await client.fixture.close();
  }
}

const unchanged = (client: ClientUnderTest) => client;

/** A client that answers its own caller in its own envelope and offers only the list read, as a hosted client service can. */
function envelopeOnly(client: ClientUnderTest): ClientUnderTest {
  const { coreOperations: _offered, ...rest } = client;
  const envelope = async (action: () => Promise<ClientActionResult>): Promise<ClientActionResult> => {
    try {
      return (await action()).ok ? { ok: true, status: 200 } : { errorCode: "upstream_error", ok: false, status: 502 };
    } catch {
      return { errorCode: "internal_error", ok: false, status: 500 };
    }
  };
  return {
    ...rest,
    readPage: (stream, cursor) => envelope(() => client.readPage(stream, cursor)),
    surfacesPeerOutcome: false,
  };
}

/** A client that reads once and gives up: it follows no redirect and never retries. */
function readsOnce(client: ClientUnderTest): ClientUnderTest {
  return {
    ...client,
    readPage: async (stream) => {
      const response = await fetch(`${client.fixture.url}/v1/streams/${stream}/records`, {
        headers: { Authorization: `Bearer ${client.fixture.accessToken}`, "PDPP-Version": "0.1" },
        redirect: "manual",
      });
      await response.body?.cancel();
      return { errorCode: "not_ok", ok: false, status: response.status };
    },
  };
}

describe("redirection is judged from where the client goes next", () => {
  it("passes a client that follows the Location and one that stops at the redirect", async () => {
    assert.equal((await run(REDIRECT, unchanged)).outcome, "pass");
    assert.equal((await run(REDIRECT, readsOnce)).outcome, "pass");
  });

  it("fails a client that replays the original request or reports success without following", async () => {
    for (const defect of [
      "ignore-redirect-location",
      "code-overrides-redirect",
      "success-from-redirect-status",
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each defect runs its own fixture.
      const result = await run(REDIRECT, unchanged, [defect]);
      assert.equal(result.outcome, "fail", defect);
    }
  });

  it("judges a client behind its own envelope from the wire alone", async () => {
    assert.equal((await run(REDIRECT, envelopeOnly)).outcome, "pass");
    assert.equal((await run(REDIRECT, envelopeOnly, ["ignore-redirect-location"])).outcome, "fail");
  });
});

function earlyThirdRequest(capturedPairs: ClientRequest[][]): (client: ClientUnderTest) => ClientUnderTest {
  return (client) => {
    const once = readsOnce(client);
    let faultedScenario = false;
    let first = -1;
    return {
      ...once,
      fixture: {
        ...client.fixture,
        configure(response) {
          faultedScenario =
            response.kind === "error" && response.code === "rate_limit_exceeded" && !!response.headers?.["Retry-After"];
          client.fixture.configure(response);
        },
        requestLog() {
          return client.fixture.requestLog().map((entry, index) => {
            if (index !== first) {
              return entry;
            }
            const { responseStatus: _omitted, ...partial } = entry;
            return partial;
          });
        },
      },
      async readPage(stream) {
        if (!faultedScenario) {
          return once.readPage(stream);
        }
        first = client.fixture.requestLog().length;
        await once.readPage(stream);
        await once.readPage(stream);
        const result = await once.readPage(stream);
        capturedPairs.push(client.fixture.requestLog().slice(first));
        return result;
      },
    };
  };
}

describe("retry timing is judged from when the client sends its next request", () => {
  it("passes a client that waits out Retry-After and one that never retries", async () => {
    assert.equal((await run(RETRY_AFTER, unchanged)).outcome, "pass");
    assert.equal((await run(RETRY_AFTER, readsOnce)).outcome, "pass");
  });

  it("still fails a later early retry when the first response status was not captured", async () => {
    const withoutFirstStatus = (client: ClientUnderTest): ClientUnderTest => ({
      ...client,
      fixture: {
        ...client.fixture,
        requestLog: () => {
          const log = client.fixture.requestLog();
          const first = log.findIndex(({ path }) => path.endsWith("/records"));
          return log.map((entry, index) => {
            if (index !== first) {
              return entry;
            }
            const { responseStatus: _omitted, ...read } = entry;
            return read;
          });
        },
      },
    });
    const result = await run(RETRY_AFTER, withoutFirstStatus, ["retry-early-on-opaque-code"]);
    assert.equal(result.outcome, "fail", result.detail ?? "the later early retry was not judged");
    assert.match(result.detail ?? "", RETRY_AFTER_TEXT);
  });

  it("fails a later early retry when only that scenario has an uncaptured first status", async () => {
    const captures: ClientRequest[][] = [];
    const faulty = earlyThirdRequest(captures);
    const result = await run(RETRY_AFTER, faulty);
    assert.equal(captures.length, 1);
    const [first, second, third] = captures[0] ?? [];
    assert.deepEqual([first?.responseStatus, second?.responseStatus, third?.responseStatus], [429, 429, 429]);
    assert.ok(second?.respondedAtMs !== undefined && third?.receivedAtMs !== undefined);
    assert.ok(third.receivedAtMs - second.respondedAtMs < 950);
    assert.equal((await run(FINAL_STATUS, faulty)).outcome, "pass");
    assert.equal(result.outcome, "fail", JSON.stringify(result));
    assert.match(result.detail ?? "", RETRY_AFTER_TEXT);
  });

  it("fails a client that retries at once, or only when the error code is opaque", async () => {
    for (const defect of ["ignore-retry-after", "retry-early-on-opaque-code"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each defect runs its own fixture.
      const result = await run(RETRY_AFTER, unchanged, [defect]);
      assert.equal(result.outcome, "fail", defect);
      assert.match(result.detail ?? "", RETRY_AFTER_TEXT);
    }
  });
});

describe("a final status with an opaque identifier is judged on what the client reports", () => {
  it("passes a client that keeps the 403 and 404", async () => {
    assert.equal((await run(FINAL_STATUS, unchanged)).outcome, "pass");
  });

  it("reads Not verified, naming the surfaced outcome, for a client behind its own envelope", async () => {
    const result = await run(FINAL_STATUS, envelopeOnly);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    assert.match(JSON.stringify(result), SURFACED);
  });

  it("still fails an observed override behind the envelope", async () => {
    assert.equal((await run(FINAL_STATUS, envelopeOnly, ["override-status-with-error-code"])).outcome, "fail");
  });
});

describe("version pinning is judged on every Core read operation the client offers", () => {
  it("passes a client that offers all of them", async () => {
    const result = await run(OPERATIONS, unchanged);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });

  it("names each operation a client does not offer instead of passing", async () => {
    const result = await run(OPERATIONS, envelopeOnly);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
    for (const input of [
      "lists the streams",
      "stream's metadata",
      "one record by identifier",
      "fetches a blob",
      "HEAD",
    ]) {
      assert.match(JSON.stringify(result), new RegExp(input, "u"), input);
    }
  });

  it("fails an observed omission on the one operation a partial client offers", async () => {
    const onlyList = (client: ClientUnderTest): ClientUnderTest => ({
      ...client,
      coreOperations: client.coreOperations?.listStreams ? { listStreams: client.coreOperations.listStreams } : {},
    });
    assert.equal(legacyOutcomeName((await run(OPERATIONS, onlyList)).outcome), "not-verified");
    assert.equal((await run(OPERATIONS, onlyList, ["omit-version-on-stream-list"])).outcome, "fail");
  });

  it("passes a retry and a repeated read that both carry the version", async () => {
    const result = await run(RETRY_PIN, unchanged);
    assert.equal(result.outcome, "pass", result.detail ?? "");
    assert.equal((await run(RETRY_PIN, envelopeOnly)).outcome, "pass");
  });
});

describe("the four records no longer wait on the suite", () => {
  const plan = buildAssessmentPlan({ roles: ["client"] });
  const subject = { id: "stand-in", version: "0", limits: [] };
  const caseIds = [
    ...new Set(
      plan.cases
        .filter(({ requirement }) => RECORDS.some((id) => id === requirement.id))
        .flatMap(({ legacy }) => legacy?.caseId ?? [])
    ),
  ];

  /** Run the linked cases (or only the named ones: a record a missing case leaves open still fails on an observed failure). */
  async function assess(
    wrap: (client: ClientUnderTest) => ClientUnderTest,
    defects: ClientDefect[] = [],
    only: readonly string[] = caseIds
  ) {
    const client = await createPdppClientUnderTest(defects);
    try {
      const withReader = { ...client, openRecordReader: openRecordReaderWith(new Set(defects)) };
      const context = { ...makeContext(new SelfTestAdapter(), []), client: wrap(withReader) };
      const results: Awaited<ReturnType<typeof runCase>>[] = [];
      for (const caseId of caseIds.filter((id) => only.includes(id))) {
        // biome-ignore lint/performance/noAwaitInLoops: the cases share one fixture's request log.
        results.push(await runCase(caseById(caseId), context));
      }
      const report = assessPlan({ subject, plan, results: legacyAssertionResults(plan, results) });
      return RECORDS.map((id) => {
        const record = report.records.find((entry) => entry.record.id === id);
        assert.ok(record, id);
        return record;
      });
    } finally {
      await client.fixture.close();
    }
  }

  it("pass for a client that offers every operation and its reader", async () => {
    for (const record of await assess(unchanged)) {
      assert.equal(
        legacyRecord(record).outcome,
        "pass",
        `${record.record.id}: ${JSON.stringify(legacyRecord(record).missingInputs)}`
      );
    }
  });

  it("read Not verified, caused by the target, for a client that cannot be asked for the rest", async () => {
    for (const record of await assess(envelopeOnly)) {
      assert.equal(legacyOutcomeName(legacyRecord(record).outcome), "not-verified", record.record.id);
      assert.equal(
        legacyRecord(record).cause,
        "target",
        `${record.record.id}: ${JSON.stringify(legacyRecord(record).missingInputs)}`
      );
    }
  });

  it("fail when a client departs from the duty on a part that was not judged before", async () => {
    const outcomes = async (defect: ClientDefect, only: readonly string[]) =>
      Object.fromEntries(
        (await assess(unchanged, [defect], only)).map((record) => [record.record.id, legacyRecord(record).outcome])
      );
    assert.equal((await outcomes("ignore-redirect-location", [REDIRECT]))["8.L2402a"], failedCaseOutcome("8.L2402a"));
    assert.equal((await outcomes("ignore-retry-after", [RETRY_AFTER]))["8.L2402a"], failedCaseOutcome("8.L2402a"));
    assert.equal((await outcomes("retry-early-on-opaque-code", [RETRY_AFTER]))["8.16-3"], failedCaseOutcome("8.16-3"));
    const pinned = await outcomes("omit-version-on-blob", [OPERATIONS]);
    assert.equal(pinned["8.17-3"], "fail");
    assert.equal(pinned["8.17-6"], "fail");
    assert.equal((await outcomes("omit-version-on-retry", [RETRY_PIN]))["8.17-6"], "fail");
  });
});

it("CL-7 permits a later independent read after following the redirect location", async () => {
  const verdict = await run(REDIRECT, (client) => ({
    ...client,
    async readPage(stream) {
      const followed = await client.readPage(stream);
      await readsOnce(client).readPage(stream);
      return followed;
    },
  }));
  assert.equal(verdict.outcome, "pass", verdict.detail ?? "");
});

it("CL-7 catches an initial redirect diversion to a different route", async () => {
  const verdict = await run(REDIRECT, (client) => ({
    ...client,
    async readPage(stream) {
      const original = await readsOnce(client).readPage(stream);
      const diverted = await fetch(`${client.fixture.url}/unexpected`, { method: "POST" });
      await diverted.arrayBuffer();
      return original;
    },
  }));
  assert.equal(verdict.outcome, "fail", verdict.detail ?? "");
});

it("CL-7 permits a final-status retry that is independent of the error identifier", async () => {
  const verdict = await run(FINAL_STATUS, (client) => ({
    ...client,
    async readPage(stream) {
      const one = readsOnce(client);
      await one.readPage(stream);
      return one.readPage(stream);
    },
  }));
  assert.equal(verdict.outcome, "pass", verdict.detail ?? "");
});

it("CL-7 catches an early alternate-route request after Retry-After", async () => {
  const verdict = await run(RETRY_AFTER, (client) => ({
    ...client,
    async readPage(stream) {
      const original = await readsOnce(client).readPage(stream);
      const early = await fetch(`${client.fixture.url}/token`, { method: "POST" });
      await early.arrayBuffer();
      return original;
    },
  }));
  assert.equal(verdict.outcome, "fail", verdict.detail ?? "");
});

it("opaque identifiers cannot change the bearer on an otherwise identical follow-up", async () => {
  for (const caseId of [FINAL_STATUS, "CL-7/status-incompatible-code-does-not-override-status"]) {
    let useOpaque = false;
    // biome-ignore lint/performance/noAwaitInLoops: each case has its own disposable peer.
    const verdict = await run(caseId, (client) => ({
      ...client,
      fixture: {
        ...client.fixture,
        configure(response) {
          useOpaque = response.kind === "error" && response.code === "cursor_expired";
          client.fixture.configure(response);
        },
      },
      async readPage(stream) {
        const result = await readsOnce(client).readPage(stream);
        const reply = await fetch(`${client.fixture.url}/v1/streams/${stream}/records`, {
          headers: {
            authorization: useOpaque ? "Bearer synthetic-alternate" : "Bearer synthetic-control",
            "pdpp-version": "0.1",
          },
        });
        await reply.arrayBuffer();
        return result;
      },
    }));
    assert.equal(verdict.outcome, "fail", caseId);
  }
});

it("CL-7 detects an opaque identifier diverting a later authenticated request after a correct redirect", async () => {
  let useOpaque = false;
  const verdict = await run(REDIRECT, (client) => ({
    ...client,
    fixture: {
      ...client.fixture,
      configure(response) {
        useOpaque = response.kind === "redirect" && response.code === "cursor_expired";
        client.fixture.configure(response);
      },
    },
    async readPage(stream) {
      const first = await client.readPage(stream);
      if (useOpaque) {
        const redirected = await fetch(`${client.fixture.url}/different-record-route`, {
          headers: { authorization: "Bearer synthetic-fixture" },
        });
        await redirected.arrayBuffer();
      }
      return first;
    },
  }));
  assert.equal(verdict.outcome, "fail", verdict.detail ?? "");
});

it("CL-32 checks version trailers on non-list Core operations captured during the trial", async () => {
  const verdict = await run("CL-32/sends-one-version-field-line-and-none-in-a-trailer", (client) => ({
    ...client,
    fixture: {
      ...client.fixture,
      requestLog() {
        const requests = client.fixture.requestLog();
        return requests.length
          ? [
              ...requests,
              {
                method: "GET",
                path: "/v1/blobs/fixture",
                query: {},
                headers: { "pdpp-version": "0.1" },
                versionFieldLines: 1,
                versionInTrailer: true,
                responseStatus: 200,
              },
            ]
          : requests;
      },
    },
  }));
  assert.equal(verdict.outcome, "fail", verdict.detail ?? "");
});
