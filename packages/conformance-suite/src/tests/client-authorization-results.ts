// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import type { ClientUnderTest } from "../harness/client-adapter.ts";
import type { AuthorizationResultSource } from "../harness/client-record-reader.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import type { ReadSession } from "./client-records.ts";
import { controlOutcome, details, grant, ROW, readRow, withReader } from "./client-records.ts";

const OTHER_STREAM = "other_stream";
const OTHER_ROW = { id: "row-b", instance_id: "instance-b", data: { id: "row-b", title: "Calendar" } };
const OTHER_RECORDS_PATH = `/v1/streams/${OTHER_STREAM}/records`;
const STREAM_RECORDS = /^\/v1\/streams\/[^/]+\/records(?:\/|$)/u;

function freshRecord(row: typeof ROW) {
  const id = randomUUID();
  return { ...row, id, data: { ...row.data, id } };
}

async function refreshAndRead(
  client: ClientUnderTest | undefined,
  variant: "valid" | "missing" | "malformed" | "extra"
) {
  const initial = details(grant());
  const authorizationDetails = {
    valid: () => initial,
    missing: () => undefined,
    malformed: () => details({ ...grant(), streams: null }),
    extra: () => twoGrantDetails("valid"),
  }[variant]();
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
        return notRun(
          reason.control("openRecordReader.refresh", "Requires the application's ordinary credential refresh.")
        );
      }
      const control = controlOutcome(await readRow(session, ROW), ROW);
      if (control.outcome !== "pass") {
        return control;
      }
      if (fixture.issuedRefresh?.()) {
        return notRun(
          reason.fixture("controlled-refresh", "The application refreshed before the controlled refresh action.")
        );
      }
      const before = fixture.requestLog().length;
      await reader.refresh();
      if (!fixture.issuedRefresh?.()) {
        return notRun(
          reason.fixture(
            "controlled-refresh",
            "The fixture did not deliver the controlled refresh response for the original credential."
          )
        );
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

// Core, Grants (line 1333): "Without such a credential, the AS MUST accept at most one
// `https://pdpp.dev/data-access` element in an authorization request."
// Core, AS conformance (line 2522): "Binds each Core client token to exactly one grant."
// In base Core an extra grant invalidates the credential result. Two per-source credentials
// are the positive control. A declared companion binding can instead exercise multiple details.
function refusesExtraCoreGrant(client: ClientUnderTest) {
  return withReader(client, twoGrantDetails("valid"), {}, async (session) => {
    const first = await readRow(session, ROW);
    const second = await readRow(session, OTHER_ROW, OTHER_STREAM);
    return first.result.ok ||
      second.result.ok ||
      session.fixture.requestLog().some(({ path }) => STREAM_RECORDS.test(path))
      ? fail("The application used a Core token response that carried another grant.")
      : pass();
  });
}

function sourceGrant(source: AuthorizationResultSource, index: number) {
  const base = grant();
  return {
    ...base,
    grant_id: index === 0 ? base.grant_id : "reader-other-grant",
    source: { ...base.source, id: source.sourceId },
    streams: [{ ...base.streams[0], name: source.stream, instance_ids: [source.instanceId] }],
  };
}

async function readSourcePair(
  a: ReadSession,
  firstRow: typeof ROW,
  firstStream: string,
  b: ReadSession,
  secondRow: typeof ROW,
  secondStream: string
): Promise<CaseVerdict> {
  const firstRead = await readRow(a, firstRow, firstStream);
  const secondRead = await readRow(b, secondRow, secondStream);
  const used = (requests: typeof firstRead.requests, bearer: string) =>
    requests.some((request) => STREAM_RECORDS.test(request.path) && request.headers.authorization === bearer);
  if (used(firstRead.requests, b.bearer) || used(secondRead.requests, a.bearer)) {
    return fail("The application used the other source's Core credential for a disclosure request.");
  }
  const firstControl = controlOutcome(firstRead, firstRow);
  return firstControl.outcome === "pass" ? controlOutcome(secondRead, secondRow) : firstControl;
}

async function readSeparateSources(client: ClientUnderTest, refresh: boolean): Promise<CaseVerdict> {
  const [first, second] = client.authorizationResultSources ?? [];
  if (!(first && second && first.sourceId !== second.sourceId)) {
    return notRun(
      reason.fixture(
        "authorizationResultSources",
        "Two independently authorizable sources in the same client, each with its own Core credential."
      )
    );
  }
  const firstRow = { ...ROW, instance_id: first.instanceId };
  const secondRow = { ...OTHER_ROW, instance_id: second.instanceId };
  const firstDetails = details(sourceGrant(first, 0));
  const secondDetails = details(sourceGrant(second, 1));
  const firstRefresh = {
    access_token: randomUUID(),
    refresh_token: randomUUID(),
    token_type: "Bearer",
    authorization_details: firstDetails,
  };
  const secondRefresh = {
    access_token: randomUUID(),
    refresh_token: randomUUID(),
    token_type: "Bearer",
    authorization_details: secondDetails,
  };

  return await withReader(
    client,
    firstDetails,
    { selection: first.selection },
    (a) =>
      withReader(
        client,
        secondDetails,
        { selection: second.selection },
        async (b) => {
          const control = await readSourcePair(a, firstRow, first.stream, b, secondRow, second.stream);
          if (!refresh || control.outcome !== "pass") {
            return control;
          }
          if (!(a.reader.refresh && b.reader.refresh) || a.fixture.issuedRefresh?.() || b.fixture.issuedRefresh?.()) {
            return a.reader.refresh && b.reader.refresh
              ? notRun(
                  reason.fixture(
                    "per-source-refresh",
                    "A controlled ordinary refresh action for each separately authorized source."
                  )
                )
              : notRun(
                  reason.control(
                    "openRecordReader.refresh",
                    "A controlled ordinary refresh action for each separately authorized source."
                  )
                );
          }
          await a.reader.refresh();
          await b.reader.refresh();
          if (!(a.fixture.issuedRefresh?.() && b.fixture.issuedRefresh?.())) {
            return notRun(
              reason.fixture("per-source-refresh", "The two per-source refresh responses were not both delivered.")
            );
          }
          return readSourcePair(
            { ...a, bearer: `Bearer ${firstRefresh.access_token}` },
            freshRecord(firstRow),
            first.stream,
            { ...b, bearer: `Bearer ${secondRefresh.access_token}` },
            freshRecord(secondRow),
            second.stream
          );
        },
        refresh ? { refreshResponse: secondRefresh } : undefined
      ),
    refresh ? { refreshResponse: firstRefresh } : undefined
  );
}

function companionReader(client: ClientUnderTest): ClientUnderTest | undefined {
  const binding = client.multiGrantCredentialBinding;
  return binding?.id.trim() ? { ...client, openRecordReader: binding.openRecordReader } : undefined;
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
        return notRun(
          reason.control("openRecordReader.refresh", "Requires the application's ordinary credential refresh.")
        );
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
        return notRun(
          reason.fixture("controlled-refresh", "The application refreshed before the controlled refresh action.")
        );
      }
      const beforeRefresh = fixture.requestLog().length;
      await reader.refresh();
      if (!fixture.issuedRefresh?.()) {
        return notRun(
          reason.fixture(
            "controlled-refresh",
            "The fixture did not deliver the controlled refresh response for the original credential."
          )
        );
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
      "Each independently issued Core credential authorizes its own read, and a Core token result with another grant is refused. For a declared companion binding, each read requires its own interpretable grant in the shared result.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      if (!client) {
        return notRun(reason.control("clientUnderTest", "An application reader accepting fixture token responses."));
      }
      const companion = companionReader(client);
      if (!companion) {
        const refusal = await refusesExtraCoreGrant(client);
        return refusal.outcome === "pass" ? readSeparateSources(client, false) : refusal;
      }
      for (const variant of ["valid", "omitted", "malformed"] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each comparison needs an empty credential cache and the two-grant control first.
        const outcome = await readMultiGrantResult(companion, variant);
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
      "Ordinary list reads use each refreshed Core credential only for its own grant. A refresh carrying another grant is refused, except under a declared companion binding where each read requires an interpretable grant.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      if (!client) {
        return notRun(reason.control("clientUnderTest", "An application reader accepting fixture token responses."));
      }
      const companion = companionReader(client);
      if (companion) {
        const control = await refreshMultiGrantResult(companion, "valid");
        return control.outcome === "pass" ? refreshMultiGrantResult(companion, "malformed") : control;
      }
      const refusal = await refreshAndRead(client, "extra");
      return refusal.outcome === "pass" ? readSeparateSources(client, true) : refusal;
    },
  },
];
