// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A target may run named cases on its own disposable server. The case then reads that server's adapter and family,
// the measured one is untouched, and the disposable server is closed when the case ends, passed or thrown.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { FamilyCase } from "../src/harness/runner.ts";
import { makeContext, runCase, runFamilyCase } from "../src/harness/runner.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";

const evidence = [{ source: "synthetic", observation: "held" }] as const;

function targets() {
  const log: string[] = [];
  const family = (name: string) => ({
    name,
    beforeCase: () => {
      log.push(`beforeCase ${name}`);
      return Promise.resolve();
    },
  });
  const disposable = { baseUrl: "http://disposable", families: { resources: family("disposable") } };
  const measured = {
    baseUrl: "http://measured",
    families: { resources: family("measured") },
    disposableTarget: {
      matches: (caseId: string) => caseId === "synthetic/on-disposable" || caseId === "RS-9/on-disposable",
      open: () => {
        log.push("open");
        return Promise.resolve({
          adapter: disposable as never,
          streams: [],
          close: () => {
            log.push("close");
            return Promise.resolve();
          },
        });
      },
    },
  };
  return { log, measured: measured as never };
}

const familyCase = (caseId: string, log: string[], fail = false): FamilyCase<"resources"> => ({
  caseId,
  family: "resources",
  requirements: requirementRecords(["4.6-5b"]),
  run: (family) => {
    log.push(`run ${(family as unknown as { name: string }).name}`);
    if (fail) throw new Error("boom");
    return Promise.resolve({ outcome: "pass", evidence });
  },
});

test("a named family case runs on the disposable server's family and closes it", async () => {
  const { log, measured } = targets();
  const result = await runFamilyCase(familyCase("synthetic/on-disposable", log), measured);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  assert.deepEqual(log, ["open", "beforeCase disposable", "run disposable", "close"]);
});

test("a case the target does not name runs on the measured family and opens nothing", async () => {
  const { log, measured } = targets();
  await runFamilyCase(familyCase("synthetic/other", log), measured);
  assert.deepEqual(log, ["beforeCase measured", "run measured"]);
});

test("the disposable server closes when the case throws", async () => {
  const { log, measured } = targets();
  await runFamilyCase(familyCase("synthetic/on-disposable", log, true), measured);
  assert.equal(log.at(-1), "close");
});

test("a named legacy case reads the disposable adapter, and a launch failure is a stop, not a pass", async () => {
  const { log, measured } = targets();
  const seen: string[] = [];
  const legacy = {
    caseId: "RS-9/on-disposable",
    requirementId: "RS-9",
    assertion: "synthetic",
    run: ({ adapter }: { adapter: { baseUrl: string } }) => {
      seen.push(adapter.baseUrl);
      return Promise.resolve({ outcome: "pass", evidence } as never);
    },
  } as never;
  await runCase(legacy, makeContext(measured, []));
  assert.deepEqual(seen, ["http://disposable"]);
  assert.deepEqual(log, ["open", "close"]);
  const broken = {
    ...(measured as object),
    disposableTarget: { matches: () => true, open: () => Promise.reject(new Error("no launcher")) },
  } as never;
  const result = await runCase(legacy, makeContext(broken, []));
  assert.notEqual(result.outcome, "pass");
  assert.equal(seen.length, 1);
});

test("a case reads the streams the disposable server's arrangement returns, and a failed arrangement is a stop", async () => {
  const log: string[] = [];
  const seen: unknown[] = [];
  const arranged = [{ name: "arranged" }] as never;
  const target = (arrange: () => Promise<never>) =>
    ({
      baseUrl: "http://measured",
      disposableTarget: {
        matches: () => true,
        open: () =>
          Promise.resolve({
            adapter: { baseUrl: "http://disposable" } as never,
            streams: [],
            arrange,
            close: () => {
              log.push("close");
              return Promise.resolve();
            },
          }),
      },
    }) as never;
  const legacy = {
    caseId: "RS-9/on-disposable",
    requirementId: "RS-9",
    assertion: "synthetic",
    run: ({ streams }: { streams: unknown }) => {
      seen.push(streams);
      return Promise.resolve({ outcome: "pass", evidence } as never);
    },
  } as never;
  await runCase(legacy, makeContext(target(() => Promise.resolve(arranged)), []));
  assert.deepEqual(seen, [arranged]);
  const result = await runCase(legacy, makeContext(target(() => Promise.reject(new Error("restart failed"))), []));
  assert.notEqual(result.outcome, "pass");
  assert.equal(seen.length, 1);
  assert.deepEqual(log, ["close", "close"]);
});
