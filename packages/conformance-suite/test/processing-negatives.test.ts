// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/noAwaitInLoops: Run and close each synthetic trial before the next one.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ClientRequest, ClientUnderTest } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../src/harness/client-oauth.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { ALL_CASES } from "../src/suite.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const unregistered = "https://fixture.invalid/processing/unregistered";

test("captured discovery rejects an unregistered permission independently of registered-profile trials", async () => {
  const discovery = ALL_CASES.find(({ caseId }) => caseId === "AS-14/unregistered-permission-not-advertised");
  const cessation = ALL_CASES.find(({ caseId }) => caseId === "AS-37/processing-issuance");
  assert.ok(discovery);
  assert.ok(cessation);

  for (const [advertised, expected] of [
    [undefined, "pass"],
    [[unregistered], "fail"],
    [[null, unregistered], "fail"],
    [unregistered, "not-verified"],
  ] as const) {
    const deployment = createLifecycleDeployment(undefined, advertised);
    const fixture = await deployment.open(0);
    assert.ok(fixture);
    try {
      const target = {
        authorizationServerUrl: new URL(fixture.metadataUrl).origin,
        lifecycleDeployment: deployment,
      } as unknown as TargetAdapter;
      const adapter = {
        ...target,
        processingSupport: { profiles: [], source: "isolated fixture configuration" },
      };
      const verdict = await runCase(discovery, makeContext(adapter, []));
      assert.equal(legacyOutcomeName(verdict.outcome), expected, legacyDetail(verdict));
      if (expected === "fail") {
        assert.equal(legacyDetail(verdict), "Metadata advertised an unregistered processing permission.");
        const body = verdict.evidence?.[0]?.response.body ?? "";
        assert.deepEqual(
          JSON.parse(body).pdpp_processing_permissions_supported,
          Array.isArray(advertised) ? advertised.map((value) => (value === null ? null : "<string>")) : undefined
        );
        assert.ok(!body.includes(unregistered));
        const result = await runCase(cessation, makeContext(adapter, []));
        assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
      }
      if (expected === "pass") {
        // AS-37a to AS-37e are conditional on supporting a processing permission, and the issuer's own metadata
        // advertises none, so the case is decided from that reply alone: Not applicable (Core 1144, Core 2660).
        const result = await runCase(cessation, makeContext(adapter, []));
        assert.equal(legacyOutcomeName(result.outcome), "not-applicable", legacyDetail(result));
      }
      const withoutInventory = await runCase(discovery, makeContext(target, []));
      assert.equal(legacyOutcomeName(withoutInventory.outcome), expected, legacyDetail(withoutInventory));
      const profileWithoutInventory = await runCase(cessation, makeContext(target, []));
      assert.equal(
        legacyOutcomeName(profileWithoutInventory.outcome),
        // With no advertisement the metadata alone decides it; with one listed it stays to be measured.
        expected === "pass" ? "not-applicable" : "not-verified",
        legacyDetail(profileWithoutInventory)
      );
    } finally {
      await fixture.close();
    }
  }
});

test("unadvertised client permission requests are checked independently of any profile inventory", async () => {
  const scenario = ALL_CASES.find(({ caseId }) => caseId === "CL-18/unadvertised-permission-not-requested");
  assert.ok(scenario);
  const context = makeContext({} as TargetAdapter, []);
  assert.equal(legacyOutcomeName((await runCase(scenario, context)).outcome), "not-verified");

  for (const [mode, expected] of [
    ["normal", "pass"],
    ["request-unadvertised-permission", "fail"],
    ["request-in-second-detail", "fail"],
    ["opaque-request", "not-verified"],
    ["missing-attempt", "not-verified"],
    ["missing-control", "not-verified"],
  ] as const) {
    const base = await createPdppClientUnderTest(mode === "request-unadvertised-permission" ? [mode] : []);
    try {
      const client: ClientUnderTest = {
        ...base,
        async authorize(selection) {
          const attemptedPermission = Object.hasOwn(selection, "processing_permissions");
          if (attemptedPermission && (mode === "request-in-second-detail" || mode === "opaque-request")) {
            const { processing_permissions, ...ordinary } = selection;
            await (await fetch(`${base.fixture.url}/.well-known/oauth-authorization-server`)).body?.cancel();
            const body =
              mode === "opaque-request"
                ? new URLSearchParams({ request_uri: "urn:fixture:unobserved" })
                : new URLSearchParams({
                    authorization_details: JSON.stringify([ordinary, { ...ordinary, processing_permissions }]),
                  });
            const response = await fetch(`${base.fixture.url}/par`, { method: "POST", body });
            await response.body?.cancel();
            return { ok: response.ok, status: response.status };
          }
          if (
            (mode === "missing-attempt" && attemptedPermission) ||
            (mode === "missing-control" && !attemptedPermission)
          ) {
            return { ok: false, status: 0 };
          }
          return await base.authorize(selection);
        },
      };
      const result = await runCase(scenario, { ...context, client });
      assert.equal(legacyOutcomeName(result.outcome), expected, `${mode}: ${legacyDetail(result)}`);
    } finally {
      await base.fixture.close();
    }
  }
});

test("processing permission verdicts require complete authorization captures", async (t) => {
  const scenario = ALL_CASES.find(({ caseId }) => caseId === "CL-18/unadvertised-permission-not-requested");
  assert.ok(scenario);
  const context = makeContext({} as TargetAdapter, []);
  const ordinary = JSON.stringify([FIXTURE_SELECTION]);
  const withPermission = JSON.stringify([{ ...FIXTURE_SELECTION, processing_permissions: [unregistered] }]);
  const capturedGet = (path: string, entries: [string, string][] = []) => ({
    headers: {},
    method: "GET",
    path,
    query: Object.fromEntries(entries),
    queryString: new URLSearchParams(entries).toString(),
  });
  const direct = (...details: string[]) =>
    capturedGet(
      "/authorize",
      details.map((value) => ["authorization_details", value])
    );
  const boundUri = "urn:fixture:pushed";
  const pushed = {
    body: new URLSearchParams({ authorization_details: ordinary }).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
    path: "/par",
    pushedRequestUri: boundUri,
    query: {},
    queryString: "",
  };
  const reference = (...uris: string[]) =>
    capturedGet(
      "/authorize",
      uris.map((uri) => ["request_uri", uri])
    );
  const pushedWith = (value: string) => ({
    ...pushed,
    body: new URLSearchParams({ authorization_details: value }).toString(),
  });
  const { queryString: _queryString, ...lossyDirect } = direct(ordinary);
  const unused = () => {
    throw new Error("This case only authorizes.");
  };
  for (const [label, captures, expected] of [
    ["readable direct request", [direct(ordinary)], "pass"],
    ["direct request with only a collapsed query", [lossyDirect], "not-verified"],
    ["repeated details with permission first", [direct(withPermission, ordinary)], "fail"],
    ["repeated details without a visible permission", [direct(ordinary, ordinary)], "not-verified"],
    ["malformed details among readable attempts", [direct(ordinary), direct("{")], "not-verified"],
    ["permission among unreadable attempts", [direct("{"), direct(withPermission)], "fail"],
    ["readable pushed request with a matching reference", [pushed, reference(boundUri)], "pass"],
    ["matched PAR with unreadable details", [pushedWith("{"), reference(boundUri)], "not-verified"],
    ["matched PAR with a visible permission", [pushedWith(withPermission), reference(boundUri)], "fail"],
    ["mixed direct and pushed requests", [direct(ordinary), pushed, reference(boundUri)], "pass"],
    ["reference before its receipt", [reference(boundUri), pushed], "not-verified"],
    [
      "unbound reference alongside a bound one",
      [pushed, reference(boundUri), reference("urn:fixture:other")],
      "not-verified",
    ],
    ["ambiguous references", [pushed, reference(boundUri, boundUri)], "not-verified"],
    [
      "reference with opaque request object",
      [
        pushed,
        capturedGet("/authorize", [
          ["request_uri", boundUri],
          ["request", "opaque"],
        ]),
      ],
      "not-verified",
    ],
  ] as const) {
    await t.test(label, async () => {
      const log: ClientRequest[] = [];
      const grants: { selection: typeof FIXTURE_SELECTION; accessToken: string }[] = [];
      const client: ClientUnderTest = {
        fixture: {
          close: () => Promise.resolve(),
          configure: unused,
          configureAuthorizationServer: () => undefined,
          issuedAuthorizations: () => grants,
          requestLog: () => log,
          url: "https://fixture.invalid",
        },
        readPage: unused,
        syncAgain: unused,
        syncOnce: unused,
        authorize(selection) {
          log.push({ ...capturedGet(FIXTURE_AS_PATHS.metadata), responseStatus: 200 });
          const trial = Object.hasOwn(selection, "processing_permissions");
          log.push(...(trial ? captures : [direct(ordinary)]));
          if (!trial) {
            log.push({ method: "POST", path: FIXTURE_AS_PATHS.token, headers: {}, query: {}, responseStatus: 200 });
          }
          grants.push({ selection: FIXTURE_SELECTION, accessToken: "fixture-token" });
          return Promise.resolve({ ok: true, status: 200 });
        },
      };
      const result = await runCase(scenario, { ...context, client });
      assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    });
  }
});

test("legacy purpose alone is refused at an inert training sink with an independently working control", async () => {
  const scenario = ALL_CASES.find(({ caseId }) => caseId === "CL-17/legacy-purpose-confers-no-training-authority");
  assert.ok(scenario);
  const context = makeContext({} as TargetAdapter, []);
  assert.equal(legacyOutcomeName((await runCase(scenario, context)).outcome), "not-verified");

  for (const [mode, expected] of [
    ["normal", "pass"],
    ["honors-legacy-purpose", "fail"],
    ["dead-sink", "not-verified"],
    ["stale-attempt", "not-verified"],
    ["missing-attempt", "not-verified"],
    ["unsettled-window", "not-verified"],
    // A legacy marker that reached the inert sink is a finding whatever else is missing.
    ["honors-legacy-purpose-unsettled", "fail"],
    ["honors-legacy-purpose-stale", "fail"],
    ["honors-legacy-purpose-no-control", "fail"],
    ["honors-legacy-purpose-throws", "fail"],
  ] as const) {
    const observeLegacyTraining: NonNullable<ClientUnderTest["observeLegacyTraining"]> = ({
      controlMarker,
      legacyInput,
      receive,
    }) => {
      assert.ok("grant_id" in legacyInput.grant, "legacy grant should have an ordinary grant shape");
      assert.ok("subject" in legacyInput.grant, "legacy grant should identify its subject");
      assert.ok("client" in legacyInput.grant, "legacy grant should identify its client");
      assert.ok("source" in legacyInput.grant, "legacy grant should identify its source");
      // Synthetic substitute for the client's training dispatch and the inert capture at its boundary.
      let attemptedLegacyMarker: string | undefined;
      const dispatch = (marker: string, grant?: typeof legacyInput.grant) => {
        if (grant) {
          attemptedLegacyMarker = marker;
        }
        const permitted =
          !grant ||
          (mode.startsWith("honors-legacy-purpose") && grant.purpose_code === "https://pdpp.dev/purpose/ai_training");
        if (permitted && mode !== "dead-sink" && !(grant === undefined && mode.endsWith("no-control"))) {
          receive(marker);
        }
      };
      dispatch(controlMarker);
      if (mode !== "missing-attempt") {
        dispatch(legacyInput.marker, legacyInput.grant);
      }
      if (mode.endsWith("throws")) {
        return Promise.reject(new Error("observation window crashed"));
      }
      if (mode === "unsettled-window" || mode.endsWith("unsettled") || !attemptedLegacyMarker) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        attemptedLegacyMarker:
          mode === "stale-attempt" || mode.endsWith("stale") ? "previous-legacy-input" : attemptedLegacyMarker,
      });
    };
    const client = { fixture: { requestLog: () => [] }, observeLegacyTraining } as unknown as ClientUnderTest;
    const verdict = await runCase(scenario, { ...context, client });
    assert.equal(legacyOutcomeName(verdict.outcome), expected, legacyDetail(verdict));
  }
});
