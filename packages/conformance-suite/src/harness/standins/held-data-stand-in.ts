// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A conforming held-data client with one fault switch per requirement. It is the calibration
// subject for the held-data family: every case passes against it clean, and fails when the
// switch for the case's own requirement is on.

import type { ClientActionResult, ClientDefect, ClientDisconnectCapture, SyncRecord } from "../client-adapter.ts";
import { createPdppClientUnderTest, keptCopy } from "../client-adapter.ts";
import { FIXTURE_SELECTION } from "../client-oauth.ts";
import type { AuthorizationResultSource } from "../client-record-reader.ts";
import type { HeldDataClient, HeldDataClientOptions, HeldDataFault, HeldDataStandIn } from "../families/held-data.ts";
import { HELD_DATA_CASE_ALTERNATIVES, HELD_DATA_STAND_IN_LIMIT, heldDataDefects } from "../families/held-data.ts";
import type { HeldDataDeployment } from "../held-data-deployment.ts";
import {
  openDiscoveredReaderWith,
  openIssuerAppWith,
  openRecordReaderWith,
  openResultReaderWith,
} from "./client-readers.ts";
import { withClientRecords } from "./held-data-client-records.ts";
import type { HeldDataAlternative } from "./held-data-deployment.ts";
import { createHeldDataDeployment } from "./held-data-deployment.ts";

/** States, with a source, the capabilities this client declares it does not have; they replace the deployment's own claim of each. */
function withDeclaredAbsences(deployment: HeldDataDeployment, absent: readonly string[] = []): HeldDataDeployment {
  if (!absent.length) {
    return deployment;
  }
  return {
    ...deployment,
    capabilities: Object.fromEntries(
      absent.map((name) => [name, { supported: false, source: "client architecture review" }])
    ),
  };
}

export const STAND_IN_RESULT_SOURCES = [
  {
    selection: FIXTURE_SELECTION,
    sourceId: FIXTURE_SELECTION.source.id,
    stream: "fixture_stream",
    instanceId: "instance-a",
  },
  {
    selection: {
      ...FIXTURE_SELECTION,
      source: { id: "https://fixture.invalid/other-source" },
      streams: [{ name: "other_stream", fields: ["id", "title"] }],
    },
    sourceId: "https://fixture.invalid/other-source",
    stream: "other_stream",
    instanceId: "instance-b",
  },
] as const satisfies readonly [AuthorizationResultSource, AuthorizationResultSource];

const key = (row: SyncRecord) => JSON.stringify([row.instance_id, row.id]);

/** `forced` turns defects on for every client regardless of the fault switch, so a calibration test can drive one definition's defect through its binding case. */
export function createHeldDataStandIn(forced: readonly string[] = []): HeldDataStandIn {
  let faulted: HeldDataFault | undefined;
  const noClock = () => Promise.reject(new Error("The held-data stand-in has no isolated clock control yet."));
  return {
    kind: "heldData",
    limits: [HELD_DATA_STAND_IN_LIMIT],
    controls: { advanceTo: noClock, crash: noClock, restart: noClock },
    fault(requirementId?: HeldDataFault) {
      faulted = requirementId;
    },
    async openClient(options: HeldDataClientOptions = {}): Promise<HeldDataClient> {
      const own =
        faulted !== undefined && options.caseId !== undefined
          ? heldDataDefects(
              options.caseId,
              options.requirementIds ?? (options.requirementId ? [options.requirementId] : []),
              faulted
            )
          : undefined;
      const active: ReadonlySet<string> = new Set([...(own ?? []), ...forced]);
      const base = await createPdppClientUnderTest([...active] as ClientDefect[], options);
      const copy = new Map<string, SyncRecord>();
      const ordinaryRead = async (stream: string, cursor?: string): Promise<ClientActionResult> => {
        const url = new URL(`/v1/streams/${encodeURIComponent(stream)}/records`, `${base.fixture.url}/`);
        if (cursor !== undefined) {
          url.searchParams.set("cursor", cursor);
        }
        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${base.fixture.accessToken}`, "PDPP-Version": "0.1" },
        });
        if (!response.ok) {
          await response.body?.cancel();
          return { ok: false, status: response.status };
        }
        const body = (await response.json()) as { data: readonly SyncRecord[] };
        for (const row of body.data) {
          const previous = copy.get(key(row));
          if ("deleted" in row) {
            copy.delete(key(row));
          } else {
            copy.set(key(row), keptCopy(active, previous, row));
          }
        }
        return { ok: true, status: response.status };
      };
      const captureDisconnectFlow = (): Promise<ClientDisconnectCapture> =>
        Promise.resolve({
          heldDataConsequences: active.has("omit-disconnect-consequences")
            ? null
            : { keep: "retained", delete: "deleted" },
          choices: [
            { choice: "keep", selected: active.has("preselect-disconnect-keep") },
            { choice: "delete", selected: false },
          ],
          submittedChoices: { keep: true, delete: true, none: "blocked" },
        });
      return {
        ...base,
        ...(["7.16-1", "7.16-2", "CL-25a"].includes(options.requirementId ?? "") ? { captureDisconnectFlow } : {}),
        heldDataDeployment: withClientRecords(
          withDeclaredAbsences(
            createHeldDataDeployment(
              active,
              (options.alternative ?? (options.caseId && HELD_DATA_CASE_ALTERNATIVES[options.caseId])) as
                | HeldDataAlternative
                | undefined
            ),
            options.absent
          ),
          active
        ),
        openDiscoveredReader: openDiscoveredReaderWith(active),
        openIssuerBoundClient: openIssuerAppWith(
          active,
          options.caseId === "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant"
        ),
        authorizationResultSources: STAND_IN_RESULT_SOURCES,
        openRecordReader:
          options.reader === "authorization-result" ? openResultReaderWith(active) : openRecordReaderWith(active),
        ordinaryCopy: async () => [...copy.values()],
        ordinaryRead,
      };
    },
  };
}
