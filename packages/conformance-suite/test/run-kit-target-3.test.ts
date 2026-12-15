// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A version 3 run with no `--target`: the suite executor's child builds the generic HTTP target from the kit intake
// checked, the values the launcher wrote to $PDPP_ENV_FILE and the addresses the suite allocated, and decides records
// against the stand-in product. `--target` still overrides it.
//
// Protected risk: a /3 kit that still needs a product-written target module to be run, or a generic target that runs
// with values other than the ones the instance gave (a wrong owner credential would then go unnoticed).

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { intake } from "../src/run/intake.ts";
import { suiteExecutor } from "../src/run/suite-executor.ts";
import { readSuiteRevision } from "../src/suite-revision.ts";
import { parametersFor } from "./fixtures/kit-stand-in.ts";
import { fixtureProduct3, removeFixtureRoots, runCaptured } from "./fixtures/run-fixture.ts";

after(removeFixtureRoots);

const OVERRIDE = new URL("./fixtures/run3-override-target.ts", import.meta.url).pathname;
const TIMEOUT = { caseTimeoutMs: 600_000 };

/** The kit stand-in as a /3 throwaway product: its own launcher, one listener, and the kit parts the suite reads. */
function standInKit(options: { flags?: string[]; edit?: (parameters: Record<string, any>) => void } = {}) {
  const product = fixtureProduct3({
    editParameters: (p) => {
      const kit = parametersFor() as Record<string, any>;
      Object.assign(p, kit);
      p.launcher = {
        command: ["./run3-kit-stand-in-launcher.sh", ...(options.flags ?? [])],
        verbs: ["prepare", "up", "down", "release"],
        envNames: ["OWNER_PASSWORD", "OWNER_TOKEN"],
      };
      p.listeners = ["HTTP"];
      p.addresses = { ...kit.addresses, health: "{as}/.well-known/oauth-authorization-server" };
      p.peers = { needs: ["client"] };
      p.clients = [{ name: "client", type: "public", registration: "route" }];
      // The stand-in's routes, written with the /3 case values (section 6.3): the record's key, no blob upload.
      delete p.routes.blobUpload;
      p.routes.ingest = { ...kit.routes.ingest, url: "{rs}/ingest/{stream}?connector_id={sourceAlias}", body: { $lines: "records", as: "record", body: { key: "{record.key}", data: "{record.data}" } } };
      options.edit?.(p);
    },
  });
  // The stand-in keeps one instance of a source, and says so.
  const declaration = JSON.parse(readFileSync(product.declarationFile, "utf8"));
  declaration.items["multi-instance"].answer = false;
  writeFileSync(product.declarationFile, JSON.stringify(declaration, null, 2));
  return product;
}

type Row = { role: string; id: string; verdict: string };
/** The run's records (verdicts and reason codes) and the reason texts of the assessment it published. */
const rowsOf = (outDir: string): Row[] => JSON.parse(readFileSync(join(outDir, "records.json"), "utf8")).rows;
const reasonsOf = (outDir: string): string[] =>
  (JSON.parse(readFileSync(join(outDir, "executor", "assessment.json"), "utf8")).records as { reasons?: { text?: string }[] }[]).flatMap((row) =>
    (row.reasons ?? []).map((reason) => reason.text ?? "")
  );
const verdictOf = (rows: readonly Row[], id: string) => rows.find((row) => row.role === "resource-server" && row.id === id)?.verdict;
/** On a failure, what the run said about the record and the reasons it published, so a CI log shows why. */
const whyOf = (outDir: string, id: string) =>
  JSON.stringify({ row: rowsOf(outDir).find((row) => row.id === id), reasons: [...new Set(reasonsOf(outDir))].slice(0, 12) }).slice(0, 3000);

test("a /3 kit with no --target runs against the suite's own target and gets decided records", async () => {
  const result = await runCaptured(standInKit(), suiteExecutor({ extraArgs: [] }), TIMEOUT);
  assert.equal(result.manifest.status, "complete", JSON.stringify(result.manifest.notes));
  const rows = rowsOf(result.outDir);
  // The stand-in answers some duties and misses others: both verdicts come back, each from what the suite observed.
  assert.ok(rows.some((row) => row.verdict === "pass"));
  assert.ok(rows.some((row) => row.verdict === "fail"));
  // Its owner reads were made with the credential the instance wrote to $PDPP_ENV_FILE, so this duty was decided.
  assert.equal(verdictOf(rows, "RS-11a"), "fail", whyOf(result.outDir, "RS-11a"));
  assert.equal(result.exit, 1);
});

test("a /3 kit missing a required route gets the not-run reason intake names", async () => {
  const product = standInKit({ edit: (p) => delete p.routes.ingest });
  const checked = intake({ declarationFile: product.declarationFile, parametersFile: product.parametersFile, launcherCwd: product.launcherCwd, suitePin: readSuiteRevision().revision ?? "" });
  assert.ok(checked.gaps.includes("resource-server: seed.ingest"), checked.gaps.join("; "));
  const result = await runCaptured(product, suiteExecutor({ extraArgs: [] }), TIMEOUT);
  assert.equal(result.manifest.status, "complete", JSON.stringify(result.manifest.notes));
  const rows = rowsOf(result.outDir);
  assert.ok(reasonsOf(result.outDir).some((reason) => /ingest route/u.test(reason)), `a record names the missing ingest route: ${whyOf(result.outDir, "RS-11a")}`);
  assert.equal(verdictOf(rows, "RS-11a"), "not-run");
});

test("a wrong value in the env file is what the suite sends: the owner's reads are refused and named so", async () => {
  const result = await runCaptured(standInKit({ flags: ["--wrong-owner-token"] }), suiteExecutor({ extraArgs: [] }), TIMEOUT);
  assert.equal(result.manifest.status, "complete", JSON.stringify(result.manifest.notes));
  const rows = rowsOf(result.outDir);
  assert.ok(reasonsOf(result.outDir).some((reason) => /credential or session was refused/u.test(reason)), whyOf(result.outDir, "RS-11a"));
  assert.equal(verdictOf(rows, "RS-11a"), "not-run");
});

test("--target still overrides the suite's own target for a /3 kit", async () => {
  const result = await runCaptured(standInKit(), suiteExecutor({ extraArgs: [], target: OVERRIDE }), TIMEOUT);
  assert.equal(result.manifest.status, "complete", JSON.stringify(result.manifest.notes));
  // The operator's module has no kit, so the suite built no family from one: the kit's target did not run.
  assert.ok(reasonsOf(result.outDir).some((reason) => /supplies no resources family adapter/u.test(reason)));
});
