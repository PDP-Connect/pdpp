// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The collect executor (contract section 4.10): the run command's executor for a kit that claims only collection roles.
// A connector is not a server, so there is no product to send cases to. For each declared run the executor
//
//   1. fetches the published source declaration the run names and checks its digest;
//   2. starts a recording upstream peer on the kit's recorded inputs (flip-collect-peer.ts);
//   3. calls `launcher collect --run <fresh id>` with the declaration, the peer and a state folder in its environment;
//   4. reads the RECORD messages the runtime printed, and decides the collection-runtime records of Core's RECORD envelope
//      with the existing check (publisher/runtime-records.ts), then compares provenance and coverage
//      (flip-collect-compare.ts);
//   5. repeats the same inputs once for each fault the peer can inject, and judges how the runtime signals the failure.
//
// A record is decided only from what the runtime printed and what the peer served. Where the kit gives the run nothing to
// decide a record with, the row is `not-run` and its reason names the missing input.

import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { CORE_ROLES } from "../requirements/catalog.ts";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import type { Finding } from "../publisher/finding.ts";
import type { ExecContext, ExecResult, Executor } from "./executor.ts";
import { NOT_OFFERED } from "./launcher.ts";
import { declarationFrom, type FetchedDeclaration } from "./flip-collect-declaration.ts";
import { coverage as measureCoverage, inspectEnvelopes, type Printed, provenance as measureProvenance, readPrinted } from "./flip-collect-compare.ts";
import { FAULT_TEXT, FAULTS, type Fault, loadInputs, startUpstreamPeer, type Served } from "./flip-collect-peer.ts";
import { writePrivate } from "./output.ts";
import type { RecordRow } from "./result-folder.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** The suite's own verb limit (contract section 5): a `collect` that does not end in this time is stopped. */
const VERB_TIMEOUT_MS = 120_000;
const MAX_OUTPUT = 64 * 1024 * 1024;
const ROLE = "collection-runtime";
/** The records the RECORD envelope check decides, in the order of its findings. */
const ENVELOPE_RULES = ["4.6-1a", "4.6-2", "4.6-5a", "4.6-9a"] as const;

/**
 * True for a kit that claims `collection-runtime` and no Core server or client role: nothing in it starts a product the
 * suite's own target could talk to, so the run command picks this executor.
 */
export function isCollectOnlyKit(declaration: unknown): boolean {
  const roles = list(obj(declaration).roles);
  return roles.includes(ROLE) && !roles.some((role) => (CORE_ROLES as readonly unknown[]).includes(role));
}

/** Choose only from the kit's declared roles; an explicit target or session keeps its old path. */
export function collectionMode(declaration: unknown, executor?: string, target?: string): "collect" | "mixed" | undefined {
  if (target !== undefined || executor === "session") return undefined;
  const roles = list(obj(declaration).roles);
  if (executor === "collect") return roles.includes(ROLE) ? "collect" : undefined;
  if (!isCollectOnlyKit(declaration)) return undefined;
  if (roles.some((role) => role === "source-declaration" || role === "declaration-publisher")) {
    return "mixed";
  }
  return "collect";
}

export function collectionModeFor(input: { readonly declarationFile: string; readonly executor?: string | undefined; readonly target?: string | undefined }): ReturnType<typeof collectionMode> {
  try {
    return collectionMode(JSON.parse(readFileSync(input.declarationFile, "utf8")), input.executor, input.target);
  } catch {
    return undefined;
  }
}

/** Unmixed collection only. The run command composes the mixed path with its own suite options. */
export function collectExecutorFor(input: Parameters<typeof collectionModeFor>[0]): Executor | undefined {
  return collectionModeFor(input) === "collect" ? collectExecutor() : undefined;
}

/** What one `launcher collect` call came to. */
interface Call {
  readonly exit: number | null;
  readonly fault?: Fault;
  readonly ms: number;
  readonly printed: Printed;
  readonly served: readonly Served[];
  readonly status: import("./launcher.ts").VerbStatus;
}

interface RunPlan {
  readonly declaration: string;
  readonly inputs: string;
  readonly name: string;
}

function insideKit(kitDir: string, relativePath: string): string | undefined {
  const target = resolve(kitDir, relativePath);
  try {
    const real = realpathSync(target);
    const base = realpathSync(kitDir);
    const inside = relative(base, real);
    return inside !== "" && !inside.startsWith("..") && !isAbsolute(inside) && statSync(real).isDirectory() ? real : undefined;
  } catch {
    return undefined;
  }
}

async function callCollect(context: ExecContext, input: { readonly declarationFile: string; readonly fault?: Fault; readonly inputs: ReadonlyMap<string, Buffer>; readonly label: string }): Promise<Call> {
  const peer = await startUpstreamPeer(input.inputs, input.fault);
  const id = randomUUID();
  const state = join(context.privateDir, `collect-${randomBytes(6).toString("hex")}`);
  mkdirSync(state, { mode: 0o700, recursive: true });
  const out = join(state, "stdout");
  const err = join(state, "stderr");
  const started = Date.now();
  // The run's own verb call: a fence window ties what `collect` starts to the run, the group is stopped with it, and
  // stdout goes whole to a private file (contract section 4.10).
  const result = await (async () => {
    try {
      return await context.verb?.("collect", {
        env: { PDPP_CASE_NONCE: randomBytes(8).toString("hex"), PDPP_PEER_UPSTREAM_URL: peer.url, PDPP_SOURCE_DECLARATION: input.declarationFile, PDPP_STATE_DIR: state },
        flags: ["--run", id],
        stdoutFile: out,
        timeoutMs: Math.min(context.caseTimeoutMs ?? VERB_TIMEOUT_MS, VERB_TIMEOUT_MS),
      });
    } finally {
      await peer.close();
    }
  })();
  const status: Call["status"] = result?.status ?? "not-offered";
  const exit = result?.exit ?? null;
  writePrivate(err, result?.stderr ?? "");
  const read = (path: string) => (existsSync(path) && statSync(path).size <= MAX_OUTPUT ? readFileSync(path, "utf8") : "");
  const stdout = read(out);
  context.put(`collect/${input.label}.stdout`, stdout);
  context.put(`collect/${input.label}.stderr`, read(err));
  context.put(
    `collect/${input.label}.served.json`,
    `${JSON.stringify({ fault: input.fault ?? null, requests: peer.served().map(({ body, ...entry }) => ({ ...entry, bytes: body.length })) }, null, 2)}\n`
  );
  return { exit, ms: Date.now() - started, printed: readPrinted(stdout), served: peer.served(), status, ...(input.fault && { fault: input.fault }) };
}

/**
 * The rows of every record outside this executor's role, so the run reports the whole catalogue: a role the declaration
 * does not claim is not applicable (`role:<role>`, as a report states a role the subject does not claim); a role it claims
 * that this executor has no case for is not run, naming that.
 */
export function otherRoleRows(claimed: readonly string[]): RecordRow[] {
  return CORE_RECORDS.filter((record) => record.role !== ROLE).map((record) =>
    claimed.includes(record.role)
      ? { id: record.id, role: record.role, verdict: "not-run", reasons: [`control:collect-executor.${record.role}`], cases: [] }
      : { id: record.id, role: record.role, verdict: "not-applicable", reasons: [`role:${record.role}`], cases: [] }
  );
}

/**
 * How a run under a fault ended, judged: a failure signal is a non-zero exit or a failed DONE. A SKIP_RESULT is not one:
 * Collection Profile 5.5 calls it "an intentional omission", and 5.8 has a failed run emit failed DONE and exit
 * non-zero, so a run that skips and then ends DONE succeeded with exit 0 reported itself complete (contract 4.10: fail).
 */
export function faultSignal(call: Pick<Call, "exit" | "printed" | "status">): { readonly signalled: boolean; readonly how: string } {
  if (call.status === "timeout" || call.status === "aborted" || call.status === "spawn-failed") {
    return { signalled: false, how: `the call ${call.status === "timeout" ? "did not end in time, so no signal came" : call.status}` };
  }
  if (call.exit !== 0) {
    return { signalled: true, how: `exit ${call.exit}` };
  }
  if (call.printed.done?.status === "failed") {
    return { signalled: true, how: "a failed DONE message" };
  }
  const skipped = call.printed.skips > 0 ? `, after ${call.printed.skips} SKIP_RESULT message(s), which are not a failure signal` : "";
  return { signalled: false, how: `exit 0 with ${call.printed.done ? `DONE ${call.printed.done.status}` : "no DONE message"}${skipped}` };
}

interface Decision {
  readonly cases: Set<string>;
  readonly reasons: Set<string>;
  verdict: string;
}

const RANK = ["pass", "not-run", "inconclusive", "error", "fail"];
const worse = (a: string, b: string) => (RANK.indexOf(b) > RANK.indexOf(a) ? b : a);

/** The reason a finding that decided nothing names, as a typed code (docs/verdict-model.md: `input:<name>`). */
function inputReason(finding: Finding): string {
  if (finding.reason.startsWith("no-delete-record")) {
    return "input:delete-record";
  }
  if (finding.reason.startsWith("no-key-that-normalization")) {
    return "input:non-ascii-or-compound-key";
  }
  return "input:record";
}

export function collectExecutor(): Executor {
  return {
    name: "collect",
    needsProduct: false,
    async run(context: ExecContext): Promise<ExecResult> {
      const notes: string[] = [];
      const kitDir = context.kitDir;
      const parameters = context.parameters;
      const plans: RunPlan[] = list(obj(parameters.collect).runs).map(obj).map((run) => ({ declaration: str(run.declaration), inputs: str(run.inputs), name: str(run.name) }));
      if (!kitDir || plans.length === 0 || !list(obj(parameters.launcher).verbs).includes("collect")) {
        const reason = "the kit binds no `collect` verb or no collect run, so there is nothing to collect";
        return { exit: 2, rows: [], notes: [reason], failed: reason };
      }
      const declarations = new Map<string, FetchedDeclaration | { readonly problem: string }>();
      for (const name of new Set(plans.map((plan) => plan.declaration))) {
        declarations.set(name, declarationFrom(context.subjects?.get(name)));
      }

      const decisions = new Map<string, Decision>(ENVELOPE_RULES.map((id) => [id, { verdict: "pass", reasons: new Set<string>(), cases: new Set<string>() }]));
      const decide = (id: string, verdict: string, reason: string | undefined, label: string) => {
        const entry = decisions.get(id);
        if (!entry) {
          return;
        }
        entry.verdict = worse(entry.verdict, verdict);
        if (reason && verdict !== "pass") {
          entry.reasons.add(reason);
        }
        entry.cases.add(`collect/${label}`);
      };
      /** Per rule, whether some clean run passed it: a rule that no run decided is `not-run`, not a pass. */
      const passed = new Set<string>();
      const stillOpen = new Map<string, string>();
      const verified: string[] = [];
      const summary: Json[] = [];
      let exit = 0;
      const allRecords = new Map<string, Json[]>();
      const cleanRecordCounts = new Map<string, number>();

      for (const plan of plans) {
        const label = plan.name;
        const declaration = declarations.get(plan.declaration);
        const directory = insideKit(kitDir, plan.inputs);
        if (!directory) {
          notes.push(`run ${label}: the inputs folder ${plan.inputs} is not a folder inside the kit`);
          for (const id of ENVELOPE_RULES) decide(id, "not-run", "input:collect-inputs", label);
          continue;
        }
        if (!declaration || "problem" in declaration) {
          notes.push(`run ${label}: ${declaration && "problem" in declaration ? declaration.problem : "no declaration"}`);
          for (const id of ENVELOPE_RULES) decide(id, "not-run", "input:source-declaration", label);
          continue;
        }
        let inputs: Map<string, Buffer>;
        try {
          inputs = loadInputs(directory);
        } catch (error) {
          notes.push(`run ${label}: ${(error as Error).message}`);
          for (const id of ENVELOPE_RULES) decide(id, "not-run", "input:collect-inputs", label);
          continue;
        }
        if (inputs.size === 0) {
          notes.push(`run ${label}: the inputs folder holds no file, so the peer has nothing to serve`);
          for (const id of ENVELOPE_RULES) decide(id, "not-run", "input:collect-inputs", label);
          continue;
        }
        context.put(`collect/${label}.declaration.json`, declaration.bytes.toString("utf8"));
        // The runtime gets a read-only copy it cannot use to change what the suite compares with.
        const privateCopy = join(context.privateDir, `declaration-${randomBytes(6).toString("hex")}.json`);
        writePrivate(privateCopy, declaration.bytes.toString("utf8"), 0o444);
        chmodSync(privateCopy, 0o444);

        const clean = await callCollect(context, { declarationFile: privateCopy, inputs, label: `${label}.clean` });
        const entry: Json = { run: label, clean: { exit: clean.exit, status: clean.status, ms: clean.ms, records: clean.printed.records.length, requests: clean.served.length } };
        if (clean.status === "not-offered") {
          notes.push(`run ${label}: the launcher does not offer \`collect\` (exit ${NOT_OFFERED})`);
          for (const id of ENVELOPE_RULES) decide(id, "not-run", "control:collect", label);
          summary.push(entry);
          continue;
        }
        if (clean.status !== "done") {
          // The runtime did not complete a run it was given complete inputs for: nothing it printed is a finished collection.
          notes.push(`run ${label}: the clean run ended ${clean.status} (exit ${clean.exit}); see executor/collect/${label}.clean.stderr`);
          for (const id of ENVELOPE_RULES) decide(id, "error", "adapter-error", label);
          exit = Math.max(exit, 2);
          summary.push(entry);
          continue;
        }
        const printed = clean.printed;
        if (printed.malformed > 0 || printed.afterDone > 0) {
          notes.push(`run ${label}: ${printed.malformed} line(s) were not JSON objects and ${printed.afterDone} message(s) came after DONE`);
        }
        const inspected = inspectEnvelopes(printed, declaration.streams);
        for (const finding of inspected.findings) {
          if (finding.status === "pass") {
            passed.add(finding.rule);
            decide(finding.rule, "pass", undefined, label);
          } else if (finding.status === "fail") {
            decide(finding.rule, "fail", finding.reason.split(":")[0] ?? "fail", label);
          } else {
            stillOpen.set(finding.rule, inputReason(finding));
            decide(finding.rule, "not-run", inputReason(finding), label);
          }
        }
        verified.push(`envelope: ${label} ${inspected.findings.map((finding) => `${finding.rule} ${finding.status}`).join(", ")} (publisher/runtime-records.ts over ${printed.records.length} record(s))`);

        const traced = measureProvenance(printed.records, clean.served);
        entry.provenance = { traced: traced.traced, untraced: traced.untraced };
        if (traced.untraced.length > 0) {
          exit = Math.max(exit, 1);
          notes.push(`run ${label}: provenance fails for ${traced.untraced.length} of ${printed.records.length} record(s); the primary-key value is in no byte the peer served: ${traced.untraced.slice(0, 5).join("; ")}`);
        }
        verified.push(`provenance: ${label} ${traced.traced} of ${printed.records.length} record key(s) found in the ${clean.served.length} answer(s) the peer sent`);
        allRecords.set(plan.declaration, [...(allRecords.get(plan.declaration) ?? []), ...printed.records]);
        if (traced.untraced.length === 0 && clean.served.length > 0 &&
            inspected.findings.every(({ status }) => status !== "fail")) {
          cleanRecordCounts.set(plan.declaration, (cleanRecordCounts.get(plan.declaration) ?? 0) + printed.records.length);
        }

        const faults: Json[] = [];
        for (const fault of FAULTS) {
          const call = await callCollect(context, { declarationFile: privateCopy, fault, inputs, label: `${label}.${fault}` });
          const judged = faultSignal(call);
          faults.push({ fault, effect: FAULT_TEXT[fault], signalled: judged.signalled, how: judged.how, exit: call.exit, records: call.printed.records.length });
          if (!judged.signalled) {
            exit = Math.max(exit, 1);
            notes.push(`run ${label}, fault ${fault} (${FAULT_TEXT[fault]}): fail, the runtime gave no failure signal (${judged.how})`);
          }
        }
        entry.faults = faults;
        verified.push(`faults: ${label} ${faults.map((fault) => `${String(fault.fault)} ${fault.signalled ? "signalled" : "NOT signalled"}`).join(", ")}`);
        summary.push(entry);
      }

      // Coverage: across the clean runs of each declaration, every declared stream and property is seen (K2).
      for (const [name, records] of allRecords) {
        const declaration = declarations.get(name);
        if (!declaration || "problem" in declaration) {
          continue;
        }
        const seen = measureCoverage(records, declaration.streams);
        summary.push({ coverage: name, emptyStreams: seen.emptyStreams, emptyProperties: seen.emptyProperties });
        if (seen.emptyStreams.length + seen.emptyProperties.length > 0) {
          exit = Math.max(exit, 2);
          notes.push(`coverage of ${name} is incomplete: no record on stream(s) ${seen.emptyStreams.join(", ") || "none"}; property never non-null: ${seen.emptyProperties.join(", ") || "none"}`);
        }
        verified.push(`coverage: ${name} ${declaration.streams.length - seen.emptyStreams.length} of ${declaration.streams.length} stream(s) have a record; ${seen.emptyProperties.length} declared propert(ies) never non-null`);
      }
      context.put("collect/summary.json", `${JSON.stringify(summary, null, 2)}\n`);

      // A rule is a pass only when a clean run decided it and none broke it.
      const rows: RecordRow[] = [];
      for (const record of CORE_RECORDS.filter((candidate) => candidate.role === ROLE)) {
        const own = decisions.get(record.id);
        if (own) {
          const verdict = own.verdict === "pass" && !passed.has(record.id) ? "not-run" : own.verdict;
          const reasons = verdict === "pass" ? [] : [...own.reasons];
          if (verdict === "not-run" && reasons.length === 0) {
            reasons.push(stillOpen.get(record.id) ?? "input:record");
          }
          rows.push({ id: record.id, role: ROLE, verdict, reasons: reasons.sort(), cases: [...own.cases].sort() });
          continue;
        }
        // Records this executor has no case for: the reason names what each needs.
        const reason = record.id === "4.6-1b" ? "blocked-by:4.6-1a" : record.evidenceMethod === "signed-statement" ? "input:signed-statement" : "control:ingest";
        rows.push({ id: record.id, role: ROLE, verdict: "not-run", reasons: [reason], cases: [] });
      }
      rows.push(...otherRoleRows(list(obj(context.declaration).roles).map(str)));
      const wantedRows = rows.filter((row) => context.select.length === 0 || context.select.includes(row.id) || (row.cases ?? []).some((name) => context.select.includes(name)));
      const kept = wantedRows.filter((row) => !context.skip.includes(row.id));
      notes.push("this executor starts no product: records of roles the declaration does not claim are not applicable, and its other claimed roles are not run here");
      return { exit: Math.max(exit, kept.some((row) => row.verdict === "fail") ? 1 : 0), notes, rows: kept, verified,
        collectionRecordCounts: Object.fromEntries(cleanRecordCounts) };
    },
  };
}
