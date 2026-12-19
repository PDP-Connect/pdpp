// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { refreshRunSecrets } from "../src/harness/kit/run-secrets-refresh.ts";

const runWith = (secrets: Record<string, string>): KitRun => ({ bases: {}, multiInstance: false, parameters: {} as KitRun["parameters"], secrets });

describe("a product that starts again prints new private values", () => {
  it("reads the rewritten context file into the run, so the owner token is the current boot's", () => {
    const file = join(mkdtempSync(join(tmpdir(), "refresh-")), "context.json");
    const run = runWith({ OWNER_TOKEN: "first-boot-token", OPERATOR_TOKEN: "operator-token" });
    writeFileSync(file, JSON.stringify({ values: {}, env: { OWNER_TOKEN: "second-boot-token", OPERATOR_TOKEN: "operator-token", ACCOUNT_SESSION: "new-session" } }));
    assert.deepEqual([...refreshRunSecrets(run, file)].sort(), ["ACCOUNT_SESSION", "OWNER_TOKEN"]);
    assert.equal(run.secrets.OWNER_TOKEN, "second-boot-token");
    assert.equal(run.secrets.ACCOUNT_SESSION, "new-session");
  });
  it("reads the launcher's own env file too, which a verb that starts the product again rewrites", () => {
    const dir = mkdtempSync(join(tmpdir(), "refresh-env-"));
    const envFile = join(dir, "env.json");
    const run = runWith({ OWNER_TOKEN: "first-boot-token" });
    writeFileSync(envFile, JSON.stringify({ OWNER_TOKEN: "after-clock-move", OPERATOR_TOKEN: "operator" }));
    assert.deepEqual([...refreshRunSecrets(run, undefined, envFile)].sort(), ["OPERATOR_TOKEN", "OWNER_TOKEN"]);
    assert.equal(run.secrets.OWNER_TOKEN, "after-clock-move");
  });
  it("keeps the earlier values when the file is absent or not readable", () => {
    const run = runWith({ OWNER_TOKEN: "first-boot-token" });
    assert.deepEqual(refreshRunSecrets(run, undefined), []);
    assert.deepEqual(refreshRunSecrets(run, "/nonexistent/context.json"), []);
    assert.equal(run.secrets.OWNER_TOKEN, "first-boot-token");
  });
});
