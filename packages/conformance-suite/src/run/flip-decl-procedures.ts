// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The procedures behind the multi-request absence probes (`run/flip-decl-probes.ts`). Each one sends the requests its
// probe needs, as the suite, and returns the one request that decides with an answer whose body the suite composed:
// counts and flags it computed from what the product answered, never a value the product or the kit supplied. A
// procedure that cannot make its arrangement returns undefined, and the probe stays unsent (records not-run).
//
// What a procedure writes to the product is the suite's own cast: a second instance's record goes in under the cast's
// own second-instance name and is taken out again with the kit's `ingestDelete` route when the kit has one. No token
// enters a composed body: grants are compared and only the result of the comparison is kept.

import type { SelectionOutcome, SelectionRequest } from "../harness/adapter.ts";
import type { AbsenceProbeAnswer, AbsenceProbeRequest } from "../harness/absence-probes.ts";
import { rfc8414Document, rfc8414MetadataUrl } from "../harness/evidence-routes.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../harness/families/resources.ts";
import { baseValues, type KitRun, routeContext } from "../harness/kit/kit-config.ts";
import { callRoute, type RouteContext } from "../harness/kit/route-template.ts";
import { declarationPointerProbeFromKit } from "../harness/families/declaration-pointer.ts";
import { DEFAULT_NAMES, resourceData } from "../harness/standins/resources-data.ts";
import type { ProbeProcedure, ProbeWorld } from "./absence-3.ts";

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The one processing permission Core registers (Core 1137). */
export const REGISTERED_PROCESSING_PERMISSION = "https://pdpp.dev/processing/ai_training";
/** A source name no run ever writes: a read that names it asks for a source the product holds nothing of. */
export const UNHELD_SOURCE = "https://fixture.invalid/source-never-written";

export interface DeclProcedureInput {
  readonly addresses: { readonly as?: string; readonly rs?: string };
  /** The kit, when the run has one: the routes a second instance is written and removed through. */
  readonly kit?: KitRun;
  readonly session?: RouteContext["session"];
  /** The two grants of `twoGrants`: the target's own grant helper, over the selection below. */
  readonly grant?: (selection: ResourceStreamSelection[]) => Promise<ResourceGrant>;
  readonly grantSelection?: readonly ResourceStreamSelection[];
  readonly ownerReadScope?: Readonly<Record<string, string>>;
  readonly ownerToken?: string;
  /** The product's query base as an absolute address with no trailing slash. */
  readonly queryBase: string;
  /** A selection request sent without approving (`submitSelection`), when the target has one. */
  readonly select?: (request: SelectionRequest) => Promise<SelectionOutcome | null>;
  readonly send: ProbeWorld["send"];
  readonly sourceId: string;
  /** The seeded primary stream and its fields. */
  readonly stream: { readonly fields: readonly string[]; readonly name: string };
}

const answerFor = (status: number, body: Json): AbsenceProbeAnswer => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const json = (answer: AbsenceProbeAnswer): unknown => {
  try {
    return JSON.parse(answer.body);
  } catch {
    return undefined;
  }
};
const rowsOf = (answer: AbsenceProbeAnswer): Json[] => list(obj(json(answer)).data).map(obj);
const refused = (status: number): boolean => status === 400 || status === 422;
const accepted = (status: number): boolean => status >= 200 && status < 400;
const written = (status: number): boolean => status >= 200 && status < 300;

export function declProcedures(input: DeclProcedureInput): Record<string, ProbeProcedure> {
  const { addresses, queryBase, send, stream } = input;
  const planned = resourceData(DEFAULT_NAMES, input.sourceId);
  const records = `${queryBase}/streams/${encodeURIComponent(stream.name)}/records`;
  const scope = input.ownerReadScope ?? {};
  const withQuery = (path: string, query: Readonly<Record<string, string>>): string => {
    const url = new URL(path);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    return url.href;
  };
  const ownerRead = (query: Readonly<Record<string, string>>) => {
    const url = withQuery(records, { ...query, limit: "50" });
    const request: AbsenceProbeRequest = { credential: "owner", method: "GET", url };
    return { request, answer: send(request) };
  };

  /**
   * Write one record of the second cast instance, read the owner's list, take the record out again. Only a record whose
   * key the first instance does not use is written: a product that keeps one instance stores the row in it, and a shared
   * key would replace the first instance's record for every case that follows.
   */
  const secondInstance: ProbeProcedure = async () => {
    const { kit } = input;
    const ingest = kit?.parameters.routes?.ingest;
    if (!(kit && ingest && input.ownerToken)) return undefined;
    const second = DEFAULT_NAMES.instances.second;
    const alias = kit.parameters.sourceAliases?.[input.sourceId] ?? input.sourceId;
    const inStream = planned.initialRecords().filter((record) => record.stream === stream.name);
    const firstKeys = new Set(inStream.filter((record) => record.instance_id !== second).map(({ id }) => id));
    const rows = inStream
      .filter((record) => record.instance_id === second && !firstKeys.has(record.id))
      .map(({ data, id }) => ({ id, key: id, emittedAt: "2026-03-01T00:00:00Z", data }));
    if (rows.length === 0) return undefined;
    const context = routeContext(kit, input.session);
    const values = { ...baseValues(kit), source: input.sourceId, sourceAlias: alias, stream: stream.name, instance: second, instanceId: second, records: rows };
    const steps: Json = { register: null };
    const heldBefore = new Set(rowsOf(await ownerRead(scope).answer).map((row) => row.id));
    try {
      const register = kit.parameters.routes?.instanceRegister;
      // A write the product refused says nothing of a second instance, so the list read after it shows nothing.
      if (register) {
        const { status } = (await callRoute(register, values, context)).reply;
        if (!written(status)) return undefined;
        steps.register = status;
      }
      const { status } = (await callRoute(ingest, values, context)).reply;
      if (!written(status)) return undefined;
      steps.ingest = status;
      const read = ownerRead(scope);
      const answer = await read.answer;
      const handles = new Set(rowsOf(answer).map((row) => row.instance_id).filter((id): id is string => typeof id === "string"));
      return { request: read.request, answer: answerFor(answer.status, { data: rowsOf(answer), instanceCount: handles.size, steps }) };
    } finally {
      const remove = kit.parameters.routes?.ingestDelete;
      // The removal route takes one record at a time. A row the seed itself had stored stays.
      for (const record of remove ? rows.filter(({ id }) => !heldBefore.has(id)) : []) {
        await callRoute(remove as NonNullable<typeof remove>, { ...values, record, records: [record] }, context).catch(() => undefined);
      }
    }
  };

  /** A request by the declared view name and the same stream by its fields (a control: the request shape is accepted). */
  const selectByView: ProbeProcedure = async () => {
    const view = planned.ownerView;
    if (!input.select) return undefined;
    const byFields = await input.select({ streams: [{ name: stream.name, fields: [...stream.fields] }] });
    const byView = await input.select({ streams: [{ name: stream.name, view }] });
    if (!(byFields && byView)) return undefined;
    const sent = byView.request;
    return {
      request: { credential: "none", method: sent?.method ?? "POST", url: sent?.url ?? `${addresses.as ?? ""}/` },
      answer: answerFor(byView.status, { control: { accepted: accepted(byFields.status) }, ...(byView.errorCode && { error: byView.errorCode }) }),
    };
  };

  /** The AS metadata (Core 1144) and, where the target can send one, a request for the registered permission. */
  const processingPermission: ProbeProcedure = async () => {
    const url = rfc8414MetadataUrl(addresses.as);
    if (!url) return undefined;
    const request: AbsenceProbeRequest = { credential: "none", method: "GET", url };
    const metadata = await send(request);
    const document = rfc8414Document(addresses.as, url, {
      status: metadata.status,
      headers: new Headers({ ...metadata.headers }),
      body: json(metadata),
    });
    if (document === undefined) return undefined;
    let selection: "accepted" | "not sent" | "refused" = "not sent";
    if (input.select) {
      const outcome = await input.select({ streams: [{ name: stream.name, fields: [...stream.fields] }], processingPermissions: [REGISTERED_PROCESSING_PERMISSION] });
      if (outcome) {
        // A refusal of the request is the reading. Any other answer says nothing of the permission, so nothing is decided.
        if (accepted(outcome.status)) {
          selection = "accepted";
        } else if (refused(outcome.status)) {
          selection = "refused";
        } else {
          return undefined;
        }
      }
    }
    const body: Json = {
      ...(document.issuer !== undefined && { issuer: document.issuer }),
      ...(Object.hasOwn(document, "pdpp_processing_permissions_supported") && { pdpp_processing_permissions_supported: document.pdpp_processing_permissions_supported }),
      selection,
      permissionAccepted: selection === "accepted",
    };
    return { request, answer: { ...metadata, body: JSON.stringify(body) } };
  };


  /** A read that names a source the product holds nothing of. A product that reads live from the platform would serve it. */
  const unheldSource: ProbeProcedure = async () => {
    const names = Object.keys(scope);
    if (names.length === 0) return undefined;
    const held = await ownerRead(scope).answer;
    const unheld = ownerRead(Object.fromEntries(names.map((name) => [name, UNHELD_SOURCE])));
    const answer = await unheld.answer;
    return {
      request: unheld.request,
      answer: answerFor(answer.status, { heldServed: rowsOf(held).length > 0, unheldServed: rowsOf(answer).length > 0 }),
    };
  };

  /** Two grants for one client and one selection. Core 2243: a credential that covers several grants is a companion binding. */
  const twoGrants: ProbeProcedure = async () => {
    if (!(input.grant && input.grantSelection)) return undefined;
    const first = await input.grant([...input.grantSelection]);
    const second = await input.grant([...input.grantSelection]);
    return {
      request: { credential: "none", method: "POST", url: `${(addresses.as ?? "").replace(/\/$/u, "")}/` },
      answer: answerFor(200, {
        issued: 2,
        distinctGrants: first.grantId !== second.grantId,
        distinctCredentials: first.token !== second.token,
      }),
    };
  };

  /** Core 2224: an owner read with `expand[]` carries the relation under `expanded`; the declaration makes it expandable. */
  const ownerExpand: ProbeProcedure = async () => {
    const relation = obj(list(obj(planned.declared[stream.name]?.query).expand)[0]).name;
    if (typeof relation !== "string") return undefined;
    const plain = await ownerRead(scope).answer;
    const expanded = ownerRead({ ...scope, "expand[]": relation });
    const answer = await expanded.answer;
    const carries = (row: Json): boolean => Object.hasOwn(obj(row.expanded), relation);
    return {
      request: expanded.request,
      answer: answerFor(answer.status, { plainServed: rowsOf(plain).length > 0, expandedRecords: rowsOf(answer).filter(carries).length }),
    };
  };

  // Name a declaration by URL in the requests the kit gives, at an address the run listens on, and report what came.
  const declarationPointer: ProbeProcedure = async () => {
    const run = input.kit;
    const client = run?.parameters.clients?.find((entry) => entry.registration === "preregistered");
    const probe = run && declarationPointerProbeFromKit(run, () => ({ id: client?.clientId ?? "", redirectUri: run.bases.callback ?? "" }));
    const heard = await probe?.();
    if (!heard || heard.requests.length === 0) return undefined;
    const first = heard.requests[0] as (typeof heard.requests)[number];
    return {
      request: { credential: "owner", method: "GET", url: heard.url },
      answer: answerFor(200, {
        listener_hears: heard.controlHits > 0,
        refused: heard.requests.every(({ status }) => status >= 400 && status < 500),
        fetched: heard.fetches > 0,
        requests: heard.requests.map(({ carrier, path, status }) => ({ carrier, path, status })),
        first_path: first.path,
      }),
    };
  };

  return { secondInstance, selectByView, processingPermission, unheldSource, twoGrants, ownerExpand, declarationPointer };
}
