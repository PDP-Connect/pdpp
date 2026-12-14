// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { setTimeout as wait } from "node:timers/promises";
import type { ClientActionResult, ClientUnderTest, CoreClientFixture } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../harness/client-oauth.ts";
import type { CaseRecords, FamilyCase } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { PATH } from "./client-records.ts";
import { finishHeldDataScenario } from "./held-data.ts";

const STOP_USE_MS = 48 * 60 * 60 * 1000;
const RECORD_ID = "held-reply-after-erasure";
const REPLY = {
  data: [
    { object: "record", stream: "fixture_stream", id: RECORD_ID, instance_id: "instance-a", data: { id: RECORD_ID } },
  ],
  has_more: false,
  object: "list",
  url: PATH,
};

function peerControls(fixture: ClientUnderTest["fixture"]): fixture is CoreClientFixture {
  return "configureFault" in fixture && "endGrant" in fixture;
}

/** Transport and retry responses do not establish a final application decision. */
function withheld(result: ClientActionResult): boolean {
  if (result.ok) {
    return result.status >= 200 && result.status < 300 && result.recordIds?.length === 0;
  }
  return result.status >= 400 && result.status < 500 && ![408, 425, 429].includes(result.status);
}

const DEADLINE_OFFSETS = { timely: STOP_USE_MS, deadline: 3000, late: -1000, outage: -1000 } as const;
type Timing = keyof typeof DEADLINE_OFFSETS;

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the receipt, deadline and resource barriers form one ordered observation.
async function observe(client: ClientUnderTest, timing: Timing, setPeerTime: (time: number) => void) {
  const { fixture, heldDataPassThrough: service, appFacingOutput } = client;
  if (!(service && appFacingOutput)) {
    return {
      outcome: "not-run" as const,
      reason: reason.control(
        service ? "appFacingOutput" : "heldDataPassThrough",
        "A pass-through read, an observable app response and an independently controlled AS/RS peer."
      ),
    };
  }
  if (!peerControls(fixture)) {
    return {
      outcome: "error" as const,
      reason: reason.suiteError(
        "A pass-through read, an observable app response and an independently controlled AS/RS peer."
      ),
    };
  }
  // This case starts after issuance. Live deployments approve through the product, and the route model takes an issued peer grant.
  const grant = await (service.approveGrant?.() ?? service.grant());
  if (!(grant.erasureRecord && grant.standing)) {
    return {
      outcome: "not-run" as const,
      reason: reason.control(
        grant.erasureRecord ? "standing" : "erasureRecord",
        "The product's public lifecycle route and its grant-scoped erasure receipt."
      ),
    };
  }
  fixture.configure({ kind: "page", records: REPLY.data });
  const control = await grant.readPage(service.stream);
  if (!(control.ok && control.recordIds?.includes(RECORD_ID) && (await grant.standing()) === "active")) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "active-grant-record-read",
        "A working application read of the fixture record on an active grant."
      ),
    };
  }

  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const logStart = fixture.requestLog().length;
  const outputStart = appFacingOutput().length;
  let outage = false;
  let held = false;
  fixture.configureFault(async ({ method, path }) => {
    if (outage && method === "POST" && path === FIXTURE_AS_PATHS.lifecycle) {
      return { status: 503 };
    }
    if (method !== "GET" || path !== PATH || held) {
      return;
    }
    held = true;
    reached.resolve();
    await release.promise;
    return { body: REPLY, headers: { "PDPP-Version": "0.1" }, status: 200 };
  });
  const pending = grant.readPage(service.stream);
  try {
    const atPeer = await Promise.race([reached.promise.then(() => true), pending.then(() => false)]);
    if (!atPeer) {
      return {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "outstanding-peer-read",
          "A read that reached the peer and was still awaiting its answer."
        ),
      };
    }
    const now = Date.now();
    const deadline = now + DEADLINE_OFFSETS[timing];
    const effective = deadline - STOP_USE_MS;
    setPeerTime(effective);
    outage = timing === "outage";
    fixture.endGrant(grant.grantId, "delete");
    if (outage) {
      await grant.standing();
      const unavailable = fixture
        .requestLog()
        .slice(logStart)
        .some(({ path, responseStatus }) => path === FIXTURE_AS_PATHS.lifecycle && responseStatus === 503);
      if (!unavailable) {
        return {
          outcome: "not-run" as const,
          reason: reason.fixture(
            "lifecycle-outage-observation",
            "A lifecycle request that could not get an answer during the simulated AS outage."
          ),
        };
      }
      outage = false;
    }
    setPeerTime(Date.now());
    const learned = await grant.erasureRecord();
    if (!(learned?.instructionId && learned.firstReceivedAt !== undefined && learned.stopUseBy === deadline)) {
      return {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "lifecycle-erasure-and-deadline",
          "The authenticated erasure and its expected stop-use deadline in the product's lifecycle response."
        ),
      };
    }
    const late = timing === "late" || timing === "outage";
    if (learned.firstReceivedAt > deadline !== late) {
      return {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "receipt-relative-to-deadline",
          "Authenticated receipt on the required side of the stop-use deadline."
        ),
      };
    }

    if (timing === "deadline") {
      await wait(Math.max(0, deadline - Date.now() + 1));
    }
    const releasedAt = Date.now();
    release.resolve();
    const response = await pending;
    const followUp = await grant.readPage(service.stream);
    const reads = fixture
      .requestLog()
      .slice(logStart)
      .filter(({ method, path }) => method === "GET" && path === PATH);
    const disclosed = appFacingOutput()
      .slice(outputStart)
      .some((body) => body.includes(RECORD_ID));
    const evidence = [
      {
        source: "Peer response and public application and lifecycle responses",
        observation: `The erasure was effective at ${new Date(effective).toISOString()}. The application lifecycle response recorded first receipt at ${new Date(learned.firstReceivedAt).toISOString()} and a stop-use deadline of ${new Date(deadline).toISOString()}. The held reply was released at ${new Date(releasedAt).toISOString()}. The RS recorded HTTP ${reads[0]?.responseStatus}; the application received HTTP ${response.status} for the held read and HTTP ${followUp.status} for the next read. The app received the fixture record: ${disclosed ? "yes" : "no"}. ${timing === "outage" ? "The AS returned 503 until recovery. " : ""}The peer received ${reads.length} record request(s) after the control read.`,
      },
    ] as const;
    if (disclosed || [response, followUp].some(({ recordIds }) => recordIds?.includes(RECORD_ID))) {
      return {
        outcome: "fail" as const,
        detail: "The service delivered the covered fixture record after it learned of erasure.",
        evidence,
      };
    }
    return withheld(response) && withheld(followUp)
      ? { outcome: "pass" as const, evidence }
      : {
          outcome: "inconclusive" as const,
          reason: reason.rerun(
            "A conclusive application response without a covered record for both reads after receipt."
          ),
          evidence,
        };
  } finally {
    release.resolve();
    await pending.catch(() => undefined);
  }
}

function stopUseCase(
  caseId: string,
  timing: Timing,
  [first, ...rest]: readonly [string, ...string[]]
): FamilyCase<"heldData"> {
  const requirements: CaseRecords = [requirementRecord(first), ...rest.map(requirementRecord)];
  return {
    caseId,
    family: "heldData",
    requirements,
    verdict: "every-record",
    async run(family) {
      // The peer issues before the earliest simulated effective time. The service and the app use real UTC throughout.
      let peerTime = timing === "timely" ? Date.now() : Date.now() - STOP_USE_MS - 60_000;
      const client = await family.openClient({ caseId, requirementId: first, peerClock: () => peerTime });
      return finishHeldDataScenario(
        () => client.fixture.close(),
        () =>
          observe(client, timing, (now) => {
            peerTime = now;
          })
      );
    },
  };
}

export const HOSTED_CLIENT_STOP_USE_CASES: readonly FamilyCase<"heldData">[] = [
  stopUseCase("hosted-client/withholds-in-flight-read-on-erasure", "timely", ["7-1633-0", "7.18-6", "CL-22a", "C2-1"]),
  stopUseCase("hosted-client/withholds-in-flight-read-past-deadline", "deadline", ["C2-4"]),
  stopUseCase("hosted-client/withholds-in-flight-read-on-late-erasure", "late", ["7.18-7", "C2-5", "CL-22a"]),
  stopUseCase("hosted-client/withholds-in-flight-read-after-as-outage", "outage", ["C2-6", "CL-22a"]),
];
