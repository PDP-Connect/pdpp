// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The published source declaration a collection run is judged against (contract sections 4.10 and 8.2). The suite
// fetched the subject before intake (`subject-fetch.ts`, section 7.2); this reads the streams from those bytes.

import type { FetchedSubject } from "./subject-fetch.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export interface DeclaredStream {
  readonly name: string;
  readonly primaryKey: readonly string[];
  /** The names under the stream schema's `properties`. */
  readonly properties: readonly string[];
}

export interface FetchedDeclaration {
  readonly bytes: Buffer;
  readonly streams: readonly DeclaredStream[];
}

/** The streams a SourceDeclaration (Core section 5) names, with each primary key and the properties of its schema. */
export function declaredStreams(declaration: unknown): DeclaredStream[] {
  return list(obj(declaration).streams)
    .map(obj)
    .flatMap((stream) =>
      typeof stream.name === "string"
        ? [
            {
              name: stream.name,
              primaryKey: list(stream.primary_key).filter((part): part is string => typeof part === "string"),
              properties: Object.keys(obj(obj(stream.schema).properties)),
            },
          ]
        : []
    );
}

/** The declaration in one fetched subject. Never throws: the answer is the streams or a reason. */
export function declarationFrom(subject: FetchedSubject | undefined): FetchedDeclaration | { readonly problem: string } {
  if (!subject) {
    return { problem: "the declaration was not fetched: the kit names no published source-declaration subject by that name" };
  }
  if ("problem" in subject) {
    return { problem: subject.problem };
  }
  try {
    const streams = declaredStreams(JSON.parse(subject.bytes.toString("utf8")));
    return streams.length === 0 ? { problem: "the declaration names no stream" } : { bytes: subject.bytes, streams };
  } catch (error) {
    return { problem: `the declaration could not be read: ${(error as Error).message}` };
  }
}
