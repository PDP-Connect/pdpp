// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Operator control: stop the disposable server, copy its whole data directory, start it; later stop it, put that copy
// back as the whole data directory, start it. Any operator of any product can do this with ordinary file copies, so it is
// a kit member. Nothing here touches product code, moves a clock, edits a stored value or picks one checkpoint out of the
// history: a restored store holds exactly what it held when the copy was taken, so a checkpoint issued after the copy
// names history it never held (Core 315, 601, 2599).
//
// The hook arranges state and observes files. It never answers for the product: every verdict rests on what the
// restarted server says over its ordinary routes. The copy sits next to the data directory, never inside it, and the
// launcher removes it when the throwaway server closes (vana-ps-disposable.ts).

import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  RecordOperatorFixture,
  ResourceReferenceFixture,
  WholeStoreBackup,
} from "@pdpp/conformance-suite";
import { disposableAt, type DisposableHandle } from "./vana-ps-operator-log.ts";

/** Where the copies of one throwaway server's data directory are kept. */
export const wholeStoreCopies = (stateDir: string): string => `${stateDir}.whole-store-copies`;

/** `capture` and `restore` for one throwaway server, through the launcher's own stop-change-start restart. */
export function wholeStoreBackup(handle: Pick<DisposableHandle, "restart">): WholeStoreBackup {
  const taken = new Set<string>();
  return {
    capture: async () => {
      const id = `copy-${randomUUID()}`;
      await handle.restart(async (stateDir) => {
        const dir = join(wholeStoreCopies(stateDir), id);
        await mkdir(dir, { recursive: true });
        await cp(stateDir, dir, { recursive: true });
        taken.add(id);
      });
      return id;
    },
    restore: async (id) => {
      if (!taken.has(id)) throw new Error("That copy was not taken from this disposable server");
      await handle.restart(async (stateDir) => {
        // Nothing of the later state stays beside the copy: the whole directory is replaced.
        for (const name of await readdir(stateDir)) await rm(join(stateDir, name), { recursive: true, force: true });
        await cp(join(wholeStoreCopies(stateDir), id), stateDir, { recursive: true });
      });
    },
  };
}

/** The whole-store copy and restore of the throwaway server at `base`, or undefined when `base` is not one. */
export function wholeStoreAt(base: string): WholeStoreBackup | undefined {
  const handle = disposableAt(base.replace(/\/$/u, ""));
  return handle ? wholeStoreBackup(handle) : undefined;
}

/** The reference fixture with the whole-store member in its sync controls, when the server is a throwaway one. */
export function withReferenceWholeStore(
  base: string,
  open: () => Promise<ResourceReferenceFixture | null>,
): () => Promise<ResourceReferenceFixture | null> {
  return async () => {
    const fixture = await open();
    const wholeStore = wholeStoreAt(base);
    return fixture?.sync && wholeStore ? { ...fixture, sync: { ...fixture.sync, wholeStore } } : fixture;
  };
}

/** The producer fixture with the whole-store member, when the server is a throwaway one. */
export function withOperatorWholeStore<Args extends unknown[]>(
  base: string,
  open: (...args: Args) => Promise<RecordOperatorFixture | null>,
): (...args: Args) => Promise<RecordOperatorFixture | null> {
  return async (...args) => {
    const fixture = await open(...args);
    const wholeStore = wholeStoreAt(base);
    return fixture && wholeStore ? { ...fixture, wholeStore } : fixture;
  };
}
