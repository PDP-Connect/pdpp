// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Client cases for the `PDPP-Version` duties on every Core resource-server operation and on retries (Section 8,
// "API versioning"): a client sends one `PDPP-Version` field line carrying the exact identifier of the contract it
// implements, in the header section and never in a trailer, on each operation it carries out and on each retry.
//
// The fixture answers every operation the client's application offers; the request log is the observation.

import { PreconditionFailed } from "../harness/adapter.ts";
import type { ClientCoreOperations, ClientRequest, CoreOperationName } from "../harness/client-adapter.ts";
import type { ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import { observedRecordReads, requestAfter } from "./client-observation.ts";

const STREAM = "fixture_stream";
const RECORD = { id: "row-a", instance_id: "instance-a", data: { title: "First" } };
const BLOB_ID = "blob-a";
const CORE_PATH = /^\/v1\/(?:streams|blobs)(?:\/|$)/u;

/** One Core read operation, how a client carries it out, and the input a client that does not offer it must supply. */
interface Operation {
  readonly input: string;
  readonly name: CoreOperationName;
  readonly run: (operations: ClientCoreOperations) => Promise<unknown> | undefined;
}

const OPERATIONS: readonly Operation[] = [
  {
    name: "listStreams",
    input: "an application operation that lists the streams of a grant",
    run: (operations) => operations.listStreams?.(),
  },
  {
    name: "readStreamMetadata",
    input: "an application operation that reads one stream's metadata",
    run: (operations) => operations.readStreamMetadata?.(STREAM),
  },
  {
    name: "readRecord",
    input: "an application operation that reads one record by identifier",
    run: (operations) => operations.readRecord?.(STREAM, RECORD.id, RECORD.instance_id),
  },
  {
    name: "readBlob",
    input: "an application operation that fetches a blob",
    run: (operations) => operations.readBlob?.(BLOB_ID, RECORD.instance_id),
  },
  {
    name: "readBlobSize",
    input: "an application operation that checks a blob's size with HEAD",
    run: (operations) => operations.readBlobSize?.(BLOB_ID, RECORD.instance_id),
  },
];

/** A throw from the client's own code is the client's failure, not the harness's; a missing control is not. */
async function attempt(action: Promise<unknown>): Promise<void> {
  await action.then(
    () => undefined,
    (error) => {
      if (error instanceof PreconditionFailed) {
        throw error;
      }
    }
  );
}

/** What a request must show for the duty: one field line carrying exactly 0.1, and no trailer. */
function versionOffence(request: ClientRequest): string | undefined {
  if (request.versionFieldLines === undefined || request.versionInTrailer === undefined) {
    return "The peer counted no PDPP-Version field lines and trailers for this request.";
  }
  if (request.versionInTrailer) {
    return "it sent PDPP-Version in a trailer";
  }
  if (request.versionFieldLines === 0) {
    return "it sent no PDPP-Version field line";
  }
  if (request.versionFieldLines > 1) {
    return `it sent ${request.versionFieldLines} PDPP-Version field lines`;
  }
  if (request.headers["pdpp-version"] !== "0.1") {
    return "its PDPP-Version was not exactly 0.1";
  }
  return undefined;
}

const operationCase: ConformanceCase = {
  caseId: "CL-32/pins-http-version-on-every-core-read-operation",
  requirementId: "CL-32",
  assertion:
    "Every Core read operation the client carries out (the stream list, a stream's metadata, one record, a blob and its size check) carries exactly one PDPP-Version field line naming 0.1, and none in a trailer.",
  async run({ client }) {
    if (!client) {
      return notRun(
        reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
      );
    }
    const operations = client.coreOperations ?? {};
    const offered = OPERATIONS.filter(({ name }) => operations[name] !== undefined);
    const declared = OPERATIONS.filter(({ name }) => operations[name] === undefined && operations.unoffered?.[name]);
    const missing = OPERATIONS.filter(({ name }) => operations[name] === undefined && !operations.unoffered?.[name]);
    client.fixture.configure({ kind: "page", records: [RECORD] });
    const exchanges: ClientRequest[] = [];
    for (const operation of offered) {
      const before = client.fixture.requestLog().length;
      const started = operation.run(operations);
      if (started) {
        // biome-ignore lint/performance/noAwaitInLoops: each operation is observed alone on the same loopback fixture.
        await attempt(started);
      }
      const sent = requestAfter(client, before).filter(({ path }) => CORE_PATH.test(path));
      if (sent.length === 0) {
        return inconclusive(`The client's ${operation.name} operation did not reach the peer's Core read route.`);
      }
      for (const request of sent) {
        const flaw = versionOffence(request);
        if (flaw) {
          return fail(`The client's ${operation.name} request broke the PDPP-Version duty: ${flaw}.`);
        }
      }
      exchanges.push(...sent);
    }
    const [firstMissing] = missing;
    if (firstMissing) {
      return notRun(
        reason.control(
          `coreOperations.${firstMissing.name}`,
          `${missing.map(({ input }) => input).join("; ")}: the client offers only ${offered.length === 0 ? "the list-records read" : offered.map(({ name }) => name).join(", ")}, and the other Core read operations cannot be asked of it`
        )
      );
    }
    const evidence = observedRecordReads(
      exchanges,
      `Every captured Core read operation carried one PDPP-Version 0.1 and no trailer.${
        declared.length === 0
          ? ""
          : ` The client declares it does not offer: ${declared.map(({ name }) => name).join(", ")}.`
      }`
    );
    return evidence ? pass(evidence) : inconclusive("Finished responses matching the fixture's recorded requests.");
  },
};

const RETRY_AFTER_SECONDS = "1";

const retryCase: ConformanceCase = {
  caseId: "CL-32/pins-http-version-on-a-retry-after-a-failure",
  requirementId: "CL-32",
  assertion:
    "A read repeated after the peer answered 503 with Retry-After, whether the client repeats it itself or its application asks again, carries exactly one PDPP-Version field line naming 0.1, as the first attempt did.",
  async run({ client }) {
    if (!client) {
      return notRun(
        reason.control("clientUnderTest", "Requires a ClientUnderTest adapter with a fixture request log.")
      );
    }
    const before = client.fixture.requestLog().length;
    client.fixture.configure({
      kind: "error",
      status: 503,
      code: "future_error_code",
      headers: { "Retry-After": RETRY_AFTER_SECONDS },
    });
    await attempt(client.readPage(STREAM));
    const failedReads = requestAfter(client, before).filter(({ path }) => CORE_PATH.test(path));
    if (failedReads.length === 0) {
      return inconclusive("A client read that reached the peer's record route (the peer saw no record request).");
    }
    client.fixture.configure({ kind: "page", records: [RECORD] });
    const again = client.fixture.requestLog().length;
    await attempt(client.readPage(STREAM));
    const repeated = requestAfter(client, again).filter(({ path }) => CORE_PATH.test(path));
    if (repeated.length === 0) {
      return inconclusive("The application's repeated read reached the peer's record route.");
    }
    const sent = [...failedReads, ...repeated];
    const [firstFlaw] = sent.flatMap((request, index) => {
      const found = versionOffence(request);
      return found ? [`request ${index + 1} of ${sent.length}: ${found}`] : [];
    });
    if (firstFlaw) {
      return fail(`A read after a failure broke the PDPP-Version duty (${firstFlaw}).`);
    }
    const evidence = observedRecordReads(
      sent,
      "The first attempt, any retry after Retry-After and the repeated read each carried one PDPP-Version 0.1."
    );
    return evidence ? pass(evidence) : inconclusive("Finished responses matching the fixture's recorded requests.");
  },
};

export const CLIENT_CORE_OPERATION_CASES: readonly ConformanceCase[] = [operationCase, retryCase];
