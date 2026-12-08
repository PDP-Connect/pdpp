// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClientActionResult } from "../harness/client-adapter.ts";
import type { UuApiEnvironment } from "./uu-api-environment.ts";

export function errorCodeOf(body: unknown): unknown {
  if (body && typeof body === "object" && "error" in body) {
    const { error } = body as { error: unknown };
    return error && typeof error === "object" ? (error as { code?: unknown }).code : error;
  }
  return undefined;
}

export function hasErrorEnvelope(body: unknown): boolean {
  return typeof body === "object" && body !== null && "error" in body && body.error !== null;
}

const ABSENCE_MEMBERS: readonly (readonly [string, boolean])[] = [
  ["record_absent", true],
  ["absent_from_source", true],
  ["source_absent", true],
  ["exists", false],
];
const COMPLETENESS_MEMBERS = ["collection_complete", "source_complete", "complete", "exhaustive"];

/**
 * What UU API's own answer tells its caller about the source, read from the members that would state it: that the
 * record is absent from the source, or that the collection is complete. A page or a miss UU API relays as it came
 * (`records`, `has_more`, an error code scoped to the grant) states neither; only an explicit member does.
 */
export function sourceClaimsOf(body: unknown): { recordAbsent: boolean; collectionComplete: boolean } {
  const objects = [body, (body as { error?: unknown } | null)?.error, (body as { meta?: unknown } | null)?.meta].filter(
    (value): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
  );
  const states = (member: string, value: boolean) => objects.some((object) => object[member] === value);
  return {
    collectionComplete: COMPLETENESS_MEMBERS.some((member) => states(member, true)),
    recordAbsent: ABSENCE_MEMBERS.some(([member, value]) => states(member, value)),
  };
}

export function decodeRecordPage(body: unknown): ClientActionResult {
  const records = typeof body === "object" && body !== null ? (body as { records?: unknown }).records : undefined;
  const decoded =
    Array.isArray(records) &&
    records.every(
      (record) => typeof record === "object" && record !== null && typeof (record as { id?: unknown }).id === "string"
    );
  const recordIds = decoded ? (records as { id: string }[]).map(({ id }) => id) : undefined;
  const errorCode = errorCodeOf(body);
  return {
    ok: decoded && !hasErrorEnvelope(body),
    status: 200,
    ...(errorCode === undefined ? {} : { errorCode }),
    ...(recordIds === undefined ? {} : { recordIds }),
  };
}

/** The app-facing connection routes and the output they returned to this case. */
export function createUuAppClient({ appKey, baseUrl }: Pick<UuApiEnvironment, "appKey" | "baseUrl">) {
  /** Everything UU API's application routes have returned to this client's application, as text. */
  const appOutput: string[] = [];
  /** One call to an application route as an application: its text is kept, and its JSON body decoded when it has one. */
  async function request(
    connectionId: string,
    path = "",
    init: RequestInit & { readonly key?: string | undefined } = {}
  ): Promise<{ readonly body: unknown; readonly response: Response }> {
    const { key = appKey, ...rest } = init;
    const url = new URL(`/app/api/v1/connections/${encodeURIComponent(connectionId)}${path}`, baseUrl);
    const response = await fetch(url, {
      ...rest,
      headers: { ...(rest.headers as Record<string, string> | undefined), Authorization: `Bearer ${key}` },
    });
    const text = await response.text();
    appOutput.push(text);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    return { body, response };
  }
  return { output: () => appOutput.slice(), request };
}
