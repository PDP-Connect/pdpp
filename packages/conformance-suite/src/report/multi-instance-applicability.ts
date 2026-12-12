// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { GuidedCapabilityAnswers } from "../cli/guided-start-catalog.ts";
import { GUIDED_CAPABILITIES, matchesGuidedCapability } from "../cli/guided-start-catalog.ts";
import type { RequirementRecord } from "../requirements/catalog.ts";
import type { DeclaredInapplicability, TargetDeclarations } from "../requirements/declared-outcomes.ts";
import type { CapabilityObservations } from "../tests/capability-consistency.ts";
import type { CaseResult } from "./result.ts";

type ResourceRead = NonNullable<CapabilityObservations["resourceRead"]>;

const object = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;

function hasDistinctHandles(value: unknown, handle: (entry: unknown) => unknown): boolean {
  if (!Array.isArray(value)) {
    return false;
  }
  const found = new Set<string>();
  for (const entry of value) {
    const candidate = handle(entry);
    if (typeof candidate === "string" && candidate.length > 0 && candidate.trim() === candidate) {
      found.add(candidate);
      if (found.size > 1) {
        return true;
      }
    }
  }
  return false;
}

const instanceId = (entry: unknown) => object(entry)?.instance_id;
const recordInstance = (entry: unknown) => {
  const record = object(entry);
  return record?.object === "record" ? record.instance_id : undefined;
};
const freshnessHasSeveral = (entry: unknown) => hasDistinctHandles(object(entry)?.freshness, instanceId);

/** Never join handles across streams, pages, owners, grants, or independent captures. */
export function readShowsMultipleInstances(read: ResourceRead): boolean {
  if (read.status !== 200) {
    return false;
  }
  const body = object(read.body);
  if (read.kind === "stream-metadata") {
    return body?.object === "stream_metadata" && freshnessHasSeveral(body);
  }
  if (body?.object !== "list" || !Array.isArray(body.data)) {
    return false;
  }
  if (read.kind === "stream-list") {
    return body.data.some((entry) => object(entry)?.object === "stream" && freshnessHasSeveral(entry));
  }
  return freshnessHasSeveral(body) || hasDistinctHandles(body.data, recordInstance);
}

const STREAM_META = /^\/v1\/streams\/[^/]+$/u;
const RECORD_LIST = /^\/v1\/streams\/[^/]+\/records$/u;

function scopedRead(path: string): ResourceRead["kind"] | undefined {
  if (path === "/v1/streams") {
    return "stream-list";
  }
  if (RECORD_LIST.test(path)) {
    return "record-list";
  }
  if (STREAM_META.test(path)) {
    return "stream-metadata";
  }
  return undefined;
}

function grantShowsMultipleInstances(body: unknown): boolean {
  const details = object(body)?.authorization_details;
  return (
    Array.isArray(details) &&
    details.some((entry) => {
      const detail = object(entry);
      const streams = object(detail?.grant)?.streams;
      return (
        detail?.type === "https://pdpp.dev/data-access" &&
        Array.isArray(streams) &&
        streams.some((stream) => hasDistinctHandles(object(stream)?.instance_ids, (id) => id))
      );
    })
  );
}

/** Read existing captures only. Nothing from the capture is copied into an applicability declaration. */
function existingExchangeShowsMultipleInstances(cases: readonly Pick<CaseResult, "evidence">[]): boolean {
  return cases.some(
    ({ evidence }) =>
      evidence?.some(({ request, response }) => {
        if (response.status !== 200 || typeof response.body !== "string") {
          return false;
        }
        try {
          const url = URL.parse(request.url, "https://capture.invalid");
          const kind = request.method === "GET" && url ? scopedRead(url.pathname) : undefined;
          if (kind) {
            return readShowsMultipleInstances({
              kind,
              status: response.status,
              body: JSON.parse(response.body) as unknown,
            });
          }
          return request.method === "POST" && grantShowsMultipleInstances(JSON.parse(response.body) as unknown);
        } catch {
          // An unparseable or absent capture says nothing about applicability.
          return false;
        }
      }) ?? false
  );
}

export function isMultiInstanceCondition(record: RequirementRecord): boolean {
  const capability = GUIDED_CAPABILITIES["multi-instance"];
  return (
    record.trigger.kind === "core-condition" &&
    capability.roles.some((role) => role === record.role) &&
    matchesGuidedCapability(capability, record)
  );
}

export function withMultiInstanceDeclaration(
  records: readonly RequirementRecord[],
  declarations: TargetDeclarations | undefined,
  answers: GuidedCapabilityAnswers | undefined,
  read: ResourceRead | undefined,
  existingCases: readonly Pick<CaseResult, "evidence">[] = []
): TargetDeclarations | undefined {
  if (
    answers?.["multi-instance"] !== false ||
    (read && readShowsMultipleInstances(read)) ||
    existingExchangeShowsMultipleInstances(existingCases)
  ) {
    return declarations;
  }
  const existing = declarations?.inapplicable ?? [];
  const supplied = new Set(existing.map(({ recordId }) => recordId));
  const added = records.flatMap((record): DeclaredInapplicability[] => {
    const { trigger } = record;
    if (trigger.kind !== "core-condition" || !isMultiInstanceCondition(record) || supplied.has(record.id)) {
      return [];
    }
    return [
      {
        recordId: record.id,
        condition: { coreLine: trigger.coreLine, condition: trigger.condition },
        evidence: [
          {
            source: "PICS:multi-instance",
            observation: "The maker declared No for more than one instance of a stream.",
          },
        ],
      },
    ];
  });
  return added.length ? { ...declarations, inapplicable: [...existing, ...added] } : declarations;
}
