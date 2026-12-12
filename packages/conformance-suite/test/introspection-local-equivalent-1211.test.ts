// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A co-located product changes the state its resource server resolves in its own process (a stored token kind, a stored
// grant document) instead of asking a cooperating authorization server to change an answer. Its facet declares
// `localEquivalent` and stops, with a typed reason, for any change it cannot make. The cases then judge each read from the
// product's HTTP answer alone: no RS-to-AS call is required, and a change the facet cannot make leaves its record not run.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { IntrospectionAnswerChange, ResourceFault, ResourcesFamily } from "../src/harness/families/resources.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import {
  CACHED_INTROSPECTION_RESTORE_CASE,
  PRE_LOCK_READER_CASE,
  SEPARATED_HANDLE_CASE,
} from "../src/tests/resource-family-introspection.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const MANIFEST = {
  kind: "role-manifest",
  source: "synthetic AS/RS role inventory",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;
const APPLICABILITY = { topology: { state: "co-located", evidence: [MANIFEST] } } as const;

const KIND = "8.1-4/rs-enforces-activity-and-kind-from-the-answer";
const CONTEXT = "8.L2006b/rs-enforces-the-grant-context-from-the-answer";
const READER = "8.L2419a/co-located-reader-refuses-a-pre-lock-grant";
/** The changes a Vana throwaway server can make in its stored state. */
const STORED: ReadonlySet<IntrospectionAnswerChange> = new Set([
  "kind-unknown",
  "kind-case",
  "floor-not-granted",
  "floor-not-array",
  "floor-absent",
  "floor-non-string",
  "floor-duplicate",
  "grant-major",
  "inactive",
  "declaration-revision",
  "floor-emptied",
]);

/** The stand-in's facet, declared co-located: it records no calls and makes only the stored changes. */
type Trace = ResourcesFamily["introspection"] extends infer F ? (F extends { outbound?: infer O } ? O : never) : never;

/** A host trace of the server's connect calls: `connects` is what it opened while the case ran. DNS is excepted by the suite. */
const trace = (connects: readonly { family: string; address: string; port: number }[] = []): NonNullable<Trace> => {
  let seen = 0;
  return { mark: async () => (seen += 1), since: async () => connects };
};

function colocated(
  resources: ResourcesFamily,
  declared = true,
  outbound: Trace | null = trace(),
  stored: ReadonlySet<IntrospectionAnswerChange> = STORED
): ResourcesFamily {
  const facet = resources.introspection;
  assert.ok(facet);
  return {
    ...resources,
    openSeparatedResources: undefined,
    introspection: {
      ...facet,
      ...(declared ? { localEquivalent: true as const } : {}),
      ...(outbound ? { outbound } : {}),
      calls: () => [],
      answer: (token: string, change: IntrospectionAnswerChange, selector?: string) => {
        if (!stored.has(change)) {
          throw stop.control(`resources.introspection.answer.${change}`, "A cooperating authorization server control");
        }
        return facet.answer(token, change, selector);
      },
    },
  } as unknown as ResourcesFamily;
}

async function outcomeRows(caseId: string, persistedReader = true) {
  const probe = [...RESOURCE_CASES, PRE_LOCK_READER_CASE].find((item) => item.caseId === caseId);
  assert.ok(probe, caseId);
  const resources = await startResourceStandIn(undefined, undefined, { persistedReader });
  try {
    const rows = await runFamilyAssertions(probe, {
      families: { resources: colocated(resources) },
      applicability: APPLICABILITY,
    });
    return Object.fromEntries(
      rows.map((row) => [row.caseId.slice(caseId.length + 1), row as unknown as { outcome: string; observedPass?: true; reason?: { code: string } }])
    );
  } finally {
    await resources.close();
  }
}

async function outcomes(
  caseId: string,
  fault?: ResourceFault,
  declared = true,
  outbound: Trace | null = trace(),
  stored: ReadonlySet<IntrospectionAnswerChange> = STORED
) {
  const probe = [...RESOURCE_CASES, PRE_LOCK_READER_CASE].find((item) => item.caseId === caseId);
  assert.ok(probe, caseId);
  const resources = await startResourceStandIn(undefined, undefined, { persistedReader: true });
  try {
    resources.fault(fault);
    const rows = await runFamilyAssertions(probe, {
      families: { resources: colocated(resources, declared, outbound, stored) },
      applicability: APPLICABILITY,
    });
    return Object.fromEntries(rows.map((row) => [row.caseId.slice(caseId.length + 1), row.outcome]));
  } finally {
    await resources.close();
  }
}

test("a stored required_fields entry the grant does not list is refused from the product's answer alone", async () => {
  const clean = await outcomes(CONTEXT);
  // The malformed floors are stored changes (isolated control): each record is decided by the read's answer.
  for (const id of ["8.3-12", "8.3-13", "8.3-14", "8.L2426a"]) {
    assert.equal(clean[id], "pass", id);
  }
  assert.equal(clean["8.L2006b"], "not-applicable");
  assert.equal(clean["8.L2002d"], "not-applicable");
  assert.equal(clean["8.3-7"], "not-applicable");
  assert.equal(clean["8.3-17b"], "not-applicable");
  assert.equal((await outcomes(CONTEXT, "8.3-13"))["8.3-13"], "fail");
  for (const fault of ["8.3-12", "8.3-14"] as const) {
    assert.equal((await outcomes(CONTEXT, fault))[fault], "fail", fault);
  }
});

test("a stored grant with no required_fields at all is the reader's pre-lock shape, judged under 8.L2419a", async () => {
  // A one-record case reports its row under the case id alone.
  assert.equal((await outcomeRows(READER))[""]?.outcome, "pass");
  // A server whose reader lets the pre-lock grant through to the floor check fails the reader's row.
  assert.equal((await outcomeRows(READER, false))[""]?.outcome, "fail");
  // Without the co-located declaration the reader case is not run.
  assert.equal((await outcomes(READER, undefined, false))[""], "not-run");
  const clean = await outcomeRows(CONTEXT);
  // RS-30a and RS-30b are measured in full: the missing-list arm is the same isolated-control read as 8.3-15.
  for (const id of ["RS-30a", "RS-30b"]) {
    assert.equal(clean[id]?.outcome, "pass", id);
  }
  // A seeded floor fault on a malformed arm, or on the missing-list arm, fails RS-30b.
  assert.equal((await outcomes(CONTEXT, "8.3-14"))["RS-30b"], "fail");
  const served = await outcomes(CONTEXT, "8.3-15");
  assert.equal(served["RS-30a"], "fail");
  assert.equal(served["RS-30b"], "fail");
});

test("a current grant with one StreamGrant missing required_fields is refused 403 grant_invalid (8.3-15, isolated control)", async () => {
  // The other StreamGrant keeps its floor, so the reader's pre-lock rule does not answer first.
  assert.equal((await outcomes(CONTEXT))["8.3-15"], "pass");
  // A server that serves the read under the missing member fails 8.3-15.
  assert.equal((await outcomes(CONTEXT, "8.3-15"))["8.3-15"], "fail");
});

test("without the stored floor changes the malformed-floor records stay not run", async () => {
  const narrow = new Set(STORED);
  for (const change of ["floor-not-array", "floor-absent", "floor-non-string", "floor-duplicate"] as const) narrow.delete(change);
  const rows = await outcomes(CONTEXT, undefined, true, trace(), narrow);
  for (const id of ["8.3-12", "8.3-14", "8.3-15", "8.L2426a"]) {
    assert.equal(rows[id], "not-run", id);
  }
  assert.equal(rows["8.3-13"], "pass");
});

test("the separated-only records are not applicable only after the server's connections were measured", async () => {
  const connected = await outcomes(CONTEXT, undefined, true, trace([{ family: "inet", address: "10.0.0.7", port: 8443 }]));
  const unmeasured = await outcomes(CONTEXT, undefined, true, null);
  const dns = await outcomes(CONTEXT, undefined, true, trace([{ family: "inet", address: "127.0.0.53", port: 53 }]));
  for (const id of ["8.L2002d", "8.3-7", "8.3-17b"]) {
    assert.notEqual(connected[id], "not-applicable", `${id} with a connection`);
    assert.notEqual(unmeasured[id], "not-applicable", `${id} unmeasured`);
    assert.equal(dns[id], "not-applicable", `${id} with only DNS`);
  }
});

test("a stored unrecognized or case-differing token kind is refused from the product's answer alone", async () => {
  const clean = await outcomes(KIND);
  assert.equal(clean["8.3-19"], "pass");
  assert.equal(clean["8.L2016e"], "pass");
  // 8.L1961a joins the two other kinds a stored change can make; the absent-kind arm cannot be stored.
  assert.equal(clean["8.L1961a"], "pass");
  assert.equal((await outcomes(KIND, "8.3-19"))["8.L1961a"], "fail");
  assert.equal(clean["8.L1959a"], "pass");
  assert.equal((await outcomes(KIND, "8.3-19"))["8.3-19"], "fail");
  assert.equal((await outcomes(KIND, "8.L2016e"))["8.L2016e"], "fail");
});

test("without the co-located declaration the same facet still needs a captured RS-to-AS call", async () => {
  const clean = await outcomes(CONTEXT, undefined, false);
  assert.equal(clean["8.3-13"], "not-run");
  const kinds = await outcomes(KIND, undefined, false);
  assert.equal(kinds["8.3-19"], "not-run");
});

function coLocatedTarget(resources: ResourcesFamily): TargetAdapter {
  const adapter = new SelfTestAdapter();
  return Object.create(adapter, {
    capabilities: { value: { ...adapter.capabilities, separatedDeployment: false } },
    applicability: { value: APPLICABILITY },
    families: { value: { resources } },
  }) as TargetAdapter;
}

async function grantMajor(ignoresMajor = false, declared = true) {
  const probe = SEPARATED_INTROSPECTION_CASES.find(({ caseId }) =>
    caseId.endsWith("/separated-grant-major-is-independent-of-request-contract")
  );
  assert.ok(probe);
  const resources = await startResourceStandIn(undefined, undefined, ignoresMajor ? { separated: "ignore-grant-version" } : {});
  try {
    const result = await runCase(probe, makeContext(coLocatedTarget(colocated(resources, declared)), []));
    return legacyOutcomeName(result.outcome);
  } finally {
    await resources.close();
  }
}

test("a stored grant of an unsupported major is refused 400 unsupported_version with the supported contract named", async () => {
  assert.equal(await grantMajor(), "pass");
  assert.equal(await grantMajor(true), "fail");
});

test("an unsupported-major read needs the facet's co-located declaration", async () => {
  assert.equal(await grantMajor(false, false), "not-verified");
});

test("a measured co-located target leaves the separated-only handle records not applicable; an unmeasured one does not", async () => {
  const resources = await startResourceStandIn();
  try {
    const unmeasured = await runFamilyAssertions(SEPARATED_HANDLE_CASE, {
      families: { resources: colocated(resources, true, null) },
      applicability: APPLICABILITY,
    });
    assert.notEqual(unmeasured.find(({ caseId }) => caseId.endsWith("@8.3-17a"))?.outcome, "not-applicable");
    const rows = await runFamilyAssertions(SEPARATED_HANDLE_CASE, {
      families: { resources: colocated(resources) },
      applicability: APPLICABILITY,
    });
    const byId = (id: string) => rows.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
    assert.equal(byId("8.3-17a"), "not-applicable");
    assert.equal(byId("RS-24a"), "not-applicable");
    assert.equal(byId("RS-24b"), "not-applicable");
    assert.equal(byId("8.L2014c"), undefined);
  } finally {
    await resources.close();
  }
});

// D1a-6 has its own case since it is an authorization-server record (Core 2686: the restore is the AS's).
test("D1a-6 rests on the revoked bearer refused at once beside a served unrevoked one, and stays open where an earlier answer serves it or nothing local revokes", async () => {
  const uncached = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 0 });
  const caching = await startResourceStandIn();
  try {
    for (const outbound of [null, trace()]) {
      const [row] = await runFamilyAssertions(CACHED_INTROSPECTION_RESTORE_CASE, {
        families: { resources: colocated(uncached, true, outbound) },
        applicability: APPLICABILITY,
      });
      assert.equal(row?.outcome, "not-applicable");
      assert.equal(row?.outcome === "not-applicable" ? row.exchanges?.length : undefined, 3);
      const sources = row?.outcome === "not-applicable" ? row.evidence.map(({ source }) => source) : [];
      assert.equal(sources.some((source) => source.startsWith("host trace")), outbound !== null);
    }
    const [kept] = await runFamilyAssertions(CACHED_INTROSPECTION_RESTORE_CASE, {
      families: { resources: colocated(caching) },
      applicability: APPLICABILITY,
    });
    assert.equal(kept?.outcome, "not-run");
    // Without a local equivalent, answer() is a cooperating AS changing later answers, not the product's revocation.
    const [remote] = await runFamilyAssertions(CACHED_INTROSPECTION_RESTORE_CASE, {
      families: { resources: colocated(uncached, false) },
      applicability: APPLICABILITY,
    });
    assert.equal(remote?.outcome, "not-run");
  } finally {
    await uncached.close();
    await caching.close();
  }
});

/** What the front in front of the stand-in changes in D1a-6's reads: the revoked bearer's refusal, or the control read. */
type D1a6Fault = "none" | "wrong-code" | "no-challenge" | "late" | "control-refused";

/**
 * A front that relays record reads to the stand-in and changes one of D1a-6's three reads: the second record read (the
 * revoked bearer) or the third (the unrevoked control). `late` moves the case's monotonic clock past 30 s at the second.
 */
async function faultyFront(target: string, fault: D1a6Fault, late: () => void) {
  let reads = 0;
  const server = createServer(async (incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", target);
    if (incoming.method === "GET" && url.pathname.endsWith("/records")) {
      reads += 1;
    }
    const n = reads;
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (typeof value === "string" && name !== "host") {
        headers.set(name, value);
      }
    }
    if (n === 3 && fault === "control-refused") {
      outgoing.writeHead(403, { "content-type": "application/json" }).end('{"error":{"type":"permission_error"}}');
      return;
    }
    const relayed = await fetch(url, { method: incoming.method ?? "GET", headers });
    const text = await relayed.text();
    const challenge = n === 2 && fault === "no-challenge" ? ["www-authenticate"] : [];
    const dropped = ["content-encoding", "content-length", "transfer-encoding", ...challenge];
    const out = Object.fromEntries([...relayed.headers].filter(([name]) => !dropped.includes(name)));
    if (n === 2 && fault === "late") {
      late();
    }
    const body = n === 2 && fault === "wrong-code" ? text.replaceAll("authentication_error", "other_error") : text;
    outgoing.writeHead(relayed.status, out).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const base = new URL(target);
  base.host = `127.0.0.1:${port}`;
  return {
    queryBase: base.href.endsWith("/") ? base.href.slice(0, -1) : base.href,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("D1a-6 keeps exactly the served read, the refused revoked bearer and the served control as its deciding exchanges", async () => {
  const uncached = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 0 });
  try {
    const [row] = await runFamilyAssertions(CACHED_INTROSPECTION_RESTORE_CASE, {
      families: { resources: colocated(uncached) },
      applicability: APPLICABILITY,
    });
    assert.ok(row?.outcome === "not-applicable");
    assert.deepEqual(
      row.exchanges?.map(({ response }) => response.status),
      [200, 401, 200]
    );
  } finally {
    await uncached.close();
  }
});

test("D1a-6 stays open for a refusal that is not a full invalid-token answer, comes after 30 s, or sits beside a refused control", async (t) => {
  const real = performance.now.bind(performance);
  let offset = 0;
  const late = () => {
    offset = 31_000;
  };
  t.mock.method(performance, "now", () => real() + offset);
  // "none" relays unchanged, so each other arm stays open because of its own change, not because of the front.
  for (const fault of ["none", "wrong-code", "no-challenge", "late", "control-refused"] as const) {
    offset = 0;
    const uncached = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 0 });
    const front = await faultyFront(uncached.queryBase, fault, late);
    try {
      const [row] = await runFamilyAssertions(CACHED_INTROSPECTION_RESTORE_CASE, {
        families: { resources: { ...colocated(uncached), queryBase: front.queryBase } as ResourcesFamily },
        applicability: APPLICABILITY,
      });
      const open = row !== undefined && row.outcome !== "not-applicable" && row.outcome !== "pass";
      assert.equal(open, fault !== "none", `${fault}: ${row?.outcome}`);
    } finally {
      await front.close();
      await uncached.close();
    }
  }
});

test("D1a-6 stays open when the host trace shows a connection during its reads", async () => {
  const uncached = await startResourceStandIn(undefined, undefined, { positiveCacheSeconds: 0 });
  try {
    const [row] = await runFamilyAssertions(CACHED_INTROSPECTION_RESTORE_CASE, {
      families: { resources: colocated(uncached, true, trace([{ family: "inet", address: "10.0.0.2", port: 8443 }])) },
      applicability: APPLICABILITY,
    });
    assert.equal(row?.outcome, "not-run");
  } finally {
    await uncached.close();
  }
});

test("8.L1957a is decided by the co-located server resolving a revoked bearer itself", async () => {
  const clean = await outcomes("8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection");
  assert.equal(clean["8.L1957a"], "pass");
  assert.equal(clean["8.L2006c"], "not-applicable");
});
