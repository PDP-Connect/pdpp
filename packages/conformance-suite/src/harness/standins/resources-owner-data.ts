// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomBytes } from "node:crypto";
import type { ConsentTimeFormat } from "../../source/consent-time.ts";
import type { ClientFixtureRecord } from "../client-resources.ts";
import type { OwnerQueryFixture, ResourceStreamFixture } from "../families/resources.ts";
import type { ResourceNames } from "./resources-data.ts";
import { CODE_POINT_KEYS, SOURCE_ID } from "./resources-data.ts";
import { compareCodePoints } from "../record-order.ts";

export interface OwnerBinding {
  readonly instance_id: string;
  readonly rs_instance: string;
  readonly source_id: string;
}

export interface OwnerScope {
  readonly bindings: readonly OwnerBinding[];
  readonly operations?: readonly string[];
  readonly subject: string;
}

export interface OwnerRow extends ClientFixtureRecord {
  readonly subject: string;
}

export type RangeOperator = "gte" | "gt" | "lte" | "lt";

export interface OwnerField {
  readonly format?: ConsentTimeFormat;
  readonly type: "string" | "integer" | "number" | "boolean" | "object" | "array";
}

export interface OwnerStream {
  readonly consent_time_field?: string;
  readonly cursor_field?: string;
  readonly name: string;
  readonly query: {
    readonly range_filters?: Readonly<Record<string, readonly RangeOperator[]>>;
    readonly expand?: readonly {
      readonly name: string;
      readonly default_limit?: number;
      readonly max_limit?: number;
    }[];
  };
  readonly relationships: readonly {
    readonly name: string;
    readonly stream: string;
    readonly foreign_key: string;
    readonly cardinality: "has_many" | "has_one";
  }[];
  readonly schema: {
    readonly properties: Readonly<Record<string, OwnerField>>;
    readonly required: readonly string[];
  };
  readonly views: readonly { readonly id: string; readonly label: string; fields: readonly string[] }[];
}

const OWNER = "stand-in-owner";
const OTHER_OWNER = "stand-in-second-owner";
const OTHER_SOURCE = "https://fixture.invalid/owner-alternate-source";
const EXTRA_CONNECTION = "stand-in-extra-connection";
const string = { type: "string" } as const;
const dateTime = { type: "string", format: "date-time" } as const;
const operators = ["gte", "gt", "lte", "lt"] as const;

export function ownerData(names: ResourceNames, streams: readonly ResourceStreamFixture[], token: string) {
  const { first, second } = names.instances;
  const { primary } = names.streams;
  const scopeStream = `${primary}-scope`;
  const parentStream = `${primary}-parents`;
  const childStream = `${primary}-children`;
  const orderStream = `${primary}-order`;
  const keyOrderStream = `${primary}-key-order`;
  const local = (record: ClientFixtureRecord): OwnerRow => ({ ...record, subject: OWNER });
  const binding = (rs_instance: string, source_id = SOURCE_ID, instance_id = rs_instance) => ({
    source_id,
    instance_id,
    rs_instance,
  });
  const bearer = (subject: string, ...bindings: readonly OwnerBinding[]) =>
    [randomBytes(24).toString("base64url"), { subject, bindings }] as const;
  const otherSubject = bearer(OTHER_OWNER, binding(first));
  const source = bearer(OWNER, binding(first, OTHER_SOURCE, "other-source-handle"));
  const connection = bearer(OWNER, binding(EXTRA_CONNECTION));
  const fullScope = [binding(first), binding(second)];
  const subjectTrial = bearer(OTHER_OWNER, ...fullScope);
  const narrower = bearer(OWNER, binding(first));
  const foreignSourceHandle = "other-source-handle";
  const crossSource = bearer(OWNER, ...fullScope, binding(first, OTHER_SOURCE, foreignSourceHandle));
  const restrictedSource = bearer(OWNER, binding(first, OTHER_SOURCE));
  const restrictedConnection = bearer(OWNER, binding(EXTRA_CONNECTION, SOURCE_ID, first));
  const restrictedRead = [
    randomBytes(24).toString("base64url"),
    {
      subject: OWNER,
      bindings: fullScope,
      operations: ["blob"],
    },
  ] as const;
  const subjectTrialId = "cursor-other-subject";
  const detailOnly = bearer(OWNER, ...fullScope);
  const scopes = new Map<string, OwnerScope>([
    [token, { subject: OWNER, bindings: fullScope, operations: ["record", "blob"] }],
    crossSource,
    restrictedSource,
    restrictedConnection,
    restrictedRead,
    subjectTrial,
    narrower,
    otherSubject,
    source,
    connection,
    [detailOnly[0], { ...detailOnly[1], operations: ["record-detail"] }],
  ]);

  const makeStream = (name: string, properties: OwnerStream["schema"]["properties"]): OwnerStream => ({
    name,
    schema: { properties: { ...properties, id: string }, required: ["id"] },
    query: {},
    views: [],
    relationships: [],
  });
  const view = { id: "basic", label: "Titles", fields: ["title"] as readonly string[] };
  const equivalentView = { ...view, id: "basic-alias" };
  const declarations = [
    ...streams.map((stream): OwnerStream => {
      const time = stream.consentTime;
      const base = makeStream(
        stream.name,
        Object.fromEntries(
          stream.fields.map((field): [string, OwnerField] => {
            if (field === time?.field) {
              return [field, { type: "string", format: time.type }];
            }
            return [field, field === "blob_ref" || field === "folder" ? { type: "object" } : string];
          })
        )
      );
      return {
        ...base,
        schema: { ...base.schema, required: stream.requiredFields },
        ...(time && {
          consent_time_field: time.field,
          cursor_field: time.field,
          query: { range_filters: { [time.field]: stream.name === primary ? ["gte", "gt", "lt"] : operators } },
        }),
        ...(stream.name === primary && { views: [view, equivalentView] }),
      };
    }),
    makeStream(scopeStream, { label: string }),
    {
      ...makeStream(parentStream, { label: string }),
      query: { expand: [{ name: "children", default_limit: 10, max_limit: 20 }, { name: "single" }] },
      relationships: [
        { name: "children", stream: childStream, foreign_key: "parent", cardinality: "has_many" },
        { name: "single", stream: childStream, foreign_key: "single_parent", cardinality: "has_one" },
        { name: "structural", stream: childStream, foreign_key: "parent", cardinality: "has_many" },
      ],
    },
    makeStream(childStream, { parent: string, single_parent: string }),
    { ...makeStream(orderStream, { current: dateTime, previous: dateTime }), cursor_field: "current" },
    makeStream(keyOrderStream, { label: string }),
  ] satisfies OwnerStream[];

  const row = (
    stream: string,
    instance_id: string,
    id: string,
    data: Record<string, unknown>,
    subject = OWNER,
    sourceId = SOURCE_ID
  ): OwnerRow => ({ subject, sourceId, stream, instance_id, id, data: { id, ...data } });
  const parent = "parent";
  const firstChild = "child-first";
  const secondChild = "child-second";
  const otherInstanceChild = "child-other-instance";
  const otherOwnerChild = "child-other-owner";
  const otherSourceChild = "child-other-source";
  const otherConnectionChild = "child-other-connection";

  // One key held by both instances, one beside it in each, and the two keys that order differently by code point and by
  // code unit in both: the owner list of a stream with no cursor field orders by instance, then key (Core 2245).
  const keyOrdered = [
    [first, "key-z"],
    [second, "key-a"],
    ...[first, second].flatMap((instance) => [
      [instance, "key-shared"],
      [instance, CODE_POINT_KEYS.bmp],
      [instance, CODE_POINT_KEYS.supplementary],
    ]),
  ] as const;
  const high = "2026-06-02T00:00:00Z";
  const tied = "2026-06-01T00:00:00Z";
  const seeded = [
    row(primary, first, subjectTrialId, { title: "Other subject cursor control" }, OTHER_OWNER),
    row(scopeStream, first, "inside", { label: "inside" }),
    row(scopeStream, first, "outside-subject", { label: "outside-subject" }, OTHER_OWNER),
    row(scopeStream, first, "outside-source", { label: "outside-source" }, OWNER, OTHER_SOURCE),
    row(scopeStream, EXTRA_CONNECTION, "outside-connection", { label: "outside-connection" }),
    row(parentStream, first, parent, { label: "in scope" }),
    row(childStream, first, firstChild, { parent, single_parent: parent }),
    row(childStream, first, secondChild, { parent }),
    row(childStream, second, otherInstanceChild, { parent }),
    row(childStream, first, otherOwnerChild, { parent }, OTHER_OWNER),
    row(childStream, first, otherSourceChild, { parent }, OWNER, OTHER_SOURCE),
    row(childStream, EXTRA_CONNECTION, otherConnectionChild, { parent }),
    row(orderStream, first, "a-high", { current: high, previous: tied }),
    row(orderStream, first, "b-tie", { current: tied, previous: high }),
    row(orderStream, first, "d-tie", { current: tied, previous: high }),
    row(orderStream, second, "c-tie", { current: tied, previous: high }),
    row(orderStream, first, "e-null", { current: null }),
    row(orderStream, first, "f-absent", {}),
    row(orderStream, first, "g-invalid", { current: "2026-02-30T00:00:00Z" }),
    ...keyOrdered.map(([instance, id]) => row(keyOrderStream, instance, id, { label: id })),
  ];
  const fixture = {
    view: view.id,
    blobScope: {
      authorized: {
        identity: { subject: OWNER, source: SOURCE_ID, connection: first },
        operations: ["record", "blob"],
      },
      restrictions: [
        {
          dimension: "subject",
          token: subjectTrial[0],
          identity: { subject: OTHER_OWNER, source: SOURCE_ID, connection: first },
          operations: ["record", "blob"],
          control: { stream: scopeStream, id: "outside-subject" },
        },
        {
          dimension: "source",
          token: restrictedSource[0],
          identity: { subject: OWNER, source: OTHER_SOURCE, connection: first },
          operations: ["record", "blob"],
          control: { stream: scopeStream, id: "outside-source" },
        },
        {
          dimension: "connection",
          token: restrictedConnection[0],
          identity: { subject: OWNER, source: SOURCE_ID, connection: EXTRA_CONNECTION },
          operations: ["record", "blob"],
          control: { stream: scopeStream, id: "outside-connection" },
        },
        {
          dimension: "operation",
          token: restrictedRead[0],
          identity: { subject: OWNER, source: SOURCE_ID, connection: first },
          operations: ["blob"],
        },
      ],
    },
    crossSourceReference: {
      // A product whose owner tokens each name one source: this bearer reads the foreign target only, the primary bearer the rest.
      ownerToken: source[0],
      source: OTHER_SOURCE,
      stream: scopeStream,
      id: "outside-source",
      instanceId: foreignSourceHandle,
      localTarget: { stream: names.streams.related, id: "f1" },
    },
    pageCursor: {
      equivalentView: equivalentView.id,
      otherSubject: { token: subjectTrial[0], visibleId: subjectTrialId },
      narrowerScope: { token: narrower[0], excludedInstance: second },
    },
    changeView: (fields) => {
      view.fields = [...fields];
      return Promise.resolve();
    },
    scope: {
      stream: scopeStream,
      inside: "inside",
      insideIdentity: { subject: OWNER, source: SOURCE_ID, connection: first },
      outside: [
        {
          boundary: "subject",
          id: "outside-subject",
          token: otherSubject[0],
          identity: { subject: OTHER_OWNER, source: SOURCE_ID, connection: first },
          expansionId: otherOwnerChild,
        },
        {
          boundary: "source",
          id: "outside-source",
          token: source[0],
          identity: { subject: OWNER, source: OTHER_SOURCE, connection: first },
          expansionId: otherSourceChild,
        },
        {
          boundary: "connection",
          id: "outside-connection",
          token: connection[0],
          identity: { subject: OWNER, source: SOURCE_ID, connection: EXTRA_CONNECTION },
          expansionId: otherConnectionChild,
        },
      ],
    },
    expansion: {
      stream: parentStream,
      parent,
      many: "children",
      one: "single",
      structuralOnly: "structural",
      undeclared: "undeclared",
      sameInstance: [firstChild, secondChild],
      otherInstance: otherInstanceChild,
      outsideScope: [otherOwnerChild, otherSourceChild, otherConnectionChild],
    },
    order: {
      stream: orderStream,
      field: "current",
      ascending: [
        `${first}/b-tie`,
        `${first}/d-tie`,
        `${second}/c-tie`,
        `${first}/a-high`,
        `${first}/e-null`,
        `${first}/f-absent`,
        `${first}/g-invalid`,
      ],
      descending: [
        `${first}/a-high`,
        `${second}/c-tie`,
        `${first}/d-tie`,
        `${first}/b-tie`,
        `${first}/g-invalid`,
        `${first}/f-absent`,
        `${first}/e-null`,
      ],
      keyOnly: {
        stream: keyOrderStream,
        descending: keyOrdered
          .toSorted(([a, x], [b, y]) => compareCodePoints(b, a) || compareCodePoints(y, x))
          .map(([instance, id]) => `${instance}/${id}`),
      },
    },
  } satisfies OwnerQueryFixture;
  return { fixture, scopes, seeded, local, declarations, detailOnlyToken: detailOnly[0] };
}
