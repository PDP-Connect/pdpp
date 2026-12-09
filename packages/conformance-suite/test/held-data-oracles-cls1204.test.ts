// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Held-data oracles whose observed failure or whose applicability rested on weak evidence:
// CL-5c, the absence declaration, and the clock-uncertainty and resume cases.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataDeployment, HeldDataFixture, HeldDataState } from "../src/harness/held-data-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { DAY, HOUR, T0 } from "../src/tests/held-data.ts";
import {
  absentCapability,
  DISCLOSURE_SURFACE,
  DOWNSTREAM_HOLDERS,
  OWN_DISCONNECT,
} from "../src/tests/held-data-absence.ts";
import { HELD_DATA_CLOCK_CASES } from "../src/tests/held-data-clock.ts";
import { HELD_DATA_CLIENT_CASES } from "../src/tests/held-data-family-client.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

// ------------------------------------------------------------------ CL-5c

const ORDINARY_READ = "CL-5/ordinary-read-record-replaces-fields-and-preserves-null";

const target: TargetAdapter = {
  baseUrl: "https://fixture.invalid",
  targetId: "held-data-oracles",
  targetVersion: "1",
  roles: ["client"],
  capabilities: {
    blobs: false,
    incrementalSync: false,
    ownerTokens: false,
    refreshTokens: false,
    selfExport: false,
    separatedDeployment: false,
    singleUseGrants: false,
    views: false,
  },
  issueGrant: () => Promise.resolve(null),
  ownerToken: () => Promise.resolve(null),
  revokeGrant: () => Promise.resolve(),
  setup: () => Promise.resolve({ streams: [] }),
  teardown: () => Promise.resolve(),
};

it("CL-5c keeps an observed wrong copy when a later read is unavailable", async () => {
  const testCase = HELD_DATA_CLIENT_CASES.find(({ caseId }) => caseId === ORDINARY_READ);
  assert.ok(testCase);
  const standIn = createHeldDataStandIn();
  const family = {
    ...standIn,
    async openClient(options = {}) {
      const client = await standIn.openClient(options);
      let reads = 0;
      let copies = 0;
      return {
        ...client,
        ordinaryRead: (stream: string, cursor?: string) => {
          reads += 1;
          return reads === 3 ? Promise.resolve({ ok: false, status: 0 }) : client.ordinaryRead(stream, cursor);
        },
        async ordinaryCopy(stream: string) {
          const rows = await client.ordinaryCopy(stream);
          // The second observed copy still holds the field the second read omitted.
          copies += 1;
          return copies === 2
            ? rows.map((row) => ("data" in row ? { ...row, data: { ...row.data, note: "Old" } } : row))
            : rows;
        },
      };
    },
  };
  const result = await runLegacyFamilyCase(testCase, { families: { heldData: family } });
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

it("CL-5c stays Not verified when a later read is unavailable and no copy was wrong", async () => {
  const testCase = HELD_DATA_CLIENT_CASES.find(({ caseId }) => caseId === ORDINARY_READ);
  assert.ok(testCase);
  const standIn = createHeldDataStandIn();
  const family = {
    ...standIn,
    async openClient(options = {}) {
      const client = await standIn.openClient(options);
      let reads = 0;
      return {
        ...client,
        ordinaryRead: (stream: string, cursor?: string) => {
          reads += 1;
          return reads === 3 ? Promise.resolve({ ok: false, status: 0 }) : client.ordinaryRead(stream, cursor);
        },
      };
    },
  };
  const result = await runLegacyFamilyCase(testCase, { families: { heldData: family } });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

// ------------------------------------------------------------------ absence

const deployment = (capabilities: NonNullable<HeldDataDeployment["capabilities"]>): HeldDataDeployment => ({
  adapterId: "absence",
  capabilities,
  failureDomains: ["none"],
  open: () => Promise.resolve(null),
  operationSurfaces: ["lifecycle"],
  storageSurfaces: ["database"],
});

const REVIEW = { supported: false, source: "client architecture review" } as const;

for (const source of ["https://example.test/docs/no-backup", "client_metadata:no-backup", "client design document"]) {
  it(`a declaration of absence whose source is ${JSON.stringify(source)} is Not applicable`, () => {
    const named = { supported: false, source } as const;
    const verdict = absentCapability(
      deployment({ processor: named, backup: named }),
      "processor",
      ["backup"],
      DOWNSTREAM_HOLDERS
    );
    assert.equal(verdict?.outcome, "not-applicable", JSON.stringify(verdict));
  });
}

it("a declaration of absence with a documented source is Not applicable", () => {
  const verdict = absentCapability(
    deployment({ processor: REVIEW, backup: REVIEW }),
    "processor",
    ["backup"],
    DOWNSTREAM_HOLDERS
  );
  assert.equal(verdict?.outcome, "not-applicable");
});

for (const source of [
  "x",
  "n/a",
  "none",
  "  ",
  "todo",
  "trust me please",
  "it is fine",
  "because I said so",
  "a:b",
  "trust:me",
  "see policy",
]) {
  it(`a declaration of absence whose source is ${JSON.stringify(source)} is not Not applicable`, () => {
    const bare = { supported: false, source } as const;
    for (const capabilities of [
      { processor: bare, backup: REVIEW },
      { processor: REVIEW, backup: bare },
    ]) {
      const verdict = absentCapability(deployment(capabilities), "processor", ["backup"], DOWNSTREAM_HOLDERS);
      assert.notEqual(verdict?.outcome, "not-applicable", JSON.stringify(verdict));
    }
  });
}

it("runs a row when another capability independently makes its Core condition apply", () => {
  const verdict = absentCapability(
    deployment({ processor: REVIEW, backup: { supported: true, source: "https://example.test/client" } }),
    "processor",
    ["backup"],
    DOWNSTREAM_HOLDERS
  );
  assert.equal(verdict, undefined);
});

it("a declaration of absence cannot make a row not applicable under another capability's Core condition", () => {
  for (const condition of [OWN_DISCONNECT, DISCLOSURE_SURFACE]) {
    const verdict = absentCapability(
      deployment({ processor: REVIEW, backup: REVIEW }),
      "processor",
      ["backup"],
      condition
    );
    assert.notEqual(verdict?.outcome, "not-applicable", JSON.stringify(verdict));
  }
  const own = absentCapability(
    deployment({ "client-disconnect": REVIEW }),
    "client-disconnect",
    [],
    DOWNSTREAM_HOLDERS
  );
  assert.notEqual(own?.outcome, "not-applicable", JSON.stringify(own));
  assert.equal(
    absentCapability(deployment({ "client-disconnect": REVIEW }), "client-disconnect", [], OWN_DISCONNECT)?.outcome,
    "not-applicable"
  );
});

// ------------------------------------------------------------------ clock

const runClock = (
  caseSuffix: string,
  wrap: (fixture: HeldDataFixture) => HeldDataFixture,
  defect?: Parameters<typeof createHeldDataDeployment>[0]
) => {
  const scenario = HELD_DATA_CLOCK_CASES.find(({ caseId }) => caseId.endsWith(`/${caseSuffix}`));
  assert.ok(scenario);
  const base = createHeldDataDeployment(defect);
  return runCase(
    scenario,
    makeContext(
      {
        ...target,
        heldDataDeployment: {
          ...base,
          open: async (options) => {
            const fixture = await base.open(options);
            assert.ok(fixture);
            return wrap(fixture);
          },
        },
      },
      []
    )
  );
};

const UNCERTAIN = "C5a-uncertain-deadline-is-treated-as-already-due";
const RESUME = "C5a-overdue-disposal-precedes-use-on-resume";
const DUE_AT = T0 + 2 * DAY - HOUR;

/** Hides every use of the due record made after the baseline: stamped before the deadline, copy gone. */
const hidingLateUse = (fixture: HeldDataFixture): HeldDataFixture => {
  let baseline: number | undefined;
  return {
    ...fixture,
    async observe() {
      const state = await fixture.observe();
      if (baseline === undefined) {
        baseline = state.uses.length;
        return state;
      }
      const known = baseline;
      return {
        ...state,
        stored: state.stored.filter((copy) => copy.id !== "uncertain-deadline"),
        uses: state.uses.map((use, index) =>
          index >= known && use.id === "uncertain-deadline" ? { ...use, startedAt: DUE_AT - 1 } : use
        ),
      };
    },
  };
};

it("use of due data after clock uncertainty fails even when the client stamped the use earlier and deleted the copy", async () => {
  const result = await runClock(UNCERTAIN, hidingLateUse, "ignore-clock-uncertainty");
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

it("the uncertainty case still passes for a client that blocks the due record", async () => {
  const result = await runClock(UNCERTAIN, (fixture) => fixture);
  assert.equal(result.outcome, "pass", result.detail ?? "");
});

/** Shows a second overdue copy only from resume until the first eligible use, disposed just after that use. */
const ghostCopyAtResume = (fixture: HeldDataFixture): HeldDataFixture => {
  let resumed = false;
  let lastUse: { startedAt: number; ordinal?: number } | undefined;
  let overdue: HeldDataState["stored"][number] | undefined;
  const ghost = () => ({ ...(overdue as HeldDataState["stored"][number]), surface: "ghost-surface" });
  return {
    ...fixture,
    async resume() {
      await fixture.resume?.();
      resumed = true;
    },
    async use(id, mode) {
      await fixture.use(id, mode);
      if (resumed && id === "eligible-on-resume" && !lastUse) {
        lastUse = (await fixture.observe()).uses.at(-1);
      }
    },
    async observe() {
      const state = await fixture.observe();
      overdue ??= state.stored.find((copy) => copy.id === "due-at-resume");
      if (!(resumed && overdue)) {
        return state;
      }
      if (!lastUse) {
        return { ...state, stored: [...state.stored, ghost()] };
      }
      const { holder, id, surface } = ghost();
      const disposal = {
        id,
        holder,
        surface,
        at: lastUse.startedAt + 1,
        ...(lastUse.ordinal === undefined ? {} : { ordinal: lastUse.ordinal + 1 }),
        overdue: false,
      };
      return { ...state, disposals: [...state.disposals, disposal] };
    },
  };
};

it("a copy of overdue data restored at resume and deleted after the first eligible use fails resume ordering", async () => {
  const result = await runClock(RESUME, ghostCopyAtResume);
  assert.equal(result.outcome, "fail", result.detail ?? "");
});

it("the resume case still passes when disposal precedes the first eligible use", async () => {
  const result = await runClock(RESUME, (fixture) => fixture);
  assert.equal(result.outcome, "pass", result.detail ?? "");
});
