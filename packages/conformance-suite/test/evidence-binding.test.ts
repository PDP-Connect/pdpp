// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Proofs for 4.7-3 (the proof covers refs) and 4.7-8 (the mapping proof
// authenticates the complete referenced item and the attester's record
// identifier).
//
// Protected risk: a case that credits a proof that does not cover refs, does not
// authenticate the referenced item, or does not authenticate the attester's record
// identifier; or one that credits a verifier which accepts everything, a record
// with no evidence, a record the target did not serve, or an edit that breaks
// more than it claims to.
//
// The oracle is a small synthetic profile: two HMAC proofs, one issued by an
// attester over its own item and one issued by the RS over the whole chain. Each
// defect names one input that the profile's mapping proof leaves out, in the issuer
// and in the profile's verifier alike, because the profile defines what a proof
// covers. The clean profile covers everything. The loopback server serves the
// record, so the case still reads it over HTTP.

import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type {
  EvidenceBindingEdit,
  EvidenceBindingFixture,
  EvidenceVerdict,
} from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReviewEvidenceError, validateReviewEvidence } from "../src/report/review-evidence.ts";
import type { SubjectPins } from "../src/report/subject.ts";
import { deploymentScope } from "../src/report/subject.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { SUITE_SHA256 } from "../src/suite-identity.ts";
import { EVIDENCE_BINDING_CASES } from "../src/tests/evidence-binding.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

type Json = Record<string, unknown>;
type Defect = "clean" | "omit-refs" | "referenced-id-only" | "skip-attester-record-id";

const ATTESTED_TYPE = "https://profile.invalid/evidence/attested-record";
const MAPPING_TYPE = "https://profile.invalid/evidence/served-mapping";
const DOCUMENT = Buffer.from("Synthetic evidence profile, revision 1.");
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const PIN = {
  type: MAPPING_TYPE,
  uri: "https://profile.invalid/evidence/mapping",
  revision: "1",
  sha256: sha256(DOCUMENT),
};
const VERIFIER_BYTES = Buffer.from("synthetic-profile-verifier 1.0.0 build artifact");
const VERIFIER = {
  bytes: VERIFIER_BYTES,
  name: "synthetic-profile-verifier",
  sha256: sha256(VERIFIER_BYTES),
  version: "1.0.0",
};
const TOKEN = "evidence-binding-token";
const STREAM = "notes";
const RECORD = "r1";
const INSTANCE = "inst-1";
const CONTEXT = {
  issuer: "https://as.invalid",
  source: "https://source.invalid",
  client: "client-1",
  subject: "pairwise-1",
};

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v
  );
const mac = (key: string, value: unknown) => createHmac("sha256", key).update(canonical(value)).digest("hex");

function attested(recordId: string, claim: string, label: string): Json {
  const body = {
    type: ATTESTED_TYPE,
    attester: { role: "source", id: "https://attester.invalid" },
    covers: ["/label"],
  };
  return {
    id: "a",
    ...body,
    proof: { recordId, claim, mac: mac("attester-key", { ...body, recordId, claim, label }) },
  };
}

/** The part of the referenced item that the profile's mapping proof authenticates. */
function referencedInput(defect: Defect, referenced: Json): unknown {
  const proof = referenced.proof as Json;
  if (defect === "referenced-id-only") {
    return { id: referenced.id, recordId: proof.recordId };
  }
  if (defect === "skip-attester-record-id") {
    return { ...referenced, proof: { claim: proof.claim } };
  }
  return referenced;
}

/** What the profile defines the mapping proof to authenticate. Each defect drops one input. */
function mappingInput(defect: Defect, record: Json, mapping: Json, referenced: Json) {
  return {
    context: CONTEXT,
    label: (record.data as Json).label,
    referenced: referencedInput(defect, referenced),
    ...(defect === "omit-refs" ? {} : { refs: mapping.refs }),
  };
}

function mapped(defect: Defect, record: Json, attestedItem: Json): Json {
  const item = {
    id: "m",
    type: MAPPING_TYPE,
    attester: { role: "resource_server", id: "https://rs.invalid" },
    covers: ["/label"],
    refs: ["a"],
  };
  return { ...item, proof: { mac: mac("rs-key", mappingInput(defect, record, item, attestedItem)) } };
}

function servedRecord(defect: Defect): Json {
  const record: Json = {
    object: "record",
    stream: STREAM,
    id: RECORD,
    instance_id: INSTANCE,
    data: { label: "hello" },
  };
  const attester = attested("attester-rec-1", "v1", "hello");
  return { ...record, evidence: [attester, mapped(defect, record, attester)] };
}

/** The profile's offline verifier. It never talks to the target. */
function verifier(defect: Defect) {
  return (record: Json): EvidenceVerdict => {
    const items = record.evidence as Json[];
    const attester = items.find((item) => item.type === ATTESTED_TYPE);
    const mapping = items.find((item) => item.type === MAPPING_TYPE);
    if (!(attester && mapping)) {
      return "other-rejected";
    }
    const proof = attester.proof as Json;
    const { id: _id, proof: _proof, ...body } = attester;
    const own = mac("attester-key", {
      ...body,
      recordId: proof.recordId,
      claim: proof.claim,
      label: (record.data as Json).label,
    });
    if (own !== proof.mac) {
      return "other-rejected";
    }
    const expected = mac("rs-key", mappingInput(defect, record, mapping, attester));
    return (mapping.proof as Json).mac === expected ? "valid" : "mapping-rejected";
  };
}

function swapAttested(record: Json, replacement: Json): Json {
  return { ...record, evidence: (record.evidence as Json[]).map((item) => (item.id === "a" ? replacement : item)) };
}

/** Substitute a different item that the same attester issued, valid on its own. */
function honestEdits(record: Json, change: EvidenceBindingEdit): Json {
  const label = (record.data as Json).label as string;
  const replacement =
    change === "referenced-item" ? attested("attester-rec-1", "v2", label) : attested("attester-rec-2", "v1", label);
  return swapAttested(record, replacement);
}

interface Options {
  readonly defect?: Defect;
  readonly edit?: EvidenceBindingFixture["edit"];
  readonly fixture?: Partial<EvidenceBindingFixture> | "absent";
  readonly pins?: TargetAdapter["independentPins"];
  readonly serve?: (defect: Defect) => Json;
  readonly status?: number;
  readonly verify?: EvidenceBindingFixture["verify"];
}

async function run(caseId: string, options: Options = {}) {
  const defect = options.defect ?? "clean";
  const body = (options.serve ?? servedRecord)(defect);
  const server = createServer((incoming, response) => {
    const url = new URL(incoming.url ?? "/", "http://fixture.invalid");
    if (incoming.headers["pdpp-version"] === "0.1") {
      response.setHeader("PDPP-Version", "0.1");
    }
    const found =
      incoming.headers.authorization === `Bearer ${TOKEN}` &&
      url.pathname === `/v1/streams/${STREAM}/records/${RECORD}` &&
      url.searchParams.get("instance_id") === INSTANCE;
    response
      .writeHead(found ? (options.status ?? 200) : 404, { "content-type": "application/json" })
      .end(JSON.stringify(found ? body : {}));
  });
  await listenLoopback(server);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const fixture: EvidenceBindingFixture = {
      accessToken: TOKEN,
      document: DOCUMENT,
      edit: options.edit ?? ((record, change) => Promise.resolve(honestEdits(record, change))),
      instanceId: INSTANCE,
      profile: PIN,
      recordId: RECORD,
      stream: STREAM,
      verifier: VERIFIER,
      verify: options.verify ?? ((record) => Promise.resolve(verifier(defect)(record))),
      ...(options.fixture === "absent" ? {} : options.fixture),
    };
    const adapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
      independentPins: options.pins ?? { evidenceVerifierSha256: VERIFIER.sha256 },
      ...(options.fixture === "absent" ? {} : { evidenceBindingFixture: () => Promise.resolve(fixture) }),
    } as unknown as TargetAdapter;
    const testCase = EVIDENCE_BINDING_CASES.find((entry) => entry.caseId === caseId);
    assert.ok(testCase, caseId);
    return await runCase(testCase, makeContext(adapter, []));
  } finally {
    await closeLoopback(server);
  }
}

const otherBuild = () => Buffer.from("a different verifier build");
const REFS = "4.7-3/proof-covers-refs";
const MAPPING = "4.7-8/mapping-proof-authenticates-referenced-item-and-identifier";

/** Assert the detail names the finding, and print the whole detail when it does not. */
function detailHas(detail: string | undefined, expected: string) {
  assert.ok(detail?.includes(expected), `Expected "${expected}" in: ${detail ?? "(no detail)"}`);
}

describe("a conforming synthetic profile", () => {
  it("passes both clauses when every edit is rejected at the mapping item", async () => {
    assert.equal(legacyOutcomeName((await run(REFS)).outcome), "pass");
    assert.equal(legacyOutcomeName((await run(MAPPING)).outcome), "pass");
  });
});

describe("a profile whose mapping proof leaves one input out is failed for that clause only", () => {
  const rows: readonly [Defect, string, string, string][] = [
    ["omit-refs", REFS, MAPPING, "does not cover refs"],
    ["referenced-id-only", MAPPING, REFS, "complete referenced item"],
    ["skip-attester-record-id", MAPPING, REFS, "attester's record identifier"],
  ];
  for (const [defect, failing, passing, finding] of rows) {
    it(`${defect}: fails ${failing.split("/")[0]} naming the input, passes ${passing.split("/")[0]}`, async () => {
      const failed = await run(failing, { defect });
      assert.equal(legacyOutcomeName(failed.outcome), "fail", legacyDetail(failed));
      detailHas(legacyDetail(failed), finding);
      assert.equal(legacyOutcomeName((await run(passing, { defect })).outcome), "pass");
    });
  }
});

describe("missing or unconvincing evidence is skipped, never credited", () => {
  const skipped = async (options: Options, expected: string, caseIds: readonly string[] = [REFS, MAPPING]) => {
    for (const caseId of caseIds) {
      // biome-ignore lint/performance/noAwaitInLoops: each case needs its own loopback server.
      const result = await run(caseId, options);
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", `${caseId}: ${legacyDetail(result)}`);
      detailHas(legacyDetail(result), expected);
    }
  };

  it("skips without the fixture hook", async () => {
    await skipped({ fixture: "absent" }, "evidenceBindingFixture");
  });

  it("skips when the document bytes do not hash to the pin", async () => {
    await skipped({ fixture: { document: Buffer.from("another revision") } }, "does not hash to the pinned SHA-256");
  });

  it("skips when the pin is not made of absolute URIs, a revision and a verifier version", async () => {
    await skipped({ fixture: { profile: { ...PIN, type: "relative/type" } } }, "absolute URIs");
    await skipped({ fixture: { verifier: { ...VERIFIER, version: " " } } }, "revision and the verifier");
  });

  it("pins the verifier by the digest of its bytes, not by name and version", async () => {
    const other = Buffer.from("a different build");
    await skipped({ fixture: { verifier: { ...VERIFIER, bytes: other } } }, "verifier bytes does not hash");
    await skipped(
      { fixture: { verifier: { ...VERIFIER, sha256: "not-a-digest" } } },
      "verifier bytes needs a lowercase"
    );
    await skipped({ fixture: { verifier: { ...VERIFIER, bytes: new Uint8Array() } } }, "verifier bytes does not hash");
  });

  it("requires the fixture's verifier digest to equal the separately supplied one", async () => {
    await skipped({ pins: {} }, "separately supplied digest");
    await skipped({ pins: { evidenceVerifierSha256: sha256(otherBuild()) } }, "separately supplied digest");
    assert.equal(
      legacyOutcomeName((await run(REFS, { pins: { evidenceVerifierSha256: VERIFIER.sha256 } })).outcome),
      "pass"
    );
  });

  it("skips when the target serves no evidence", async () => {
    const bare = () => ({
      object: "record",
      stream: STREAM,
      id: RECORD,
      instance_id: INSTANCE,
      data: { label: "hello" },
    });
    await skipped({ serve: bare }, "no evidence items");
  });

  it("skips when the served item of the pinned type has no refs", async () => {
    const unmapped = (defect: Defect) => {
      const record = servedRecord(defect);
      const [attester, mapping] = record.evidence as Json[];
      const { refs: _refs, ...rest } = mapping as Json;
      return { ...record, evidence: [attester, rest] };
    };
    await skipped({ serve: unmapped }, "exactly one served item of the pinned type with refs");
  });

  it("skips when the pinned verifier rejects the record the target served", async () => {
    await skipped({ verify: () => Promise.resolve("other-rejected") }, "no conforming control");
    await skipped({ verify: () => Promise.resolve("mapping-rejected") }, "no conforming control");
  });

  it("skips when the verifier accepts a changed covered value, so its verdicts mean nothing", async () => {
    await skipped({ verify: () => Promise.resolve("valid") }, "does not check the proof");
  });

  it("skips when the verifier cannot run", async () => {
    await skipped(
      { verify: () => Promise.reject(new Error("verifier crashed")) },
      "verify the record offline with the pinned verifier failed while arranging the case: Error: verifier crashed"
    );
  });

  it("skips a refs edit that the verifier rejects for a reason outside the mapping proof", async () => {
    const strictShape = (record: Json) =>
      Promise.resolve(
        (record.evidence as Json[]).some((item) => Array.isArray(item.refs) && item.refs.some((ref) => ref !== "a"))
          ? ("other-rejected" as const)
          : verifier("clean")(record)
      );
    await skipped({ verify: strictShape }, "outside the mapping item's proof", [REFS]);
  });

  it("skips 4.7-8 when the mapping item names no delivered item", async () => {
    const dangling = (defect: Defect) => {
      const record = servedRecord(defect);
      const [attester, mapping] = record.evidence as Json[];
      return { ...record, evidence: [attester, { ...mapping, refs: ["urn:example:elsewhere"] }] };
    };
    const coversLabel: EvidenceBindingFixture["verify"] = (record) =>
      Promise.resolve((record.data as Json).label === "hello" ? "valid" : "mapping-rejected");
    await skipped({ serve: dangling, verify: coversLabel }, "names no delivered item", [MAPPING]);
  });

  it("skips an edit the profile fixture cannot express or that changes more than it claims", async () => {
    await skipped({ edit: () => Promise.resolve(null) }, "cannot express the referenced-item edit", [MAPPING]);
    const changesData: EvidenceBindingFixture["edit"] = (record, change) =>
      Promise.resolve({ ...honestEdits(record, change), data: { label: "other" } });
    await skipped({ edit: changesData }, "outside its evidence", [MAPPING]);
    const touchesMapping: EvidenceBindingFixture["edit"] = (record, change) => {
      const edited = honestEdits(record, change);
      return Promise.resolve({
        ...edited,
        evidence: (edited.evidence as Json[]).map((item) =>
          item.id === "m" ? { ...item, proof: { mac: "forged" } } : item
        ),
      });
    };
    await skipped({ edit: touchesMapping }, "changed the mapping item", [MAPPING]);
    const unchanged: EvidenceBindingFixture["edit"] = (record) => Promise.resolve(record);
    await skipped({ edit: unchanged }, "left the evidence unchanged", [MAPPING]);
  });
});

describe("only what the target served over HTTP is graded", () => {
  it("fails when the read does not return the fixture's record", async () => {
    const wrong = (defect: Defect) => ({ ...servedRecord(defect), id: "other" });
    const result = await run(REFS, { serve: wrong });
    assert.equal(legacyOutcomeName(result.outcome), "fail");
    assert.equal(result.evidence?.length, 1);
  });

  it("does not let the fixture supply the proof it grades", async () => {
    const stale = await run(REFS, { fixture: { accessToken: "wrong" } });
    assert.equal(legacyOutcomeName(stale.outcome), "not-verified");
  });
});

const CONFIG_FIELD = /configSha256/u;
const ARTIFACT_REASON = /artifact/u;
const CONFIGURATION_REASON = /configuration/u;

// A review packet binds to exactly the subject, role, artifact and configuration it
// describes. A display version in common does not make two deployments the same.
describe("a review packet matches only the exact subject it describes", () => {
  const hex = (seed: string) => sha256(Buffer.from(seed));
  const SUBJECT: SubjectPins = {
    party: { id: "app-one", clientId: "client-1", issuer: "https://as.invalid" },
    artifactSha256: [hex("image-a"), hex("image-b")],
    configSha256: hex("config"),
  };
  const IDENTITY = { deploymentSha256: hex("deployment"), adapterFixtureSha256: hex("fixture") };
  const directory = mkdtempSync(join(tmpdir(), "binding-"));
  const artifactBytes = Buffer.from("review capture");
  writeFileSync(join(directory, "capture.txt"), artifactBytes);
  const base = { id: "target", version: "1.0.0", baseUrl: "https://t.invalid", reviewIdentity: IDENTITY };

  function packet(subject: SubjectPins | undefined, role = "client") {
    return {
      clauseId: "3.0-2",
      role,
      target: { ...base, ...(subject && { subject }) },
      specSha256: SPEC_SOURCE.sha256,
      suiteSha256: SUITE_SHA256,
      claim: "The client behaves as described.",
      reviewedBy: "Reviewer",
      reviewedOn: "2026-01-02",
      outcome: "pass",
      evidenceFiles: [{ path: "capture.txt", description: "capture", sha256: sha256(artifactBytes) }],
    };
  }
  const validate = (subject: SubjectPins | undefined, claimed: SubjectPins | undefined, role = "client") =>
    validateReviewEvidence(
      { directory, packets: [packet(claimed, role)] },
      { ...base, roles: ["client"], ...(subject && { subject }) },
      SPEC_SOURCE.sha256
    );

  it("accepts a packet whose subject, artifacts and configuration all match", () => {
    const [found] = validate(SUBJECT, SUBJECT);
    assert.deepEqual(found?.target.subject, SUBJECT);
  });

  it("accepts the same artifacts listed in a different order", () => {
    const reordered = { ...SUBJECT, artifactSha256: [...SUBJECT.artifactSha256].reverse() };
    assert.equal(validate(SUBJECT, reordered).length, 1);
  });

  const mismatches: readonly [string, SubjectPins][] = [
    ["a different client or app", { ...SUBJECT, party: { ...SUBJECT.party, id: "app-two" } }],
    ["a different PDPP client identity", { ...SUBJECT, party: { ...SUBJECT.party, clientId: "client-2" } }],
    ["a different issuer context", { ...SUBJECT, party: { ...SUBJECT.party, issuer: "https://other.invalid" } }],
    ["a different deployed artifact", { ...SUBJECT, artifactSha256: [hex("image-a"), hex("image-z")] }],
    ["a missing deployed artifact", { ...SUBJECT, artifactSha256: [hex("image-a")] }],
    ["a different relevant configuration", { ...SUBJECT, configSha256: hex("other-config") }],
  ];
  for (const [name, claimed] of mismatches) {
    it(`rejects ${name} even when the display version matches`, () => {
      assert.throws(() => validate(SUBJECT, claimed), ReviewEvidenceError);
    });
  }

  it("rejects a packet for a different role", () => {
    assert.throws(() => validate(SUBJECT, SUBJECT, "authorization-server"), ReviewEvidenceError);
  });

  it("rejects a packet with no subject when the run pins one", () => {
    assert.throws(() => validate(SUBJECT, undefined), ReviewEvidenceError);
  });

  it("rejects a packet that claims a subject the run does not pin", () => {
    assert.throws(() => validate(undefined, SUBJECT), ReviewEvidenceError);
  });

  it("rejects an artifact digest that is not a lowercase SHA-256", () => {
    assert.throws(() => validate(SUBJECT, { ...SUBJECT, artifactSha256: ["v1.0.0"] }), ReviewEvidenceError);
  });

  it("names the field that differs", () => {
    assert.throws(() => validate(SUBJECT, { ...SUBJECT, configSha256: hex("other-config") }), CONFIG_FIELD);
  });
});

describe("production attribution", () => {
  const hex = (seed: string) => sha256(Buffer.from(seed));
  const tested: SubjectPins = {
    party: { id: "app-one" },
    artifactSha256: [hex("image-a")],
    configSha256: hex("config"),
  };

  it("keeps the test-deployment scope when no production release is named", () => {
    assert.equal(deploymentScope(tested, undefined).scope, "test-deployment");
  });

  it("keeps the test-deployment scope when a production artifact differs", () => {
    const result = deploymentScope(tested, {
      party: tested.party,
      artifactSha256: [hex("image-b")],
      configSha256: tested.configSha256,
    });
    assert.equal(result.scope, "test-deployment");
    assert.match(result.reason, ARTIFACT_REASON);
  });

  it("keeps the test-deployment scope when the production configuration differs", () => {
    const result = deploymentScope(tested, {
      party: tested.party,
      artifactSha256: tested.artifactSha256,
      configSha256: hex("prod"),
    });
    assert.equal(result.scope, "test-deployment");
    assert.match(result.reason, CONFIGURATION_REASON);
  });

  it("says the pins match the supplied production release only when artifacts and configuration both match", () => {
    const release = {
      party: tested.party,
      artifactSha256: [...tested.artifactSha256],
      configSha256: tested.configSha256,
    };
    assert.equal(deploymentScope(tested, release).scope, "matches-supplied-production");
  });
});

it("does not judge evidence binding from a non-decisive detail response", async () => {
  const [binding] = EVIDENCE_BINDING_CASES;
  assert.ok(binding);
  const transient = await run(binding.caseId, { status: 503, serve: () => ({}) });
  assert.equal(legacyOutcomeName(transient.outcome), "not-verified");
  const undecodable = await run(binding.caseId, { serve: () => ({}) });
  assert.equal(legacyOutcomeName(undecodable.outcome), "not-verified");
  const wrong = await run(binding.caseId, {
    serve: (defect) => ({ ...servedRecord(defect), id: "wrong-fixture-record" }),
  });
  assert.equal(legacyOutcomeName(wrong.outcome), "fail");
});
