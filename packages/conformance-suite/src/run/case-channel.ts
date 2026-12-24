// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The case channel: how a case, running in the executor's child process, asks the run command to act on the product.
// The run command owns the product's processes (lifecycle.ts); a case only asks. Every action is performed here, in the
// run's own process, through the `ExecContext` the run built, and every result the channel reports is one this side
// observed itself: after a crash or a stop the health address must not answer, after a start it must, and a clock move is
// read back from the product's HTTP `Date` header by the run's own `clock` (lifecycle.ts). Nothing the kit says is taken
// as a result. A clock move the product did not make refuses the run, as it does when the run itself moves the clock.
//
// Transport: HTTP on a Unix socket in the executor's private folder (0700), each request carrying the run token as a
// bearer credential. One action at a time. The protocol is in docs/run-command.md, "The case channel".

import { randomBytes, timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { CaseChannelAbilities } from "../harness/case-channel-client.ts";
import { STORED_CHANGES } from "../harness/case-channel-client.ts";
import { caseLifecycleFence, lifecycleMutation, recoveryTimeLeft, withRecoveryBudget } from "../harness/case-lifecycle-fence.ts";
import { RunStartupError, type StartupFailureCode } from "../harness/startup-failure.ts";
import type { ExecContext, InstanceView } from "./executor.ts";

/** The variable the executor's child reads the channel's address from. */
export { CASE_CHANNEL_VARIABLE } from "../harness/case-channel-client.ts";
const PROBE_MS = 1500;
/** Section 4.12: the faults and what state the instance is in when the run calls them. */
const STOPPED_FAULTS: ReadonlySet<string> = new Set(["history-loss", "database-copy", "database-restore", "wall-clock-offset", "store-version-unsupported", "store-shape-malformed", "store-emptied", "store-binding-absent"]);
const RUNNING_FAULTS: ReadonlySet<string> = new Set(["operator-receipt", "record-store-fault", "record-store-repair", "history-store-fault", "history-store-repair", "child-write-arm", "child-write-observe", "pending-action-write-arm", "pending-action-write-observe", "evidence-write-arm", "evidence-write-release", "serving-instance", "outbound-mark", "outbound-since", "outbound-open", "stream-completeness", "stream-complete"]);
const ANY_STATE_FAULTS: ReadonlySet<string> = new Set(["declaration-fetch", "history-devices"]);
const MAX_BODY = 64 * 1024;
const MAX_SEARCH_VALUES = 64;
const MAX_SEARCH_LENGTH = 512;

/** Every regular file under a folder, links not followed. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : entry.isFile() ? [path] : [];
  });
}
const UNIX_PATH_MAX = 100;

/** What the run offers a case. Read by the child before it builds a member, so a missing verb stays a missing input. */
export type ChannelAbilities = CaseChannelAbilities;

/** The parts of the run's context the channel acts through. */
export type ChannelContext = Pick<
  ExecContext,
  "clock" | "crash" | "endSecond" | "instance" | "parameters" | "restoreState" | "saveState" | "startAgain" | "startAgainMayRefuse" | "startSecond" | "stopProduct" | "token"
> &
  Partial<Pick<ExecContext, "fault" | "prepareServingCrash" | "localAuthorizationListener">>;

export interface CaseChannel {
  /** `unix:<path>` or `http://127.0.0.1:<port>`: the value of {@link CASE_CHANNEL_VARIABLE}. */
  readonly address: string;
  readonly close: () => Promise<void>;
  /** Set when a case asked for a clock move the product did not make: the run is refused, as section 4.8 says. */
  readonly refusal: () => string | undefined;
}

class ChannelError extends Error {
  readonly status: number;
  readonly publicCode: StartupFailureCode | undefined;
  /** The kit's launcher does not offer the action at all: nothing about the product was tried. */
  readonly notOffered: boolean;
  constructor(status: number, message: string, options?: ErrorOptions & { readonly notOffered?: boolean; readonly publicCode?: StartupFailureCode }) {
    super(message, options);
    this.status = status;
    this.notOffered = options?.notOffered === true;
    this.publicCode = options?.publicCode;
  }
}

/** A run control that refused: 409 with the run's own words, keeping the refusal as the cause. */
const refusedBy = (error: unknown): ChannelError => new ChannelError(409, (error as Error).message, { cause: error });

/** Does anything answer HTTP at `url` now? A refused or timed-out connection is no. */
export async function answers(url: string): Promise<{ readonly up: boolean; readonly date?: number }> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(PROBE_MS) });
    await response.arrayBuffer().catch(() => undefined);
    const header = response.headers.get("date");
    const date = header ? Date.parse(header) : Number.NaN;
    return Number.isFinite(date) ? { up: true, date } : { up: true };
  } catch {
    return { up: false };
  }
}

/** How near this machine's clock the product's counts as set right: the tolerance of a clock move (section 4.8). */
const SETTLED_SECONDS = 2;

/** A gateway's own word that nothing serves behind it. */
const GATEWAY_DOWN = new Set([502, 503, 504]);

/** Whether the authorization server's address still gets an answer, once the serving process was killed. */
async function authorizationServerStillServes(view: InstanceView): Promise<boolean> {
  const address = view.values?.as;
  if (typeof address !== "string" || !URL.canParse(address)) return false;
  try {
    const response = await fetch(address, { redirect: "manual", signal: AbortSignal.timeout(PROBE_MS) });
    await response.body?.cancel().catch(() => undefined);
    return !GATEWAY_DOWN.has(response.status);
  } catch {
    return false;
  }
}

export function channelAbilities(context: ChannelContext): ChannelAbilities {
  const version3 = context.instance().operatorEvents !== undefined;
  return {
    crash: true,
    startAgain: true,
    stopProduct: version3,
    state: true,
    clock: version3 && (context.parameters.launcher?.verbs.includes("clock") ?? false),
    lifetimes: !version3 || (((context.parameters as { configurations?: { builds?: readonly string[] } }).configurations?.builds ?? []).includes("lifetimes")),
    secondInstance: version3,
    fault: version3 && context.fault !== undefined && (context.parameters.launcher?.verbs.includes("fault") ?? false),
  };
}

/** Open the channel for one executor child. `dir` is a private folder of this run; the socket is made there. */
/** How long close waits for one second instance to end; one stuck instance must not hold the others. */
const SECOND_END_BUDGET_MS = 10_000;

export async function openCaseChannel(context: ChannelContext, dir: string, closeBudgetMs = 2_000): Promise<CaseChannel> {
  const saved = new Map<string, string>();
  const seconds = new Map<string, InstanceView>();
  let refusal: string | undefined;
  /** True only between a clean stop and the next start or crash: when the operator events file is complete. */
  let stoppedClean = false;
  const fence = caseLifecycleFence();
  let made = 0;

  const expectDown = async (what: string) => {
    const { health } = context.instance();
    if ((await answers(health)).up) {
      throw new ChannelError(409, `${what}, but the product's health address ${health} still answers: the server is up`);
    }
  };
  const expectUp = async (what: string, health = context.instance().health) => {
    if (!(await answers(health)).up) {
      throw new ChannelError(409, `${what}, but the product's health address ${health} does not answer`);
    }
  };

  const recover = async (signal: AbortSignal) => {
    // The runner, not the abandoned client, owns stop/start and the private context commit.
    const current = context.instance();
    stoppedClean = false;
    await context.crash();
    await expectDown("the suite cleared the expired case's product");
    signal.throwIfAborted();
    await context.startAgain();
    signal.throwIfAborted();
    const view = context.instance();
    if (view.contextFile !== current.contextFile) throw new ChannelError(409, "recovery changed the shared context path");
    // Health answering is the verification; the HTTP Date header is not. A hosted product may serve health
    // through a proxy that strips or skews Date, and a moved product clock is restored separately, so requiring
    // Date within 5 s failed recovery behind a product that was up and errored every later case. Poll briefly:
    // a hosted health address may lag the launcher's start-again answer.
    const readyBy = Date.now() + 5_000;
    for (;;) {
      signal.throwIfAborted();
      if ((await answers(view.health)).up) break;
      if (Date.now() >= readyBy) {
        throw new ChannelError(409, "the recovered product did not become ready", { publicCode: "restart-not-ready" });
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  };


  const actions: Record<string, (body: Record<string, unknown>) => Promise<Record<string, unknown>>> = {
    abilities: async () => ({ ...channelAbilities(context) }),
    "local-authorization-listener": async (body) => {
      if (typeof body.origin !== "string") return {};
      const witness = context.localAuthorizationListener?.(body.origin);
      return witness === undefined ? {} : { witness };
    },
    "prepare-serving-crash": async () => {
      await expectUp("the suite was asked to prepare a crash of the serving process");
      context.prepareServingCrash?.();
      return {};
    },
    crash: async (body) => {
      if (body.scope !== undefined && body.scope !== "serving") {
        throw new ChannelError(400, "crash takes no scope, or the scope serving");
      }
      stoppedClean = false;
      let killed = await context.crash(body.scope as "serving" | undefined);
      // A server something else started again at once: the whole product is killed, as without a scope.
      // So is one whose authorization server is another process than the one that answers at the health address.
      if (body.scope === "serving" && ((await answers(context.instance().health)).up || (await authorizationServerStillServes(context.instance())))) {
        killed += await context.crash();
      }
      await expectDown(`the suite crashed the product (${killed} process(es) killed)`);
      return { killed };
    },
    "start-again": async (body) => {
      const configuration = body.configuration;
      if (configuration !== undefined && (configuration === null || typeof configuration !== "object" || Array.isArray(configuration))) {
        throw new ChannelError(400, "configuration is a JSON object");
      }
      stoppedClean = false;
      if (body.mayRefuse === true) {
        if (!context.startAgainMayRefuse) throw new ChannelError(409, "this run cannot start a product that may refuse");
        const answer = await context.startAgainMayRefuse(configuration as Readonly<Record<string, unknown>> | undefined);
        if (!answer.started) return { started: false, diagnostic: answer.diagnostic };
        await expectUp("the suite started the product again");
        return { started: true };
      }
      await context.startAgain(configuration as Readonly<Record<string, unknown>> | undefined);
      await expectUp("the suite started the product again");
      return {};
    },
    stop: async () => {
      const { clean } = await context.stopProduct();
      await expectDown("the suite stopped the product");
      stoppedClean = clean;
      return { clean };
    },
    "save-state": async () => {
      await expectDown("the suite was asked to copy the state folder");
      made += 1;
      const handle = `state-${made}`;
      saved.set(handle, context.saveState());
      return { handle };
    },
    "restore-state": async (body) => {
      const from = typeof body.handle === "string" ? saved.get(body.handle) : undefined;
      if (!from) {
        throw new ChannelError(400, "restore-state takes a handle save-state returned in this run");
      }
      await expectDown("the suite was asked to restore the state folder");
      context.restoreState(from);
      return {};
    },
    "search-state": async (body) => {
      // Read only: whether each value occurs in any file of the instance's state folder. Counts and booleans come back, never bytes.
      const values = body.values;
      if (!Array.isArray(values) || values.length === 0 || values.length > MAX_SEARCH_VALUES || !values.every((value) => typeof value === "string" && value.length > 0 && value.length <= MAX_SEARCH_LENGTH)) {
        throw new ChannelError(400, `search-state takes 1 to ${MAX_SEARCH_VALUES} non-empty strings of at most ${MAX_SEARCH_LENGTH} characters`);
      }
      const files = filesUnder(context.instance().stateDir);
      const found = values.map(() => false);
      for (const file of files) {
        const bytes = readFileSync(file);
        values.forEach((value, index) => {
          if (!found[index] && bytes.includes(value as string)) {
            found[index] = true;
          }
        });
      }
      return { files: files.length, found };
    },
    "operator-events": async () => {
      const file = context.instance().operatorEvents;
      if (!file) {
        throw new ChannelError(409, "the operator events file is a version 3 kit's (departure A22); this run has none");
      }
      if (!stoppedClean) {
        throw new ChannelError(409, "the operator events file is read only after a clean stop of the product (departure A22)");
      }
      return { text: readFileSync(file, "utf8") };
    },
    clock: async (body) => {
      const before = await answers(context.instance().health);
      if (body.settle === true) {
        // A case that moved the clock is over. How far the product still is from this machine is read, not assumed: a start
        // the case made since may have ended the move already.
        if (!before.up) throw new ChannelError(409, "the product is not running, so its clock cannot be read; start it first");
        if (before.date === undefined) throw new ChannelError(409, "the product's answer carries no HTTP Date header, so its clock cannot be read");
        // The header drops the part of the second.
        const ahead = Math.round((before.date + 500 - Date.now()) / 1000);
        if (Math.abs(ahead) <= SETTLED_SECONDS) return {};
        body = ahead > 0 ? { setBack: ahead } : { advance: -ahead };
      }
      const advance = body.advance;
      const setBack = body.setBack;
      const amount = advance ?? setBack;
      if ((advance === undefined) === (setBack === undefined) || !(Number.isInteger(amount) && (amount as number) > 0)) {
        throw new ChannelError(400, "clock takes one of advance or setBack, a whole number of seconds above 0");
      }
      let moved: "moved" | "not-offered";
      try {
        moved = await context.clock(advance === undefined ? "set-back" : "advance", amount as number);
      } catch (error) {
        // Nothing ran before the move and nothing runs after it: no later check can read a wrong clock, so only this case
        // stops. A product that runs after a refused move refuses the run (section 4.8), and so does one the move took down.
        if (before.up || (await answers(context.instance().health)).up) refusal ??= (error as Error).message;
        throw refusedBy(error);
      }
      if (moved === "not-offered") {
        throw new ChannelError(409, "the launcher offers no `clock` verb");
      }
      return {};
    },
    fault: async (body) => {
      const change = body.change;
      if (change !== undefined) {
        // A change to the stored record of one grant, made while the instance is up (section 6.4, `fault --change`).
        const grant = body.grant;
        const selector = body.selector;
        if (typeof change !== "string" || !STORED_CHANGES.has(change) || typeof grant !== "string" || grant === "" || (selector !== undefined && typeof selector !== "string")) {
          throw new ChannelError(400, `fault takes a change from the closed list (${[...STORED_CHANGES].join(", ")}), a grant id, and optionally a selector`);
        }
        if (!context.fault) {
          throw new ChannelError(409, "this run has no launcher `fault` verb");
        }
        const done = await context.fault(["--change", change, "--grant", grant, ...(selector === undefined ? [] : ["--selector", selector])]);
        if (done.outcome === "not-offered") {
          throw new ChannelError(409, `the launcher offers no stored-state fault ${change} (no \`fault\` verb, or it exited 3)`, { notOffered: true });
        }
        if (done.outcome === "failed") {
          throw new ChannelError(409, done.message ?? "the launcher's `fault` failed");
        }
        await expectUp("the launcher made a stored-state fault and brought the product back");
        return { stdout: done.stdout };
      }
      const name = body.name;
      const argument = body.argument;
      if (typeof name !== "string" || !/^[a-z][a-z-]{0,40}$/u.test(name) || (argument !== undefined && typeof argument !== "string")) {
        throw new ChannelError(400, "fault takes a name (lower case and hyphens) and optionally an argument string");
      }
      // Section 4.12: a fault on stored state is made on a stopped instance; a fault that reads or arms is made on a running one.
      if (STOPPED_FAULTS.has(name)) {
        await expectDown(`the suite was asked for the stored-state fault ${name}`);
      } else if (RUNNING_FAULTS.has(name)) {
        await expectUp(`the suite was asked for the live fault ${name}`);
      } else if (!ANY_STATE_FAULTS.has(name)) {
        throw new ChannelError(400, `fault ${name} is not in the closed list of section 4.12`);
      }
      const bootRevision = context.instance().bootRevision;
      const made = await context.fault?.([name, ...(argument === undefined ? [] : ["--arg", argument])]);
      if (made === undefined || made.outcome === "not-offered") {
        throw new ChannelError(409, `the launcher offers no fault ${name}`, { notOffered: true });
      }
      if (made.outcome === "failed") {
        throw new ChannelError(409, made.message ?? `the launcher's fault ${name} failed`);
      }
      return { stdout: made.stdout, credentialsChanged: context.instance().bootRevision !== bootRevision };
    },
    "second-instance": async (body) => {
      const restoreFrom = body.restoreFrom === undefined ? undefined : typeof body.restoreFrom === "string" ? saved.get(body.restoreFrom) : undefined;
      if (body.restoreFrom !== undefined && !restoreFrom) {
        throw new ChannelError(400, "restoreFrom takes a handle save-state returned in this run");
      }
      const configuration = body.configuration as Readonly<Record<string, unknown>> | undefined;
      const view = await context.startSecond({ ...(configuration && { configuration }), ...(restoreFrom && { restoreFrom }) });
      await expectUp("the suite started the second instance", view.health);
      const id = `instance-${view.n}`;
      seconds.set(id, view);
      // Addresses and credentials are read from the instance's private context file, never sent over the channel.
      return { id, contextFile: view.contextFile, health: view.health, instance: view.n };
    },
    "second-instance-stop": async (body) => {
      const view = typeof body.id === "string" ? seconds.get(body.id) : undefined;
      if (!view) {
        throw new ChannelError(400, "second-instance-stop takes an id second-instance returned in this run");
      }
      seconds.delete(body.id as string);
      const { clean } = await context.endSecond(view);
      if ((await answers(view.health)).up) {
        throw new ChannelError(409, `the suite stopped the second instance, but its health address ${view.health} still answers`);
      }
      return { clean };
    },
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const reply = (status: number, value: Record<string, unknown>) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (!authorized(request.headers.authorization, context.token)) {
      reply(401, { error: "the case channel takes the run token as a bearer credential" });
      return;
    }
    const name = (request.url ?? "/").replace(/^\//u, "");
    const recovery = name === "recover-expired";
    const action = Object.hasOwn(actions, name) ? actions[name] : undefined;
    if ((!action && !recovery) || request.method !== "POST") {
      reply(404, { error: "unknown case-channel action or method" });
      return;
    }
    let body: Record<string, unknown>;
    try {
      body = await readBody(request);
    } catch (error) {
      reply(400, { error: (error as Error).message });
      return;
    }
    // Whether the action began. A refusal before it began (the fence, or a 400 that checks only the request) changed
    // nothing, and the reply says so; any other failure of a boot-changing action leaves the boot unknown.
    let started = false;
    try {
      if (recovery) {
        if (typeof body.expiredEpoch !== "string" || !/^[a-f0-9-]{36}$/u.test(body.expiredEpoch)) {
          throw new ChannelError(400, "recovery requires a valid expired epoch");
        }
        // Revoke before joining: a queued action cannot begin while recovery waits.
        const deadlineAt = typeof body.deadlineAt === "number" && Number.isFinite(body.deadlineAt) ? body.deadlineAt : undefined;
        const receipt = await withRecoveryBudget(
          (signal) => fence.recover(body.expiredEpoch as string, signal, recover, body.unadopted === true),
          recoveryTimeLeft(deadlineAt),
        );
        reply(200, { ok: true, ...receipt });
      } else {
        const value = await fence.enqueue(typeof body.caseEpoch === "string" ? body.caseEpoch : undefined,
          () => {
            started = true;
            return action!(body);
          }, lifecycleMutation(name));
        reply(200, { ok: true, ...value });
      }
    } catch (error) {
      const unchanged = !started || (error instanceof ChannelError && error.status === 400);
      const publicCode = error instanceof ChannelError ? error.publicCode : error instanceof RunStartupError ? error.code : undefined;
      reply(error instanceof ChannelError ? error.status : 500, {
        error: (error as Error).message,
        ...(publicCode && { code: publicCode }),
        ...(error instanceof ChannelError && error.notOffered && { notOffered: true }),
        ...(unchanged && { changed: false }),
      });
    }
  };

  const server = createServer((request, response) => {
    void handle(request, response);
  });
  // A name of its own: one executor may open more than one channel in the same folder.
  const socket = join(dir, `case-channel-${randomBytes(6).toString("hex")}.sock`);
  const address = socket.length <= UNIX_PATH_MAX ? await listen(server, socket).then(() => `unix:${socket}`) : await listenLoopback(server);
  return {
    address,
    refusal: () => refusal,
    close: async () => {
      fence.close();
      const closed = new Promise<void>((done) => server.close(() => done()));
      // Native lifecycle methods have no abort parameter: a drain past its budget is left to the run's fence and reaper.
      await withRecoveryBudget(() => fence.drain(), closeBudgetMs).catch(() => undefined);
      // Second instances are ended whatever the drain did, each under its own budget. A handle leaves the map only when
      // its end settles, so one that outlives its budget stays here for a later close to end.
      await Promise.all([...seconds].map(([id, view]) => {
        const ended = context.endSecond(view).then(() => undefined, () => undefined).finally(() => seconds.delete(id));
        return withRecoveryBudget(() => ended, SECOND_END_BUDGET_MS).catch(() => undefined);
      }));
      server.closeAllConnections();
      await withRecoveryBudget(() => closed, closeBudgetMs).catch(() => undefined);
    },
  };
}

function authorized(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header ?? "");
  const wanted = Buffer.from(`Bearer ${token}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) {
      throw new Error("the request body is too large");
    }
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text === "") {
    return {};
  }
  const value: unknown = JSON.parse(text);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("the request body is one JSON object");
  }
  return value as Record<string, unknown>;
}

const listen = (server: Server, path: string) =>
  new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(path, () => done());
  });

const listenLoopback = (server: Server) =>
  new Promise<string>((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const at = server.address();
      done(typeof at === "object" && at ? `http://127.0.0.1:${at.port}` : "");
    });
  });
