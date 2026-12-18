// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { EvidencePackIdentity } from "../src/report/evidence-pack.ts";
import { writeEvidencePack } from "../src/report/evidence-pack.ts";

test("public packs retain a standard Bearer error without making raw credential assignments public", () => {
  const root = mkdtempSync(join(tmpdir(), "pdpp-public-redactor-"));
  try {
    const pack = join(root, "pack");
    const identity: EvidencePackIdentity = {
      configurationSha256: "configuration",
      mode: "full-suite",
      run: { startedAt: "start", finishedAt: "finish" },
      spec: { sha256: "spec", version: "1" },
      suite: { name: "suite", sha256: "suite", version: "1" },
      target: { id: "synthetic", version: "1", roles: [] },
    };
    const syntheticJwt = ["eyJfixtureHeader", "fixturePayload", "fixtureSignature"].join(".");
    const report = {
      challenge: 'Bearer error="invalid_token"',
      headers: {
        "WWW-Authenticate": 'Bearer error="insufficient_scope", error_description="fixture-description-value"',
        Authorization: "Bearer " + syntheticJwt,
      },
      body: {
        access_token: "synthetic-private-value",
        authorization_code: "fixture-code-value",
        signed_assertion: "fixture-assertion-value",
      },
      note: "Owner token=fixture-private-value metadata is not included.",
      copied: "Synthetic header value: " + syntheticJwt,
      core: "Core describes the owner token metadata.",
    };
    writeEvidencePack(
      pack,
      identity,
      { report, assessment: {}, requirements: {}, markdown: report.core },
      { assessment: {}, exchanges: {}, results: report }
    );

    const read = (path: string) => readFileSync(join(pack, path), "utf8");
    const publicReport = read("public/report.json");
    const privateReport = read("private/results.json");
    const view = JSON.parse(publicReport);
    assert.equal(view.challenge, report.challenge);
    assert.equal(view.headers["WWW-Authenticate"], 'Bearer error="insufficient_scope", error_description="[redacted]"');
    assert.equal(view.headers.Authorization, "[redacted]");
    assert.deepEqual(view.body, {
      access_token: "[redacted]",
      authorization_code: "[redacted]",
      signed_assertion: "[redacted]",
    });
    assert.equal(view.note, 'Owner token="[redacted]" metadata is not included.');
    assert.equal(view.copied, "Synthetic header value: [redacted]");
    assert.equal(read("public/report.md"), report.core);

    // The private view retains the current, stricter rendering.
    assert.equal(JSON.parse(privateReport).challenge, 'Bearer [redacted]"invalid_token"');
    for (const fixture of [
      syntheticJwt,
      "fixture-description-value",
      "synthetic-private-value",
      "fixture-private-value",
      "fixture-code-value",
      "fixture-assertion-value",
    ]) {
      assert.ok(!publicReport.includes(fixture), "a synthetic credential was kept in the public pack");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
