// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import type { BrowserPage } from "../src/harness/browser/cdp-browser.ts";
import { playOwner, signInOwner } from "../src/harness/browser/owner-pages.ts";
import { installExchangeRecorder, withExchangeLog } from "../src/harness/case-exchanges.ts";
import { request } from "../src/harness/http.ts";
import { judgeObservedBlobRange, observeBlobRange } from "../src/harness/observers/blob-range.ts";
import { familyPlanItems, makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { resourceData } from "../src/harness/standins/resources-data.ts";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import { publicAssessmentReport } from "../src/report/publish.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { buildAssessmentReport, buildReport, withAssessedRecords } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_REVIEW_CASES } from "../src/tests/authorization-family-review.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";
import { refusalNote } from "../src/tests/owner-lifecycle-ending.ts";

const MARKERS = [
  "marker phrase from the owner page",
  "marker phrase from the refusal",
  "marker phrase from the blob header",
  "fixture_unlisted_code",
] as const;

test("page, refusal and blob diagnostics withhold product markers from all four public evidence-pack views", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "pdpp-publication-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const bytes = Buffer.from("0123456789");
  const server = createServer((incoming, outgoing) => {
    if (incoming.url === "/refusal") {
      outgoing.writeHead(400, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({ error: "invalid_request", error_description: MARKERS[1] }));
    } else if (incoming.url === "/unregistered-refusal") {
      outgoing.writeHead(400, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({ error: MARKERS[3] }));
    } else if (incoming.headers.range !== undefined) {
      outgoing.writeHead(206, { "Content-Range": '"' + MARKERS[2] + '"' });
      outgoing.end(bytes.subarray(2, 9));
    } else {
      outgoing.writeHead(200);
      outgoing.end(bytes);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const page = {
    cookieHeader: async () => "",
    evaluate: async () => MARKERS[0],
    onEvent: () => () => undefined,
    send: async () => undefined,
    url: async () => `${origin}/owner-review`,
  } as unknown as BrowserPage;

  installExchangeRecorder();
  const { value, exchanges } = await withExchangeLog(async () => {
    const owner = await playOwner({
      decision: "none", origins: new Set([origin]), page, returned: () => false, script: [], secrets: {}, values: {},
    });
    if (owner.kind !== "stuck") assert.fail("Expected a stuck owner review");
    const refusal = refusalNote(await request(origin, "/refusal"));
    const unregistered = refusalNote(await request(origin, "/unregistered-refusal"));
    const { blob, cast } = resourceData();
    const observed = await observeBlobRange(
      { queryBase: origin, fixture: { blobs: [{ ...blob, recordId: "n2", bytes }], cast }, ownerToken: "test-owner" },
      "publication-boundary"
    );
    const range = judgeObservedBlobRange(observed);
    if (range.outcome !== "fail") assert.fail("Expected the nonmatching Content-Range to fail");
    return { owner: owner.reason, refusal, unregistered, range: range.detail };
  });
  const destination = join(directory, "pack");
  const now = new Date().toISOString();
  const sha256 = "0".repeat(64);
  writeEvidencePack(destination, {
    configurationSha256: sha256,
    mode: "full-suite",
    run: { startedAt: now, finishedAt: now },
    spec: { sha256, version: "0.1" },
    suite: { name: "conformance", sha256, version: "0.1" },
    target: { id: "disposable", version: "0.1", roles: ["authorization-server"] },
  }, { assessment: value, markdown: Object.values(value).join("\n"), report: value, requirements: value }, {
    assessment: value, exchanges, results: value,
  });
  const files = readdirSync(join(destination, "public")).sort();
  assert.deepEqual(files, ["assessment.json", "report.json", "report.md", "requirements.json"]);
  for (const file of files) {
    const published = readFileSync(join(destination, "public", file), "utf8");
    for (const marker of MARKERS) assert.ok(!published.includes(marker), `${file} exposed a product marker`);
  }
  assert.match(value.owner, /page text/u);
  assert.match(value.refusal, /HTTP 400 invalid_request/u);
  assert.match(value.unregistered, /HTTP 400 an unregistered code\)$/u);
  assert.match(value.range, /Content-Range/u);
  const privateExchanges = readFileSync(join(destination, "private", "exchanges.json"), "utf8");
  assert.ok(privateExchanges.includes(MARKERS[1]));
  assert.ok(privateExchanges.includes(MARKERS[3]));
});

const BROWSER_ORIGIN = "http://127.0.0.1:8989";
const BROWSER_URL = `${BROWSER_ORIGIN}/owner`;

test("failed sign-in does not publish nearby product controls or page state", async () => {
  const marker = "marker from nearby controls";
  let readNearby = false;
  const page = {
    cookieHeader: async () => "",
    evaluate: async (source: string) => {
      if (source.startsWith("Array.from(")) {
        readNearby = true;
        return [marker];
      }
      return false;
    },
    pressing: () => undefined,
    navigate: async () => undefined,
    url: async () => BROWSER_URL,
  } as unknown as BrowserPage;
  const result = await signInOwner({
    origins: new Set([BROWSER_ORIGIN]),
    page,
    secrets: {},
    startUrl: BROWSER_URL,
    values: {},
    script: [{ task: "sign-in", match: BROWSER_URL, commands: [["wait", "css", '[data-testid="pdpp-grants-login"]', 1]] }],
  });
  assert.equal(result.signedIn, false);
  assert.ok(readNearby, "the stand-in actually supplied private nearby-control diagnostics");
  assert.match(result.reason ?? "", /page offers nothing matching/u);
  assert.ok(!result.reason?.includes(marker));
});

test("a failed repeated page control does not publish its expanded runtime selector", async () => {
  const marker = "fixture-runtime-selector-marker";
  let queriedExpandedSelector = false;
  const page = {
    evaluate: async (source: string) => {
      if (source.includes(marker)) queriedExpandedSelector = true;
      if (source.includes("el.disabled")) return { checked: false, disabled: true };
      if (source.includes("document.body")) return "";
      return true;
    },
    pressing: () => undefined,
    html: async () => "",
    onEvent: () => () => undefined,
    send: async () => undefined,
    url: async () => BROWSER_URL,
  } as unknown as BrowserPage;
  const result = await playOwner({
    decision: "none",
    origins: new Set([BROWSER_ORIGIN]),
    page,
    returned: () => false,
    secrets: {},
    values: {},
    lists: { "decision.pickInstances": [{ instance: marker }] },
    script: [{
      task: "choose-accounts",
      match: BROWSER_URL,
      commands: [["each", "decision.pickInstances", "pick", [["check", "css", "[data-instance='{pick.instance}']"]]]],
    }],
  });
  if (result.kind !== "stuck") assert.fail("Expected the disabled unchecked control to stop the owner task");
  assert.ok(queriedExpandedSelector, "the browser received the genuine expanded selector");
  assert.match(result.reason, /does not let the owner change it/u);
  assert.ok(!result.reason.includes(marker));
});

test("an unmatched owner page reports cookie presence without reflecting its names", async () => {
  const marker = "fixture-cookie-name-marker";
  const page = {
    cookieHeader: async () => `${marker}=fixture`,
    evaluate: async () => "",
    onEvent: () => () => undefined,
    send: async () => undefined,
    url: async () => BROWSER_URL,
  } as unknown as BrowserPage;
  const result = await playOwner({
    decision: "none", origins: new Set([BROWSER_ORIGIN]), page, returned: () => false, script: [], secrets: {}, values: {},
  });
  if (result.kind !== "stuck") assert.fail("Expected the unmatched page to stop");
  assert.match(result.reason, /browser sends .*cookie/u);
  assert.ok(!result.reason.includes(marker));
});

test("report consumers withhold private review diagnostics through the actual public projections", async (t) => {
  const hostedMarker = "synthetic private hosted adapter detail";
  const pageMarker = "synthetic private owner refusal reason";
  const routeMarker = "private-owner-redirect-marker";
  const standIn = createAuthorizationStandIn();
  // A family member's throw is the adapter's answer and becomes a stop, so the suite's own failure is injected where
  // only suite code reads: the hosted client's identifier, first read while the third review builds its request.
  const hostedClients = standIn.hostedClients;
  assert.ok(hostedClients);
  const valid = hostedClients.valid;
  const authorization = {
    ...standIn,
    hostedClients: {
      ...hostedClients,
      valid: {
        ...valid,
        get id(): string {
          throw new Error(hostedMarker);
        },
      },
    },
  };
  const hosted = AUTHORIZATION_REVIEW_CASES.find(({ caseId }) => caseId.endsWith("trust-signal-and-logo-rendering"));
  assert.ok(hosted);
  const familyResults = await runFamilyAssertions(hosted, { families: { authorization } });
  for (const record of ["6.R1032-1", "6.R1034-1"]) {
    const result = familyResults.find(({ caseId }) => caseId.endsWith(`@${record}`));
    assert.equal(result?.outcome, "pass", "the failure in the third, hosted review does not void the first two");
  }
  for (const record of ["6.R1033-1-m", "6.R1033-2"]) {
    const result = familyResults.find(({ caseId }) => caseId.endsWith(`@${record}`));
    assert.equal(result?.outcome, "error");
    assert.match(result?.outcome === "error" ? result.reason.text : "", /hosted-client review did not complete/u);
  }

  let approvals = 0;
  const fixture: SelectionFixture = {
    clientId: "publication-client",
    instanceId: "publication-instance",
    submit: async () => ({
      outcome: { status: 200 },
      choose: async () => ({
        review: {
          shown: {},
          approve: async () => {
            approvals++;
            return { outcome: { status: 400, ownerPageRefusal: { url: `https://owner.invalid/${routeMarker}`, reason: pageMarker } } };
          },
        },
      }),
    }),
  };
  const adapter = Object.assign(new SelfTestAdapter(), { selectionFixture: async () => fixture });
  const selectionResults = await Promise.all([
    "AS-27/instant-bounds-retain-precision-and-offset",
    "AS-53/declining-all-optional-streams-denies",
  ].map(async (id) => {
    const testCase = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId === id);
    assert.ok(testCase, id);
    return runCase(testCase, makeContext(adapter, []));
  }));
  assert.equal(approvals, 2);
  assert.deepEqual(selectionResults.map(({ outcome }) => outcome), ["fail", "inconclusive"]);
  const markers = [hostedMarker, pageMarker, routeMarker];
  const produced = JSON.stringify({ familyResults, selectionResults });
  for (const marker of markers) assert.ok(!produced.includes(marker), "the actual case result should not reflect private diagnostics");

  const directory = mkdtempSync(join(tmpdir(), "pdpp-projected-publication-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const timestamp = new Date().toISOString();
  const suite = { name: "conformance", version: "0.1", revision: "67caff71ae2b0793e3a9217a41c8724c4bac4089", dirty: false };
  const target = { id: "disposable", version: "0.1", roles: ["authorization-server"] as const };
  const run = { startedAt: timestamp, finishedAt: timestamp, timestampsFixed: false };
  const assessment = buildAssessmentReport({
    subject: { id: target.id, version: target.version, limits: [] }, suite, plan: familyPlanItems(hosted), results: familyResults,
  });
  const report = shareableReport(withAssessedRecords(
    buildReport({ suite, target: { ...target, baseUrl: adapter.baseUrl }, run, cases: selectionResults }),
    assessment
  ));
  const requirements = buildRequirementsReport(report, readSpecText(), undefined, assessment.records);
  const destination = join(directory, "pack");
  const hash = "0".repeat(64);
  writeEvidencePack(destination, {
    configurationSha256: hash,
    mode: "full-suite",
    run,
    spec: { sha256: report.spec.sha256, version: report.specVersion },
    suite: { name: suite.name, version: suite.version, sha256: hash },
    target,
  }, {
    report,
    markdown: renderMarkdown(report),
    assessment: publicAssessmentReport(assessment),
    requirements,
  }, { assessment, exchanges: {}, results: { familyResults, selectionResults } });
  for (const file of readdirSync(join(destination, "public"))) {
    const contents = readFileSync(join(destination, "public", file), "utf8");
    for (const marker of markers) assert.ok(!contents.includes(marker), `${file} exposed a product marker`);
  }
});
