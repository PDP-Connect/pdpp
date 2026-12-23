// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The public HTTPS document host a run publishes client metadata documents on (adapter contract /3, section 4.3: a
// client "registered by a client metadata document the suite publishes"). A product that identifies a client by the URL
// of its document fetches that URL over the public internet, and refuses a loopback or private address, so the suite's
// own listener cannot serve it. The test machine keeps one document host up; the run does not start one.
//
// The run is given the host as one input: the environment variable named by DOCUMENT_HOST_ENV holds the path of a JSON
// state file the machine rewrites while the host answers:
//   { "origin": "https://<host>", "docroot": "<directory>", "checkedAt": "<ISO time>" }
// The public address changes when the host restarts, so the file is read each time a run opens a host, never cached. A
// missing, stale or unreachable host is no host: the cases that need one stop naming this input. The run never opens a
// host of its own.
//
// Each opened host is a directory of its own, `<docroot>/r/<random id>/`, so parallel runs never see each other's
// documents or fetches. The machine's server appends one line per fetch of a path to `<docroot>/log/<path>.log`,
// leaving out requests that carry the readiness-probe header; `fetches` counts those lines. A count is the host's
// record that the product fetched a document, never a verdict.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Root, unlinkEntry } from "./safe-remove.ts";

/** The environment variable that names the state file of the machine's document host. */
export const DOCUMENT_HOST_ENV = "PDPP_RUN_DOCUMENT_HOST";

/** The machine refreshes `checkedAt` every 30 s while its host answers; a state older than this means the host is down. */
const STALE_MS = 3 * 60_000;
const PROBE_HEADER = "x-conformance-readiness-probe";
const REACH_MS = 20_000;

interface HostState {
  readonly origin: string;
  readonly docroot: string;
  readonly checkedAt: string;
}

/** One document a run published: its path on the host, its public address, and how to change or remove it. */
export interface PublishedDocument {
  readonly drop: () => void;
  readonly path: string;
  readonly set: (body: string) => void;
  readonly url: string;
}

/** One run's part of a document host. */
export interface DocumentHost {
  readonly close: () => Promise<void>;
  /** Requests for a document path that the machine's own readiness probe did not make. */
  readonly fetches: (path: string) => number;
  readonly publicOrigin: string;
  readonly publish: (body: string) => PublishedDocument;
}

function readState(file: string, now: number): HostState | undefined {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as Partial<HostState>;
    const checked = Date.parse(String(value.checkedAt));
    return typeof value.origin === "string" && /^https:\/\//u.test(value.origin) && typeof value.docroot === "string" && Number.isFinite(checked) && now - checked < STALE_MS
      ? (value as HostState)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The log file the machine's server writes for one document path. */
export function fetchLogName(docroot: string, path: string): string {
  return join(docroot, "log", `${path.slice(1).replaceAll("/", "__")}.log`);
}

/** The state file this run was given, or undefined when it was given none. */
export function documentHostStateFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env[DOCUMENT_HOST_ENV];
  return value === undefined || value === "" ? undefined : value;
}

/** The machine's current public origin, or undefined when its state is missing or stale. */
export function currentDocumentOrigin(stateFile: string): string | undefined {
  return readState(stateFile, Date.now())?.origin;
}

function hostFor(state: HostState): DocumentHost {
  // The run's documents live in a folder made by Root, so the only recursive delete is Root's own (safe-remove.ts).
  const parent = join(state.docroot, "r");
  mkdirSync(parent, { recursive: true });
  const root = Root.make("doc-", undefined, parent);
  const id = basename(root.path);
  const directory = root.path;
  const logs: string[] = [];
  let next = 0;
  return {
    publicOrigin: state.origin,
    fetches: (path) => {
      try {
        return readFileSync(fetchLogName(state.docroot, path), "utf8").split("\n").filter(Boolean).length;
      } catch {
        return 0;
      }
    },
    publish: (body) => {
      const name = `client-metadata-${++next}.json`;
      const path = `/r/${id}/${name}`;
      const file = join(directory, name);
      logs.push(fetchLogName(state.docroot, path));
      writeFileSync(file, body);
      return { path, url: `${state.origin}${path}`, set: (value) => writeFileSync(file, value), drop: () => root.remove(name) };
    },
    close: async () => {
      root.dispose();
      for (const log of logs) {
        try {
          unlinkEntry(dirname(log), basename(log));
        } catch {
          // A log the machine's server never wrote is not there to remove.
        }
      }
    },
  };
}

/** Open this run's part of the machine's document host, or undefined when the machine has none answering now. */
export async function openDocumentHost(stateFile: string, http: typeof fetch = fetch): Promise<DocumentHost | undefined> {
  const state = readState(stateFile, Date.now());
  if (!state) return undefined;
  // The machine probes its own public address; the run checks once more that it reaches the address too.
  const deadline = Date.now() + REACH_MS;
  for (;;) {
    const ok = await http(`${state.origin}/ready`, { headers: { [PROBE_HEADER]: "1" }, signal: AbortSignal.timeout(5_000) })
      .then((reply) => reply.status === 200)
      .catch(() => false);
    if (ok) break;
    if (Date.now() > deadline) return undefined;
    await new Promise((done) => setTimeout(done, 1_000));
  }
  return hostFor(state);
}

/**
 * The run's document host, opened on first use and kept while the machine still names the same public origin. When the
 * machine's address changed, the next use opens a host under the new one; a directory under an old origin is left for
 * the machine's own clean-up, because a case may still be reading it. A failed open is not kept.
 */
export class SharedDocumentHost {
  private opening: Promise<DocumentHost | undefined> | undefined;
  private readonly opened: DocumentHost[] = [];

  private readonly stateFile: string;
  private readonly http: typeof fetch;

  constructor(stateFile: string, http: typeof fetch = fetch) {
    this.stateFile = stateFile;
    this.http = http;
  }

  async get(): Promise<DocumentHost | undefined> {
    const held = await this.opening;
    if (held && held.publicOrigin === currentDocumentOrigin(this.stateFile)) return held;
    this.opening = openDocumentHost(this.stateFile, this.http).then((host) => {
      if (host) this.opened.push(host);
      return host;
    });
    return await this.opening;
  }

  /** Remove every document this run published, on every origin it used. */
  async close(): Promise<void> {
    this.opening = undefined;
    const hosts = this.opened.splice(0);
    await Promise.all(hosts.map((host) => host.close()));
  }
}
