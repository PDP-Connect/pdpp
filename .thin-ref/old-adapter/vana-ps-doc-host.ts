// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The test machine's shared document host: one document server and one public Quick Tunnel per machine, kept up by the
// offload tooling (doctunnel.sh), not by the run. A run used to open its own tunnel; with many runs at once the tunnel
// provider refused them (HTTP 429), so hosted-identity cases passed or not by which shard won a tunnel.
//
// The machine writes its current state to a JSON file (PDPP_VANA_CLIENT_DOCUMENT_HOST):
//   { "origin": "https://<name>.trycloudflare.com", "docroot": "<dir>", "checkedAt": "<ISO time>" }
// The address changes when the tunnel restarts, so it is read each time a run opens a host, never cached. A missing,
// stale or unreachable host gives no document host: the cases that need one read Not run naming that input. There is
// no per-run tunnel fallback.
//
// Each opened host is a directory of its own, docroot/r/<random id>/, so parallel runs never see each other's
// documents or fetches. The server appends one line per fetch of a path (time, path, requester) to
// docroot/log/<path>.log, leaving out requests that carry the readiness-probe header; `fetches` counts those lines.

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DocumentHost } from "./vana-ps-hosted-identity.ts";

/** The machine refreshes `checkedAt` every 30 s while its tunnel answers; older than this, the host is down. */
const STALE_MS = 3 * 60_000;
const PROBE_HEADER = "x-conformance-readiness-probe";
const REACH_MS = 20_000;

interface HostState {
  readonly origin: string;
  readonly docroot: string;
  readonly checkedAt: string;
}

function readState(file: string, now: number): HostState | undefined {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as Partial<HostState>;
    const checked = Date.parse(String(value.checkedAt));
    return typeof value.origin === "string" && /^https:\/\//u.test(value.origin) && typeof value.docroot === "string" &&
      Number.isFinite(checked) && now - checked < STALE_MS
      ? (value as HostState)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The log file the machine's server writes for one document path (doctunnel-server.mjs, logName). */
export function fetchLogName(docroot: string, path: string): string {
  return join(docroot, "log", `${path.slice(1).replaceAll("/", "__")}.log`);
}

/** The machine's current public origin, or undefined when its state is missing or stale. */
export function sharedDocumentOrigin(stateFile: string): string | undefined {
  return readState(stateFile, Date.now())?.origin;
}

/** Open this run's part of the machine's document host, or undefined when the machine has none answering now. */
export async function openSharedDocumentHost(stateFile: string, http: typeof fetch = fetch): Promise<DocumentHost | undefined> {
  const state = readState(stateFile, Date.now());
  if (!state) return undefined;
  // The machine probes through the public address itself; this run checks once more that it reaches it too.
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
 * The same host without the reachability probe, for a caller that must answer at once (the target factory is
 * synchronous). The machine refreshes the state it is read from every 30 s while its tunnel answers, and a state older
 * than STALE_MS is no host, so a returned host was answering within the last three minutes.
 */
export function openSharedDocumentHostNow(stateFile: string): DocumentHost | undefined {
  const state = readState(stateFile, Date.now());
  return state ? hostFor(state) : undefined;
}

function hostFor(state: HostState): DocumentHost {
  const id = randomUUID();
  const directory = join(state.docroot, "r", id);
  mkdirSync(directory, { recursive: true });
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
      return { path, set: (value) => writeFileSync(file, value), drop: () => rmSync(file, { force: true }) };
    },
    close: async () => {
      rmSync(directory, { recursive: true, force: true });
      for (const log of logs) rmSync(log, { force: true });
    },
  };
}
