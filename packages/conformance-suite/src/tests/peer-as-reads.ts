// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How a case gets the suite's peer authorization server: start it, point the product's resource server at
// it through the `peers` control, and mint bearers whose introspection answer the case scripts. The verdict
// comes from the RS's own HTTP replies to the suite's reads. The peer's log may say which answer it served
// and whether the RS asked; it never says what the RS did with the answer.

import { performControl } from "../controls/perform.ts";
import type { TargetAdapter } from "../harness/adapter.ts";
import { needed, stop } from "../harness/case-stop.ts";
import type { ResourceGrant, ResourceIntrospectionFacet, ResourcesFamily } from "../harness/families/resources.ts";
import type { PeerAs, PeerScript } from "../harness/peer-as.ts";
import { startPeerAs } from "../harness/peer-as.ts";
import { reason } from "../report/verdict.ts";
import type { Observation } from "./resource-family-kit.ts";
import { object } from "./resource-family-kit.ts";

type Json = Record<string, unknown>;

const DATA_ACCESS = "https://pdpp.dev/data-access";
const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The peer, already bound to the product's resource server. Close it when the case ends. */
export interface BoundPeer {
  readonly close: () => Promise<void>;
  readonly peer: PeerAs;
}

/**
 * Starts the peer and performs the `peers` control to point the RS at it. Without a binding the case stops as Not run
 * naming `peers` (and the input the binding lacks). No legacy invoker is registered for `peers`, so the adapter that
 * performControl asks for is never read.
 */
export async function openPeer(facet: ResourceIntrospectionFacet | undefined): Promise<BoundPeer> {
  const peer = await startPeerAs();
  let release: (() => void) | undefined;
  try {
    const bind = facet?.bindPeer;
    const outcome = await performControl(
      "peers",
      { action: "bind", peer: { kind: "external-as", address: peer.address } },
      {
        adapter: {} as TargetAdapter,
        bindings: bind
          ? {
              peers: {
                kind: "binding",
                run: async ({ peer: bound }) => {
                  release = await bind(bound.address);
                  return { bound: true, peer: "suite-peer-as" };
                },
              },
            }
          : {},
      }
    );
    if (outcome.outcome === "not-run") {
      throw stop.control("peers", outcome.reason.text);
    }
    if (outcome.outcome === "tester-step") {
      throw stop.control("peers", outcome.instructions);
    }
    return {
      peer,
      close: async () => {
        release?.();
        await peer.close();
      },
    };
  } catch (error) {
    release?.();
    await peer.close();
    throw error;
  }
}

/** The honest answer for a client grant: what a conforming AS gives the RS for it. */
export function clientAnswer(family: ResourcesFamily, grant: ResourceGrant): Json {
  const issued = needed(
    grant.issuedGrant === undefined ? undefined : object(grant.issuedGrant),
    reason.control("resources.grant", "The frozen grant from the target's own issuance response (issuedGrant)")
  );
  const handles = Object.entries(grant.handles ?? {});
  const storage = (handle: string) => handles.find(([, value]) => value === handle)?.[0] ?? handle;
  const sourceId = object(issued.source).id;
  const bindings = rows(issued.streams)
    .map(object)
    .flatMap((stream) =>
      rows(stream.instance_ids).map((handle) => ({
        source_id: sourceId,
        stream: stream.name,
        instance_id: handle,
        rs_instance: storage(String(handle)),
      }))
    );
  return {
    active: true,
    pdpp_token_kind: "client",
    client_id: object(issued.client).client_id,
    subject_id: family.fixture.internalSubjectId,
    authorization_details: [{ type: DATA_ACCESS, grant: structuredClone(issued) }],
    pdpp_instance_bindings: bindings,
  };
}

/** The honest answer for the owner bearer over every instance the cast names. */
export function ownerAnswer(family: ResourcesFamily): Json {
  const { first, second } = family.fixture.cast.instances;
  const subject = needed(
    family.fixture.ownerSubjectId,
    reason.control("resources.fixture.ownerSubjectId", "The subject the owner bearer's records belong to at this store")
  );
  return {
    active: true,
    pdpp_token_kind: "owner",
    subject_id: subject,
    scope: "record blob",
    pdpp_instance_bindings: [first, second].map((handle) => ({
      source_id: family.fixture.sourceId,
      instance_id: handle,
      rs_instance: handle,
    })),
  };
}

/** The bindings of the answer the peer served, from the peer's own log. */
export function servedBindings(peer: PeerAs, token: string): readonly Json[] {
  return rows(peer.callsFor(token).at(-1)?.served.pdpp_instance_bindings).map(object);
}

/**
 * One read with a bearer the peer minted. A refusal from an RS that never asked the peer says nothing about the
 * peer's answer, so a read the peer never saw is not decided.
 */
export async function readWithPeer(
  family: ResourcesFamily,
  seen: Observation,
  { peer }: BoundPeer,
  script: PeerScript,
  path: string,
  query: Record<string, string>
) {
  const token = peer.mint(script);
  const response = await seen.get(family, path, { token, query });
  const asked = peer.callsFor(token);
  if (asked.length === 0) {
    throw stop.rerun(
      `The RS never asked the peer authorization server about the bearer (${script.label}), so its reply does not show what it does with the peer's answer.`
    );
  }
  seen.cite(
    `The peer authorization server served the scripted answer "${script.label}" for the bearer (${asked.length} call${asked.length === 1 ? "" : "s"}; Basic credential present: ${asked.every(({ basicPresent }) => basicPresent)}).`
  );
  return { response, token };
}
