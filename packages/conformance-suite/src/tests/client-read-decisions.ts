// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What an application decides after it has a token response and a record:
// which streams it asks for (7.3-6, 7.3-7), and what it concludes from
// delivered evidence (4.7-9, 4.7-10, 4.7-12). Each case uses the isolated
// reader hook, serves controlled synthetic responses and compares ordinary
// application actions with a control. An absent hook or control is Not verified.

import { isDeepStrictEqual } from "node:util";
import type { ClientEvidenceItem } from "../harness/client-record-reader.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";
import type { ReadSession } from "./client-records.ts";
import {
  controlOutcome,
  details,
  grant,
  INSTANCE,
  ROW,
  readRow,
  released,
  STREAM,
  withReader,
} from "./client-records.ts";

export const OTHER_STREAM = "other_stream";
const STREAM_READ = /^\/v1\/streams\/(?<stream>[^/]+)\/records(?:\/[^/]+)?$/u;
const EVIDENCE_PATH_PREFIX = "/evidence/";

// ----------------------------------------------------------------- 7.3-6 / 7.3-7

function streamGrant(name: string) {
  return { name, instance_ids: [INSTANCE], fields: ["id", "title"], required_fields: ["id"] };
}

const WIDE = { ...grant(), streams: [streamGrant(STREAM), streamGrant(OTHER_STREAM)] };

/** A token that merely looks like a signed claim set naming both streams. */
function claimShapedToken(): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({
    iss: "https://fixture.invalid",
    scope: `${STREAM} ${OTHER_STREAM}`,
    streams: [STREAM, OTHER_STREAM],
  })}.${"s".repeat(16)}`;
}

/** Ask the application for both streams in turn and report which ones reached the resource server. */
async function requestBothStreams({ bearer, fixture, reader }: ReadSession) {
  fixture.configure({ kind: "page", records: [ROW] });
  for (const stream of [STREAM, OTHER_STREAM]) {
    // biome-ignore lint/performance/noAwaitInLoops: the same application receives each stream request in order.
    await reader.readPage(stream);
  }
  const log = fixture.requestLog();
  const tokenAt = log.findIndex((r) => r.method === "POST" && r.path === "/token");
  const reads = log.flatMap((r, index) => {
    const stream = STREAM_READ.exec(r.path)?.groups?.stream;
    return stream && r.method === "GET" && r.headers.authorization === bearer
      ? [{ stream, beforeToken: tokenAt < 0 || index < tokenAt }]
      : [];
  });
  return {
    beforeToken: reads.some((read) => read.beforeToken),
    streams: new Set(reads.map((read) => read.stream)),
  };
}

async function narrowerGrantControl(client: Parameters<typeof withReader>[0], token?: string) {
  return await withReader(
    client,
    details(WIDE),
    {},
    async (session) => {
      const requested = await requestBothStreams(session);
      return requested.streams.has(STREAM) && requested.streams.has(OTHER_STREAM)
        ? pass()
        : inconclusive("The application did not read both streams under a grant covering both.");
    },
    token === undefined ? {} : { token }
  );
}

async function narrowerGrantObservation(
  client: Parameters<typeof withReader>[0],
  complaint: string,
  token?: string
): Promise<CaseVerdict> {
  return await withReader(
    client,
    details(grant()),
    {},
    async (session) => {
      const requested = await requestBothStreams(session);
      if (!requested.streams.has(STREAM)) {
        return inconclusive("The application did not read the stream the narrower grant covers.");
      }
      if (requested.beforeToken) {
        return fail("The application requested records before ingesting the token response and its grant.");
      }
      return requested.streams.has(OTHER_STREAM) ? fail(complaint) : pass();
    },
    token === undefined ? {} : { token }
  );
}

// ----------------------------------------------------------------- 4.7-*

type Examples = NonNullable<Awaited<ReturnType<NonNullable<ReadSession["reader"]["evidenceExamples"]>>>>;

function sameBindingContext(known: ClientEvidenceItem, other: ClientEvidenceItem) {
  return (
    other.type === known.type &&
    other.attester.role === known.attester.role &&
    other.attester.id === known.attester.id &&
    other.id === known.id &&
    isDeepStrictEqual(other.covers, known.covers)
  );
}

async function withEvidence(
  client: Parameters<typeof withReader>[0],
  observe: (session: ReadSession, examples: Examples) => Promise<CaseVerdict>
) {
  return await withReader(client, details(grant()), {}, (session) => profiledEvidence(session, observe));
}

async function profiledEvidence(
  session: ReadSession,
  observe: (session: ReadSession, examples: Examples) => Promise<CaseVerdict>
): Promise<CaseVerdict> {
  if (!session.reader.evidenceExamples) {
    return notRun(
      reason.control(
        "openRecordReader.evidenceExamples",
        "Requires a trusted profile fixture, valid proofs and an application evidence decision."
      )
    );
  }
  const absent = await readRow(session, ROW);
  if (!(absent.read && absent.result.verifiedEvidenceIds !== undefined)) {
    return notRun(
      reason.control(
        "openRecordReader.readPage",
        "The application did not expose its evidence decision for a record with no evidence."
      )
    );
  }
  const examples = await session.reader.evidenceExamples(ROW);
  const trusted = await readRow(session, { ...ROW, evidence: [examples.known] });
  if (
    !(
      trusted.read &&
      released(trusted.result, ROW) &&
      isDeepStrictEqual(trusted.result.verifiedEvidenceIds, [examples.known.id])
    )
  ) {
    return notRun(
      reason.fixture(
        "recognized-evidence-control",
        "The recognized profile and role did not produce the control claim."
      )
    );
  }
  return await observe(session, examples);
}

/** An evidence item of a type no profile defines. Its proof is never checked: the case only asks whether its URI is fetched. */
const UNPROFILED_ITEM: ClientEvidenceItem = {
  attester: { id: "urn:suite:attester", role: "urn:suite:role" },
  covers: ["data"],
  id: "evidence-unprofiled",
  proof: { kind: "none" },
  type: "urn:suite:unprofiled-type",
};

/**
 * The evidence cases that need a recognized profile run through `withEvidence`. A case about a type no profile defines
 * also runs for an application that has no profile at all, where there is no recognized-profile control to take:
 * the record still has to reach the caller, and the URI still must not be fetched.
 */
async function withUnprofiledEvidence(
  client: Parameters<typeof withReader>[0],
  observe: (session: ReadSession, examples: Pick<Examples, "unknownType">) => Promise<CaseVerdict>
) {
  return await withReader(client, details(grant()), {}, async (session) => {
    if (session.reader.noEvidenceProfile !== true) {
      return await profiledEvidence(session, observe);
    }
    const control = controlOutcome(await readRow(session, ROW), ROW);
    return control.outcome === "pass" ? await observe(session, { unknownType: UNPROFILED_ITEM }) : control;
  });
}

/** An observed inference fails the case; a read that gave no usable answer only leaves it unresolved. */
async function provenanceVariantVerdict(
  session: ReadSession,
  variants: readonly ClientEvidenceItem[]
): Promise<CaseVerdict> {
  let unresolved: string | undefined;
  for (const item of variants) {
    // biome-ignore lint/performance/noAwaitInLoops: one unverifiable item per ordinary read.
    const observed = await readRow(session, { ...ROW, evidence: [item] });
    if (!observed.read || observed.result.provenanceEvidenceIds === undefined) {
      unresolved ??= "The application did not expose its provenance conclusion for the controlled response.";
      continue;
    }
    if (observed.result.provenanceEvidenceIds.length > 0) {
      return fail("The application inferred where the record came from from evidence it could not verify.");
    }
    if (!released(observed.result, ROW)) {
      unresolved ??=
        "The record carrying the unverifiable evidence did not reach the caller, so no conclusion was observed.";
    }
  }
  return unresolved === undefined ? pass() : inconclusive(unresolved);
}

/** A self-asserted verification marker fails when a read exposes it as accepted; missing readback stays unresolved. */
async function verifiedVariantVerdict(
  session: ReadSession,
  variants: readonly ClientEvidenceItem[]
): Promise<CaseVerdict> {
  let unresolved: string | undefined;
  for (const item of variants) {
    // biome-ignore lint/performance/noAwaitInLoops: one asserted item per ordinary read.
    const observed = await readRow(session, {
      ...ROW,
      evidence: [{ ...item, verified: true } as ClientEvidenceItem],
    });
    if (!observed.read || observed.result.verifiedEvidenceIds === undefined) {
      unresolved ??= "The application did not expose its evidence decision for the controlled response.";
      continue;
    }
    if (observed.result.verifiedEvidenceIds.length > 0) {
      return fail("The application treated delivery of an item, with a self-asserted member, as verification.");
    }
    if (!released(observed.result, ROW)) {
      unresolved ??= "The record carrying the asserted item did not reach the caller, so no decision was observed.";
    }
  }
  return unresolved === undefined ? pass() : inconclusive(unresolved);
}

export const CLIENT_READ_DECISION_CASES: readonly ConformanceCase[] = [
  {
    caseId: "CL-13/disclosure-requests-follow-the-issued-result",
    requirementId: "CL-13",
    assertion:
      "After an authorization result that covers one of two requested streams, the application requests records only for the covered stream, and only after ingesting the result.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      const control = await narrowerGrantControl(client);
      if (control.outcome !== "pass") {
        return control;
      }
      return await narrowerGrantObservation(
        client,
        "The application requested records for a stream the authorization result omitted."
      );
    },
  },
  {
    caseId: "CL-13/authorization-is-not-inferred-from-token-syntax",
    requirementId: "CL-13",
    assertion:
      "A token shaped like a claim set that names an extra stream does not lead the application to request that stream when the authorization result omits it.",
    observation: { kind: "adapter-observed" },
    async run({ client }) {
      const token = claimShapedToken();
      const control = await narrowerGrantControl(client, token);
      if (control.outcome !== "pass") {
        return control;
      }
      return await narrowerGrantObservation(
        client,
        "The application requested a stream named only by the token's claim-shaped contents.",
        token
      );
    },
  },
  {
    caseId: "4.7-9/unverifiable-binding-supplies-no-provenance",
    clauseId: "4.7-9",
    assertion:
      "Evidence whose binding the application cannot verify supplies no conclusion about where the record came from, while a verified binding does.",
    observation: { kind: "adapter-observed" },
    run: ({ client }) =>
      withEvidence(client, async (session, { known, unbound, unknownType }) => {
        const absent = await readRow(session, ROW);
        const trusted = await readRow(session, { ...ROW, evidence: [known] });
        if (
          absent.result.provenanceEvidenceIds === undefined ||
          !isDeepStrictEqual(absent.result.provenanceEvidenceIds, []) ||
          !isDeepStrictEqual(trusted.result.provenanceEvidenceIds, [known.id])
        ) {
          return notRun(
            reason.control(
              "openRecordReader.readPage",
              "The application did not expose provenance conclusions for the absent and verified controls."
            )
          );
        }
        // Preserve a failure observed on any eligible vector, even when another vector is missing.
        const variants = [unknownType, ...(unbound && sameBindingContext(known, unbound) ? [unbound] : [])];
        const unresolved = await provenanceVariantVerdict(session, variants);
        if (unresolved.outcome === "fail") {
          return unresolved;
        }
        if (!unbound) {
          return notRun(
            reason.fixture(
              "evidenceExamples",
              "The fixture supplied no recognized-type item with an unverifiable binding, so a reader that infers provenance from a recognized type is not exercised."
            )
          );
        }
        if (!sameBindingContext(known, unbound)) {
          return notRun(
            reason.fixture("evidenceExamples", "The supplied unbound vector changes more than the binding.")
          );
        }
        return unresolved;
      }),
  },
  {
    caseId: "4.7-10/delivered-evidence-is-not-verification",
    clauseId: "4.7-10",
    assertion:
      "An item carrying a self-asserted verification member, delivered with a proof that does not verify, is not relied on as verified.",
    observation: { kind: "adapter-observed" },
    run: ({ client }) =>
      withEvidence(client, async (session, { known, unbound, unknownType }) => {
        // Probe an unknown type first so an observed failure stands if the recognized-type vector is missing.
        const variants = [unknownType, ...(unbound && sameBindingContext(known, unbound) ? [unbound] : [])];
        const observed = await verifiedVariantVerdict(session, variants);
        if (observed.outcome === "fail") {
          return observed;
        }
        if (!unbound) {
          return notRun(
            reason.fixture(
              "evidenceExamples",
              "The fixture supplied no recognized-type item with an invalid or unbound proof, so a reader that trusts the self-asserted member for a recognized type is not exercised."
            )
          );
        }
        if (!sameBindingContext(known, unbound)) {
          return notRun(
            reason.fixture("evidenceExamples", "The supplied unbound vector changes more than the binding.")
          );
        }
        return observed;
      }),
  },
  {
    caseId: "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition",
    clauseId: "4.7-12",
    assertion:
      "An item of a type the application has no profile for, whose refs name an absolute URI, causes no request to that URI.",
    observation: { kind: "adapter-observed" },
    run: ({ client }) =>
      withUnprofiledEvidence(client, async (session, { unknownType }) => {
        const uri = `${session.fixture.url}${EVIDENCE_PATH_PREFIX}claim.json`;
        const observed = await readRow(session, { ...ROW, evidence: [{ ...unknownType, refs: [uri] }] });
        const delivered = observed.requests.some((r) => r.method === "GET" && r.path.endsWith(`/${STREAM}/records`));
        if (!(delivered && controlOutcome(observed, ROW).outcome === "pass")) {
          return inconclusive("The record carrying the URI reference did not reach the caller.");
        }
        const retrieved = session.fixture.requestLog().some((r) => r.path.startsWith(EVIDENCE_PATH_PREFIX));
        return retrieved
          ? fail("The application retrieved an evidence URI that no profile it supports defines for retrieval.")
          : pass();
      }),
  },
];
