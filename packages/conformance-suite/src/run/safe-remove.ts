// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Every recursive delete in the run command, and in its tests, goes through this file (a test reads the sources and fails
// on any other). A delete is allowed only inside a folder this code made itself: a `Root` is a real folder, made by this
// user, named with a fixed prefix, holding a marker file with a value only its maker knows. A path that is empty, relative,
// the root's parent, outside the root, or reached through a link out of the root is refused, and nothing is deleted.

import { randomBytes } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const MARKER = ".pdpp-root";

export class RemovalRefused extends Error {}

export class Root {
  readonly path: string;
  readonly prefix: string;
  readonly proof: string;

  private constructor(path: string, prefix: string, proof: string) {
    this.path = path;
    this.prefix = prefix;
    this.proof = proof;
  }

  /** A new folder under `parent` (the temp folder by default), with the marker that lets it be removed later. */
  static make(prefix: string, proof: string = randomBytes(8).toString("hex"), parent: string = tmpdir()): Root {
    if (!prefix.endsWith("-") || prefix.length < 4) {
      throw new RemovalRefused(`a root needs a prefix of at least 4 characters ending in "-", not ${JSON.stringify(prefix)}`);
    }
    const path = mkdtempSync(join(parent, prefix));
    writeFileSync(join(path, MARKER), `${proof}\n`, { mode: 0o600, flag: "wx" });
    return new Root(path, prefix, proof);
  }

  /** A folder some earlier call made (a ledger names it). Refused unless the prefix and the marker match. */
  static adopt(path: string, prefix: string, proof: string): Root {
    const root = new Root(resolve(path), prefix, proof);
    root.check();
    return root;
  }

  /** The folder is a real folder, made by this user, with this prefix and this marker. Throws if not. */
  check(): string {
    if (!(isAbsolute(this.path) && basename(this.path).startsWith(this.prefix) && basename(this.path).length > this.prefix.length)) {
      throw new RemovalRefused(`${JSON.stringify(this.path)} is not a folder this code made (name)`);
    }
    let marker: string;
    try {
      const info = lstatSync(this.path);
      if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid?.()) {
        throw new RemovalRefused(`${this.path} is not a real folder owned by this user`);
      }
      marker = readFileSync(join(this.path, MARKER), "utf8").trim();
    } catch (error) {
      if (error instanceof RemovalRefused) {
        throw error;
      }
      throw new RemovalRefused(`${this.path} is missing or has no marker of this code (${(error as NodeJS.ErrnoException).code ?? "unreadable"})`, { cause: error });
    }
    if (marker !== this.proof) {
      throw new RemovalRefused(`${this.path} does not carry this run's marker`);
    }
    return realpathSync(this.path);
  }

  /** Delete `target`, which must be strictly inside the root. A missing target is not an error. */
  remove(target: string): boolean {
    if (typeof target !== "string" || target === "") {
      throw new RemovalRefused("no path to remove");
    }
    const real = this.check();
    const absolute = resolve(this.path, target);
    const inside = relative(this.path, absolute);
    if (inside === "" || inside === MARKER || inside.startsWith("..") || isAbsolute(inside)) {
      throw new RemovalRefused(`${absolute} is not inside ${this.path}`);
    }
    // The parent is looked up through its links: a link in the middle of the path must not lead out of the root.
    let parent: string;
    try {
      parent = realpathSync(dirname(absolute));
    } catch {
      return false;
    }
    if (!(parent === real || parent.startsWith(`${real}${sep}`))) {
      throw new RemovalRefused(`${absolute} is reached through a link that leaves ${this.path}`);
    }
    try {
      lstatSync(absolute);
    } catch {
      return false;
    }
    // rmSync removes a link as a link; it never follows it.
    rmSync(absolute, { recursive: true, force: true });
    return true;
  }

  /** Delete the root itself. */
  dispose(): void {
    this.check();
    rmSync(this.path, { recursive: true, force: true });
  }
}

/**
 * Delete one entry that is not a folder (a file, a link as a link, a socket) inside `folder`. The entry's parent, resolved,
 * must be `folder` or inside it, and a folder is refused: this is the single-entry delete the result folder's final pass
 * needs, and it cannot reach what a recursive delete could.
 */
export function unlinkEntry(folder: string, entry: string): void {
  const root = realpathSync(resolve(folder));
  const parent = realpathSync(dirname(resolve(entry)));
  const inside = relative(root, parent);
  if (inside.startsWith("..") || isAbsolute(inside)) {
    throw new RemovalRefused(`${basename(entry)} is not inside the folder`);
  }
  const info = lstatSync(resolve(entry));
  if (info.isDirectory()) {
    throw new RemovalRefused(`${basename(entry)} is a folder; unlinkEntry removes no folder`);
  }
  unlinkSync(join(parent, basename(entry)));
}

/**
 * Delete one empty folder inside `folder`: a real folder (never a link), strictly inside `folder`, holding nothing.
 * This is the empty-folder counterpart of `unlinkEntry`, for a command that made folders in a place it does not own
 * (kit-test's `node_modules/@pdpp` in the operator's kit) and must take only its own, only once they are empty.
 */
export function removeEmptyFolder(folder: string, entry: string): void {
  const root = realpathSync(resolve(folder));
  const target = resolve(entry);
  const inside = relative(root, target);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
    throw new RemovalRefused(`${basename(entry)} is not inside the folder`);
  }
  const parent = realpathSync(dirname(target));
  if (!(parent === root || parent.startsWith(`${root}${sep}`))) {
    throw new RemovalRefused(`${basename(entry)} is reached through a link that leaves the folder`);
  }
  const info = lstatSync(join(parent, basename(target)));
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new RemovalRefused(`${basename(entry)} is not a real folder; removeEmptyFolder removes only an empty folder`);
  }
  if (readdirSync(join(parent, basename(target))).length !== 0) {
    throw new RemovalRefused(`${basename(entry)} is not empty`);
  }
  rmdirSync(join(parent, basename(target)));
}
