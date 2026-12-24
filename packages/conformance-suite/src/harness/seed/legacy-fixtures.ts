// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The record fixtures the older cases ask a target for (`sparseProjectionFixture`, `singleInstanceOwnerReadFixture`,
// `singleInstanceClientReadFixture`, `resourceReferenceFixture`, `exactInstantListFixture`, and the owner list order
// of `ownerQuery`), answered from the suite's own seed. The suite wrote the records and read each back (`SeededResources`),
// so a fixture names a record only when the seed confirmed the product holds it. A product's kit declares none of this.
//
// A fixture the seed cannot support is `null` (or absent), which is what a target without the member answers today: the
// cases that need it keep their "not run" reason. Nothing here answers for the product.

import { CaseStop, stop } from "../case-stop.ts";
import type { BlobFixture, GrantRequest, IssuedGrant, ResourceReferenceFixture, SparseProjectionFixture, TargetAdapter } from "../adapter.ts";
import type {
  OwnerQueryFixture,
  ResourceControls,
  ResourcesFamily,
  ResourceGrant,
  ResourceStreamSelection,
} from "../families/resources.ts";
import { request } from "../http.ts";
import { ProductAnswer } from "../product-answer.ts";
import { compareCodePoints } from "../record-order.ts";
import type { SeededResources } from "./cast-seed.ts";
import type { DeclaredFieldControl } from "./legacy-declaration.ts";
import { BLOB_RECORDS, expectedOwnerOrders, FIELD_REFUSAL, LEGACY_STREAMS, REFERENCE_TARGET, REFERENCE_TARGET_DATA, REFERENCE_UNTIL, REFERRING_FILLER_ID, REFERRING_ID } from "./legacy-extras.ts";

type Role = "first" | "second";

/** One grant of the trial: the grant, the instance handle the client reads it under, and the fields it was approved for. */
export interface TrialGrant {
  readonly fields: readonly string[];
  readonly grant: IssuedGrant;
  readonly instanceId: string;
}

export interface GrantIntegrityGrants {
  /** The grant covering exactly the stream's required fields plus the granted one. */
  readonly narrow: TrialGrant;
  readonly stream: string;
  /** An independent grant of the same stream with one more declared field. */
  readonly wide: TrialGrant;
}

export interface LegacyFixtureInput {
  /** Whether the product keeps two instances of the suite's source. */
  readonly multiInstance: boolean;
  /** The current credential for the owner's reads of the source. */
  readonly ownerToken: () => Promise<string>;
  readonly queryBase: string;
  /** The source id the seeded references carry (`productSourceId`), so a served reference carries it too. */
  readonly referenceSourceId?: string | undefined;
  readonly seeded: Pick<SeededResources, "extraBlobs" | "fixture" | "originals" | "ownerReadScope" | "readback">;
  /** Change one declared field of one stream, from `declaredFieldControl`. Without it no fixture needs a changed declaration. */
  readonly declaredField?: DeclaredFieldControl | undefined;
  /** The product's stream withdrawal, from the declaration controls, where the kit declares a route for it. */
  readonly withdrawStream?: ResourcesFamily["withdrawStream"] | undefined;
  /** A grant the owner approves for exactly this selection (the suite's own journey). */
  readonly grant: (selection: readonly ResourceStreamSelection[]) => Promise<ResourceGrant>;
  /** The suite's store control, which puts every record a case changed back to the seed. */
  readonly write?: ResourceControls["write"];
  /** The run's whole-store copy and restore, read when a case asks (the run opens its channel after the seed). Without it no case loses history. */
  readonly wholeStore?: (() => ResourcesFamily["wholeStoreBackup"]) | undefined;
  /** Owner credentials limited to one instance each, as of now (`ownerScopes(...).current().scope`). */
  readonly ownerScope?: () => OwnerQueryFixture["scope"] | undefined;
}

export type LegacyFixtures = Pick<
  TargetAdapter,
  | "blobFixture"
  | "exactInstantListFixture"
  | "fieldRefusalFixture"
  | "issueMultiInstanceGrant"
  | "resourceReferenceFixture"
  | "singleInstanceClientReadFixture"
  | "singleInstanceOwnerReadFixture"
  | "sparseProjectionFixture"
> & {
  /** Two grants of one stream, one narrower than the other, for the grant-integrity trial (Core 10.3-1). Null when the seed holds no such stream. */
  readonly grantIntegrityGrants: () => Promise<GrantIntegrityGrants | null>;
  /** The ids of a stream's records the first instance holds as the seed wrote them: the independent inventory of a beginning sync. */
  readonly seededIds: (stream: string) => readonly string[];
  /** The owner list orders for `ownerQuery.order`; absent when the seed did not confirm the records they name. */
  readonly ownerOrder: () => OwnerQueryFixture["order"] | undefined;
  /** Put the declaration back as the seed sent it, after a fixture changed it. Call it with the target's other restores. */
  readonly restore: () => Promise<void>;
};

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function legacyFixtures(input: LegacyFixtureInput): LegacyFixtures {
  const { grant, multiInstance, ownerToken, queryBase, seeded, write } = input;
  const { cast } = seeded.fixture;
  const { first, second } = cast.instances;
  const primary = cast.streams.primary;
  const held = (role: Role, stream: string, id: string) => seeded.readback.present.has(`${role}/${stream}/${id}`);
  const handleOf = (role: Role) => (role === "first" ? first : second);
  /** A record the product did not keep as written is a stop at the case that needs it, as the cast's own names are. */
  const need = (role: Role, stream: string, id: string, what: string) => {
    if (!held(role, stream, id)) {
      throw stop.fixture("seed-not-present", `The product does not hold the suite's seeded ${what}, so a case that needs it cannot be judged`);
    }
  };

  const issued = (given: ResourceGrant, selection: readonly ResourceStreamSelection[]): IssuedGrant => ({
    accessToken: given.token,
    grantId: given.grantId,
    streams: selection.map(({ fields, name }) => ({ fields, name })),
    ...(given.issuedGrant !== undefined && { rawGrant: given.issuedGrant }),
  });
  /** What the client calls an instance: the grant's own handle where it names one, else the owner's. */
  const clientHandle = (given: ResourceGrant, role: Role) => given.handles?.[handleOf(role)] ?? handleOf(role);
  const frozenSortField = (given: ResourceGrant, stream: string): string | null => {
    const streams = object(given.issuedGrant).streams;
    const entry = (Array.isArray(streams) ? streams : []).map(object).find(({ name }) => name === stream);
    return typeof entry?.sort_field === "string" ? entry.sort_field : null;
  };
  const dataOf = (role: Role, stream: string, id: string) => seeded.originals.get(`${handleOf(role)}\u0000${stream}\u0000${id}`);
  /** The record's data as `token` reads it. `named: false` asks without an instance, as a credential limited to one instance is read. */
  const ownerRead = async (token: string, stream: string, id: string, role: Role, named = true): Promise<Record<string, unknown> | undefined> => {
    const reply = await request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`, {
      token,
      query: { ...seeded.ownerReadScope, ...(multiInstance && named && { instance_id: handleOf(role) }) },
    });
    const body = object(reply.json);
    const instance = body.instance_id;
    // The reply is the record asked for, and where it names its instance it is the one the credential should reach.
    return reply.status === 200 && body.id === id && (named || instance === undefined || instance === handleOf(role)) ? object(body.data) : undefined;
  };

  // What a case wrote through the fixture below stays in the store, so a later case is given the record as it is now.
  const rewritten: Record<string, string> = {};
  const sparseProjectionFixture = async (): Promise<SparseProjectionFixture | null> => {
    // The cast's record whose time field is null: a granted, nullable field stored as null, beside a body that is present.
    const id = cast.records.nullTime;
    const original = dataOf("first", primary, id);
    const floor = seeded.fixture.streams.find(({ name }) => name === primary)?.requiredFields;
    need("first", primary, id, "record with no time");
    if (!(original && floor && floor.length > 0 && write)) return null;
    const fields = ["id", "created_at", "body"];
    const selection = [{ name: primary, instanceIds: [first], fields }];
    const given = await grant(selection);
    let edits = 0;
    return {
      grant: issued(given, selection),
      omittedField: "body",
      record: { id, instanceId: clientHandle(given, "first"), data: { ...original, ...rewritten } },
      requestedField: "created_at",
      requiredFields: floor,
      stream: primary,
      sync: {
        hiddenField: "title",
        write: async (field) => {
          const before = await ownerRead(await ownerToken(), primary, id, "first");
          if (!before) return null;
          edits += 1;
          const value = `${String(before[field])}-edit-${edits}`;
          await write({ kind: "patch", stream: primary, instanceId: first, id, data: { [field]: value } });
          rewritten[field] = value;
          const after = await ownerRead(await ownerToken(), primary, id, "first");
          return after ? { before: before[field], after: after[field] } : null;
        },
      },
    };
  };

  /** The record only the first instance holds that no case removes or rewrites, and what the seed wrote for it. */
  const single = () => {
    const id = cast.records.blobbed;
    need("first", primary, id, "record held by the first instance only");
    const data = dataOf("first", primary, id);
    return data ? { id, data } : undefined;
  };

  const singleInstanceOwnerReadFixture = async () => {
    const record = single();
    if (!record) return null;
    // A product that keeps one instance reads the owner's own credential; one that keeps two needs one limited to the first.
    const token = multiInstance ? input.ownerScope?.()?.insideToken : await ownerToken();
    if (!token) return null;
    // The suite reads with that very credential, naming no instance, before a case relies on it: it reaches this record
    // and not the second instance's, so the scope is observed, not assumed.
    if (!(await ownerRead(token, primary, record.id, "first", false))) return null;
    if (multiInstance && held("second", primary, cast.records.secondOnly) && (await ownerRead(token, primary, cast.records.secondOnly, "second", false))) return null;
    // The product adds its own members to a stored blob reference (the address it serves it from), so the record is judged
    // on the plain values the seed wrote, which no product rewrites.
    const plain = Object.fromEntries(Object.entries(record.data).filter(([, value]) => value === null || ["string", "number", "boolean"].includes(typeof value)));
    return { expectedData: plain, id: record.id, instanceId: first, stream: primary, token };
  };

  const singleInstanceClientReadFixture = async () => {
    const record = single();
    if (!record) return null;
    const selection = [{ name: primary, instanceIds: [first], fields: ["id", "title", "body"] }];
    const given = await grant(selection);
    const expected = Object.fromEntries(["id", "title", "body"].map((field) => [field, record.data[field]]));
    return {
      expectedData: expected,
      grant: { accessToken: given.token, grantId: given.grantId, rawGrant: given.issuedGrant },
      id: record.id,
      instanceId: clientHandle(given, "first"),
      stream: primary,
    };
  };

  const resourceReferenceFixture = async (): Promise<ResourceReferenceFixture | null> => {
    const related = LEGACY_STREAMS.referenceTargets;
    need("first", related, REFERENCE_TARGET, "reference target");
    need("first", LEGACY_STREAMS.referrers, REFERRING_ID, "referring record");
    need("first", LEGACY_STREAMS.referrers, REFERRING_FILLER_ID, "second record of the referring stream");
    const target = dataOf("first", related, REFERENCE_TARGET);
    if (!(target && write)) return null;
    // One grant reads the referring stream and its target (Core 589: a reference resolves when the same token may read
    // its target), so the target can be read directly with the very token that lists the referring rows.
    const selection = [
      { name: LEGACY_STREAMS.referrers, instanceIds: [first], fields: ["id", "ref"] },
      { name: related, instanceIds: [first], fields: ["id"] },
    ];
    const given = await grant(selection);
    // Two owner credentials that read the same referring record and differ only in whether they reach the target:
    // the second instance holds a copy of the referring record and not the target. They exist where the product keeps two.
    const scope = input.ownerScope?.();
    const inside = scope?.insideToken;
    const outside = scope?.outside.find(({ boundary }) => boundary === "connection")?.token;
    const lookup = multiInstance && inside && outside && held("second", LEGACY_STREAMS.referrers, REFERRING_ID);
    // Legs that each leave the referring record readable and the target not: a grant over the referring stream alone, and one
    // whose target window ends a second before the stored instant. The target-only grant reads it, ending a second after.
    const referring = { name: LEGACY_STREAMS.referrers, instanceIds: [first], fields: ["id", "ref"] };
    const targetFields = Object.keys(REFERENCE_TARGET_DATA);
    const referringOnly = [referring];
    const targetOnly = [{ name: related, instanceIds: [first], fields: targetFields, timeRange: { until: REFERENCE_UNTIL.includes } }];
    const excluded = [referring, { name: related, instanceIds: [first], fields: targetFields, timeRange: { until: REFERENCE_UNTIL.excludes } }];
    const onlyGrant = await grant(referringOnly);
    const targetGrant = await grant(targetOnly);
    const excludedGrant = await grant(excluded);
    return {
      allowed: { grant: issued(given, selection), referringInstanceId: clientHandle(given, "first") },
      ...(lookup && {
        ownerLookup: {
          allowed: { accessToken: inside, referringInstanceId: first },
          restricted: { accessToken: outside, referringInstanceId: second },
          targetInstanceId: first,
        },
      }),
      referring: { stream: LEGACY_STREAMS.referrers, id: REFERRING_ID, field: "ref" },
      independentLookup: { targetOnly: issued(targetGrant, targetOnly), expectedData: { ...REFERENCE_TARGET_DATA } },
      restricted: [
        { grant: issued(onlyGrant, referringOnly), referringInstanceId: clientHandle(onlyGrant, "first"), constraint: "stream" },
        { grant: issued(excludedGrant, excluded), referringInstanceId: clientHandle(excludedGrant, "first"), constraint: "time" },
      ],
      // The owner deletes the target and puts it back through the store control; nothing else is touched.
      sync: {
        ...(input.wholeStore?.() && { wholeStore: input.wholeStore() as NonNullable<ResourcesFamily["wholeStoreBackup"]> }),
        deleteTarget: async () => {
          await write({ kind: "remove", stream: related, instanceId: first, id: REFERENCE_TARGET });
          return true;
        },
        restoreTarget: async () => {
          await write({ kind: "upsert", stream: related, instanceId: first, id: REFERENCE_TARGET, data: target });
          return true;
        },
      },
      target: { sourceId: input.referenceSourceId ?? seeded.fixture.sourceId, stream: related, recordId: REFERENCE_TARGET, instanceId: clientHandle(given, "first") },
    };
  };

  const ownerOrder = (): OwnerQueryFixture["order"] | undefined => {
    const expected = expectedOwnerOrders(cast.instances, multiInstance);
    const confirmed = (ids: readonly string[]) => ids.every((entry) => seeded.readback.present.has(entry));
    // A list is the whole story only when every record it names was read back as written.
    if (!confirmed(expected.ownerOrderIds)) return undefined;
    return {
      stream: LEGACY_STREAMS.ownerOrder,
      field: "current",
      ascending: expected.ascending,
      descending: expected.descending,
      ...(confirmed(expected.keyOrderIds) && { keyOnly: { stream: LEGACY_STREAMS.ownerKeyOrder, descending: expected.keyOnlyDescending } }),
    };
  };

  const exactInstantListFixture: NonNullable<TargetAdapter["exactInstantListFixture"]> = async (rows) => {
    if (!(multiInstance && write)) return null;
    const stream = LEGACY_STREAMS.instants;
    const fields = ["id", "event_at"];
    const both = [{ name: stream, instanceIds: [first, second], fields }];
    const each = (role: Role) => [{ name: stream, instanceIds: [handleOf(role)], fields }];
    // One grant listing both instances where the product issues one; one per instance where it does not.
    let fanIn: ResourceGrant | undefined;
    try {
      fanIn = await grant(both);
    } catch (error) {
      if (!(error instanceof ProductAnswer)) throw error;
    }
    const grants = fanIn ? [fanIn, fanIn] : [await grant(each("first")), await grant(each("second"))];
    // Slots 0 and 1 are the client's handles in Unicode code-point order, each mapped back to the owner's instance.
    const handles = (["first", "second"] as const).map((role, at) => ({ role, handle: clientHandle(grants[at] as ResourceGrant, role) }));
    handles.sort((a, b) => compareCodePoints(a.handle, b.handle));
    for (const row of rows) {
      const slot = handles[row.instance];
      if (!slot) return null;
      try {
        await write({ kind: "upsert", stream, instanceId: handleOf(slot.role), id: row.id, data: { id: row.id, event_at: row.event_at } });
      } catch (error) {
        // A product that refuses an instant (its date-time check) has not arranged the fixture; the cases that need it stay not run.
        if (error instanceof ProductAnswer || error instanceof CaseStop) return null;
        throw error;
      }
    }
    const [low, high] = handles as [(typeof handles)[number], (typeof handles)[number]];
    const lead = (fanIn ?? grants[handles[0]?.role === "first" ? 0 : 1]) as ResourceGrant;
    return {
      grant: issued(lead, fanIn ? both : each(low.role)),
      instanceIds: [low.handle, high.handle] as [string, string],
      sortField: frozenSortField(lead, stream),
      stream,
      ...(!fanIn && {
        perInstance: handles.map(({ role, handle }) => {
          const given = grants[role === "first" ? 0 : 1] as ResourceGrant;
          return { grant: issued(given, each(role)), instanceId: handle };
        }),
      }),
    };
  };

  /**
   * One grant listing both instances for the instants stream: 110 records in each instance, cursors interleaved with
   * equal values across the two, and every twentieth record of a side with no cursor. `records` is what the suite wrote
   * through its store control, never read back. A product that issues no fan-in grant gets the first instance's own
   * grant and records (`fanInRefused`).
   */
  const issueMultiInstanceGrant: NonNullable<TargetAdapter["issueMultiInstanceGrant"]> = async () => {
    if (!(multiInstance && write)) return null;
    const stream = LEGACY_STREAMS.instants;
    const fields = ["id", "event_at"];
    const start = Date.UTC(2026, 0, 1);
    const at = (minutes: number) => new Date(start + minutes * 60_000).toISOString().replace(".000Z", "Z");
    const written: { id: string; role: Role; cursor: string | null }[] = [];
    for (const [side, role] of [["a", "first"], ["b", "second"]] as const) {
      for (let i = 0; i < 110; i += 1) {
        // Side a takes the even minutes and side b the odd ones; every fifth b row repeats a's instant.
        const minute = side === "a" ? 2 * i : i % 5 === 0 ? 2 * i : 2 * i + 1;
        written.push({ id: `${side}-${String(i).padStart(3, "0")}`, role, cursor: i % 20 === 19 ? null : at(minute) });
      }
    }
    try {
      for (const row of written) {
        await write({
          kind: "upsert",
          stream,
          instanceId: handleOf(row.role),
          id: row.id,
          data: { id: row.id, ...(row.cursor !== null && { event_at: row.cursor }) },
        });
      }
    } catch (error) {
      if (error instanceof ProductAnswer || error instanceof CaseStop) return null;
      throw error;
    }
    let fanIn: ResourceGrant | undefined;
    const both = [{ name: stream, instanceIds: [first, second], fields }];
    try {
      fanIn = await grant(both);
    } catch (error) {
      if (!(error instanceof ProductAnswer)) throw error;
    }
    if (!fanIn) {
      const alone = [{ name: stream, instanceIds: [first], fields }];
      const given = await grant(alone);
      const handle = clientHandle(given, "first");
      return {
        cursorField: "event_at",
        fanInRefused: true as const,
        grant: issued(given, alone),
        instanceIds: [handle],
        records: written.filter(({ role }) => role === "first").map(({ id, cursor }) => ({ id, instanceId: handle, cursor })),
        sortField: frozenSortField(given, stream),
        stream,
      };
    }
    return {
      cursorField: "event_at",
      grant: issued(fanIn, both),
      instanceIds: [clientHandle(fanIn, "first"), clientHandle(fanIn, "second")],
      records: written.map(({ id, role, cursor }) => ({ id, instanceId: clientHandle(fanIn as ResourceGrant, role), cursor })),
      sortField: frozenSortField(fanIn, stream),
      stream,
    };
  };

  const fieldRefusalFixture: NonNullable<TargetAdapter["fieldRefusalFixture"]> = async () => {
    const stream = LEGACY_STREAMS.fieldRefusal;
    need("first", stream, FIELD_REFUSAL.recordId, "record for the field refusal");
    const { declaredField, withdrawStream } = input;
    if (!declaredField) return null;
    // A same-client grant over the one granted field. The two others are declared and stored, and no grant covers them.
    const frozenFields = ["id", FIELD_REFUSAL.granted];
    const selection = [{ name: stream, instanceIds: [first], fields: frozenFields }];
    const given = await grant(selection);
    return {
      deniedFields: FIELD_REFUSAL.denied,
      frozenFields,
      grant: issued(given, selection),
      grantedField: FIELD_REFUSAL.granted,
      recordId: FIELD_REFUSAL.recordId,
      stageSchema: (present) => declaredField.stage(stream, FIELD_REFUSAL.denied[0], present),
      stream,
      ...(withdrawStream && { withdrawStream: (withdrawn: boolean) => withdrawStream(stream, withdrawn) }),
    };
  };

  const blobFixture: NonNullable<TargetAdapter["blobFixture"]> = async (): Promise<BlobFixture | null> => {
    need("first", LEGACY_STREAMS.blobs, BLOB_RECORDS.main, "record that refers to a blob");
    const blobOf = (stream: string, recordId: string, field: string) =>
      seeded.extraBlobs.find((blob) => blob.stream === stream && blob.recordId === recordId && blob.field === field);
    const main = blobOf(LEGACY_STREAMS.blobs, BLOB_RECORDS.main, "blob_ref");
    // No upload route, or a blob the product did not serve back as sent, leaves the fixture out; the cases keep their reason.
    if (!main) return null;
    const grantRequest: GrantRequest = { streams: [{ name: LEGACY_STREAMS.blobs, fields: ["id", "at", "blob_ref"] }] };
    const hidden = blobOf(LEGACY_STREAMS.blobs, BLOB_RECORDS.main, "hidden_ref");
    const late = blobOf(LEGACY_STREAMS.blobs, BLOB_RECORDS.late, "blob_ref");
    const outside = blobOf(LEGACY_STREAMS.blobsOutside, BLOB_RECORDS.outside, "blob_ref");
    const { field, from, to } = BLOB_RECORDS.window;
    return {
      blobId: main.blobId,
      digest: { sha256: main.sha256, length: Buffer.byteLength(main.text, "utf8") },
      grantRequest,
      mimeType: main.contentType,
      rawBytes: Buffer.from(main.text, "utf8"),
      ...(outside && { outOfGrantBlobId: outside.blobId }),
      ...(hidden && { projectionExcluded: { blobId: hidden.blobId, grantRequest } }),
      ...(late && { windowExcluded: { blobId: late.blobId, grantRequest: { ...grantRequest, timeConstraint: { field, from, to } } } }),
    };
  };

  const grantIntegrityGrants = async (): Promise<GrantIntegrityGrants | null> => {
    const stream = LEGACY_STREAMS.fieldRefusal;
    need("first", stream, FIELD_REFUSAL.recordId, "record for the grant-integrity trial");
    const narrow = ["id", FIELD_REFUSAL.granted];
    const wide = [...narrow, FIELD_REFUSAL.denied[0] as string];
    const issue = async (fields: readonly string[]): Promise<TrialGrant> => {
      const selection = [{ name: stream, instanceIds: [first], fields }];
      const given = await grant(selection);
      return { fields, grant: issued(given, selection), instanceId: clientHandle(given, "first") };
    };
    const original = await issue(narrow);
    const wider = await issue(wide);
    return { narrow: original, stream, wide: wider };
  };

  return {
    grantIntegrityGrants,
    seededIds: (stream: string) => [...seeded.readback.present].filter((key) => key.startsWith(`first/${stream}/`)).map((key) => key.slice(`first/${stream}/`.length)),
    blobFixture,
    exactInstantListFixture,
    fieldRefusalFixture,
    issueMultiInstanceGrant,
    restore: async () => input.declaredField?.restore(),

    ownerOrder,
    resourceReferenceFixture,
    singleInstanceClientReadFixture,
    singleInstanceOwnerReadFixture,
    sparseProjectionFixture,
  };
}
