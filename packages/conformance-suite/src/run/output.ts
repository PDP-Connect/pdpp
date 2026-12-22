// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The one place the run command writes its result, and the one place that decides what is a secret.
//
// THE RULE
//   Secret values: the run token; the value of every name given with `--pass-env`; every string value the launcher's
//   `env` prints; the key of the run's ledger. Each is at least 4 characters (a shorter value cannot be hidden in a log
//   and is refused where the run would have to hide it).
//   Where a secret may exist: in memory of the suite and the watchdog; in the environment of the launcher and the
//   executor's child (the ones it was passed to); and in the private fence folder (0700, outside the result folder),
//   which is removed after a confirmed cleanup.
//   Where a secret must never be: in the result folder, in any file name, and in anything the command prints.
//   How it is enforced: every file in the result folder is written through `ResultFolder.put`, every message the command
//   prints goes through `Redactor.text`, and `ResultFolder.seal` reads the whole folder once more at the end and hides
//   any secret in a file the executor's child wrote by itself. Hiding covers the secret as written, JSON-escaped,
//   URL-encoded, as base64 (both alphabets), as hex, and each line of a multi-line secret.
//
// Also here: `writePrivate`, the one function that writes the private files (ledger, key, secrets, raw launcher logs).

import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { CORE_RECORDS } from "../requirements/records/index.ts";
import { unlinkEntry } from "./safe-remove.ts";
import { basename, dirname, join, resolve, sep } from "node:path";

export const REDACTED = "«redacted»";
export const MIN_SECRET = 4;

/**
 * True for a value that is part of the suite's own requirement text. Hiding it would rewrite that text, and the finished
 * assessment would then be refused as not worded as in the catalogue, so a run refuses such a value before it starts.
 */
export function inRequirementText(value: string): boolean {
  return CORE_RECORDS.some(({ text }) => text.includes(value));
}

/** Every form a secret is hidden in. Longest first, so a form that contains another is replaced whole. */
export function variantsOf(secret: string): string[] {
  const forms = new Set<string>([secret]);
  forms.add(JSON.stringify(secret).slice(1, -1));
  forms.add(encodeURIComponent(secret));
  const bytes = Buffer.from(secret, "utf8");
  forms.add(bytes.toString("base64"));
  forms.add(bytes.toString("base64").replaceAll("=", ""));
  forms.add(bytes.toString("base64url"));
  forms.add(bytes.toString("hex"));
  if (secret.includes("\n")) {
    for (const line of secret.split(/\r?\n/u)) {
      // A line of a multi-line secret is a secret of its own, in every form: a log shows one line at a time.
      if (line.trim().length >= MIN_SECRET) {
        for (const form of variantsOf(line.trim())) {
          forms.add(form);
        }
      }
    }
  }
  return [...forms].filter((form) => form.length >= MIN_SECRET).sort((a, b) => b.length - a.length);
}

export class Redactor {
  private readonly secrets = new Set<string>();
  private forms: string[] = [];
  private onLearn: ((all: readonly string[]) => void) | undefined;

  /** `onLearn` is told the whole set each time it grows, so a second process can be given it. */
  constructor(onLearn?: (all: readonly string[]) => void, initial: readonly string[] = []) {
    this.onLearn = onLearn;
    for (const value of initial) {
      this.add(value);
    }
  }

  /** Start telling `onLearn` what is known, now and each time it grows. */
  bind(onLearn: (all: readonly string[]) => void): void {
    this.onLearn = onLearn;
    onLearn([...this.secrets]);
  }

  private add(value: string): boolean {
    if (typeof value !== "string" || value.length < MIN_SECRET || this.secrets.has(value)) {
      return false;
    }
    this.secrets.add(value);
    this.forms = [...new Set([...this.forms, ...variantsOf(value)])].sort((a, b) => b.length - a.length);
    return true;
  }

  /** Remember a secret. Returns true when it is new. */
  learn(value: string): boolean {
    const added = this.add(value);
    if (added) {
      this.onLearn?.([...this.secrets]);
    }
    return added;
  }

  get all(): readonly string[] {
    return [...this.secrets];
  }

  /** The forms to look for in raw bytes. */
  get formBuffers(): Buffer[] {
    return this.forms.map((form) => Buffer.from(form, "utf8"));
  }

  text(text: string): string {
    let masked = text;
    for (const form of this.forms) {
      if (masked.includes(form)) {
        masked = masked.split(form).join(REDACTED);
      }
    }
    return masked;
  }

  /** One path segment: a name is hidden the same way, and never gains a separator. */
  name(segment: string): string {
    return this.text(segment).split(sep).join("_");
  }

  /** What the command prints. */
  say(stream: NodeJS.WriteStream, text: string): void {
    stream.write(plain(this.text(text)));
  }
}

/** What a terminal must not be handed: escape sequences and other control characters (a newline and a tab stay). */
function plain(text: string): string {
  let shown = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const control = code < 0x20 || (code >= 0x7f && code <= 0x9f);
    shown += control && char !== "\n" && char !== "\t" && char !== "\r" ? "?" : char;
  }
  return shown;
}

/**
 * Every line the command prints goes through here: control characters are removed, and when a redactor is given its secrets
 * are hidden. The static test in run-output.test.ts fails on a print anywhere else.
 */
export function printOut(text: string, redact?: Redactor): void {
  process.stdout.write(plain(redact ? redact.text(text) : text));
}
export function printErr(text: string, redact?: Redactor): void {
  process.stderr.write(plain(redact ? redact.text(text) : text));
}

/** Write a file only this user reads, under a name nobody can guess, then rename it into place. */
export function writePrivate(path: string, text: string, mode = 0o600): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temp, text, { mode, flag: "wx" });
  renameSync(temp, path);
}

/** A file of the result folder. Reading is free; writing is `put`. */
export class ResultFolder {
  readonly root: string;
  readonly redact: Redactor;

  constructor(root: string, redact: Redactor) {
    this.root = resolve(root);
    this.redact = redact;
  }

  /**
   * Write `text` to `relative` under the folder, hidden and atomically. The path may not leave the folder or pass through
   * a link; a link already at the destination is replaced, never written through.
   */
  put(relativePath: string, text: string, mode = 0o644): string {
    const at = this.walk(relativePath, false);
    const temp = `${at}.${randomBytes(6).toString("hex")}.tmp`;
    writeFileSync(temp, this.redact.text(text), { mode, flag: "wx" });
    renameSync(temp, at);
    return at;
  }

  /** A folder of the result folder (made if missing), reached without passing a link. Returns its path. */
  dir(relativePath: string): string {
    return this.walk(relativePath, true);
  }

  private walk(relativePath: string, wholePath: boolean): string {
    const segments = relativePath.split(/[\\/]+/u).filter((part) => part !== "");
    if (segments.length === 0 || segments.some((part) => part === "." || part === "..")) {
      throw new Error(`refused to write ${JSON.stringify(relativePath)}: the path is empty or leaves the result folder`);
    }
    let at = this.root;
    for (const [index, part] of segments.entries()) {
      at = join(at, this.redact.name(part));
      if (index === segments.length - 1 && !wholePath) {
        break;
      }
      try {
        const info = lstatSync(at);
        if (info.isSymbolicLink() || !info.isDirectory()) {
          throw new Error(`refused to write ${JSON.stringify(relativePath)}: ${basename(at)} is a link or a file where a folder belongs`);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
        mkdirSync(at, { mode: 0o755 });
      }
    }
    return at;
  }

  putJson(relativePath: string, value: unknown): string {
    return this.put(relativePath, `${JSON.stringify(value, null, 2)}\n`);
  }

  /**
   * Read every file under the folder once more and hide any secret in a file this process did not write (the executor's
   * child writes its own). A file or folder whose name holds a secret is renamed. A link, a socket or any other entry that is
   * not a plain file or folder is removed: it could point at a private file, and nothing can be shown through it. An entry
   * that cannot be read or cannot be removed is a problem the caller must treat as a failed run: the folder is not known
   * to be free of secrets. `changed` counts what was hidden, renamed or removed.
   */
  seal(sub = ""): { changed: number; problems: string[] } {
    const result = { changed: 0, problems: [] as string[] };
    const forms = this.redact.formBuffers;
    this.sealDir(join(this.root, sub), forms, result);
    return result;
  }

  private sealDir(directory: string, forms: readonly Buffer[], result: { changed: number; problems: string[] }): void {
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      result.problems.push(`the folder ${this.redact.name(basename(directory))} could not be read: ${(error as NodeJS.ErrnoException).code ?? "error"}`);
      return;
    }
    for (const entry of entries) {
      let path = join(directory, entry.name);
      const label = this.redact.name(entry.name);
      if (!(entry.isFile() || entry.isDirectory())) {
        // A link, a socket, a pipe, a device: removed, never opened and never followed.
        try {
          unlinkEntry(this.root, path);
          result.changed += 1;
        } catch (error) {
          result.problems.push(`${label} is not a plain file and could not be removed: ${(error as Error).message}`);
        }
        continue;
      }
      if (label !== entry.name && forms.length > 0) {
        let target = join(directory, label);
        for (let n = 1; exists(target); n += 1) {
          target = join(directory, `${label}.${n}`);
        }
        try {
          renameSync(path, target);
          path = target;
          result.changed += 1;
        } catch (error) {
          result.problems.push(`${label} holds a secret in its name and could not be renamed: ${(error as NodeJS.ErrnoException).code ?? "error"}`);
          continue;
        }
      }
      if (entry.isDirectory()) {
        this.sealDir(path, forms, result);
        continue;
      }
      try {
        const bytes = readFileSync(path);
        if (forms.some((form) => bytes.includes(form))) {
          const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
          writeFileSync(temp, this.redact.text(bytes.toString("utf8")), { mode: lstatSync(path).mode % 0o1000, flag: "wx" });
          renameSync(temp, path);
          result.changed += 1;
        }
      } catch (error) {
        // A file that cannot be read cannot be shown either: remove it, and say so.
        try {
          unlinkEntry(this.root, path);
          result.problems.push(`${label} could not be read (${(error as NodeJS.ErrnoException).code ?? "error"}) and was removed`);
        } catch {
          result.problems.push(`${label} could not be read and could not be removed`);
        }
      }
    }
  }
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Writes only the separately requested `pins --out` JSON, outside the run result-folder protocol. */
export function writePinsOutput(path: string, text: string): void {
  writeFileSync(path, text);
}
