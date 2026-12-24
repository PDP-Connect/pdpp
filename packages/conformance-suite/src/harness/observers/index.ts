// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's own observers (adapter contract round 5, section 2.3). Each observer makes its requests on the suite's HTTP
// client against the seeded store, and each builds one member of `reviewReceipts` that the existing judges read. A
// member an observer cannot build (an input is missing, a request threw) is left out, so the case keeps its old
// not-run reason, and the note says why. A receipt a product already supplies is used unchanged.

import { randomBytes } from "node:crypto";
import { publishedFailure } from "../published-failure.ts";
import type { ResourceReviewReceipts } from "../resource-review-receipts.ts";
import { observeBlobRange } from "./blob-range.ts";
import { type ContractInventoryInput, observeContractInventory } from "./contract-inventory.ts";
import type { ObserverContext } from "./context.ts";
import { observeLookupOrder } from "./lookup-order.ts";
import { observeServerLookupTrace } from "./server-lookup-trace.ts";
import { observeSessionComparison } from "./session-comparison.ts";

export interface ObserverInputs extends ObserverContext {
  /** See `observeBlobRange`. */
  readonly noByteRanges?: boolean;
  readonly contractInventory?: ContractInventoryInput;
  /** Receipts a product already supplies. They win over what the suite observed. */
  readonly supplied?: ResourceReviewReceipts;
  /** One name for the run, so no two legs of a receipt share an observer identity. */
  readonly run?: string;
}

export interface ObservedReceipts {
  readonly notes: readonly string[];
  readonly receipts: ResourceReviewReceipts;
}

export async function observerReceipts(given: ObserverInputs): Promise<ObservedReceipts> {
  const run = given.run ?? randomBytes(8).toString("hex");
  // One consent journey per distinct selection: two observers that ask for the same grant share it.
  const grants = new Map<string, ReturnType<NonNullable<ObserverContext["grant"]>>>();
  const { grant } = given;
  const inputs: ObserverInputs = {
    ...given,
    ...(grant && {
      grant: (selection) => {
        const key = JSON.stringify(selection);
        const kept = grants.get(key) ?? grant(selection);
        grants.set(key, kept);
        return kept;
      },
    }),
  };
  const notes: string[] = [];
  const attempt = async <T>(name: string, build: () => Promise<T | undefined>): Promise<T | undefined> => {
    try {
      const built = await build();
      if (built === undefined) {
        notes.push(`observer ${name}: no input to observe from`);
      }
      return built;
    } catch (error) {
      notes.push(`observer ${name} not built: ${publishedFailure(error)}`);
      return undefined;
    }
  };
  const blobRange = await attempt("blobRange", () => observeBlobRange(inputs, run));
  const sessions = await attempt("sessionComparison", async () => {
    const found = await observeSessionComparison(inputs);
    return Object.keys(found).length > 0 ? found : undefined;
  });
  const lookupWire = await attempt("lookupOrder", () => observeLookupOrder(inputs));
  const serverTrace = inputs.serverTrace
    ? await attempt("serverLookupTrace", async () => {
        const found = await observeServerLookupTrace(inputs, inputs.serverTrace as NonNullable<typeof inputs.serverTrace>);
        return Object.keys(found).length > 0 ? found : undefined;
      })
    : undefined;
  const contractInventory = await attempt("contractInventory", () => observeContractInventory(inputs, inputs.contractInventory, run));
  const observed: ResourceReviewReceipts = {
    ...(blobRange && { blobRange }),
    ...(sessions && { sessionComparison: sessions }),
    ...(lookupWire && { lookupWire }),
    ...serverTrace,
    ...(contractInventory && { contractInventory }),
  };
  return { notes, receipts: { ...observed, ...inputs.supplied } };
}
