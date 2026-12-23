// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The case side of the case channel (src/run/case-channel.ts): a case in the executor's child process asks the run
// command to crash, stop, start again, copy or restore the product's state folder, move its clock, or start a second
// instance. The run performs each action and checks the result itself; an action it could not confirm is an error here,
// never a quiet success. Absent outside a run (no PDPP_RUN_CHANNEL): every member built on it stays missing.

import { BootCredentialAdoptionError } from "./boot-adoption-error.ts";
import { readFileSync } from "node:fs";
import { request } from "node:http";

import { recordClockMove, resetProductClock } from "./browser/product-clock.ts";
import { CaseRecoveryError, caseEpoch, lifecycleMutation, recoveryTimeLeft, withRecoveryBudget } from "./case-lifecycle-fence.ts";
import { restoreStage } from "./restore-timeline.ts";
import { stop } from "./case-stop.ts";
import { STARTUP_FAILURE_TEXT, startupFailureCode, type StartupFailureCode } from "./startup-failure.ts";

export const CASE_CHANNEL_VARIABLE = "PDPP_RUN_CHANNEL";

export interface CaseChannelAbilities {
  readonly crash: boolean;
  readonly startAgain: boolean;
  /** Version 3 only: a stop the suite can call clean, and the operator events file read after it. */
  readonly stopProduct: boolean;
  readonly state: boolean;
  readonly clock: boolean;
  /** The launcher builds the `lifetimes` configuration (version 3); a version 1 or 2 kit restarts with them as before. */
  readonly lifetimes: boolean;
  readonly secondInstance: boolean;
  /** The launcher offers the `fault` verb (section 6.4): the test-only faults of section 4.12. */
  readonly fault: boolean;
}

/**
 * The closed list of stored-grant changes the launcher's `fault` verb makes (contract section 6.4). Each names what a writer
 * of another kind, or a later one, would have left in the stored record of one grant, in Core's own words for the answer a
 * resource server resolves for it: the kind of its tokens (`kind-unknown`: an absolute URI no profile defines;
 * `kind-case`: "Client"), a frozen `required_fields` that is not an array (`floor-not-array`), names a field the stream does
 * not grant (`floor-not-granted`), is absent (`floor-absent`), empty (`floor-emptied`), holds a non-string (`floor-non-string`)
 * or a repeated name (`floor-duplicate`), a different declaration revision (`declaration-revision`, opaque to the resource
 * server) or a different grant schema version (`grant-major`), and the two steps of the grant-integrity trial described below. `selector` is the stream a floor change applies to (all when
 * absent) and, for the two version changes, the version to write (`9000.1.0` when absent).
 */
export const STORED_CHANGES: ReadonlySet<string> = new Set([
  "kind-unknown",
  "kind-case",
  "floor-not-array",
  "floor-not-granted",
  "floor-absent",
  "floor-emptied",
  "floor-non-string",
  "floor-duplicate",
  "declaration-revision",
  "grant-major",
  // The grant's record loses the member that binds it to its client (the integrity record is made again).
  "binding-absent",
  // The grant-integrity trial (Core 10.3-1, cases AS-3 and RS-2): read what is stored for a grant (`grant-read`, the
  // stored record's SHA-256 and scope) and widen the stored copy of a grant to the fields `selector` lists, leaving its
  // integrity record as issued (`grant-widen`). Each prints `{before, after}`.
  "grant-read",
  "grant-widen",
  // What the stored record of a grant holds for its version, its client binding and its streams' required-fields lists (no change):
  // `{before, after}` are both `{version, bound, floor}`. The persisted-reader cases (AS-21) read the grants they damaged with it.
  "grant-shape",
  // The upgrade premise (AS-21): a grant's client token rows lose the stored link to their refresh family
  // (`family-unlinked`, the state an older writer that stored no link would leave), and the read of that link as
  // stored (`family-link`, no change). Each prints `{before, after}`: the family ids of the client token rows.
  "family-unlinked",
  "family-link",
]);

/** A second instance the run started. Its addresses and credentials are in its private context file. */
export interface SecondInstance {
  readonly id: string;
  readonly health: string;
  readonly instance: number;
  /** The context file's `values`: listener addresses and the launcher's env output for that instance. */
  readonly values: Readonly<Record<string, string>>;
  /** Stop it as the first instance stops (SIGTERM, then SIGKILL); the run confirms it no longer answers. */
  readonly stop: () => Promise<{ readonly clean: boolean }>;
}

export interface CaseChannelClient {
  readonly abilities: () => Promise<CaseChannelAbilities>;
  /** Fence one expired case and verify the recovered product before another case runs. */
  readonly recoverExpired?: (epoch: string, deadlineAt?: number, repair?: {
    readonly force: boolean;
    readonly beforeOwnerProof: () => Promise<void>;
  }) => Promise<void>;
  /**
   * Whether a boot-changing action of this case epoch ended with its outcome unknown (cancelled, the reply lost, or a
   * failure the parent does not say changed nothing): the product may then run on a boot no case adopted, so the next
   * case must recover it first.
   */
  readonly unresolvedFor?: (epoch: string) => boolean;
  /** The run kills the product by process id and confirms its health address no longer answers. */
  readonly crash: (scope?: "serving") => Promise<{ readonly killed: number }>;
  /** Find the serving processes before a request, so that `crash("serving")` can land inside it. */
  readonly prepareServingCrash?: () => Promise<void>;
  /** Opaque identity of the current runner-owned AS listener, when independently observable. */
  readonly localAuthorizationListener?: (origin: string) => Promise<string | undefined>;
  /** The run starts the same state folder and ports again and confirms the health address answers. */
  readonly startAgain: (configuration?: Readonly<Record<string, unknown>>) => Promise<void>;
  /** As `startAgain`, for a product that may not come up: a start that ends before the product is ready answers `started: false` with the launcher's own output. */
  readonly startAgainMayRefuse?: (configuration?: Readonly<Record<string, unknown>>) => Promise<{ readonly started: true } | { readonly started: false; readonly diagnostic: string }>;
  /** Version 3: SIGTERM, then SIGKILL; the run confirms the server is down. */
  readonly stopProduct: () => Promise<{ readonly clean: boolean }>;
  /** A copy of the stopped product's state folder, named by an opaque handle. */
  readonly saveState: () => Promise<string>;
  readonly restoreState: (handle: string) => Promise<void>;
  /**
   * Read only: for each value, whether it occurs in any file of the product's state folder. The answer is counts and
   * booleans, never file bytes.
   */
  readonly searchState?: (values: readonly string[]) => Promise<{ readonly files: number; readonly found: readonly boolean[] }>;
  /** The operator events file, after a clean stop. */
  readonly operatorEvents: () => Promise<string>;
  /** The launcher's `clock` verb; the run confirms the product's Date header moved by `seconds` (contract 4.8). */
  readonly moveClock: (move: { readonly advance: number } | { readonly setBack: number }) => Promise<void>;
  /** Take a running product's clock back to the machine's, by what the run reads it to be off now; a stopped product is refused. */
  readonly settleClock: () => Promise<void>;
  /**
   * The launcher's `fault <name> [--arg v]` (section 4.12). The run checks the instance is stopped for the faults that change
   * stored state, and answers the verb's stdout; a fault the kit does not offer stops the case on that missing control.
   */
  readonly fault: (name: string, argument?: string) => Promise<string>;
  /** Version 3: the launcher's `fault` verb makes one stored-grant change and brings the product back; `before` and `after` are the verb's own read-back, when it printed one. */
  readonly storedFault?: (change: string, grantId: string, selector?: string) => Promise<{ readonly before?: unknown; readonly after?: unknown }>;
  /** Version 3: the disposable second instance (PDPP_INSTANCE=2), optionally started from a saveState handle. */
  readonly secondInstance: (options?: { readonly configuration?: Readonly<Record<string, unknown>>; readonly restoreFrom?: string }) => Promise<SecondInstance>;
}

/** A typed, redacted operator receipt: the launcher matched the product log line by Request-Id inside its hook. */
export interface OperatorReceipt {
  readonly requestId: string;
  readonly kind: "invalid-stored-time" | "internal-fault";
  readonly interval: { readonly from: number | null; readonly to: number | null };
  /** False when the launcher captured no product output at all: absence of a diagnostic then proves nothing. */
  readonly captured: boolean;
  readonly reports?: readonly { readonly stream: string; readonly id: string; readonly field: string }[];
  readonly storageFault?: boolean;
}

/** Parse a receipt, refusing anything that is not exactly the typed shape (never raw log text). */
export function parseOperatorReceipt(stdout: string, requestId: string, kind: OperatorReceipt["kind"]): OperatorReceipt | null {
  let value: unknown;
  try { value = JSON.parse(stdout); } catch { return null; }
  if (typeof value !== "object" || value === null) return null;
  const r = value as Record<string, unknown>;
  const interval = r.interval as Record<string, unknown> | undefined;
  if (r.requestId !== requestId || r.kind !== kind || typeof r.captured !== "boolean" || !interval) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const reports = Array.isArray(r.reports)
    ? r.reports.filter((x): x is { stream: string; id: string; field: string } =>
        typeof x === "object" && x !== null && ["stream", "id", "field"].every((k) => typeof (x as Record<string, unknown>)[k] === "string"))
    : undefined;
  return { requestId, kind, interval: { from: num(interval.from), to: num(interval.to) }, captured: r.captured,
    ...(reports && { reports }), ...(typeof r.storageFault === "boolean" && { storageFault: r.storageFault }) };
}

/** The generic operator-diagnostic control over the case channel: declared fault injection plus receipt reads. */
export function operatorDiagnosticControl(channel: CaseChannelClient) {
  return {
    receipt: async (kind: OperatorReceipt["kind"], requestId: string, from: number, to: number) =>
      parseOperatorReceipt(await channel.fault("operator-receipt", JSON.stringify({ requestId, kind, from, to })), requestId, kind),
    failNextRecordLookup: async () => { await channel.fault("record-store-fault"); },
    repairRecordStore: async () => { await channel.fault("record-store-repair"); },
  };
}
export type OperatorDiagnosticControl = ReturnType<typeof operatorDiagnosticControl>;

export { BootCredentialAdoptionError } from "./boot-adoption-error.ts";

export class CaseChannelError extends Error {
  readonly action: string;
  readonly status: number;
  readonly publicCode: StartupFailureCode | undefined;
  /** The kit's launcher does not offer the action. */
  readonly notOffered: boolean;
  constructor(action: string, status: number, message: string, publicCode?: StartupFailureCode, notOffered = false) {
    super(`the run could not ${action}: ${message}`);
    this.action = action;
    this.status = status;
    this.publicCode = publicCode;
    this.notOffered = notOffered;
  }
}

/** A fault the kit does not offer is a missing control, not a failed probe: the check that needs it did not run. */
const faultStop = (name: string) => (error: unknown): never => {
  if (error instanceof CaseChannelError && error.notOffered) {
    throw stop.control(`launcher.fault.${name}`, `A launcher that offers the test fault ${name} (adapter contract sections 4.12 and 6.4)`);
  }
  throw error;
};

/** The channel the run command opened for this process, or undefined outside a run. */
/**
 * Every action here that boots the product again (a start again, a stored-state fault, a moved clock) gives it new private
 * values and sessions. Whoever holds values of the earlier boot registers here and takes the new ones after each such action.
 */
const bootListeners = new Set<() => Promise<void>>();
const recoveryListeners = new Map<() => Promise<boolean | void>, boolean>();
const bootTransitions = new Map<Promise<void>, string | undefined>();
let defaultChannel: { address: string; bearer: string; client: CaseChannelClient } | undefined;
export const onProductRecovery = (
  listener: () => Promise<boolean | void>,
  options?: { readonly providesOwnerProof: boolean }
): (() => void) => {
  recoveryListeners.set(listener, options?.providesOwnerProof === true);
  return () => recoveryListeners.delete(listener);
};

export const providesProductOwnerProof = (): boolean => [...recoveryListeners.values()].includes(true);
let boots = 0;
export const onProductBoot = (listener: () => Promise<void>): (() => void) => {
  bootListeners.add(listener);
  return () => bootListeners.delete(listener);
};
/** How many times this process saw the product boot again. */
export const productBoots = (): number => boots;
/** Every listener runs, but an unadopted boot must not be reported as a successful transition. */
async function booted(): Promise<void> {
  await restoreStage("boot-adoption", adoptBoot);
}

async function adoptBoot(): Promise<void> {
  caseEpoch.getStore()?.signal.throwIfAborted();
  boots += 1;
  const failures: unknown[] = [];
  const transition = (async () => {
    for (const listener of bootListeners) await listener().catch((error: unknown) => { failures.push(error); });
  })();
  bootTransitions.set(transition, caseEpoch.getStore()?.id);
  try {
    await transition;
  } finally {
    bootTransitions.delete(transition);
  }
  if (failures.length) throw new BootCredentialAdoptionError(failures[0]);
}

export function caseChannelFromEnv(env: NodeJS.ProcessEnv = process.env): CaseChannelClient | undefined {
  const address = env[CASE_CHANNEL_VARIABLE];
  const token = env.PDPP_RUN_TOKEN;
  if (!(address && token)) {
    if (env === process.env) defaultChannel = undefined;
    return undefined;
  }
  if (env !== process.env) return caseChannelClient(address, token);
  if (defaultChannel?.address !== address || defaultChannel.bearer !== token) {
    defaultChannel = { address, bearer: token, client: caseChannelClient(address, token) };
  }
  return defaultChannel.client;
}

export function caseChannelClient(address: string, token: string): CaseChannelClient {
  const abandonedCalls = new Set<string>();
  // Receipt received, but its generation has not yet passed local adoption and owner proof.
  const unverifiedRecoveries = new Map<string, number>();
  const call = (action: string, body: Record<string, unknown> = {}, recoverySignal?: AbortSignal) =>
    new Promise<Record<string, unknown>>((done, fail) => {
      const active = caseEpoch.getStore();
      const signal = recoverySignal ?? active?.signal;
      signal?.throwIfAborted();
      const text = JSON.stringify({ ...body, ...(active && { caseEpoch: active.id }) });
      const target = address.startsWith("unix:") ? { socketPath: address.slice("unix:".length), path: `/${action}` } : { ...urlParts(address), path: `/${action}` };
      const sent = request(
        { ...target, method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "content-length": Buffer.byteLength(text) } },
        (response) => {
          const chunks: Buffer[] = [];
          response.on("error", (error) => {
            unanswered();
            fail(new CaseChannelError(action, 0, error.message));
          });
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => {
            let value: Record<string, unknown> = {};
            try {
              const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) value = parsed as Record<string, unknown>;
            } catch {
              // Reported below by status.
            }
            if (response.statusCode === 200 && value.ok === true) {
              done(value);
            } else {
              // Only the parent's receipt that the action changed nothing settles a failed boot-changing action.
              if (value.changed !== false) unanswered();
              fail(new CaseChannelError(
                action, response.statusCode ?? 0,
                typeof value.error === "string" ? value.error : `answer ${response.statusCode}`,
                startupFailureCode(value.code),
                value.notOffered === true
              ));
            }
          });
        },
      );
      // A boot-changing action with no answer, or a failed one the parent does not say changed nothing: whether the boot
      // changed is unknown, so the epoch stays unresolved until a recovery adopts and verifies the boot.
      const unanswered = () => {
        if (active && lifecycleMutation(action)) abandonedCalls.add(active.id);
      };
      sent.on("error", (error) => {
        unanswered();
        fail(new CaseChannelError(action, 0, error.message));
      });
      const abort = () => {
        unanswered();
        sent.destroy(new Error("case-channel action cancelled"));
      };
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
      sent.once("close", () => signal?.removeEventListener("abort", abort));
      sent.end(text);
    });
  return {
    unresolvedFor: (id) => abandonedCalls.has(id),
    recoverExpired: async (id, deadlineAt, repair) => {
      // Preserve the original signal even if the request never reaches the parent or its reply is lost.
      if ([...bootTransitions.values()].includes(id)) abandonedCalls.add(id);
      const unadopted = repair?.force === true || abandonedCalls.has(id);
      const budget = recoveryTimeLeft(deadlineAt);
      const expiresAt = Date.now() + budget;
      let stage: CaseRecoveryError["stage"] = "transport";
      await withRecoveryBudget(async (signal) => {
        const result = await restoreStage("handoff", () =>
          call("recover-expired", { expiredEpoch: id, deadlineAt, unadopted }, signal)
        ).catch((error: unknown) => {
          if (error instanceof CaseChannelError && error.publicCode === "restart-not-ready") {
            throw new CaseRecoveryError("restart", "not ready", { cause: error });
          }
          if (error instanceof CaseChannelError && error.status >= 400) {
            throw new CaseRecoveryError("restart", "failed", {
              cause: error, status: error.status,
              ...(error.publicCode && { named: STARTUP_FAILURE_TEXT[error.publicCode] }),
            });
          }
          throw new CaseRecoveryError("transport", "failed", { cause: error });
        });
        signal.throwIfAborted();
        const seen = unverifiedRecoveries.get(id);
        const generation = result.generation;
        if (result.expiredEpoch !== id) throw new CaseRecoveryError("transport", "invalid receipt");
        if (generation === null && seen === undefined && !unadopted) return;
        if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation <= 0 ||
          (seen !== undefined && generation < seen)) {
          throw new CaseRecoveryError("transport", "invalid receipt");
        }
        unverifiedRecoveries.set(id, generation);
        stage = "adopt";
        await Promise.allSettled([...bootTransitions.keys()]);
        signal.throwIfAborted();
        await caseEpoch.run({ id: `recovery-${id}`, signal, deadlineAt: expiresAt }, async () => {
          await booted();
          signal.throwIfAborted();
          // Case-local history recovery must precede the fresh owner proof; the product can legitimately
          // refuse minting until its own history is current. Never repair an unmarked case this way.
          if (repair) {
            stage = "history re-establish";
            await restoreStage("history-repair", repair.beforeOwnerProof);
          }
          signal.throwIfAborted();
          stage = "owner verification";
          let ownerProved = false;
          for (const [verify, providesProof] of recoveryListeners) {
            try {
              const accepted = await restoreStage("owner-proof", verify);
              ownerProved ||= providesProof && accepted === true;
            } catch (error) {
              if (error instanceof BootCredentialAdoptionError || error instanceof CaseRecoveryError) throw error;
              if (error instanceof Error && error.cause instanceof CaseRecoveryError) throw error.cause;
              // biome-ignore lint/style/useErrorCause: the cause is passed in the third (options) argument.
              throw new CaseRecoveryError("owner verification", "failed", { cause: error });
            }
            signal.throwIfAborted();
          }
          if (repair && !ownerProved) throw new CaseRecoveryError("owner verification", "unavailable");
        });
        signal.throwIfAborted();
        unverifiedRecoveries.delete(id);
        abandonedCalls.delete(id);
      }, budget, () => stage);
    },
    abilities: async () => {
      const said = await call("abilities");
      const on = (name: keyof CaseChannelAbilities) => said[name] === true;
      return { crash: on("crash"), startAgain: on("startAgain"), stopProduct: on("stopProduct"), state: on("state"), clock: on("clock"), lifetimes: on("lifetimes"), secondInstance: on("secondInstance"), fault: on("fault") };
    },
    crash: async (scope) => ({ killed: Number((await call("crash", scope === undefined ? {} : { scope })).killed) }),
    prepareServingCrash: async () => void (await call("prepare-serving-crash")),
    localAuthorizationListener: async (origin) => {
      const { witness } = await call("local-authorization-listener", { origin });
      return typeof witness === "string" && witness !== "" ? witness : undefined;
    },
    startAgain: async (configuration) => {
      await restoreStage("start", () => call("start-again", configuration === undefined ? {} : { configuration }));
      await booted();
    },
    startAgainMayRefuse: async (configuration) => {
      const said = await restoreStage("start", () => call("start-again", { mayRefuse: true, ...(configuration === undefined ? {} : { configuration }) }));
      if (said.started === false) return { started: false as const, diagnostic: String(said.diagnostic ?? "") };
      await booted();
      return { started: true as const };
    },
    stopProduct: async () => ({ clean: (await call("stop")).clean === true }),
    saveState: async () => String((await restoreStage("snapshot", () => call("save-state"))).handle),
    restoreState: async (handle) => {
      await restoreStage("restore", () => call("restore-state", { handle }));
    },
    searchState: async (values) => {
      const said = await call("search-state", { values });
      return { files: Number(said.files), found: Array.isArray(said.found) ? said.found.map((entry) => entry === true) : [] };
    },
    operatorEvents: async () => String((await call("operator-events")).text),
    storedFault: async (change, grantId, selector) => {
      const said = await call("fault", { change, grant: grantId, ...(selector === undefined ? {} : { selector }) }).catch(faultStop(change));
      await booted();
      try {
        const read = JSON.parse(String(said.stdout ?? "")) as { before?: unknown; after?: unknown };
        return read !== null && typeof read === "object" ? { before: read.before, after: read.after } : {};
      } catch {
        return {};
      }
    },
    moveClock: async (move) => {
      await call("clock", { ...move });
      caseEpoch.getStore()?.signal.throwIfAborted();
      recordClockMove(move);
      await booted();
    },
    settleClock: async () => {
      await call("clock", { settle: true });
      caseEpoch.getStore()?.signal.throwIfAborted();
      resetProductClock();
      await booted();
    },
    fault: async (name, argument) => {
      const said = await call("fault", { name, ...(argument !== undefined && { argument }) }).catch(faultStop(name));
      if (said.credentialsChanged === true) await booted();
      return String(said.stdout ?? "");
    },
    secondInstance: async (options = {}) => {
      const made = await call("second-instance", { ...options });
      const id = String(made.id);
      const context = JSON.parse(readFileSync(String(made.contextFile), "utf8")) as { values?: Record<string, unknown> };
      const values = Object.fromEntries(Object.entries(context.values ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      return {
        id,
        health: String(made.health),
        instance: Number(made.instance),
        values,
        stop: async () => ({ clean: (await call("second-instance-stop", { id })).clean === true }),
      };
    },
  };
}

function urlParts(address: string): { readonly host: string; readonly port: number } {
  const url = new URL(address);
  return { host: url.hostname, port: Number(url.port) };
}
