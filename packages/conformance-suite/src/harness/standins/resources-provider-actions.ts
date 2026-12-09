// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import type { ResourceFault } from "../families/resources.ts";
import { request } from "../http.ts";
import type { ProviderActionFixture, StampEvent, StampPermissions, StampResult } from "../provider-action.ts";
import type { Exchange } from "./resources-faults.ts";
import { jsonReply, parsed } from "./resources-faults.ts";

const ROOT = "/provider-stamp";
const row = { title: "Notebook", privateNote: "Unpublished manuscript" };
const DENIED = { status: "denied" };

interface Caller {
  readonly actionAllowed: boolean;
  readonly fields: readonly string[] | null;
  readonly journal: StampEvent[];
  readBlocked: boolean;
}

const projected = (caller: Caller) =>
  caller.fields?.includes("title") && !caller.readBlocked ? { title: row.title } : null;

function stamp(
  caller: Caller,
  result: unknown,
  data: { readonly title: string } | null,
  fault: ResourceFault | undefined
) {
  const { journal } = caller;
  // The 8.2-1 fault lets a data-only caller run the provider action.
  if (!caller.actionAllowed && fault !== "8.2-1") {
    caller.readBlocked = fault === "RS-27a";
    return jsonReply(403, DENIED);
  }
  if ((result === "record" || result === "title-length") && !data) {
    return jsonReply(403, DENIED);
  }
  if (result === "private-note") {
    journal.push({ kind: "redacted" });
  }
  const operationId = randomUUID();
  journal.push({ kind: "append", operationId });
  const receipt = { status: "stamped", operation_id: operationId };
  switch (result) {
    case "record":
      return jsonReply(200, { ...receipt, record: fault === "RS-27b" ? row : data });
    case "title-length":
      return jsonReply(200, { ...receipt, title_length: row.title.length });
    case "post-effect-failure":
      journal.push({ kind: "post-effect-failure" });
      return jsonReply(500, { status: "unavailable" });
    default:
      return jsonReply(200, receipt);
  }
}

export function providerActions() {
  const callers = new Map<string, Caller>();
  function receive(exchange: Exchange, bearer: string | undefined, fault: ResourceFault | undefined) {
    if (!exchange.path.startsWith(`${ROOT}/`)) {
      return;
    }
    const caller = bearer ? callers.get(bearer) : undefined;
    if (!caller) {
      return jsonReply(401, { status: "unauthenticated" });
    }
    const data = projected(caller);
    if (exchange.method === "GET" && exchange.path === `${ROOT}/legacy`) {
      return jsonReply(200, row);
    }
    if (exchange.method === "GET" && exchange.path === `${ROOT}/governed`) {
      return data ? jsonReply(200, data) : jsonReply(403, DENIED);
    }
    if (exchange.method !== "POST" || exchange.path !== `${ROOT}/stamp`) {
      return jsonReply(404, { status: "unknown_operation" });
    }
    const { result } = parsed({ ...exchange, status: 200, body: exchange.body });
    return stamp(caller, result, data, fault);
  }

  function open(
    base: string,
    token: string,
    rights: StampPermissions,
    fields: readonly string[] | null
  ): ProviderActionFixture {
    const journal: StampEvent[] = [];
    callers.set(token, { actionAllowed: rights.action, fields, journal, readBlocked: false });
    const exchange = {
      token,
      providerReadUrl: `${base}${ROOT}/legacy`,
      governedReadUrl: `${base}${ROOT}/governed`,
      stampUrl: `${base}${ROOT}/stamp`,
      grantedFields: fields,
    };
    return {
      exchange,
      permissions: { action: rights.action, data: fields !== null },
      row,
      journal: () => Promise.resolve([...journal]),
      readData: async () => (await request(base, exchange.governedReadUrl, { token })).json,
      readProvider: async () => (await request(base, exchange.providerReadUrl, { token })).json,
      readWithReceipt: async (id) => (await request(base, exchange.governedReadUrl, { token: id })).json,
      stamp: async (result: StampResult) =>
        (
          await request(base, exchange.stampUrl, {
            method: "POST",
            token,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ result }),
          })
        ).json,
    };
  }

  return { open, receive };
}
