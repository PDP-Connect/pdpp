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
  it("a named snapshot that cannot be read after a boot is a runner failure, never silent stale values", () => {
    const run = runWith({ OWNER_TOKEN: "first-boot-token" });
    // The suite's own context file missing after a boot: throw (the exit-70 path), do not keep the old boot.
    assert.throws(() => refreshRunSecrets(run, "/nonexistent/context.json"), /private product context could not be read/u);
    // The launcher env file (the no-context path) is held to the same contract when it is named.
    assert.throws(() => refreshRunSecrets(run, undefined, "/nonexistent/env.json"), /launcher env file could not be read/u);
    assert.equal(run.secrets.OWNER_TOKEN, "first-boot-token", "a failed adoption changes nothing it cannot replace");
    // No snapshot source at all is the one no-change case; adoption callers refuse it themselves.
    assert.deepEqual(refreshRunSecrets(run, undefined, undefined), []);
  });
  it("the launcher env file snapshot removes a credential the new boot no longer gives", () => {
    const dir = mkdtempSync(join(tmpdir(), "refresh-env-drop-"));
    const envFile = join(dir, "env.json");
    const run = runWith({ OWNER_TOKEN: "first-boot-token", OPERATOR_TOKEN: "operator-token" });
    writeFileSync(envFile, JSON.stringify({ OPERATOR_TOKEN: "operator-token" }));
    assert.deepEqual(refreshRunSecrets(run, undefined, envFile), ["OWNER_TOKEN"]);
    assert.equal(run.secrets.OWNER_TOKEN, undefined);
  });
  it("two instances adopt only their own snapshot", () => {
    const dir = mkdtempSync(join(tmpdir(), "refresh-isolation-"));
    const first = join(dir, "context-1.json");
    const second = join(dir, "context-2.json");
    writeFileSync(first, JSON.stringify({ env: { OWNER_TOKEN: "instance-one-token" } }));
    writeFileSync(second, JSON.stringify({ env: { OWNER_TOKEN: "instance-two-token" } }));
    const runOne = runWith({ OWNER_TOKEN: "before" });
    const runTwo = runWith({ OWNER_TOKEN: "before" });
    refreshRunSecrets(runOne, first);
    assert.equal(runOne.secrets.OWNER_TOKEN, "instance-one-token");
    assert.equal(runTwo.secrets.OWNER_TOKEN, "before", "the other instance is untouched until its own boot");
    refreshRunSecrets(runTwo, second);
    assert.equal(runTwo.secrets.OWNER_TOKEN, "instance-two-token");
    assert.equal(runOne.secrets.OWNER_TOKEN, "instance-one-token");
  });
});
