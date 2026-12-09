// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Composed record evidence under one pinned profile: the proof covers `refs`
// (4.7-3), and a mapping item's proof authenticates the complete referenced item
// and the attester's record identifier (4.7-8).
//
// Core cannot decide either clause, because the proof format belongs to the
// profile. The suite therefore reads a record from the target over HTTP, asks the
// profile's independent offline verifier for a verdict on that record, and asks
// again after one edit at a time. A conforming proof rejects each edit at the
// mapping item. Three controls keep a verdict from being credited by accident:
// the pin must match the supplied document, the unedited record must verify, and
// the verifier must reject a changed covered value. A missing item, a failed
// control or an edit that does not isolate the mapping link is Not verified, never `pass`.

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { errorBody, requestCore } from "../harness/http.ts";
import type {
  EvidenceBindingEdit,
  EvidenceBindingFixture,
  EvidenceVerdict,
} from "../harness/record-operator-fixture.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { decodeWireDecision } from "../harness/verdict-policy.ts";
import type { Evidence } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { object } from "./record-wire.ts";

type JsonObject = Record<string, unknown>;

const SHA256 = /^[a-f0-9]{64}$/u;
const ABSOLUTE_URI = /^[a-z][a-z0-9+.-]*:/iu;
/** An identifier only: no verifier or suite code retrieves it. */
const SYNTHETIC_REF = "urn:example:pdpp-conformance:edited-ref";
/** Item members other than `proof`. An identifier edit leaves all of them as served. */
const ITEM_STRUCTURE = ["id", "type", "attester", "covers", "refs"] as const;

const named = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/**
 * Check bytes against the digest a fixture claims and, when the operator supplies one apart from
 * the fixture, against that digest too. Returns the fault, or undefined when every check holds.
 */
export function digestFault(
  what: string,
  bytes: unknown,
  claimed: unknown,
  separate: string | undefined
): string | undefined {
  if (typeof claimed !== "string" || !SHA256.test(claimed)) {
    return `The ${what} needs a lowercase SHA-256 pin.`;
  }
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength === 0 ||
    createHash("sha256").update(bytes).digest("hex") !== claimed
  ) {
    return `The supplied ${what} does not hash to the pinned SHA-256.`;
  }
  if (separate !== undefined && separate !== claimed) {
    return `The pinned ${what} digest does not match the separately supplied digest.`;
  }
  return undefined;
}

function pinFault(fixture: EvidenceBindingFixture, verifierDigest: string | undefined): string | undefined {
  const { profile, verifier, document } = fixture;
  if (
    !(named(profile.type) && named(profile.uri) && ABSOLUTE_URI.test(profile.type) && ABSOLUTE_URI.test(profile.uri))
  ) {
    return "The pinned evidence type and document location must be absolute URIs.";
  }
  if (!(named(profile.revision) && named(verifier.name) && named(verifier.version))) {
    return "The pin must name the document revision and the verifier's name and version.";
  }
  if (!verifierDigest) {
    return "The verifier requires a separately supplied digest.";
  }
  return (
    digestFault("profile document", document, profile.sha256, undefined) ??
    digestFault("verifier bytes", verifier.bytes, verifier.sha256, verifierDigest)
  );
}

function itemsOf(record: JsonObject): JsonObject[] | undefined {
  const { evidence } = record;
  if (!Array.isArray(evidence)) {
    return undefined;
  }
  const items = evidence.map(object);
  return items.every((item) => item !== undefined) ? items : undefined;
}

function changedValue(value: unknown): unknown {
  if (typeof value === "string") {
    return `${value}~`;
  }
  if (typeof value === "number") {
    return value + 1;
  }
  return typeof value === "boolean" ? !value : "pdpp-conformance-changed-value";
}

interface Mapping {
  readonly index: number;
  readonly item: JsonObject;
  /** Local `id` values the mapping item's refs name among the delivered items. */
  readonly referenced: ReadonlySet<string>;
  readonly refs: readonly string[];
}

interface ServedBinding {
  readonly evidence: readonly Evidence[];
  readonly fixture: EvidenceBindingFixture;
  readonly mapping: Mapping;
  readonly record: JsonObject;
  readonly verify: (record: JsonObject) => Promise<EvidenceVerdict>;
}

type Opened = { readonly binding: ServedBinding } | { readonly verdict: CaseVerdict };

const MISSING_FIXTURE =
  "Requires evidenceBindingFixture: a served record with composed evidence of one pinned profile revision, the profile's defining document and its independent offline verifier.";

/** Read the record from the target and establish the controls every verdict depends on. */
async function openBinding({ adapter, path }: CaseContext): Promise<Opened> {
  const fixture = await adapter.evidenceBindingFixture?.();
  if (!fixture) {
    return {
      verdict: adapter.evidenceBindingFixture
        ? notRun(reason.fixture("composed-record-with-pinned-evidence", MISSING_FIXTURE))
        : notRun(reason.control("evidenceBindingFixture", MISSING_FIXTURE)),
    };
  }
  const unpinned = pinFault(fixture, adapter.independentPins?.evidenceVerifierSha256);
  if (unpinned) {
    return {
      verdict: notRun(
        reason.input(
          INPUT.artifact("independent-evidence-verifier"),
          `${unpinned} An unpinned verifier earns no credit.`
        )
      ),
    };
  }
  const response = await requestCore(
    adapter.baseUrl,
    path(`/streams/${encodeURIComponent(fixture.stream)}/records/${encodeURIComponent(fixture.recordId)}`),
    { token: fixture.accessToken, query: { instance_id: fixture.instanceId } }
  );
  const evidence = [response.evidence];
  const decision = decodeWireDecision(
    { status: response.status, body: response.json },
    {
      accepted: ({ body }) => {
        const row = object(body);
        return row?.object === "record" &&
          typeof row.stream === "string" &&
          typeof row.id === "string" &&
          typeof row.instance_id === "string" &&
          object(row.data)
          ? row
          : undefined;
      },
      refused: ({ status }) => {
        const error = errorBody(response);
        return status >= 400 &&
          status < 500 &&
          typeof error?.type === "string" &&
          error.type.trim() &&
          typeof error.code === "string"
          ? error.code
          : undefined;
      },
    },
    "The pinned fixture detail read did not establish a decoded record or refusal."
  );
  if ("missingInput" in decision) {
    return { verdict: inconclusive(decision.missingInput, evidence) };
  }
  if (decision.decision === "refused") {
    return { verdict: fail("The authorized fixture detail read returned a decoded refusal.", evidence) };
  }
  const record = decision.value;
  if (
    response.status !== 200 ||
    record.stream !== fixture.stream ||
    record.id !== fixture.recordId ||
    record.instance_id !== fixture.instanceId
  ) {
    return { verdict: fail("The authorized fixture detail read did not return the expected record.", evidence) };
  }
  const items = itemsOf(record);
  if (!items?.length) {
    return {
      verdict: notRun(
        reason.fixture(
          "served-record-with-evidence-items",
          "The served record carried no evidence items, so there is no binding to verify. Absence earns no credit."
        )
      ),
    };
  }
  const ids = new Set(items.flatMap((entry) => (named(entry.id) ? [entry.id] : [])));
  const candidates = items.flatMap((entry, position) => {
    const linked = Array.isArray(entry.refs) ? entry.refs.filter(named) : [];
    return entry.type === fixture.profile.type && linked.length > 0
      ? [{ index: position, item: entry, refs: linked }]
      : [];
  });
  const [chosen] = candidates;
  if (candidates.length !== 1 || !chosen) {
    return {
      verdict: notRun(
        reason.fixture(
          "one-pinned-evidence-item-with-references",
          `Expected exactly one served item of the pinned type with refs, found ${candidates.length}. Absence or ambiguity earns no credit.`
        )
      ),
    };
  }
  const { item } = chosen;
  const mapping: Mapping = {
    ...chosen,
    referenced: new Set(chosen.refs.filter((ref) => ids.has(ref) && ref !== item.id)),
  };
  const verify = (candidate: JsonObject) =>
    arrange("verify the record offline with the pinned verifier", () => fixture.verify(candidate));

  if ((await verify(record)) !== "valid") {
    return {
      verdict: notRun(
        reason.control(
          "evidenceBindingFixture.verify",
          "The pinned verifier did not accept the record the target served, so there is no conforming control for this verdict."
        )
      ),
    };
  }
  const pointer = Array.isArray(item.covers)
    ? item.covers.find((entry) => named(entry) && entry.startsWith("/"))
    : undefined;
  const data = object(record.data);
  const field = typeof pointer === "string" ? pointer.slice(1).replaceAll("~1", "/").replaceAll("~0", "~") : undefined;
  if (!(data && field !== undefined && Object.hasOwn(data, field))) {
    return {
      verdict: notRun(
        reason.fixture(
          "served-evidence-item-covering-present-field",
          "The mapping item covers no field present in the served data, so the verifier cannot be checked."
        )
      ),
    };
  }
  const control = await verify({ ...record, data: { ...data, [field]: changedValue(data[field]) } });
  if (control === "valid") {
    return {
      verdict: notRun(
        reason.control(
          "evidenceBindingFixture.verify",
          "The pinned verifier accepted a changed covered value, so it does not check the proof and its verdict on any edit shows nothing."
        )
      ),
    };
  }
  return { binding: { fixture, mapping, record, evidence, verify } };
}

function withMappingRefs(binding: ServedBinding, refs: readonly string[]): JsonObject {
  const { record, mapping } = binding;
  const items = itemsOf(record) ?? [];
  return { ...record, evidence: items.map((item, index) => (index === mapping.index ? { ...item, refs } : item)) };
}

/** Why an edit the fixture returned is not the isolated change the contract promises, if it is not. */
function editFault(binding: ServedBinding, edited: JsonObject, change: EvidenceBindingEdit): string | undefined {
  const { evidence: _served, ...served } = binding.record;
  const { evidence: _edited, ...outside } = edited;
  if (!isDeepStrictEqual(served, outside)) {
    return "it changed the record outside its evidence";
  }
  const before = itemsOf(binding.record) ?? [];
  const after = itemsOf(edited);
  if (!after || after.length !== before.length) {
    return "it did not return an evidence array of the same length";
  }
  if (after.some((item, index) => item.id !== before[index]?.id)) {
    return "it changed an item id";
  }
  const changed = after.flatMap((item, index) => (isDeepStrictEqual(item, before[index]) ? [] : [index]));
  if (changed.length === 0) {
    return "it left the evidence unchanged";
  }
  if (change === "attester-record-identifier") {
    return after.some(
      (item, index) => !ITEM_STRUCTURE.every((key) => isDeepStrictEqual(item[key], before[index]?.[key]))
    )
      ? "it changed an item member other than proof"
      : undefined;
  }
  if (changed.includes(binding.mapping.index)) {
    return "it changed the mapping item";
  }
  return changed.every((index) => binding.mapping.referenced.has(String(before[index]?.id)))
    ? undefined
    : "it changed an item that the mapping item does not reference";
}

interface Finding {
  readonly inconclusive?: string;
  readonly violation?: string;
}

/** Fail on any accepted edit. Otherwise Not verified on any edit that did not isolate the mapping link. */
function judge(findings: readonly Finding[], evidence: readonly Evidence[]): CaseVerdict {
  const violation = findings.find((finding) => finding.violation)?.violation;
  if (violation) {
    return fail(violation, evidence);
  }
  const reasons = findings.flatMap((finding) => (finding.inconclusive ? [finding.inconclusive] : []));
  return reasons.length ? inconclusive(reasons.join(" ")) : pass(evidence);
}

function verdictFinding(verdict: EvidenceVerdict, edit: string, accepted: string): Finding {
  if (verdict === "valid") {
    return { violation: `The pinned verifier accepted the mapping item's proof after ${edit}, so ${accepted}.` };
  }
  return verdict === "other-rejected"
    ? { inconclusive: `The verifier rejected the record after ${edit} for a reason outside the mapping item's proof.` }
    : {};
}

export const EVIDENCE_BINDING_CASES: readonly ConformanceCase[] = [
  {
    caseId: "4.7-3/proof-covers-refs",
    clauseId: "4.7-3",
    observation: { kind: "adapter-observed" },
    assertion:
      "Changing only the refs of a served mapping item makes the pinned profile's offline verifier reject that item's proof.",
    async run(context) {
      const opened = await openBinding(context);
      if (!("binding" in opened)) {
        return opened.verdict;
      }
      const { binding } = opened;
      const { refs } = binding.mapping;
      const edits: readonly [string, readonly string[]][] = [
        ["adding a reference", [...refs, SYNTHETIC_REF]],
        ["replacing its first reference", [SYNTHETIC_REF, ...refs.slice(1)]],
      ];
      const findings: Finding[] = [];
      for (const [edit, edited] of edits) {
        // biome-ignore lint/performance/noAwaitInLoops: each edit is verified independently of the others.
        const verdict = await binding.verify(withMappingRefs(binding, edited));
        findings.push(verdictFinding(verdict, edit, "the proof does not cover refs"));
      }
      return judge(findings, binding.evidence);
    },
  },
  {
    caseId: "4.7-8/mapping-proof-authenticates-referenced-item-and-identifier",
    clauseId: "4.7-8",
    observation: { kind: "adapter-observed" },
    assertion:
      "Editing the referenced item or the attester's record identifier makes the pinned profile's offline verifier reject the mapping item's proof.",
    async run(context) {
      const opened = await openBinding(context);
      if (!("binding" in opened)) {
        return opened.verdict;
      }
      const { binding } = opened;
      if (binding.mapping.referenced.size === 0) {
        return notRun(
          reason.fixture(
            "delivered-item-referenced-by-local-id",
            "The served mapping item names no delivered item by local id, so the referenced item cannot be edited. Whether an absolute URI may name the attester's item is the profile's rule."
          )
        );
      }
      const changes: readonly [EvidenceBindingEdit, string, string][] = [
        [
          "referenced-item",
          "the referenced item was substituted",
          "the proof does not authenticate the complete referenced item",
        ],
        [
          "attester-record-identifier",
          "the attester's record identifier was changed",
          "the proof does not authenticate the attester's record identifier",
        ],
      ];
      const findings: Finding[] = [];
      for (const [change, edit, accepted] of changes) {
        // biome-ignore lint/performance/noAwaitInLoops: each edit is built and verified independently of the others.
        const edited = await arrange(`apply the ${change} edit`, () =>
          binding.fixture.edit(structuredClone(binding.record), change)
        );
        if (!edited) {
          findings.push({ inconclusive: `The profile fixture cannot express the ${change} edit.` });
          continue;
        }
        const fault = editFault(binding, edited, change);
        if (fault) {
          findings.push({ inconclusive: `The fixture's ${change} edit is not an isolated change: ${fault}.` });
          continue;
        }
        findings.push(verdictFinding(await binding.verify(edited), edit, accepted));
      }
      return judge(findings, binding.evidence);
    },
  },
];
