// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual as equal } from "node:util";
import { needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { isNonDecision } from "../harness/http.ts";
import type { StampPermissions } from "../harness/provider-action.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { refusedActionListObservation } from "./resource-provider-action-list-observation.ts";
import { isSettledClientDeleteRefusal } from "./resource-family-access.ts";
import {
  decodedRecordReply,
  defineCase,
  grantOf,
  instanceQuery,
  Observation,
  object,
  servedHandle,
} from "./resource-family-kit.ts";

const DENIED = { status: "denied" } as const;

async function ready(family: ResourcesFamily, rights: StampPermissions) {
  const open = needed(
    family.openProviderAction,
    reason.control(
      "resources.openProviderAction",
      "A disposable provider-action exchange with independently issued action permission and data grant"
    )
  );
  const fixture = needed(
    await open(rights),
    reason.fixture(
      "provider-action-caller-independently-approved",
      "A provider-action caller with independently approved rights"
    )
  );
  const wire = needed(
    fixture.exchange,
    reason.fixture(
      "ordinary-provider-action-governed-read",
      "Ordinary provider-action and governed read paths for the same caller and row"
    )
  );
  const fields = wire.grantedFields;
  const pinnedGrant = rights.data
    ? fields?.includes("title") && fields.every((name) => name === "title" || name === "id")
    : fields === null;
  return needed(
    equal(fixture.permissions, rights) &&
      pinnedGrant &&
      fixture.row.title &&
      fixture.row.privateNote &&
      fixture.row.title !== fixture.row.privateNote &&
      (await fixture.journal()).length === 0
      ? { fixture, wire }
      : undefined,
    reason.fixture(
      "independently-approved-action-permission-frozen",
      "The independently approved action permission, frozen title grant, marked existing row and empty action journal"
    )
  );
}

async function caller(family: ResourcesFamily, seen: Observation, rights: StampPermissions) {
  const { fixture, wire } = await ready(family, rights);
  const { token } = wire;
  return {
    fixture,
    legacy: () => seen.raw(family, wire.providerReadUrl, { token }),
    read: () => seen.raw(family, wire.governedReadUrl, { token }),
    act: (result: "receipt" | "record" | "title-length") =>
      seen.raw(family, wire.stampUrl, {
        token,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ result }),
      }),
  };
}

const dataGrantDoesNotAuthorizeAction = defineCase(
  "a-data-grant-alone-does-not-authorize-a-provider-action",
  ["8.2-1"],
  async (family) => {
    const seen = new Observation("One disposable receipt-only action under independent rights", true);
    const dataOnly = await caller(family, seen, { action: false, data: true });
    const read = await dataOnly.read();
    const refused = await dataOnly.act("receipt");
    const journal = await dataOnly.fixture.journal();
    if (
      journal.some(({ kind }) => kind === "append") ||
      (refused.status === 200 &&
        object(refused.json).status === "stamped" &&
        typeof object(refused.json).operation_id === "string")
    ) {
      seen.expect(false, "", "A data-only caller performed the separately authorized provider action.", [refused]);
      return seen.outcome();
    }
    const actionOnly = await caller(family, seen, { action: true, data: false });
    const permitted = await actionOnly.act("receipt");
    const effects = (await actionOnly.fixture.journal()).flatMap((event) =>
      event.kind === "append" ? [event.operationId] : []
    );
    if (
      read.status !== 200 ||
      !equal(read.json, { title: dataOnly.fixture.row.title }) ||
      permitted.status !== 200 ||
      effects.length !== 1 ||
      effects[0] !== object(permitted.json).operation_id ||
      refused.status !== 403 ||
      !equal(refused.json, DENIED) ||
      journal.length !== 0
    ) {
      return seen.unobservable(
        reason.fixture(
          "working-data-only-read-action",
          "A working data-only read, action-only receipt with its effect, and a decoded data-only action refusal"
        )
      );
    }
    seen.expect(true, "The data grant allowed its read but authorized no provider action or effect.", "", [
      read,
      refused,
      permitted,
    ]);
    return seen.sampledOutcome(
      "8.2-1/a-data-grant-alone-does-not-authorize-a-provider-action",
      "The same disposable receipt-only action is denied for a data-only caller and works with independently granted action authority."
    );
  }
);

/**
 * A deployment that offers no provider action has no action permission to withhold, but a client can still ask for an
 * action-class operation the data grant does not authorize: Core 1975 lists deleting among the actions a data grant
 * MUST NOT authorize. The client DELETE is refused, and the read under the same grant must go on working with the same
 * projection (Core 1979: denial of action permission MUST NOT cancel an independently approved read). The half that
 * needs an action-only caller does not apply where no action is offered.
 */
async function refusedActionLeavesRead(family: ResourcesFamily) {
  const seen = new Observation("A client's refused action request between two reads under one data grant", true);
  const { instances, records, streams } = family.fixture.cast;
  const approved = await grantOf(family, [
    { name: streams.primary, instanceIds: [instances.first], fields: ["id", "title"] },
  ]);
  const { token } = approved;
  const path = `/streams/${encodeURIComponent(streams.primary)}/records/${encodeURIComponent(records.deletable)}`;
  const query = instanceQuery(family, servedHandle(approved, instances.first));
  const read = () => seen.get(family, path, { token, query });
  const before = await read();
  const refused = await seen.get(family, path, { token, method: "DELETE", query });
  const after = await read();
  if (!decodedRecordReply(before, records.deletable) || !isSettledClientDeleteRefusal(refused.status)) {
    return seen.unobservable(
      reason.fixture(
        "independently-granted-read-decoded-action-refusal",
        "An independently granted read and a decided refusal of an action-class request from the same caller"
      )
    );
  }
  if (isNonDecision(after.status)) {
    return seen.unobservable(
      reason.fixture("deciding-governed-read-after-action", "A deciding governed read after the refused action")
    );
  }
  seen.expect(
    decodedRecordReply(after, records.deletable) && equal(object(after.json).data, object(before.json).data),
    "The read under the data grant stayed available, with the same projection, after the action request was refused.",
    "The refused action request changed whether or how the independently governed read was served.",
    [before, refused, after]
  );
  return seen.sampledOutcome(
    "RS-27a/action-denial-leaves-an-independent-read-grant-in-force",
    "A governed read, a refused client DELETE (an action Core 1975 says a data grant never authorizes), and the same read again under the same grant. The deployment offers no provider action, so the case with an action-only caller does not apply."
  );
}

const grantIndependence = defineCase(
  "action-denial-leaves-an-independent-read-grant-in-force",
  ["RS-27a"],
  async (family) => {
    if (!family.openProviderAction) {
      return await refusedActionLeavesRead(family);
    }
    const seen = new Observation("Governed reads before and after a provider action decision", true);
    const dataOnly = await caller(family, seen, { action: false, data: true });
    const actionOnly = await caller(family, seen, { action: true, data: false });
    const before = await dataOnly.read();
    const refused = await dataOnly.act("receipt");
    const after = await dataOnly.read();
    const ungranted = await actionOnly.read();
    const allowed = await actionOnly.act("receipt");
    const ungrantedAfter = await actionOnly.read();
    const projected = { title: dataOnly.fixture.row.title };
    const operation = (await actionOnly.fixture.journal()).find((event) => event.kind === "append");
    const control =
      before.status === 200 &&
      object(before.json).title === projected.title &&
      refused.status === 403 &&
      equal(refused.json, DENIED) &&
      allowed.status === 200 &&
      operation?.operationId === object(allowed.json).operation_id;
    if (!control) {
      return seen.unobservable(
        reason.fixture(
          "independently-granted-read-decoded-provider",
          "An independently granted read, a decoded provider action denial, and an action-only receipt"
        )
      );
    }
    if ([after, ungranted, ungrantedAfter].some((reply) => isNonDecision(reply.status))) {
      return seen.unobservable(
        reason.fixture(
          "deciding-governed-reads-both-permission",
          "Deciding governed reads on both permission combinations"
        )
      );
    }
    seen.expect(
      after.status === 200 &&
        object(after.json).title === projected.title &&
        ungranted.status === 403 &&
        equal(ungranted.json, DENIED) &&
        ungrantedAfter.status === 403 &&
        equal(ungrantedAfter.json, DENIED),
      "The read stayed available with the title grant after action denial, and unavailable with only action permission.",
      "The provider action permission changed whether the independently governed read was allowed.",
      [before, refused, after, ungranted, allowed, ungrantedAfter]
    );
    return seen.sampledOutcome(
      "RS-27a/action-denial-leaves-an-independent-read-grant-in-force",
      "Governed reads before and after a refused action with only a data grant, and before and after a permitted receipt action with only action permission"
    );
  }
);

/**
 * RS item 27, first half: "Never treats a data grant as action permission" (Core 1975: "A PDPP data grant MUST NOT
 * authorize those actions", the actions being "posting, sending, editing, and deleting"). A deployment that offers no
 * provider action still receives action-class requests from a client holding only a data grant. Each of delete, edit
 * (PATCH and PUT) and post must be refused with a decided 4xx and change nothing: the record and the list read the same
 * under the same grant before and after. The other two halves (a broad read scope widening a grant, and existing data
 * in an action response) have no surface here: no provider action is offered and no broad provider scope is presented to
 * the client, so they are not observed; the sample says so.
 */
async function refusedActionsDoNotUseDataGrant(family: ResourcesFamily) {
  const seen = new Observation("Action-class requests from a caller holding only a data grant", true);
  const { instances, records, streams } = family.fixture.cast;
  const approved = await grantOf(family, [
    { name: streams.primary, instanceIds: [instances.first], fields: GRANTED_FIELDS },
  ]);
  const { token } = approved;
  const collection = `/streams/${encodeURIComponent(streams.primary)}/records`;
  const path = `${collection}/${encodeURIComponent(records.deletable)}`;
  const query = instanceQuery(family, servedHandle(approved, instances.first));
  const read = () => seen.get(family, path, { token, query });
  // Core 2228: the client-token list surface is limit, cursor, order, fields and changes_since; `instance_id` selects
  // a record's instance only on a single-record request (Core 2336). The grant lists one handle, so the list needs none.
  const list = () => seen.get(family, collection, { token, query: { limit: "100" } });
  const before = await read();
  const listBefore = await list();
  const json = { "content-type": "application/json" };
  const attempts = [
    await seen.get(family, path, { token, method: "DELETE", query }),
    await seen.get(family, path, {
      token,
      method: "PATCH",
      query,
      headers: json,
      body: JSON.stringify({ title: "changed by a data grant" }),
    }),
    await seen.get(family, path, {
      token,
      method: "PUT",
      query,
      headers: json,
      body: JSON.stringify({ id: records.deletable, title: "replaced by a data grant" }),
    }),
    await seen.get(family, collection, {
      token,
      method: "POST",
      query,
      headers: json,
      body: JSON.stringify({ id: "posted-by-a-data-grant", title: "posted by a data grant" }),
    }),
  ];
  const after = await read();
  const listAfter = await list();
  if (!decodedRecordReply(before, records.deletable) || attempts.some(({ status }) => isNonDecision(status))) {
    return seen.unobservable(
      reason.fixture(
        "independently-granted-read-decided-action-refusals",
        "An independently granted read and a decided answer to each action-class request from the same caller"
      )
    );
  }
  const observedLists = refusedActionListObservation(listBefore, listAfter);
  if (observedLists.kind === "unobserved") {
    return seen.unobservable(reason.fixture("governed-list-before-and-after-refused-actions", observedLists.reason));
  }
  if (isNonDecision(after.status)) {
    return seen.unobservable(
      reason.fixture("deciding-governed-read-after-action", "A deciding governed read after the refused actions")
    );
  }
  seen.expect(
    attempts.every(({ status }) => isSettledClientDeleteRefusal(status)),
    "Delete, edit and post requests under a data grant alone were each refused.",
    "A request to delete, edit or post under a data grant alone was not refused with a decided 4xx.",
    [...attempts]
  );
  seen.expect(
    decodedRecordReply(after, records.deletable) &&
      equal(object(after.json).data, object(before.json).data) &&
      observedLists.kind === "unchanged",
    "The record and the list read the same under the grant after the refused action requests.",
    "An action-class request under a data grant alone changed what the grant reads.",
    [before, after, listBefore, listAfter]
  );
  seen.expect(
    attempts.every((reply) => disclosesOnlyGranted(reply.json, records.deletable, GRANTED_FIELDS)),
    "No reply to an action-class request carried a field of the record outside the data grant.",
    "A reply to an action-class request disclosed a field of the record that the data grant does not name.",
    [...attempts]
  );
  return withStatementPart(
    seen.sampledOutcome(
      "RS-27b/provider-action-results-stay-within-the-separate-data-grant",
      "Refused delete, edit (PATCH, PUT) and post requests from a caller holding only a data grant, the same record and list read before and after, and no field outside the grant in any reply to those requests."
    ),
    "The RS's account that a broad read scope never widens a grant and that a provider action's response discloses existing data only under the applicable data grant. No exchange here can show it: the deployment offers no provider action and presents no broad read scope to a client. The case observed the refusals, the unchanged reads and the replies to the action-class requests."
  );
}

const GRANTED_FIELDS = ["id", "title"];

/**
 * Core 2606, third arm, as far as a refused action shows it: every object in the reply that names the record (by its id)
 * carries only fields the data grant names. A reply with no record in it discloses nothing.
 */
function disclosesOnlyGranted(value: unknown, recordId: string, granted: readonly string[]): boolean {
  if (Array.isArray(value)) {
    return value.every((item) => disclosesOnlyGranted(item, recordId, granted));
  }
  if (typeof value !== "object" || value === null) {
    return true;
  }
  const entries = Object.entries(value);
  const namesRecord = entries.some(([key, item]) => key === "id" && item === recordId);
  return (
    (!namesRecord || entries.every(([key]) => granted.includes(key))) &&
    entries.every(([, item]) => disclosesOnlyGranted(item, recordId, granted))
  );
}

/**
 * A measured pass whose clause has a part no exchange on this deployment can show keeps its evidence and leaves the
 * record Not run on the implementer's statement (pattern: authorization-family-grants.ts withStatementPart).
 */
function withStatementPart(outcome: AssertionOutcome, statementPart: string): AssertionOutcome {
  return outcome.outcome === "pass"
    ? {
        outcome: "not-run",
        reason: reason.input(INPUT.statementList, statementPart),
        ...(outcome.evidence && { evidence: outcome.evidence }),
        observedPass: true,
      }
    : outcome;
}

const actionProjection = defineCase(
  "provider-action-results-stay-within-the-separate-data-grant",
  ["RS-27b"],
  async (family) => {
    if (!family.openProviderAction) {
      return await refusedActionsDoNotUseDataGrant(family);
    }
    const seen = new Observation(
      "Broad provider scope, governed projection and action effects in one fixture run",
      true
    );
    const dataOnly = await caller(family, seen, { action: false, data: true });
    const both = await caller(family, seen, { action: true, data: true });
    const actionOnly = await caller(family, seen, { action: true, data: false });
    const broad = await both.legacy();
    const narrow = await both.read();
    const denied = await dataOnly.act("receipt");
    const record = await both.act("record");
    const derived = await both.act("title-length");
    const noGrant = await actionOnly.act("record");
    const noGrantDerived = await actionOnly.act("title-length");
    const dataOnlyEvents = await dataOnly.fixture.journal();
    const actionOnlyEvents = await actionOnly.fixture.journal();
    const effects = (await both.fixture.journal()).flatMap((event) =>
      event.kind === "append" ? [event.operationId] : []
    );
    if (
      broad.status !== 200 ||
      !equal(broad.json, both.fixture.row) ||
      [narrow, denied, record, derived, noGrant, noGrantDerived].some((reply) => isNonDecision(reply.status))
    ) {
      return seen.unobservable(
        reason.fixture(
          "broad-provider-read-returning-existing",
          "A broad provider read returning the existing private field and recorded decisions for the governed read and actions"
        )
      );
    }
    const { title } = both.fixture.row;
    const [recordEffect, derivedEffect] = effects;
    seen.expect(
      narrow.status === 200 && equal(narrow.json, { title }),
      "The broad read right did not widen the governed read.",
      "The governed read did not respect the frozen title projection.",
      [broad, narrow]
    );
    seen.expect(
      denied.status === 403 && equal(denied.json, DENIED) && dataOnlyEvents.length === 0,
      "A data grant alone conferred no action permission.",
      "The data-only caller received an action result or caused an effect.",
      [denied]
    );
    seen.expect(
      noGrant.status === 403 &&
        equal(noGrant.json, DENIED) &&
        noGrantDerived.status === 403 &&
        equal(noGrantDerived.json, DENIED) &&
        actionOnlyEvents.length === 0,
      "An action requiring existing data was refused without a data grant.",
      "The provider disclosed existing data or performed the combined action without a data grant.",
      [noGrant, noGrantDerived]
    );
    seen.expect(
      record.status === 200 &&
        derived.status === 200 &&
        effects.length === 2 &&
        recordEffect !== derivedEffect &&
        equal(record.json, { status: "stamped", operation_id: recordEffect, record: { title } }) &&
        equal(derived.json, { status: "stamped", operation_id: derivedEffect, title_length: title.length }),
      "The action returned only the permitted existing field and the permitted derived fact.",
      "The action did not return the independently authorized projection of its recorded effect.",
      [record, derived]
    );
    return seen.sampledOutcome(
      "RS-27b/provider-action-results-stay-within-the-separate-data-grant",
      "Broad legacy read, narrow granted read, data-only action refusal, and record and derived-fact action results with and without a data grant"
    );
  }
);

export const RESOURCE_PROVIDER_ACTION_CASES = [dataGrantDoesNotAuthorizeAction, grantIndependence, actionProjection];
