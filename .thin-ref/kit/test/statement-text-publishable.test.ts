// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A signed statement or declaration is published in the operator's name, so its text must stay true across commits and name nothing
// private. This reads every statement slot and every declaration item and refuses: a commit hash (7 to 40 hex characters), the name
// of a private repository, the words "current pin", a host path, and a revision label for the assessed build. A text that needs the
// measured revision takes it from the run's pins, never a literal.
//
// STATEMENTS_DIR may point at another copy of statements/ (used to show the check fails on an older tree).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const STATEMENTS = process.env.STATEMENTS_DIR ?? fileURLToPath(new URL("../statements", import.meta.url));

const RULES: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  // At least one digit and one letter, so a word such as "defaced" is not a commit.
  { name: "a commit hash", pattern: /(?<![0-9A-Za-z_/.-])(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![0-9A-Za-z_-])/u },
  { name: "a private repository name", pattern: /unity-surfaces|personal-server-ts|vana-com\//u },
  { name: '"current pin"', pattern: /current pin|earlier pin|\bpin of the signed run\b/iu },
  { name: "a host path", pattern: /\/home\/|(?<![A-Za-z0-9])~\/|\.tmp\//u },
  { name: "a build revision label", pattern: /packages tree|ACCOUNT_COMMIT|suite\.env|assessed commit|at the kit head/u },
];

/** The reasons a published text is refused; empty when it is clean. */
export function publishableProblems(text: string): string[] {
  return RULES.filter(({ pattern }) => pattern.test(text)).map(({ name }) => name);
}

const FIELDS = { slots: ["statement"], declarations: ["whatItIs", "answer", "evidence", "core"] } as const;

function texts(): { file: string; field: string; text: string }[] {
  const out: { file: string; field: string; text: string }[] = [];
  for (const [dir, fields] of Object.entries(FIELDS)) {
    for (const name of readdirSync(path.join(STATEMENTS, dir)).filter((n) => n.endsWith(".json")).sort()) {
      const json = JSON.parse(readFileSync(path.join(STATEMENTS, dir, name), "utf8")) as Record<string, unknown>;
      for (const field of fields) if (typeof json[field] === "string") out.push({ file: `${dir}/${name}`, field, text: json[field] as string });
    }
  }
  return out;
}

test("the detector names what it refuses", () => {
  const old =
    "It is from the code at Account commit 683e4de5, the current pin (conformance/suite.env ACCOUNT_COMMIT), applied at unity-surfaces apps/account/src/app/api/pdpp/par/route.ts:56-75, and read at /home/x/y";
  assert.deepEqual(publishableProblems(old), ["a commit hash", "a private repository name", '"current pin"', "a host path", "a build revision label"]);
  assert.deepEqual(publishableProblems("A fresh run read the defaced page; protocol version 0.1.0, par-store.ts:244-261."), []);
});

test("no statement slot or declaration item pins a commit, names a private repository, or says \"current pin\"", () => {
  const found = texts().flatMap(({ file, field, text }) => publishableProblems(text).map((problem) => `${file} ${field}: ${problem}`));
  assert.deepEqual(found, []);
});
