// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";

type Kind = "subject" | "grantor" | "instance" | "id-token-sub";
type Axis = "repeat" | "otherClient" | "otherIssuer" | "otherSubject" | "otherEntity" | "otherSource" | "otherStream";

interface EntityRow {
  readonly kind: Kind;
  readonly grantDigest: string;
  readonly observationAlias: string;
  readonly issuer: string;
  readonly subject: string;
  readonly clientSector: string;
  readonly clientId: string;
  /** Synthetic entity alias within the declared comparison; never a production identifier. */
  readonly entity: string;
  readonly source: string;
  readonly stream: string;
  /** An opaque comparison digest with the same fixture key, never the delivered identifier. */
  readonly identifierDigest: string;
  /** Redacted role observation and its observed artifact, not a fixture alias. */
  readonly captureDigest?: string;
  readonly artifactDigest?: string;
}

interface IndependentBinding extends Omit<EntityRow, "identifierDigest" | "observationAlias"> {
  readonly provenance: "independent-synthetic-binding";
  readonly fixtureDigest: string;
  readonly channel: "issued-grant" | "verified-id-token";
  readonly captureDigest: string;
  readonly artifactDigest: string;
}

interface IndependentAbsence {
  readonly provenance: "independent-synthetic-absence";
  readonly fixtureDigest: string;
  readonly anchorGrantDigest: string;
  readonly auditDigest: string;
  readonly observedAbsent: true;
}

export interface PairwiseEntityTable {
  readonly provenance: "independent-synthetic-fixture";
  readonly anchorGrantDigest: string;
  readonly anchorRows: Readonly<Partial<Record<Kind, string>>>;
  readonly optionalKinds: Readonly<Partial<Record<"grantor" | "id-token-sub", "present" | "absent">>>;
  readonly rows: readonly EntityRow[];
  readonly fixtureDigest?: string;
  readonly independentBindings?: readonly IndependentBinding[];
  readonly absence?: Readonly<Partial<Record<"grantor" | "id-token-sub", IndependentAbsence>>>;
}

export const pairwiseGrantDigest = (syntheticGrantId: string) =>
  createHash("sha256").update(syntheticGrantId).digest("hex");

type Dimension = "issuer" | "subject" | "clientSector" | "clientId" | "entity" | "source" | "stream";
const dimensions: readonly Dimension[] = [
  "issuer",
  "subject",
  "clientSector",
  "clientId",
  "entity",
  "source",
  "stream",
];
const changes: Readonly<Record<Axis, readonly Dimension[]>> = {
  repeat: [],
  otherClient: ["clientSector", "clientId"],
  otherIssuer: ["issuer"],
  otherSubject: ["subject"],
  otherEntity: ["entity"],
  otherSource: ["source", "entity"],
  otherStream: ["stream"],
};
const validDigest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const comparable = (row: EntityRow | undefined): row is EntityRow =>
  row != null &&
  validDigest(row.grantDigest) &&
  validDigest(row.identifierDigest) &&
  typeof row.observationAlias === "string" &&
  row.observationAlias.length > 0 &&
  dimensions.every((dim) => typeof row[dim] === "string" && row[dim].length > 0);

function verifiedRows(table: PairwiseEntityTable): readonly EntityRow[] {
  if (!validDigest(table.fixtureDigest) || !Array.isArray(table.independentBindings)) {
    return [];
  }
  const rows = table.rows.filter(comparable);
  const grantArtifacts = new Set(
    rows.filter(({ kind }) => kind !== "id-token-sub").map(({ artifactDigest }) => artifactDigest)
  );
  return rows.filter((row) => {
    if (
      !validDigest(row.captureDigest) ||
      !validDigest(row.artifactDigest) ||
      rows.filter(({ captureDigest }) => captureDigest === row.captureDigest).length !== 1 ||
      (row.kind === "id-token-sub" && grantArtifacts.has(row.artifactDigest))
    ) {
      return false;
    }
    const matches = table.independentBindings?.filter((entry) => entry?.captureDigest === row.captureDigest) ?? [];
    const [binding] = matches;
    return (
      matches.length === 1 &&
      binding?.provenance === "independent-synthetic-binding" &&
      binding.fixtureDigest === table.fixtureDigest &&
      binding.grantDigest === row.grantDigest &&
      binding.artifactDigest === row.artifactDigest &&
      binding.kind === row.kind &&
      binding.channel === (row.kind === "id-token-sub" ? "verified-id-token" : "issued-grant") &&
      dimensions.every((dim) => binding[dim] === row[dim])
    );
  });
}

function independentlyAbsent(table: PairwiseEntityTable, kind: "grantor" | "id-token-sub"): boolean {
  const absent = table.absence?.[kind];
  return (
    absent?.provenance === "independent-synthetic-absence" &&
    absent.observedAbsent === true &&
    validDigest(absent.auditDigest) &&
    absent.anchorGrantDigest === table.anchorGrantDigest &&
    validDigest(absent.fixtureDigest) &&
    absent.fixtureDigest === table.fixtureDigest &&
    !table.rows.some((row) => row?.kind === kind)
  );
}

function matchesAxis(a: EntityRow, b: EntityRow, axis: Axis): boolean {
  if (a.observationAlias === b.observationAlias || a.kind !== b.kind) {
    return false;
  }
  // For subject.id itself, changing to another subject also changes the grant subject scope.
  const varied: readonly Dimension[] =
    a.kind === "subject" && axis === "otherEntity" ? ["subject", "entity"] : changes[axis];
  return dimensions.every((dim) => (a[dim] !== b[dim]) === varied.includes(dim));
}

type Limb = "pass" | "fail" | "not-run";
function limb(table: PairwiseEntityTable, rows: readonly EntityRow[], kind: Kind, axis: Axis, clientId?: string): Limb {
  const candidates = rows.filter((row) => row.kind === kind);
  const bases = candidates.filter(
    (row) =>
      row.grantDigest === table.anchorGrantDigest &&
      row.observationAlias === table.anchorRows?.[kind] &&
      (clientId === undefined || clientId === row.clientId)
  );
  const [a] = bases;
  if (bases.length !== 1 || !a) {
    return "not-run";
  }
  const comparisons = candidates.filter(
    (b) =>
      matchesAxis(a, b, axis) &&
      (axis === "otherStream" ? b.grantDigest === a.grantDigest : b.grantDigest !== a.grantDigest)
  );
  // For the cross-stream arm only the chosen anchor must be explicit: it is the independent originating observation.
  if (comparisons.length === 0) {
    return "not-run";
  }
  const stable = axis === "repeat" || axis === "otherStream";
  return comparisons.every((b) => (b.identifierDigest === a.identifierDigest) === stable) ? "pass" : "fail";
}

function record(limbs: readonly Limb[], need: string): AssertionOutcome {
  const detail = limbs.includes("fail")
    ? "A matched synthetic pair contradicted its required identity relationship."
    : "All required independently matched synthetic pairs had their expected identity relationships.";
  const evidence = [
    {
      source: "Nonsecret entity comparisons for an exact issued synthetic grant",
      observation: detail,
    },
  ] as const;
  if (limbs.includes("fail")) {
    return { outcome: "fail", detail, evidence };
  }
  if (!limbs.includes("not-run") && limbs.length > 0) {
    return { outcome: "pass", evidence };
  }
  return {
    outcome: "not-run",
    reason: reason.control("pairwiseEntityTable", need),
  };
}

export function judgePairwiseEntities(table: PairwiseEntityTable | undefined, anchor: string, clientId?: string) {
  const same =
    table?.provenance === "independent-synthetic-fixture" &&
    table.anchorGrantDigest === anchor &&
    validDigest(anchor) &&
    Array.isArray(table.rows);
  const bound = same ? verifiedRows(table) : [];
  const see = (kind: Kind, axis: Axis): Limb => (same ? limb(table, bound, kind, axis, clientId) : "not-run");
  const kinds = (optional: "grantor" | "id-token-sub", axes: readonly Axis[]): Limb[] => {
    const applicability = same ? table.optionalKinds?.[optional] : undefined;
    return applicability === "absent"
      ? table && independentlyAbsent(table, optional)
        ? []
        : ["not-run"]
      : applicability === "present"
        ? axes.map((axis) => see(optional, axis))
        : ["not-run"];
  };
  return {
    "7-1398-5": record(
      (
        ["repeat", "otherIssuer", "otherSubject", "otherClient", "otherSource", "otherEntity", "otherStream"] as const
      ).map((axis) => see("instance", axis)),
      "Matched issuer, subject, sector, source, instance, repeat and same-instance cross-stream controls."
    ),
    "7.4-2b": record(
      [
        see("subject", "repeat"),
        see("subject", "otherEntity"),
        see("instance", "repeat"),
        see("instance", "otherEntity"),
        ...kinds("grantor", ["repeat", "otherEntity"]),
      ],
      "Independent stable and no-reassignment pairs for each applicable subject, grantor and instance."
    ),
    "AS-29a": record(
      [
        see("subject", "otherClient"),
        see("instance", "otherClient"),
        ...kinds("grantor", ["otherClient"]),
        ...kinds("id-token-sub", ["otherClient"]),
      ],
      "Distinct-sector observations for each applicable subject, grantor, instance and ID-token subject."
    ),
  };
}
