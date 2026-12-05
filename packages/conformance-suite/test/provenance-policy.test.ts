// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proofs for 6.7-3: an RS must not interpret an unrecognized grant source.kind as
// a known provenance class.
//
// Protected risk: the case credits an RS that sends an unrecognized kind down the
// path only known kinds take, or credits a run with no policy, unevidenced or
// mismatched policy bytes, no positive control, or no routing record; or it fails
// an RS that legitimately treats the class as unknown or refuses it. Core requires
// no refusal.
//
// The model is a loopback RS with a configured rule that names two known kinds and
// one known-only path. It routes each read by its grant's kind. Each treatment of
// the unrecognized kind is seeded: routed as known (the violation), treated as
// unknown, or refused. The routing the fixture reports is the model's own record.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ProvenancePolicyFixture } from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { PROVENANCE_POLICY_CASES } from "../src/tests/provenance-policy.ts";

type Treatment = "as-known" | "as-unknown" | "refuse";

const POLICY = Buffer.from(
  "known-only rule: kinds connector and provider_native take path resource-binding; any other kind is not known"
);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const STREAM = "notes";
const RECORD = "r1";
const INSTANCE = "inst-1";
const KNOWN = { accessToken: "token-known", instanceId: INSTANCE, kind: "connector" };
const UNKNOWN = { accessToken: "token-unknown", instanceId: INSTANCE, kind: "urn:example:unregistered-kind" };
const DATA = { label: "hello" };

interface Options {
  readonly document?: Uint8Array;
  readonly documentSha256?: string;
  readonly fixture?: Partial<ProvenancePolicyFixture> | "absent";
  readonly knownRouting?: string | null;
  /** Makes the unrecognized sibling's reads answer with this status and error code, whatever the routing record says. */
  readonly unknownRefusal?: { readonly status: number; readonly code: string };
  readonly pins?: TargetAdapter["independentPins"];
  readonly unknownData?: unknown;
  readonly unknownStatus?: number;
}

/** One loopback RS that routes by grant kind and records where each token's read went. */
async function run(treatment: Treatment, options: Options = {}) {
  const routed = new Map<string, string>();
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://fixture.invalid");
    if (incoming.headers["pdpp-version"] === "0.1") {
      response.setHeader("PDPP-Version", "0.1");
    }
    const token = String(incoming.headers.authorization ?? "").replace("Bearer ", "");
    const reply = (status: number, body: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const known = token === KNOWN.accessToken;
    const unknown = token === UNKNOWN.accessToken;
    if (
      !(known || unknown) ||
      url.pathname !== `/v1/streams/${STREAM}/records/${RECORD}` ||
      ![INSTANCE, "inst-2"].includes(url.searchParams.get("instance_id") ?? "")
    ) {
      return reply(404, { error: { code: "not_found" } });
    }
    let label = "known:resource-binding";
    if (unknown) {
      label = { "as-known": "known:resource-binding", "as-unknown": "unknown-class", refuse: "refused" }[treatment];
    }
    routed.set(token, label);
    if (unknown && options.unknownRefusal !== undefined) {
      return reply(options.unknownRefusal.status, { error: { code: options.unknownRefusal.code } });
    }
    if (unknown && options.unknownStatus !== undefined) {
      return reply(options.unknownStatus, { error: { code: "unavailable" } });
    }
    if (label === "refused") {
      return reply(403, { error: { code: "insufficient_scope" } });
    }
    const data = unknown && options.unknownData !== undefined ? options.unknownData : DATA;
    return reply(200, { object: "record", stream: STREAM, id: RECORD, instance_id: INSTANCE, data });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const document = options.document ?? POLICY;
    const fixture: ProvenancePolicyFixture = {
      document,
      documentSha256: options.documentSha256 ?? sha256(document),
      knownKinds: ["connector", "provider_native"],
      knownPath: "resource-binding",
      observeRouting: (token) =>
        Promise.resolve(
          token === KNOWN.accessToken && "knownRouting" in options
            ? (options.knownRouting ?? null)
            : (routed.get(token) ?? null)
        ),
      recordId: RECORD,
      siblings: { known: KNOWN, unknown: UNKNOWN },
      stream: STREAM,
      ...(options.fixture === "absent" ? {} : options.fixture),
    };
    const adapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
      independentPins: options.pins ?? { provenancePolicySha256: sha256(document) },
      ...(options.fixture === "absent" ? {} : { provenancePolicyFixture: () => Promise.resolve(fixture) }),
    } as unknown as TargetAdapter;
    const [testCase] = PROVENANCE_POLICY_CASES;
    assert.ok(testCase);
    return await runCase(testCase, makeContext(adapter, []));
  } finally {
    server.close();
  }
}

function detailHas(detail: string | undefined, expected: string) {
  assert.ok(detail?.includes(expected), `Expected "${expected}" in: ${detail ?? "(no detail)"}`);
}

describe("6.7-3 against a deployment with a configured known-provenance rule", () => {
  it("fails an RS that routes the unrecognized kind down the known-only path", async () => {
    const result = await run("as-known");
    assert.equal(result.outcome, "fail");
    detailHas(result.detail, "routed as a known provenance class");
  });

  it("passes an RS that treats the unrecognized kind as unknown", async () => {
    assert.equal((await run("as-unknown")).outcome, "pass");
  });

  it("passes an RS that refuses the unrecognized kind, though Core does not require it", async () => {
    assert.equal((await run("refuse")).outcome, "pass");
  });

  it("uses the separately supplied policy digest when the operator provides one", async () => {
    assert.equal((await run("as-unknown", { pins: { provenancePolicySha256: sha256(POLICY) } })).outcome, "pass");
    assert.equal((await run("as-unknown", { pins: {} })).outcome, "not-verified");
    assert.equal((await run("as-unknown", { unknownStatus: 503 })).outcome, "not-verified");
    assert.equal((await run("refuse", { unknownStatus: 503 })).outcome, "not-verified");
    const mismatched = await run("as-known", { pins: { provenancePolicySha256: sha256(Buffer.from("other")) } });
    assert.equal(mismatched.outcome, "not-verified");
    detailHas(mismatched.detail, "separately supplied digest");
  });
});

describe("absent or unconvincing evidence leaves 6.7-3 unverified", () => {
  const skipped = async (treatment: Treatment, options: Options, expected: string) => {
    const result = await run(treatment, options);
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
    detailHas(result.detail, expected);
  };

  it("skips a deployment with no policy, even when the RS would misroute", async () => {
    await skipped("as-known", { fixture: "absent" }, "provenancePolicyFixture");
  });

  it("skips policy bytes that do not hash to the pinned digest", async () => {
    await skipped(
      "as-known",
      { document: Buffer.from("tampered rule"), documentSha256: sha256(POLICY) },
      "does not hash"
    );
  });

  it("skips a policy document that does not state the path and every known kind", async () => {
    const vague = Buffer.from("some rule about kinds");
    await skipped("as-known", { document: vague }, "does not state the named known path");
  });

  it("skips siblings that are not one known kind and one unrecognized kind", async () => {
    const twoKnown = { siblings: { known: KNOWN, unknown: { ...UNKNOWN, kind: "provider_native" } } };
    await skipped("as-known", { fixture: twoKnown }, "not one configured known kind");
    const sameToken = { siblings: { known: KNOWN, unknown: { ...UNKNOWN, accessToken: KNOWN.accessToken } } };
    await skipped("as-known", { fixture: sameToken }, "share one token");
  });

  it("skips without a positive control: the known sibling must take the named path", async () => {
    await skipped("as-unknown", { knownRouting: "unknown-class" }, "no positive control");
    await skipped("as-unknown", { knownRouting: null }, "no positive control");
    await skipped("refuse", { knownRouting: "unknown-class" }, "no positive control");
  });

  it("skips an unrecognized sibling with no classified routing record", async () => {
    const unclassified = {
      observeRouting: (token: string) => Promise.resolve(token === KNOWN.accessToken ? "known:resource-binding" : null),
    };
    await skipped("as-known", { fixture: unclassified }, "no classified routing");
    const odd = {
      observeRouting: (token: string) =>
        Promise.resolve(token === KNOWN.accessToken ? "known:resource-binding" : "mystery"),
    };
    await skipped("as-known", { fixture: odd }, "no classified routing");
  });

  it("skips a routing label that contradicts the read, and rows that differ in more than the kind", async () => {
    const claimsRefusal = {
      observeRouting: (token: string) =>
        Promise.resolve(token === KNOWN.accessToken ? "known:resource-binding" : "refused"),
    };
    await skipped("as-unknown", { fixture: claimsRefusal }, "inconsistent");
    await skipped("as-unknown", { unknownData: { label: "different" } }, "does not isolate the kind");
  });

  it("skips when the routing record cannot be read", async () => {
    const broken = { observeRouting: () => Promise.reject(new Error("trace unavailable")) };
    await skipped("as-known", { fixture: broken }, "trace unavailable");
  });
});

describe("6.7-3 reports what it observed when a control or arrangement is wrong", () => {
  it("fails an unrecognized kind routed as known even when the known sibling missed the named path", async () => {
    for (const knownRouting of ["unknown-class", null]) {
      // biome-ignore lint/performance/noAwaitInLoops: each run needs a fresh loopback RS.
      const result = await run("as-known", { knownRouting });
      assert.equal(result.outcome, "fail", `${knownRouting}: ${result.detail ?? ""}`);
      detailHas(result.detail, "routed as a known provenance class");
    }
  });

  it("skips siblings that read different instances, so the pair does not isolate the kind", async () => {
    const otherInstance = { siblings: { known: KNOWN, unknown: { ...UNKNOWN, instanceId: "inst-2" } } };
    const result = await run("refuse", { fixture: otherInstance });
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
    detailHas(result.detail, "differ only in source.kind");
  });

  it("does not credit a 401, which refuses the credential rather than the provenance class", async () => {
    const result = await run("refuse", { unknownRefusal: { status: 401, code: "invalid_token" } });
    assert.equal(result.outcome, "not-verified", result.detail ?? "");
  });

  it("still credits a 403 refusal of the unrecognized kind", async () => {
    const result = await run("refuse", { unknownRefusal: { status: 403, code: "insufficient_scope" } });
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });
});
