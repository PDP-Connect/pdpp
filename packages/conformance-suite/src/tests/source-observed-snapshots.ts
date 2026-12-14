// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import type {
  CapturedSyntheticDerivedDeclaration,
  CapturedSyntheticPeriodRecord,
  SourceArtifactsFamily,
} from "../harness/families/source-artifacts.ts";
import { captureSourceArtifact } from "../harness/families/source-artifacts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome, Evidence } from "../report/result.ts";
import { recordedExample, sampledPass } from "../report/tested-example.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";
import { isObject } from "../source/family-oracles.ts";

type Json = Readonly<Record<string, unknown>>;

interface DeclarationShape {
  readonly revision: string;
  readonly sourceId: string;
  readonly streams: ReadonlyMap<string, Json>;
}

function declarationShape(raw: unknown): DeclarationShape | undefined {
  if (!(isObject(raw) && isObject(raw.source) && Array.isArray(raw.streams))) {
    return;
  }
  const { id } = raw.source;
  const revision = raw.declaration_version;
  if (typeof id !== "string" || !id || typeof revision !== "string" || !revision) {
    return;
  }
  const streams = new Map<string, Json>();
  for (const entry of raw.streams) {
    if (!isObject(entry) || typeof entry.name !== "string" || !entry.name || streams.has(entry.name)) {
      return;
    }
    streams.set(entry.name, entry);
  }
  return { sourceId: id, revision, streams };
}

function capturedContent(sample: CapturedSyntheticPeriodRecord): Json | undefined {
  const { ownerPage, content } = sample;
  const { body } = ownerPage;
  if (ownerPage.status !== 200 || !isObject(body) || body.object !== "list" || !Array.isArray(body.data)) {
    return;
  }
  const matched = body.data.filter(
    (candidate) =>
      isObject(candidate) &&
      candidate.object === "record" &&
      candidate.deleted !== true &&
      candidate.stream === content.stream &&
      candidate.instance_id === content.instanceId &&
      candidate.id === content.recordId
  );
  const [row] = matched;
  if (
    matched.length === 1 &&
    isObject(row) &&
    isObject(row.data) &&
    isDeepStrictEqual(row.data[content.field], content.times)
  ) {
    return row.data;
  }
  return undefined;
}

function outsideContent(capture: CapturedSyntheticPeriodRecord, declared: DeclarationShape): Json | undefined {
  if (
    capture.origin !== "synthetic-fixture" ||
    capture.sourceId !== declared.sourceId ||
    capture.declarationVersion !== declared.revision
  ) {
    return;
  }
  const data = capturedContent(capture);
  const stream = declared.streams.get(capture.content.stream);
  const field = stream?.consent_time_field;
  const schema = isObject(stream?.schema) && isObject(stream.schema.properties) ? stream.schema.properties : undefined;
  const declaration = typeof field === "string" ? schema?.[field] : undefined;
  const format = isObject(declaration) ? declaration.format : undefined;
  if (
    !(data && stream && typeof field === "string" && capture.content.field !== field) ||
    (format !== "date" && format !== "date-time") ||
    !isConsentTimeValue(data[field], format) ||
    !capture.content.times.every((value) => isConsentTimeValue(value, format))
  ) {
    return;
  }
  return capture.content.times.some((value) => {
    const order = compareConsentTimes(value, data[field], format);
    return order !== undefined && order !== 0;
  })
    ? stream
    : undefined;
}

const periodCaseId = "5.6-4/captured-period-content-matches-the-declaration-flag";

function observedPeriod(family: SourceArtifactsFamily): AssertionOutcome {
  const published = declarationShape(captureSourceArtifact(family, false).declaration);
  const outside = published
    ? (family.observedPeriodRecords ?? []).flatMap((capture) => {
        const stream = outsideContent(capture, published);
        return stream ? [stream] : [];
      })
    : [];
  if (!outside.length) {
    const text =
      "A matching declaration revision, completed synthetic owner record read and independently captured producer content times outside the record's consent-time value.";
    return {
      outcome: "not-run",
      reason: family.observedPeriodRecords
        ? reason.fixture("synthetic-period-records", text)
        : reason.control("observedPeriodRecords", text),
    };
  }
  if (outside.some((stream) => stream.consent_time_content_may_exceed !== true)) {
    const detail =
      "A matched synthetic period record contained other times, but its stream did not declare consent_time_content_may_exceed: true.";
    return {
      outcome: "fail",
      detail,
      evidence: [{ source: "Matched synthetic producer, owner page and declaration captures", observation: detail }],
    };
  }
  const assertion = "The sampled source streams whose records contain outside times declared the required flag.";
  const wire: Evidence[] = outside.map(() => ({
    request: { method: "GET", url: "/v1/streams/*/records", headers: {} },
    response: { status: 200, headers: {}, body: "<synthetic record omitted>" },
  }));
  const example = recordedExample({ caseId: periodCaseId, assertion, evidence: wire });
  return {
    outcome: "pass",
    evidence: [{ source: "Matched synthetic producer, owner page and declaration captures", observation: assertion }],
    ...(example && sampledPass([example])),
  };
}

function matchingDerived(
  capture: CapturedSyntheticDerivedDeclaration,
  published: DeclarationShape
): { readonly context: string; readonly name: string; readonly declared: DeclarationShape } | undefined {
  if (
    capture.origin !== "synthetic-fixture" ||
    capture.declarationRead.status !== 200 ||
    !capture.contextId.trim() ||
    !capture.observedDerivedStream.trim()
  ) {
    return;
  }
  const served = declarationShape(capture.declarationRead.body);
  return served?.sourceId === published.sourceId && served.revision === published.revision
    ? { context: capture.contextId, name: capture.observedDerivedStream, declared: served }
    : undefined;
}

const staticCaseId = "S12-predicate-based-grant-scoping-4-m/derived-streams-preexist-both-requests";

function observedStaticDeclaration(family: SourceArtifactsFamily): AssertionOutcome {
  const published = declarationShape(captureSourceArtifact(family, false).declaration);
  const missingText =
    "The published declaration and two independently completed synthetic request contexts at the same source and declaration revision, with observed derived stream names.";
  const missing = {
    outcome: "not-run",
    reason: family.observedDerivedDeclarations
      ? reason.fixture("synthetic-derived-declarations", missingText)
      : reason.control("observedDerivedDeclarations", missingText),
  } as const;
  if (!published) {
    return missing;
  }
  const captures = (family.observedDerivedDeclarations ?? []).map((capture) => matchingDerived(capture, published));
  if (captures.some((capture) => capture === undefined)) {
    return missing;
  }
  const valid = captures.filter((capture) => capture !== undefined);
  if (new Set(valid.map(({ context }) => context)).size < 2) {
    return missing;
  }
  const derivedNames = new Set(valid.map(({ name }) => name));
  if (
    [...derivedNames].some(
      (name) => !published.streams.has(name) || valid.some(({ declared }) => !declared.streams.has(name))
    )
  ) {
    const detail =
      "An observed derived stream was not statically declared in the published snapshot and in both same-revision request contexts.";
    return {
      outcome: "fail",
      detail,
      evidence: [{ source: "Independently captured synthetic declarations", observation: detail }],
    };
  }
  const assertion =
    "The sampled derived streams already existed in the published declaration and remained declared in both same-revision contexts.";
  const wire = valid.map(() => ({
    request: { method: "GET", url: "/source-declaration", headers: {} },
    response: { status: 200, headers: {}, body: "<synthetic declaration omitted>" },
  }));
  const example = recordedExample({ caseId: staticCaseId, assertion, evidence: wire });
  return {
    outcome: "pass",
    evidence: [{ source: "Independently captured synthetic declarations", observation: assertion }],
    ...(example && sampledPass([example])),
  };
}

export const OBSERVED_SOURCE_SNAPSHOT_CASES: readonly FamilyCase<"sourceArtifacts">[] = [
  {
    caseId: periodCaseId,
    family: "sourceArtifacts",
    requirements: [requirementRecord("5.6-4")],
    run: (family) => Promise.resolve(observedPeriod(family)),
  },
  {
    caseId: staticCaseId,
    family: "sourceArtifacts",
    requirements: [requirementRecord("S12-predicate-based-grant-scoping-4-m")],
    run: (family) => Promise.resolve(observedStaticDeclaration(family)),
  },
];
