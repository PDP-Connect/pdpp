// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${NAME} is the contract's own placeholder syntax, written as text on purpose.
// What the run command does when the setup is wrong or the product does not come up: a clear refusal in words, a fast
// exit, a result folder that says what happened, and nothing left running. And the rules about what a kit may decide.

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Executor } from "../src/run/executor.ts";
import { EXIT, run } from "../src/run/lifecycle.ts";
import { fixtureProduct, type FixtureProduct, removeFixtureRoots, wholeCatalogue } from "./fixtures/run-fixture.ts";
import { LoopbackGrants } from "./fixtures/loopback-grant.ts";

after(removeFixtureRoots);

const quick: Executor = {
  name: "quick",
  async run(context) {
    writeFileSync(join(context.instance().stateDir, "ran"), "yes");
    return { rows: [{ role: "resource-server", id: "3.0-1", verdict: "pass", reasons: [], cases: ["quick/one"] }], notes: [], exit: 0 };
  },
};

async function runIt(product: FixtureProduct, extra: Partial<Parameters<typeof run>[0]> = {}) {
  const outDir = join(product.root, "out");
  const written: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  const began = Date.now();
  const grants = new LoopbackGrants();
  let exit: number;
  try {
    exit = await run({
      declarationFile: product.declarationFile,
      parametersFile: product.parametersFile,
      launcherCwd: product.launcherCwd,
      outDir,
      executor: quick,
      select: [],
      skip: [],
      waitFloorSeconds: 1,
      portChosen: grants.allow,
      ...extra,
    });
  } finally {
    grants.revoke();
    process.stderr.write = original;
  }
  const manifest = JSON.parse(readFileSync(join(outDir, "run.json"), "utf8")) as Record<string, any>;
  return { exit, outDir, manifest, stderr: written.join(""), seconds: (Date.now() - began) / 1000 };
}

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)]));

test("a launcher that fails to start the product is a clear refusal, and nothing is left", async () => {
  const result = await runIt(fixtureProduct({ flags: ["--fail-up"] }));
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.stderr, /launcher's `up` exited 1/u);
  assert.match(result.stderr, /the data folder is read-only/u);
  assert.equal(result.manifest.status, "failed");
  assert.equal(result.manifest.cleanup.ok, true);
  assert.ok(result.seconds < 20, `refused in ${result.seconds} s`);
});

test("a launcher whose `up` never returns is stopped at the wait and refused, not waited for", async () => {
  const result = await runIt(fixtureProduct({ flags: ["--hang-up"], startSeconds: 1 }));
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.stderr, /`up` did not finish within 1 s and was stopped/u);
  assert.equal(result.manifest.cleanup.ok, true);
  assert.ok(result.seconds < 30, `refused in ${result.seconds} s`);
});

test("a product that starts but never answers its health address is refused with the address named", async () => {
  const result = await runIt(fixtureProduct({ flags: ["--no-listen", "--leaky"], startSeconds: 2 }));
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.stderr, /did not answer http:\/\/127\.0\.0\.1:\d+\/health/u);
  assert.equal(result.manifest.cleanup.ok, true, "the sweep stopped the product its launcher could not");
  assert.ok(result.seconds < 30);
});

test("a launcher that does not exist is refused at intake before anything starts", async () => {
  const product = fixtureProduct({ editParameters: (p) => (p.launcher.command = ["no-such-launcher-binary"]) });
  const result = await runIt(product);
  assert.equal(result.exit, EXIT.usage);
  assert.match(result.stderr, /no-such-launcher-binary/u);
  assert.equal(result.manifest.status, "refused");
});

test("a result folder that is not empty is not written into", async () => {
  const product = fixtureProduct();
  const outDir = join(product.root, "out");
  await runIt(product);
  assert.equal(existsSync(join(outDir, "run.json")), true);
  const again = await runIt(product);
  assert.equal(again.exit, EXIT.usage);
  assert.match(again.stderr, /is not empty/u);
});

test("a route or page that points outside the product's listeners is refused at intake", async () => {
  const product = fixtureProduct({
    editParameters: (p) => {
      p.routes = { signIn: { method: "POST", url: "http://stand-in.example/sign-in", as: "none" } };
      p.addresses.health = "${HEALTH_URL}";
    },
  });
  const result = await runIt(product);
  assert.equal(result.exit, EXIT.usage);
  assert.match(result.stderr, /routes\.signIn\.url/u);
  assert.match(result.stderr, /addresses\.health/u);
});

test("the launcher output fills only names the parameters use; the rest is dropped and never written", async () => {
  const product = fixtureProduct();
  const result = await runIt(product);
  assert.equal(result.exit, 0);
  const instance = (result.manifest.instances as Record<string, unknown>[])[0] ?? {};
  assert.deepEqual(instance.envNames, []);
  assert.deepEqual(instance.envNamesIgnored, ["FIXTURE_SECRET"]);
  for (const file of filesUnder(result.outDir)) {
    assert.equal(readFileSync(file, "utf8").includes("s3cret-value-not-for-logs"), false, `${file} holds the launcher's secret`);
  }
});

test("a name the parameters use is taken from the launcher output", async () => {
  const product = fixtureProduct({ editParameters: (p) => (p.identities = { appUser: { login: "a@example.test", secret: "${FIXTURE_SECRET}", signIn: "route" } }) });
  const result = await runIt(product);
  assert.equal(result.exit, 0);
  assert.deepEqual((result.manifest.instances as Record<string, unknown>[])[0]?.envNames, ["FIXTURE_SECRET"]);
});

test("the launcher is told no case id, only an opaque nonce", async () => {
  const seen: Executor = {
    name: "seen",
    async run(context) {
      const names = readFileSync(join(context.instance().stateDir, "launcher-env-names.txt"), "utf8").split("\n");
      writeFileSync(join(context.execDir, "names.txt"), names.join("\n"));
      return { rows: [], notes: [], exit: 0 };
    },
  };
  const result = await runIt(fixtureProduct(), { executor: seen });
  const names = readFileSync(join(result.outDir, "executor", "names.txt"), "utf8").split("\n");
  assert.equal(names.includes("PDPP_CASE_ID"), false);
  assert.equal(names.includes("PDPP_CASE_NONCE"), true);
  assert.equal(names.includes("PDPP_STATE_DIR"), true);
});

test("a kit's tiny wait is raised to the suite's floor and the run says so", async () => {
  const product = fixtureProduct({ startSeconds: 1, editParameters: (p) => (p.timings.waitSeconds = 1) });
  const result = await runIt(product, { waitFloorSeconds: 30 });
  assert.equal(result.exit, 0);
  assert.deepEqual(result.manifest.flooredWaits, ["startSeconds: the kit asked 1 s, the suite used 30 s", "waitSeconds: the kit asked 1 s, the suite used 30 s"]);
});

test("a gap that is only an action the kit does not offer is reported apart from other gaps, and exits 2 unless told", async () => {
  const gaps: Executor = {
    name: "gaps",
    async run() {
      return {
        exit: 2,
        notes: [],
        rows: [
          ...wholeCatalogue((row) => (row.id === "3.0-3" && row.role === "resource-server" ? { verdict: "not-run", reasons: ["control:restart"], cases: [] } : {})),
        ],
      };
    },
  };
  const strict = await runIt(fixtureProduct(), { executor: gaps });
  assert.equal(strict.exit, 2);
  assert.equal(strict.manifest.coverage.everyRecordRan, false);
  assert.equal(strict.manifest.coverage.everyOfferedRecordRan, true);
  assert.deepEqual(strict.manifest.coverage.actionsNotRun, { "control:restart": 1 });
  assert.ok(strict.manifest.coverage.unofferedActions.absent.includes("restart"));
  const lenient = await runIt(fixtureProduct(), { executor: gaps, acceptUnoffered: true });
  assert.equal(lenient.exit, 0);
  assert.equal(lenient.manifest.coverage.everyRecordRan, false);
});
