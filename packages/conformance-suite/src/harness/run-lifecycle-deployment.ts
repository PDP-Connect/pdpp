// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A `LifecycleDeployment` whose process actions are the run command's own, reached through the case channel
// (case-channel-client.ts): restart after a crash, restart from durable history, whole-store backup and restore, the
// launcher's `clock`, and a second instance. The run performs each and confirms it itself (src/run/case-channel.ts), so a
// product that does not come back, a crash that leaves the server answering, or a clock that does not move is an error,
// never a passed step. The members only the product can supply (issue a grant, end it, erase it) come from the target;
// one it does not supply ends the case `not-run` naming it, as the self-test adapter's fixture would.

import { stop } from "./case-stop.ts";
import type { WholeStoreBackup } from "./whole-store-backup.ts";
import type { CaseChannelAbilities, CaseChannelClient, SecondInstance } from "./case-channel-client.ts";
import type { DeploymentLifetimes, LifecycleDeployment, LifecycleFixture } from "./lifecycle-deployment.ts";

/** Contract section 5: the suite's clock wait cap when the product runs on its real clock. */
export const REAL_WAIT_CAP_MS = 120_000;

/** What only the product can do. Anything left out ends the case `not-run` naming it. */
export type ProductLifecycleMembers = Partial<Omit<LifecycleFixture, RunMember | "metadataUrl" | "lifetimes">>;

type RunMember = "advanceTo" | "restartAfterCrash" | "restartFromDurableHistory" | "wholeStore" | "healthUrl";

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
  readonly metadataUrl: string;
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
 * The operator's whole-store copy and restore of this run's throwaway product (Core 315, 601, 2599), made by the run: stop, copy
 * the state folder, start again; later stop, put the copy back, start again. Undefined when the run offers no state copy.
 */
export function channelWholeStore(channel: CaseChannelClient, abilities: CaseChannelAbilities): WholeStoreBackup | undefined {
  if (!(abilities.state && abilities.startAgain && (abilities.stopProduct || abilities.crash))) return undefined;
  const stopOrCrash = async () => {
    if (abilities.stopProduct) await channel.stopProduct();
    else await channel.crash();
  };
  return {
    capture: async () => {
      await stopOrCrash();
      const handle = await channel.saveState();
      await channel.startAgain({ durable: true });
      return handle;
    },
    restore: async (handle) => {
      await stopOrCrash();
      await channel.restoreState(handle);
      await channel.startAgain({ durable: true });
    },
  };
}

export function runLifecycleDeployment(options: RunLifecycleOptions): LifecycleDeployment {
  const { abilities, channel } = options;
  return {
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
      const configuration = configurationFor(lifetimes);
      if (lifetimes && abilities.lifetimes) {
        // The instance starts again with the asked lifetimes, on its own state folder.
        await stopOrCrash();
        await channel.startAgain(configuration);
      }
      // The product's clock is the real clock plus what the suite moved it by. Without a clock verb it is the real clock.
      let offsetMs = 0;
      const seconds: SecondInstance[] = [];
      const restart = async () => await channel.startAgain(configuration);
      const product = (await options.product?.(time)) ?? {};
      const fixture: RunLifecycleFixture = {
        issue: missing("issue", "The product's grant issuance for a lifecycle fixture (the kit's issue member)"),
        ownerEnd: missing("ownerEnd", "The owner's ending of grants with dispositions (the kit's ownerEnd member)"),
        ownerErase: missing("ownerErase", "The owner's erasure of a grant (the kit's ownerErase member)"),
        ...product,
        metadataUrl: options.metadataUrl,
        ...(options.healthUrl !== undefined && { healthUrl: options.healthUrl }),
        ...(lifetimes && { lifetimes }),
        now: () => Date.now() + offsetMs,
        advanceTo: async (at) => {
          const ahead = at - (Date.now() + offsetMs);
          if (ahead <= 0) {
            return;
          }
          if (abilities.clock) {
            const move = Math.ceil(ahead / 1000);
            await channel.moveClock({ advance: move });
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
          await new Promise((done) => setTimeout(done, ahead));
        },
        restartAfterCrash: async () => {
          await channel.crash();
          await restart();
        },
        restartFromDurableHistory: async () => {
          await stopOrCrash();
          await restart();
        },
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
        close: async () => {
          for (const second of seconds.splice(0)) {
            await second.stop().catch(() => undefined);
          }
          await product.close?.();
        },
      };
      return fixture;
    },
  };

  async function stopOrCrash() {
    if (abilities.stopProduct) {
      await channel.stopProduct();
    } else {
      await channel.crash();
    }
  }
}
