// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite fetches the published documents it reads once, before intake (contract sections 7.2 and 8.2), and hands the
// bytes to the executor. An executor never fetches a subject itself, so every reader sees the same digest-checked bytes.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ExecContext, Executor } from "../src/run/executor.ts";
import { declarationFrom } from "../src/run/flip-collect-declaration.ts";
import { fetchSubjects } from "../src/run/subject-fetch.ts";
import { readSuiteRevision } from "../src/suite-revision.ts";
import { fixtureProduct3, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

const SUITE = new URL("..", import.meta.url).pathname;
const problemOf = (value: unknown): string => (value && typeof value === "object" && "problem" in value ? String(value.problem) : "");
const subject = (name: string, kind: string, url: string, origin = "published") => ({ name, kind, url, origin, digest: `sha256:${"0".repeat(64)}` });

test("the suite fetches only the published kinds it reads, and a plain http address is a problem, not bytes", async () => {
  const fetched = await fetchSubjects({
    subjects: [
      subject("notes", "source-declaration", "http://registry.invalid/notes.json"),
      subject("report", "conformance-report", "http://registry.invalid/report.json"),
      subject("profile", "evidence-profile", "https://registry.invalid/profile.mjs"),
      subject("served-notes", "source-declaration", "{listener.web}/notes.json", "served"),
    ],
  });
  assert.deepEqual([...fetched.keys()].sort(), ["notes", "report"]);
  assert.match(problemOf(fetched.get("notes")), /https/u);
});

test("no input: a kit with no subjects fetches nothing", async () => {
  assert.equal((await fetchSubjects({})).size, 0);
});

test("a declaration is read from the fetched bytes; a fetch problem or a declaration with no stream stays a problem", () => {
  const good = Buffer.from(JSON.stringify({ streams: [{ name: "notes", primary_key: ["id"], schema: { properties: { id: {}, body: {} } } }] }));
  const read = declarationFrom({ bytes: good });
  assert.ok("streams" in read);
  assert.deepEqual(read.streams.map((stream) => stream.name), ["notes"]);
  assert.deepEqual(declarationFrom({ problem: "the address is not public" }), { problem: "the address is not public" });
  assert.match(problemOf(declarationFrom({ bytes: Buffer.from("{}") })), /no stream/u);
  assert.match(problemOf(declarationFrom(undefined)), /not fetched/u);
});

test("a run hands the executor what it fetched, by subject name", async () => {
  const product = fixtureProduct3();
  writeFileSync(product.declarationFile, readFileSync(join(SUITE, "examples", "adapter-3", "runtime", "declaration.json")));
  const parameters = JSON.parse(readFileSync(join(SUITE, "examples", "adapter-3", "runtime", "parameters.json"), "utf8"));
  parameters.subject.pins.suite = readSuiteRevision().revision;
  parameters.launcher.command = ["./run3-fixture-launcher.sh"];
  for (const entry of parameters.subjects) entry.url = String(entry.url).replace(/^https:\/\/[^/]+/u, "https://127.0.0.1");
  writeFileSync(product.parametersFile, JSON.stringify(parameters, null, 2));
  let seen: ExecContext["subjects"];
  const executor: Executor = {
    name: "subjects-stub",
    needsProduct: false,
    run: async (context) => {
      seen = context.subjects;
      return { exit: 0, notes: [], rows: [] };
    },
  };
  const captured = await runCaptured(product, executor);
  assert.ok(seen, `the executor got no subjects: ${captured.stderr.slice(0, 800)}`);
  assert.match(problemOf(seen.get("example-notes")), /not public/u);
});
