// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { ADAPTER_CONTROL_MAPPING_V1 } from "../src/controls/adapter-mapping-v1.ts";
import type { ControlBindingV1 } from "../src/controls/v1.ts";
import { CONTROL_CONTRACT_V1, missingControlMessageV1, missingControlsV1 } from "../src/controls/v1.ts";
import { adapterMember, REGISTERED_ADAPTER_MEMBER_NAMES } from "../src/harness/adapter-members.ts";

const names = [
  "deployment",
  "clients",
  "identities",
  "declare",
  "seed",
  "owner-review",
  "lifecycle",
  "clock",
  "restart",
  "peers",
  "app-driver",
];
const full = Object.fromEntries(
  names.map((name) => [
    name,
    {
      kind: "tester-step",
      instructions: "Use the disposable test deployment and record the outcome.",
    },
  ])
) as ControlBindingV1;

test("an empty binding gets one Not run line for each declared operation", () => {
  assert.equal(CONTROL_CONTRACT_V1.id, "pdpp-conformance-controls/1");
  assert.deepEqual(Object.keys(CONTROL_CONTRACT_V1.operations), names);
  const lines = missingControlMessageV1(missingControlsV1({})).split("\n");
  assert.equal(lines.length, names.length);
  names.forEach((name, index) => {
    assert.ok(lines[index]?.startsWith(`Not run: ${name} is unbound.`));
    assert.match(lines[index] ?? "", /Supply an automated binding or a tester step/u);
  });
  assert.deepEqual(missingControlsV1({}, {}, "client"), [{ kind: "operation", operation: "app-driver" }]);
  assert.equal(missingControlsV1({}, {}, "server").length, 10);
});

test("a full binding supplies all operations; concrete drafts identify only genuinely missing inputs", () => {
  assert.equal(missingControlMessageV1(missingControlsV1(full)), "");
  assert.deepEqual(
    missingControlsV1(full, {
      clock: { action: "advance", seconds: 0 },
      declare: {
        action: "set-owner-eligibility",
        source: "synthetic-source",
        owner: "synthetic-owner",
        eligible: false,
      },
    }),
    []
  );
  const missing = missingControlsV1(full, { clock: { action: "advance" } });
  assert.deepEqual(missing, [{ kind: "input", operation: "clock", input: "seconds" }]);
  assert.match(missingControlMessageV1(missing), /Not run: clock is missing input seconds\. Supply seconds/u);
  assert.deepEqual(
    missingControlsV1(full, {
      clients: { action: "register", client: "synthetic", registration: { kind: "hosted", authMethod: "none" } },
      "owner-review": { action: "deny", pending: "fixture-request", owner: "fixture-owner" },
    }),
    [
      { kind: "input", operation: "clients", input: "registration.clientIdUrl" },
      { kind: "input", operation: "owner-review", input: "reason" },
    ]
  );
});

test("every registered adapter member has a disposition, and destinations are published", () => {
  for (const member of REGISTERED_ADAPTER_MEMBER_NAMES) {
    assert.ok(adapterMember(member), member);
    assert.ok(Object.hasOwn(ADAPTER_CONTROL_MAPPING_V1, member), member);
  }
  for (const value of Object.values(ADAPTER_CONTROL_MAPPING_V1)) {
    assert.ok(
      value === "suite fixture" || value === "drop: white-box" || Object.hasOwn(CONTROL_CONTRACT_V1.operations, value),
      value
    );
  }
});
