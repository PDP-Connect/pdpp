// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A co-located product changes the state its resource server resolves in its own process (a stored token kind, a stored
// grant document) instead of asking a cooperating authorization server to change an answer. Its facet declares
// `localEquivalent` and stops, with a typed reason, for any change it cannot make. The cases then judge each read from the
// product's HTTP answer alone: no RS-to-AS call is required, and a change the facet cannot make leaves its record not run.

import { SEPARATED_RESOURCE_CASES } from "../src/tests/resource-family-separated.ts";
import assert from "node:assert/strict";
import { after, test } from "node:test";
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
import { resourceFront } from "./fixtures/resource-front.ts";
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
/** The records every deployment owes (a malformed or missing grant floor is refused); they sit apart from the separated-only ones. */
const INVALID = "8.L2014b/rs-refuses-an-invalid-grant-context";
const BEARER = "8.L1957a/rs-resolves-the-bearer-through-introspection-or-a-local-equivalent";
const READER = "8.L2419a/co-located-reader-refuses-a-pre-lock-grant";
/** The changes a throwaway server can make in its stored state. */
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

const fronts: (() => Promise<void>)[] = [];
after(async () => {
  await Promise.all(fronts.map((close) => close()));
});

/**
 * A co-located product serves both roles from one origin, and a measured co-location rests on what it says there: the
 * resource metadata names exactly one authorization server on that origin, and that origin's metadata answers for the same
 * issuer. The stand-in is split, so this front answers those two documents as the one process would.
 */
async function ownOrigin(resources: ResourcesFamily): Promise<ResourcesFamily> {
  let own = "";
  const front = await resourceFront(resources as Parameters<typeof resourceFront>[0], {
    request: (url) => {
      if (url.pathname === "/.well-known/oauth-protected-resource") {
        return Response.json({ resource: own, authorization_servers: [own] });
      }
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return Response.json({ issuer: own });
      }
      return undefined;
    },
  });
  fronts.push(front.close);
  own = new URL(front.family.queryBase).origin;
  return front.family;
}

async function colocated(
  separated: ResourcesFamily,
  declared = true,
  outbound: Trace | null = trace(),
  stored: ReadonlySet<IntrospectionAnswerChange> = STORED
): Promise<ResourcesFamily> {
  const resources = await ownOrigin(separated);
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
      families: { resources: await colocated(resources) },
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
      families: { resources: await colocated(resources, declared, outbound, stored) },
      applicability: APPLICABILITY,
    });
    return Object.fromEntries(rows.map((row) => [row.caseId.slice(caseId.length + 1), row.outcome]));
  } finally {
    await resources.close();
  }
}

test("a stored required_fields entry the grant does not list is refused from the product's answer alone", async () => {
  const clean = await outcomes(INVALID);
  // The malformed floors are stored changes (isolated control): each record is decided by the read's answer.
  for (const id of ["8.3-12", "8.3-13", "8.3-14", "8.L2426a"]) {
    assert.equal(clean[id], "pass", id);
  }
  // The separated-only records are in their own case: this one cites none of them.
  for (const id of ["8.L2006b", "8.L2002d", "8.3-7", "8.3-17b"]) assert.equal(clean[id], undefined, id);
  const separated = await outcomes(CONTEXT);
  for (const id of ["8.L2006b", "8.L2002d", "8.3-7", "8.3-17b"]) assert.equal(separated[id], "not-applicable", id);
  assert.equal((await outcomes(INVALID, "8.3-13"))["8.3-13"], "fail");
  for (const fault of ["8.3-12", "8.3-14"] as const) {
    assert.equal((await outcomes(INVALID, fault))[fault], "fail", fault);
  }
});

test("a stored grant with no required_fields at all is the reader's pre-lock shape, judged under 8.L2419a", async () => {
  // A one-record case reports its row under the case id alone.
  assert.equal((await outcomeRows(READER))[""]?.outcome, "pass");
  // A server whose reader lets the pre-lock grant through to the floor check fails the reader's row.
  assert.equal((await outcomeRows(READER, false))[""]?.outcome, "fail");
  // Without the co-located declaration the reader case is not run.
  assert.equal((await outcomes(READER, undefined, false))[""], "not-run");
  const clean = await outcomeRows(INVALID);
  // RS-30a and RS-30b are measured in full: the missing-list arm is the same isolated-control read as 8.3-15.
  for (const id of ["RS-30a", "RS-30b"]) {
    assert.equal(clean[id]?.outcome, "pass", id);
  }
  // A seeded floor fault on a malformed arm, or on the missing-list arm, fails RS-30b.
  assert.equal((await outcomes(INVALID, "8.3-14"))["RS-30b"], "fail");
  const served = await outcomes(INVALID, "8.3-15");
  assert.equal(served["RS-30a"], "fail");
  assert.equal(served["RS-30b"], "fail");
});

test("a current grant with one StreamGrant missing required_fields is refused 403 grant_invalid (8.3-15, isolated control)", async () => {
  // The other StreamGrant keeps its floor, so the reader's pre-lock rule does not answer first.
  assert.equal((await outcomes(INVALID))["8.3-15"], "pass");
  // A server that serves the read under the missing member fails 8.3-15.
  assert.equal((await outcomes(INVALID, "8.3-15"))["8.3-15"], "fail");
});

test("an app that still reads after a removal that may keep the records decides nothing; after a delete it is a failure", async () => {
  const probe = RESOURCE_CASES.find((item) => item.caseId === INVALID);
  assert.ok(probe);
  const after = async (ownerRemovalDeletes?: boolean) => {
    const resources = await startResourceStandIn(undefined, undefined, { persistedReader: true });
    try {
      const local = { ...(await colocated(resources)), disconnectOwnerInstance: () => Promise.resolve({ status: 204 }), ...(ownerRemovalDeletes !== undefined && { ownerRemovalDeletes }) };
      const rows = await runFamilyAssertions(probe, { families: { resources: local as unknown as ResourcesFamily }, applicability: APPLICABILITY });
      return rows.find((row) => row.caseId.endsWith("8.L2014b"))?.outcome;
    } finally {
      await resources.close();
    }
  };
  assert.equal(await after(false), "inconclusive");
  assert.equal(await after(true), "fail");
  assert.equal(await after(), "fail");
});

test("without the stored floor changes the malformed-floor records stay not run", async () => {
  const narrow = new Set(STORED);
  for (const change of ["floor-not-array", "floor-absent", "floor-non-string", "floor-duplicate"] as const) narrow.delete(change);
  const rows = await outcomes(INVALID, undefined, true, trace(), narrow);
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
  const clean = await outcomes(INVALID, undefined, false);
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
    const result = await runCase(probe, makeContext(coLocatedTarget(await colocated(resources, declared)), []));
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
      families: { resources: await colocated(resources, true, null) },
      applicability: APPLICABILITY,
    });
    assert.notEqual(unmeasured.find(({ caseId }) => caseId.endsWith("@8.3-17a"))?.outcome, "not-applicable");
    // D1a-6 has its own case since it is an authorization-server record (Core 2686: the restore is the AS's).
    const unmeasuredRestore = await runFamilyAssertions(CACHED_INTROSPECTION_RESTORE_CASE, {
      families: { resources: await colocated(resources, true, null) },
      applicability: APPLICABILITY,
    });
    assert.equal(unmeasuredRestore.length, 1);
    assert.notEqual(unmeasuredRestore[0]?.outcome, "not-applicable");
    const rows = await runFamilyAssertions(SEPARATED_HANDLE_CASE, {
      families: { resources: await colocated(resources) },
      applicability: APPLICABILITY,
    });
    const byId = (id: string) => rows.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
    assert.equal(byId("8.3-17a"), "not-applicable");
    assert.equal(byId("RS-24a"), "not-applicable");
    assert.equal(byId("RS-24b"), "not-applicable");
    const restore = await runFamilyAssertions(CACHED_INTROSPECTION_RESTORE_CASE, {
      families: { resources: await colocated(resources) },
      applicability: APPLICABILITY,
    });
    assert.deepEqual(
      restore.map(({ outcome }) => outcome),
      ["not-applicable"]
    );
    assert.equal(byId("8.L2014c"), undefined);
  } finally {
    await resources.close();
  }
});

test("two listeners of one process are one deployment only while that process connects to nothing but itself", async () => {
  const PORTS = [4101, 4102] as const;
  const own = { ports: PORTS, evidence: [{ source: "observed-process: fixture", observation: "One process holds both listeners." }] as const };
  const at = (port: number, address = "127.0.0.1") => ({ family: "inet", address, port });
  const handles = async (connects: readonly ReturnType<typeof at>[], owns = true, held?: { readonly open: readonly ReturnType<typeof at>[]; readonly first?: readonly ReturnType<typeof at>[]; readonly later?: readonly ReturnType<typeof at>[] }) => {
    const resources = await startResourceStandIn();
    try {
      const asked = new Set<number>();
      let looks = 0;
      const outbound = {
        mark: async () => 7,
        since: async (mark: number) => { asked.add(mark); return mark === 0 || !held ? connects : (held.later ?? []); },
        ...(held && { open: async () => ((looks += 1) === 1 && held.first) || held.open }),
        ownListeners: async () => (owns ? own : undefined),
      };
      const families = { resources: await colocated(resources, true, outbound) };
      const outcome = async (probe: typeof SEPARATED_HANDLE_CASE, id: string) =>
        (await runFamilyAssertions(probe, { families, applicability: APPLICABILITY })).find(({ caseId }) => caseId.includes(id))?.outcome;
      return { handle: await outcome(SEPARATED_HANDLE_CASE, "@8.3-17a"), cached: await outcome(CACHED_INTROSPECTION_RESTORE_CASE, "D1a-6"), asked: [...asked], looks };
    } finally {
      await resources.close();
    }
  };
  // The whole life of the traced process counts: a pool opened at the start to another server is a connection too.
  assert.deepEqual(await handles([]), { handle: "not-applicable", cached: "not-applicable", asked: [0], looks: 0 });
  // It asked itself: still one deployment, but it may hold a cached answer.
  assert.deepEqual(await handles([at(4101)]), { handle: "not-applicable", cached: "not-run", asked: [0], looks: 0 });
  // A forwarding process connects to the servers behind it, on this machine or elsewhere.
  assert.equal((await handles([at(4101), at(5000)])).handle, "not-run");
  assert.equal((await handles([at(4101, "192.0.2.7")])).handle, "not-run");
  assert.equal((await handles([at(4101)], false)).handle, "not-run");
  // A look for updates at the start is no question about a later token, once the process holds no such connection open.
  assert.deepEqual(await handles([at(443, "192.0.2.7")], true, { open: [] }), { handle: "not-applicable", cached: "not-applicable", asked: [0, 7], looks: 2 });
  assert.equal((await handles([at(443, "192.0.2.7")], true, { open: [], later: [at(4101)] })).handle, "not-applicable");
  // It asked itself only during those reads: it may still hold a cached answer.
  assert.equal((await handles([at(443, "192.0.2.7")], true, { open: [], later: [at(4101)] })).cached, "not-run");
  // An open connection is waited for whatever its port (one more look): a decision channel may use the port of name lookups.
  assert.equal((await handles([at(443, "192.0.2.7")], true, { first: [at(53, "192.0.2.53")], open: [] })).looks, 3);
  assert.equal((await handles([at(443, "192.0.2.7")], true, { open: [], later: [at(443, "192.0.2.7")] })).handle, "not-run");
});

test("8.L1957a is decided by the co-located server resolving a revoked bearer itself", async () => {
  // A one-record case reports its row under the case id alone.
  assert.equal((await outcomes(BEARER))[""], "pass");
  // The separated-only records sit in their own case, which a measured co-location leaves not applicable.
  const lookup = await outcomes("8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection");
  assert.equal(lookup["8.L2006c"], "not-applicable");
  assert.equal(lookup["8.L1957a"], undefined);
});

test("8.L2018c: one server that refuses a revoked token at once has the local equivalent; an unmeasured one stays open", async () => {
  const probe = SEPARATED_RESOURCE_CASES.find((item) => item.caseId.endsWith("/separated-jwt-read-honors-introspection-revocation"));
  assert.ok(probe);
  const judged = async (outbound?: null) => {
    const resources = await startResourceStandIn();
    try {
      const rows = await runFamilyAssertions(probe, { families: { resources: await colocated(resources, true, outbound) }, applicability: APPLICABILITY });
      return rows[0]?.outcome;
    } finally {
      await resources.close();
    }
  };
  assert.equal(await judged(), "pass");
  assert.equal(await judged(null), "not-run");
});

test("a co-located server may name the revoked grant as the cause of its refusal (Core 2434), and no other cause", async () => {
  const probe = RESOURCE_CASES.find((item) => item.caseId === BEARER);
  assert.ok(probe);
  const naming = async (code: string) => {
    const resources = await startResourceStandIn();
    try {
      const front = await resourceFront((await colocated(resources)) as Parameters<typeof resourceFront>[0], {
        reply: (body) => body.replace('"code":"authentication_error"', `"code":"${code}"`),
      });
      fronts.push(front.close);
      const rows = await runFamilyAssertions(probe, { families: { resources: front.family }, applicability: APPLICABILITY });
      return rows[0]?.outcome;
    } finally {
      await resources.close();
    }
  };
  assert.equal(await naming("grant_revoked"), "pass");
  assert.equal(await naming("grant_expired"), "fail");
});
