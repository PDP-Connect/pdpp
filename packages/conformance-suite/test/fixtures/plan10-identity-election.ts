// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Fictional observation records only. In particular, "id-token-sub" is a label for a
// digest of a comparison marker, not a token or an instruction to obtain one.
import { pairwiseGrantDigest, type PairwiseEntityTable } from "../../src/harness/pairwise-entity-table.ts";
import type {
  IdentifierElection,
  SelectionFixture,
  SelectionReviewTerms,
} from "../../src/harness/selection-fixture.ts";
import { DATA_ACCESS } from "../../src/tests/selection-request-shape.ts";

type EntityRow = PairwiseEntityTable["rows"][number];
type Kind = EntityRow["kind"];
type Coordinates = Pick<EntityRow, "issuer" | "subject" | "clientSector" | "clientId" | "entity" | "source" | "stream">;
type BoundRow = EntityRow & { readonly captureDigest: string; readonly artifactDigest: string };
type IndependentBinding = NonNullable<PairwiseEntityTable["independentBindings"]>[number];

const fixtureDigest = (label: string) => pairwiseGrantDigest(`disposable-plan10-e/${label}`);
export const ANCHOR_GRANT = fixtureDigest("grant/anchor");
export const CLIENT = "fixture-receiving-client";
const pairwiseFixtureDigest = fixtureDigest("actor-comparison-inventory");
const alternateClient = { clientSector: "fixture-sector-b", clientId: "fixture-other-client" };
const coordinates: Omit<Coordinates, "entity"> = {
  issuer: "fixture-issuer-a",
  subject: "fixture-subject-a",
  clientSector: "fixture-sector-a",
  clientId: CLIENT,
  source: "fixture-source-a",
  stream: "fixture-stream-a",
};

interface Comparison {
  readonly alias: string;
  readonly change: Partial<Coordinates>;
  readonly marker: string;
  readonly sameGrant?: true;
}

// Values are authored observations, not inferred by the pairing oracle. A marker can
// legitimately repeat in a different fixture; only a matched comparison gives it meaning.
const comparisons: Readonly<Record<Kind, readonly Comparison[]>> = {
  subject: [
    { alias: "repeat", change: {}, marker: "subject-a1" },
    { alias: "other-subject", change: { subject: "fixture-subject-b", entity: "fixture-subject-entity-b" }, marker: "subject-b1" },
    { alias: "other-client", change: alternateClient, marker: "subject-a2" },
  ],
  grantor: [
    { alias: "repeat", change: {}, marker: "grantor-a1" },
    { alias: "other-grantor", change: { entity: "fixture-grantor-entity-b" }, marker: "grantor-b1" },
    { alias: "other-client", change: alternateClient, marker: "grantor-a2" },
  ],
  instance: [
    { alias: "repeat", change: {}, marker: "instance-a1" },
    { alias: "other-issuer", change: { issuer: "fixture-issuer-b" }, marker: "instance-b1" },
    { alias: "other-subject", change: { subject: "fixture-subject-b" }, marker: "instance-b2" },
    { alias: "other-client", change: alternateClient, marker: "instance-b3" },
    { alias: "other-instance", change: { entity: "fixture-instance-entity-b" }, marker: "instance-b4" },
    { alias: "other-source", change: { source: "fixture-source-b", entity: "fixture-source-b-instance-a" }, marker: "instance-b5" },
    { alias: "other-stream", change: { stream: "fixture-stream-b" }, marker: "instance-a1", sameGrant: true },
  ],
  "id-token-sub": [
    { alias: "other-client", change: alternateClient, marker: "id-token-sub-a2" },
  ],
};

function rowsFor(kind: Kind): readonly EntityRow[] {
  const display = { ...coordinates, entity: `fixture-${kind}-entity-a` };
  return [{
    ...display,
    kind,
    grantDigest: ANCHOR_GRANT,
    observationAlias: `${kind}/anchor`,
    identifierDigest: fixtureDigest(`marker/${kind}-a1`),
  }, ...comparisons[kind].map(({ alias, change, marker, sameGrant }) => ({
    ...display,
    ...change,
    kind,
    grantDigest: sameGrant ? ANCHOR_GRANT : fixtureDigest(`grant/${kind}/${alias}`),
    observationAlias: `${kind}/${alias}`,
    identifierDigest: fixtureDigest(`marker/${marker}`),
  }))];
}

const channelFor = (kind: Kind) => kind === "id-token-sub" ? "verified-id-token" : "issued-grant";

function withCapture(row: EntityRow): BoundRow {
  // The grant and the synthetic ID-token claim are different artifact channels,
  // even when represented under the same originating synthetic grant digest.
  return {
    ...row,
    captureDigest: fixtureDigest(`capture/${row.observationAlias}`),
    artifactDigest: fixtureDigest(`artifact/${channelFor(row.kind)}/${row.grantDigest}`),
  };
}

function independentBinding(row: BoundRow): IndependentBinding {
  const {
    kind, grantDigest, issuer, subject, clientSector, clientId, entity, source, stream, captureDigest, artifactDigest,
  } = row;
  // Fixture-model independent provenance binds the capture to its scope and artifact,
  // not to the observed identifier value. No real artifact or identity is issued.
  return {
    provenance: "independent-synthetic-binding",
    fixtureDigest: pairwiseFixtureDigest,
    channel: channelFor(kind),
    kind,
    grantDigest,
    issuer,
    subject,
    clientSector,
    clientId,
    entity,
    source,
    stream,
    captureDigest,
    artifactDigest,
  };
}

export function idTokenSubjectAbsence() {
  return {
    provenance: "independent-synthetic-absence",
    fixtureDigest: pairwiseFixtureDigest,
    anchorGrantDigest: ANCHOR_GRANT,
    auditDigest: fixtureDigest("absence/id-token-sub"),
    observedAbsent: true,
  } as const;
}

export function pairwiseTestInventory() {
  const rows = [...rowsFor("subject"), ...rowsFor("grantor"), ...rowsFor("instance"), ...rowsFor("id-token-sub")]
    .map(withCapture);
  return {
    provenance: "independent-synthetic-fixture",
    fixtureDigest: pairwiseFixtureDigest,
    anchorGrantDigest: ANCHOR_GRANT,
    anchorRows: {
      subject: "subject/anchor",
      grantor: "grantor/anchor",
      instance: "instance/anchor",
      "id-token-sub": "id-token-sub/anchor",
    },
    optionalKinds: { grantor: "present", "id-token-sub": "present" },
    rows,
    independentBindings: rows.map(independentBinding),
  } satisfies PairwiseEntityTable;
}

export interface ElectionObservation {
  /** Independent fictional records of the final display, final artifact, retained record and issued identifier. */
  readonly review: SelectionReviewTerms;
  readonly artifact?: SelectionReviewTerms;
  readonly retained?: SelectionReviewTerms;
  readonly issuedSubject: string;
}

interface ElectionOrder {
  readonly before: ElectionObservation;
  readonly changeTo: IdentifierElection;
  readonly after: ElectionObservation;
}

export type ElectionInventory = Readonly<Record<IdentifierElection, ElectionOrder | null>>;
export const ELECTION_INVENTORY = {
  chosen: {
    before: {
      review: { clientId: CLIENT, subjectId: "fixture-chosen-identifier-a" },
      artifact: { clientId: CLIENT, subjectId: "fixture-chosen-identifier-a" },
      retained: { clientId: CLIENT, subjectId: "fixture-chosen-identifier-a" },
      issuedSubject: "fixture-chosen-identifier-a",
    },
    changeTo: "pairwise",
    after: {
      review: { clientId: CLIENT, subjectId: "fixture-chosen-identifier-a" },
      artifact: { clientId: CLIENT, subjectId: "fixture-chosen-identifier-a" },
      retained: { clientId: CLIENT, subjectId: "fixture-chosen-identifier-a" },
      issuedSubject: "fixture-chosen-identifier-a",
    },
  },
  pairwise: {
    before: {
      review: { clientId: CLIENT, subjectId: "fixture-pairwise-identifier-a" },
      artifact: { clientId: CLIENT, subjectId: "fixture-pairwise-identifier-a" },
      retained: { clientId: CLIENT, subjectId: "fixture-pairwise-identifier-a" },
      issuedSubject: "fixture-pairwise-identifier-a",
    },
    changeTo: "chosen",
    after: {
      review: { clientId: CLIENT, subjectId: "fixture-pairwise-identifier-a" },
      artifact: { clientId: CLIENT, subjectId: "fixture-pairwise-identifier-a" },
      retained: { clientId: CLIENT, subjectId: "fixture-pairwise-identifier-a" },
      issuedSubject: "fixture-pairwise-identifier-a",
    },
  },
} as const satisfies ElectionInventory;

/** Only replays in-memory rows into the suite's ordinary result shape; no I/O or account exists. */
export function replayElectionInventory(inventory: ElectionInventory): SelectionFixture {
  let order: ElectionOrder | null = null;
  let stage: "before" | "await-change" | "after" | "done" = "done";
  return {
    clientId: CLIENT,
    instanceId: "fixture-instance-entity-a",
    identifierElection: {
      begin: (first) => {
        order = inventory[first];
        stage = order ? "before" : "done";
        return Promise.resolve(order ? first : null);
      },
      change: (to) => {
        if (stage !== "await-change" || to !== order?.changeTo) {
          return Promise.resolve(null);
        }
        stage = "after";
        return Promise.resolve(true);
      },
    },
    submit: () => {
      const phase = stage;
      const captured = phase === "before" ? order?.before : phase === "after" ? order?.after : undefined;
      if (!captured) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        outcome: { status: 201, body: { session_id: "fictional-election-review" } },
        choose: () => Promise.resolve({
          review: {
            shown: captured.review,
            ...(captured.artifact ? { artifact: captured.artifact } : {}),
            approve: () => {
              if (stage !== phase) {
                return Promise.resolve(null);
              }
              stage = phase === "before" ? "await-change" : "done";
              return Promise.resolve({
                outcome: {
                  status: 200,
                  body: { authorization_details: [{ type: DATA_ACCESS, grant: { subject: { id: captured.issuedSubject } } }] },
                },
                ...(captured.retained ? { retained: captured.retained } : {}),
              });
            },
          },
        }),
      });
    },
  };
}
