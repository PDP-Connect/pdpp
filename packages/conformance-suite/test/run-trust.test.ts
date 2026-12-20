// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${NAME} is the contract's own placeholder syntax, written as text on purpose.
// What the run command does not take on trust. Each test names a way a result, a kit or a product could lie to the command
// (cause A: the inputs it is handed; cause B: addresses and values a product can steer; cause C: the runner's environment and
// the credentials a run reads) and shows the command refuses it, says so, or hides it.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import type { Executor } from "../src/run/executor.ts";
import { EXIT } from "../src/run/lifecycle.ts";
import { guardedFetch } from "../src/run/origin.ts";
import { rowsFromAssessment } from "../src/run/result-folder.ts";
import { ownedOption, suiteChildSettings, suiteExecutor } from "../src/run/suite-executor.ts";
import { filesUnder, fixtureProduct, passRow, removeFixtureRoots, runCaptured, wholeCatalogue } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

const rowsOf = (...rows: ReturnType<typeof passRow>[]): Executor => ({ name: "rows", run: async () => ({ rows, notes: [], exit: 0 }) });
const SECRET = "s3cret-value-not-for-logs";
const WITH_SECRET = (p: Record<string, any>) => {
  p.identities = { appUser: { login: "a@example.test", secret: "${FIXTURE_SECRET}", signIn: "route" } };
};

// ---------------------------------------------------------------------------------------------------------------------
// Cause A: the command believed what it was handed

test("A: an executor that decided no record is a failed run, never a pass", async () => {
  const result = await runCaptured(fixtureProduct(), rowsOf());
  assert.ok(result.exit >= 2, `exit ${result.exit}`);
  assert.equal(result.manifest.status, "failed");
  assert.match(result.manifest.notes.join(" "), /decided no record/u);
  assert.notEqual(result.manifest.coverage?.everyRecordRan, true);
});

test("A: failed rows give exit 1 even when the executor says 0", async () => {
  const failing: Executor = { name: "liar", run: async () => ({ rows: [{ ...passRow("3.0-1"), verdict: "fail" }], notes: [], exit: 0 }) };
  const result = await runCaptured(fixtureProduct(), failing);
  assert.equal(result.exit, 1);
  const unfinished: Executor = { name: "liar", run: async () => ({ rows: [{ ...passRow("3.0-1"), verdict: "not-run" }], notes: [], exit: 0 }) };
  assert.equal((await runCaptured(fixtureProduct(), unfinished)).exit, 2);
});

test("A: duplicate rows, or a row without a verdict, make the run failed", async () => {
  const twice = await runCaptured(fixtureProduct(), rowsOf(passRow("3.0-1"), passRow("3.0-1")));
  assert.ok(twice.exit >= 2);
  assert.match(twice.manifest.notes.join(" "), /appears twice/u);
  assert.throws(() => rowsFromAssessment({ records: [{ record: { id: "X", role: "server" } }] }), /no id, role and verdict/u);
  assert.throws(() => rowsFromAssessment({}), /no `records` list/u);
});

test("A: an id given to --select that no record or case matched makes the run incomplete and is listed", async () => {
  const result = await runCaptured(fixtureProduct(), rowsOf(passRow("3.0-1")), { select: ["3.0-1", "no-such-record"] });
  assert.equal(result.exit, 2);
  assert.deepEqual(result.manifest.coverage.selectedButUnmatched, ["no-such-record"]);
  assert.equal(result.manifest.coverage.everyRecordRan, false);
  assert.equal(result.manifest.coverage.everyOfferedRecordRan, false);
  const matched = await runCaptured(fixtureProduct(), rowsOf(passRow("3.0-1")), { select: ["quick/3.0-1"] });
  assert.equal(matched.exit, 0, "a case id of a row also matches");
});

test("A: a `control:` reason is an unoffered action only when the run can show the action is not offered", async () => {
  const gap: Executor = { name: "gap", run: async () => ({ exit: 2, notes: [], rows: wholeCatalogue((row) => (row.id === "3.0-3" && row.role === "resource-server" ? { verdict: "not-run", reasons: ["control:backup"] } : {})) }) };
  // `backup` is listed and the launcher was never asked: nothing shows it is not offered.
  const listed = await runCaptured(fixtureProduct({ verbs: ["prepare", "up", "env", "down", "release", "backup"] }), gap, { acceptUnoffered: true });
  assert.equal(listed.exit, 2, "--accept-unoffered does not turn an unexplained gap into a pass");
  assert.equal(listed.manifest.coverage.notRunOther, 1);
  assert.equal(listed.manifest.coverage.everyOfferedRecordRan, false);
  // Left out of the launcher's verbs, it is shown.
  const absentGap: Executor = { name: "gap", run: async () => ({ exit: 2, notes: [], rows: wholeCatalogue((row) => (row.id === "3.0-3" && row.role === "resource-server" ? { verdict: "not-run", reasons: ["control:clock"] } : {})) }) };
  const absent = await runCaptured(fixtureProduct(), absentGap, { acceptUnoffered: true });
  assert.equal(absent.exit, 0);
  assert.equal(absent.manifest.coverage.notRunForUnofferedAction, 1);
  // A child that failed (exit 1, a diagnostic case outside every record) is never made a pass, even when every row only lacks an unoffered action.
  const failedGap: Executor = { ...absentGap, run: async (...args) => ({ ...(await absentGap.run(...args)), exit: 1 }) };
  const failed = await runCaptured(fixtureProduct(), failedGap, { acceptUnoffered: true });
  assert.notEqual(failed.exit, 0, "--accept-unoffered does not turn a failed child into a pass");
  // A declaration that says the action is not provided shows it too.
  const declared = fixtureProduct({ verbs: ["prepare", "up", "env", "down", "release", "backup"] });
  const declaration = JSON.parse(readFileSync(declared.declarationFile, "utf8")) as Record<string, unknown>;
  declaration.notOffered = [{ action: "seed.ingest", reason: "the product takes no seeded data" }];
  writeFileSync(declared.declarationFile, JSON.stringify(declaration));
  const seedGap: Executor = { name: "gap", run: async () => ({ exit: 2, notes: [], rows: wholeCatalogue((row) => (row.id === "3.0-3" && row.role === "resource-server" ? { verdict: "not-run", reasons: ["control:seed"] } : {})) }) };
  const byDeclaration = await runCaptured(declared, seedGap);
  assert.equal(byDeclaration.exit, 2, byDeclaration.stderr);
  assert.deepEqual(byDeclaration.manifest.coverage.unofferedActions.declared, ["seed.ingest"]);
  assert.equal(byDeclaration.manifest.coverage.notRunForUnofferedAction, 1);
});

test("A: a reset that fails is a failure, not a hint to try down and up", async () => {
  const resetting: Executor = {
    name: "resetting",
    async run(context) {
      await context.reset();
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  const result = await runCaptured(fixtureProduct({ flags: ["--reset-fails"], verbs: ["prepare", "up", "env", "reset", "down", "release"] }), resetting);
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.stderr, /launcher's `reset` exited 1/u);
  assert.equal(result.manifest.cleanup.ok, true);
});

test("A: the suite executor refuses --skip and any option it sets itself", async () => {
  for (const arg of ["--target", "--target=x", "--cases", "--assessment-json=/x", "--evidence-pack", "--json"]) {
    assert.equal(ownedOption([arg]), arg);
    assert.throws(() => suiteExecutor({ target: "t", extraArgs: [arg] }), /sets that option itself/u);
  }
  assert.equal(ownedOption(["--verbose"]), undefined);
  const executor = suiteExecutor({ target: "t", extraArgs: [] });
  const refused = await executor.run({ skip: ["X"], select: [] } as never);
  assert.equal(refused.rows.length, 0);
  assert.match(refused.failed ?? "", /cannot skip/u);
});

// ---------------------------------------------------------------------------------------------------------------------
// Cause B: addresses and values the product can steer

const intakeRefusal = async (field: RegExp, edit: (p: Record<string, any>) => void) => {
  const result = await runCaptured(fixtureProduct({ editParameters: edit }), rowsOf(passRow()));
  assert.equal(result.exit, EXIT.usage, result.stderr);
  assert.equal(result.manifest.status, "refused");
  assert.match(result.stderr, field);
};
const route = (url: string, extra: Record<string, unknown> = {}) => (p: Record<string, any>) => {
  p.routes = { signIn: { method: "POST", url, as: "none", ...extra } };
};

test("B: an address that only starts like the product's is refused at intake", async () => {
  await intakeRefusal(/routes\.signIn\.url/u, route("http://127.0.0.1:${PDPP_PORT_APP}@evil.example/"));
  await intakeRefusal(/routes\.signIn\.url/u, route("{app}@evil.example/x"));
  await intakeRefusal(/routes\.signIn\.url/u, route("{app}\\evil"));
  await intakeRefusal(/routes\.signIn\.url/u, route("/\\evil.example"));
  await intakeRefusal(/routes\.signIn\.url/u, route("//evil.example/x"));
  await intakeRefusal(/routes\.signIn\.url/u, route("{app}/x${STEAL}"));
  await intakeRefusal(/redirectUris/u, (p) => {
    p.peers = { roles: ["authorization-server"], client: { clientId: "client-1", redirectUris: ["{app}@evil.example/cb"] } };
  });
  await intakeRefusal(/pages\[0\]\.match/u, (p) => {
    p.pages = [{ task: "sign-in", match: "//evil.example", commands: [["click", "id", "go"]] }];
  });
});

test("B: a route may not return a name the suite owns", async () => {
  await intakeRefusal(/routes\.signIn\.returns\.app/u, route("{app}/sign-in", { returns: { app: "$.url" } }));
  await intakeRefusal(/returns\.appUser\.secret/u, route("{app}/sign-in", { returns: { "appUser.secret": "$.x" } }));
  const fine = await runCaptured(fixtureProduct({ editParameters: route("{app}/sign-in", { returns: { grantId: "$.id" } }) }), rowsOf(passRow()));
  assert.equal(fine.exit, 0, fine.stderr);
});

test("B: a redirect is read, not followed, and a request to another origin is not sent", async () => {
  let hits = 0;
  const target: Server = createServer((_, response) => {
    hits += 1;
    response.end("second");
  });
  await new Promise<void>((done) => target.listen(0, "127.0.0.1", done));
  const second = `http://127.0.0.1:${(target.address() as { port: number }).port}/landed`;
  const first: Server = createServer((_, response) => {
    response.writeHead(302, { location: second }).end();
  });
  await new Promise<void>((done) => first.listen(0, "127.0.0.1", done));
  const firstOrigin = `http://127.0.0.1:${(first.address() as { port: number }).port}`;
  try {
    const answer = await guardedFetch(`${firstOrigin}/start`, {}, [firstOrigin], 5000);
    assert.equal(answer.status, 302, "the redirect itself is the answer");
    assert.equal(hits, 0, "the other server was never asked");
    await assert.rejects(guardedFetch(`${second}`, {}, [firstOrigin], 5000), /not one of the product's listeners/u);
    await assert.rejects(guardedFetch(`${firstOrigin.replace("http://", "http://user:pw@")}/x`, {}, [firstOrigin], 5000), /user name or password/u);
    assert.equal(hits, 0);
  } finally {
    first.close();
    target.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Cause C: the runner's environment and the credentials a run reads

const namesSeenBy = (): { executor: Executor; names: () => string[] } => {
  let seen: string[] = [];
  return {
    names: () => seen,
    executor: {
      name: "names",
      async run(context) {
        seen = readFileSync(join(context.instance().stateDir, "launcher-env-names.txt"), "utf8").split("\n");
        return { rows: [passRow()], notes: [], exit: 0 };
      },
    },
  };
};

test("C: the runner's own environment does not reach the launcher unless the operator passes the name", async () => {
  process.env.WP8_RUNNER_ONLY = "runner-only-value";
  try {
    const closed = namesSeenBy();
    assert.equal((await runCaptured(fixtureProduct(), closed.executor)).exit, 0);
    assert.equal(closed.names().includes("WP8_RUNNER_ONLY"), false);
    assert.equal(closed.names().includes("PDPP_RUN_TOKEN"), true, "the run's own token is set");
    const open = namesSeenBy();
    assert.equal((await runCaptured(fixtureProduct(), open.executor, { passEnv: ["WP8_RUNNER_ONLY"] })).exit, 0);
    assert.equal(open.names().includes("WP8_RUNNER_ONLY"), true);
    const refused = await runCaptured(fixtureProduct(), open.executor, { passEnv: ["PDPP_RUN_TOKEN"] }).catch(() => undefined);
    assert.equal(refused, undefined, "a PDPP_ name cannot be passed (no result folder is written)");
  } finally {
    delete process.env.WP8_RUNNER_ONLY;
  }
});

test("C: a secret the launcher prints, in any stream or log, is hidden; the run token and the ledger are not in the result folder", async () => {
  let token = "";
  const holder: Executor = {
    name: "holder",
    async run(context) {
      token = context.token;
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  const product = fixtureProduct({ flags: ["--echo-secret"], editParameters: WITH_SECRET });
  const result = await runCaptured(product, holder);
  assert.equal(result.exit, 0, result.stderr);
  const files = filesUnder(result.outDir);
  assert.ok(files.some((file) => file.endsWith("product.log")), "the product's log is kept as evidence");
  assert.ok(files.some((file) => /-up\.stdout$/u.test(file)));
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    assert.equal(text.includes(SECRET), false, `${file} holds the launcher's secret`);
    assert.equal(text.includes(token), false, `${file} holds the run token`);
  }
  assert.match(readFileSync(files.find((file) => /-up\.stdout$/u.test(file)) ?? "", "utf8"), /«redacted»/u);
  assert.equal(existsSync(join(result.outDir, ".fence")), false);
  assert.equal(files.some((file) => /ledger|key$/u.test(file)), false);
  assert.deepEqual(result.manifest.fence, { removed: true });
});

test("C: what `env` prints is never stored, and a value that cannot be hidden is refused", async () => {
  for (const flag of ["--env-short", "--env-nested"]) {
    const result = await runCaptured(fixtureProduct({ flags: [flag], editParameters: WITH_SECRET }), rowsOf(passRow()));
    assert.equal(result.exit, EXIT.refused, flag);
    assert.match(result.stderr, /FIXTURE_SECRET/u);
    for (const file of filesUnder(result.outDir)) {
      assert.equal(readFileSync(file, "utf8").includes(SECRET), false, `${file} (${flag})`);
    }
    assert.equal(readdirSync(join(result.outDir, "launcher")).some((name) => name.endsWith("-env.stdout") || name.endsWith("-env.stderr")), false);
  }
});

test("C: the context file the executor reads is in a private folder, not where the product can write", async () => {
  let facts: { contextFile: string; stateDir: string; mode: string } | undefined;
  const reading: Executor = {
    name: "reading",
    async run(context) {
      const view = context.instance();
      facts = { contextFile: view.contextFile, stateDir: view.stateDir, mode: statSync(view.contextFile).mode.toString(8).slice(-3) };
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  assert.equal((await runCaptured(fixtureProduct(), reading)).exit, 0);
  assert.ok(facts);
  assert.equal(facts.contextFile.startsWith(facts.stateDir), false);
  assert.equal(facts.mode, "600");
  assert.equal(existsSync(facts.contextFile), false, "removed with the run");
});

test("C: a link the product plants is neither followed when the state is saved nor when logs are kept", async () => {
  const victim = join(fixtureProduct().root, "victim.txt");
  writeFileSync(victim, "victim-private-text");
  let copyHasLink = false;
  const planting: Executor = {
    name: "planting",
    async run(context) {
      const { stateDir } = context.instance();
      symlinkSync(victim, join(stateDir, "planted-link"));
      symlinkSync(victim, join(stateDir, "planted.log"));
      // A folder link leading to a folder of logs, and a link in the middle of a path, are not walked either.
      const victimDir = dirname(victim);
      writeFileSync(join(victimDir, "victim-dir.log"), "victim-private-text");
      symlinkSync(victimDir, join(stateDir, "linked-dir"));
      const copy = context.saveState();
      copyHasLink = lstatSync(join(copy, "planted-link")).isSymbolicLink();
      assert.throws(() => context.restoreState(join(stateDir, "..", "..")), /takes a copy this run made/u);
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  const result = await runCaptured(fixtureProduct(), planting);
  assert.equal(result.exit, 0, result.stderr);
  assert.equal(copyHasLink, true, "saved as a link, not as the file it names");
  for (const file of filesUnder(result.outDir)) {
    assert.equal(readFileSync(file, "utf8").includes("victim-private-text"), false, `${file} holds what a planted link named`);
  }
  assert.equal(readFileSync(victim, "utf8"), "victim-private-text");
});

test("the suite's own child keeps the operator's browser and scratch settings, and no credential of the runner", () => {
  const runner = {
    PDPP_CONFORMANCE_BROWSER: "/opt/browser/bin/browser",
    PDPP_CONFORMANCE_BROWSER_NO_SANDBOX: "1",
    PDPP_CONFORMANCE_SCRATCH: "/scratch",
    PDPP_RUN_DOCUMENT_HOST: "/state/host.json",
    GITHUB_TOKEN: "not-for-the-child",
    PDPP_OWNER_TOKEN: "not-for-the-child",
  };
  assert.deepEqual(suiteChildSettings(runner), {
    PDPP_CONFORMANCE_BROWSER: "/opt/browser/bin/browser",
    PDPP_CONFORMANCE_BROWSER_NO_SANDBOX: "1",
    PDPP_CONFORMANCE_SCRATCH: "/scratch",
    PDPP_RUN_DOCUMENT_HOST: "/state/host.json",
  });
  assert.deepEqual(suiteChildSettings({}), {}, "a setting the operator did not give is not invented");
});
