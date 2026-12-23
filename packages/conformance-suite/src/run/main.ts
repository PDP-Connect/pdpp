// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
//   pdpp-conformance run     --product DIR | --declaration F --parameters F [--launcher-cwd DIR] --out DIR [...]
//   pdpp-conformance compare A B [--json] [--regressions-only]
//   pdpp-conformance run cleanup --ledger FILE   (the ledger.json named in run.json under `fence`)

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { runSubjectPins } from "./subject-pins.ts";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { compareFolders, renderComparison } from "./compare.ts";
import { declarationExecutor, declarationOnlyKitFile } from "./declaration-executor.ts";
import type { Executor } from "./executor.ts";
import { cleanup, redactorFor } from "./fence.ts";
import { collectExecutor, collectionModeFor } from "./flip-collect-executor.ts";
import { readGroupFile, hintsFrom, NO_HINTS } from "./flip-runtool-group.ts";
import { joinFolders, writeMeasure } from "./flip-runtool-measure.ts";
import { runInstances } from "./flip-runtool-parallel.ts";
import { assembleParameters, parametersForRun, writeAssembled } from "./flip-zero-assemble.ts";
import { EXIT, run } from "./lifecycle.ts";
import { checkKit } from "./check-kit.ts";
import { mixedCollectionExecutor } from "./mixed-collection-executor.ts";
import { runAtKitRef, wantsKitRef } from "./kit-ref.ts";
import { kitTest } from "./kit-test.ts";
import { printErr, printOut, writePinsOutput } from "./output.ts";
import { failureSummary, isEmptyDirectory } from "./result-folder.ts";
import { sessionExecutor } from "./session-executor.ts";
import { suiteExecutor } from "./suite-executor.ts";

const RUN_USAGE = `pdpp-conformance run — start a product from its contract files, run the suite against it, stop it, write one result folder.

  --product DIR            a folder holding declaration.json, parameters.json and the launcher (the launcher runs from DIR)
  --kit-ref SHA            run the kit as it stands at commit SHA of its repository, in a scratch worktree removed at exit:
                           refused (exit 66, VOID) when a tracked file outside the kit folder names the suite's control
                           header (x-pdpp-conformance-control, in any case); SHA becomes the product pin of the parameters
                           the run reads, not of the kit's files. Not with --product, --declaration, --parameters,
                           --launcher-cwd or --pin product=...
  --kit-repo DIR           with --kit-ref: the kit's repository (default: the git top level of the current folder)
  --kit-dir PATH           with --kit-ref: the kit folder inside the repository (default conformance/v3)
  --declaration FILE       declaration file (when not under --product)
  --parameters FILE        parameters file (when not under --product)
  --launcher-cwd DIR       folder the launcher command is run from (default: the folder of the parameters file)
  --out DIR                result folder; must be new or empty
  --executor suite|session suite: run the suite's own cases; for a version 3 kit with no --target, against the suite's
                           own target built from the kit (default suite if --target is given)
                           session: drive a client product through its routes against the suite's peers (default otherwise)
  --target T               a target module or JSON config, as the suite's own --target takes; overrides the suite's own
  --suite-arg ARG          extra argument for the suite command line (repeatable; not --target, --cases or an output option)
  --executor collect       measure only collection-runtime on a kit that claims it
                           A kit claiming collection-runtime plus a declaration role runs both by default,
                           unless collect, session, or --target is explicit.
  --pass-env NAME          pass this runner environment variable to the launcher and the executor's child (repeatable; default none)
  --pin NAME=VALUE         set a pin of the parameters this run reads: product=SHA or components.NAME=DIGEST (repeatable);
                           the kit's files are not changed, and the suite pin cannot be set this way
  --fixtures DIR           fixtures folder the launcher gets as --fixtures on \`up\`
  --select a,b             run only these record or case ids (exact; no patterns)
  --skip a,b               leave these out (the session executor only: the suite's command line cannot skip)
  --case-timeout SECONDS   stop one executor run that takes longer
  --run-timeout SECONDS    stop the whole run that takes longer
  --prepare-timeout SECONDS  how long \`prepare\` may take (default 1800)
  --wait-floor SECONDS     least wait taken from the kit's timings (default 30)
  --group FILE             run the tests named in FILE (case ids as --cases names them, separated by commas or lines; # comments),
                           as --select would; the result folder also gets measure.json
  --before DIR             an earlier run's folder: measure.json shows each test's outcome there and here, and --instances keeps
                           the tests of one record together and shares the time by what each took
  --instances K            run the group (or every test) in K product instances at once, 2 to 8: each a run of its own with its own
                           launcher, state folder and ports, in OUT/slot-<n>; OUT holds the joined result folder
  --accept-unoffered       exit 0 when the only records not run need an action the kit does not offer
  --statements-dir DIR     screen the signed statements \`sign-statements\` wrote in DIR (statements.json, trust-root.json, subject.json)
                           against this run, only when they were signed for the pins this run computes (subject-pins.json in OUT)
  --keep-state             leave the throwaway state folders for inspection

Exit status: 0 complete pass, 1 a record or control failed, 2 evidence incomplete, 64 contract or usage refused,
66 --kit-ref found the control header in the product source (VOID, nothing ran), 70 the launcher or the product did not
start, 75 cleanup could not be confirmed, 128+n signal n.
`;

const COMPARE_USAGE = `pdpp-conformance compare A B — compare two result folders per record; print only the differences.

  --json               print the comparison as JSON
  --regressions-only   only a record that got worse (pass lost, not-applicable to a verdict, vanished) or lost coverage is a difference
  --allow-suite-change    compare runs made by different suite revisions
  --allow-product-change  compare runs of a different product id, parameters file or product pins

Exit status: 0 no difference, 1 a difference, 2 not comparable (a folder is unreadable, empty or malformed, a run did not finish,
or the runs differ in contract, declaration, executor or selection, or in product, parameters or suite unless allowed).
`;

const list = (value: string | undefined) => (value ? value.split(",").map((item) => item.trim()).filter(Boolean) : []);
const seconds = (value: string | undefined) => {
  if (value === undefined) {
    return undefined;
  }
  const parsed = Number(value);
  if (!(Number.isFinite(parsed) && parsed > 0)) {
    throw new Error(`"${value}" is not a number of seconds`);
  }
  return parsed;
};

const JOIN_USAGE = "pdpp-conformance run join --out DIR FOLDER... — combine result folders without rerunning cases.\n";

async function joinCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { help: { type: "boolean", short: "h" }, out: { type: "string" } },
  });
  if (values.help || !values.out || positionals.length === 0) {
    printOut(JOIN_USAGE);
    return values.help ? 0 : EXIT.usage;
  }
  const out = resolve(values.out);
  if (!isEmptyDirectory(out)) {
    throw new Error(`the result folder ${out} is not new or empty`);
  }
  mkdirSync(out, { recursive: true });
  const result = await joinFolders(out, positionals.map((dir) => resolve(dir)));
  printOut(`join: ${result.status}; exit ${result.exit}${failureSummary(result.failure)}\n`);
  return result.exit;
}

async function runCommand(argv: string[]): Promise<number> {
  if (argv[0] === "join") return await joinCommand(argv.slice(1));
  // --kit-ref: the same run, at one commit of the kit's repository, in a scratch worktree (src/run/kit-ref.ts).
  if (wantsKitRef(argv)) {
    return await runAtKitRef(argv, runCommand);
  }
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      "accept-unoffered": { type: "boolean" },
      before: { type: "string" },
      group: { type: "string" },
      instances: { type: "string" },
      "case-timeout": { type: "string" },
      declaration: { type: "string" },
      executor: { type: "string" },
      fixtures: { type: "string" },
      help: { type: "boolean", short: "h" },
      "keep-state": { type: "boolean" },
      "statements-dir": { type: "string" },
      "pass-env": { type: "string", multiple: true },
      pin: { type: "string", multiple: true },
      "launcher-cwd": { type: "string" },
      ledger: { type: "string" },
      out: { type: "string" },
      parameters: { type: "string" },
      "prepare-timeout": { type: "string" },
      product: { type: "string" },
      "run-timeout": { type: "string" },
      select: { type: "string" },
      skip: { type: "string" },
      "suite-arg": { type: "string", multiple: true },
      target: { type: "string" },
      "wait-floor": { type: "string" },
    },
  });
  if (values.help) {
    printOut(RUN_USAGE);
    return 0;
  }
  if (positionals[0] === "cleanup") {
    if (!(values.ledger && existsSync(values.ledger))) {
      printErr("run cleanup needs --ledger FILE (the ledger.json under `fence` in run.json, for a run that died on a machine without its watchdog).\n");
      return EXIT.usage;
    }
    const ledgerPath = resolve(values.ledger);
    const report = await cleanup(ledgerPath).catch((error: Error) => {
      throw new Error(redactorFor(ledgerPath).text(error.message));
    });
    // What the report prints (the command lines of processes it found) is hidden by the same rule as the result folder.
    printOut(`${JSON.stringify(report, null, 2)}\n`, redactorFor(ledgerPath));
    return report.ok ? 0 : EXIT.cleanupUnconfirmed;
  }
  const product = values.product ? resolve(values.product) : undefined;
  const declarationFile = values.declaration ?? (product ? join(product, "declaration.json") : undefined);
  const parametersFile = values.parameters ?? (product ? join(product, "parameters.json") : undefined);
  if (!(declarationFile && parametersFile && values.out)) {
    printErr(`${RUN_USAGE}\nGive --product DIR (or --declaration and --parameters) and --out.\n`);
    return EXIT.usage;
  }
  if (values.executor && !["suite", "session", "collect"].includes(values.executor)) {
    printErr(`--executor is suite, session or collect, not "${values.executor}".\n`);
    return EXIT.usage;
  }
  const collection = collectionModeFor({ declarationFile: resolve(declarationFile), executor: values.executor, target: values.target });
  const declarationOnly = values.target === undefined && values.executor !== "session" && values.executor !== "collect" &&
    declarationOnlyKitFile(resolve(declarationFile));
  if (values.executor === "collect" && collection !== "collect") {
    printErr("--executor collect needs a collection-runtime kit and does not take --target.\n");
    return EXIT.usage;
  }
  if (collection === "mixed" && (values.instances !== undefined || values.group || list(values.select).length || list(values.skip).length)) {
    printErr("A mixed collection/declaration run measures the whole kit without --instances, --group, --select or --skip.\n");
    return EXIT.usage;
  }
  if (values.executor === "collect" && values.instances !== undefined) {
    printErr("--instances partitions suite cases, not explicit collection runs.\n");
    return EXIT.usage;
  }
  if (declarationOnly && values.instances !== undefined) {
    printErr("--instances partitions suite cases, not a declaration document measurement.\n");
    return EXIT.usage;
  }
  // flip:runtool: --group joins --select; --instances shares the selection between instances; --before and --group write measure.json.
  const groupIds = values.group ? readGroupFile(values.group) : [];
  if (values.instances !== undefined) {
    const instances = Number(values.instances);
    if (values.executor === "session") {
      printErr("--instances shares the suite executor's tests; the session executor runs one product through its routes.\n");
      return EXIT.usage;
    }
    return await runInstances({
      argv,
      instances,
      out: resolve(values.out),
      ids: [...list(values.select), ...groupIds],
      before: values.before ? resolve(values.before) : undefined,
      hints: values.before ? hintsFrom(resolve(values.before)) : NO_HINTS,
    });
  }
  const kind = values.executor ?? (values.target ? "suite" : "session");
  if (kind === "suite" && !declarationOnly && list(values.skip).length > 0) {
    printErr("--skip is refused with the suite executor: the suite's command line has --cases but no --skip, so the run would not leave those records out. Use --select.\n");
    return EXIT.usage;
  }
  // Keep the suite's existing target, flags and statement screening for the declaration leg.
  const declarations = () => suiteExecutor({
    ...(values.target && { target: resolve(values.target) }),
    extraArgs: values["suite-arg"] ?? [],
    ...(values["statements-dir"] && { statementsDir: resolve(values["statements-dir"]) }),
  });
  const declarationOptions = values["statements-dir"] ? { statementsDir: resolve(values["statements-dir"]) } : {};
  const executor: Executor =
    collection === "mixed" ? mixedCollectionExecutor(collectExecutor(), declarationExecutor(declarationOptions)) :
    collection === "collect" ? collectExecutor() :
    declarationOnly ? declarationExecutor(declarationOptions) :
    kind === "suite" ? declarations() : sessionExecutor();
  const toMs = (value: string | undefined) => {
    const s = seconds(value);
    return s === undefined ? undefined : Math.round(s * 1000);
  };
  const caseTimeoutMs = toMs(values["case-timeout"]);
  const runTimeoutMs = toMs(values["run-timeout"]);
  const prepareTimeoutMs = toMs(values["prepare-timeout"]);
  const waitFloorSeconds = seconds(values["wait-floor"]);
  // flip:zero — a --product folder holding parameters.base.json is assembled with its parts/*.json, and each --pin is set
  // on what the run reads; the run reads that file, and the kit's own files are left as they are.
  const assembled = parametersForRun({ ...(product && !values.parameters && { product }), parametersFile: resolve(parametersFile), pins: values.pin ?? [] });
  const exit = await run({
    declarationFile: resolve(declarationFile),
    parametersFile: assembled?.file ?? resolve(parametersFile),
    ...(values["launcher-cwd"] ? { launcherCwd: resolve(values["launcher-cwd"]) } : product ? { launcherCwd: product } : {}),
    outDir: values.out,
    executor,
    ...(values.fixtures ? { fixtures: values.fixtures } : {}),
    select: [...list(values.select), ...groupIds],
    skip: list(values.skip),
    ...(caseTimeoutMs ? { caseTimeoutMs } : {}),
    ...(runTimeoutMs ? { runTimeoutMs } : {}),
    ...(prepareTimeoutMs ? { prepareTimeoutMs } : {}),
    ...(waitFloorSeconds ? { waitFloorSeconds } : {}),
    ...(values["accept-unoffered"] ? { acceptUnoffered: true } : {}),
    ...(values["keep-state"] ? { keepState: true } : {}),
    ...(values["pass-env"] ? { passEnv: values["pass-env"] } : {}),
  }).finally(() => assembled?.dispose());
  if ((values.group || values.before) && existsSync(join(values.out, "run.json"))) {
    writeMeasure({ folders: [values.out], ids: [...list(values.select), ...groupIds], ...(values.before ? { before: resolve(values.before) } : {}), out: values.out, exit });
  }
  return exit;
}

// `pins --product DIR [--pin NAME=VALUE]... [--out FILE]`: the pins `run` would write to OUT/subject-pins.json, without a run.
function pinsCommand(argv: string[]): number {
  const { values } = parseArgs({
    args: argv,
    options: { help: { type: "boolean", short: "h" }, out: { type: "string" }, pin: { type: "string", multiple: true }, product: { type: "string" } },
  });
  if (values.help || !values.product) {
    printOut("pdpp-conformance pins --product DIR [--pin NAME=VALUE]... [--out FILE] — the build and configuration pins `run` records in subject-pins.json (stdout, or FILE).\n");
    return values.help ? 0 : EXIT.usage;
  }
  const product = resolve(values.product);
  const assembled = parametersForRun({ product, parametersFile: join(product, "parameters.json"), pins: values.pin ?? [] });
  try {
    const parametersFile = assembled?.file ?? join(product, "parameters.json");
    const declarationText = readFileSync(join(product, "declaration.json"), "utf8");
    const pins = runSubjectPins(JSON.parse(readFileSync(parametersFile, "utf8")), `sha256:${createHash("sha256").update(declarationText).digest("hex")}`);
    if (!pins) {
      printErr("the kit's parameters pin no product (subject.pins.product): there is nothing to compute.\n");
      return EXIT.usage;
    }
    const text = `${JSON.stringify(pins, null, 2)}\n`;
    if (values.out) writePinsOutput(resolve(values.out), text);
    else printOut(text);
    return 0;
  } finally {
    assembled?.dispose();
  }
}

function compareCommand(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { "allow-product-change": { type: "boolean" }, "allow-suite-change": { type: "boolean" }, help: { type: "boolean", short: "h" }, json: { type: "boolean" }, "regressions-only": { type: "boolean" } },
  });
  if (values.help || positionals.length !== 2) {
    printOut(COMPARE_USAGE);
    return values.help ? 0 : EXIT.usage;
  }
  const [a, b] = positionals as [string, string];
  const result = compareFolders(a, b, { regressionsOnly: values["regressions-only"] === true, allowSuiteChange: values["allow-suite-change"] === true, allowProductChange: values["allow-product-change"] === true });
  printOut(values.json ? `${JSON.stringify(result, null, 2)}\n` : renderComparison(a, b, result));
  return result.exit;
}

// flip:zero — print (or write to --out) the parameters a folder's parameters.base.json and parts/*.json assemble to.
function assembleCommand(argv: string[]): number {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { help: { type: "boolean", short: "h" }, out: { type: "string" } } });
  if (values.help || positionals.length !== 1) {
    printOut("pdpp-conformance assemble DIR [--out FILE] — assemble DIR/parameters.base.json and DIR/parts/*.json into one parameters document (stdout, or FILE).\n");
    return values.help ? 0 : EXIT.usage;
  }
  const dir = resolve(positionals[0] as string);
  if (values.out) {
    writeAssembled(dir, resolve(values.out));
  } else {
    printOut(assembleParameters(dir));
  }
  return 0;
}

// `check-kit DIR`: the kit's own typecheck and tests, so a kit needs no test script (src/run/check-kit.ts).
function checkKitCommand(argv: string[]): number {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { help: { type: "boolean", short: "h" } } });
  if (values.help || positionals.length !== 1) {
    printOut("pdpp-conformance check-kit DIR — run DIR/tsconfig.json's typecheck and each *.test.{ts,mts,js,mjs} file under DIR. Exit 0 all passed, 1 one failed, 2 nothing to check.\n");
    return values.help ? 0 : EXIT.usage;
  }
  const result = checkKit(resolve(positionals[0] as string));
  for (const one of result.steps) {
    printOut(`${one.status} ${one.name}\n`);
    if (one.status === "fail" && one.detail) printErr(`${one.detail}\n`);
  }
  printOut(`check-kit: ${result.note}; exit ${result.exit}\n`);
  return result.exit;
}

const KIT_TEST_USAGE = `pdpp-conformance kit-test DIR [--tsc | FILE...] — a kit's typecheck or tests with the suite linked in.

  --tsc     check DIR/tsconfig.json with the suite's TypeScript
  FILE...   run these test files (relative to DIR) under node --test with the suite's TypeScript loader

The suite is linked into DIR as node_modules/@pdpp/conformance-suite unless DIR already has that name; a link kit-test made
is removed afterwards. Exit status: the typecheck's or the test run's own; 64 usage.
`;

// `kit-test DIR [--tsc | FILE...]`: what a kit's own test script did, run by the suite (src/run/kit-test.ts).
async function kitTestCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { help: { type: "boolean", short: "h" }, tsc: { type: "boolean" } },
  });
  const [dir, ...files] = positionals;
  const tsc = values.tsc === true;
  if (values.help || dir === undefined || tsc === (files.length > 0)) {
    printOut(KIT_TEST_USAGE);
    return values.help ? 0 : EXIT.usage;
  }
  return await kitTest(dir, { tsc, files });
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "run") {
      return await runCommand(rest);
    }
    if (command === "pins") {
      return pinsCommand(rest);
    }
    if (command === "compare") {
      return compareCommand(rest);
    }
    // flip:zero
    if (command === "assemble") {
      return assembleCommand(rest);
    }
    if (command === "check-kit") {
      return checkKitCommand(rest);
    }
    if (command === "kit-test") {
      return await kitTestCommand(rest);
    }
  } catch (error) {
    printErr(`${(error as Error).message}\n`);
    return EXIT.usage;
  }
  printOut(`${RUN_USAGE}\n${JOIN_USAGE}\n${COMPARE_USAGE}`);
  return command === undefined || command === "--help" || command === "-h" ? 0 : EXIT.usage;
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file://").href || process.argv[1]?.endsWith("/run/main.ts")) {
  // Everything the run started is stopped and confirmed by now; a stray handle must not keep this process waiting.
  process.exit(await main(process.argv.slice(2)));
}

