// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A kit names the owner's internal subject by a launcher value; the suite compares the product's token answers with it.
//
// Protected risk: AS-9 failing "the answer's subject_id was not the internal subject" because the suite had no subject of its own
// and compared the answer with the client's pairwise subject.

import assert from "node:assert/strict";
import { test } from "node:test";
import { internalSubjectOf, type KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const kit = (named: string | undefined, secrets: Record<string, string>): KitRun => {
  const run = runFor("http://127.0.0.1:1");
  return { ...run, secrets, parameters: { ...run.parameters, ...(named && { internalSubject: named }) } } as unknown as KitRun;
};

test("the internal subject is the launcher value the kit names", () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
  assert.equal(internalSubjectOf(kit("${OWNER_ADDRESS}", { OWNER_ADDRESS: "0xabc" })), "0xabc");
});

test("a kit that names none, or a value the launcher did not print, gives none", () => {
  assert.equal(internalSubjectOf(kit(undefined, { OWNER_ADDRESS: "0xabc" })), undefined);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
  assert.equal(internalSubjectOf(kit("${OWNER_ADDRESS}", {})), undefined);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
  assert.equal(internalSubjectOf(kit("${OWNER_ADDRESS}", { OWNER_ADDRESS: "" })), undefined);
});
