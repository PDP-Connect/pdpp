import assert from "node:assert/strict";
import { test } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { compareBuild } from "../src/harness/answering-build.ts";
import { healthAndBuild } from "../src/targets/http-target.ts";

const commit = "1".repeat(40);
const digest = "sha256:" + "2".repeat(64);
function run(pin: string, launched?: string): KitRun {
  return { bases: {}, secrets: launched ? { PRODUCT_BUILD_COMMIT: launched } : {}, parameters: { subject: { pins: { product: pin } } } } as unknown as KitRun;
}

test("a content pin needs the recorded full commit from the actual launcher", () => {
  assert.deepEqual(healthAndBuild(run(digest, commit)).declaredBuild, { commit, dirty: false });
  assert.equal(healthAndBuild(run(digest)).declaredBuild, undefined);
  assert.equal(healthAndBuild(run(digest, "123456")).declaredBuild, undefined);
  assert.equal(healthAndBuild(run("a".repeat(40), commit)).declaredBuild?.commit, "a".repeat(40));
  const built = healthAndBuild(run(digest, commit)).declaredBuild;
  assert.equal(compareBuild(built, { commit, dirty: false, source: "launcher" }).kind, "launcher-declared");
  assert.equal(compareBuild(built, { commit, dirty: false, source: "embedded" }).kind, "equal");
});
