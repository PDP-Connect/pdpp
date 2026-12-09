// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual as equal } from "node:util";
import { needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import { isNonDecision } from "../harness/http.ts";
import type { StampPermissions } from "../harness/provider-action.ts";
import { reason } from "../report/verdict.ts";
import { defineCase, Observation, object } from "./resource-family-kit.ts";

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

const grantIndependence = defineCase(
  "action-denial-leaves-an-independent-read-grant-in-force",
  ["RS-27a"],
  async (family) => {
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

const actionProjection = defineCase(
  "provider-action-results-stay-within-the-separate-data-grant",
  ["RS-27b"],
  async (family) => {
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
