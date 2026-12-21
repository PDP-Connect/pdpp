// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { finalConsentProblem } from "../src/harness/journey/authorization-journey.ts";

test("a final humanized stream label counts only under the selector bound to the requested stream", () => {
  const final = { html: "<body data-source='fixture-source'>Human-readable label</body>", visible: "Human-readable label", boundLabels: ["fixture_stream"] };
  assert.equal(finalConsentProblem(final, ["fixture_stream"], "fixture-source", "fixture-source"), undefined);
  assert.match(finalConsentProblem({ ...final, visible: "fixture_stream", boundLabels: ["another_stream"] },
    ["fixture_stream"], "fixture-source", "fixture-source") ?? "", /did not show a label/u);
  assert.match(finalConsentProblem({ ...final, html: "" }, ["fixture_stream"], "fixture-source", "fixture-source") ?? "", /requested source/u);
});
