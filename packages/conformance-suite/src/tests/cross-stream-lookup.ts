// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { IssuedGrant } from "../harness/adapter.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { object, rows } from "./record-wire.ts";
import { Observation } from "./resource-family-kit.ts";

function streamTerms(grant: IssuedGrant) {
  const streams = object(grant.rawGrant)?.streams;
  return Array.isArray(streams) ? streams.map(object).filter((entry) => entry !== undefined) : [];
}

function grantsBelongTogether(grants: IssuedGrant[], sourceId: string) {
  const first = object(grants[0]?.rawGrant);
  const client = object(first?.client)?.client_id;
  const subject = object(first?.subject)?.id;
  return (
    typeof client === "string" &&
    client.length > 0 &&
    typeof subject === "string" &&
    subject.length > 0 &&
    new Set(grants.map((g) => g.accessToken)).size === grants.length &&
    new Set(grants.map((g) => g.grantId)).size === grants.length &&
    grants.every((grant) => {
      const raw = object(grant.rawGrant);
      return (
        raw?.grant_id === grant.grantId &&
        object(raw.source)?.id === sourceId &&
        object(raw.client)?.client_id === client &&
        object(raw.subject)?.id === subject
      );
    })
  );
}

/** Compare only attributable protocol replies, without treating a proxy response as a violation. */
export function crossStreamDecision(
  response: Pick<PdppResponse, "status" | "json">,
  matches: boolean,
  shape: "list" | "record",
  missingInput: string
) {
  if (isNonDecision(response.status) || response.status >= 500) {
    return { decision: "non-decision", missingInput } as const;
  }
  const body = object(response.json);
  const error = object(body?.error);
  const decodedError =
    response.status >= 400 &&
    response.status < 500 &&
    typeof error?.code === "string" &&
    typeof error.type === "string";
  const decodedRead =
    response.status === 200 &&
    (shape === "list"
      ? rows(response.json) !== undefined
      : typeof body?.id === "string" && typeof body.instance_id === "string" && object(body.data) !== undefined);
  return decodedError || decodedRead
    ? ({ decision: "decoded", matches } as const)
    : ({ decision: "missing", missingInput } as const);
}

export const CROSS_STREAM_LOOKUP: ConformanceCase = {
  caseId: "RS-2/lookup-under-independent-stream-grants",
  requirementId: "RS-2",
  assertion:
    "Independent grants resolve only their own stream. A time-excluded target yields an empty list and a record miss while its referring field stays redacted.",
  async run({ adapter, path }) {
    const fixture = await adapter.resourceReferenceFixture?.();
    if (!fixture?.independentLookup) {
      return notRun(reason.control("seed", "Requires a populated two-stream independent lookup fixture."));
    }
    const {
      target,
      referring,
      restricted,
      independentLookup: { targetOnly, expectedData },
    } = fixture;
    const sourceOnly = restricted.find((leg) => leg.constraint === "stream");
    const excluded = restricted.find((leg) => leg.constraint === "time");
    const targetTerms = streamTerms(targetOnly);
    const sourceTerms = sourceOnly && streamTerms(sourceOnly.grant);
    const excludedTerms = excluded && streamTerms(excluded.grant).find((s) => s.name === target.stream);
    const window = object(excludedTerms?.time_constraint);
    if (
      !(sourceOnly && excluded) ||
      target.stream === referring.stream ||
      !Object.keys(expectedData).length ||
      sourceTerms?.length !== 1 ||
      sourceTerms[0]?.name !== referring.stream ||
      targetTerms.length !== 1 ||
      targetTerms[0]?.name !== target.stream ||
      window?.type !== "date-time" ||
      window.until !== "2026-04-04T00:00:00Z" ||
      window.since !== undefined ||
      typeof window.field !== "string" ||
      expectedData[window.field] !== "2026-04-03T19:00:00-05:00" ||
      excludedTerms?.resources !== undefined ||
      !isDeepStrictEqual(excludedTerms?.instance_ids, [target.instanceId]) ||
      !isDeepStrictEqual(targetTerms[0], {
        ...excludedTerms,
        time_constraint: { ...window, until: "2026-04-04T00:00:01Z" },
      }) ||
      !grantsBelongTogether([targetOnly, sourceOnly.grant, excluded.grant], target.sourceId)
    ) {
      return notRun(
        reason.fixture(
          "independent-stream-grants",
          "Requires distinct issued source-only, target-only and time-bounded grants for the same seeded target."
        )
      );
    }

    const targetId = typeof target.recordId === "string" ? target.recordId : JSON.stringify(target.recordId);
    const records = (stream: string) => path(`/streams/${encodeURIComponent(stream)}/records`);
    const targetList = records(target.stream);
    const targetDetail = `${targetList}/${encodeURIComponent(targetId)}`;
    const sourceDetail = `${records(referring.stream)}/${encodeURIComponent(referring.id)}`;
    const read = (grant: IssuedGrant, endpoint: string, instance: string) =>
      requestCore(adapter.baseUrl, endpoint, { token: grant.accessToken, query: { instance_id: instance } });
    const allowedList = await requestCore(adapter.baseUrl, targetList, { token: targetOnly.accessToken });
    const allowed = await read(targetOnly, targetDetail, target.instanceId);
    const ref = await read(sourceOnly.grant, sourceDetail, sourceOnly.referringInstanceId);
    const evidence = [allowedList.evidence, allowed.evidence, ref.evidence];
    const listed = rows(allowedList.json);
    const row = object(allowed.json);
    const source = object(ref.json);
    const observation = new Observation("cross-stream comparison");
    function compare(response: PdppResponse, shape: "list" | "record", matches: boolean, label: string) {
      observation.expectDecision(crossStreamDecision(response, matches, shape, label), label, `${label} disagreed.`);
    }
    compare(
      allowedList,
      "list",
      allowedList.status === 200 &&
        listed?.length === 1 &&
        listed[0]?.id === targetId &&
        listed[0].instance_id === target.instanceId &&
        isDeepStrictEqual(listed[0].data, expectedData),
      "target-only list control"
    );
    compare(
      allowed,
      "record",
      allowed.status === 200 &&
        row?.id === targetId &&
        row.instance_id === target.instanceId &&
        isDeepStrictEqual(row.data, expectedData),
      "target-only record control"
    );
    compare(
      ref,
      "record",
      ref.status === 200 &&
        source?.id === referring.id &&
        source.instance_id === sourceOnly.referringInstanceId &&
        isDeepStrictEqual(object(source.data)?.[referring.field], {
          source_id: target.sourceId,
          stream: target.stream,
          redacted: true,
        }),
      "referring-only redaction control"
    );
    // Listing the other stream is an independent path; denying its detail does not prove the list is denied.
    const sourceList = records(referring.stream);
    const denied = await Promise.all([
      read(sourceOnly.grant, targetDetail, target.instanceId),
      read(targetOnly, sourceDetail, sourceOnly.referringInstanceId),
      requestCore(adapter.baseUrl, targetList, { token: sourceOnly.grant.accessToken }),
      requestCore(adapter.baseUrl, sourceList, { token: targetOnly.accessToken }),
    ]);
    evidence.push(...denied.map((r) => r.evidence));
    for (const [index, response] of denied.entries()) {
      const shape = index < 2 ? "record" : "list";
      compare(
        response,
        shape,
        response.status === 403 &&
          errorBody(response)?.type === "permission_error" &&
          errorBody(response)?.code === "grant_stream_not_allowed" &&
          !Object.hasOwn(object(response.json) ?? {}, "data"),
        `independent stream denial ${index + 1} (${shape})`
      );
    }
    const empty = await requestCore(adapter.baseUrl, targetList, { token: excluded.grant.accessToken });
    const miss = await read(excluded.grant, targetDetail, target.instanceId);
    evidence.push(empty.evidence, miss.evidence);
    compare(
      empty,
      "list",
      empty.status === 200 && rows(empty.json)?.length === 0 && object(empty.json)?.has_more === false,
      "time-bounded terminal empty list"
    );
    compare(
      miss,
      "record",
      miss.status === 404 &&
        errorBody(miss)?.code === "not_found" &&
        errorBody(miss)?.type === "not_found_error" &&
        !Object.hasOwn(object(miss.json) ?? {}, "data"),
      "time-bounded structured record miss"
    );
    const verdict = observation.outcome();
    if (verdict.outcome === "fail") {
      return fail(verdict.detail, evidence);
    }
    if (verdict.outcome === "not-verified") {
      return inconclusive(verdict.missingInput, evidence);
    }
    return pass(evidence);
  },
};
