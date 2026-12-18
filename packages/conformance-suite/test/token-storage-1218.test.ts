// Core 1718 measurement (src/harness/families/token-storage.ts): the verdict words come from what the run's search found.

import assert from "node:assert/strict";
import { test } from "node:test";
import { digestForms, inspectStoredCredentials } from "../src/harness/families/token-storage.ts";

/** A state folder as a list of text; the search answers as the channel does. */
const folder = (text: string, files = 1) => async (values: readonly string[]) => ({ files, found: values.map((value) => text.includes(value)) });

test("only digests in the store: digests-only", async () => {
  const hex = digestForms("tok-a")[0] ?? "";
  const other = digestForms("tok-b")[0] ?? "";
  assert.deepEqual(await inspectStoredCredentials(["tok-a", "tok-b"], folder(`${hex} ${other}`)), { inspected: 2, representation: "digests-only" });
});

test("a raw credential anywhere: raw-token-retained", async () => {
  const hex = digestForms("tok-a")[0] ?? "";
  assert.deepEqual(await inspectStoredCredentials(["tok-a", "tok-b"], folder(`${hex} tok-b`)), { inspected: 2, representation: "raw-token-retained" });
});

test("neither form found, or an empty folder: nothing is concluded", async () => {
  assert.equal(await inspectStoredCredentials(["tok-a"], folder("nothing here")), undefined);
  assert.equal(await inspectStoredCredentials(["tok-a"], folder("", 0)), undefined);
  assert.equal(await inspectStoredCredentials([], folder("x")), undefined);
});

test("one credential without its digest in the store: nothing is concluded", async () => {
  const hex = digestForms("tok-a")[0] ?? "";
  assert.equal(await inspectStoredCredentials(["tok-a", "tok-b"], folder(hex ?? "")), undefined);
});
