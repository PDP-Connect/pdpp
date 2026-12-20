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
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type { ProvenancePolicyFixture } from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { PROVENANCE_POLICY_CASES } from "../src/tests/provenance-policy.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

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
  readonly knownStatus?: number;
  readonly pins?: TargetAdapter["independentPins"];
  /** What the RS answers when it refuses the unrecognized kind. Defaults to a structured 403. */
  readonly refusal?: { readonly status: number; readonly body: unknown };
  readonly unknownData?: unknown;
  /** Makes the unrecognized sibling answer with this status and structured error. */
  readonly unknownRefusal?: { readonly status: number; readonly code: string };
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
      url.searchParams.get("instance_id") !== INSTANCE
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
    if (known && options.knownStatus !== undefined) {
      return reply(options.knownStatus, { error: { code: "invalid_token" } });
    }
    if (label === "refused") {
      const { status, body } = options.refusal ?? { status: 403, body: { error: { code: "insufficient_scope" } } };
      return reply(status, body);
    }
    const data = unknown && options.unknownData !== undefined ? options.unknownData : DATA;
    return reply(200, { object: "record", stream: STREAM, id: RECORD, instance_id: INSTANCE, data });
  });
  await listenLoopback(server);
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
    await closeLoopback(server);
  }
}

function detailHas(detail: string | undefined, expected: string) {
  assert.ok(detail?.includes(expected), `Expected "${expected}" in: ${detail ?? "(no detail)"}`);
}

describe("6.7-3 against a deployment with a configured known-provenance rule", () => {
  it("fails an RS that routes the unrecognized kind down the known-only path", async () => {
    const result = await run("as-known");
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    detailHas(legacyDetail(result), "routed as a known provenance class");
  });

  it("passes an RS that treats the unrecognized kind as unknown", async () => {
    assert.equal(legacyOutcomeName((await run("as-unknown")).outcome), "pass");
  });

  it("passes an RS that refuses the unrecognized kind, though Core does not require it", async () => {
    assert.equal(legacyOutcomeName((await run("refuse")).outcome), "pass");
  });

  it("uses the separately supplied policy digest when the operator provides one", async () => {
    assert.equal(
      legacyOutcomeName((await run("as-unknown", { pins: { provenancePolicySha256: sha256(POLICY) } })).outcome),
      "pass"
    );
    assert.equal(legacyOutcomeName((await run("as-unknown", { pins: {} })).outcome), "not-verified");
    assert.equal(legacyOutcomeName((await run("as-unknown", { unknownStatus: 503 })).outcome), "not-verified");
    assert.equal(legacyOutcomeName((await run("refuse", { unknownStatus: 503 })).outcome), "not-verified");
    const mismatched = await run("as-known", { pins: { provenancePolicySha256: sha256(Buffer.from("other")) } });
    assert.equal(legacyOutcomeName(mismatched.outcome), "not-verified");
    detailHas(legacyDetail(mismatched), "separately supplied digest");
  });
});

describe("absent or unconvincing evidence leaves 6.7-3 unverified", () => {
  const skipped = async (treatment: Treatment, options: Options, expected: string) => {
    const result = await run(treatment, options);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    detailHas(legacyDetail(result), expected);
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

  it("does not credit a clean unrecognized read without a positive control: the known sibling must take the named path", async () => {
    for (const treatment of ["as-unknown", "refuse"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each treatment needs a fresh loopback RS.
      await skipped(treatment, { knownRouting: "unknown-class" }, "no positive control");
      await skipped(treatment, { knownRouting: null }, "no positive control");
    }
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
    await skipped(
      "as-known",
      { fixture: broken },
      "read the RS routing for the connector grant failed while arranging the case: Error: trace unavailable"
    );
  });
});

it("does not count a blank error code and does not echo a routing observation", async () => {
  const blank = await run("refuse", { refusal: { status: 403, body: { error: { code: " " } } } });
  assert.equal(legacyOutcomeName(blank.outcome), "not-verified");
  const unknownRouting = "inert-routing-marker";
  const unrouted = await run("as-unknown", {
    fixture: {
      observeRouting: (token) =>
        Promise.resolve(token === KNOWN.accessToken ? "known:resource-binding" : unknownRouting),
    },
  });
  assert.equal(legacyOutcomeName(unrouted.outcome), "not-verified");
  assert.equal(legacyDetail(unrouted).includes(unknownRouting), false);
});

describe("6.7-3 an observed violation is not hidden by a broken control", () => {
  it("fails an unrecognized kind routed as known although the known sibling did not take the named path", async () => {
    for (const options of [
      { knownRouting: "unknown-class" },
      { knownRouting: null },
      { knownStatus: 401 },
      { knownRouting: "mystery" },
    ] satisfies Options[]) {
      // biome-ignore lint/performance/noAwaitInLoops: each option needs a fresh loopback RS.
      const result = await run("as-known", options);
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${JSON.stringify(options)}: ${legacyDetail(result)}`);
      detailHas(legacyDetail(result), "routed as a known provenance class");
    }
  });
});

describe("6.7-3 the sibling grants must differ only in source.kind", () => {
  const skipped = async (treatment: Treatment, options: Options, expected: string) => {
    const result = await run(treatment, options);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    detailHas(legacyDetail(result), expected);
  };

  it("skips siblings that name different instances: the refusal may be a missing instance", async () => {
    const otherInstance = {
      siblings: { known: KNOWN, unknown: { ...UNKNOWN, instanceId: "inst-elsewhere" } },
      // The RS answers 404 for an instance it does not hold; a naive recorder still labels the read refused.
      observeRouting: (token: string) =>
        Promise.resolve(token === KNOWN.accessToken ? "known:resource-binding" : "refused"),
    };
    await skipped("refuse", { fixture: otherInstance }, "different instances");
  });

  it("credits a refusal only when a live token is refused by authorization, with a structured error", async () => {
    for (const refusal of [
      { status: 401, body: { error: { code: "invalid_token" } } },
      { status: 404, body: { error: { code: "not_found" } } },
      { status: 403, body: {} },
      { status: 403, body: { error: {} } },
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each refusal needs a fresh loopback RS.
      await skipped("refuse", { refusal }, "did not establish an authorization refusal");
    }
    const invalidToken = await run("refuse", { unknownRefusal: { status: 401, code: "invalid_token" } });
    assert.equal(legacyOutcomeName(invalidToken.outcome), "not-verified", legacyDetail(invalidToken));
    assert.equal(
      legacyOutcomeName((await run("refuse", { unknownRefusal: { status: 403, code: "insufficient_scope" } })).outcome),
      "pass"
    );
  });
});
