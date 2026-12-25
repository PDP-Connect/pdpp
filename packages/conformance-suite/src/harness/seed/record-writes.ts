// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The store control that changes the suite's own test records (adapter contract: slot `seed`, routes `ingest` and
// `ingestDelete`). A case that needs a record added, changed or removed asks for it here. The suite sends the change
// through the product's declared routes and then reads the record back through the owner read: a change the product
// did not apply is "fixture not present", never a pass or a fail of the case that asked for it.

import { isDeepStrictEqual } from "node:util";
import { type CaseStop, stop } from "../case-stop.ts";
import { DEFAULT_SOURCE } from "../client-selection.ts";
import type { ResourceControls, ResourceWrite } from "../families/resources.ts";
import type { FixtureRecordWrite } from "../record-operator-fixture.ts";
import { type PdppResponse, request } from "../http.ts";
import { baseValues, type KitRun, ownerReadScopeOf, routeContext, validateKit, writeConnectionHandle } from "../kit/kit-config.ts";
import { callRoute, kitFault, type RouteContext } from "../kit/route-template.ts";
import { ProductAnswer, registeredCode } from "../product-answer.ts";
import { mintedOwner } from "./minted-owner.ts";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const accepted = (status: number) => status >= 200 && status < 300;

/**
 * A reference to a record of a stream (`source_id`, `stream`, `record_id`). A product that cannot reach the target
 * serves the reference redacted (Core 589): the same `source_id` and `stream` and `redacted: true`, no record id.
 */
const isReference = (value: Record<string, unknown>) =>
  typeof value.source_id === "string" && typeof value.stream === "string" && typeof value.record_id === "string";

/**
 * Every member the suite sent is held as sent. A product may add members of its own (a blob reference's `fetch_url`),
 * and serves a reference to a record its reader cannot reach redacted, which is the reference held, not altered.
 */
export function holds(sent: unknown, got: unknown): boolean {
  if (typeof sent === "object" && sent !== null && !Array.isArray(sent)) {
    const held = object(got);
    if (isReference(sent as Record<string, unknown>) && held.redacted === true) {
      const reference = sent as Record<string, unknown>;
      return held.source_id === reference.source_id && held.stream === reference.stream;
    }
    return Object.entries(sent).every(([field, value]) => holds(value, held[field]));
  }
  return isDeepStrictEqual(sent, got);
}

/**
 * What a kit route's refusal is. A credential the product does not accept, on a route that names the actor whose
 * credential it sent, is a fault in the kit's identities and session: the suite did not get to ask the product the
 * question. Any other refusal of a well-formed request is the product's answer, kept with its exchange.
 */
export function routeRefusal(member: string, what: string, reply: PdppResponse, credentialSent = true): CaseStop | ProductAnswer {
  // A route that sends no credential cannot have had one refused: its 401 or 403 is the product's answer.
  if (credentialSent && (reply.status === 401 || reply.status === 403)) {
    const code = registeredCode(reply.json);
    return kitFault("identities", `credential or session was refused by the ${what} (HTTP ${reply.status}${code ? ` ${code}` : ""}), so the product was not asked the question.`);
  }
  return new ProductAnswer(member, { status: reply.status, body: reply.json, exchange: reply.evidence });
}

const EMITTED = "2026-03-01T00:00:00Z";
/** 414 is about the length of the path, so it says nothing on whether the product holds the record. */
const URI_TOO_LONG = 414;

/** The store control, and the step that puts every record a case changed back to the cast as it was seeded. */
export interface KitResourceControls {
  readonly controls: Partial<ResourceControls>;
  /** The producer's own submission of one RECORD, answered with the product's receipt. */
  readonly submitRecord: (instanceId: string, record: FixtureRecordWrite) => Promise<PdppResponse>;
  readonly restore: () => Promise<void>;
}

const recordKey = (instance: string, stream: string, id: string) => `${instance}\u0000${stream}\u0000${id}`;

/** Each record of one stream the seed stored, by its key in `originals`. */
export function seededRecordsOf(originals: ReadonlyMap<string, unknown>, stream: string): { stream: string; id: string; instanceId: string }[] {
  return [...originals.keys()].flatMap((key) => {
    const [instanceId = "", held, id = ""] = key.split("\u0000");
    return held === stream ? [{ stream, id, instanceId }] : [];
  });
}

export function kitResourceControls(options: {
  readonly freshOwnerReader?: () => Promise<string>;
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  /** The data the seed stored for each record of the cast, by instance handle, stream and id. */
  readonly originals?: ReadonlyMap<string, Record<string, unknown>>;
  /** The instances the product holds; a submission naming another has nowhere to go. */
  readonly storedInstances?: readonly string[];
  /**
   * Records a case removes through the product's own owner DELETE route, which the suite's write control never sees.
   * Before each case the suite reads each one and puts it back if the product no longer holds it.
   */
  readonly removedByCases?: readonly { readonly stream: string; readonly id: string; readonly instanceId: string }[];
  /**
   * Records a case adds outside the suite's write control. Before each case the suite reads each one and removes it if the
   * product holds it, so a case that compares a whole list with the seeded cast does not find another case's record.
   */
  readonly addedByCases?: readonly { readonly stream: string; readonly id: string; readonly instanceId: string }[];
}): KitResourceControls | undefined {
  const { queryBase, run, session, originals = new Map(), storedInstances, removedByCases = [], addedByCases = [] } = options;
  validateKit(run);
  const { routes = {}, sourceAliases = {} } = run.parameters;
  const { ingest, ingestDelete } = routes;
  const context = routeContext(run, session);
  // The owner's credential is read at each request, not once: a product's owner credential may expire during a run, and
  // an owner that signs in by route is signed in again on a 401 (routeContext).
  const owner = run.parameters.identities?.owner;
  const ownerReachable = context.credentials.owner !== undefined || (owner?.signIn === "route" && routes.signIn !== undefined);
  if (!(ingest && ownerReachable)) {
    return undefined;
  }
  /** The data of each record the suite wrote, for the removal that names it. */
  const written = new Map<string, Record<string, unknown>>();
  const values = {
    ...baseValues(run),
    source: DEFAULT_SOURCE,
    sourceAlias: sourceAliases[DEFAULT_SOURCE] ?? DEFAULT_SOURCE,
  };
  const connection = (instanceId: string): string => writeConnectionHandle(run, DEFAULT_SOURCE, instanceId, storedInstances);
  const scope = ownerReadScopeOf(run, DEFAULT_SOURCE, values.sourceAlias);
  // A product whose own owner credential reads and writes no records: each connection's records are written, and the
  // source's records read, under credentials it mints (minted-owner.ts), as the seed wrote them.
  const minted = mintedOwner(run, context, values);
  const readMintedOwner = minted && (options.freshOwnerReader ?? minted.reader);
  const writerFor = (instanceId: string): Promise<RouteContext> => (minted ? minted.writer(instanceId) : Promise.resolve(context));
  // A reply is for the record asked about only when it names that record, and, where the product keeps two instances,
  // that instance. A product that ignores the instance in the query would otherwise show another instance's copy.
  // A row that names an instance other than the one asked about is never this record (the seed reads its own rows back
  // the same way, by the handle each row names). A product declared with one instance per source can still hold two here
  // (the seed itself writes a second connection): once that is known (the seed wrote two, or the product refused a detail
  // read naming no instance and then answered it named), a row must name this instance, and one naming none cannot prove
  // which instance it came from.
  let severalInstances = run.multiInstance || new Set([...originals.keys()].map((key) => key.slice(0, key.indexOf("\u0000")))).size > 1;
  // `named`: this read was asked again naming the instance after a refusal naming none, so its answer must show the instance.
  const isRecord = (row: Record<string, unknown>, id: string, instanceId: string, named = false) =>
    row.id === id && (severalInstances || named ? row.instance_id === instanceId : row.instance_id === undefined || row.instance_id === instanceId);
  const ownerRequest = async (url: string, query: Readonly<Record<string, string>>): Promise<PdppResponse> => {
    if (readMintedOwner) return request(queryBase, url, { token: await readMintedOwner(), query });
    if (context.credentials.owner === undefined) await context.renew?.("owner");
    const ask = () => request(queryBase, url, { token: context.credentials.owner ?? "", query });
    const reply = await ask();
    return reply.status === 401 && context.renew && (await context.renew("owner")) ? ask() : reply;
  };
  // Core detail reads accept the instance selector. Source selectors are for lists.
  const readDetail = async (stream: string, id: string, instanceId: string): Promise<{ reply: PdppResponse; named: boolean }> => {
    const url = `${queryBase}/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`;
    if (severalInstances) return { reply: await ownerRequest(url, { instance_id: instanceId }), named: true };
    // Core: instance_id is required once the owner's scope covers more than one instance of the stream, and a missing one
    // is refused with 400 invalid_request. The seed itself writes a second connection, so a product that declares one
    // instance per source can still hold two here; it is asked again with the instance named.
    const plain = await ownerRequest(url, {});
    if (!(plain.status === 400 && registeredCode(plain.json) === "invalid_request")) return { reply: plain, named: false };
    const named = await ownerRequest(url, { instance_id: instanceId });
    // A 400 again stays the first refusal. Any other answer is the product's, and a record in it must name this instance
    // (isRecord with `named`). Only a row that names this instance shows the refusal was about the instance, so only that
    // makes every later read name it; a 404 shows only that this instance holds no such record.
    if (named.status === 400) return { reply: plain, named: false };
    if (named.status === 200 && object(named.json).instance_id === instanceId) severalInstances = true;
    return { reply: named, named: true };
  };
  // A product that cannot answer a detail read for one test record (a server error, a path it finds too long, or another
  // record's data) has not
  // said the record is absent or present. The suite then reads the stream's list, which names every record by its key, to learn what the
  // product holds. The product's failed detail read stays the product's answer for any case that reads that record.
  const listed = async (stream: string, id: string, instanceId: string, named: boolean): Promise<PdppResponse> => {
    let cursor: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const reply = await ownerRequest(`${queryBase}/streams/${encodeURIComponent(stream)}/records`, {
        // Core's list read names no instance: the rows carry it, and isRecord picks this instance's.
        ...scope,
        limit: "100",
        ...(cursor && { cursor }),
      });
      const body = object(reply.json);
      if (reply.status !== 200 || !Array.isArray(body.data)) {
        throw routeRefusal("ownerRead", `owner read of stream ${stream}`, reply);
      }
      const row = body.data.map(object).find((candidate) => isRecord(candidate, id, instanceId, named));
      if (row) return { ...reply, json: row };
      cursor = typeof body.next_cursor === "string" && body.has_more !== false ? body.next_cursor : undefined;
      if (!cursor) return { ...reply, status: 404, json: undefined };
    }
    throw stop.fixture("write-not-applied", "The record is not on the first twenty pages of its stream's list");
  };
  const ownerRead = async (stream: string, id: string, instanceId: string): Promise<PdppResponse> => {
    const { reply: detail, named } = await readDetail(stream, id, instanceId);
    // A detail read that answers with a different record than the one asked for has not shown this record either.
    const answeredOther = detail.status === 200 && !isRecord(object(detail.json), id, instanceId, named);
    if (detail.status < 500 && detail.status !== URI_TOO_LONG && !answeredOther) return detail;
    return listed(stream, id, instanceId, named);
  };

  const touched = new Map<string, { stream: string; id: string; instanceId: string }>();

  const write = async (change: ResourceWrite): Promise<void> => {
    touched.set(recordKey(change.instanceId, change.stream, change.id), { stream: change.stream, id: change.id, instanceId: change.instanceId });
    const caseValues = { ...values, stream: change.stream, instance: connection(change.instanceId), instanceId: change.instanceId, id: change.id };
    // A read that is neither the record nor "not found" is the product's answer to a well-formed owner read.
    const check = (reply: PdppResponse) => {
      if (reply.status !== 200 && reply.status !== 404) {
        throw routeRefusal("ownerRead", "owner read of a test record", reply);
      }
      return reply;
    };
    if (change.kind === "remove") {
      if (!ingestDelete) {
        throw stop.control("seed.remove", "A route that removes one test record");
      }
      // Adapter contract /3 section 6: the suite calls ingestDelete once per record, with that record in scope.
      // The removal names the record's primary-key members in its data (a compound key's components); a plain id is its own member.
      const known = written.get(recordKey(change.instanceId, change.stream, change.id)) ?? originals.get(recordKey(change.instanceId, change.stream, change.id));
      const record = { id: change.id, key: compoundKey(change.id) ?? change.id, emittedAt: EMITTED, data: known ?? { id: change.id } };
      const sent = await callRoute(ingestDelete, { ...caseValues, record, records: [record] }, await writerFor(change.instanceId));
      if (!accepted(sent.reply.status)) {
        throw routeRefusal("ingestDelete", "record removal route", sent.reply, ingestDelete.as !== "none");
      }
      const after = check(await ownerRead(change.stream, change.id, change.instanceId));
      if (after.status !== 404) {
        throw stop.fixture("write-not-applied", `The product still holds a test record it was asked to remove (${change.stream}, the removal route answered ${sent.reply.status}; the owner read answered ${after.status})`);
      }
      return;
    }
    // A product admits a row only when its key is a member of its data, so a record the suite adds carries its own key.
    // A compound key is named by its components (a canonical JSON array, Core's encoding): the product keys the row by them, from the data.
    const compound = compoundKey(change.id);
    let data: Record<string, unknown> = change.kind === "upsert" && !compound ? { id: change.id, ...change.data } : change.data;
    if (change.kind === "patch") {
      const current = check(await ownerRead(change.stream, change.id, change.instanceId));
      if (current.status !== 200) {
        throw stop.fixture("write-not-applied", "A test record to change is not present");
      }
      data = { ...object(object(current.json).data), ...change.data };
    }
    written.set(recordKey(change.instanceId, change.stream, change.id), data);
    const sent = await callRoute(
      ingest,
      { ...caseValues, records: [{ id: change.id, key: compound ?? change.id, emittedAt: EMITTED, data }] },
      await writerFor(change.instanceId)
    );
    if (!accepted(sent.reply.status)) {
      throw routeRefusal("ingest", "ingest route", sent.reply, ingest.as !== "none");
    }
    const stored = check(await ownerRead(change.stream, change.id, change.instanceId));
    if (stored.status !== 200 || !holds(data, object(object(stored.json).data))) {
      throw stop.fixture("write-not-applied", `The product does not hold the test record as it was written (stream ${change.stream}, owner read ${stored.status}${stored.status === 200 ? ", a stored member differs" : ""})`);
    }
  };

  /** The producer's submission: the case's own key, time and operation go in the envelope, and the receipt is the product's. */
  const submitRecord = async (instanceId: string, record: FixtureRecordWrite): Promise<PdppResponse> => {
    if (storedInstances && !storedInstances.includes(instanceId)) {
      throw stop.fixture("seed-not-present", "The product holds one instance of the suite's source, and this case writes to another");
    }
    const id = typeof record.data.id === "string" ? record.data.id : String(record.key);
    touched.set(recordKey(instanceId, record.stream, id), { stream: record.stream, id, instanceId });
    const sent = await callRoute(
      ingest,
      {
        ...values,
        stream: record.stream,
        instance: connection(instanceId),
        instanceId,
        records: [{ id, key: record.key, emittedAt: record.emitted_at, ...(record.op && { op: record.op }), data: record.data }],
      },
      await writerFor(instanceId)
    );
    return sent.reply;
  };

  /** A case that changed a record leaves the store as it found it, so the next case starts from the seeded cast. */
  const restore = async (): Promise<void> => {
    for (const entry of removedByCases) {
      const key = recordKey(entry.instanceId, entry.stream, entry.id);
      if (!touched.has(key) && originals.has(key) && (await ownerRead(entry.stream, entry.id, entry.instanceId)).status === 404) {
        touched.set(key, entry);
      }
    }
    for (const entry of ingestDelete ? addedByCases : []) {
      const key = recordKey(entry.instanceId, entry.stream, entry.id);
      if (!touched.has(key) && !originals.has(key) && (await ownerRead(entry.stream, entry.id, entry.instanceId)).status === 200) {
        touched.set(key, entry);
      }
    }
    const pending = [...touched.values()];
    touched.clear();
    for (const { stream, id, instanceId } of pending) {
      const original = originals.get(recordKey(instanceId, stream, id));
      await (original ? write({ kind: "upsert", stream, instanceId, id, data: original }) : write({ kind: "remove", stream, instanceId, id }));
    }
    touched.clear();
  };
  return { controls: { write }, submitRecord, restore };
}

/** The components of a compound key's canonical JSON-array name; undefined for a plain id. */
function compoundKey(id: string): unknown[] | undefined {
  if (!id.startsWith("[")) return undefined;
  try {
    const parsed: unknown = JSON.parse(id);
    return Array.isArray(parsed) && parsed.length > 1 ? parsed : undefined;
  } catch {
    return undefined;
  }
}
