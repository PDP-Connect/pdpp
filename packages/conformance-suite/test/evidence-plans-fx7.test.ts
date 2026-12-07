// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { indexEvidenceProcedures } from "../src/requirements/evidence-plans.ts";

const DUPLICATE_PROCEDURE = /Duplicate evidence procedure/u;
const procedure = (id: string) => ({
  id,
  clauseIds: ["2.2-1"],
  applicabilityEvidence: "deployment input",
  controls: "a control",
  method: "executable-coverage" as const,
  observe: "a decision",
  setup: "a fixture",
});

test("evidence clause indexes reject a duplicate rather than hiding an earlier procedure", () => {
  assert.throws(() => indexEvidenceProcedures([procedure("first"), procedure("second")]), DUPLICATE_PROCEDURE);
});
