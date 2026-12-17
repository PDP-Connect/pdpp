// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The controls this kit's disposable Personal Server declares to the suite, as `LifecycleFixture.controls`.
//
// `restart` is the operator's ordinary restart: stop the disposable server and start it again on its own data
// directory. With `restoreFrom: "database-only"` it is the operator's restore: stop, put back the authorization database copy this server
// took through `captureMain`, start (vana-ps-store-restore-hook.ts). Nothing here touches product code, moves a
// clock or injects a fault, and nothing answers for the product: the case reads the restarted server over its
// ordinary routes.

import type { LifecycleFixture } from "@pdpp/conformance-suite";

type DeclaredControls = NonNullable<LifecycleFixture["controls"]>;
type RestartRun = Extract<NonNullable<DeclaredControls["restart"]>, { readonly kind: "binding" }>["run"];

interface RestartableProcess {
  restart(whileStopped?: (stateDir: string) => Promise<void>): Promise<void>;
}

const unsupported = (text: string) => new DOMException(text, "NotSupportedError");

/**
 * The declared `restart` binding for one disposable server, and a `captureMain` that remembers the latest backup so
 * a restore that names no backup restores the latest one. `members` are the server's own backup and restore members.
 */
export function vanaDeclaredControls(
  process: RestartableProcess,
  members: Pick<LifecycleFixture, "captureMain" | "restoreMain">,
): Pick<LifecycleFixture, "captureMain" | "controls"> {
  const { captureMain, restoreMain } = members;
  let latest: string | undefined;
  const run: RestartRun = async (request) => {
    if (request.action === "stop") {
      throw unsupported("The disposable server is stopped only as part of a restart.");
    }
    if (request.restoreFrom === undefined) {
      await process.restart();
      return { state: "ready", persistedState: true };
    }
    if (request.restoreFrom !== "database-only" || !restoreMain) {
      throw unsupported(`The kit declares no restore from ${request.restoreFrom}.`);
    }
    const backup = request.backup ?? latest;
    if (backup === undefined) throw new Error("No backup of this disposable server was taken before the restore.");
    await restoreMain(backup);
    return { state: "ready", persistedState: true };
  };
  return {
    ...(captureMain && {
      captureMain: async () => {
        const id = await captureMain();
        latest = id;
        return id;
      },
    }),
    controls: { restart: { kind: "binding", run } },
  };
}
