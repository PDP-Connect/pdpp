// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `loadAuthorizationState` through the run's launcher (adapter contract section 4.12). The suite names the state it wants
// and never writes one: a version no build supports, a version record that is not a version, or an emptied store. The
// product is stopped, the launcher damages or empties its stopped authorization store, and the product is started again.
// A product that refuses the state by not coming up is an answer when its launcher output carries the product's own
// diagnostic on a line that starts `operator-diagnostic: `; a start that ends without one is not credited as a refusal.

import type { PersistedStateRefusal, StoredGrantFault } from "../families/authorization.ts";
import { type CaseChannelClient, caseChannelFromEnv } from "../case-channel-client.ts";
import { stop } from "../case-stop.ts";

const NEED = "controls.loadAuthorizationState";
const MARK = "operator-diagnostic: ";

type Requested = "store-version-unsupported" | "store-shape-malformed" | "store-emptied";

/** What the suite's synthetic state asks for: a clean store is the empty one under the supported version. */
function classify(state: unknown): Requested {
  if (typeof state !== "object" || state === null) return "store-shape-malformed";
  const { version, grants } = state as { version?: unknown; grants?: unknown };
  if (version !== "0.1") return "store-version-unsupported";
  if (!Array.isArray(grants)) return "store-shape-malformed";
  if (grants.length > 0) throw stop.control(NEED, "A store holding grants: the launcher empties a store or damages one, and cannot write grants");
  return "store-emptied";
}

type Loaded = boolean | PersistedStateRefusal;

/** Stop the product, make one stopped-state fault, start it again where it may refuse; read the refusal as the header says. */
async function startOnDamagedState(channel: () => CaseChannelClient | undefined, need: string, fault: string, argument?: string): Promise<Loaded> {
  const client = channel();
  if (!client) throw stop.control(need, "A run channel: this run has none");
  if (!(await client.abilities()).fault) throw stop.control(need, "A launcher with the fault verb");
  if (!client.startAgainMayRefuse) throw stop.control(need, "A run that can start the product again when it may refuse");
  await client.stopProduct();
  await client.fault(fault, argument);
  const started = await client.startAgainMayRefuse();
  if (started.started) return true;
  const diagnostic = started.diagnostic
    .split("\n")
    .find((line) => line.startsWith(MARK))
    ?.slice(MARK.length)
    .trim();
  if (!diagnostic) throw stop.control(need, "A refusal with the product's own diagnostic: the product did not start and the launcher gave none");
  return { refusedToServe: true, diagnostic };
}

export function persistedStateLoader(channel: () => CaseChannelClient | undefined = caseChannelFromEnv): (state: unknown) => Promise<Loaded> {
  return async (state) => await startOnDamagedState(channel, NEED, classify(state));
}

/** `loadStateMissingBindingFact`: the stopped store's copy of one grant loses the member that binds it to its client. */
export function missingBindingLoader(channel: () => CaseChannelClient | undefined = caseChannelFromEnv): (grantId: string) => Promise<Loaded> {
  return async (grantId) => await startOnDamagedState(channel, "controls.loadStateMissingBindingFact", "store-binding-absent", grantId);
}

/** The launcher's stored-record change for each way a stored grant leaves the supported contract (contract 6.4). */
export const STORED_GRANT_CHANGE: Readonly<Record<StoredGrantFault, readonly [change: string, selector?: string]>> = {
  "missing-binding": ["binding-absent"],
  "unknown-version": ["grant-major", "0.9.0"],
  "unsupported-shape": ["floor-absent"],
};

/** `storeGrantOutsideContract`: the launcher stops the product, changes the one stored grant and starts the product again. */
export function storedGrantFault(channel: () => CaseChannelClient | undefined = caseChannelFromEnv): (grantId: string, example: StoredGrantFault) => Promise<void> {
  return async (grantId, example) => {
    const need = "controls.storeGrantOutsideContract";
    const client = channel();
    if (!client?.storedFault) throw stop.control(need, "A run channel that changes one stored grant: this run has none");
    if (!(await client.abilities()).fault) throw stop.control(need, "A launcher with the fault verb");
    const [change, selector] = STORED_GRANT_CHANGE[example];
    await client.storedFault(change, grantId, selector);
  };
}
