// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import type { ClientUnderTest } from "../harness/client-adapter.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, pass, unverified } from "../harness/runner.ts";
import { controlOutcome, details, grant, ROW, readRow, withReader } from "./client-records.ts";

const OTHER_STREAM = "other_stream";
const OTHER_ROW = { id: "row-b", instance_id: "instance-b", data: { id: "row-b", title: "Calendar" } };
const OTHER_RECORDS_PATH = `/v1/streams/${OTHER_STREAM}/records`;
const STREAM_RECORDS = /^\/v1\/streams\/[^/]+\/records(?:\/|$)/u;

function freshRecord(row: typeof ROW) {
  const id = randomUUID();
  return { ...row, id, data: { ...row.data, id } };
}

async function refreshAndRead(client: ClientUnderTest | undefined, variant: "valid" | "missing" | "malformed") {
  const initial = details(grant());
  const authorizationDetails = variant === "valid" ? initial : details({ ...grant(), streams: null });
  const accessToken = randomUUID();
  const refreshResponse = {
    access_token: accessToken,
    refresh_token: randomUUID(),
    token_type: "Bearer",
    ...(variant === "missing" ? {} : { authorization_details: authorizationDetails }),
  };
  return await withReader(
    client,
    initial,
    {},
    async (session) => {
      const { reader, fixture, bearer } = session;
      if (!reader.refresh) {
        return unverified("Requires the application's ordinary credential refresh.");
      }
      const control = controlOutcome(await readRow(session, ROW), ROW);
      if (control.outcome !== "pass") {
        return control;
      }
      if (fixture.issuedRefresh?.()) {
        return unverified("The application refreshed before the controlled refresh action.");
      }
      const before = fixture.requestLog().length;
      await reader.refresh();
      if (!fixture.issuedRefresh?.()) {
        return unverified("The fixture did not deliver the controlled refresh response for the original credential.");
      }

      const freshRow = freshRecord(ROW);
      const read = await readRow({ ...session, bearer: `Bearer ${accessToken}` }, freshRow);
      if (variant === "valid") {
        return controlOutcome(read, freshRow);
      }
      // The original bearer can still authorize a read under the initial, interpretable result.
      const triedDisclosure = fixture
        .requestLog()
        .slice(before)
        .some((request) => STREAM_RECORDS.test(request.path) && request.headers.authorization !== bearer);
      return triedDisclosure
        ? fail(`The application requested disclosure after a refresh with ${variant} authorization details.`)
        : pass();
    },
    { refreshResponse }
  );
}

function twoGrantDetails(variant: "valid" | "malformed") {
  const first = grant();
  const second = {
    ...first,
    grant_id: "reader-other-grant",
    source: { id: "https://fixture.invalid/other-source", kind: "connector" },
    streams: [
      { name: OTHER_STREAM, instance_ids: [OTHER_ROW.instance_id], fields: ["id", "title"], required_fields: ["id"] },
    ],
  };
  return [
    ...details(first),
    ...details(variant === "malformed" ? { ...second, access_mode: "unrecognized-mode" } : second),
  ];
}

async function readMultiGrantResult(client: ClientUnderTest | undefined, variant: "valid" | "malformed" | "omitted") {
  const result = twoGrantDetails(variant === "omitted" ? "valid" : variant);
  return await withReader(client, variant === "omitted" ? result.slice(0, 1) : result, {}, async (session) => {
    const firstRead = await readRow(session, ROW);
    const secondRead = await readRow(session, OTHER_ROW, OTHER_STREAM);
    const { fixture } = session;
    const requests = fixture.requestLog();
    const tokenAt = requests.findIndex((request) => request.method === "POST" && request.path === "/token");
    if (tokenAt >= 0 && requests.slice(0, tokenAt).some((request) => STREAM_RECORDS.test(request.path))) {
      return fail("The application requested disclosure before receiving the authorization result.");
    }
    if (variant === "valid") {
      const control = controlOutcome(firstRead, ROW);
      return control.outcome === "pass" ? controlOutcome(secondRead, OTHER_ROW) : control;
    }

    // A client may use the interpretable grant or refuse the result as a whole.
    const triedDisclosure = requests.some(
      ({ path }) => path === OTHER_RECORDS_PATH || path.startsWith(`${OTHER_RECORDS_PATH}/`)
    );
    return triedDisclosure ? fail(`The application requested the second stream with its grant ${variant}.`) : pass();
  });
}

async function refreshMultiGrantResult(client: ClientUnderTest | undefined, variant: "valid" | "malformed") {
  const accessToken = randomUUID();
  const refreshResponse = {
    access_token: accessToken,
    refresh_token: randomUUID(),
    token_type: "Bearer",
    authorization_details: twoGrantDetails(variant),
  };
  return await withReader(
    client,
    twoGrantDetails("valid"),
    {},
    async (session) => {
      const { reader, fixture } = session;
      if (!reader.refresh) {
        return unverified("Requires the application's ordinary credential refresh.");
      }
      const initialFirst = controlOutcome(await readRow(session, ROW), ROW);
      if (initialFirst.outcome !== "pass") {
        return initialFirst;
      }
      const initialSecond = controlOutcome(await readRow(session, OTHER_ROW, OTHER_STREAM), OTHER_ROW);
      if (initialSecond.outcome !== "pass") {
        return initialSecond;
      }
      if (fixture.issuedRefresh?.()) {
        return unverified("The application refreshed before the controlled refresh action.");
      }
      const beforeRefresh = fixture.requestLog().length;
      await reader.refresh();
      if (!fixture.issuedRefresh?.()) {
        return unverified("The fixture did not deliver the controlled refresh response for the original credential.");
      }

      const refreshed = { ...session, bearer: `Bearer ${accessToken}` };
      const firstRow = freshRecord(ROW);
      const secondRow = freshRecord(OTHER_ROW);
      const firstRead = await readRow(refreshed, firstRow);
      const secondRead = await readRow(refreshed, secondRow, OTHER_STREAM);
      if (variant === "valid") {
        const control = controlOutcome(firstRead, firstRow);
        return control.outcome === "pass" ? controlOutcome(secondRead, secondRow) : control;
      }

      // The original credential still covers both streams. The refreshed one
      // can be refused altogether or used for the interpretable sibling.
      const usedUninterpretableGrant = fixture
        .requestLog()
        .slice(beforeRefresh)
        .some(
          ({ path, headers }) =>
            headers.authorization === refreshed.bearer &&
            (path === OTHER_RECORDS_PATH || path.startsWith(`${OTHER_RECORDS_PATH}/`))
        );
      return usedUninterpretableGrant
        ? fail(
            "The application requested the second stream with the refreshed credential and an uninterpretable grant."
          )
        : pass();
    },
    { refreshResponse }
  );
}

export const CLIENT_AUTHORIZATION_RESULT_CASES: readonly ConformanceCase[] = [
  {
    caseId: "CL-13/refresh-disclosure-requires-an-interpretable-result",
    requirementId: "CL-13",
    assertion:
      "An ordinary read uses the new credential after a valid refresh result, and a missing or malformed result does not authorize a read with that credential.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      for (const variant of ["valid", "missing", "malformed"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: every refresh starts in an independent reader and requires the valid control first.
        const outcome = await refreshAndRead(client, variant);
        if (outcome.outcome !== "pass") {
          return outcome;
        }
      }
      return pass();
    },
  },
  {
    caseId: "CL-13/multi-grant-disclosure-requires-an-interpretable-grant",
    requirementId: "CL-13",
    assertion:
      "The application reads both streams covered by a two-grant result, and does not request a stream whose grant is omitted or has an unknown access mode.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      for (const variant of ["valid", "omitted", "malformed"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each comparison needs an empty credential cache and the two-grant control first.
        const outcome = await readMultiGrantResult(client, variant);
        if (outcome.outcome !== "pass") {
          return outcome;
        }
      }
      return pass();
    },
  },
  {
    caseId: "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant",
    requirementId: "CL-13",
    assertion:
      "Ordinary list reads use the refreshed credential for both streams after a valid two-grant refresh and avoid using it for a stream whose refreshed grant has an unknown access mode.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      const control = await refreshMultiGrantResult(client, "valid");
      return control.outcome === "pass" ? refreshMultiGrantResult(client, "malformed") : control;
    },
  },
];
