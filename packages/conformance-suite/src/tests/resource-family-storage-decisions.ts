// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import { arrange, disruptiveCase } from "../harness/runner.ts";
import type { ResourceFailureKind, ResourceFailureProbe, ResourcesFamily } from "../harness/families/resources.ts";
import { describeResourceExchange, MIXED_EXISTING_FIELD, MIXED_INVENTED_FIELD } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision, requestCore } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { isConsentTimeValue } from "../source/consent-time.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  defineCase,
  errorOf,
  grantOf,
  matchesResourceError,
  matchesResourceErrorTable,
  Observation,
  object,
  servedHandle,
} from "./resource-family-kit.ts";

type Probe = ResourceFailureProbe;

function storageCase(
  id: string,
  slug: string,
  kind: ResourceFailureKind,
  controlNeed: string,
  run: (probe: Probe, seen: Observation) => Promise<ReturnType<Observation["outcome"]>>
) {
  const missing = `Target exposes no openFailureProbe ${kind} control with ${controlNeed}.`;
  return defineCase(slug, [id], async (family) => {
    const probe = needed(
      await family.openFailureProbe?.(kind).catch(() => undefined),
      reason.control("resources.openFailureProbe", missing)
    );
    const seen = new Observation(controlNeed, true);
    try {
      return await run(probe, seen);
    } finally {
      await probe.close();
    }
  });
}

async function trace<K extends ResourceFailureKind>(probe: Probe, reply: PdppResponse, kind: K) {
  const requestId = reply.headers.get("Request-Id");
  const observed = requestId ? await probe.traceFor(requestId) : null;
  return needed(
    observed?.kind === kind ? (observed as Extract<Awaited<ReturnType<Probe["traceFor"]>>, { kind: K }>) : undefined,
    reason.fixture(
      "request-id-correlated-trace-protected",
      `A Request-Id-correlated ${kind} trace for the protected read`
    )
  );
}

function listPath(probe: ResourcesFamily) {
  return `/streams/${encodeURIComponent(probe.fixture.cast.streams.primary)}/records`;
}

function readGrant(probe: ResourcesFamily, fields: readonly string[] = ["id", "title"]) {
  const { streams, instances } = probe.fixture.cast;
  return grantOf(probe, [{ name: streams.primary, fields, instanceIds: [instances.first] }]);
}

function fullError(reply: PdppResponse, code: string, tableType = true): boolean {
  const { request_id, message, param } = errorOf(reply);
  return (
    (tableType ? matchesResourceErrorTable(reply, code) : matchesResourceError(reply, code)) &&
    typeof request_id === "string" &&
    request_id.trim() !== "" &&
    typeof message === "string" &&
    message.trim() !== "" &&
    (param === undefined || typeof param === "string") &&
    !Object.hasOwn(object(reply.json), "data")
  );
}

function judgeEnvelope(seen: Observation, reply: PdppResponse, code: string) {
  seen.cite(describeResourceExchange(reply));
  seen.expect(
    fullError(reply, code),
    `The observed condition returned the complete Core ${code} error envelope.`,
    `The observed condition did not return the complete Core ${code} error envelope.`
  );
  return seen.outcome();
}

async function liveList(seen: Observation, probe: ResourcesFamily, token: string, query?: Record<string, string>) {
  const reply = await seen.get(probe, listPath(probe), { token, ...(query && { query }) });
  established(
    decodedListReply(reply) && dataOf(reply).length > 0,
    reason.fixture("healthy-granted-list-stored-records", "A healthy granted list over stored records")
  );
  seen.cite(describeResourceExchange(reply));
  return reply;
}

const legacy = storageCase(
  "8.L2419a",
  "unsupported-persisted-state-resource-refusal",
  "legacy-authorization",
  "independently installed unsupported persisted authorization state and its read trace",
  async (probe, seen) => {
    const install = needed(
      probe.installLegacyAuthorization,
      reason.control(
        "resources.installLegacyAuthorization",
        "A loader for unsupported persisted state of the issued bearer"
      )
    );
    const grant = await readGrant(probe);
    // A second grant of the same server, left as issued: whatever the installation does to the deployment (a restart, say)
    // it does to this one too.
    const control = await readGrant(probe);
    await liveList(seen, probe, grant.token);
    await liveList(seen, probe, control.token);
    await install(grant);
    const reply = await seen.get(probe, listPath(probe), { token: grant.token });
    const requestId = reply.headers.get("Request-Id");
    const traced = requestId ? await probe.traceFor(requestId) : null;
    if (traced) {
      established(
        traced.kind === "legacy-authorization" && traced.unsupportedShape,
        reason.fixture(
          "resource-admission-trace-identifying-unsupported",
          "The resource admission trace identifying the unsupported persisted shape"
        )
      );
      seen.cite("The correlated authorization-state reader encountered the independently installed unsupported shape.");
    } else {
      // A target that writes no per-request trace is judged on the differential: the same request with the same bearer
      // was served before the installation and is refused after it, while the untouched grant is still served.
      await liveList(seen, probe, control.token);
      seen.cite(
        "The same bearer was served before the unsupported state was installed and refused after it, while an untouched grant of the same server was served throughout."
      );
    }
    return judgeEnvelope(seen, reply, "authorization_state.unsupported_legacy_shape");
  }
);

const internal = storageCase(
  "8.L2432a",
  "instrumented-internal-read-fault",
  "internal-fault",
  "a disposable storage fault and a correlated record-store trace",
  async (probe, seen) => {
    const failStore = needed(
      probe.failNextRecordLookup,
      reason.control("resources.failNextRecordLookup", "A one-shot fault at the actual record-store read boundary")
    );
    const { token } = await readGrant(probe);
    await liveList(seen, probe, token);
    await failStore();
    const reply = await seen.get(probe, listPath(probe), { token });
    established(
      (await trace(probe, reply, "internal-fault")).storageFault,
      reason.fixture(
        "record-store-trace-independently-arranged",
        "The record-store trace of the independently arranged fault on this request"
      )
    );
    await liveList(seen, probe, token);
    seen.cite("The record-store trace confirmed that the observed request reached the armed lookup fault.");
    return judgeEnvelope(seen, reply, "api_error");
  }
);

const EXPIRED_NEED = "an independently retired checkpoint and a correlated expiry trace";

async function expiredByProbe(probe: Probe, seen: Observation) {
  const expire = needed(
    probe.expireCheckpoint,
    reason.control("resources.expireCheckpoint", "A control that retires the stored horizon of an issued checkpoint")
  );
  const { token } = await readGrant(probe);
  const sync = (cursor: string) =>
    seen.get(probe, listPath(probe), { token, query: { changes_since: cursor, limit: "100" } });
  const atTerminal = await sync("beginning");
  const checkpoint = needed(
    decodedListReply(atTerminal) &&
      object(atTerminal.json).has_more === false &&
      typeof object(atTerminal.json).next_changes_since === "string"
      ? String(object(atTerminal.json).next_changes_since)
      : undefined,
    reason.fixture(
      "terminal-changes-since-checkpoint-protected",
      "A terminal changes_since checkpoint for the same protected query"
    )
  );
  const resumed = await sync(checkpoint);
  established(
    decodedListReply(resumed),
    reason.fixture(
      "checkpoint-worked-stored-horizon-was",
      "The checkpoint worked before its stored horizon was retired"
    )
  );
  established(
    await expire(checkpoint),
    reason.fixture(
      "operator-retired-previously-working-checkpoint",
      "The operator retired the previously working checkpoint horizon"
    )
  );
  const reply = await sync(checkpoint);
  established(
    (await trace(probe, reply, "expired-checkpoint")).expired,
    reason.fixture(
      "correlated-read-classified-issued-checkpoint",
      "The correlated read classified the issued checkpoint as expired"
    )
  );
  const fresh = await sync("beginning");
  established(
    decodedListReply(fresh),
    reason.fixture("healthy-new-sync-retirement-old", "A healthy new sync after retirement of the old horizon")
  );
  seen.cite(describeResourceExchange(atTerminal));
  seen.cite(describeResourceExchange(resumed));
  seen.cite(describeResourceExchange(fresh));
  seen.cite(
    "The independent checkpoint trace confirmed the same previously usable checkpoint reached the expiry decision."
  );
  return judgeEnvelope(seen, reply, "cursor_expired");
}

// A deployment with no expiry trace can still be made to lose the history a checkpoint names, from outside the product:
// the operator's whole-store copy taken before the checkpoint is put back after it (Core 315, 2599). The cause is the
// restore, which the case arranges; the read after it is the ordinary one whose envelope Core 2430 states.
async function expiredByRestore(family: ResourcesFamily) {
  const open = family.wholeStoreBackup
    ? undefined
    : needed(
        family.openSyncHistory,
        reason.control(
          "resources.openFailureProbe",
          `Target exposes no openFailureProbe expired-checkpoint control with ${EXPIRED_NEED}, and no whole-store backup to lose history with instead.`
        )
      );
  const wholeStore = family.wholeStoreBackup ?? (await open?.())?.wholeStore;
  const copy = needed(
    wholeStore,
    reason.control(
      "restart",
      `Target exposes no openFailureProbe expired-checkpoint control with ${EXPIRED_NEED}, and offers no whole-store backup and restore to lose history with instead.`
    )
  );
  const write = needed(
    family.controls?.write,
    reason.control("resources.controls.write", "The target supplies no operator control for a visible field edit.")
  );
  const seen = new Observation("An issued checkpoint whose history the operator's whole-store restore removed", true);
  const { token } = await readGrant(family);
  const { instances, records, streams } = family.fixture.cast;
  const sync = (cursor: string) =>
    seen.get(family, listPath(family), { token, query: { changes_since: cursor, limit: "100" } });
  const backup = await arrange("copy the whole store", () => copy.capture());
  await write({
    kind: "patch",
    stream: streams.primary,
    instanceId: instances.first,
    id: records.shared,
    data: { title: "Visible title written after the copy" },
  });
  const atTerminal = await sync("beginning");
  const checkpoint = needed(
    decodedListReply(atTerminal) &&
      object(atTerminal.json).has_more === false &&
      typeof object(atTerminal.json).next_changes_since === "string"
      ? String(object(atTerminal.json).next_changes_since)
      : undefined,
    reason.fixture(
      "terminal-changes-since-checkpoint-protected",
      "A terminal changes_since checkpoint for the same protected query"
    )
  );
  const resumed = await sync(checkpoint);
  established(
    decodedListReply(resumed),
    reason.fixture("checkpoint-worked-stored-horizon-was", "The checkpoint worked before its stored horizon was retired")
  );
  await arrange("restore the whole store copy", () => copy.restore(backup));
  const reply = await sync(checkpoint);
  const fresh = await sync("beginning");
  established(
    decodedListReply(fresh),
    reason.fixture("healthy-new-sync-retirement-old", "A healthy new sync after retirement of the old horizon")
  );
  seen.cite(describeResourceExchange(atTerminal));
  seen.cite(describeResourceExchange(resumed));
  seen.cite(describeResourceExchange(fresh));
  seen.cite(
    "The 410 was produced by controlled history loss (isolated control): the operator restored a whole-store copy taken before the checkpoint was issued. This product does not expire checkpoints by age; deleting the connection answers instance_unavailable first, and only an owner source reset erases history (pdpp-records-sqlite-store.ts:1593, 1893)."
  );
  return judgeEnvelope(seen, reply, "cursor_expired");
}

const expired = disruptiveCase(defineCase("expired-checkpoint-error-envelope", ["8.L2430a"], async (family) => {
  const probe = await family.openFailureProbe?.("expired-checkpoint").catch(() => undefined);
  if (!probe) {
    return expiredByRestore(family);
  }
  try {
    return await expiredByProbe(probe, new Observation(EXPIRED_NEED, true));
  } finally {
    await probe.close();
  }
}));

const unsafeProjection = storageCase(
  "8.L2427a",
  "unsafe-projection-error-envelope",
  "unsafe-projection",
  "an independently declared inseparable projection",
  async (probe, seen) => {
    const { value, context } = needed(
      probe.projectionMeaning,
      reason.control("resources.projectionMeaning", "The independently declared value and indispensable context fields")
    );
    const whole = await readGrant(probe, ["id", value, context]);
    const restricted = await readGrant(probe, ["id", value]);
    const full = await liveList(seen, probe, whole.token, { fields: `${value},${context}` });
    const witness = needed(
      dataOf(full).find(
        ({ data }) => typeof object(data)[value] === "number" && typeof object(data)[context] === "string"
      ),
      reason.fixture(
        "stored-value-indispensable-semantic-context",
        "A stored value with its indispensable semantic context, observed through the wider grant"
      )
    );
    const safe = await liveList(seen, probe, restricted.token, { fields: "id" });
    established(
      dataOf(safe).some(({ id, instance_id }) => id === witness.id && instance_id === witness.instance_id),
      reason.fixture(
        "safe-projection-record-restricted-grant",
        "A safe projection of the same record under the restricted grant"
      )
    );
    const reply = await seen.get(probe, listPath(probe), { token: restricted.token, query: { fields: value } });
    seen.cite(
      "A full read exposed both indispensable fields, and a safe projection of the same record was served under the narrowed grant."
    );
    return judgeEnvelope(seen, reply, "disclosure_unavailable");
  }
);

const invalidTime = storageCase(
  "7.10-3",
  "invalid-stored-time-operator-diagnostic",
  "invalid-stored-time",
  "a present invalid stored date-time and the operator diagnostic sink",
  async (probe, seen) => {
    const { instances, streams, records } = probe.fixture.cast;
    const consent = needed(
      probe.fixture.streams.find(({ name }) => name === streams.primary)?.consentTime,
      reason.fixture("consent-time-declaration-fixture-stream", "A consent-time declaration on the fixture stream")
    );
    const selection = { name: streams.primary, fields: ["id", consent.field], instanceIds: [instances.first] };
    const unrestricted = await grantOf(probe, [selection]);
    const stored = await seen.get(probe, `${listPath(probe)}/${encodeURIComponent(records.invalidTime)}`, {
      token: unrestricted.token,
      query: { instance_id: servedHandle(unrestricted, instances.first) },
    });
    const value = object(object(stored.json).data)[consent.field];
    established(
      decodedRecordReply(stored, records.invalidTime) &&
        value !== undefined &&
        value !== null &&
        !isConsentTimeValue(value, consent.type),
      reason.fixture(
        "unrestricted-detail-proving-fixture-record",
        "An unrestricted detail proving the fixture record stores a present invalid time"
      )
    );
    const positive = await seen.get(probe, `${listPath(probe)}/${encodeURIComponent(records.shared)}`, {
      token: unrestricted.token,
      query: { instance_id: servedHandle(unrestricted, instances.first) },
    });
    const bound = object(object(positive.json).data)[consent.field];
    const since = needed(
      decodedRecordReply(positive, records.shared) && isConsentTimeValue(bound, consent.type) ? bound : undefined,
      reason.fixture("observed-valid-stored-time-control", "An observed valid stored time for the control record")
    );
    const grant = await grantOf(probe, [{ ...selection, timeRange: { since } }]);
    const bounded = await liveList(seen, probe, grant.token, { limit: "100" });
    established(
      dataOf(bounded).some(({ id }) => id === records.shared) &&
        !dataOf(bounded).some(({ id }) => id === records.invalidTime),
      reason.fixture(
        "bounded-read-encountered-excluded-invalid",
        "The bounded read encountered and excluded the invalid fixture record"
      )
    );
    const diagnostic = await trace(probe, bounded, "invalid-stored-time");
    const reported = diagnostic.reports.some(
      ({ id, stream, field }) => id === records.invalidTime && stream === streams.primary && field === consent.field
    );
    seen.cite(describeResourceExchange(stored));
    seen.cite(describeResourceExchange(positive));
    seen.cite(
      `Operator diagnostic for that stored value, up to the end of this read: ${reported ? "present" : "absent from the captured sink"}.`
    );
    seen.expect(
      reported,
      "The operator received the invalid stored-time diagnostic.",
      "The captured operator sink did not receive the invalid stored-time diagnostic."
    );
    return seen.outcome();
  }
);

/**
 * Core 2420: the message names exactly the requested fields absent from the grant. Whether the refusal came before
 * any schema or data lookup is not visible on the wire, so this case judges the answer only.
 */
const mixedFields = defineCase("mixed-fields-refusal-before-lookups", ["8.L2420b"], async (probe) => {
  const seen = new Observation("A mixed granted, ungranted and invented fields request", true);
  const { token } = await readGrant(probe);
  await liveList(seen, probe, token, { fields: "title" });
  const requested = ["title", MIXED_EXISTING_FIELD, MIXED_INVENTED_FIELD];
  const reply = await seen.get(probe, listPath(probe), { token, query: { fields: requested.join(",") } });
  const { message, param } = errorOf(reply);
  const tokens = new Set(typeof message === "string" ? message.match(/[A-Za-z_][A-Za-z0-9_]*/gu) : []);
  const knownFields = new Set([
    ...requested,
    ...(probe.fixture.streams.find(({ name }) => name === probe.fixture.cast.streams.primary)?.fields ?? []),
  ]);
  const expected = requested.slice(1).sort(compareCodePoints);
  const named = [...knownFields].filter((name) => tokens.has(name)).sort(compareCodePoints);
  // A field-shaped name (snake_case) in the message that is neither requested nor the error code is another field.
  const foreign = [...tokens].filter(
    (name) => name.includes("_") && !(knownFields.has(name) || name === "field_not_granted" || name === "param")
  );
  seen.cite(describeResourceExchange(reply));
  seen.expectResponse(
    reply,
    fullError(reply, "field_not_granted", false) &&
      param === "fields" &&
      isDeepStrictEqual(named, expected) &&
      foreign.length === 0,
    "The error identified only the requested ungranted fields.",
    "The mixed field request produced the wrong field error.",
    "a decoded refusal of the mixed field request"
  );
  return seen.sampledOutcome(
    "8.L2420b/mixed-fields-refusal-before-lookups",
    "An ordinary client list requests a granted field, an existing ungranted field, and an invented field."
  );
});

const tracedFieldOrder = (probe: Probe) => {
  const seen = new Observation("a reversible current-schema change and correlated traces for the same protected request", true);
  return (async () => {
    const setField = needed(
      probe.setLookupField,
      reason.control("resources.setLookupField", "A control changing presence of the same field in the current schema")
    );
    const ownerToken = needed(
      probe.ownerToken,
      reason.control("resources.ownerToken", "The owner credential for a live stream-metadata read")
    );
    const { token } = await readGrant(probe);
    await liveList(seen, probe, token, { fields: "title" });
    const metadata = () =>
      seen.get(probe, `/streams/${encodeURIComponent(probe.fixture.cast.streams.primary)}`, { token: ownerToken });
    const read = () => seen.get(probe, listPath(probe), { token, query: { fields: `title,${MIXED_INVENTED_FIELD}` } });
    const before = await metadata();
    const absent = await read();
    await setField(true);
    const after = await metadata();
    const existing = await read();
    const schema = (reply: PdppResponse) => object(object(object(reply.json).schema).properties);
    established(
      before.status === 200 &&
        after.status === 200 &&
        Object.hasOwn(schema(before), "title") &&
        Object.hasOwn(schema(after), "title") &&
        !Object.hasOwn(schema(before), MIXED_INVENTED_FIELD) &&
        Object.hasOwn(schema(after), MIXED_INVENTED_FIELD),
      reason.fixture(
        "owner-metadata-proving-exact-requested",
        "Owner metadata proving the exact requested field was absent and then declared in the live schema"
      )
    );
    const absentTrace = await trace(probe, absent, "field-lookup");
    const existingTrace = await trace(probe, existing, "field-lookup");
    for (const reply of [before, after, absent, existing]) {
      seen.cite(describeResourceExchange(reply));
    }
    seen.cite(
      `Correlated source-schema and record-data lookups, absent then declared: ${absentTrace.schemaLookups}/${absentTrace.recordLookups}, ${existingTrace.schemaLookups}/${existingTrace.recordLookups}.`
    );
    seen.expect(
      [absent, existing].every((reply) => fullError(reply, "field_not_granted")) &&
        [absentTrace, existingTrace].every(
          ({ schemaLookups, recordLookups }) => schemaLookups === 0 && recordLookups === 0
        ),
      "Both readings rejected the same outside field before either lookup boundary.",
      "One of the identical protected reads reached a lookup boundary or lacked the field refusal."
    );
    return seen.outcome();
  })();
};

const FIELD_ORDER_NEED =
  "a field-lookup probe with correlated traces, or a withdrawStream control that withdraws and restores the primary stream's declaration";

/**
 * The refusal order shown by exchanges when no lookup trace exists. Each lookup is put in a state where it would
 * change the answer, and a control read shows it does: an absent record answers 404 on a granted detail read, and a
 * withdrawn stream declaration makes a granted list read fail. The same reads with an outside field must still answer
 * the field refusal, and the list refusal must equal the one given before the withdrawal.
 */
async function exchangeFieldOrder(family: ResourcesFamily) {
  const withdraw = needed(
    family.withdrawStream,
    reason.control("resources.openFailureProbe", `Target exposes no openFailureProbe field-lookup control with ${FIELD_ORDER_NEED}.`)
  );
  const seen = new Observation("An outside-field read with the record absent and the stream declaration withdrawn", true);
  const stream = family.fixture.cast.streams.primary;
  const { token } = await readGrant(family);
  await liveList(seen, family, token, { fields: "title" });
  const outside = `title,${MIXED_INVENTED_FIELD}`;
  const refusal = (reply: PdppResponse) => {
    const { request_id: _id, ...error } = errorOf(reply);
    const { request_id: _bodyId, error: _error, ...body } = object(reply.json);
    return { status: reply.status, error, body };
  };
  const baseline = await seen.get(family, listPath(family), { token, query: { fields: outside } });

  // Record data: the record is absent, so a lookup that ran first would answer 404.
  const detail = `${listPath(family)}/${encodeURIComponent(`absent-${crypto.randomUUID()}`)}`;
  const looked = await seen.get(family, detail, { token, query: { fields: "title" } });
  established(
    looked.status === 404 && errorOf(looked).code === "not_found",
    reason.fixture("absent-record-lookup-control", "A granted detail read of an absent record that answers 404 not_found")
  );
  const refusedAbsent = await seen.get(family, detail, { token, query: { fields: outside } });
  for (const reply of [baseline, looked, refusedAbsent]) {
    seen.cite(describeResourceExchange(reply));
  }
  seen.expect(
    fullError(refusedAbsent, "field_not_granted"),
    "An outside field on an absent record was refused as an outside field, before any record lookup.",
    "An outside field on an absent record did not get the field refusal, so the record was looked up first."
  );
  // A failed record-data leg is the verdict; the source-schema arrangement below must not turn it into Not run.
  if (seen.failed) {
    return seen.outcome();
  }

  // Source schema: the stream is not declared, so a lookup that ran first would answer an error.
  const retained = await withdraw(stream, true);
  try {
    established(
      retained !== null && !retained.includes(stream),
      reason.fixture("withdrawn-stream-declaration", "The product reporting the primary stream withdrawn from its retained declaration")
    );
    const unreadable = await seen.get(family, listPath(family), { token, query: { fields: "title" } });
    established(
      !isNonDecision(unreadable.status) && unreadable.status >= 400 && errorOf(unreadable).code !== "field_not_granted",
      reason.fixture(
        "withdrawn-declaration-lookup-control",
        "A granted list read that fails once the stream declaration is withdrawn"
      )
    );
    const refused = await seen.get(family, listPath(family), { token, query: { fields: outside } });
    seen.cite(describeResourceExchange(unreadable));
    seen.cite(describeResourceExchange(refused));
    seen.expect(
      fullError(refused, "field_not_granted") && isDeepStrictEqual(refusal(refused), refusal(baseline)),
      "The outside-field refusal was the same with the stream declaration withdrawn, so no source-schema lookup came first.",
      "The outside-field refusal changed when the stream declaration was withdrawn, so the declaration was looked up first."
    );
  } finally {
    await withdraw(stream, false).catch(() => undefined);
  }
  return seen.outcome();
}

const identicalFields = defineCase("identical-outside-field-before-lookups", ["RS-32b"], async (family) => {
  const probe = await family.openFailureProbe?.("field-lookup").catch(() => undefined);
  if (!probe) {
    return await exchangeFieldOrder(family);
  }
  try {
    return await tracedFieldOrder(probe);
  } finally {
    await probe.close();
  }
});

/**
 * A condition a Core 0.1 client read cannot reach because Core refuses the request that would make it. The case sends
 * that request with a client token. Only the target's own HTTP 400 `invalid_request` shows the condition absent. A
 * target that answers otherwise leaves it reachable, and the suite makes no probe that reaches it.
 */
function refusedClientCondition(
  id: "8.L2421a" | "8.L2423a",
  slug: string,
  query: Readonly<Record<string, string>>,
  exclusion: string,
  unreachedProbe: string
) {
  return defineCase(slug, [id], async (family) => {
    const { streams, instances } = family.fixture.cast;
    const { token } = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const path = `${family.queryBase}/streams/${encodeURIComponent(streams.primary)}/records`;
    const control = await requestCore(family.queryBase, path, { token });
    established(
      decodedListReply(control),
      reason.fixture(
        "successful-protected-read-confirming-core",
        "A successful protected read confirming the Core HTTP 0.1 contract"
      )
    );
    const probe = await requestCore(family.queryBase, path, { token, query });
    established(
      !isNonDecision(probe.status),
      reason.fixture(
        "decided-reply-client-request",
        `A decided reply to the client request ${Object.keys(query).join(", ")}`
      )
    );
    if (probe.status !== 400 || !matchesResourceError(probe, "invalid_request")) {
      return { outcome: "error", reason: reason.suiteError(unreachedProbe) };
    }
    const { trigger } = requirementRecord(id);
    if (trigger.kind !== "core-condition") {
      throw new Error(`The error-table record ${id} must have an applicability condition.`);
    }
    return {
      outcome: "not-applicable",
      condition: { coreLine: trigger.coreLine, condition: trigger.condition },
      evidence: [
        { source: "Core HTTP 0.1 protected read", observation: describeResourceExchange(control) },
        {
          source: `Core HTTP 0.1 client request ${Object.keys(query).join(", ")}`,
          observation: describeResourceExchange(probe),
        },
        { source: "Core 0.1", observation: exclusion },
      ],
      // The two replies the absence rests on, so each cited status has its recorded exchange.
      exchanges: [control.evidence, probe.evidence],
    };
  });
}

/**
 * Out of the run by the maintainers' decision (Tim, 2026-12-10): Core 288 has no machine-readable channel for a
 * projection whose meaning needs a withheld unit (Core 817 is prose only). See the conformance lead's coverage-gaps.md,
 * section "For the spec owners". The case stays in the source and is not registered.
 *
 * Why it stays out: it requires a server to refuse a read that omits an indispensable context field, and Core 288 and 2605
 * bind the RS to refuse only when it is "unable to serve" the projection; Core 930, 1969 and 2772 let an RS serve the grant it
 * issued without a current declaration lookup. It should stay out. The refusal envelope (Core 2427) is judged where a server
 * gives one by the RS-26 case in record-disclosure-meaning.ts.
 */
export const SKIPPED_STORAGE_DECISION_CASES = [unsafeProjection];

export const STORAGE_DECISION_CASES = [
  legacy,
  internal,
  expired,
  invalidTime,
  mixedFields,
  identicalFields,
  refusedClientCondition(
    "8.L2421a",
    "no-client-expansion-under-core-0-1",
    { "expand[]": "folder" },
    "Core lines 2224–2225 and 2239 reject client expansion before declaration lookup. Owner expansion carries no client grant.",
    "A client expansion of a stream outside the grant. The target did not refuse the client's expand[] request with HTTP 400 invalid_request, so the suite's probe, which names no ungranted stream, does not show whether it served one."
  ),
  refusedClientCondition(
    "8.L2423a",
    "no-client-predicate-under-core-0-1",
    { "filter[created_at][gte]": "2026-02-01T00:00:00Z" },
    "Core lines 1967 and 2234 reject client predicate filters before any evaluation. Owner predicates have no client grant constraint.",
    "A client request filter outside the grant's frozen time_constraint. The target did not refuse the client's filter[...] request with HTTP 400 invalid_request, so the suite's probe, which sends no filter outside a time_constraint, does not show whether it served one."
  ),
];
