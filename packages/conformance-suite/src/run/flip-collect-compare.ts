// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a collection run printed, set against what the suite's upstream peer served and what the declaration says
// (contract section 4.10). Three things are read here and none is taken from the runtime's own word:
//
//   envelopes   the RECORD messages, as the runtime-record check reads them (publisher/runtime-records.ts, reused whole);
//   provenance  every record's primary-key value appears in the bytes the peer served in that run;
//   coverage    across the clean runs, every declared stream has a record and every declared property is non-null in one.

import { inspectRuntimeRecords } from "../publisher/runtime-records.ts";
import type { DocumentInspection } from "../publisher/finding.ts";
import type { DeclaredStream } from "./flip-collect-declaration.ts";
import type { Served } from "./flip-collect-peer.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});

export interface Printed {
  /** The text of a `DONE` message's status, if the runtime printed one. */
  readonly done?: { readonly status: string } | undefined;
  /** Lines that were not a JSON object, and messages printed after `DONE`. */
  readonly malformed: number;
  readonly afterDone: number;
  /** RECORD messages, each without its `type`. */
  readonly records: readonly Json[];
  /** In-scope `SKIP_RESULT` messages: the runtime's own statement that part of a stream was not collected. */
  readonly skips: number;
}

/** One RECORD message per line, as the Collection Profile prints them. A line that is not a JSON object is counted, not read. */
export function readPrinted(stdout: string): Printed {
  const records: Json[] = [];
  let done: Printed["done"];
  let malformed = 0;
  let afterDone = 0;
  let skips = 0;
  for (const line of stdout.split("\n")) {
    if (line.trim() === "") {
      continue;
    }
    let message: Json | undefined;
    try {
      const parsed: unknown = JSON.parse(line);
      message = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Json) : undefined;
    } catch {
      message = undefined;
    }
    if (!message) {
      malformed += 1;
      continue;
    }
    if (done) {
      afterDone += 1;
    }
    if (message.type === "RECORD") {
      const { type: _type, ...envelope } = message;
      records.push(envelope);
    } else if (message.type === "DONE" && !done) {
      done = { status: String(message.status ?? "") };
    } else if (message.type === "SKIP_RESULT") {
      skips += 1;
    }
  }
  return { done, malformed, afterDone, records, skips };
}

/** The envelope check over one run's records, with the declared streams the check places each record by. */
export function inspectEnvelopes(printed: Printed, streams: readonly DeclaredStream[]): DocumentInspection {
  const document = { streams: streams.map(({ name, primaryKey }) => ({ name, primary_key: primaryKey })), records: printed.records };
  return inspectRuntimeRecords(new TextEncoder().encode(JSON.stringify(document)));
}

const keyParts = (key: unknown): string[] => (Array.isArray(key) ? key : [key]).filter((part): part is string => typeof part === "string");

export interface Provenance {
  /** Records whose key value is not in any served byte, as `stream key`. */
  readonly untraced: readonly string[];
  readonly traced: number;
}

/**
 * Every key component of every record must appear in the bytes the peer sent. A component is looked for as it is and as a
 * JSON string would write it (escaped), because a recorded response may be JSON. A key the runtime derives (a hash) is
 * not in the bytes, and the contract says such a record fails: nothing here forgives it (see docs/flip-needs/collect.md).
 */
export function provenance(records: readonly Json[], served: readonly Served[]): Provenance {
  const texts = served.filter((entry) => entry.status === 200).map((entry) => entry.body.toString("utf8"));
  const found = (part: string) => {
    const escaped = JSON.stringify(part).slice(1, -1);
    return part !== "" && texts.some((text) => text.includes(part) || text.includes(escaped));
  };
  const untraced: string[] = [];
  let traced = 0;
  for (const record of records) {
    const parts = keyParts(record.key);
    if (parts.length > 0 && parts.every(found)) {
      traced += 1;
    } else {
      untraced.push(`${String(record.stream)} ${JSON.stringify(record.key)}`);
    }
  }
  return { traced, untraced };
}

export interface Coverage {
  /** Declared streams with no record in any clean run. */
  readonly emptyStreams: readonly string[];
  /** Declared properties never non-null in any record of a clean run, as `stream.property`. */
  readonly emptyProperties: readonly string[];
}

/** Coverage over the records of every clean run of one declaration (K2: an empty stream or property is never a pass). */
export function coverage(records: readonly Json[], streams: readonly DeclaredStream[]): Coverage {
  const emptyStreams: string[] = [];
  const emptyProperties: string[] = [];
  for (const stream of streams) {
    const own = records.filter((record) => record.stream === stream.name && record.op !== "delete");
    if (own.length === 0) {
      emptyStreams.push(stream.name);
      continue;
    }
    for (const property of stream.properties) {
      if (!own.some((record) => obj(record.data)[property] !== undefined && obj(record.data)[property] !== null)) {
        emptyProperties.push(`${stream.name}.${property}`);
      }
    }
  }
  return { emptyStreams, emptyProperties };
}
