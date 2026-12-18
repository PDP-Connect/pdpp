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
import { callRoute, jsonPath, type RouteContext, type RouteReply } from "../kit/route-template.ts";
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
  if (outcome !== receipt.duplicate) return "rejected";
  // A re-delivery is a conflict only when the product flagged it; the flag is read where the kit says, else beside the outcome.
  const flag = receipt.flag === undefined ? outcome : jsonPath(reply.json, receipt.flag);
  return flag === receipt.conflict ? "conflict" : "duplicate";
}

export interface OperatorFixtureParts {
  readonly run: KitRun;
  readonly session: () => Promise<RouteContext["session"]>;
  /**
   * The run's whole-store copy and restore of the throwaway instance (its state channel: stop, copy the state folder, start
   * again), when the run offers them. Without it a case that needs lost history ends not run, naming the missing control.
   */
  readonly wholeStore?: WholeStoreBackup;
}

/** The member, or undefined when the kit declares no way to register, mint, write and decode a producer's decision. */
export function kitRecordOperatorFixture(parts: OperatorFixtureParts): ((semantics: FixtureSemantics) => Promise<RecordOperatorFixture | null>) | undefined {
  const { run } = parts;
  const { ingest, instanceRegister, ownerTokenMint } = run.parameters.routes ?? {};
  const receipt = run.parameters.producerReceipt;
  const alias = run.parameters.sourceAliases?.[OPERATOR_SOURCE.id];
  if (!(ingest && instanceRegister && ownerTokenMint && receipt && alias !== undefined)) return undefined;
  const prefix = run.parameters.passive?.instanceIdPrefix ?? "";
  return async (semantics) => {
    const context = routeContext(run, await parts.session());
    const values = { ...baseValues(run), source: OPERATOR_SOURCE.id, sourceAlias: alias };
    const minted = mintedOwner(run, context, values);
    if (minted === undefined) return null;
    const instanceId = `${prefix}${randomUUID()}`;
    // Registering and minting are the product's answer to well-formed requests: a refusal ends the case naming the step.
    const ownerToken = await minted.instanceReader(instanceId);
    const writer = await minted.writer(instanceId);
    const scope = ownerReadScopeOf(run, OPERATOR_SOURCE.id, alias);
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
    return { instanceId, ownerToken, stream: OPERATOR_SOURCE.streams[semantics], write, ...(parts.wholeStore && { wholeStore: parts.wholeStore }), ...(Object.keys(scope).length > 0 && { ownerQuery: scope }) };
  };
}
