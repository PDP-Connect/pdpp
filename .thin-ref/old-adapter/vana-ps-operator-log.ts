// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a throwaway Personal Server writes for its operator, read back through the launcher.
//
// The launcher starts the server as a child process. Whatever that process writes to its standard output or error is
// its operator log; the launcher keeps it in memory and nothing else touches it. The kit never reads the server's
// store, and it keeps no raw line: a reader asks for the lines written inside one window and for the few members of a
// diagnostic it knows by name. A line is kept with the time it reached the launcher, so a request's window (the
// recording proxy's own times for that request) picks out what the server said while it answered.

/** The longest log kept for one server. Older text is dropped first. */
const KEEP_BYTES = 4 * 1024 * 1024;

interface Chunk {
  readonly at: number;
  readonly text: string;
}

export interface OperatorLog {
  /** Text the server wrote, with the launcher's clock (ms) when it arrived. */
  readonly push: (text: string, at?: number) => void;
  /** Every chunk that arrived in `[from, to]` (ms on the launcher's clock), joined. */
  readonly between: (from: number, to: number) => string;
}

export function createOperatorLog(now: () => number = Date.now): OperatorLog {
  const chunks: Chunk[] = [];
  let size = 0;
  return {
    push: (text, at = now()) => {
      chunks.push({ at, text });
      size += text.length;
      while (size > KEEP_BYTES && chunks.length > 1) {
        size -= chunks.shift()?.text.length ?? 0;
      }
    },
    between: (from, to) =>
      chunks
        .filter((chunk) => chunk.at >= from && chunk.at <= to)
        .map((chunk) => chunk.text)
        .join(""),
  };
}

/** The throwaway servers the launcher has open, by the origin a family reaches them at. */
import type { OutboundTrace } from "./vana-ps-clock-process.ts";

export interface DisposableHandle {
  /** Exact case of a disposable observation, when the launcher independently established it. */
  readonly caseId?: string;
  /** The throwaway server's own data directory, which the launcher created; a control may read its files from outside the product. */
  readonly stateDir?: string;
  readonly operatorLog: OperatorLog;
  /** Repeat requests are available only to the matched minimum-comparison case. */
  readonly minimumCollection?: true;
  /** Present when the launcher traced the server's outbound connections from outside the process. */
  readonly outbound?: OutboundTrace;
  /** Stop the server, let `whileStopped` change its data directory, start it (the launcher's own restart). */
  readonly restart: (whileStopped?: (stateDir: string) => Promise<void>) => Promise<void>;
  /** The server's own recording proxy: what each request was and what the server answered. */
  readonly proxy: {
    /** The origin of the server behind the proxy, for a read that must not wait on this process's own event loop. */
    readonly upstream: () => string;
    readonly exchanges: () => readonly {
      readonly id: number;
      readonly method: string;
      readonly path: string;
      readonly requestHeaders: Readonly<Record<string, string | string[] | undefined>>;
      readonly receivedAt: number;
      readonly status?: number;
      readonly responseHeaders?: Readonly<Record<string, string | string[] | undefined>>;
      readonly respondedAt?: number;
    }[];
    readonly afterNextAnswer: (
      match: (request: {
        readonly method: string;
        readonly path: string;
        readonly forwardedHeaders: readonly string[];
      }) => boolean,
      hook: (answer: { readonly status: number }) => Promise<"relay" | "drop">
    ) => { readonly done: Promise<boolean>; readonly disarm: () => void };
  };
}

const handles = new Map<string, DisposableHandle>();

export const registerDisposable = (origin: string, handle: DisposableHandle): void => {
  handles.set(origin, handle);
};
export const unregisterDisposable = (origin: string): void => {
  handles.delete(origin);
};
export const disposableAt = (origin: string): DisposableHandle | undefined => handles.get(origin);

/** The message the Personal Server's resource routes log when they leave a record out because its stored time is invalid. */
export const INVALID_STORED_TIME_MESSAGE = "PDPP read excluded a record: stored consent-time value is not a valid time";

export interface InvalidTimeReport {
  readonly field: string;
  readonly id: string;
  readonly stream: string;
}

const member = (block: string, name: string): string | undefined => {
  // The pretty form (`    stream: "notes"`) and the JSON form (`"stream":"notes"`).
  const pretty = new RegExp(`(?:^|\\n)\\s*${name}:\\s*"((?:[^"\\\\]|\\\\.)*)"`, "u").exec(block);
  if (pretty?.[1] !== undefined) return pretty[1];
  const json = new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, "u").exec(block);
  return json?.[1];
};

/**
 * The invalid-stored-time diagnostics in `text`: the record's stream, key and field, nothing else. An entry is the
 * message line and the members after it up to the next entry. A value is never read: the server does not write one.
 */
export function invalidTimeReports(text: string): InvalidTimeReport[] {
  const reports: InvalidTimeReport[] = [];
  let from = text.indexOf(INVALID_STORED_TIME_MESSAGE);
  while (from !== -1) {
    const next = text.indexOf(INVALID_STORED_TIME_MESSAGE, from + INVALID_STORED_TIME_MESSAGE.length);
    // A JSON entry is one line holding the members and the message; the pretty form puts the members on the lines
    // after the message line. Either way the entry runs from its message's line to the line of the next message.
    const lineStart = text.lastIndexOf("\n", from) + 1;
    const end = next === -1 ? text.length : text.lastIndexOf("\n", next) + 1;
    const block = text.slice(lineStart, Math.max(end, lineStart));
    const stream = member(block, "stream");
    const id = member(block, "recordKey");
    const field = member(block, "field");
    if (stream !== undefined && id !== undefined && field !== undefined) reports.push({ field, id, stream });
    from = next;
  }
  return reports;
}

/** The message the Personal Server's resource routes log when a read ends in a server fault (pdpp-records.ts `logApiError`). */
export const API_ERROR_MESSAGE = "PDPP resource server error";

export interface ApiErrorReport {
  readonly requestId: string;
  readonly errorCode: string;
  /** The fault's own message, as the server wrote it ("database disk image is malformed"). */
  readonly message: string;
}

/**
 * The server-fault entries in `text`: the request the entry names, its error code and the fault's own message. The
 * server writes route, request id, code and the error's name, message and stack, never a header, token or record.
 */
export function apiErrorReports(text: string): ApiErrorReport[] {
  const reports: ApiErrorReport[] = [];
  let from = text.indexOf(API_ERROR_MESSAGE);
  while (from !== -1) {
    const next = text.indexOf(API_ERROR_MESSAGE, from + API_ERROR_MESSAGE.length);
    const lineStart = text.lastIndexOf("\n", from) + 1;
    const end = next === -1 ? text.length : text.lastIndexOf("\n", next) + 1;
    const block = text.slice(lineStart, Math.max(end, lineStart));
    const requestId = member(block, "requestId");
    const errorCode = member(block, "errorCode");
    const message = member(block, "message");
    if (requestId !== undefined && errorCode !== undefined && message !== undefined) {
      reports.push({ requestId, errorCode, message });
    }
    from = next;
  }
  return reports;
}
