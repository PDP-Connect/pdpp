// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The disposable producer fixture the record cases write to and read back (`recordOperatorFixture`), made by the suite from a
// kit's routes. Each call registers a fresh connection of the suite's operator source (so the instance holds nothing a case
// did not write), mints the owner credential for that one connection, and writes through the kit's `ingest` route, the
// product's ordinary producer path. The operator source declares one stream per write semantics, each of the shape the
// contract names: a required string `id` (the key), a date-time sort field `event_at`, another required string `label`, and an
// optional `metadata` object of strings and numbers (`record-operator-fixture.ts`).
//
// The producer's decision is the product's own reply to the submitted record. A kit says where in its reply the decision is
// (`producerReceipt`); the suite only translates that word into accepted, duplicate, conflict or rejected. Whether the record
// was stored is read back by the cases through Core, never taken from the receipt.

import { randomUUID } from "node:crypto";
import { baseValues, type KitRun, ownerReadScopeOf, routeContext } from "../kit/kit-config.ts";
import { callRoute, jsonPath, type RouteContext, type RouteReply, type RouteTemplate, type TemplateValues } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import type { WholeStoreBackup } from "../whole-store-backup.ts";
import type { FixtureRecordWrite, FixtureSemantics, RecordOperatorFixture } from "../record-operator-fixture.ts";
import { mintedOwner } from "./minted-owner.ts";

/** The suite's operator source and its one stream per write semantics. A product declares them beside its other fixture sources. */
export const OPERATOR_SOURCE = {
  id: "https://pdpp-conformance.invalid/source/operator",
  streams: { append_only: "operator_append", mutable_state: "operator_mutable" },
} as const satisfies { readonly id: string; readonly streams: Readonly<Record<FixtureSemantics, string>> };

export type ProducerReceipt = NonNullable<KitRun["parameters"]["producerReceipt"]>;

/** The producer's decision in the write profile's words, from the product's reply to one submitted record. */
export function producerDecision(receipt: ProducerReceipt, reply: Pick<RouteReply["reply"], "status" | "json">): "accepted" | "duplicate" | "conflict" | "rejected" {
  if (reply.status < 200 || reply.status >= 300) return "rejected";
  const outcome = jsonPath(reply.json, receipt.outcome);
  if (outcome === receipt.accepted) return "accepted";
  // A product with one word per decision has a word of its own for a conflict and needs no flag.
  if (outcome === receipt.conflict && receipt.conflict !== receipt.duplicate) return "conflict";
  if (outcome !== receipt.duplicate) return "rejected";
  // A re-delivery is a conflict only when the product flagged it; the flag is read where the kit says, else beside the outcome.
  const flag = receipt.flag === undefined ? outcome : jsonPath(reply.json, receipt.flag);
  return flag === receipt.conflict ? "conflict" : "duplicate";
}

export interface OperatorFixtureParts {
  readonly run: KitRun;
  /**
   * One grant the owner approves on the product's own pages (the run's authorization journey). Where given, the fixture of a
   * mutable stream offers `issueTimeBoundGrant`: an ordinary client grant over its one instance with a consent-time window.
   */
  /** The run's whole-store copy and restore, where the run offers one (a case about lost history needs it, Core 315). */
  readonly wholeStore?: () => WholeStoreBackup | undefined;
  readonly grant?: (selection: readonly ResourceStreamSelection[], options: { readonly sourceId: string }) => Promise<ResourceGrant>;
  readonly session: () => Promise<RouteContext["session"]>;
  /** The product's introspection of a token as a resource server asks it, where the kit declares the route. */
  readonly introspect?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
}

/** A key no case writes. Deleting it is a write that stores no record. */
const NEVER_WRITTEN = "never-written";

/**
 * The owner's handle for one stored connection, from the RS-only member of the owner token's introspection (Core 2002,
 * 2004), where the product serves a handle that differs from the id its own routes take. Undefined when it names none.
 */
export function ownerHandleOf(introspection: unknown, storedInstance: string): string | undefined {
  const bindings = (introspection as { pdpp_instance_bindings?: unknown } | null)?.pdpp_instance_bindings;
  if (!Array.isArray(bindings)) return undefined;
  const found = bindings.find((binding) => (binding as { rs_instance?: unknown } | null)?.rs_instance === storedInstance) as { instance_id?: unknown } | undefined;
  return typeof found?.instance_id === "string" && found.instance_id !== "" ? found.instance_id : undefined;
}

/** Add one connection as the owner and take the id the product gave it. */
async function createInstance(route: RouteTemplate, values: TemplateValues, context: RouteContext): Promise<string> {
  const { reply, returned } = await callRoute(route, values, context);
  const id = returned.connectionId;
  if (reply.status < 200 || reply.status >= 300 || typeof id !== "string" || id === "") {
    throw new ProductAnswer("seed", { status: reply.status, body: reply.json, request: { method: route.method, url: route.url } });
  }
  return id;
}

/** The member, or undefined when the kit declares no way to register, mint, write and decode a producer's decision. */
export function kitRecordOperatorFixture(parts: OperatorFixtureParts): ((semantics: FixtureSemantics) => Promise<RecordOperatorFixture | null>) | undefined {
  const { run } = parts;
  const { ingest, instanceCreate, instanceRegister, ownerTokenMint } = run.parameters.routes ?? {};
  const receipt = run.parameters.producerReceipt;
  const alias = run.parameters.sourceAliases?.[OPERATOR_SOURCE.id];
  const minted = instanceRegister !== undefined && ownerTokenMint !== undefined;
  if (!(ingest && (instanceCreate || minted) && receipt && alias !== undefined)) return undefined;
  const prefix = run.parameters.passive?.instanceIdPrefix ?? "";
  return async (semantics) => {
    const values = { ...baseValues(run), source: OPERATOR_SOURCE.id, sourceAlias: alias };
    const chosen = `${prefix}${randomUUID()}`;
    const context = async () => routeContext(run, await parts.session());
    // A product that chooses the id itself (`instanceCreate`) gets no minted credential: its owner's own one reads and
    // writes every connection, so each owner read names this one.
    const instanceId = instanceCreate ? await createInstance(instanceCreate, { ...values, instance: chosen, instanceId: chosen }, await context()) : chosen;
    const credentials = async () => {
      const signedIn = await context();
      if (instanceCreate) return { reader: signedIn.credentials.owner, writer: signedIn };
      const owner = mintedOwner(run, signedIn, values);
      // Registering and minting are the product's answer to well-formed requests: a refusal ends the case naming the step.
      return owner && { reader: await owner.instanceReader(instanceId), writer: await owner.writer(instanceId) };
    };
    const first = await credentials();
    if (first?.reader === undefined) return null;
    let ownerToken = first.reader;
    let { writer } = first;
    // A product that stops and starts again (the whole-store copy and restore) may not honour credentials it issued before:
    // the connection's credentials are taken again from the owner's session as it stands after the restart.
    const remint = async () => {
      const again = await credentials();
      if (again?.reader === undefined) return;
      ownerToken = again.reader;
      writer = again.writer;
    };
    const stream = OPERATOR_SOURCE.streams[semantics];
    const write = async (record: FixtureRecordWrite) => {
      const id = typeof record.data.id === "string" ? record.data.id : String(record.key);
      const sent = await callRoute(
        ingest,
        {
          ...values,
          instance: instanceId,
          instanceId,
          stream: record.stream,
          records: [{ id, key: record.key, emittedAt: record.emitted_at, ...(record.op && { op: record.op }), data: record.data }],
        },
        writer
      );
      return producerDecision(receipt, sent.reply);
    };
    // A product that chooses the id itself may answer for a new connection only after its first write, and may serve the
    // owner a handle that differs from that id. The empty write comes first: the handle can exist only after it.
    let handle = instanceId;
    if (instanceCreate) {
      await write({ stream, key: NEVER_WRITTEN, op: "delete", emitted_at: "2026-01-01T00:00:00Z", data: { id: NEVER_WRITTEN } });
      handle = ownerHandleOf((await parts.introspect?.(ownerToken))?.body, instanceId) ?? instanceId;
    }
    const scope = ownerReadScopeOf(run, OPERATOR_SOURCE.id, alias, handle);
    const { grant } = parts;
    const issueTimeBoundGrant: RecordOperatorFixture["issueTimeBoundGrant"] | undefined =
      grant && semantics === "mutable_state"
        ? async (request) => {
            const [wanted] = request.streams;
            if (!(request.streams.length === 1 && wanted?.name === stream && request.timeConstraint)) return null;
            const { from, to } = request.timeConstraint;
            const given = await grant(
              [{ name: stream, fields: wanted.fields, instanceIds: [instanceId], timeRange: { ...(from !== undefined && { since: from }), ...(to !== undefined && { until: to }) } }],
              { sourceId: OPERATOR_SOURCE.id }
            );
            return {
              accessToken: given.token,
              grantId: given.grantId,
              streams: [{ name: stream, fields: wanted.fields }],
              ...(given.issuedGrant !== undefined && { rawGrant: given.issuedGrant }),
              clientInstanceId: given.handles?.[instanceId] ?? handle,
            };
          }
        : undefined;
    const backup = parts.wholeStore?.();
    const wholeStore: WholeStoreBackup | undefined = backup && {
      capture: async () => {
        const handle = await backup.capture();
        await remint();
        return handle;
      },
      restore: async (handle) => {
        await backup.restore(handle);
        await remint();
      },
    };
    return {
      instanceId: handle,
      // Read when asked: the credential in force now, not the one minted before a restart.
      get ownerToken() {
        return ownerToken;
      },
      stream,
      write,
      ...(wholeStore && { wholeStore }),
      ...(Object.keys(scope).length > 0 && { ownerQuery: scope }),
      ...(issueTimeBoundGrant && { issueTimeBoundGrant }),
    };
  };
}
