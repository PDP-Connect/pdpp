// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What an observer is given. An observer makes its own requests on the suite's own HTTP client and writes what it saw
// into a receipt the existing judges read. It is handed no capture from the product or its kit: the bytes are the
// suite's own seed, the writes are the suite's own, and the product's replies are only what is compared.

import { createHash } from "node:crypto";
import type { ResourceControls, ResourcesFamily } from "../families/resources.ts";

export interface ObserverContext {
  /** The product's query base as an absolute URL (the suite's HTTP client reads under it). */
  readonly queryBase: string;
  /** What the observers read of the seeded store: its blobs and cast, and where it has them, the owner scopes it minted. */
  readonly fixture: Pick<ResourcesFamily["fixture"], "blobs" | "cast"> &
    Partial<Pick<ResourcesFamily["fixture"], "ownerQuery" | "storedInstances">>;
  /** The owner's credential, with the query the product needs on an owner read (`ownerReadScope`). */
  readonly ownerToken?: string;
  readonly ownerReadScope?: Readonly<Record<string, string>>;
  /**
   * Where the product serves the seeded blob, when it is not the owner's `${queryBase}/blobs/<id>`: the address the
   * product gave in the record's `blob_ref` and the credential that reads it (an ordinary client's grant).
   */
  readonly blobRead?: { readonly url: string; readonly token: string; readonly query?: Readonly<Record<string, string>> };
  /** Issue a client grant through the product's own consent journey. */
  readonly grant?: ResourcesFamily["grant"];
  /** Where an observer says why it left a receipt out. */
  readonly note?: (message: string) => void;
  /** The product's own trace of its lookups, read with the operator's credential, when the kit declares the route that serves it. */
  readonly serverTrace?: import("./server-lookup-trace.ts").ServerLookupTrace;
  /** The suite's own write into the seeded store. */
  readonly write?: ResourceControls["write"];
}

export const sha256 = (value: string | Uint8Array): string => createHash("sha256").update(value).digest("hex");

/** A digest of a name that is the same inside one run and different from every other name of that run. */
export function observerIdentity(run: string, role: string): string {
  return sha256(`pdpp-conformance-observer\u0000${run}\u0000${role}`);
}

export const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

export function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
