// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Run the suite's reference publishers through their checks and compare the whole result with the pinned file.
// A conforming document must break no rule. Each twin must break exactly the rules it names, and no others.
//
//   node --import tsx scripts/check-publisher-references.ts targets/publisher-reference.expected.json [--update]
//   node --import tsx scripts/check-publisher-references.ts --write <dir>     (write every document, for a runner)
//   node --import tsx scripts/check-publisher-references.ts --inspect <target> <file>   (run a check on any document)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { referenceTargets } from "../src/publisher/reference.ts";
import { evaluateDocument, observeAll } from "../src/publisher/run.ts";

const [first, second, third] = process.argv.slice(2);

if (first === "--inspect") {
  if (!(second && third)) {
    throw new Error("usage: check-publisher-references.ts --inspect <target> <file>");
  }
  const results = evaluateDocument(second, readFileSync(third));
  process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  const failed = Object.values(results).some(({ status }) => status === "fail");
  process.exit(failed ? 1 : 0);
}

if (first === "--write") {
  if (!second) {
    throw new Error("usage: check-publisher-references.ts --write <dir>");
  }
  for (const [target, documents] of Object.entries(referenceTargets())) {
    mkdirSync(join(second, target), { recursive: true });
    for (const [name, { bytes }] of Object.entries(documents)) {
      writeFileSync(join(second, target, `${name}.json`), bytes);
    }
  }
  process.exit(0);
}

if (!first || (second && second !== "--update")) {
  throw new Error("usage: check-publisher-references.ts <expected.json> [--update]");
}

const observed = observeAll();
const problems: string[] = [];
for (const [target, documents] of Object.entries(referenceTargets())) {
  for (const [name, { breaks }] of Object.entries(documents)) {
    const results = observed[`${target}/${name}`]?.results ?? {};
    const failed = new Set(
      Object.values(results).flatMap(({ findings }) =>
        Object.entries(findings)
          .filter(([, status]) => status === "fail")
          .map(([rule]) => rule)
      )
    );
    const want = new Set(breaks);
    if (failed.size !== want.size || [...want].some((rule) => !failed.has(rule))) {
      problems.push(`${target}/${name}: breaks [${[...failed].join(", ")}], expected [${breaks.join(", ")}]`);
    }
  }
}

if (second === "--update") {
  if (problems.length) {
    throw new Error(`Refusing to pin a result that fails its own twin contract:\n${problems.join("\n")}`);
  }
  writeFileSync(first, `${JSON.stringify(observed, null, 2)}\n`);
  process.exit(0);
}

const expected = JSON.parse(readFileSync(first, "utf8")) as typeof observed;
for (const key of new Set([...Object.keys(expected), ...Object.keys(observed)])) {
  if (JSON.stringify(expected[key]) !== JSON.stringify(observed[key])) {
    problems.push(`${key}: pinned ${JSON.stringify(expected[key])} but observed ${JSON.stringify(observed[key])}`);
  }
}
if (problems.length) {
  process.stderr.write(`${problems.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(`publisher references: ${Object.keys(observed).length} documents match ${first}\n`);
