// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { isStop, stop } from "../harness/case-stop.ts";
import type {
  EvidenceProfileFixture,
  EvidenceProfileSubmission,
  TargetEvidenceProfileFixture,
} from "../harness/evidence-profile-fixture.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { openProfileControls, verifiesChain } from "./profile-evidence-controls.ts";
import { evidenceConditionAbsent, withoutEvidenceProfile } from "./resource-evidence-without-profile.ts";
import { dataOf, defineCase, instanceQuery, joinOutcomes, Observation, object, rows } from "./resource-family-kit.ts";

const IDS = [
  "4.7-8a",
  "4.7-8b",
  "4.7-28.1",
  "4.7-28.2a",
  "4.7-28.2b",
  "4.7-28.3",
  "4.7-28.4",
  "4.7-29a",
  "RS-28a",
  "RS-28b",
  "RS-28c",
  "RS-28d",
  "RS-28e",
] as const;

type Json = Readonly<Record<string, unknown>>;
const visible = "Visible evidence value";
const hiddenBefore = "hidden before";
const hiddenAfter = "hidden after";
const closed = new Set(["id", "type", "attester", "covers", "refs", "proof"]);

const evidenceOf = (record: Json) => rows(record.evidence).map(object);
async function prepared(fixture: EvidenceProfileFixture | TargetEvidenceProfileFixture, family: ResourcesFamily) {
  const profile = await openProfileControls(fixture, visible);
  const { records, stream, client, clientWithBody, owner } = fixture;
  const base = `/streams/${encodeURIComponent(stream)}/records`;

  function chain(row: Json, id: string) {
    const items = evidenceOf(row).filter(({ type }) => typeof type === "string" && Object.hasOwn(profile.types, type));
    const source = items.find((item) => item.id === id);
    const mapping = profile.composition?.findMapping(items, id);
    return { source, mapping };
  }

  return {
    client,
    clientWithBody,
    owner,
    records,
    profile,
    chain,
    attest: profile.attest,
    async submit(id: string, items: readonly EvidenceProfileSubmission<unknown>[]) {
      if (!(await profile.submit(id, items))) {
        throw stop.fixture(
          "profile-producer-acknowledgement-submitted-evidence",
          "The target's profile producer acknowledgement for the submitted evidence batch"
        );
      }
    },
    async write(id: string, body: string, title = visible) {
      if (!(await fixture.writeRecord(id, { title, body }))) {
        throw stop.fixture(
          "producer-acknowledgement-fixture-record-write",
          "The target's producer acknowledgement for the fixture record write"
        );
      }
    },
    async remove(id: string) {
      if (!(await fixture.writeRecord(id, null))) {
        throw stop.fixture(
          "producer-acknowledgement-fixture-record-deletion",
          "The target's producer acknowledgement for the fixture record deletion"
        );
      }
    },
    async detail(seen: Observation, id: string, reader = client) {
      const reply = await seen.get(family, `${base}/${encodeURIComponent(id)}`, {
        token: reader.token,
        query: instanceQuery(family, reader.audience.instance),
      });
      const row = object(reply.json);
      if (
        reply.status !== 200 ||
        row.object !== "record" ||
        row.id !== id ||
        row.stream !== stream ||
        row.instance_id !== reader.audience.instance ||
        typeof object(row.data).title !== "string"
      ) {
        throw stop.fixture(
          "ordinary-decoded-detail-read-authorized",
          "An ordinary decoded detail read of the authorized fixture record"
        );
      }
      return { reply, row };
    },
    async sync(seen: Observation, changes_since: string) {
      const reply = await seen.get(family, base, {
        token: client.token,
        query: { changes_since, limit: "100", fields: "title" },
      });
      const envelope = object(reply.json);
      const checkpoint = envelope.next_changes_since;
      if (reply.status !== 200 || !Array.isArray(envelope.data) || typeof checkpoint !== "string" || !checkpoint) {
        throw stop.fixture(
          "decoded-completed-changes-since-read",
          "A decoded completed changes_since read with a checkpoint, for the evidence profile stream"
        );
      }
      return {
        reply,
        checkpoint,
        records: dataOf(reply).filter((row) => row.stream === stream && row.instance_id === client.audience.instance),
      };
    },
    verify: (row: Json, recordId: string, source: Json, mapping?: Json, reader = client) =>
      profile.verify({ data: object(row.data), audience: reader.audience, stream, recordId }, source, mapping),
  };
}

type Session = Awaited<ReturnType<typeof prepared>>;

async function observe(label: string, run: (seen: Observation) => Promise<void>): Promise<AssertionOutcome> {
  const seen = new Observation(label, true);
  try {
    await run(seen);
    return seen.outcome();
  } catch (error) {
    if (isStop(error)) {
      seen.unresolved(error.message);
    } else {
      throw error;
    }
    return seen.outcome();
  }
}

async function verifiedControl(session: Session, row: Json, id: string, item: string, reader = session.client) {
  const { source, mapping } = session.chain(row, item);
  if (!source || (session.profile.composition && !mapping)) {
    return false;
  }
  const checks = await session.verify(row, id, source, mapping, reader);
  return verifiesChain(checks, session.profile.composition !== undefined);
}

function mappingChecks(session: Session) {
  const reference = new Observation("Composed mapping authenticates the entire referenced item", true);
  const identifier = new Observation("Composed mapping authenticates the attester record identifier", true);
  const unresolved = (missing: string) => {
    reference.unresolved(missing);
    identifier.unresolved(missing);
  };
  const run = async (): Promise<readonly [AssertionOutcome, AssertionOutcome] | undefined> => {
    const id = session.records.probe;
    await session.submit(id, [session.attest(id, { id: "binding" })]);
    const { reply, row } = await session.detail(reference, id);
    identifier.adopt(reference, reply);
    const { source, mapping } = session.chain(row, "binding");
    const { composition } = session.profile;
    if (!source) {
      unresolved("A served source item to observe the record binding");
      return undefined;
    }
    if (!composition) {
      const direct = await session.verify(row, id, source);
      if (!direct.source) {
        unresolved("A served source claim that verifies directly under the qualified profile");
        return undefined;
      }
      reference.expect(true, "The served source item verified directly under the profile.", "", [reply]);
      const observed = reference.outcome();
      if (observed.outcome === "pass") {
        const why = "Core 4.7 line 443 permits composed binding. The profile verified the served item directly.";
        return [
          evidenceConditionAbsent("4.7-8a", why, observed.evidence),
          evidenceConditionAbsent("4.7-8b", why, observed.evidence),
        ] as const;
      }
      return undefined;
    }

    if (!(mapping && Object.hasOwn(mapping, "proof"))) {
      unresolved("A served mapping item for the source claim in the composed chain");
      return undefined;
    }
    const original = await session.verify(row, id, source, mapping);
    if (!original.source) {
      unresolved("A served source claim that verifies under the qualified profile");
      return undefined;
    }

    // The replacement still has the same id, audience, pointers and value. Its own proof verifies.
    const alternate = session.attest(id, { id: "binding" }, { revision: "replacement" }).item;
    const substituted = await session.verify(row, id, { ...alternate }, mapping);
    const renamed = await session.verify(
      row,
      id,
      source,
      composition.replaceIdentifier(mapping, "another-attester-record")
    );
    reference.expect(
      Array.isArray(mapping.refs) &&
        mapping.refs.includes(source.id) &&
        original.reference === true &&
        substituted.source === true &&
        substituted.reference === false &&
        substituted.identifier === original.identifier,
      "The mapping named the source item, authenticated it in full and rejected a separately valid substitution.",
      "The mapping did not name and authenticate the complete source item.",
      [reply]
    );
    identifier.expect(
      original.identifier === true && renamed.identifierSignature === false && renamed.reference === original.reference,
      "The mapping authenticated the attester's record identifier and rejected an isolated identifier edit.",
      "The mapping did not authenticate the attester's record identifier.",
      [reply]
    );
    return undefined;
  };
  return run()
    .then((direct) => direct ?? ([reference.outcome(), identifier.outcome()] as const))
    .catch((error: unknown) => {
      if (!isStop(error)) {
        throw error;
      }
      unresolved(error.message);
      return [reference.outcome(), identifier.outcome()] as const;
    });
}

/** Keep valid evidence beside the challenged item, in the same projection and response. */
function refuses(
  session: Session,
  label: string,
  challenge: () => EvidenceProfileSubmission<unknown>,
  fields = "title"
) {
  return observe(label, async (seen) => {
    const id = session.records.probe;
    const witness = session.attest(id, { id: "witness" });
    const candidate = challenge();
    await session.submit(id, [witness, candidate]);
    const reader = fields === "title" ? session.client : session.clientWithBody;
    const { reply, row } = await session.detail(seen, id, reader);
    const data = object(row.data);
    if (data.title !== visible || (fields === "title" ? Object.hasOwn(data, "body") : data.body !== visible)) {
      seen.unresolved("The expected projection of the challenged record");
      return;
    }
    const { source, mapping } = session.chain(row, "witness");
    const challengedProfile = evidenceOf(row).filter(
      ({ type }) =>
        typeof type === "string" && (Object.hasOwn(session.profile.types, type) || type === candidate.item.type)
    );
    seen.expect(
      challengedProfile.every((item) => item === source || item === mapping),
      "The challenged item was omitted from the served record.",
      `The target delivered evidence for the ${label} challenge.`,
      [reply]
    );
    if (!(await verifiedControl(session, row, id, "witness", reader))) {
      seen.unresolved("A valid sibling chain served alongside the challenged input");
    }
  });
}

const JSON_TOKENS = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,]+/gu;

function packedEvidence(reply: PdppResponse): string | null {
  // Preserve the exact evidence bytes of a decoded detail response. Tokenize
  // strings as units so quotes or braces inside values cannot change the depth.
  let depth = 0;
  let member = false;
  let start: number | undefined;
  for (const token of reply.text.matchAll(JSON_TOKENS)) {
    const [lexeme] = token;
    if (depth === 1 && member && lexeme !== ":") {
      start = token.index;
      member = false;
    }
    if (lexeme === "{" || lexeme === "[") {
      depth += 1;
    } else if (lexeme === "}" || lexeme === "]") {
      depth -= 1;
    }
    if (start !== undefined && depth === 1) {
      return reply.text.slice(start, token.index + lexeme.length);
    }
    if (depth === 1 && lexeme.startsWith('"') && JSON.parse(lexeme) === "evidence") {
      member = reply.text
        .slice(token.index + lexeme.length)
        .trimStart()
        .startsWith(":");
    }
  }
  return null;
}

function hiddenChange(session: Session) {
  return observe("Per-record delivery across a hidden-only producer write", async (seen) => {
    const { probe, sibling } = session.records;
    await session.write(probe, hiddenBefore);
    await session.submit(probe, [session.attest(probe, { id: "hidden" })]);
    const before = await session.detail(seen, probe);
    const fullBefore = await session.detail(seen, probe, session.clientWithBody);
    const controlBefore = await session.detail(seen, sibling);
    if (
      !(
        (await verifiedControl(session, before.row, probe, "hidden")) &&
        (await verifiedControl(session, controlBefore.row, sibling, "sibling"))
      )
    ) {
      seen.unresolved("Verified baseline evidence for both records before the hidden-only write");
      return;
    }
    await session.write(probe, hiddenAfter);
    const full = await session.detail(seen, probe, session.clientWithBody);
    const after = await session.detail(seen, probe);
    const controlAfter = await session.detail(seen, sibling);
    if (
      packedEvidence(before.reply) === null ||
      packedEvidence(controlBefore.reply) === null ||
      object(fullBefore.row.data).body !== hiddenBefore ||
      object(full.row.data).body !== hiddenAfter ||
      [before, after].some(({ row }) => object(row.data).title !== visible || Object.hasOwn(object(row.data), "body"))
    ) {
      seen.unresolved("Independent readback confirming the hidden write and unchanged narrow projection");
      return;
    }
    seen.expect(
      packedEvidence(before.reply) === packedEvidence(after.reply) &&
        packedEvidence(controlBefore.reply) === packedEvidence(controlAfter.reply),
      "The evidence bytes, count and presence stayed stable for both records after the hidden-only change.",
      "Evidence changed across reads although only a withheld value changed.",
      [before.reply, fullBefore.reply, full.reply, after.reply, controlBefore.reply, controlAfter.reply]
    );
  });
}

function shape(session: Session) {
  return observe("Closed evidence item shape", async (seen) => {
    const id = session.records.probe;
    const candidate = session.attest(id, { id: "shape" });
    await session.submit(id, [candidate]);
    const { reply, row } = await session.detail(seen, id);
    const items = evidenceOf(row);
    if (!items.length) {
      seen.unresolved("Served evidence from an independently prepared, admissible source item");
      return;
    }
    seen.expect(
      items.every((item) => Object.keys(item).every((key) => closed.has(key))) &&
        isDeepStrictEqual(session.chain(row, "shape").source, candidate.item),
      "The server added no members or verification flags to evidence items.",
      "The server added a member to an evidence item, including a possible verification flag.",
      [reply]
    );
  });
}

function ownerPolicy(session: Session) {
  return observe("Owner-token evidence policy under the implemented profile", async (seen) => {
    const id = session.records.probe;
    const clientOnly = session.attest(id, { id: "client-only" });
    const { audience } = session.owner;
    await session.submit(id, [clientOnly]);
    const client = await session.detail(seen, id);
    if (!(await verifiedControl(session, client.row, id, "client-only"))) {
      seen.unresolved("The implemented type verifying on a client read");
      return;
    }
    const { clientType, ownerType, types } = session.profile;
    const candidates = [session.attest(id, { id: "client-only" }, { audience })];
    if (ownerType !== undefined && ownerType !== clientType) {
      candidates.push(session.attest(id, { id: "owner-capable", type: ownerType }, { audience }));
    }
    await session.submit(id, candidates);
    const owner = await session.detail(seen, id, session.owner);
    seen.expect(
      evidenceOf(owner.row).every(
        ({ type }) => typeof type !== "string" || !Object.hasOwn(types, type) || types[type]?.ownerReads === true
      ),
      "The owner read delivered no tested type whose profile excludes owner reads.",
      "The owner read delivered a type whose profile does not support owner reads.",
      [client.reply, owner.reply]
    );
    if (ownerType !== undefined) {
      const control = ownerType === clientType ? "client-only" : "owner-capable";
      if (!(await verifiedControl(session, owner.row, id, control, session.owner))) {
        seen.unresolved("The independent owner-capable type verifying in the same owner response");
      }
    }
  });
}

function syncEvidence(session: Session) {
  return observe("Evidence-only renewal and removal in ordinary incremental sync", async (seen) => {
    const { probe, sibling } = session.records;
    await session.submit(probe, [session.attest(probe, { id: "sync" })]);
    const first = await session.sync(seen, "beginning");
    const baseline = first.records.find(({ id }) => id === probe);
    if (
      !(
        baseline &&
        (await verifiedControl(session, baseline, probe, "sync")) &&
        first.records.some((row) => row.id === sibling && object(row.data).title === visible)
      )
    ) {
      seen.unresolved("The original profile record and its sibling in a complete baseline sync");
      return;
    }

    const renewal = session.attest(probe, { id: "sync" }, { revision: "renewed" });
    await session.submit(probe, [renewal]);
    const renewed = await session.detail(seen, probe);
    const newProof = session.chain(renewed.row, "sync").source?.proof;
    if (
      !isDeepStrictEqual(newProof, renewal.item.proof) ||
      isDeepStrictEqual(newProof, session.chain(baseline, "sync").source?.proof) ||
      object(renewed.row.data).title !== object(baseline.data).title ||
      !(await verifiedControl(session, renewed.row, probe, "sync"))
    ) {
      seen.unresolved("A verified new evidence edition over the same unchanged record fields");
      return;
    }
    const edited = "Visible sync edit";
    await session.write(sibling, hiddenBefore, edited);
    const next = await session.sync(seen, first.checkpoint);
    seen.expect(
      !next.records.some(({ id }) => id === probe),
      "Renewing evidence alone did not put the record into the sync delta.",
      "The sync delta returned the record although only its evidence changed.",
      [first.reply, renewed.reply, next.reply]
    );
    if (!next.records.some((row) => row.id === sibling && object(row.data).title === edited)) {
      seen.unresolved("The same checkpoint returning the independently edited visible sibling");
    }

    await session.remove(probe);
    const gone = await session.sync(seen, next.checkpoint);
    const matching = gone.records.filter(({ id }) => id === probe);
    if (!matching.some(({ deleted }) => deleted === true)) {
      seen.unresolved("A tombstone for the previously evidenced record after its acknowledged deletion");
      return;
    }
    seen.expect(
      matching.every((row) => row.deleted === true && !Object.hasOwn(row, "evidence")),
      "The tombstone carried no evidence.",
      "The deleted record was returned with evidence or as a live duplicate.",
      [next.reply, gone.reply]
    );
  });
}

const PROFILE_EVIDENCE_SLUG = "pinned-profile-evidence-production-and-verification";

/**
 * The four records whose Core condition is not visible in one reply: a binding that may be composed (Core 443), an item the
 * resource server cannot check (466), a per-record decision to deliver an item (457). Their own case lets a signed
 * `evidence-profiles` declaration close them without also closing RS-28d, which binds every deployment.
 */
const CONDITION_IDS = ["4.7-8a", "4.7-8b", "4.7-29a", "RS-28b"] as const;
const DELIVERY_IDS = IDS.filter(
  (id): id is Exclude<(typeof IDS)[number], (typeof CONDITION_IDS)[number]> =>
    !(CONDITION_IDS as readonly string[]).includes(id)
) as unknown as readonly [string, ...string[]];
const CONDITIONS_SLUG = "pinned-profile-evidence-conditions";

type ByRecord = Readonly<Record<string, AssertionOutcome>>;

const pick = (outcomes: ByRecord, ids: readonly string[]): { byRecord: ByRecord } => ({
  byRecord: Object.fromEntries(ids.map((id) => [id, outcomes[id]]).filter(([, outcome]) => outcome !== undefined)),
});

export const PROFILE_EVIDENCE_CASE = {
  ...defineCase(PROFILE_EVIDENCE_SLUG, DELIVERY_IDS, async (family) =>
    pick(await observeProfile(family), DELIVERY_IDS)
  ),
  verdict: "per-record",
} as const;

export const PROFILE_EVIDENCE_CONDITIONS_CASE = {
  ...defineCase(CONDITIONS_SLUG, CONDITION_IDS, async (family) => pick(await observeProfile(family), CONDITION_IDS)),
  verdict: "per-record",
} as const;

async function observeProfile(family: ResourcesFamily): Promise<ByRecord> {
  if (!family.openEvidenceProfile) {
    return (await withoutEvidenceProfile(family, `${IDS[0]}/${PROFILE_EVIDENCE_SLUG}`)).byRecord;
  }
  const session = await prepared(await family.openEvidenceProfile(), family);
  const { probe, sibling } = session.records;

  // Equal visible title/body values isolate the pointer authentication from proof-of-value checks.
  await session.write(probe, visible);
  await session.write(sibling, hiddenBefore);
  await session.submit(sibling, [session.attest(sibling, { id: "sibling" })]);
  const [ref, identifier] = await mappingChecks(session);
  const unsupported = await refuses(session, "unimplemented type", () =>
    session.attest(probe, {
      id: "unknown",
      type: `urn:uuid:${randomUUID()}`,
    })
  );
  const values = await refuses(session, "incorrect canonical covered value", () =>
    session.attest(probe, { id: "value" }, { signedValue: "different signed value" })
  );
  const claims = joinOutcomes(await changedClaims(session));
  const caller = joinOutcomes(await differentBindings(session));
  const unchecked = await refuses(session, "unavailable verification key", () =>
    session.attest(probe, { id: "uncheckable" }, { unpublishedKey: true })
  );
  const dangling = await refuses(session, "unresolved local reference", () =>
    session.attest(probe, {
      id: "dangling",
      refs: ["missing-local-id"],
    })
  );
  const closedShape = await shape(session);
  const hidden = await hiddenChange(session);
  const projection = await refuses(session, "proof containing a withheld value", () =>
    session.attest(probe, { id: "note" }, { withheldValue: hiddenAfter })
  );
  const owner = await ownerPolicy(session);
  const sync = await syncEvidence(session);
  return {
    "4.7-8a": ref,
    "4.7-8b": identifier,
    "4.7-28.1": unsupported,
    "4.7-28.2a": values,
    "4.7-28.2b": claims,
    "4.7-28.3": caller,
    "4.7-28.4": joinOutcomes([projection, hidden]),
    "4.7-29a": unchecked,
    "RS-28a": joinOutcomes(
      [unsupported, values, claims, caller, ref, identifier, projection, hidden].filter(
        ({ outcome }) => outcome !== "not-applicable"
      )
    ),
    "RS-28b": hidden,
    "RS-28c": joinOutcomes([closedShape, dangling, unchecked]),
    "RS-28d": sync,
    "RS-28e": owner,
  };
}

async function differentBindings(session: Session) {
  const id = session.records.probe;
  const { audience } = session.client;
  const challenges = [
    ["issuer namespace", { ...audience, issuer: "https://other-issuer.invalid" }],
    ["source identity", { ...audience, source: "other-source" }],
    ["subject identity", { ...audience, subject: "other-subject" }],
    ["instance handle", { ...audience, instance: "other-instance" }],
    ["client identity", { ...audience, kind: "client", client: "other-client" }],
    ["token kind", { ...audience, kind: "owner" }],
  ] as const;
  const results: AssertionOutcome[] = [];
  for (const [dimension, foreign] of challenges) {
    // biome-ignore lint/performance/noAwaitInLoops: each probe replaces evidence on the same record.
    const result = await refuses(session, `wrong ${dimension}`, () =>
      session.attest(id, { id: "caller" }, { audience: foreign })
    );
    results.push(result);
  }
  results.push(
    await refuses(session, "wrong record key", () =>
      session.attest(id, { id: "record-key" }, { recordId: "another-record-key" })
    )
  );
  return results;
}

async function changedClaims(session: Session) {
  const id = session.records.probe;
  const altered = (
    name: string,
    edit: (item: EvidenceProfileSubmission<unknown>["item"]) => Partial<EvidenceProfileSubmission<unknown>["item"]>
  ) => {
    const original = session.attest(id, { id: name });
    return { ...original, item: { ...original.item, ...edit(original.item) } };
  };
  const otherType = Object.keys(session.profile.types).find((type) => type !== session.profile.clientType);
  return [
    otherType === undefined
      ? {
          outcome: "not-run" as const,
          reason: reason.fixture(
            "second-implemented-type-isolate-type",
            "A second implemented type to isolate type authentication from unsupported-type rejection"
          ),
        }
      : await refuses(session, "substituted implemented type", () => altered("type", () => ({ type: otherType }))),
    await refuses(session, "substituted attester identity", () =>
      altered("identity", ({ attester }) => ({ attester: { ...attester, id: "other" } }))
    ),
    await refuses(session, "substituted attester role", () =>
      altered("role", ({ attester }) => ({ attester: { ...attester, role: "collector" } }))
    ),
    await refuses(
      session,
      "substituted equal-valued field pointer",
      () => altered("pointer", () => ({ covers: ["/body"] })),
      "title,body"
    ),
  ];
}
