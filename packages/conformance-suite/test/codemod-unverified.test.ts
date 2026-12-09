// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// scripts/codemod-unverified.ts decides, for each legacy `unverified(` call, which typed outcome it becomes. These
// tests pin each rule on a source fragment, the rule order, and the rewrite it would write. The script runs in dry-run
// mode in commit A1 and is deleted with the interim projection.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Context } from "../scripts/codemod-unverified.ts";
import { analyze, rewriteSource, totals } from "../scripts/codemod-unverified.ts";

const NAMES_BLOCKED_BY = /blockedBy/u;
const REASON_IMPORT = /import \{ reason \} from "\.\.\/report\/verdict\.ts";/u;
const RUNNER_IMPORT =
  /import \{ fail, pass, unverified, inconclusive, notRun, suiteError \} from "\.\.\/harness\/runner\.ts";/u;
const UNVERIFIED_CALL = /unverified\(/gu;
const BLOCKED_CALL_KEPT = /unverified\("Blocked\."/u;

const context: Context = {
  members: new Set(["ownerToken", "issueGrant"]),
  classified: [
    { kind: "pics", key: "live-passthrough", text: "UNVERIFIED: The operator supplied no liveUpstreamScope records." },
    { kind: "control", key: ["seed"], text: "Requires an independently observed empty append-only instance." },
    { kind: "statement", key: "signed-statement", text: "Signed statement for 5.3-1" },
  ],
};

const SOURCE = `import { fail, pass, unverified } from "../harness/runner.ts";
export const cases = [
  async ({ adapter, streams }) => {
    if (isNonDecision(r.status)) return unverified("The AS answered 503.", evidence);
    if (!adapter.issueGrant) return unverified(NO_ISSUE_GRANT_HOOK);
    if (!adapter.ownerToken) return unverified("Needs the owner token.");
    if (typeof adapter.widenView !== "function") return unverified("Needs a view.");
    if (!streamWith("mutable_state")) return unverified("Nothing to update.");
    if (streams.length === 0) return unverified("The adapter seeded no streams.");
    if (x) return unverified("Requires ownerToken.");
    if (y) return unverified("Requires the application's ordinary credential refresh.");
    if (z) return unverified("The operator supplied no liveUpstreamScope records.", ev);
    if (w) return unverified("Signed statement for 5.3-1");
    if (v) return unverified(\`Missing \${thing}\`, ev, { cause: "suite" });
    if (u) return unverified("Blocked.", undefined, { blockedBy: "RS-11/http-contract-confirmation-on-read" });
    return pass();
  },
];
`;

const sites = analyze(SOURCE, "tests/example.ts", context);
const byLine = (line: number) => sites.find((site) => site.line === line);

test("each rule takes the site its test describes, and the first matching rule wins", () => {
  assert.equal(sites.length, 12);
  assert.deepEqual(
    sites.map((site) => site.rule),
    ["L1", "L2", "L2", "L2", "L4", "L4", "L3", "L6", "L5", "L5", "L6", "L6"]
  );
  assert.equal(byLine(5)?.rewrite, 'notRun(reason.control("issueGrant", NO_ISSUE_GRANT_HOOK))');
  assert.equal(byLine(4)?.rewrite, 'inconclusive("The AS answered 503.", evidence)');
  assert.equal(byLine(6)?.rewrite, 'notRun(reason.control("ownerToken", "Needs the owner token."))');
  assert.equal(byLine(7)?.rewrite, 'notRun(reason.control("widenView", "Needs a view."))');
  assert.equal(byLine(8)?.rewrite, 'notRun(reason.fixture("seeded-stream:mutable_state", "Nothing to update."))');
  assert.equal(byLine(9)?.rewrite, 'notRun(reason.fixture("seeded-streams", "The adapter seeded no streams."))');
  assert.equal(byLine(10)?.rewrite, 'notRun(reason.control("ownerToken", "Requires ownerToken."))');
});

test("prose that starts with Requires names no member, so it is the suite's until a person types it", () => {
  assert.equal(byLine(11)?.rule, "L6");
  assert.equal(byLine(11)?.rewrite, 'suiteError("Requires the application\'s ordinary credential refresh.")');
});

test("a text a real report showed takes the code of its class", () => {
  assert.equal(
    byLine(12)?.rewrite,
    'notRun(reason.input("capability:live-passthrough", "The operator supplied no liveUpstreamScope records."), ev)'
  );
  assert.equal(byLine(13)?.rewrite, 'notRun(reason.input("statement-list", "Signed statement for 5.3-1"))');
  assert.equal(byLine(12)?.class, "pics");
});

test("a site that names a blocking case id needs a person; a cause option is dropped", () => {
  const blocked = byLine(15);
  assert.equal(blocked?.rewrite, undefined);
  assert.match(blocked?.manual ?? "", NAMES_BLOCKED_BY);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the expected rewrite is source text that holds a template.
  assert.equal(byLine(14)?.rewrite, "suiteError(`Missing ${thing}`, ev)");
  assert.deepEqual(
    { total: totals(sites).total, manual: totals(sites).manual, L2: totals(sites).byRule.L2 },
    { total: 12, manual: 1, L2: 3 }
  );
});

test("a rewrite replaces every site it can, keeps the rest, and imports what it uses", () => {
  const rewritten = rewriteSource(SOURCE, sites, "tests/example.ts");
  assert.match(rewritten, REASON_IMPORT);
  assert.match(rewritten, RUNNER_IMPORT);
  assert.equal(rewritten.match(UNVERIFIED_CALL)?.length, 1);
  assert.match(rewritten, BLOCKED_CALL_KEPT);
});
