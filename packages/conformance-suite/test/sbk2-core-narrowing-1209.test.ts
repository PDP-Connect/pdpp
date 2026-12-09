// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { grantSchemaViolations } from "../src/harness/grant-schema.ts";

describe("Core 1378: subject.id is opaque with no format constraint", () => {
  const base = {
    subject: { id: "" },
  };
  it("does not flag an empty subject.id as a format violation", () => {
    const paths = grantSchemaViolations(base as never).map((violation) => violation.path);
    assert.ok(!paths.includes("subject.id"), paths.join(","));
  });
  it("still flags a non-string subject.id", () => {
    const paths = grantSchemaViolations({ subject: { id: 7 } } as never).map((violation) => violation.path);
    assert.ok(paths.includes("subject.id"), paths.join(","));
  });
});
