// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Whether a target offers owner expansion (Core 2239: "Owner-token current-capability reads MAY use declared
// expansion against current serving metadata"). Three observations make the absence: the owner read of the primary
// stream is served (the refusal below is the expansion's, not the read's), the published metadata of every stream the fixture
// names decodes and declares nothing under `query.expand`, and one `expand[]` request is refused 400 with no
// records. A declared expansion, an unreadable metadata document or a served `expand[]` request leaves each case to
// judge the duty. The measurement is taken once per family run and shared by the whole expansion group.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { decodedListReply, errorOf, Observation, object, rows } from "./resource-family-kit.ts";

type NotApplicable = Extract<AssertionOutcome, { outcome: "not-applicable" }>;

/** The capability item the owner expansion records state as their trigger. */
const EXPANSION_CAPABILITY = "owner-current-capability-expansion";

/** The relation name asked for when metadata lists none; no stream of the fixture can declare it. */
const UNDECLARED_RELATION = "pdpp_conformance_undeclared_relation";

export type OwnerExpansionOffer =
  | {
      readonly kind: "not-offered";
      readonly unexpanded: PdppResponse;
      readonly metadata: readonly PdppResponse[];
      readonly refusal: PdppResponse;
      readonly relation: string;
    }
  | { readonly kind: "offered-or-undecided" };

const measured = new WeakMap<ResourcesFamily, Promise<OwnerExpansionOffer>>();

/** The shared measurement. Taken once per family run, whichever owner-expansion case asks first. */
export function measureOwnerExpansionOffer(family: ResourcesFamily, owner: string): Promise<OwnerExpansionOffer> {
  const existing = measured.get(family);
  if (existing) {
    return existing;
  }
  const pending = probeOwnerExpansionOffer(family, owner);
  measured.set(family, pending);
  return pending;
}

const streamPath = (stream: string) => `/streams/${encodeURIComponent(stream)}`;

async function probeOwnerExpansionOffer(family: ResourcesFamily, owner: string): Promise<OwnerExpansionOffer> {
  const { streams, records } = family.fixture.cast;
  // The stream the fixture seeds for expansion may sit outside the cast's three; its metadata is read too.
  const named = [streams.primary, streams.related, streams.unrelated, family.fixture.ownerQuery?.expansion?.stream];
  const inspected = [...new Set(named.filter((stream): stream is string => typeof stream === "string"))];
  const seen = new Observation("Owner expansion offer probe", true);
  const listPath = `${streamPath(streams.primary)}/records`;
  const unexpanded = await seen.get(family, listPath, { token: owner, query: { limit: "100" } });
  const served =
    decodedListReply(unexpanded) && rows(object(unexpanded.json).data).some((row) => object(row).id === records.shared);
  if (!served) {
    return { kind: "offered-or-undecided" };
  }
  const metadata: PdppResponse[] = [];
  let relation = UNDECLARED_RELATION;
  for (const stream of inspected) {
    // biome-ignore lint/performance/noAwaitInLoops: one metadata document per stream, in order.
    const reply = await seen.get(family, streamPath(stream), { token: owner });
    const document = object(reply.json);
    if (reply.status !== 200 || document.name !== stream) {
      return { kind: "offered-or-undecided" };
    }
    if (rows(object(document.query).expand).length > 0) {
      return { kind: "offered-or-undecided" };
    }
    const listed = rows(document.relationships)
      .map((entry) => object(entry).name)
      .find((name): name is string => typeof name === "string");
    if (listed !== undefined && relation === UNDECLARED_RELATION) {
      relation = listed;
    }
    metadata.push(reply);
  }
  const refusal = await seen.get(family, listPath, { token: owner, query: { limit: "100", "expand[]": relation } });
  const refused =
    refusal.status === 400 &&
    errorOf(refusal).code === "invalid_expand" &&
    rows(object(refusal.json).data).length === 0;
  return refused ? { kind: "not-offered", unexpanded, metadata, refusal, relation } : { kind: "offered-or-undecided" };
}

/** The measured answer as evidence, in the words of what the product answered. */
export function ownerExpansionEvidence(offer: Extract<OwnerExpansionOffer, { kind: "not-offered" }>) {
  const { unexpanded, metadata, refusal, relation } = offer;
  const label = (response: PdppResponse) =>
    `${response.evidence.request.method} ${response.evidence.request.url} (owner token)`;
  return {
    evidence: [
      {
        source: label(unexpanded),
        observation: "The owner read without expansion answered 200 with the fixture records.",
      },
      ...metadata.map((reply) => ({
        source: label(reply),
        observation: "The published stream metadata declared no relation under `query.expand`.",
      })),
      {
        source: label(refusal),
        observation: `Expanding "${relation}" was refused with HTTP ${refusal.status} ${String(errorOf(refusal).code)} and served no records: owner expansion not offered (measured).`,
      },
    ] as const,
    exchanges: [unexpanded.evidence, ...metadata.map((reply) => reply.evidence), refusal.evidence],
  };
}

/**
 * Each record is excused by its own planned Core condition. A record whose trigger is not the owner expansion
 * capability keeps its duty and stays not run: the refusal says nothing about it.
 */
export function whenOwnerExpansionNotOffered(
  ids: readonly string[],
  offer: Extract<OwnerExpansionOffer, { kind: "not-offered" }>
): Record<string, AssertionOutcome> {
  const absent = ownerExpansionEvidence(offer);
  return Object.fromEntries(
    ids.map((id): [string, AssertionOutcome] => {
      const { trigger } = requirementRecord(id);
      const excused = trigger.kind === "optional-capability" && trigger.capability === EXPANSION_CAPABILITY;
      return [
        id,
        excused
          ? ({
              outcome: "not-applicable",
              condition: { coreLine: trigger.coreLine, condition: trigger.condition },
              ...absent,
            } satisfies NotApplicable)
          : {
              outcome: "not-run",
              reason: reason.fixture(
                "owner-expansion-trigger",
                `${id} does not condition on owner expansion, so the refused expansion does not decide it`
              ),
            },
      ];
    })
  );
}
