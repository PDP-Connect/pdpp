// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { fork, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createOperatorLog, type OperatorLog } from "./vana-ps-operator-log.ts";
import { startRecordingProxy, type RecordingProxy } from "./vana-ps-recording-proxy.ts";

interface Ready {
  readonly baseUrl: string;
  readonly ownerBootstrapToken: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly sourceId: string;
}

export interface ClockBootConfig {
  readonly grantLifetimeSeconds?: number;
  /**
   * Boot this server with its wall clock this many seconds behind the machine's (a negative number). The server
   * process only: the shim below is loaded into that one process, so the kit, the proxy and every other process on the
   * machine keep the real time, and nothing in the product knows about it. Applies to this boot only.
   */
  readonly wallClockOffsetSeconds?: number;
}

/**
 * The libfaketime shim (Debian/Ubuntu package `faketime`). It is loaded into the disposable server's process with
 * LD_PRELOAD, so the time that process reads is moved from outside the product. Absent on a machine without the
 * package; then the kit offers no clock control and a case that needs one is not run.
 */
export const FAKETIME_LIBRARY = "/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1";

/** Settings of the whole launch: they apply to every boot of the fixture, including each restart. */
export interface ClockLaunchConfig {
  /**
   * The operator credential the server is configured with, so its declaration route (POST /pdpp/declarations) is
   * mounted. Without it the route is not offered, as on any server booted without an operator credential.
   */
  readonly operatorToken?: string;
  /**
   * The owner wallet key the run already holds. The server takes its owner from this wallet, so a front that signs
   * for the run's owner (Vana Account's page) signs for the fixture's owner too. Without it the launcher makes a key.
   */
  readonly ownerKey?: string;
  /** The server's metadata names Vana Account's authorize page and pushed-request endpoint, as the measured server's does. */
  readonly accountEntry?: boolean;
  /**
   * Requested lifetime in seconds, passed only to this disposable boot. This request is not evidence that the
   * product configuration carries it through: the lifecycle fixture requires observed issuance before reporting it.
   */
  readonly accessTokenSeconds?: number;
  /**
   * The server's per-grant read budget for this boot only (`pdpp.recordReadRate`): requests allowed at once, and
   * credited each second. The product's default is 1000 and 100.
   */
  readonly recordReadRate?: { readonly burstRequests: number; readonly requestsPerSecond: number };
  /**
   * The hosts this boot admits URL-hosted client identities from (the server's `pdpp.urlHostedClientHosts`, its local
   * admission policy). Any other host is denied by policy before a document is fetched.
   */
  readonly urlHostedClientHosts?: readonly string[];
  /**
   * The secret of the confidential client this launch registers beside its public ones, through the server's own
   * client registry (`pdpp.clients[].clientSecret`, scripts/vana-target.sh). It is made by the caller for this
   * throwaway server, passed to the server's environment only, and never written to a report or log.
   */
  readonly confidentialClientSecret?: string;
  /**
   * Run the server under `strace -f -e trace=connect`, from outside the process, so every outbound connection it
   * opens is recorded. The trace is read through `outbound`; it is the evidence that a deployment resolves tokens
   * in its own process instead of asking an authorization server.
   */
  readonly traceConnects?: boolean;
}

export interface VanaClockProcess extends Ready {
  /** The proxy in front of the server. `baseUrl` is its origin, which is also the origin the server publishes. */
  readonly proxy: RecordingProxy;
  /** Operator lifetime for the current boot, or undefined when it uses the launcher default. */
  readonly grantLifetimeSeconds?: number | undefined;
  /** Present when launched with `traceConnects`: the outbound connections the server process opened, seen from outside it. */
  readonly outbound?: OutboundTrace;
  /** What the server process has written to its standard output and error since the launch, across restarts. */
  readonly operatorLog: OperatorLog;
  now(): number;
  close(): Promise<void>;
  /** The operating-system process id of the server now running, or undefined while none runs. It changes at every restart. */
  readonly pid: number | undefined;
  /** The data directory the server runs on. It is the launcher's own temporary directory, removed at close. */
  readonly stateDir: string;
  /**
   * Run `cleanup` first when the fixture closes, so an operator action that outlives a case (a mount on a file in the
   * data directory) is undone before the directory is removed. A failing cleanup does not stop the close.
   */
  onClose(cleanup: () => Promise<void>): void;
  /**
   * A real crash of the server process: SIGKILL, so it gets no chance to finish a write, flush or answer. Nothing is
   * restarted; the fixture stays open and `restart` brings the server back on the same state directory, which is the
   * operator's recovery after a crash.
   */
  crash(): Promise<void>;
  /**
   * Stop the server process and start it again on the same state directory, so it opens the store it wrote and
   * keeps nothing in memory. The address and owner stay the same; the boot credential is new, and is read from
   * `ownerBootstrapToken` afterwards.
   *
   * `whileStopped`, when given, runs once the process has ended and before the next one starts, with the state
   * directory. The test-only store hooks use it to copy or put back whole files while nothing has them open.
   * If it throws, the server stays stopped, the fixture closes to further use, and the error is rethrown.
   * Boot configuration applies only to this launch; an omitted config restores the launcher defaults.
   */
  restart(whileStopped?: (stateDir: string) => Promise<void>, config?: ClockBootConfig): Promise<void>;
  /**
   * `restart`, for a start the operator expects the product may refuse: `whileStopped` puts a fault in the data
   * directory, and the server is started on it. When the process ends before it is ready, `started` is false and the
   * fixture stays open with no server running (the next `restart` brings one up); any other failure closes the fixture
   * as `restart` does. `window` is the time span the start took, for reading the server's own log of it.
   */
  restartMayRefuse(
    whileStopped: (stateDir: string) => Promise<void>
  ): Promise<{ readonly started: boolean; readonly window: { readonly from: number; readonly to: number } }>;
}

interface ClockProcessIo {
  readonly temp: (prefix: string) => Promise<string>;
  readonly remove: (path: string) => Promise<void>;
  readonly launch: (bootPath: string, stateDir: string, origin: string, env: NodeJS.ProcessEnv, traceFile?: string) => ChildProcess;
  readonly startProxy: (upstream: () => string) => Promise<RecordingProxy>;
}

const io: ClockProcessIo = {
  temp: mkdtemp,
  remove: (path) => rm(path, { recursive: true, force: true }),
  startProxy: (upstream) => startRecordingProxy(upstream),
  launch: (bootPath, stateDir, origin, env, traceFile) =>
    traceFile
      ? // strace is the parent, so the kernel allows it to trace the server (ptrace_scope 1). The IPC channel is
        // an inherited descriptor, so the readiness receipt still arrives. `--kill-on-exit` ends the server with strace.
        spawn(
          "strace",
          ["-f", "-qq", "--kill-on-exit", "-e", "trace=connect", "-o", traceFile, process.execPath, "--import", "tsx", bootPath, stateDir, origin],
          { cwd: dirname(bootPath), env, stdio: ["ignore", "pipe", "pipe", "ipc"] }
        )
      : fork(bootPath, [stateDir, origin], {
          cwd: dirname(bootPath),
          env,
          execArgv: ["--import", "tsx"],
          // The server's own output is its operator log. The launcher reads it and keeps it in memory.
          stdio: ["ignore", "pipe", "pipe", "ipc"],
        }),
};

/** The server process ended before it was ready: it refused to start on what it found. */
class StartRefused extends Error {}

function readyMessage(value: unknown): Ready | undefined {
  if (typeof value !== "object" || value === null || !("ready" in value) || value.ready !== true) return;
  const ready = value as Partial<Ready>;
  const { baseUrl, ownerBootstrapToken, clientId, redirectUri, sourceId } = ready;
  if (
    typeof baseUrl !== "string" ||
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/u.test(baseUrl) ||
    Number(baseUrl.slice(baseUrl.lastIndexOf(":") + 1)) > 65535 ||
    typeof ownerBootstrapToken !== "string" || ownerBootstrapToken.length === 0 ||
    typeof clientId !== "string" ||
    typeof redirectUri !== "string" ||
    typeof sourceId !== "string"
  ) return;
  return { baseUrl, ownerBootstrapToken, clientId, redirectUri, sourceId };
}

function within<T>(result: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    void result.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

/** One outbound connection the traced server opened, as the kernel received it. */
export interface OutboundConnect {
  readonly family: "inet" | "inet6";
  readonly address: string;
  readonly port: number;
}

export interface OutboundTrace {
  /** A position in the trace; `since` returns what came after it. */
  mark(): Promise<number>;
  since(mark: number): Promise<readonly OutboundConnect[]>;
}

const CONNECT_LINE = /connect\(\d+, \{sa_family=AF_(INET6?), sin6?_port=htons\((\d+)\)[^}]*?(?:inet_addr\("([^"]+)"\)|inet_pton\(AF_INET6, "([^"]+)")/u;

/** Parse an `strace -e trace=connect` file into the internet connections it names; local-socket connects are not outbound. */
export function parseConnects(text: string): readonly OutboundConnect[] {
  const found: OutboundConnect[] = [];
  for (const line of text.split("\n")) {
    const hit = CONNECT_LINE.exec(line);
    if (hit) found.push({ family: hit[1] === "INET6" ? "inet6" : "inet", port: Number(hit[2]), address: hit[3] ?? hit[4] ?? "" });
  }
  return found;
}

function outboundOf(file: string): OutboundTrace {
  const read = async (): Promise<string> => readFile(file, "utf8").catch(() => "");
  return {
    mark: async () => (await read()).split("\n").length - 1,
    since: async (mark) => parseConnects((await read()).split("\n").slice(mark).join("\n")),
  };
}

/** Own a fresh real-clock fixture process. The boot path comes only from the launcher, never the target URL. */
export async function launchVanaClockProcess(
  bootPath: string,
  host: ClockProcessIo = io,
  launchConfig: ClockLaunchConfig = {},
): Promise<VanaClockProcess> {
  const state = await host.temp(join(tmpdir(), "pdpp-vana-clock-"));
  let stopped = false;
  let restarting = false;
  let child: ChildProcess | undefined;
  let proxy: RecordingProxy | undefined;
  let serverUrl = "";
  let childClosed: Promise<boolean> | undefined;
  let updates: Promise<void> = Promise.resolve();
  let cleanup: Promise<void> | undefined;
  let ready: Ready | undefined;
  let bootedGrantLifetimeSeconds: number | undefined;
  const cleanups: (() => Promise<void>)[] = [];
  const operatorLog = createOperatorLog();
  const traceFile = launchConfig.traceConnects ? join(state, "outbound-connects.trace") : undefined;

  const stopChild = async (message: string, grace: number): Promise<void> => {
    if (!(child && childClosed)) return;
    child.kill("SIGTERM");
    if (!(await within(childClosed, grace))) {
      child.kill("SIGKILL");
      if (!(await within(childClosed, 2000))) throw new Error(message);
    }
  };

  const close = (): Promise<void> => {
    stopped = true;
    cleanup ??= (async () => {
      await updates;
      for (const cleanup of cleanups.splice(0).reverse()) await cleanup().catch(() => undefined);
      try {
        await stopChild("The disposable clock server could not be stopped; its state was retained", 5000);
      } finally {
        await proxy?.close();
      }
      await host.remove(state);
    })();
    return cleanup;
  };

  /** Start the server on the state directory and wait for its readiness receipt. */
  const boot = async (config?: ClockBootConfig): Promise<Ready> => {
    // A fixture cannot inherit the main run's owner, operator, service or log configuration.
    const env: NodeJS.ProcessEnv = { HOME: state, PATH: process.env.PATH ?? "" };
    if (launchConfig.operatorToken) env.PDPP_CLOCK_OPERATOR_TOKEN = launchConfig.operatorToken;
    if (launchConfig.ownerKey) env.PDPP_CLOCK_OWNER_KEY = launchConfig.ownerKey;
    if (launchConfig.accountEntry) env.PDPP_CLOCK_ACCOUNT_ENTRY = "1";
    if (launchConfig.accessTokenSeconds !== undefined)
      env.PDPP_CLOCK_ACCESS_TOKEN_SECONDS = String(launchConfig.accessTokenSeconds);
    if (launchConfig.recordReadRate) {
      env.PDPP_CLOCK_RECORD_READ_BURST = String(launchConfig.recordReadRate.burstRequests);
      env.PDPP_CLOCK_RECORD_READ_PER_SECOND = String(launchConfig.recordReadRate.requestsPerSecond);
    }
    if (launchConfig.urlHostedClientHosts?.length)
      env.PDPP_CLOCK_URL_HOSTED_CLIENT_HOSTS = launchConfig.urlHostedClientHosts.join(",");
    if (launchConfig.confidentialClientSecret) env.PDPP_VANA_CONFIDENTIAL_CLIENT_SECRET = launchConfig.confidentialClientSecret;
    if (config?.grantLifetimeSeconds !== undefined)
      env.PDPP_CLOCK_GRANT_LIFETIME_SECONDS = String(config.grantLifetimeSeconds);
    if (config?.wallClockOffsetSeconds !== undefined) {
      // Wall time only: the process's monotonic clock keeps running, as after a real clock step.
      env.LD_PRELOAD = FAKETIME_LIBRARY;
      env.FAKETIME = `${config.wallClockOffsetSeconds}s`;
      env.FAKETIME_DONT_FAKE_MONOTONIC = "1";
    }
    const launchedAt = Date.now();
    const proc = host.launch(bootPath, state, proxy!.url, env, traceFile);
    // Drain both streams for the life of the process: an unread pipe would stop the server once it filled.
    for (const stream of [proc.stdout, proc.stderr]) {
      stream?.setEncoding?.("utf8");
      stream?.on?.("data", (text: string) => operatorLog.push(text));
    }
    child = proc;
    childClosed = new Promise((resolve) => proc.once("close", () => {
      // A stop the restart asked for is not the end of the fixture.
      if (!restarting) stopped = true;
      resolve(true);
    }));
    const received = await within(
      new Promise<Ready>((resolve, reject) => {
        proc.once("error", reject);
        proc.once("close", (code, signal) => {
          // The exit status and the end of what the server wrote say why it did not start; the operator reads them.
          const said = operatorLog.between(launchedAt, Date.now()).slice(-4000);
          reject(new StartRefused(
            `The disposable clock server exited before it was ready (exit ${code ?? "none"}, signal ${signal ?? "none"})` +
              (said ? `; its last output:\n${said}` : "; it wrote nothing")
          ));
        });
        proc.once("message", (message) => {
          const receipt = readyMessage(message);
          if (!receipt) reject(new Error("The disposable clock server did not provide a loopback readiness receipt"));
          else resolve(receipt);
        });
      }),
      30_000,
    );
    if (!received) throw new Error("The disposable clock server did not become ready");
    // The proxy forwards to the server's own address, which a restart must keep.
    serverUrl = received.baseUrl;
    return received;
  };

  /** Stop, let `whileStopped` change the data directory, start. A start the product refuses is returned when allowed. */
  const restartStep = (
    whileStopped: ((stateDir: string) => Promise<void>) | undefined,
    config: ClockBootConfig | undefined,
    mayRefuse: boolean
  ): Promise<{ readonly started: boolean; readonly window: { readonly from: number; readonly to: number } }> => {
    const grantLifetimeSeconds = config?.grantLifetimeSeconds;
    const from = Date.now();
    const step = updates.then(async () => {
      if (stopped) throw new Error("The disposable clock server is closed");
      const before = ready!;
      restarting = true;
      try {
        // A real stop: the process ends, so nothing it held in memory survives, and the new process
        // opens the same store from its existing state directory.
        // Nothing the stopping process answers, and no request it was sent, may be credited to the new one:
        // the proxy names no upstream until the new boot is ready and drops what arrived before the cut.
        serverUrl = "";
        proxy!.cutOver();
        await stopChild("The disposable clock server could not be stopped for a restart", 10_000);
        child = undefined;
        childClosed = undefined;
        // A failed copy leaves no upstream and reaches the same closed-state guard as a failed boot.
        if (whileStopped) await whileStopped(state);
        ready = await boot({
          ...(grantLifetimeSeconds !== undefined && { grantLifetimeSeconds }),
          ...(config?.wallClockOffsetSeconds !== undefined && { wallClockOffsetSeconds: config.wallClockOffsetSeconds }),
        });
      } catch (error) {
        // A refused start leaves the fixture open with nothing running; the next restart starts a server.
        if (mayRefuse && error instanceof StartRefused) return { started: false, window: { from, to: Date.now() } };
        stopped = true;
        throw error;
      } finally {
        restarting = false;
      }
      if (ready.baseUrl !== before.baseUrl || ready.clientId !== before.clientId || ready.sourceId !== before.sourceId || ready.redirectUri !== before.redirectUri) {
        stopped = true;
        throw new Error("The restarted disposable clock server did not keep its address and identity");
      }
      bootedGrantLifetimeSeconds = grantLifetimeSeconds;
      return { started: true, window: { from, to: Date.now() } };
    });
    updates = step.then(() => undefined, () => undefined);
    return step;
  };

  try {
    // The proxy is up before the server boots, so the origin the server publishes is the proxy's.
    proxy = await host.startProxy(() => serverUrl);
    const front = proxy;
    ready = await boot();
    return {
      baseUrl: front.url,
      proxy: front,
      get ownerBootstrapToken() { return ready!.ownerBootstrapToken; },
      get clientId() { return ready!.clientId; },
      get redirectUri() { return ready!.redirectUri; },
      get sourceId() { return ready!.sourceId; },
      get grantLifetimeSeconds() { return bootedGrantLifetimeSeconds; },
      operatorLog,
      ...(traceFile ? { outbound: outboundOf(traceFile) } : {}),
      now: Date.now,
      get pid() { return child?.pid; },
      stateDir: state,
      onClose: (cleanup) => { cleanups.push(cleanup); },
      crash: () => {
        const step = updates.then(async () => {
          if (stopped) throw new Error("The disposable clock server is closed");
          if (!(child && childClosed)) throw new Error("The disposable clock server is not running");
          restarting = true;
          try {
            // Nothing the dying process says, and no request it was sent, is credited to the next one. The kill comes
            // first: cutting the proxy's connections before it would close a request the server may not have read yet,
            // which is a client abort, not the process fault.
            serverUrl = "";
            child.kill("SIGKILL");
            const died = await within(childClosed, 5000);
            proxy!.cutOver();
            if (!died) throw new Error("The disposable clock server did not die after SIGKILL");
            child = undefined;
            childClosed = undefined;
          } catch (error) {
            stopped = true;
            throw error;
          } finally {
            restarting = false;
          }
        });
        updates = step.catch(() => undefined);
        return step;
      },
      restart: (whileStopped, config) => restartStep(whileStopped, config, false).then(() => undefined),
      restartMayRefuse: (whileStopped) => restartStep(whileStopped, undefined, true),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
