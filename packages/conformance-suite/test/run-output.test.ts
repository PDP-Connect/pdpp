// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${NAME} is the contract's own placeholder syntax, written as text on purpose.
// The one rule for secrets in the run command, tested at its two exits: nothing a secret is part of reaches the result folder
// (content or file name) or anything the command prints, whichever path it takes. The paths are not listed by hand: a run
// is made to leak into every one the code has, and the whole result folder and the whole output are then searched.
//
// The rule (output.ts): secrets are the run token, the values of `--pass-env`, and every string the launcher's `env` prints.
// They live in memory, in the environment of the processes the run starts, and in the private fence folder, which is removed
// after a confirmed cleanup. A secret is hidden in six forms: as it is, JSON-escaped, URL-encoded, base64, base64url and hex.

import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, test } from "node:test";
import { EXIT } from "../src/run/lifecycle.ts";
import type { Executor } from "../src/run/executor.ts";
import { FENCE_PREFIX } from "../src/run/fence.ts";
import { REDACTED, Redactor, ResultFolder } from "../src/run/output.ts";
import { Root } from "../src/run/safe-remove.ts";
import { fenceLedgerFor, fixtureProduct, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";
import { LoopbackGrants } from "./fixtures/loopback-grant.ts";

const SRC = new URL("../src/run/", import.meta.url).pathname;
const MAIN = join(SRC, "main.ts");
const SUITE = new URL("../", import.meta.url).pathname;
const DRIVER = new URL("./fixtures/run-hold-driver.ts", import.meta.url).pathname;
const PASS = `pa"ss'w+=zz`;
const MULTI = "line-one-secret-aaa\nline-two-secret-bbb";
const FROM_ENV = "s3cret-value-not-for-logs";
const BLOCKED = "blocked-runner-credential-ccc";
const spawned: number[] = [];
const sandbox = Root.make("pdpp-test-");
after(() => {
  for (const pid of spawned) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  sandbox.dispose();
  removeFixtureRoots();
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return !readFileSync(`/proc/${pid}/stat`, "utf8").includes(") Z ");
  } catch {
    return false;
  }
};
async function until(what: string, check: () => boolean, ms = 30_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) {
      return;
    }
    await sleep(100);
  }
  assert.fail(`timed out waiting for ${what}`);
}

/** The forms a log or a page shows a value in, computed here and not by the code under test. */
function forms(value: string): string[] {
  const bytes = Buffer.from(value, "utf8");
  return [value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value), bytes.toString("base64"), bytes.toString("base64url"), bytes.toString("hex")];
}
const everyForm = (secrets: readonly string[]) => [...new Set(secrets.flatMap((secret) => [...forms(secret), ...secret.split("\n").flatMap(forms)]))];

/** Every file name and file content under a result folder, links not followed; the first place a form is found, or none. */
function findLeaks(dir: string, forbidden: readonly string[]): string[] {
  const found: string[] = [];
  const visit = (path: string) => {
    const info = lstatSync(path);
    const name = relative(dir, path);
    const inName = forbidden.find((form) => name.includes(form));
    if (inName) {
      found.push(`name ${name} holds ${JSON.stringify(inName)}`);
    }
    if (info.isDirectory()) {
      for (const entry of readdirSync(path)) {
        visit(join(path, entry));
      }
    } else if (info.isFile()) {
      const text = readFileSync(path, "latin1");
      const inContent = forbidden.find((form) => text.includes(form));
      if (inContent) {
        found.push(`${name} holds ${JSON.stringify(inContent)}`);
      }
    }
  };
  visit(dir);
  return found;
}
const filesNamed = (dir: string, pattern: RegExp): string[] => {
  const out: string[] = [];
  const visit = (path: string) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (pattern.test(relative(dir, full))) {
        out.push(full);
      }
    }
  };
  visit(dir);
  return out;
};

/** The runner's own environment as an operator would have it: two credentials passed on, one kept back. */
async function withEnvironment<T>(work: () => Promise<T>): Promise<T> {
  Object.assign(process.env, { LEAK_PASS: PASS, LEAK_ML: MULTI, LEAK_BLOCKED: BLOCKED });
  try {
    return await work();
  } finally {
    delete process.env.LEAK_PASS;
    delete process.env.LEAK_ML;
    delete process.env.LEAK_BLOCKED;
  }
}
const PASS_ENV = ["LEAK_PASS", "LEAK_ML"];

test("every output path: the token, passed values and `env` output reach neither the result folder (content, names) nor the output", async () => {
  let token = "";
  const leaking: Executor = {
    name: "leaking",
    async run(context) {
      token = context.token;
      const text = everyForm([context.token, PASS, MULTI, FROM_ENV]).join(" | ");
      // Executor note, a record's reasons, a file the executor writes through the run command, and a file a child of the
      // executor writes straight into its folder, with a secret in the name and in the content.
      context.put(`put-${PASS}.txt`, text);
      writeFileSync(join(context.execDir, `child-${context.token}.txt`), text);
      return { rows: [{ ...passRow(), reasons: [text] }], notes: [text], exit: 0 };
    },
  };
  const result = await withEnvironment(() => runCaptured(fixtureProduct({ flags: ["--leak"] }), leaking, { passEnv: PASS_ENV }));
  const forbidden = everyForm([token, PASS, MULTI, FROM_ENV, BLOCKED]);
  assert.equal(result.exit, 0, result.stderr);
  assert.deepEqual(findLeaks(result.outDir, forbidden), []);
  assert.equal(
    forbidden.some((form) => result.stderr.includes(form)),
    false,
    "nothing printed holds a secret"
  );
  // The leak was real: the launcher printed every secret in every form to both streams, and the logs are kept, hidden.
  const logs = filesNamed(result.outDir, /^launcher\/.*\.(stdout|stderr)$/u);
  assert.equal(logs.length, 4, "prepare and up, each with its two streams, are published (the output of `down` and `release` is not kept)");
  const marked = logs.filter((file) => readFileSync(file, "utf8").includes(REDACTED));
  assert.equal(marked.length, 4, "the verbs that printed secrets show them hidden, not removed");
  assert.equal(
    filesNamed(result.outDir, /^instances\/.*leak-.*\.log$/u).every((file) => !forbidden.some((form) => readFileSync(file, "utf8").includes(form))),
    true
  );
  assert.equal(fenceLedgerFor(result.outDir), undefined, "the private folder, which holds the secrets, is gone after a confirmed cleanup");
  assert.equal(result.manifest.cleanup.ok, true);
});

test("the error path: a launcher that fails while printing secrets is refused with its output hidden", async () => {
  let ran = false;
  const never: Executor = {
    name: "never",
    async run() {
      ran = true;
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  const result = await withEnvironment(() => runCaptured(fixtureProduct({ flags: ["--leak", "--fail-up"] }), never, { passEnv: PASS_ENV }));
  const forbidden = everyForm([PASS, MULTI]);
  assert.equal(ran, false);
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.stderr, /cannot start/u, "the reason is still readable");
  assert.deepEqual(findLeaks(result.outDir, forbidden), []);
  assert.equal(
    forbidden.some((form) => result.stderr.includes(form)),
    false
  );
});

test("a long launcher output is cut at a whole line, so no half of a secret is left; the cut says so", async () => {
  const result = await withEnvironment(() => runCaptured(fixtureProduct({ flags: ["--leak-big"] }), { name: "ok", run: async () => ({ rows: [passRow()], notes: [], exit: 0 }) }, { passEnv: PASS_ENV }));
  assert.equal(result.exit, 0, result.stderr);
  const forbidden = everyForm([PASS, MULTI]);
  assert.deepEqual(findLeaks(result.outDir, forbidden), []);
  const prepared = filesNamed(result.outDir, /^launcher\/.*prepare\.stdout$/u)[0] ?? "";
  assert.match(readFileSync(prepared, "utf8"), /earlier output not kept/u);
  // No piece of the secret survives next to the filler: not even its first characters at the start of the kept text.
  assert.equal(readFileSync(prepared, "utf8").includes(`${PASS.slice(0, 6)}xxxx`), false);
});

test("what the cleanup report shows of a process it did not stop is hidden too, in the result folder and on the command line", async () => {
  let pid = 0;
  const holder: Executor = {
    name: "holder",
    async run(context) {
      // Started well after the last launcher call ended, on a port the run once used, so nothing links it to the run. It is
      // listed and not stopped; its command line holds a passed value.
      const port = Number(context.instance().values.PDPP_PORT_APP);
      await context.reset();
      await sleep(1500);
      const child = spawn(process.execPath, ["-e", `require("node:net").createServer().listen(${port}, "127.0.0.1")`, "--", PASS], { env: { PATH: process.env.PATH ?? "" }, detached: true, stdio: "ignore" });
      child.unref();
      pid = child.pid as number;
      spawned.push(pid);
      await until("the holder to listen", () => readFileSync("/proc/net/tcp", "utf8").toUpperCase().includes(`:${port.toString(16).toUpperCase().padStart(4, "0")} `));
      return { rows: [passRow()], notes: [], exit: 0 };
    },
  };
  const result = await withEnvironment(() => runCaptured(fixtureProduct(), holder, { passEnv: PASS_ENV }));
  const forbidden = everyForm([PASS]);
  assert.equal(result.exit, EXIT.cleanupUnconfirmed, result.stderr);
  const cleanupJson = readFileSync(join(result.outDir, "cleanup.json"), "utf8");
  assert.match(cleanupJson, new RegExp(String(pid)), "the process is listed");
  assert.deepEqual(findLeaks(result.outDir, forbidden), []);
  // The command that retries the cleanup prints the same report; it hides the same things.
  const ledger = String(result.manifest.fence.ledger);
  const printed = spawnSync(process.execPath, ["--import", "tsx", MAIN, "run", "cleanup", "--ledger", ledger], { cwd: SUITE, encoding: "utf8", timeout: 60_000 });
  assert.equal(
    forbidden.some((form) => printed.stdout.includes(form) || printed.stderr.includes(form)),
    false,
    "`run cleanup` prints nothing a secret is part of"
  );
  assert.match(printed.stdout, new RegExp(String(pid)));
  process.kill(pid, "SIGKILL");
  Root.adopt(dirname(ledger), FENCE_PREFIX, String(result.manifest.runId)).dispose();
});

test("the watchdog path: a suite killed while a product is up leaves a result folder with nothing hidden in it", async () => {
  const product = fixtureProduct({ flags: ["--leak"] });
  const outDir = join(product.root, "out");
  const driver = spawn(process.execPath, ["--import", "tsx", DRIVER, product.parametersFile, outDir], {
    env: { ...process.env, LEAK_PASS: PASS, LEAK_ML: MULTI, PDPP_TEST_PASS_ENV: PASS_ENV.join(",") },
    stdio: "ignore",
  });
  spawned.push(driver.pid as number);
  await until("the executor to start", () => existsSync(join(outDir, "executor-running")));
  const ledgerPath = fenceLedgerFor(outDir) ?? "";
  const ledger = (JSON.parse(readFileSync(ledgerPath, "utf8")) as { ledger: { token: string; reaperPid: number } }).ledger;
  process.kill(driver.pid as number, "SIGKILL");
  await until("the watchdog to finish", () => !alive(ledger.reaperPid), 60_000);
  const forbidden = everyForm([ledger.token, PASS, MULTI, FROM_ENV]);
  assert.deepEqual(findLeaks(outDir, forbidden), []);
  assert.equal(JSON.parse(readFileSync(join(outDir, "run.json"), "utf8")).status, "killed");
  assert.ok(filesNamed(outDir, /^launcher\/.*(prepare|up)\.stdout$/u).length >= 2, `the watchdog's own launcher calls are kept, hidden: ${filesNamed(outDir, /./u).join(" ")}`);
  assert.equal(existsSync(ledgerPath), false, "and it removed the private folder");
});

/** `run` called directly with stderr captured, for refusals that happen before there is a result folder to read. */
async function runDirect(passEnv: string[]): Promise<{ exit: number; printed: string }> {
  const product = fixtureProduct();
  const written: string[] = [];
  const original = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  const grants = new LoopbackGrants();
  try {
    const { run } = await import("../src/run/lifecycle.ts");
    const exit = await run({
      declarationFile: product.declarationFile,
      parametersFile: product.parametersFile,
      outDir: join(product.root, "out"),
      executor: { name: "x", run: async () => ({ rows: [], notes: [], exit: 0 }) },
      select: [],
      skip: [],
      passEnv,
      portChosen: grants.allow,
    });
    return { exit, printed: written.join("") };
  } finally {
    grants.revoke();
    process.stderr.write = original;
  }
}

test("a passed value too short to hide is refused before anything starts, naming the variable and not the value", async () => {
  Object.assign(process.env, { LEAK_TINY: "xq9" });
  try {
    const result = await runDirect(["LEAK_TINY"]);
    assert.equal(result.exit, EXIT.usage);
    assert.match(result.printed, /LEAK_TINY is refused/u);
    assert.equal(result.printed.includes("xq9"), false);
  } finally {
    delete process.env.LEAK_TINY;
  }
});

test("a --pass-env given as NAME=value does not echo the value", async () => {
  const result = await runDirect(["API_KEY=typed-by-mistake-value"]);
  assert.equal(result.exit, EXIT.usage);
  assert.equal(result.printed.includes("typed-by-mistake-value"), false);
  assert.match(result.printed, /API_KEY/u);
});

// ---------------------------------------------------------------------------------------------------------------------
// The two exits themselves

test("ResultFolder: nothing is written through a link, through `..`, or outside the folder; a secret in a name is replaced", () => {
  const out = join(sandbox.path, "folder");
  const redact = new Redactor();
  redact.learn("name-secret-value-1234");
  mkdirSync(out);
  const folder = new ResultFolder(out, redact);
  folder.put("a/b.txt", "holds name-secret-value-1234");
  assert.equal(readFileSync(join(out, "a/b.txt"), "utf8"), `holds ${REDACTED}`);
  assert.throws(() => folder.put("../escape.txt", "x"), /outside|not allowed|refused/iu);
  // An absolute path is read as relative to the folder: it lands inside, never at the filesystem root.
  folder.put("/abs.txt", "x");
  assert.equal(existsSync(join(out, "abs.txt")), true);
  // A link planted where a folder should be is not followed.
  symlinkSync(sandbox.path, join(out, "planted"));
  assert.throws(() => folder.put("planted/leak.txt", "x"), /link|refused|outside/iu);
  assert.equal(existsSync(join(sandbox.path, "leak.txt")), false);
  // A file whose name holds a secret, written by something else, is renamed by the final pass over the folder.
  writeFileSync(join(out, "name-secret-value-1234.log"), "plain");
  const sealed = folder.seal();
  assert.ok(sealed.changed >= 1);
  assert.deepEqual(sealed.problems, []);
  assert.equal(existsSync(join(out, "name-secret-value-1234.log")), false);
  assert.equal(existsSync(join(out, `${REDACTED}.log`)), true);
});

test("Redactor: each form of a secret is hidden, each line of a multi-line one, and a value under the minimum is not learned as a secret", () => {
  const redact = new Redactor();
  redact.learn(PASS);
  redact.learn(MULTI);
  const text = everyForm([PASS, MULTI]).join("\n");
  const hidden = redact.text(text);
  assert.deepEqual(everyForm([PASS, MULTI]).filter((form) => hidden.includes(form)), []);
  const short = new Redactor();
  short.learn("ab");
  assert.equal(short.text("ab cab"), "ab cab", "a two-character value cannot be hidden without ruining every log; the run refuses it earlier");
});

// ---------------------------------------------------------------------------------------------------------------------
// The paths are enumerated from the code: any new way to write or print has to be named here, with its reason.

const WRITES = /\b(writeFileSync|appendFileSync|mkdirSync|renameSync|copyFileSync|cpSync|rmSync|unlinkSync|openSync|symlinkSync|chmodSync|writeSync|createWriteStream|mkdtempSync|rmdirSync|truncateSync|linkSync|utimesSync|writeFile|appendFile|mkdir|rename|copyFile|cp|rm|unlink)\s*\(/u;
const WRITE_ALLOWED: Record<string, { calls: string[]; why: string }> = {
  "output.ts": { calls: ["writeFileSync", "renameSync", "mkdirSync"], why: "ResultFolder and writePrivate: the only writers, one hides secrets and one writes the private folder" },
  "safe-remove.ts": { calls: ["mkdtempSync", "writeFileSync", "rmSync", "unlinkSync", "rmdirSync"], why: "Root: makes a folder with a marker, deletes only inside one; unlinkEntry removes one non-folder entry inside a named folder; removeEmptyFolder removes one empty folder inside a named folder" },
  "lifecycle.ts": { calls: ["mkdirSync", "cpSync", "openSync"], why: "the result folder itself, the scratch state folders and copies of them (outside the result folder), and the watchdog's private log" },
  "launcher.ts": { calls: ["openSync"], why: "a verb's own stdout file, named by the caller in its private folder, for a verb whose output is its result (collect)" },
  "fence.ts": { calls: ["openSync"], why: "reads a file with O_NOFOLLOW; it is a read" },
  "assessment-join.ts": { calls: ["openSync"], why: "reads each part's assessment with O_RDONLY and O_NOFOLLOW; it is a read" },
  "main.ts": { calls: ["mkdirSync"], why: "the new, empty folder `run join --out` names, checked empty first; its files are written by flip-runtool-measure.ts" },
  "suite-executor.ts": { calls: ["openSync", "mkdirSync"], why: "the suite child's private folder and its stdout and stderr files, in the private fence, outside the result folder; what is published goes through put" },
  "flip-hosted-document-host.ts": { calls: ["mkdirSync", "writeFileSync"], why: "the client metadata documents the suite publishes on the machine's public document host, in a Root folder of that host's docroot; removed through Root" },
  "flip-collect-executor.ts": { calls: ["mkdirSync", "chmodSync"], why: "each collect call's state folder, and the read-only mode of the declaration copy, both in the private folder outside the result folder; published files go through put" },
  "flip-zero-assemble.ts": { calls: ["writeFileSync"], why: "a folder's assembled parameters: into the run's own Root folder (0600) for a run, or to the file the operator named with `assemble --out`" },
  "flip-runtool-measure.ts": { calls: ["writeFileSync"], why: "the joined records.json and run.json of a parallel run, folded from slot folders that were each written through ResultFolder, and the timing file measure.json" },
  "kit-test.ts": { calls: ["mkdirSync", "symlinkSync"], why: "the node_modules folders, the suite link and (for --tsc) the @types/node link it makes in the operator's kit folder; the links and the empty folders are removed through safe-remove.ts" },
  "flip-runtool-parallel.ts": { calls: ["mkdirSync", "writeFileSync", "openSync"], why: "a parallel run's own folder: the slot groups it hands each child run and each child's log; every slot's result folder is the child run's own ResultFolder" },
};
const PRINTS = /\b(process\.(stdout|stderr)\.write|console\.(log|error|warn|info))\b/u;
const PRINT_ALLOWED: Record<string, string> = {
  "output.ts": "printOut, printErr and Redactor.say: the one place that prints; control characters go, and secrets when a redactor is given",
};

test("every file write in src/run happens in a file allowed to write, and every print in a file allowed to print", () => {
  const code = (name: string) =>
    readFileSync(join(SRC, name), "utf8")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/u.test(line) && !/^\s*import /u.test(line));
  const strangers: string[] = [];
  for (const name of readdirSync(SRC).filter((entry) => entry.endsWith(".ts"))) {
    for (const [index, line] of code(name).entries()) {
      const write = WRITES.exec(line);
      if (write && !WRITE_ALLOWED[name]?.calls.includes(write[1] ?? "")) {
        strangers.push(`${name}: ${write[1]} (line ${index + 1} of the code lines)`);
      }
      if (PRINTS.test(line) && !(name in PRINT_ALLOWED)) {
        strangers.push(`${name}: prints directly`);
      }
    }
  }
  assert.deepEqual(strangers, []);
  for (const [name, entry] of Object.entries({ ...WRITE_ALLOWED })) {
    assert.ok(entry.why.length > 10, `${name} says why it may write`);
    assert.equal(existsSync(join(SRC, name)), true);
  }
});

test("every recursive delete, in the sources and in the tests, goes through Root", () => {
  const files = [
    ...readdirSync(SRC).filter((name) => name.endsWith(".ts")).map((name) => join(SRC, name)),
    ...readdirSync(new URL("./", import.meta.url).pathname).filter((name) => /^run-(?!assessment\.test\.ts).*\.test\.ts$/u.test(name)).map((name) => join(new URL("./", import.meta.url).pathname, name)),
    ...readdirSync(new URL("./fixtures/", import.meta.url).pathname).filter((name) => /^run-/u.test(name)).map((name) => join(new URL("./fixtures/", import.meta.url).pathname, name)),
  ];
  const deleting = files.filter((file) => /\b(rmSync|unlinkSync|rmdirSync|rm|unlink|rmdir)\s*\(/u.test(readFileSync(file, "utf8").split("\n").filter((line) => !/^\s*(\/\/|\*|import )/u.test(line)).join("\n")));
  assert.deepEqual(
    deleting.map((file) => file.slice(file.lastIndexOf("/") + 1)),
    ["safe-remove.ts"],
    "only Root deletes"
  );
});

export type { ChildProcess };

test("a passed value that is an ordinary word of the suite's own requirement text is refused before anything starts", async () => {
  // Hiding it would rewrite the requirement text of the finished assessment, which a join then refuses.
  process.env.WP8_PROFILE = "bounded";
  try {
    const refused = await runDirect(["WP8_PROFILE"]);
    assert.equal(refused.exit, EXIT.usage);
    assert.match(refused.printed, /WP8_PROFILE is refused: its value is also part of the suite's own requirement text/u);
    process.env.WP8_PROFILE = "bounded-reads";
    assert.doesNotMatch((await runDirect(["WP8_PROFILE"])).printed, /WP8_PROFILE is refused/u);
  } finally {
    delete process.env.WP8_PROFILE;
  }
});
