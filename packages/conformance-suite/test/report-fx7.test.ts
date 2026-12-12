// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDestinations, ReportPathError } from "../src/report/local-files.ts";
import { buildAttestationContext, PublishInputError } from "../src/report/publish.ts";

const subject = { artifactSha256: [], configSha256: "a".repeat(64), party: { id: "test" } };

test("publication rejects malformed revocation digests and an empty signer root", () => {
  const input = { now: new Date(), subject, trustRoot: { signers: { signer: "PEM" } } };
  assert.throws(() => buildAttestationContext({ ...input, revocations: ["A".repeat(64)] }), PublishInputError);
  assert.throws(() => buildAttestationContext({ ...input, trustRoot: { signers: {} } }), PublishInputError);
  assert.throws(() => buildAttestationContext({ ...input, revocations: null }), PublishInputError);
});

test("destination checks resolve broken symlink aliases", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pdpp-fx7-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const destination = join(root, "report.json");
  const input = join(root, "input-link");
  symlinkSync(destination, input);
  assert.throws(() => checkDestinations([destination], [input]), ReportPathError);
});

test("destination checks fold path case when configured insensitive on any host", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pdpp-fx7-case-policy-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = [join(root, "Report.md"), join(root, "report.md")];
  assert.throws(() => checkDestinations(paths, [], { caseSensitive: false }), ReportPathError);
  assert.doesNotThrow(() => checkDestinations(paths, [], { caseSensitive: true }));
});
