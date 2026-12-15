// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which client-reported state a case consumed. A client case can judge a client from what the suite's own peer saw or
// served, or from what the client itself reports: the copy it stored, the output its application showed, the held-data
// model of its deployment, the record ids and source kind it says it read, the refusal it says it made. The second kind
// is the client's own account, and the contract (adapter-contract.md, D9) never lets a driver's output count toward a
// pass. This module wraps a client under test so a run records every such read; the results table then draws the
// bucket line from what the case read, not from a hand-written list.

import type { ClientUnderTest } from "../harness/client-adapter.ts";

/** The members and result fields that carry the client's own account rather than what the peer saw. */
const REPORTING_MEMBERS: ReadonlySet<string> = new Set([
  "appFacingOutput",
  "captureDisconnectFlow",
  "heldDataDeployment",
  "ordinaryCopy",
  "storedCopy",
]);
const REPORTED_FIELDS: ReadonlySet<string> = new Set(["recordIds", "refusedMember", "sourceKindRead"]);

/** What a run read from the client's own account. Shared by every target a run makes, so the cases' reads add up. */
export class ReadbackLog {
  private readonly names = new Set<string>();

  note(name: string): void {
    this.names.add(name);
  }

  get used(): readonly string[] {
    return [...this.names].toSorted();
  }
}

const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isPromise = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";

/** A copy of `value` that notes in `log` every read of a reporting member or reported field, at any depth. */
export function observeReadback<T>(value: T, log: ReadbackLog, key = ""): T {
  if (typeof value === "function") {
    const original = value as unknown as (...args: unknown[]) => unknown;
    const wrapped = (...args: unknown[]) => {
      if (REPORTING_MEMBERS.has(key)) {
        log.note(key);
      }
      const result = original(...args);
      return (isPromise(result) ? result.then((resolved) => observeReadback(resolved, log)) : observeReadback(result, log)) as unknown;
    };
    return wrapped as unknown as T;
  }
  if (!isPlain(value) || key === "fixture") {
    return value;
  }
  const copy: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(value)) {
    const observed = observeReadback(member, log, name);
    if (REPORTED_FIELDS.has(name) || (REPORTING_MEMBERS.has(name) && typeof member !== "function")) {
      Object.defineProperty(copy, name, {
        configurable: true,
        enumerable: true,
        get() {
          log.note(name);
          return observed;
        },
      });
    } else {
      copy[name] = observed;
    }
  }
  return copy as T;
}

/** The client under test with every read of its own account noted in `log`. */
export function observedClient(client: ClientUnderTest, log: ReadbackLog): ClientUnderTest {
  return observeReadback(client as unknown as Record<string, unknown>, log) as unknown as ClientUnderTest;
}
