// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The served half of the release contract inventory (adapter contract round 5, section 2.3). The suite asks the product
// for each contract the release owner approved, and for a fixed set of identifiers nobody approved, on its own HTTP
// client. A contract counts as served only when an ordinary read under `PDPP-Version: <identifier>` is answered 200 with
// that same identifier, and its digest is the digest of the contract document the product serves for it. The approved
// half is a signed document the suite verifies elsewhere (a release key in its trust root); it arrives here already
// checked. The verdict is the judge's: the two inventories must be equal.
//
// What this cannot observe: whether Core compatibility (`compatibleWithCore01`) is true. That is the release owner's
// classification inside the signed document, so it is carried over from there and the suite checks the rest around it
// (the identifier `0.1` is never served by an incompatible contract, no unapproved identifier is served).

import type { ReleaseContractReceipt } from "../release-contract-receipt.ts";
import { request, requestBytes } from "../http.ts";
import { type ObserverContext, object, observerIdentity, sha256 } from "./context.ts";

/** Identifiers nobody approves. A product that serves any of them under its own name has a contract the owner did not sign. */
export const UNAPPROVED_PROBES = ["0.1.0", "v0.1", "2026-04-06", "0.2", "1.0"] as const;

export interface ContractInventoryInput {
  /** The release owner's signed inventory, after the suite verified its signature and digest pin. */
  readonly approved: ReleaseContractReceipt["approved"];
  readonly releaseDigest: string;
  /** Where the product serves the document of one contract; the suite hashes what it reads there. */
  readonly documentUrl: (version: string) => string | undefined;
}

type Served = ReleaseContractReceipt["served"][number];

export async function observeContractInventory(
  ctx: ObserverContext,
  input: ContractInventoryInput | undefined,
  run: string
): Promise<ReleaseContractReceipt | undefined> {
  if (!(input && ctx.ownerToken)) {
    return undefined;
  }
  const { approved } = input;
  const approvedByVersion = new Map(approved.contracts.map((contract) => [contract.version, contract]));
  let conclusive = true;
  const served: Served[] = [];
  const identifiers = [...approvedByVersion.keys(), ...UNAPPROVED_PROBES.filter((version) => !approvedByVersion.has(version))];
  for (const version of identifiers) {
    const reply = await request(ctx.queryBase, `${ctx.queryBase}/streams`, {
      token: ctx.ownerToken,
      query: { ...ctx.ownerReadScope },
      headers: { "PDPP-Version": version },
    });
    const selected = reply.headers.get("pdpp-version");
    const refused = reply.status === 400 && object(object(reply.json).error).code === "unsupported_version";
    if (reply.status === 200 && selected === version) {
      const location = input.documentUrl(version);
      const document = location ? await requestBytes(ctx.queryBase, location, { token: ctx.ownerToken, query: { ...ctx.ownerReadScope } }) : undefined;
      const approvedContract = approvedByVersion.get(version);
      if (document?.status === 200) {
        served.push({ digest: sha256(document.body), version, compatibleWithCore01: approvedContract?.compatibleWithCore01 ?? version === "0.1" });
      } else if (approvedContract) {
        // A contract the owner approved and the product answers under, whose document the suite cannot read: not observed.
        conclusive = false;
      } else {
        // A contract nobody approved is served, whether or not its document can be read.
        served.push({ digest: sha256(`served-without-document\u0000${version}`), version, compatibleWithCore01: false });
      }
    } else if (!refused) {
      // Neither served under its own identifier nor refused as unsupported (a substitution, an error, a throttle).
      conclusive = false;
    }
  }
  return {
    provenance: "independently-observed-release",
    releaseDigest: input.releaseDigest,
    observationId: observerIdentity(run, "contract-inventory"),
    inventoryComplete: conclusive,
    approved,
    served,
  };
}
