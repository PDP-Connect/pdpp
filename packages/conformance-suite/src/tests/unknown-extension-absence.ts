// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 7-1391-5 (Core 1391, grant `extensions`): "Core preserves or ignores an unknown extension value and does not parse it."
// The duty arises when a grant carries an unknown extension value. A co-located target has no cooperating issuer that can
// attach one, so the ordinary route is to read what its own issuance answers carry. When an ordinary grant carries no
// `extensions` member there is no extension value for Core to preserve or ignore, and the record is Not applicable with that
// issuance answer as the evidence. The observation is of the grants this run issued, not of every code path.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { measuredCoLocation } from "./resource-family-introspection.ts";
import { grantOf, object, rows } from "./resource-family-kit.ts";

/** The grant objects an issuance answer carries: the frozen grant and each authorization detail's `grant`. */
function grantsIn(issuedGrant: unknown, capture: unknown): readonly Readonly<Record<string, unknown>>[] {
  const details = rows(object(capture).authorization_details).map((detail) => object(object(detail).grant));
  return [object(issuedGrant), ...details].filter((grant) => Object.keys(grant).length > 0);
}

export async function whenNoExtensionValue(family: ResourcesFamily): Promise<AssertionOutcome | undefined> {
  if (family.openSeparatedResources || family.resourceTopology === "separated") {
    return undefined;
  }
  // Without a declared co-located topology, the connect trace (the same measurement that closes the separated-only
  // records) must show that the server consults no introspection endpoint, so its grant is the one its issuance froze.
  const colocation = family.resourceTopology === "co-located" ? undefined : await measuredCoLocation(family);
  if (family.resourceTopology !== "co-located" && colocation === undefined) {
    return undefined;
  }
  const { streams, instances } = family.fixture.cast;
  const stream = family.fixture.streams.find(({ name }) => name === streams.primary);
  if (!stream) {
    return undefined;
  }
  const grant = await grantOf(family, [
    {
      name: stream.name,
      fields: [...new Set([...stream.requiredFields, "id", "title"])],
      instanceIds: [instances.first],
    },
  ]);
  const issued = grantsIn(grant.issuedGrant, grant.issuanceCapture?.json);
  // A grant the answer does not expose, or one that carries `extensions`, is not an absence.
  if (issued.length === 0 || issued.some((entry) => Object.hasOwn(entry, "extensions"))) {
    return undefined;
  }
  const { trigger } = requirementRecord("7-1391-5");
  if (trigger.kind !== "core-condition") {
    throw new Error("7-1391-5 no longer conditions on an unknown extension value.");
  }
  const capture = grant.issuanceCapture;
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      {
        source: capture
          ? `${capture.evidence.request.method} ${capture.evidence.request.url} (authorization-code exchange)`
          : "The grant the target's issuance answer froze",
        observation: `An ordinary grant issued in this run carries no \`extensions\` member (${issued.length} grant object${issued.length === 1 ? "" : "s"} read): no unknown extension value is present for Core to preserve or ignore (measured).`,
      },
      ...(colocation ?? []),
    ],
    ...(capture && { exchanges: [capture.evidence] }),
  };
}
