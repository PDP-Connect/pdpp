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
import { request } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, expandTemplate, type RouteContext } from "../kit/route-template.ts";

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const accepted = (status: number) => status >= 200 && status < 300;

export function kitResourceControls(options: {
  readonly queryBase: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
}): Partial<ResourceControls> | undefined {
  const { queryBase, run, session } = options;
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

  const write = async (change: ResourceWrite): Promise<void> => {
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
    const sent = await callRoute(ingest, { ...caseValues, records: [{ id: change.id, data }] }, context);
    if (!accepted(sent.reply.status)) {
      throw stop.fixture("write-not-applied", `The product refused a test record write with HTTP ${sent.reply.status}`);
    }
    const stored = await ownerRead(change.stream, change.id);
    const held = object(object(stored.json).data);
    if (stored.status !== 200 || !Object.entries(data).every(([field, value]) => isDeepStrictEqual(held[field], value))) {
      throw stop.fixture("write-not-applied", "The product does not hold the test record as it was written");
    }
  };
  return { write };
}
