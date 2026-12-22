// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An executor is the part of the suite that decides records against a running product. The run command starts and stops
// the product; the executor only judges: the harness owns the lifecycle, the executor owns the verdicts.

import type { Parameters } from "./intake.ts";
import type { ControlOutcome, RecordRow, RunFailure } from "./result-folder.ts";
import type { Values } from "./fill.ts";

/** The product instance a case runs against. A reset gives a new one, with a new state folder and new ports. */
export interface InstanceView {
  /** A private file (0600) holding the launcher's `env` output and the addresses, for a child process. Removed with the state folder. */
  readonly contextFile: string;
  /** Private credential publication revision for this instance; no credential values are sent over the case channel. */
  readonly bootRevision?: number;
  /** The address the suite checked for readiness. */
  readonly health: string;
  /** The launcher's `env` output. These are credentials: never written to the result folder. */
  readonly env: Readonly<Record<string, string>>;
  readonly n: number;
  readonly stateDir: string;
  /** Names the contract's placeholders use: listener addresses, `app`, `PDPP_PORT_*`, plus the launcher's `env` output. */
  readonly values: Values;
  /** Version 3: the operator events file the suite created for this instance (departure A22); read only after a clean stop. */
  readonly operatorEvents?: string;
}

export interface ExecContext {
  /**
   * The suite kills what the instance runs, by process id, and waits until nothing is left. Not the launcher's report.
   * With `serving`, only the server that answers at the health address (and the launcher's foreground group): the
   * product's other servers stay up, as after a clean stop. A server the suite cannot find that way is killed whole.
   */
  readonly crash: (scope?: "serving") => Promise<number>;
  /** Find the serving processes now, so that the next `crash("serving")` only has to send its signals. */
  readonly prepareServingCrash?: () => void;
  readonly localAuthorizationListener?: (origin: string) => string | undefined;
  readonly caseTimeoutMs?: number | undefined;
  readonly execDir: string;
  /** A folder of the private fence (0700, outside the result folder) for what an executor's child writes before it is checked. */
  readonly privateDir: string;
  readonly instance: () => InstanceView;
  readonly parameters: Parameters;
  /** The pins the run computed from the kit (subject-pins.ts); undefined when the kit pins no product. */
  readonly subjectPins?: import("./subject-pins.ts").RunSubjectPins;
  /** The launcher successfully prepared the pinned product and every named component. */
  readonly preparedBuildVerified?: boolean;
  /** Counts from provenance-checked collection runs. Never includes record bodies. */
  readonly collectionRecordCounts?: Readonly<Record<string, number>>;
  /** The declaration as intake read and checked it. */
  readonly declaration?: Readonly<Record<string, unknown>>;
  /** The published subjects the suite fetched before intake, by subject name (`subject-fetch.ts`); an executor never fetches one itself. */
  readonly subjects?: ReadonlyMap<string, import("./subject-fetch.ts").FetchedSubject>;
  /** The kit's folder (the launcher's working folder); the product's files at its pin are the checkout around it. */
  readonly kitDir?: string;
  /** Names of the runner's environment the operator passed on (`--pass-env`). An executor's child gets these and nothing more. */
  readonly passEnv: readonly string[];
  /** Tell the suite that this process id is the executor's own: a crash of the product never signals it. */
  readonly protect: (pid: number) => void;
  readonly peerEnv: Readonly<Record<string, string>>;
  /** Write a file under the executor's folder of the result, hidden (output.ts). The only way an executor writes there itself. */
  readonly put: (name: string, text: string) => string;
  /**
   * Run one launcher verb the kit offers, inside the run's fence (a ledger window ties what it starts to the run) and
   * recorded as a step. Undefined when the launcher does not offer the verb. `stdoutFile` gets the verb's whole stdout.
   */
  readonly verb?: (
    name: string,
    options: { readonly env: Readonly<Record<string, string>>; readonly flags?: readonly string[]; readonly stdoutFile?: string; readonly timeoutMs: number }
  ) => Promise<import("./launcher.ts").VerbResult | undefined>;
  /** Back to an empty product: the `reset` verb if offered, else `down` then `up`. */
  readonly reset: () => Promise<InstanceView>;
  readonly runId: string;
  /** The suite copies the state folder it named (the product must be stopped), and copies it back. */
  readonly restoreState: (from: string) => void;
  readonly saveState: () => string;
  /**
   * Start the same state folder and ports again after `crash` or `down`; waits until the health address answers. A version 3
   * kit gets `configuration` as `up --config` (section 4.1).
   */
  readonly startAgain: (configuration?: Readonly<Record<string, unknown>>) => Promise<InstanceView>;
  /**
   * As `startAgain`, but a product that does not come up (the launcher's `up` ends before it is ready) is an answer, not a
   * failure: `diagnostic` is the end of the launcher's own output, which carries the product's own words. The instance is down.
   */
  readonly startAgainMayRefuse?: (configuration?: Readonly<Record<string, unknown>>) => Promise<{ readonly started: true } | { readonly started: false; readonly diagnostic: string }>;
  /**
   * Version 3: stop the instance (SIGTERM to its group, then SIGKILL). `clean` is true when it ended on SIGTERM alone. A
   * version 2 kit throws: its `down` reports nothing the suite can call clean.
   */
  readonly stopProduct: () => Promise<{ readonly clean: boolean }>;
  /**
   * Version 3 (section 4.8): move the product's clock with the launcher's `clock` verb, then read the move back from the
   * product's HTTP Date header (2 s tolerance; a different move refuses the run). "not-offered" when the kit binds no clock.
   */
  readonly clock: (move: "advance" | "set-back", seconds: number) => Promise<"moved" | "not-offered">;
  /**
   * Version 3 (section 6.4): the launcher's `fault` verb. Either `<name> [--arg v]`, a test-only fault of section 4.12 (stopped or running as the name says), or `--change <name> --grant <id>`, which changes the stored record of
   * one grant (the closed list of changes in `case-channel-client.ts`) and brings the product back, whatever stopping that
   * takes. The run confirms the health address answers afterwards. "not-offered" when the kit declares no `fault` verb or
   * the launcher exits 3 for the change; `stdout` is what the verb printed (a JSON object `{before, after}`, optional).
   */
  readonly fault: (flags: readonly string[]) => Promise<{ readonly outcome: "done" | "not-offered" | "failed"; readonly stdout: string; readonly message?: string }>;
  /**
   * Version 3 (section 4.1): start the disposable second instance, with its own listeners, state folder and
   * PDPP_INSTANCE=2; `restoreFrom` (a saveState copy) becomes its state before `up`. The current instance stays current.
   */
  readonly startSecond: (options?: { readonly configuration?: Readonly<Record<string, unknown>>; readonly restoreFrom?: string }) => Promise<InstanceView>;
  /** Stop the second instance as stopProduct stops the first. */
  readonly endSecond: (view: InstanceView) => Promise<{ readonly clean: boolean }>;
  readonly select: readonly string[];
  readonly signal: AbortSignal;
  readonly skip: readonly string[];
  readonly token: string;
}

export interface ExecResult {
  readonly collectionRecordCounts?: Readonly<Record<string, number>>;
  /** Observed control cases; never converted into normative catalogue rows. */
  readonly controls?: readonly ControlOutcome[];
  /** Case or record ids the executor decided without a row (a control case). A `--select` id matches a row id, a row's case, or one of these. */
  readonly decided?: readonly string[];
  /** Set when the executor produced no verdicts at all (for example the suite refused to start): the run did not complete. */
  readonly failed?: string;
  /** Suite-authored codes safe to copy into a public failure receipt. */
  readonly failure?: RunFailure;
  /** Exit in the suite's own words: 0 complete pass, 1 a failure, 2 evidence incomplete. */
  readonly exit: number;
  readonly notes: readonly string[];
  readonly rows: readonly RecordRow[];
  /** What the run command checked in what the executor handed back, in words (see assessment-check.ts). */
  readonly verified?: readonly string[];
}

/** Suite stand-ins one product instance talks to. A peer holds state, so every new instance gets new peers. */
export interface PeerSet {
  readonly close: () => Promise<void>;
  /** The `PDPP_PEER_<ROLE>_URL` values every launcher verb of the instance gets. */
  readonly env: Record<string, string>;
  /** Clear the peers' state without moving them. Absent: a reset cannot keep the same product, so it goes down and up. */
  readonly reset?: () => Promise<void>;
}

export interface Executor {
  readonly name: string;
  /**
   * False for an executor that starts no product instance (a collection runtime: contract section 4.10 calls the
   * launcher's `collect` itself). The run then skips `up`, the listeners and the health check; `instance()` throws.
   */
  readonly needsProduct?: false;
  /** Peers the product must reach at `up`, started before it. */
  peers?(parameters: Parameters): Promise<PeerSet>;
  run(context: ExecContext): Promise<ExecResult>;
}

export const wanted = (id: string, select: readonly string[], skip: readonly string[]) =>
  (select.length === 0 || select.includes(id)) && !skip.includes(id);
