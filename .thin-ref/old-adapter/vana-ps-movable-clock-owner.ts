// The owner lifecycle fixture on a throwaway server whose wall clock is moved forward inside its own process, with no
// restart (suite: tokens.openOwnerLifecycleMovableClock). libfaketime is preloaded into this disposable server only and
// reads its offset from a file outside the product on every clock call, so writing the file moves the clock at once and
// the server keeps its in-memory state (the lifecycle query quota windows). Never the measured instance; no product
// code. All logic sits in function bodies: nothing here runs when the file is imported.
import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { DeploymentLifetimes, OwnerLifecycleFixture } from "@pdpp/conformance-suite";
import { stop } from "@pdpp/conformance-suite";
import type { VanaPsConfig } from "./vana-ps-adapter.ts";
import { FAKETIME_LIBRARY, launchVanaClockProcess } from "./vana-ps-clock-process.ts";
import { vanaClockFixtures } from "./vana-ps-lifecycle.ts";
import { startRecordingProxy } from "./vana-ps-recording-proxy.ts";

const CONTROL = "libfaketime preload";

type ClockIo = NonNullable<Parameters<typeof launchVanaClockProcess>[1]>;

/** The launcher's own process I/O, with the preload and its offset file added to the server's environment. */
function movableIo(offsetFile: string, pids: number[]): ClockIo {
  return {
    temp: mkdtemp,
    remove: (path) => rm(path, { recursive: true, force: true }),
    startProxy: (upstream) => startRecordingProxy(upstream),
    launch: (bootPath, stateDir, origin, env) => {
      const child = fork(bootPath, [stateDir, origin], {
        cwd: dirname(bootPath),
        env: {
          ...env,
          LD_PRELOAD: FAKETIME_LIBRARY,
          FAKETIME_TIMESTAMP_FILE: offsetFile,
          FAKETIME_NO_CACHE: "1",
          FAKETIME_DONT_FAKE_MONOTONIC: "1",
        },
        execArgv: ["--import", "tsx"],
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      });
      if (child.pid !== undefined) pids.push(child.pid);
      return child;
    },
  };
}

/** `tokens.openOwnerLifecycleMovableClock`: offered only where the shim is installed and the clock boot is configured. */
export async function openVanaMovableClockOwnerLifecycle(
  config: unknown,
  options?: { readonly lifetimes?: DeploymentLifetimes },
): Promise<OwnerLifecycleFixture & { readonly movableClock: { readonly control: string } }> {
  const bootPath = process.env.PDPP_VANA_CLOCK_BOOT;
  const roleManifest = process.env.PDPP_VANA_ROLE_MANIFEST;
  if (
    !existsSync(FAKETIME_LIBRARY) ||
    !bootPath ||
    !roleManifest ||
    resolve(bootPath) !== resolve(dirname(roleManifest), "pdpp-conformance-clock-boot.mts")
  ) {
    throw stop.control(
      "tokens.openOwnerLifecycleMovableClock",
      `A throwaway clock server with libfaketime installed (${FAKETIME_LIBRARY}) and PDPP_VANA_CLOCK_BOOT configured`
    );
  }
  const dir = await mkdtemp(join(tmpdir(), "pdpp-vana-movable-clock-"));
  const offsetFile = join(dir, "faketime");
  await writeFile(offsetFile, "+0s\n");
  const pids: number[] = [];
  const io = movableIo(offsetFile, pids);
  // The clock launcher needs the whole target configuration (its streams and second client), as createVanaTarget gives
  // it; the families' configuration is a narrower view. Read the same file the same way.
  void config;
  const { resolvePlaceholders, VANA_TARGET_CONFIG } = await import("./vana-personal-server.ts");
  const { readFile } = await import("node:fs/promises");
  const raw = JSON.parse(await readFile(resolve(process.env.PDPP_VANA_CONFIG ?? VANA_TARGET_CONFIG), "utf8")) as Record<
    string,
    unknown
  >;
  const { _comment: _ignored, pics: _worksheet, ...rest } = raw;
  const fixtures = vanaClockFixtures(
    bootPath,
    resolvePlaceholders(rest) as VanaPsConfig & { readonly otherClientId?: string },
    (boot, _host, launchConfig) => launchVanaClockProcess(boot, io, launchConfig),
  );
  let fixture: OwnerLifecycleFixture;
  try {
    fixture = await fixtures.openOwner(options);
  } catch (error) {
    await fixtures.close();
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  let offsetMs = 0;
  return {
    ...fixture,
    now: () => Date.now() + offsetMs,
    // Moves the server's wall clock forward to `at` by rewriting the offset file; the process is not restarted. The
    // clock is never moved back.
    advanceTo: async (at: number) => {
      const needed = at - Date.now();
      if (needed <= offsetMs) return;
      offsetMs = Math.ceil(needed / 1000) * 1000;
      await writeFile(offsetFile, `+${offsetMs / 1000}s\n`);
      process.stderr.write(`[movable-clock] offset +${offsetMs / 1000}s server pids ${pids.join(",")}\n`);
    },
    movableClock: { control: CONTROL },
    close: async () => {
      try {
        await fixture.close();
      } finally {
        await fixtures.close();
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
