// The result folder's last read, and the one place the command prints. A secret may not stay in the folder because an entry
// could not be read or was a link; an error that leaves the run may not carry a secret to the terminal.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { main } from "../src/run/main.ts";
import { printErr, printOut, Redactor, ResultFolder } from "../src/run/output.ts";
import { Root } from "../src/run/safe-remove.ts";
import { EXIT } from "../src/run/lifecycle.ts";
import type { Executor } from "../src/run/executor.ts";
import { fixtureProduct, passRow, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

const sandbox = Root.make("pdpp-test-");
after(() => {
  sandbox.dispose();
  removeFixtureRoots();
});

const SECRET = "seal-secret-value-7c1e";

function folderWith(name: string) {
  const out = join(sandbox.path, name);
  mkdirSync(out);
  const redact = new Redactor();
  redact.learn(SECRET);
  return { out, folder: new ResultFolder(out, redact) };
}

test("seal removes a link whatever it points at, and leaves the private file it pointed at alone", () => {
  const { out, folder } = folderWith("links");
  const privateFile = join(sandbox.path, "private-secrets.json");
  writeFileSync(privateFile, `["${SECRET}"]`);
  symlinkSync(privateFile, join(out, "plain-name.json"));
  symlinkSync(privateFile, join(out, `${SECRET}.json`));
  symlinkSync(sandbox.path, join(out, "dir-link"));
  const sealed = folder.seal();
  assert.deepEqual(sealed.problems, []);
  assert.ok(sealed.changed >= 3);
  for (const name of ["plain-name.json", `${SECRET}.json`, "dir-link"]) {
    assert.throws(() => lstatSync(join(out, name)), /ENOENT/u, `${name} is gone`);
  }
  assert.equal(readFileSync(privateFile, "utf8"), `["${SECRET}"]`);
});

test("seal removes a named pipe, and says so in `changed`", () => {
  const { out, folder } = folderWith("pipe");
  execFileSync("mkfifo", [join(out, "pipe")]);
  assert.equal(folder.seal().changed, 1);
  assert.equal(existsSync(join(out, "pipe")), false);
});

test("seal does not fail open: a file it cannot read is removed and reported, a folder it cannot read is reported", () => {
  const { out, folder } = folderWith("unreadable");
  writeFileSync(join(out, "closed.txt"), `holds ${SECRET}`);
  chmodSync(join(out, "closed.txt"), 0o000);
  mkdirSync(join(out, "sub"));
  writeFileSync(join(out, "sub", "inner.txt"), `holds ${SECRET}`);
  chmodSync(join(out, "sub"), 0o000);
  try {
    const sealed = folder.seal();
    assert.equal(existsSync(join(out, "closed.txt")), false, "an unreadable file does not stay");
    assert.ok(sealed.problems.some((problem) => /closed\.txt.*could not be read/u.test(problem)), sealed.problems.join(" | "));
    assert.ok(sealed.problems.some((problem) => /sub.*could not be read/u.test(problem)), sealed.problems.join(" | "));
  } finally {
    chmodSync(join(out, "sub"), 0o755);
  }
});

test("a run whose executor leaves a link or an unreadable file in the result folder removes the link, and fails on the unreadable file", async () => {
  const hostile: Executor = {
    name: "hostile",
    async run(context) {
      symlinkSync(context.instance().contextFile, join(context.execDir, "context-link.json"));
      writeFileSync(join(context.execDir, "closed.txt"), `holds ${context.token}`);
      chmodSync(join(context.execDir, "closed.txt"), 0o000);
      return { rows: [{ ...passRow() }], notes: [], exit: 0 };
    },
  };
  const result = await runCaptured(fixtureProduct(), hostile);
  assert.equal(existsSync(join(result.outDir, "executor", "context-link.json")), false, "the link to a private file is gone");
  assert.equal(existsSync(join(result.outDir, "executor", "closed.txt")), false);
  assert.equal(result.manifest.status, "failed", "a folder that could not be read is not known to be free of secrets");
  assert.equal(result.exit, EXIT.refused);
  assert.match(result.manifest.notes.join(" "), /final read of the result folder: closed\.txt could not be read/u);
});

// ---------------------------------------------------------------------------------------------------------------------
// What leaves the command

function capture<T>(work: () => Promise<T>): Promise<{ value: T; out: string; err: string }> {
  const realOut = process.stdout.write.bind(process.stdout);
  const realErr = process.stderr.write.bind(process.stderr);
  let out = "";
  let err = "";
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    err += String(chunk);
    return true;
  }) as typeof process.stderr.write;
  return work()
    .then((value) => ({ value, out, err }))
    .finally(() => {
      process.stdout.write = realOut;
      process.stderr.write = realErr;
    });
}

test("an error that leaves the run is masked: a credential passed with --pass-env never reaches the terminal, in any form", async () => {
  // A declaration file that does not exist, with the credential in its path: the system's error message quotes the path, and
  // the error is not a refusal of the contract, so it leaves the run instead of being written down.
  const bad = join(sandbox.path, `${SECRET}.json`);
  // The result folder cannot be made (its parent is read-only), and the system's message quotes its path, which holds the credential.
  const blocker = join(sandbox.path, "read-only");
  mkdirSync(blocker);
  chmodSync(blocker, 0o500);
  const params = join(sandbox.path, "parameters.json");
  writeFileSync(params, "{}");
  process.env.SEAL_PASS = SECRET;
  try {
    const { value, out, err } = await capture(() => main(["run", "--declaration", bad, "--parameters", params, "--out", join(blocker, SECRET), "--pass-env", "SEAL_PASS"]));
    assert.notEqual(value, 0);
    const shown = out + err;
    for (const form of [SECRET, Buffer.from(SECRET).toString("base64"), encodeURIComponent(SECRET)]) {
      assert.equal(shown.includes(form), false, `${form} is not printed`);
    }
    assert.match(shown, /EACCES/u, "the error reached the terminal, with its reason");
  } finally {
    chmodSync(blocker, 0o755);
    delete process.env.SEAL_PASS;
  }
});

test("everything printed has its control characters removed, so a name or a reason cannot drive the terminal", async () => {
  const { out, err } = await capture(async () => {
    printOut("a\u001b[2Jb\u0007c\td\n");
    printErr(`${new Redactor(undefined, [SECRET]).text(`x\u001b]0;title\u0007${SECRET}`)}\n`);
    return 0;
  });
  assert.equal(out, "a?[2Jb?c\td\n");
  assert.equal(err.includes("\u001b"), false);
});
