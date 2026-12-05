// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type { IssuedGrant } from "../harness/adapter.ts";
import { errorBody, requestCore } from "../harness/http.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, pass, unverified } from "../harness/runner.ts";
import { object, rows } from "./record-wire.ts";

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

export const CROSS_STREAM_LOOKUP: ConformanceCase = {
  caseId: "RS-2/lookup-under-independent-stream-grants",
  requirementId: "RS-2",
  assertion:
    "Independent grants resolve only their own stream. A time-excluded target yields an empty list and a record miss while its referring field stays redacted.",
  async run({ adapter, path }) {
    const fixture = await adapter.resourceReferenceFixture?.();
    if (!fixture?.independentLookup) {
      return unverified("Requires a populated two-stream independent lookup fixture.");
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
      return unverified(
        "Requires distinct issued source-only, target-only and time-bounded grants for the same seeded target."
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
    if (
      allowedList.status !== 200 ||
      listed?.length !== 1 ||
      listed[0]?.id !== targetId ||
      listed[0].instance_id !== target.instanceId ||
      !isDeepStrictEqual(listed[0].data, expectedData) ||
      allowed.status !== 200 ||
      row?.id !== targetId ||
      row.instance_id !== target.instanceId ||
      !isDeepStrictEqual(row.data, expectedData)
    ) {
      return fail("The target-only grant did not return its projected target.", evidence);
    }
    if (
      ref.status !== 200 ||
      source?.id !== referring.id ||
      source.instance_id !== sourceOnly.referringInstanceId ||
      !isDeepStrictEqual(object(source.data)?.[referring.field], {
        source_id: target.sourceId,
        stream: target.stream,
        redacted: true,
      })
    ) {
      return fail(
        "A separate grant for the target changed the redacted reference under the referring-only grant.",
        evidence
      );
    }
    // Each single-stream grant is refused the other stream by lookup and by list: a list that served the other
    // stream's records would resolve a stream the grant does not name.
    const denied = await Promise.all([
      read(sourceOnly.grant, targetDetail, target.instanceId),
      read(targetOnly, sourceDetail, sourceOnly.referringInstanceId),
      requestCore(adapter.baseUrl, targetList, { token: sourceOnly.grant.accessToken }),
      requestCore(adapter.baseUrl, records(referring.stream), { token: targetOnly.accessToken }),
    ]);
    evidence.push(...denied.map((r) => r.evidence));
    if (
      !denied.every(
        (r) =>
          r.status === 403 &&
          errorBody(r)?.type === "permission_error" &&
          errorBody(r)?.code === "grant_stream_not_allowed" &&
          !Object.hasOwn(object(r.json) ?? {}, "data")
      )
    ) {
      return fail("A lookup or list outside its stream grant did not return a structured stream denial.", evidence);
    }
    const empty = await requestCore(adapter.baseUrl, targetList, { token: excluded.grant.accessToken });
    const miss = await read(excluded.grant, targetDetail, target.instanceId);
    evidence.push(empty.evidence, miss.evidence);
    return empty.status === 200 &&
      rows(empty.json)?.length === 0 &&
      object(empty.json)?.has_more === false &&
      miss.status === 404 &&
      errorBody(miss)?.code === "not_found" &&
      errorBody(miss)?.type === "not_found_error" &&
      !Object.hasOwn(object(miss.json) ?? {}, "data")
      ? pass(evidence)
      : fail(
          "A bounded grant did not return a terminal empty list and a record-not-found response for the same excluded target.",
          evidence
        );
  },
};
