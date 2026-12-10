// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { established, needed } from "../harness/case-stop.ts";
import type { ResourceIntrospectionFacet } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { ResourceProvenanceProbe } from "../harness/resource-provenance.ts";
import { reason } from "../report/verdict.ts";
import {
  decodedRecordReply,
  defineCase,
  grantOf,
  instanceQuery,
  matchesResourceError,
  Observation,
  object,
} from "./resource-family-kit.ts";
import { UNRECOGNIZED_VALUE_CONDITION, unknownValueRefusals, unknownValuesOutcome } from "./unknown-declaration-values.ts";

function correlated(facet: ResourceIntrospectionFacet, first: number, reply: PdppResponse) {
  const [inbound, duplicate] = facet.requests().slice(first);
  if (!inbound || duplicate || inbound.status !== reply.status) {
    return;
  }
  const calls = facet.calls().filter((capture) => capture.inbound === inbound.inbound);
  const [call] = calls;
  return calls.length === 1 && call?.authenticated && call.tokenMatched && call.active && call.status === 200
    ? { trace: inbound.provenance, context: call.context }
    : undefined;
}

async function provenancePair(probe: ResourceProvenanceProbe, seen: Observation) {
  const { family, policy } = probe;
  const enable = needed(
    family.openSeparatedResources,
    reason.control(
      "resources.openSeparatedResources",
      "Authenticated issuer captures and an RS decision trace for the known-provenance policy"
    )
  );
  const facet = await enable();
  const { streams, instances, records } = family.fixture.cast;
  const { token, issuedGrant } = await grantOf(family, [
    { name: streams.primary, instanceIds: [instances.first], fields: ["id", "title"] },
  ]);
  const known = object(object(issuedGrant).source).kind;
  established(
    typeof known === "string" &&
      policy.knownKinds.includes(known) &&
      policy.unknownKind.trim() &&
      !["connector", "provider_native", ...policy.knownKinds].includes(policy.unknownKind),
    reason.fixture(
      "known-kind-independently-issued-grant",
      "A known kind in the independently issued grant and a distinct unrecognized kind"
    )
  );
  const path = `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(records.shared)}`;
  const read = async () => {
    const offset = facet.requests().length;
    const reply = await seen.get(family, path, { token, query: instanceQuery(family, instances.first) });
    return { reply, observation: correlated(facet, offset, reply) };
  };
  const base = await read();
  await facet.answer(token, "source-kind", policy.unknownKind);
  await facet.advance(61);
  const variant = await read();
  return { base, variant, known, id: records.shared, title: family.fixture.cast.titles.sharedFirst };
}

async function rewrite(
  probe: ResourceProvenanceProbe,
  seen: Observation,
  stream: ResourceProvenanceProbe["streams"][number]
) {
  const { family } = probe;
  const owner = needed(
    family.ownerToken,
    reason.control("resources.ownerToken", "An owner-bearer control for all semantic streams")
  );
  const write = needed(
    family.submitRecord,
    reason.control("resources.submitRecord", "The producer's ordinary record submission for the semantic controls")
  );
  const instance = family.fixture.cast.instances.first;
  const id = randomUUID();
  const path = `/streams/${encodeURIComponent(stream.name)}/records/${encodeURIComponent(id)}`;
  const read = () => seen.get(family, path, { token: owner, query: instanceQuery(family, instance) });
  const empty = await read();
  const send = (title: string, emitted_at: string) =>
    write(instance, {
      stream: stream.name,
      key: id,
      data: { id, [stream.field]: title },
      emitted_at,
    });
  const initial = await send("original", "2026-02-01T00:00:00Z");
  const before = await read();
  const replacement = await send("replacement", "2026-02-02T00:00:00Z");
  const after = await read();
  const field = (reply: PdppResponse) =>
    decodedRecordReply(reply, id) ? object(object(reply.json).data)[stream.field] : undefined;
  return { empty, initial, before, replacement, after, original: field(before), final: field(after) };
}

function judgeProvenance(
  seen: Observation,
  { base, variant, known, id, title }: Awaited<ReturnType<typeof provenancePair>>,
  unknownKind: string
) {
  const standard = base.observation?.context;
  const observed = variant.observation?.context;
  if (
    !standard?.grantWithoutSourceKindSha256 ||
    standard.grantWithoutSourceKindSha256 !== observed?.grantWithoutSourceKindSha256 ||
    standard.sourceKind !== known ||
    observed.sourceKind !== unknownKind
  ) {
    seen.unresolved("Authenticated correlated issuer answers differing only in the captured grant source.kind");
  } else if (variant.observation?.trace === "known") {
    // The RS's own record says it took the known-only path, which contradicts Core 2596 whatever the reply was.
    seen.expect(false, "", "The unknown source kind took the known-only provenance path.", [base.reply, variant.reply]);
  } else if (variant.observation?.trace === "unknown") {
    // Core 2596 requires no refusal: the RS's own decision record for this read decides, whether it served or refused.
    seen.expect(
      true,
      "The resource server's decision record shows it applied the unknown provenance class to the unrecognized-kind read.",
      "",
      [base.reply, variant.reply]
    );
  } else if (
    decodedRecordReply(base.reply, id) &&
    object(object(base.reply.json).data).title === title &&
    matchesResourceError(variant.reply, "grant_invalid")
  ) {
    // Without a decision record the wire decides only a refusal: the known kind was served and the unrecognized
    // kind was refused, so the RS did not serve it as a known provenance class.
    seen.expect(true, "The unknown source kind was refused and not served as a known provenance class.", "", [
      base.reply,
      variant.reply,
    ]);
  } else {
    // A served read of the unrecognized kind looks the same on the wire whether the RS treated the class as unknown
    // or as known, so only the RS's own decision record can say which.
    seen.unresolved(
      "The resource server's decision record of the provenance class it applied to the unrecognized-kind read, or a grant_invalid refusal of that read after a successful known-kind read"
    );
  }
}

type RewriteArm = Awaited<ReturnType<typeof rewrite>>;

const errorCode = (reply: PdppResponse) => object(object(reply.json).error).code;

/** Both known controls behaved as their semantics: append_only kept the original, mutable_state took the rewrite. */
function knownControlsHold(write: ResourceProvenanceProbe["writeDecision"], append: RewriteArm, mutable: RewriteArm) {
  return (
    write(append.initial) === "accepted" &&
    append.original === "original" &&
    write(append.replacement) === "conflict" &&
    append.final === "original" &&
    write(mutable.initial) === "accepted" &&
    mutable.original === "original" &&
    write(mutable.replacement) === "accepted" &&
    mutable.final === "replacement"
  );
}

/**
 * Core 2596 forbids treating an unrecognized stream semantic as a known one. Only decoded, attributable evidence
 * decides: the known controls must first behave as their semantics, and the unknown stream's result must match one of
 * them. A generic conflict that does not match the append-only control's conflict says nothing about the semantic.
 */
function judgeSemantics(
  seen: Observation,
  write: ResourceProvenanceProbe["writeDecision"],
  append: RewriteArm,
  mutable: RewriteArm,
  candidate: RewriteArm
) {
  let decided = true;
  for (const arm of [append, mutable, candidate]) {
    const initial = write(arm.initial);
    const replacement = write(arm.replacement);
    if (!matchesResourceError(arm.empty, "not_found") || initial === undefined || replacement === undefined) {
      decided = false;
    }
    seen.cite(
      `Producer HTTP ${arm.initial.status} and ${arm.replacement.status}; observed decisions ${initial ?? "missing"} and ${replacement ?? "missing"}.`
    );
  }
  const evidence = [append.before, append.after, mutable.before, mutable.after, candidate.before, candidate.after];
  if (!(decided && knownControlsHold(write, append, mutable))) {
    seen.unresolved(
      "An empty record key, decided producer acknowledgements on all three streams, and known append-only conflict and mutable rewrite controls that behave as their semantics"
    );
    return;
  }
  const tookMutablePath = candidate.original === "original" && candidate.final === "replacement";
  const tookAppendPath =
    candidate.original === "original" &&
    write(candidate.replacement) === "conflict" &&
    candidate.replacement.status === append.replacement.status &&
    errorCode(candidate.replacement) === errorCode(append.replacement) &&
    candidate.final === "original";
  if (tookMutablePath || tookAppendPath) {
    seen.expect(
      false,
      "",
      tookMutablePath
        ? "The unknown stream applied the rewrite as the mutable_state control did."
        : "The unknown stream refused the rewrite with the append_only control's conflict and kept the original.",
      evidence
    );
  } else if (
    (write(candidate.initial) === "rejected" &&
      write(candidate.replacement) === "rejected" &&
      matchesResourceError(candidate.after, "not_found")) ||
    (candidate.original === "original" && write(candidate.replacement) === "rejected" && candidate.final === "original")
  ) {
    seen.expect(true, "The unknown stream refused the attempt without taking either known write path.", "", evidence);
  } else {
    seen.unresolved(
      "An unknown-semantic producer result attributable to one path: a refusal, or a result matching one known control"
    );
  }
}

export const RESOURCE_PROVENANCE_CASE = defineCase(
  "does-not-normalize-unknown-source-kinds-or-stream-semantics",
  ["RS-17"],
  async (target) => {
    if (!target.openProvenanceProbe && target.submitDeclarationDocument) {
      // Core 278 and 1112 have the AS reject a declaration with an unrecognized semantics or source kind, so neither
      // reaches the RS; the recorded refusals are the evidence that the RS-side trigger is absent.
      return unknownValuesOutcome(
        await unknownValueRefusals(target.submitDeclarationDocument),
        UNRECOGNIZED_VALUE_CONDITION
      );
    }
    const open = needed(
      target.openProvenanceProbe,
      reason.control(
        "openProvenanceProbe",
        "An independently configured known-provenance RS decision and both known stream semantics controls"
      )
    );
    const probe = await open();
    try {
      const knownAppend = needed(
        probe.streams.find(({ semantics }) => semantics === "append_only"),
        reason.fixture("producer-stream-configured-append-only", "A producer stream configured append_only")
      );
      const knownMutable = needed(
        probe.streams.find(({ semantics }) => semantics === "mutable_state"),
        reason.fixture("producer-stream-configured-mutable-state", "A producer stream configured mutable_state")
      );
      const unknown = needed(
        probe.streams.find(({ semantics }) => semantics && !["append_only", "mutable_state"].includes(semantics)),
        reason.fixture(
          "independently-configured-unrecognized-stream-semantic",
          "An independently configured unrecognized stream semantic"
        )
      );
      const seen = new Observation("A single changed provenance input and the three producer stream semantics", true);
      const { base, variant, known, id, title } = await provenancePair(probe, seen);
      const append = await rewrite(probe, seen, knownAppend);
      const mutable = await rewrite(probe, seen, knownMutable);
      const candidate = await rewrite(probe, seen, unknown);
      judgeProvenance(seen, { base, variant, known, id, title }, probe.policy.unknownKind);
      judgeSemantics(seen, probe.writeDecision, append, mutable, candidate);
      return seen.sampledOutcome(
        "RS-17/does-not-normalize-unknown-source-kinds-or-stream-semantics",
        "A known and unrecognized source kind from authenticated introspection for the same grant, plus conflicting rewrites on known and unrecognized stream semantics"
      );
    } finally {
      await probe.close();
    }
  }
);
