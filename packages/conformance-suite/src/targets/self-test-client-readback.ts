// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which client-reported value a case consumed. A client case can judge a client from what the suite's own peer saw or
// served, or from what the client itself returns to the suite: an action's `ok` and `status`, the record ids it says it
// read, the copy it stored, the output its application showed, its held-data model. The second kind is the client's
// own account, and the contract (adapter-contract.md, D9) never lets a driver's output count toward a pass.
//
// This module hands the cases a client wrapped so that every value they take from it is noted. It is not a list of
// members known to report: it is every property read, key listing and presence test on the client and on whatever the
// client returns (at any depth, through promises, arrays, maps, sets and class instances), and every plain value a call
// returns. The one thing left out is `fixture`, the suite's own peer. A case that reads nothing here decided from the
// peer alone; a case that reads anything here has a verdict that rests, in part, on the client's own word.
//
// How: a value the client returns is handed over as a copy whose every member is a reader that notes the read, with a
// presence test and a read of an absent field noted by a proxy over the copy (so deep equality, JSON and spreading still
// see ordinary data). A value that is not plain data (a map, a class instance) cannot be watched member by member, so
// receiving it counts as a read. Not noted: a probe for `then` or `toJSON`, a symbol key, and an absent member of the
// client itself: which hooks the adapter binds is what the adapter declares, not something the client reports, while an
// absent field of a call's result is the client saying nothing, and is noted.

import type { ClientUnderTest } from "../harness/client-adapter.ts";

/** What a run read from the client's own account. Shared by every target a run makes, so the cases' reads add up. */
export class ReadbackLog {
  private readonly names = new Set<string>();
  /** Objects the suite handed to the client as arguments. A client that hands one back returns the suite's own object. */
  readonly handedIn = new WeakSet<object>();

  note(name: string): void {
    this.names.add(name);
  }

  get used(): readonly string[] {
    return [...this.names].toSorted();
  }
}

/** The suite's own peer, reached through the client under test. It is not the client's account. */
const PEER_KEY = "fixture";

type Fn = (...args: unknown[]) => unknown;

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";

const pathOf = (parent: string, key: string): string => (parent === "" ? key : `${parent}.${key}`);

const IGNORED_PROBES: ReadonlySet<string> = new Set(["then", "toJSON"]);

/** Plain data: an array or an object with no class of its own. Anything else cannot be watched member by member. */
const isPlainData = (value: object): boolean => {
  if (Array.isArray(value)) {
    return Object.getPrototypeOf(value) === Array.prototype;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** What a call hands back: a promise is awaited, a function and an object are watched, a defined plain value is a read. */
function observedResult(value: unknown, path: string, log: ReadbackLog): unknown {
  if (isPromiseLike(value)) {
    return Promise.resolve(value).then((resolved) => observedResult(resolved, path, log));
  }
  if (typeof value === "function") {
    return observedFunction(value as Fn, undefined, path, log);
  }
  if (typeof value === "object" && value !== null) {
    return observedData(value, path, log);
  }
  // An undefined return is the client saying nothing, which a case can branch on; a defined plain value is a read.
  log.note(value === undefined ? `${path} (undefined)` : path);
  return value;
}

/** What `value` holds now, as text: a client that changes an object the suite handed it shows as a different text. */
function snapshotOf(value: unknown, seen = new WeakSet<object>()): string {
  if (typeof value === "function") {
    return "[function]";
  }
  if (typeof value !== "object" || value === null) {
    return String(typeof value) + JSON.stringify(value ?? null);
  }
  if (seen.has(value)) {
    return "[cycle]";
  }
  seen.add(value);
  if (value instanceof Map) {
    return `map(${[...value].map(([key, item]) => `${snapshotOf(key, seen)}=${snapshotOf(item, seen)}`).join(",")})`;
  }
  if (value instanceof Set) {
    return `set(${[...value].map((item) => snapshotOf(item, seen)).join(",")})`;
  }
  return `{${Reflect.ownKeys(value)
    .map((key) => `${String(key)}:${snapshotOf(Reflect.get(value, key), seen)}`)
    .join(",")}}`;
}

/** Every object inside `value`, so an identity check on a value handed back still holds. */
function markHandedIn(value: unknown, log: ReadbackLog): void {
  if (typeof value !== "object" || value === null || log.handedIn.has(value)) {
    return;
  }
  log.handedIn.add(value);
  for (const member of Object.values(value)) {
    markHandedIn(member, log);
  }
}

/**
 * A call to the client. Noted as reads: a throw or a rejection (the client's own error is a signal a case can branch on),
 * and a change to any object the suite handed in as an argument (the case holds that object and would read the change).
 */
function observedFunction(fn: Fn, thisArg: unknown, path: string, log: ReadbackLog): Fn {
  return (...args) => {
    markHandedIn(args, log);
    const before = snapshotOf(args);
    const mutated = () => {
      if (snapshotOf(args) !== before) {
        log.note(`${path}() (changed an argument)`);
      }
    };
    const failed = (error: unknown): never => {
      log.note(`${path}() (threw)`);
      mutated();
      throw error;
    };
    let returned: unknown;
    try {
      returned = Reflect.apply(fn, thisArg, args);
    } catch (error) {
      return failed(error);
    }
    if (isPromiseLike(returned)) {
      return Promise.resolve(returned).then(
        (resolved) => {
          mutated();
          return observedResult(resolved, `${path}()`, log);
        },
        (error: unknown) => failed(error)
      );
    }
    mutated();
    return observedResult(returned, `${path}()`, log);
  };
}

/** A member of an observed value, as the caller receives it. `underCall`: the value came back from a call. */
function observedMember(value: unknown, owner: object, path: string, underCall: boolean, log: ReadbackLog): unknown {
  if (typeof value === "function") {
    if (underCall) {
      log.note(`${path} (function)`);
    }
    return observedFunction(value as Fn, owner, path, log);
  }
  if (typeof value === "object" && value !== null) {
    if (underCall) {
      log.note(path);
    }
    return observedData(value, path, log);
  }
  if (value !== undefined || underCall) {
    log.note(path);
  }
  return value;
}

/**
 * `value` as a copy whose every member read is noted. A value that is not plain data cannot be watched member by member,
 * so receiving it is noted as a read of its whole.
 */
function observedData(value: object, path: string, log: ReadbackLog, topLevel = false): unknown {
  if (log.handedIn.has(value)) {
    return value;
  }
  if (!isPlainData(value)) {
    log.note(`${path} (not plain data)`);
    return value;
  }
  const underCall = !topLevel && path.includes("()");
  const copy: object = Array.isArray(value) ? new Array(value.length) : Object.create(Object.getPrototypeOf(value));
  for (const key of Object.keys(value)) {
    const memberPath = pathOf(path, key);
    Object.defineProperty(copy, key, {
      configurable: true,
      enumerable: true,
      get: () => {
        const member = Reflect.get(value, key, value);
        if (topLevel && key === PEER_KEY) {
          return member;
        }
        return observedMember(member, value, memberPath, underCall, log);
      },
    });
  }
  const watched = new Proxy(copy, {
    get(target, key, receiver) {
      if (typeof key === "string" && underCall && !IGNORED_PROBES.has(key)) {
        if (!Reflect.has(target, key)) {
          log.note(`${pathOf(path, key)} (absent)`);
        } else if (key === "length" && Array.isArray(target)) {
          log.note(`${path}.length`);
        }
      }
      return Reflect.get(target, key, receiver);
    },
    // Listing the keys (Object.keys, for-in, spread, JSON) reads the names and the count the client chose.
    ownKeys(target) {
      if (underCall) {
        log.note(`${path} (keys)`);
      }
      return Reflect.ownKeys(target);
    },
    has(target, key) {
      if (typeof key === "string" && underCall && !IGNORED_PROBES.has(key)) {
        log.note(`${pathOf(path, key)} (presence)`);
      }
      return Reflect.has(target, key);
    },
  });
  return watched;
}

/** The held-data stand-in with every client it opens observed; the stand-in's own members are the suite's. */
export function observeReadback<T extends { openClient: (...args: never[]) => Promise<unknown> }>(
  standIn: T,
  log: ReadbackLog
): T {
  const openClient = standIn.openClient.bind(standIn) as (...args: unknown[]) => Promise<ClientUnderTest>;
  return {
    ...standIn,
    openClient: async (...args: unknown[]) => observedClient(await openClient(...args), log),
  } as unknown as T;
}

/** The client under test with every read of what it reports noted in `log`; its peer fixture is left alone. */
export function observedClient(client: ClientUnderTest, log: ReadbackLog): ClientUnderTest {
  return observedData(client, "", log, true) as ClientUnderTest;
}
