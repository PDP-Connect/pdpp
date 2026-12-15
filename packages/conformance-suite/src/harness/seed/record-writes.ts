// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The store control that changes the suite's own test records (adapter contract: slot `seed`, routes `ingest` and
// `recordRemove`). A case that needs a record added, changed or removed asks for it here. The suite sends the change
// through the product's declared routes and then reads the record back through the owner read: a change the product
// did not apply is "fixture not present", never a pass or a fail of the case that asked for it.

import { isDeepStrictEqual } from "node:util";
import { stop } from "../case-stop.ts";
import { DEFAULT_SOURCE } from "../client-selection.ts";
import type { ResourceControls, ResourceWrite } from "../families/resources.ts";
import type { FixtureRecordWrite } from "../record-operator-fixture.ts";
import { type PdppResponse, request } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, expandTemplate, type RouteContext } from "../kit/route-template.ts";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const accepted = (status: number) => status >= 200 && status < 300;

/** Every member the suite sent is held as sent. A product may add members of its own (a blob reference's `fetch_url`). */
export function holds(sent: unknown, got: unknown): boolean {
  if (typeof sent === "object" && sent !== null && !Array.isArray(sent)) {
    const held = object(got);
    return Object.entries(sent).every(([field, value]) => holds(value, held[field]));
  }
  return isDeepStrictEqual(sent, got);
}

const EMITTED = "2026-03-01T00:00:00Z";

/** The store control, and the step that puts every record a case changed back to the cast as it was seeded. */
export interface KitResourceControls {
  readonly controls: Partial<ResourceControls>;
  /** The producer's own submission of one RECORD, answered with the product's receipt. */
  readonly submitRecord: (instanceId: string, record: FixtureRecordWrite) => Promise<PdppResponse>;
  readonly restore: () => Promise<void>;
}

const recordKey = (stream: string, id: string) => `${stream}\u0000${id}`;

export function kitResourceControls(options: {
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  /** The data the seed stored for each record of the cast, by stream and id. */
  readonly originals?: ReadonlyMap<string, Record<string, unknown>>;
  /** The instances the product holds; a submission naming another has nowhere to go. */
  readonly storedInstances?: readonly string[];
}): KitResourceControls | undefined {
  const { queryBase, run, session, originals = new Map(), storedInstances } = options;
  const { routes = {}, sourceAliases = {}, ownerReadScope = {} } = run.parameters;
  const { ingest, recordRemove } = routes;
  const context = routeContext(run, session);
  const ownerToken = context.credentials.owner;
  if (!(ingest && ownerToken)) {
    return undefined;
  }
  const values = {
    ...baseValues(run),
    source: DEFAULT_SOURCE,
    sourceAlias: sourceAliases[DEFAULT_SOURCE] ?? DEFAULT_SOURCE,
  };
  const scope = Object.fromEntries(
    Object.entries(ownerReadScope).map(([name, value]) => [name, String(expandTemplate(value, values, run.secrets))])
  );
  const ownerRead = (stream: string, id: string) =>
    request(queryBase, `${queryBase}/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`, {
      token: ownerToken,
      query: scope,
    });

  const touched = new Map<string, { stream: string; id: string; instanceId: string }>();

  const write = async (change: ResourceWrite): Promise<void> => {
    touched.set(recordKey(change.stream, change.id), { stream: change.stream, id: change.id, instanceId: change.instanceId });
    const caseValues = { ...values, stream: change.stream, instanceId: change.instanceId, id: change.id };
    if (change.kind === "remove") {
      if (!recordRemove) {
        throw stop.control("seed.remove", "A route that removes one test record");
      }
      const sent = await callRoute(recordRemove, caseValues, context);
      if (!accepted(sent.reply.status)) {
        throw stop.fixture("write-not-applied", `The product refused to remove a test record with HTTP ${sent.reply.status}`);
      }
      const after = await ownerRead(change.stream, change.id);
      if (after.status !== 404) {
        throw stop.fixture("write-not-applied", "The product still holds a test record it was asked to remove");
      }
      return;
    }
    let data = change.data;
    if (change.kind === "patch") {
      const current = await ownerRead(change.stream, change.id);
      if (current.status !== 200) {
        throw stop.fixture("write-not-applied", "A test record to change is not present");
      }
      data = { ...object(object(current.json).data), ...change.data };
    }
    const sent = await callRoute(ingest, { ...caseValues, records: [{ id: change.id, key: change.id, emittedAt: EMITTED, data }] }, context);
    if (!accepted(sent.reply.status)) {
      throw stop.fixture("write-not-applied", `The product refused a test record write with HTTP ${sent.reply.status}`);
    }
    const stored = await ownerRead(change.stream, change.id);
    if (stored.status !== 200 || !holds(data, object(object(stored.json).data))) {
      throw stop.fixture("write-not-applied", "The product does not hold the test record as it was written");
    }
  };

  /** The producer's submission: the case's own key, time and operation go in the envelope, and the receipt is the product's. */
  const submitRecord = async (instanceId: string, record: FixtureRecordWrite): Promise<PdppResponse> => {
    if (storedInstances && !storedInstances.includes(instanceId)) {
      throw stop.fixture("seed-not-present", "The product holds one instance of the suite's source, and this case writes to another");
    }
    const id = typeof record.data.id === "string" ? record.data.id : String(record.key);
    touched.set(recordKey(record.stream, id), { stream: record.stream, id, instanceId });
    const sent = await callRoute(
      ingest,
      {
        ...values,
        stream: record.stream,
        instanceId,
        records: [{ id, key: record.key, emittedAt: record.emitted_at, ...(record.op && { op: record.op }), data: record.data }],
      },
      context
    );
    return sent.reply;
  };

  /** A case that changed a record leaves the store as it found it, so the next case starts from the seeded cast. */
  const restore = async (): Promise<void> => {
    const pending = [...touched.values()];
    touched.clear();
    for (const { stream, id, instanceId } of pending) {
      const original = originals.get(recordKey(stream, id));
      // biome-ignore lint/performance/noAwaitInLoops: one record at a time keeps the product's change order.
      await (original ? write({ kind: "upsert", stream, instanceId, id, data: original }) : write({ kind: "remove", stream, instanceId, id }));
    }
    touched.clear();
  };
  return { controls: { write }, submitRecord, restore };
}
