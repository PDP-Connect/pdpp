// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The kit move script (scripts/thin-kit.mjs) on a small fixture kit in a temporary Git repository. No network.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
// @ts-expect-error: a plain ES module with no declaration file
import { applyBlock, checkoutKitHead, closureOf, describeUnit, ThinKitStop } from "../scripts/thin-kit.mjs";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const READS = `import { helper as shared } from "./util.ts";

type Fetch = typeof fetch;

/** Kept with the block: only moveMe uses it. */
function decided(status: number): boolean {
  return status === 200 || status === 401;
}

export const EXPIRY_CLIENT = "lifecycle_expiry";

export function moveMe(http: Fetch): Promise<boolean> {
  return http("x").then(({ status }) => decided(status) && shared());
}
`;

const PARTIAL = `import { helper } from "./util.ts";
import { unused } from "./other.ts";

const LIMIT = 3;

export function goes(): number {
  return LIMIT + (unused() ? 1 : 0);
}

export function stays(): boolean {
  return helper();
}
`;

const CALLER = `import { EXPIRY_CLIENT } from "./reads.ts";
import { moveMe } from "./reads.ts";
import { goes, stays } from "./partial.ts";

export const run = () => [moveMe(fetch), EXPIRY_CLIENT, goes(), stays(), callSite("old")];
function callSite(value: string): string {
  return value;
}
`;

function fixtureKit() {
  const repo = mkdtempSync(join(tmpdir(), "thin-kit-"));
  const files: Record<string, string> = {
    "kit/target.json": `{\n  "baseUrl": "\${BASE}",\n  "clients": { "primary": "a" }\n}\n`,
    "kit/suite.env": "PDPP_SUITE_COMMIT=0000\n",
    "kit/src/util.ts": "export const helper = () => true;\n",
    "kit/src/other.ts": "export const unused = () => false;\n",
    "kit/src/reads.ts": READS,
    "kit/src/partial.ts": PARTIAL,
    "kit/src/caller.ts": CALLER,
    "kit/test/reads.test.ts": 'import { moveMe } from "../src/reads.ts";\nvoid moveMe;\n',
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(repo, "init", "-q");
  git(repo, "config", "user.name", "Fixture");
  git(repo, "config", "user.email", "fixture@example.invalid");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "fixture kit");
  const kitDir = join(repo, "kit");
  const block = (overrides: Record<string, unknown> = {}) => ({
    block: "T1",
    kitDir: "kit",
    configFile: "target.json",
    units: [describeUnit(kitDir, "src/reads.ts", ["moveMe", "EXPIRY_CLIENT"])],
    tests: [{ path: "test/reads.test.ts", blob: git(kitDir, "hash-object", "test/reads.test.ts") }],
    config: [{ file: "src/reads.ts", symbol: "EXPIRY_CLIENT", key: "expiryFixture.clientId" }],
    imports: [
      { from: "src/reads.ts", symbol: "moveMe", to: { module: "@pdpp/conformance-suite", symbol: "suiteReads" } },
      { from: "src/reads.ts", symbol: "EXPIRY_CLIENT", to: { config: "expiryFixture.clientId" } },
    ],
    edits: [{ file: "src/caller.ts", find: 'callSite("old")', replace: 'callSite("new")' }],
    checks: { typecheck: ["node", "-e", ""] },
    commit: { subject: "kit: move T1", body: ["The fixture's block T1."] },
    fragmentSha256: "f".repeat(64),
    ...overrides,
  });
  return { repo, kitDir, block, cleanup: () => rmSync(repo, { recursive: true, force: true }) };
}

test("a block moves its closure, writes its configuration, rewrites imports, commits once and is a no-op the second time", () => {
  const kit = fixtureKit();
  try {
    const suite = fixtureKit();
    const suiteCommit = git(suite.repo, "rev-parse", "HEAD");
    const block = kit.block({ suitePin: { file: "suite.env", variable: "PDPP_SUITE_COMMIT" } });
    const pin = { suiteRoot: suite.repo, suiteCommit };
    try {
    assert.deepEqual(Object.keys(block.units[0].closure).sort(), ["EXPIRY_CLIENT", "Fetch", "decided", "moveMe"]);
    assert.equal(block.units[0].whole, true);
    const first = applyBlock({ kitRepo: kit.repo, block, ...pin });
    assert.ok(first.commit);
    assert.equal(existsSync(join(kit.kitDir, "src/reads.ts")), false);
    assert.equal(existsSync(join(kit.kitDir, "test/reads.test.ts")), false);
    const caller = readFileSync(join(kit.kitDir, "src/caller.ts"), "utf8");
    assert.match(caller, /^import \{ suiteReads as moveMe \} from "@pdpp\/conformance-suite";$/mu);
    assert.match(caller, /^import kitTargetConfig from "\.\.\/target\.json" with \{ type: "json" \};$/mu);
    assert.match(caller, /^const EXPIRY_CLIENT = kitTargetConfig\.expiryFixture\.clientId;$/mu);
    assert.match(caller, /callSite\("new"\)/u);
    assert.doesNotMatch(caller, /\n\n\n/u, "an import with nothing left to name leaves no blank line");
    const config = readFileSync(join(kit.kitDir, "target.json"), "utf8");
    assert.deepEqual(JSON.parse(config).expiryFixture, { clientId: "lifecycle_expiry" });
    assert.match(config, /"clients": \{ "primary": "a" \}/u, "the rest of the file keeps its formatting");
    assert.equal(readFileSync(join(kit.kitDir, "suite.env"), "utf8"), `PDPP_SUITE_COMMIT=${suiteCommit}\n`);
    const message = git(kit.repo, "log", "-1", "--format=%B");
    assert.match(message, /Signed-off-by: Fixture/u);
    assert.match(message, /Assisted-by: AI/u);
    assert.ok(message.includes(suiteCommit));
    assert.equal(git(kit.repo, "status", "--porcelain"), "");

    const second = applyBlock({ kitRepo: kit.repo, block, ...pin });
    assert.equal(second.changed, false);
    assert.equal(git(kit.repo, "rev-parse", "HEAD"), first.commit);
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block: { ...block, fragmentSha256: "e".repeat(64) }, ...pin }), {
      message: /another version of its fragment/u,
    });
    } finally { suite.cleanup(); }
  } finally {
    kit.cleanup();
  }
});

test("a change inside the block's closure stops the block and prints it, unless the drift is accepted", () => {
  const kit = fixtureKit();
  try {
    const block = kit.block();
    writeFileSync(join(kit.kitDir, "src/reads.ts"), READS.replace("status === 401", "status === 403"));
    git(kit.repo, "commit", "-qam", "kit moved on");
    const lines: string[] = [];
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block, log: (line: string) => lines.push(line) }), ThinKitStop);
    assert.match(lines.join("\n"), /decided changed\.\nfunction decided[\s\S]*status === 403/u);
    assert.equal(git(kit.repo, "status", "--porcelain"), "", "nothing was written");
    const accepted = applyBlock({ kitRepo: kit.repo, block, acceptDrift: "T1" });
    assert.ok(accepted.commit);
  } finally {
    kit.cleanup();
  }
});

test("a change outside the closure does not stop the block", () => {
  const kit = fixtureKit();
  try {
    const block = kit.block();
    writeFileSync(
      join(kit.kitDir, "src/reads.ts"),
      READS.replace(
        'import { helper as shared } from "./util.ts";',
        'import { helper as shared } from "./util.ts"; // reworded'
      )
    );
    git(kit.repo, "commit", "-qam", "comment only");
    assert.ok(applyBlock({ kitRepo: kit.repo, block }).commit);
  } finally {
    kit.cleanup();
  }
});

test("a configuration constant that is not a literal stops the block and prints the expression", () => {
  const kit = fixtureKit();
  try {
    writeFileSync(join(kit.kitDir, "src/reads.ts"), READS.replace('"lifecycle_expiry"', 'process.env.EXPIRY ?? "x"'));
    git(kit.repo, "commit", "-qam", "computed");
    const block = kit.block({ units: [describeUnit(kit.kitDir, "src/reads.ts", ["moveMe", "EXPIRY_CLIENT"])] });
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block }), {
      message: /EXPIRY_CLIENT is not a literal: `process\.env\.EXPIRY \?\? "x"`/u,
    });
    assert.equal(git(kit.repo, "status", "--porcelain"), "");
  } finally {
    kit.cleanup();
  }
});

test("a partial unit cuts its declarations, keeps the rest and drops imports nothing uses", () => {
  const kit = fixtureKit();
  try {
    const unit = describeUnit(kit.kitDir, "src/partial.ts", ["goes"]);
    assert.equal(unit.whole, false);
    assert.deepEqual(Object.keys(unit.closure).sort(), ["LIMIT", "goes"]);
    const block = kit.block({
      block: "T2",
      units: [unit],
      tests: [],
      config: [],
      imports: [{ from: "src/partial.ts", symbol: "goes", to: { module: "@pdpp/conformance-suite", symbol: "goes" } }],
      edits: [],
    });
    applyBlock({ kitRepo: kit.repo, block, commit: false });
    const partial = readFileSync(join(kit.kitDir, "src/partial.ts"), "utf8");
    assert.doesNotMatch(partial, /LIMIT|goes|other\.ts/u);
    assert.match(partial, /export function stays/u);
    const caller = readFileSync(join(kit.kitDir, "src/caller.ts"), "utf8");
    assert.match(
      caller,
      /^import \{ stays \} from "\.\/partial\.ts";\nimport \{ goes \} from "@pdpp\/conformance-suite";$/mu
    );
  } finally {
    kit.cleanup();
  }
});

test("a helper the block moves but the kit keeps using stops the block", () => {
  const text =
    "const shared = 1;\nexport function goes() { return shared; }\nexport function stays() { return shared; }\n";
  assert.throws(() => closureOf(text, "src/x.ts", ["goes"]), { message: /stays stays in the kit and uses shared/u });
});

test("a route literal becomes a route template, and a copy left outside pendingIn stops the block", () => {
  const kit = fixtureKit();
  try {
    writeFileSync(join(kit.kitDir, "src/routes.ts"), 'export const GRANTS = "/product/grants";\n');
    writeFileSync(join(kit.kitDir, "src/later.ts"), 'export const later = "/product/grants";\n');
    git(kit.repo, "add", ".");
    git(kit.repo, "commit", "-qm", "routes");
    const template = { method: "GET", path: "/product/grants", auth: { env: "OWNER_TOKEN" } };
    const literal = { literal: "/product/grants", becomes: { route: "ownerGrants", template } };
    const routes = kit.block({
      block: "T3",
      units: [describeUnit(kit.kitDir, "src/routes.ts", ["GRANTS"])],
      tests: [],
      config: [],
      imports: [],
      edits: [],
    });
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block: { ...routes, literals: [literal] }, commit: false }), {
      message: /remains in src\/later\.ts/u,
    });
    git(kit.repo, "checkout", "-q", "--", ".");
    const pending = { ...literal, pendingIn: { "src/later.ts": "B8" } };
    applyBlock({ kitRepo: kit.repo, block: { ...routes, literals: [pending] }, commit: false });
    assert.deepEqual(JSON.parse(readFileSync(join(kit.kitDir, "target.json"), "utf8")).routes, {
      ownerGrants: template,
    });
  } finally {
    kit.cleanup();
  }
});

test("a failing check leaves the move uncommitted; --kit-head starts from the named commit", () => {
  const kit = fixtureKit();
  try {
    const start = git(kit.repo, "rev-parse", "HEAD");
    const failing = kit.block({ checks: { typecheck: ["node", "-e", "process.exit(3)"] } });
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block: failing }), { message: /The kit typecheck failed/u });
    assert.equal(git(kit.repo, "rev-parse", "HEAD"), start);
    assert.notEqual(git(kit.repo, "status", "--porcelain"), "");
    git(kit.repo, "checkout", "-q", "--", ".");
    assert.equal(existsSync(join(kit.kitDir, "thin-kit.state.json")), false);
    assert.ok(applyBlock({ kitRepo: kit.repo, block: kit.block() }).commit);
    git(kit.repo, "commit", "-q", "--allow-empty", "-m", "later");
    checkoutKitHead(kit.repo, start);
    assert.equal(git(kit.repo, "rev-parse", "HEAD"), start);
  } finally {
    kit.cleanup();
  }
});


test("a staged change outside the kit stays staged, and ignored writes stop before mutation", () => {
  const kit = fixtureKit();
  try {
    writeFileSync(join(kit.repo, "unrelated"), "leave staged");
    git(kit.repo, "add", "unrelated");
    const block = kit.block();
    const { commit } = applyBlock({ kitRepo: kit.repo, block });
    assert.doesNotMatch(git(kit.repo, "show", "--format=", "--name-only", commit), /unrelated/u);
    assert.match(git(kit.repo, "status", "--porcelain"), /A {2}unrelated/u);
  } finally {
    kit.cleanup();
  }

  const ignored = fixtureKit();
  try {
    writeFileSync(join(ignored.kitDir, ".gitignore"), "private.json\n");
    writeFileSync(join(ignored.kitDir, "private.json"), "{}\n");
    git(ignored.repo, "add", "kit/.gitignore");
    git(ignored.repo, "commit", "-qm", "ignore the local configuration");
    assert.throws(() => applyBlock({ kitRepo: ignored.repo, block: ignored.block({ configFile: "private.json", edits: [] }) }), {
      message: /ignored.*private.json/iu,
    });
    assert.equal(readFileSync(join(ignored.kitDir, "private.json"), "utf8"), "{}\n");
    assert.ok(existsSync(join(ignored.kitDir, "src/reads.ts")));
  } finally {
    ignored.cleanup();
  }
});

test("an already applied record is refused after the moved tree is reverted", () => {
  const kit = fixtureKit();
  try {
    const before = git(kit.repo, "rev-parse", "HEAD");
    const block = kit.block();
    applyBlock({ kitRepo: kit.repo, block });
    git(kit.repo, "restore", "--source", before, "--staged", "--worktree", "--", "kit/src", "kit/test", "kit/target.json");
    git(kit.repo, "commit", "-qm", "restore moved files");
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block }), { message: /applied.*tree|tree.*applied/iu });
  } finally {
    kit.cleanup();
  }
});

test("extensionless, JS-spelled and alias imports are resolved across the whole kit", () => {
  const kit = fixtureKit();
  try {
    writeFileSync(join(kit.kitDir, "tsconfig.json"), '{"compilerOptions":{"paths":{"@kit/*":["./src/*"]}}}');
    writeFileSync(join(kit.kitDir, "bootstrap.mjs"), 'import { moveMe } from "./src/reads.js"; void moveMe;');
    writeFileSync(join(kit.kitDir, "src", "alias.tsx"), 'import { moveMe } from "@kit/reads"; export const View = () => <p>{moveMe(fetch)}</p>;');
    writeFileSync(join(kit.kitDir, "external.d.mts"), 'export const name: string;');
    writeFileSync(join(kit.kitDir, "runtime.cts"), 'const loaded = import("./src/reads"); void loaded;');
    git(kit.repo, "add", "kit");
    git(kit.repo, "commit", "-qm", "add importers");
    const block = kit.block();
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block }), { message: /runtime.cts.*import/u });
    assert.ok(existsSync(join(kit.kitDir, "src/reads.ts")));
    writeFileSync(join(kit.kitDir, "runtime.cts"), 'const target = "./src/" + "reads"; void import(target);');
    git(kit.repo, "commit", "-qam", "compute import specifier");
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block }), { message: /runtime.cts.*computed import/u });
    assert.ok(existsSync(join(kit.kitDir, "src/reads.ts")));
    git(kit.repo, "rm", "kit/runtime.cts");
    git(kit.repo, "commit", "-qm", "remove dynamic importer");
    applyBlock({ kitRepo: kit.repo, block });
    for (const path of ["bootstrap.mjs", "src/alias.tsx"]) {
      assert.match(readFileSync(join(kit.kitDir, path), "utf8"), /suiteReads as moveMe/u);
    }
  } finally {
    kit.cleanup();
  }
});

test("an exact-edit block leaves unrelated computed imports alone", () => {
  const kit = fixtureKit();
  try {
    const dynamic = 'const file = "./src/" + "reads"; void import(file);\n';
    writeFileSync(join(kit.kitDir, "bootstrap.mjs"), dynamic);
    git(kit.repo, "add", "kit/bootstrap.mjs");
    git(kit.repo, "commit", "-qm", "add a computed import");
    const block = kit.block({ units: [], tests: [], config: [], imports: [] });
    const moved = applyBlock({ kitRepo: kit.repo, block });
    assert.ok(moved.commit);
    assert.match(readFileSync(join(kit.kitDir, "src/caller.ts"), "utf8"), /callSite\("new"\)/u);
    assert.equal(readFileSync(join(kit.kitDir, "bootstrap.mjs"), "utf8"), dynamic);
  } finally {
    kit.cleanup();
  }
});

test("a missing, mismatched or dirty suite pin stops before touching the kit", () => {
  const kit = fixtureKit();
  const suite = fixtureKit();
  try {
    const suiteCommit = git(suite.repo, "rev-parse", "HEAD");
    const block = kit.block({ suitePin: { file: "suite.env", variable: "PDPP_SUITE_COMMIT" } });
    const badPins = [
      { suiteRoot: suite.repo },
      { suiteRoot: suite.repo, suiteCommit: "0".repeat(40) },
    ];
    git(suite.repo, "commit", "--allow-empty", "-qm", "advance the suite");
    badPins.push({ suiteRoot: suite.repo, suiteCommit });
    for (const pin of badPins) {
      assert.throws(() => applyBlock({ kitRepo: kit.repo, block, ...pin }), { message: /suite.*(pin|commit|HEAD)/iu });
      assert.equal(git(kit.repo, "status", "--porcelain"), "");
    }
    writeFileSync(join(suite.kitDir, "target.json"), "{}");
    assert.throws(() => applyBlock({ kitRepo: kit.repo, block, suiteRoot: suite.repo, suiteCommit: git(suite.repo, "rev-parse", "HEAD") }), {
      message: /suite.*clean/iu,
    });
    assert.equal(git(kit.repo, "status", "--porcelain"), "");
  } finally {
    suite.cleanup();
    kit.cleanup();
  }
});
