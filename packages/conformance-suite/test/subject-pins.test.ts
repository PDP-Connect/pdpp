// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import type { SubjectPins } from "../src/report/subject.ts";
import { deploymentScope, readSubjectPins, SubjectPinError, subjectMismatches } from "../src/report/subject.ts";

const hex = (seed: string) => createHash("sha256").update(seed).digest("hex");
const PINS: SubjectPins = {
  party: { id: "app-one", clientId: "client-1" },
  artifactSha256: [hex("image-a")],
  configSha256: hex("config"),
};
const NO_PARTY = /party/u;

describe("subject pins identify one subject and no other", () => {
  it("refuses a pin that carries a field this contract does not know", () => {
    assert.throws(
      () => readSubjectPins({ ...PINS, party: { ...PINS.party, environment: "staging" } }),
      SubjectPinError
    );
    assert.throws(() => readSubjectPins({ ...PINS, artifactRole: "worker" }), SubjectPinError);
    assert.deepEqual(readSubjectPins(PINS), PINS);
  });

  it("reads an upper-case digest as the same digest", () => {
    const upper = {
      ...PINS,
      artifactSha256: PINS.artifactSha256.map((value) => value.toUpperCase()),
      configSha256: PINS.configSha256.toUpperCase(),
    };
    const read = readSubjectPins(upper);
    assert.deepEqual(read, PINS);
    assert.deepEqual(subjectMismatches(PINS, read), []);
    assert.throws(() => readSubjectPins({ ...PINS, configSha256: "not-a-digest" }), SubjectPinError);
  });

  it("does not credit a release record that names a different party, or none", () => {
    const release = { artifactSha256: PINS.artifactSha256, configSha256: PINS.configSha256 };
    assert.equal(deploymentScope(PINS, { ...release, party: PINS.party }).scope, "matches-supplied-production");
    const other = deploymentScope(PINS, { ...release, party: { id: "app-two" } });
    assert.equal(other.scope, "test-deployment");
    assert.match(other.reason, NO_PARTY);
    const unnamed = deploymentScope(PINS, release as never);
    assert.equal(unnamed.scope, "test-deployment");
    assert.match(unnamed.reason, NO_PARTY);
  });
});
