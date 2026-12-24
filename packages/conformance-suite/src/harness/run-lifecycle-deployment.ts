// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A `LifecycleDeployment` whose process actions are the run command's own, reached through the case channel
// (case-channel-client.ts): restart after a crash, restart from durable history, whole-store backup and restore, the
// launcher's `clock`, and a second instance. The run performs each and confirms it itself (src/run/case-channel.ts), so a
// product that does not come back, a crash that leaves the server answering, or a clock that does not move is an error,
// never a passed step. The members only the product can supply (issue a grant, end it, erase it) come from the target;
// one it does not supply ends the case `not-run` naming it, as the self-test adapter's fixture would.

import { STORED_GRANT_CHANGE } from "./seed/persisted-state-load.ts";
import { type HoldingProxy, lifecycleOperationOf, startHoldingProxy } from "./holding-proxy.ts";
import { stop } from "./case-stop.ts";
import { requireProductRepair, waitForCaseWallClock } from "./case-time-limit.ts";
import { exchangeBrokeOff } from "./http.ts";
import { restoreStage } from "./restore-timeline.ts";
import { CaseChannelError, type CaseChannelAbilities, type CaseChannelClient, type SecondInstance } from "./case-channel-client.ts";
import { publishedFailure } from "./published-failure.ts";
import type { WholeStoreBackup } from "./whole-store-backup.ts";
import type { RestorePath } from "../controls/v1.ts";
import type { DeploymentLifetimes, HistoryStorageDevices, LifecycleDeployment, LifecycleFixture } from "./lifecycle-deployment.ts";

/** Contract section 5: the suite's clock wait cap when the product runs on its real clock. */
export const REAL_WAIT_CAP_MS = 120_000;

/** What only the product can do. Anything left out ends the case `not-run` naming it. */
export type ProductLifecycleMembers = Partial<Omit<LifecycleFixture, RunMember | "metadataUrl" | "metadataIssuer" | "lifetimes">>;

type RunMember = "advanceTo" | "restartAfterCrash" | "restartFromDurableHistory" | "wholeStore" | "healthUrl" | "healthBuildHeader";

export interface RunLifecycleFixture extends LifecycleFixture {
  /** A disposable second instance of the product (contract section 4.1, `PDPP_INSTANCE`); stopped by `close` if still up. */
  readonly secondInstance?: CaseChannelClient["secondInstance"];
  /** The operator events file, read after a clean stop (departure A22). */
  readonly operatorEvents?: () => Promise<string>;
}

export interface RunLifecycleOptions {
  readonly abilities: CaseChannelAbilities;
  readonly adapterId: string;
  readonly channel: CaseChannelClient;
  /** The health route that reports the product's build; left out when the target does not know it. */
  readonly healthUrl?: string;
  readonly healthBuildHeader?: string;
  /** The build the run declares it measured (the kit's pinned product commit). */
  readonly declaredBuild?: LifecycleDeployment["declaredBuild"];
  /** The RFC 7009 endpoint the kit states independently of the discovery document. */
  readonly revocationUrl?: string;
  readonly metadataUrl: string;
  readonly metadataIssuer?: string;
  /** The grant-document versions the product's reader supports (`persistedGrantVersions`); left out, the persisted-reader cases are not run. */
  readonly persistedGrantVersions?: readonly string[];
  /** The restore paths the kit declares its product's mechanism detects (Core 1814); left out, a restore case is not-run naming this input. */
  readonly detectedRestorePaths?: readonly RestorePath[];
  /** The kit's statement that the product keeps one store and runs no replica of it. */
  readonly singleStoreNoReplica?: LifecycleDeployment["singleStoreNoReplica"];
  /** Independently supplied readings, still bound to the captured text at judgment. */
  readonly proseReadings?: LifecycleDeployment["proseReadings"];
  /** Features the product declares it does not offer, each with its own statement. */
  readonly absentCapabilities?: Readonly<Partial<Record<keyof NonNullable<LifecycleDeployment["capabilities"]>, { readonly source: string }>>>;
  /** The product's own members for a fixture opened at `time`. */
  readonly product?: (time: number) => Promise<ProductLifecycleMembers>;
}

/** Does the run offer what a lifecycle fixture needs at least: a crash and a start again? */
export function runOffersLifecycle(abilities: CaseChannelAbilities): boolean {
  return abilities.crash && abilities.startAgain;
}

/**
 * A kit that builds no `lifetimes` and binds no `clock` gives the suite no way to set or move a lifetime. Every case that
 * needs one stops on this one reason, so all of them are not-run together and the kit chooses none (departure from the
 * refusal the contract first wrote, after OpenID's skipped test-plan variants).
 */
const noLifetimeControl = (text: string) =>
  stop.control("no-lifetime-control", `no lifetime control: the launcher builds no lifetimes configuration and binds no clock verb, so ${text}`);

const missing = (member: string, text: string) => () => {
  throw stop.control(`lifecycleDeployment.open.${member}`, text);
};

/**
 * A run action the channel could not perform or confirm (the kill landed on a product already down, the start
 * never answered health, the clock move could not be read back) is a missing input naming the verb, never a
 * suite error and never a verdict: the case did not get the arrangement it asked for.
 */
async function channelAction<T>(action: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CaseChannelError) {
      throw stop.control(`case-channel.${action}`, `The run could not ${action}: ${publishedFailure(error)}`);
    }
    throw error;
  }
}

/** An instant this far before the fixture opened is one a product on its real clock cannot be at. */
const REAL_START_TOLERANCE_MS = 2000;

/** Section 4.1 `lifetimes` is the only configuration form for a short lifetime; the others have none. */
function configurationFor(lifetimes: DeploymentLifetimes | undefined): Record<string, unknown> {
  if (!lifetimes) {
    return { durable: true };
  }
  const unformed = Object.keys(lifetimes).filter((name) => name !== "accessTokenSeconds");
  if (unformed.length > 0) {
    throw stop.control("deployment.configurations.lifetimes", `A configuration form for ${unformed.join(", ")}: section 4.1 lifetimes names none`);
  }
  return { durable: true, ...(lifetimes.accessTokenSeconds !== undefined && { lifetimes: { accessToken: lifetimes.accessTokenSeconds } }) };
}

/**
 * The operator's whole-directory copy and restore through the run: stop, copy (or put back) the state folder, start again with
 * `configuration`. Offered when the run can stop or crash the product, start it again and copy its state.
 */
export function channelWholeStore(channel: CaseChannelClient, abilities: CaseChannelAbilities, configuration: Readonly<Record<string, unknown>> = { durable: true }): WholeStoreBackup | undefined {
  if (!(abilities.state && abilities.startAgain && (abilities.stopProduct || abilities.crash))) {
    return undefined;
  }
  const down = async () => {
    if (abilities.stopProduct) await channel.stopProduct();
    else await channelAction("crash", () => channel.crash());
  };
  return {
    capture: async () => {
      await down();
      const handle = await channel.saveState();
      await channel.startAgain(configuration);
      return handle;
    },
    restore: async (handle) => {
      await down();
      await channel.restoreState(handle);
      await channel.startAgain(configuration);
    },
  };
}

/** Section 4.12 `history-devices`: `{"files":[{"name","device","read"}]}`, one entry per file the history is kept in. */
function parseHistoryDevices(text: string): HistoryStorageDevices {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw stop.control("lifecycleDeployment.open.historyStorageDevices", "The launcher's `fault history-devices` printed JSON; it printed something else", error);
  }
  const files = (value as { files?: unknown } | null)?.files;
  if (!(Array.isArray(files) && files.length > 0 && files.every((row) => typeof row?.name === "string" && typeof row?.device === "string" && typeof row?.read === "string"))) {
    throw stop.control("lifecycleDeployment.open.historyStorageDevices", "The launcher's `fault history-devices` printed no file with its name, device and what was read");
  }
  return { files: files.map(({ name, device, read }) => ({ name, device, read })) };
}

export function runLifecycleDeployment(options: RunLifecycleOptions): LifecycleDeployment {
  const { abilities } = options;
  const { channel } = options;
  return {
    ...(options.detectedRestorePaths && { detectedRestorePaths: options.detectedRestorePaths }),
    ...(options.singleStoreNoReplica && { singleStoreNoReplica: options.singleStoreNoReplica }),
    ...(options.proseReadings && { proseReadings: options.proseReadings }),
    ...(options.declaredBuild && { declaredBuild: options.declaredBuild }),
    ...(options.absentCapabilities && {
      capabilities: Object.fromEntries(
        Object.entries(options.absentCapabilities).map(([name, claim]) => [name, { supported: false, source: claim.source }])
      ),
    }),
    ...(abilities.clock && { movableClock: { control: "the launcher's clock verb (the product's clock moved inside its own process)" } }),
    adapterId: options.adapterId,
    failureDomains: ["product process", "state folder"],
    operationSurfaces: ["run command: crash, stop, start again, state copy, clock"],
    storageSurfaces: ["$PDPP_STATE_DIR"],
    open: async (time, lifetimes) => {
      if (lifetimes && !abilities.lifetimes) {
        // Section 4.1: a configuration the launcher does not build leaves the case not-run, naming it.
        throw abilities.clock
          ? stop.control("deployment.configurations.lifetimes", "A launcher that builds the lifetimes configuration this case asks for")
          : noLifetimeControl("the short lifetimes this case asks for cannot be set");
      }
      const openedAt = Date.now();
      const configuration = configurationFor(lifetimes);
      if (lifetimes && abilities.lifetimes) {
        // The instance starts again with the asked lifetimes, on its own state folder.
        await stopOrCrash();
        await channel.startAgain(configuration);
      }
      // The product's clock is the real clock plus what the suite moved it by. Without a clock verb it is the real clock.
      let offsetMs = 0;
      const seconds: SecondInstance[] = [];
      let copies = 0;
      // The armed child-write fault (`armed`) and what the ending that met it sent (`sent`), for the witness read afterwards.
      let childWrite: { armed?: string; sent?: ChildWriteSent } = {};
      let evidenceFaultArmed = false;
      // AS-21: the families issued for the upgrade case and the linkage each is to have after it.
      const legacyFamilies = new Map<string, "linked" | "unlinked">();
      let holding: HoldingProxy | undefined;
      // The armed crash of the next revocation (`crashDuringRevocation`: a kill `afterMs` after the request was sent;
      // `crashAfterRetainingRevocation`: a kill once the product acknowledged it, the answer dropped) and whether it happened.
      let revocationCrash: { readonly afterMs?: number } | undefined;
      let revocationCrashed = false;
      let answeredDuringRevocationKill = false;
      let recoveryArmed = false;
      const armRecovery = () => {
        if (recoveryArmed) return;
        requireProductRepair(() => {
          revocationCrash = undefined;
          revocationCrashed = false;
          return Promise.resolve();
        });
        recoveryArmed = true;
      };
      // The wall clock the machine shows the product, set back by `systemClock`: it stays at every start until set right.
      let wallSetBack = false;
      const setWallRight = async () => {
        if (!wallSetBack) return;
        await stopOrCrash();
        await channelAction("fault", () => channel.fault("wall-clock-offset", "0"));
        wallSetBack = false;
        offsetMs = 0;
      };
      // The product was started again for a clock move while it was killed (see advanceTo).
      let restartedForClock = false;
      const sampleWallClock = async () => {
        const reply = await fetch(options.metadataUrl);
        await reply.arrayBuffer();
        const wallTimeMs = Date.parse(reply.headers.get("date") ?? "");
        return Number.isFinite(wallTimeMs) ? { wallTimeMs, elapsedMs: performance.now() } : null;
      };
      const restart = async () => await channelAction("start-again", () => channel.startAgain(configuration));
      const product = (await options.product?.(time)) ?? {};
      const fixture: RunLifecycleFixture = {
        issue: missing("issue", "The product's grant issuance for a lifecycle fixture (the kit's issue member)"),
        ownerEnd: missing("ownerEnd", "The owner's ending of grants with dispositions (the kit's ownerEnd member)"),
        ownerErase: missing("ownerErase", "The owner's erasure of a grant (the kit's ownerErase member)"),
        ...product,
        metadataUrl: options.metadataUrl,
        ...(options.metadataIssuer !== undefined && { metadataIssuer: options.metadataIssuer }),
        ...(options.healthBuildHeader !== undefined && { healthBuildHeader: options.healthBuildHeader }),
        ...(options.healthUrl !== undefined && { healthUrl: options.healthUrl }), // optional build evidence route
        ...(options.revocationUrl !== undefined && { revocationUrl: options.revocationUrl }),
        ...(lifetimes && { lifetimes }),
        now: () => Date.now() + offsetMs,
        // Section 4.8 `clock --set-back`: the product's wall clock moved from outside it, read back from the `Date` header of
        // its own answer. The elapsed clock is the run's own monotonic one, which no launcher move touches.
        ...(abilities.clock && {
          rsClock: {
            control: "the launcher's clock verb",
            rewindWallBy: async (milliseconds: number) => {
              const move = Math.ceil(milliseconds / 1000);
              await channelAction("clock", () => channel.moveClock({ setBack: move }));
              offsetMs -= move * 1000;
            },
            sample: sampleWallClock,
          },
        }),
        // Section 4.12 `wall-clock-offset`: the wall clock the machine shows the product, set on the stopped instance, so
        // it also holds at every later start (a `clock` move ends with the process it was made in).
        ...(abilities.fault && {
          systemClock: {
            control: "the launcher's wall-clock-offset fault",
            rewindWallBy: async (milliseconds: number) => {
              const move = Math.ceil(milliseconds / 1000);
              requireProductRepair(async () => {
                if (!wallSetBack) return;
                await setWallRight();
                await restart();
              });
              await stopOrCrash();
              await channelAction("fault", () => channel.fault("wall-clock-offset", String(-move)));
              wallSetBack = true;
              offsetMs -= move * 1000;
              await restart();
            },
            setRight: setWallRight,
            sample: sampleWallClock,
          },
        }),
        advanceTo: async (at, needs) => {
          const ahead = at - (Date.now() + offsetMs);
          // A product on its real clock cannot be taken back to an instant before the fixture opened: the case then
          // starts at now and waits in real time (`lifecycleClock`). Taking the instant as already reached would let
          // a case keep its fixed instants against a clock that never read them.
          if (at < openedAt - REAL_START_TOLERANCE_MS) {
            throw stop.control(
              "lifecycleDeployment.open.advanceTo",
              `A clock the suite can move back: the launcher's clock verb only advances, and the product's clock reads now, not ${new Date(at).toISOString()}`,
            );
          }
          if (ahead <= 0) {
            return;
          }
          if (abilities.clock && !needs?.acrossRestarts) {
            const move = Math.ceil(ahead / 1000);
            // The launcher moves the clock of a running product: one the suite killed is started first, and the restart the
            // case then asks for is already done.
            if (revocationCrashed && !restartedForClock) {
              await restart();
              restartedForClock = true;
            }
            await restoreStage("clock-step", () => channelAction("clock", () => channel.moveClock({ advance: move })));
            offsetMs += move * 1000;
            return;
          }
          if (ahead > REAL_WAIT_CAP_MS && !abilities.lifetimes) {
            throw noLifetimeControl(`a move of ${Math.ceil(ahead / 1000)} s cannot be made`);
          }
          if (ahead > REAL_WAIT_CAP_MS) {
            throw stop.control(
              "lifecycleDeployment.open.advanceTo",
              `A clock the suite can move: the launcher offers no clock verb, and ${Math.ceil(ahead / 1000)} s is past the suite's real-time wait cap of ${REAL_WAIT_CAP_MS / 1000} s`,
            );
          }
          // A timer can fire a moment before the clock reads the instant, so wait out what is left.
          for (let left = ahead; left > 0; left = at - (Date.now() + offsetMs)) await waitForCaseWallClock(left);
        },
        restartAfterCrash: async () => {
          await channelAction("crash", () => channel.crash());
          await restart();
        },
        restartFromDurableHistory: async () => {
          await stopOrCrash();
          await restart();
        },
        ...(options.detectedRestorePaths && { detectedRestorePaths: options.detectedRestorePaths }),
        // Section 4.12: the faults on a stopped instance and the one read of the machine, each through the launcher's `fault` verb.
        ...(abilities.fault && {
          loseHistory: async () => {
            await stopOrCrash();
            await channel.fault("history-loss");
            await restart();
          },
          // AS-21: a refresh family as an older writer stored it. Both families are issued through the ordinary
          // routes; the unlinked one's stored bearer-to-family link is then removed on the stopped instance
          // through the launcher's stored-state fault, which starts the current reader again on those rows.
          ...(product.issue && channel.storedFault && {
            issueLegacyFamily: async (linkage: "linked" | "unlinked") => {
              const grant = await product.issue?.({ accessMode: "continuous", refresh: true });
              if (grant && linkage === "unlinked") await channel.storedFault?.("family-unlinked", grant.grantId);
              return grant ?? null;
            },
          }),
          captureMain: async () => {
            await stopOrCrash();
            copies += 1;
            const handle = `main-${copies}`;
            await channel.fault("database-copy", handle);
            await restart();
            return handle;
          },
          restoreMain: async (handle: string) => {
            await stopOrCrash();
            await channel.fault("database-restore", handle);
            await restart();
          },
          // Section 6.4 `binding-absent`, `grant-major`, `floor-absent` and `grant-shape`: one of two issued grants has its stored record
          // damaged (sealed again) and the other stays as issued; what the file holds for each is read back from the file.
          ...(options.persistedGrantVersions && {
            openPersistedAuthorization: async (controlId: string, candidateId: string, example: "unknown-version" | "unsupported-shape" | "missing-binding") => {
              const [change, selector] = STORED_GRANT_CHANGE[example];
              await channel.storedFault?.(change, candidateId, selector);
              const read = async (grantId: string) => {
                const said = (await channel.storedFault?.("grant-shape", grantId))?.after as { version?: unknown; bound?: unknown; floor?: unknown } | undefined;
                return said && typeof said.version === "string"
                  ? { grantId, grantShape: said.floor === true ? ("object" as const) : ("other" as const), hasClientBinding: said.bound === true, version: said.version }
                  : undefined;
              };
              const [control, candidate] = [await read(controlId), await read(candidateId)];
              return control && candidate ? { inputs: [control, candidate], supportedVersions: options.persistedGrantVersions as readonly string[] } : null;
            },
          }),
          // AS-21 upgrade controls: both families are issued through the ordinary routes; the upgrade is the
          // stored-state fault that removes the unlinked family's bearer-to-family link on the stopped instance
          // and brings the product back (the launcher's fault verb stops, changes and restarts), then each
          // family's link is read back from the store the current reader opened.
          ...(product.issue && channel.storedFault && {
            issueLegacyFamily: async (linkage: "linked" | "unlinked") => {
              const grant = await product.issue?.({ accessMode: "continuous", refresh: true });
              if (grant) legacyFamilies.set(grant.grantId, linkage);
              return grant ?? null;
            },
            upgradeFamilies: async () => {
              if (legacyFamilies.size === 0 || !channel.storedFault) return null;
              for (const [grantId, linkage] of legacyFamilies) {
                if (linkage === "unlinked") await channel.storedFault("family-unlinked", grantId);
              }
              const families: { grantId: string; persistedBearerLink: boolean }[] = [];
              for (const grantId of legacyFamilies.keys()) {
                const links = (await channel.storedFault("family-link", grantId))?.after;
                if (!Array.isArray(links) || links.length === 0) return null;
                families.push({ grantId, persistedBearerLink: links.every((link) => typeof link === "string" && link.length > 0) });
              }
              return {
                writerVersion: "stored rows with no bearer-to-family link",
                readerVersion: "current reader",
                families,
              };
            },
          }),
          historyStorageDevices: async () => parseHistoryDevices(await channel.fault("history-devices")),
          // Section 4.12 `serving-instance`: the identity of the process answering now, as the launcher reads it from the machine.
          servingInstance: async () => (await channel.fault("serving-instance")).trim() || null,
          // Section 4.12 `child-write-arm` and `child-write-observe`: the next owner ending's write for the named grant fails,
          // and the machine's own record of which write failed is read afterwards. The suite names only the position of the
          // grant in the request it sends (the request's order is the one the product records them in).
          failNextChildWrite: async (grantId: string) => {
            childWrite = { armed: grantId };
          },
          observeChildWriteInterruption: async () => {
            const seen = childWrite.sent;
            childWrite = {};
            if (seen === undefined) return null;
            return parseChildWrite(await channel.fault("child-write-observe", JSON.stringify(seen)), seen);
          },
          // Section 4.12 `pending-action-write-arm` and `pending-action-write-observe`: the record of the next owner action taken
          // while history is unavailable fails to write once; the machine's own trace says whether it did.
          failNextPendingActionWrite: async () => {
            await channel.fault("pending-action-write-arm");
          },
          observePendingActionWriteFailure: async () => {
            try {
              return (JSON.parse(await channel.fault("pending-action-write-observe")) as { failed?: unknown }).failed === true;
            } catch {
              return false;
            }
          },
          // Section 4.12 `history-store-fault` and `history-store-repair`: the history the running product cannot read, and can again.
          interruptHistoryReads: async () => {
            await channel.fault("history-store-fault");
          },
          repairHistoryReads: async () => {
            await channel.fault("history-store-repair");
          },
          // Section 4.12 `evidence-write-arm`: the next write of terminal-event currency evidence fails once; the write
          // after the next terminal-event request answers is made as before.
          failNextTerminalEvidenceWrite: async () => {
            await channel.fault("evidence-write-arm");
            evidenceFaultArmed = true;
          },
        }),
        ...(abilities.crash && {
          // Core 1816, 1822: a kill of the product from outside, in the middle of a revocation or right after it was acknowledged.
          revocationAnsweredDuringKill: () => answeredDuringRevocationKill,
          crashDuringRevocation: async (afterMs: number) => {
            armRecovery();
            // Only the server the request goes to is killed, and it is found before the request, so the kill lands within
            // milliseconds of its time and the restart does not start the product's other servers again.
            await channelAction("crash", async () => await channel.prepareServingCrash?.());
            revocationCrash = { afterMs };
            revocationCrashed = false;
          },
          crashAfterRetainingRevocation: async () => {
            armRecovery();
            revocationCrash = {};
            revocationCrashed = false;
          },
          restartAfterRevocationCrash: async () => {
            if (!revocationCrashed) {
              revocationCrash = undefined;
              throw stop.control("lifecycleDeployment.open.crashDuringRevocation", "A revocation request the suite sent after the crash was armed: none was, so the product was not killed");
            }
            revocationCrashed = false;
            if (restartedForClock) restartedForClock = false;
            else await restart();
          },
        }),
        wholeStore: {
          capture: async () => {
            await stopOrCrash();
            const handle = await channel.saveState();
            await restart();
            return handle;
          },
          restore: async (handle) => {
            await stopOrCrash();
            await channel.restoreState(handle);
            await restart();
          },
        },
        ...(abilities.secondInstance && {
          secondInstance: async (wanted: Parameters<CaseChannelClient["secondInstance"]>[0]) => {
            const second = await channel.secondInstance(wanted);
            seconds.push(second);
            return second;
          },
        }),
        ...(abilities.stopProduct && { operatorEvents: async () => await channel.operatorEvents() }),
        // No launcher verb: the suite pauses a lifecycle request itself, at a proxy it runs in front of the product's origin.
        holdLifecycleRequest: async (operation) => {
          holding ??= await startHoldingProxy(options.metadataUrl);
          const pause = holding.hold((request) => lifecycleOperationOf(request) === operation);
          return { started: pause.started, release: pause.release };
        },
        routeRequest: (url) => (holding && new URL(url).origin === new URL(options.metadataUrl).origin ? holding.via(url) : url),
        close: async () => {
          await holding?.close();
          for (const second of seconds.splice(0)) {
            await second.stop().catch(() => undefined);
          }
          await product.close?.();
        },
      };
      // The faults of section 4.12 that are armed for "the next request": the suite sends that request itself, so it is the one
      // to arm the fault before it, and to release it once the product has answered.
      const inner = { ownerEnd: fixture.ownerEnd, ownerErase: fixture.ownerErase, revokeToken: fixture.revokeToken, securityRevoke: fixture.securityRevoke };
      const released = async <T>(request: () => Promise<T>): Promise<T> => {
        try {
          return await request();
        } finally {
          if (evidenceFaultArmed) {
            evidenceFaultArmed = false;
            await channel.fault("evidence-write-release").catch(() => undefined);
          }
        }
      };
      if (inner.revokeToken && (abilities.fault || abilities.crash)) {
        const revoke = inner.revokeToken;
        const send: typeof revoke = abilities.fault
          ? async (...request) => {
              const grantId = childWrite.armed;
              return await released(async () => {
                if (grantId !== undefined) {
                  // The client names a credential, not grants, so the first ending this one request writes is the one that fails.
                  await channel.fault("child-write-arm", "1");
                  childWrite = { sent: { grants: [grantId], grantId, position: 0 } };
                }
                return await revoke(...request);
              });
            }
          : revoke;
        fixture.revokeToken = async (...request) => {
          const plan = revocationCrash;
          revocationCrash = undefined;
          answeredDuringRevocationKill = false;
          if (plan === undefined) {
            return await send(...request);
          }
          if (plan.afterMs === undefined) {
            // Acknowledged first, then killed, and the answer never reaches the caller; a refusal retained nothing and is relayed.
            const status = await send(...request);
            if (status === null || status < 200 || status >= 300) return status;
            await channelAction("crash", () => channel.crash("serving"));
            revocationCrashed = true;
            return null;
          }
          // A timed kill and the response can overlap. Only an actual connection break is an unanswered interruption.
          let sent = true;
          let killBegan = false;
          const timer = new Promise<void>((resume) => setTimeout(resume, plan.afterMs));
          const answered = send(...request).then((status) => ({ status }), (error: unknown) => ({ error }));
          const killing = timer.then(async () => {
            if (!sent) return;
            killBegan = true;
            await channelAction("crash", () => channel.crash("serving"));
            revocationCrashed = true;
          });
          const result = await answered;
          const cut = killBegan;
          if ("error" in result) {
            // The kill cut the connection: that is the interruption the case armed, and no answer reached the caller.
            if (cut && exchangeBrokeOff(result.error)) {
              await killing;
              return null;
            }
            sent = false;
            await killing;
            throw result.error;
          }
          await killing;
          answeredDuringRevocationKill = cut && result.status !== null;
          return result.status;
        };
      }
      if (abilities.fault) {
        fixture.ownerEnd = async (grants, dispositions) => {
          const grantId = childWrite.armed;
          return await released(async () => {
            if (grantId !== undefined) {
              const position = grants.indexOf(grantId);
              if (position < 1) {
                throw stop.control("lifecycleDeployment.open.failNextChildWrite", "An ending of several grants in which the armed grant is not the first, so an earlier grant's write can be recorded before it fails");
              }
              await channel.fault("child-write-arm", String(position + 1));
              childWrite = { sent: { grants: [...grants], grantId, position } };
            }
            return await inner.ownerEnd(grants, dispositions);
          });
        };
        fixture.ownerErase = async (grantId, timing) => await released(() => inner.ownerErase(grantId, timing));
        if (inner.securityRevoke) {
          const security = inner.securityRevoke;
          fixture.securityRevoke = async (...request) => await released(() => security(...request));
        }
      }
      return fixture;
    },
  };

  async function stopOrCrash() {
    if (abilities.stopProduct) {
      await channel.stopProduct();
    } else {
      await channelAction("crash", () => channel.crash());
    }
  }
}

/** What the suite sent when it armed a child-write fault: the grants of the ending in the order sent, and which one fails. */
interface ChildWriteSent {
  readonly grants: readonly string[];
  readonly grantId: string;
  readonly position: number;
}

/** The launcher's reply to `child-write-observe`: the machine's own account of the write that failed, or nothing. */
function parseChildWrite(output: string, sent: ChildWriteSent) {
  const text = output.trim();
  if (!text) return null;
  const seen: unknown = JSON.parse(text);
  if (typeof seen !== "object" || seen === null) return null;
  const { grantId, precedingGrantId, instanceId, together } = seen as Record<string, unknown>;
  // No earlier result is a finding only when the launcher says the store undid the whole action; else it was not observed.
  const undone = precedingGrantId === null && together === true;
  // An answer that names an earlier result and says the action was undone contradicts itself.
  if (together === true && !undone) return null;
  if (typeof grantId !== "string" || !(typeof precedingGrantId === "string" || undone) || typeof instanceId !== "string") return null;
  return grantId === sent.grantId ? { grantId, precedingGrantId: undone ? null : (precedingGrantId as string), instanceId } : null;
}
