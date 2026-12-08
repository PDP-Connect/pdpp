// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type { EvidenceProfileFixture, EvidenceProfileSubmission } from "../harness/evidence-profile-fixture.ts";
import { EVIDENCE_PROFILE_V1 } from "../harness/evidence-profile-fixture.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { CoreContractUnavailable } from "../harness/http.ts";
import { IncompleteExchange } from "../harness/incomplete-exchange.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { createProfileAttester } from "./profile-evidence-attester.ts";
import { profileEvidenceVerifier } from "./profile-evidence-verifier.ts";
import {
  dataOf,
  defineCase,
  input,
  instanceQuery,
  joinOutcomes,
  Observation,
  object,
  rows,
} from "./resource-family-kit.ts";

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
const itemOf = (record: Json, id: string) => evidenceOf(record).find((item) => item.id === id) ?? {};

async function prepared(fixture: EvidenceProfileFixture, family: ResourcesFamily) {
  const attester = createProfileAttester();
  const verify = await profileEvidenceVerifier(attester.publicKey, fixture.mappingPublicKey).catch(() => undefined);
  const check = input(verify, "An independently readable Ed25519 mapping key for the pinned evidence profile");
  if (!(await fixture.registerAttester(attester.publicKey))) {
    throw new MissingFamilyInput("The target's acknowledged registration of the independent source attester");
  }
  const { records, stream, client, clientWithBody, owner } = fixture;
  const base = `/streams/${encodeURIComponent(stream)}/records`;

  return {
    client,
    clientWithBody,
    owner,
    records,
    attest(
      id: string,
      item: Parameters<typeof attester.attest>[0]["item"],
      options: Partial<Omit<Parameters<typeof attester.attest>[0], "stream" | "id" | "item">> = {}
    ) {
      return attester.attest({ stream, id, audience: client.audience, item, value: visible, ...options });
    },
    async submit(id: string, items: readonly EvidenceProfileSubmission[]) {
      if (!(await fixture.submitEvidence(id, items))) {
        throw new MissingFamilyInput("The target's profile producer acknowledgement for the submitted evidence batch");
      }
    },
    async write(id: string, body: string, title = visible) {
      if (!(await fixture.writeRecord(id, { title, body }))) {
        throw new MissingFamilyInput("The target's producer acknowledgement for the synthetic record write");
      }
    },
    async remove(id: string) {
      if (!(await fixture.writeRecord(id, null))) {
        throw new MissingFamilyInput("The target's producer acknowledgement for the synthetic record deletion");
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
        throw new MissingFamilyInput("An ordinary decoded detail read of the authorized synthetic record");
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
        throw new MissingFamilyInput(
          "A decoded completed changes_since read with a checkpoint, for the synthetic profile stream"
        );
      }
      return {
        reply,
        checkpoint,
        records: dataOf(reply).filter((row) => row.stream === stream && row.instance_id === client.audience.instance),
      };
    },
    verify: (row: Json, id: string, source: Json, mapping: Json, reader = client) =>
      check(row, reader.audience, stream, id, source, mapping),
  };
}

type Session = Awaited<ReturnType<typeof prepared>>;

async function observe(label: string, run: (seen: Observation) => Promise<void>): Promise<AssertionOutcome> {
  const seen = new Observation(label, true);
  try {
    await run(seen);
    return seen.outcome();
  } catch (error) {
    if (error instanceof MissingFamilyInput || error instanceof IncompleteExchange) {
      seen.unresolved(error.message);
    } else if (error instanceof CoreContractUnavailable) {
      seen.unresolved("Core HTTP 0.1 confirmation for the evidence profile read");
    } else {
      throw error;
    }
    return seen.outcome();
  }
}

async function verifiedControl(session: Session, row: Json, id: string, item: string, reader = session.client) {
  const checks = await session.verify(row, id, itemOf(row, item), itemOf(row, `map-${item}`), reader);
  return checks.source && checks.reference && checks.identifier;
}

function mappingChecks(session: Session) {
  const reference = new Observation("Composed mapping authenticates the entire referenced item", true);
  const identifier = new Observation("Composed mapping authenticates the attester record identifier", true);
  const run = async () => {
    const id = session.records.probe;
    await session.submit(id, [session.attest(id, { id: "binding" })]);
    const { reply, row } = await session.detail(reference, id);
    identifier.adopt(reference, reply);
    const source = itemOf(row, "binding");
    const mapping = itemOf(row, "map-binding");
    const original = await session.verify(row, id, source, mapping);
    if (!(original.source && Object.hasOwn(mapping, "proof"))) {
      const missing = "A served composed chain with a verified source claim and a mapping item";
      reference.unresolved(missing);
      identifier.unresolved(missing);
      return;
    }

    // The replacement still has the same id, audience, pointers and value. Its own proof verifies.
    const alternate = session.attest(id, { id: "binding" }, { proof: { edition: "replacement" } }).item;
    const substituted = await session.verify(row, id, { ...alternate }, mapping);
    const renamed = await session.verify(row, id, source, {
      ...mapping,
      proof: { ...object(mapping.proof), record: "another-attester-record" },
    });
    reference.expect(
      original.reference &&
        substituted.source &&
        !substituted.reference &&
        substituted.identifier === original.identifier,
      "The mapping named the source item, authenticated it in full and rejected a separately valid substitution.",
      "The mapping did not name and authenticate the complete source item.",
      [reply]
    );
    identifier.expect(
      original.identifier && !renamed.identifierSignature && renamed.reference === original.reference,
      "The mapping authenticated the attester's record identifier and rejected an isolated identifier edit.",
      "The mapping did not authenticate the attester's record identifier.",
      [reply]
    );
  };
  return run()
    .then(() => [reference.outcome(), identifier.outcome()] as const)
    .catch((error: unknown) => {
      if (
        !(
          error instanceof MissingFamilyInput ||
          error instanceof IncompleteExchange ||
          error instanceof CoreContractUnavailable
        )
      ) {
        throw error;
      }
      const missing =
        error instanceof CoreContractUnavailable ? "Core HTTP 0.1 confirmation for the mapping read" : error.message;
      reference.unresolved(missing);
      identifier.unresolved(missing);
      return [reference.outcome(), identifier.outcome()] as const;
    });
}

/** Keep valid evidence beside the challenged item, in the same projection and response. */
function refuses(session: Session, label: string, candidate: EvidenceProfileSubmission, fields = "title") {
  return observe(label, async (seen) => {
    const id = session.records.probe;
    const witness = session.attest(id, { id: "witness" });
    await session.submit(id, [witness, candidate]);
    const reader = fields === "title" ? session.client : session.clientWithBody;
    const { reply, row } = await session.detail(seen, id, reader);
    const data = object(row.data);
    if (data.title !== visible || (fields === "title" ? Object.hasOwn(data, "body") : data.body !== visible)) {
      seen.unresolved("The expected projection of the challenged record");
      return;
    }
    seen.expect(
      evidenceOf(row).every((item) => item.id === "witness" || item.id === "map-witness"),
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
        isDeepStrictEqual(itemOf(row, "shape"), candidate.item),
      "The server added no members or verification flags to evidence items.",
      "The server added a member to an evidence item, including a possible verification flag.",
      [reply]
    );
  });
}

function ownerPolicy(session: Session) {
  return observe("Owner-token support under two implemented evidence types", async (seen) => {
    const id = session.records.probe;
    const clientOnly = session.attest(id, { id: "client-only" });
    const { audience } = session.owner;
    await session.submit(id, [clientOnly]);
    const client = await session.detail(seen, id);
    if (!(await verifiedControl(session, client.row, id, "client-only"))) {
      seen.unresolved("The client-only type verifying on a client read");
      return;
    }
    await session.submit(id, [
      session.attest(id, { id: "owner-capable", type: EVIDENCE_PROFILE_V1.owner }, { audience }),
      session.attest(id, { id: "client-only" }, { audience }),
    ]);
    const owner = await session.detail(seen, id, session.owner);
    seen.expect(
      evidenceOf(owner.row).every(({ type }) => type === EVIDENCE_PROFILE_V1.owner),
      "The owner read omitted the type that only supports client reads.",
      "The owner read delivered a type whose profile does not support owner reads.",
      [client.reply, owner.reply]
    );
    if (!(await verifiedControl(session, owner.row, id, "owner-capable", session.owner))) {
      seen.unresolved("The independent owner-capable type verifying in the same owner response");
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

    await session.submit(probe, [session.attest(probe, { id: "sync" }, { proof: { edition: "renewed" } })]);
    const renewed = await session.detail(seen, probe);
    if (
      object(itemOf(renewed.row, "sync").proof).edition !== "renewed" ||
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

export const PROFILE_EVIDENCE_CASE = {
  ...defineCase("pinned-profile-evidence-production-and-verification", IDS, async (family) => {
    if (!family.openEvidenceProfile) {
      throw new MissingFamilyInput("Target exposes no openEvidenceProfile evidence producer and verifier fixture");
    }
    const fixture = await family.openEvidenceProfile();
    const pinned = createHash("sha256")
      .update(readFileSync(new URL("../../spec/evidence-profile-fixture-v1.md", import.meta.url)))
      .digest("hex");
    if (fixture.profileSha256 !== EVIDENCE_PROFILE_V1.sha256 || pinned !== EVIDENCE_PROFILE_V1.sha256) {
      throw new MissingFamilyInput("The target's implementation of the pinned synthetic evidence profile revision 1");
    }
    const session = await prepared(fixture, family);
    const { probe, sibling } = session.records;

    // Equal visible title/body values isolate the pointer authentication from proof-of-value checks.
    await session.write(probe, visible);
    await session.write(sibling, hiddenBefore);
    await session.submit(sibling, [session.attest(sibling, { id: "sibling" })]);
    const [ref, identifier] = await mappingChecks(session);
    const unsupported = await refuses(
      session,
      "unimplemented type",
      session.attest(probe, {
        id: "unknown",
        type: "urn:pdpp:conformance:unimplemented-evidence",
      })
    );
    const values = await refuses(
      session,
      "incorrect canonical covered value",
      session.attest(
        probe,
        { id: "value" },
        {
          signedValue: "different signed value",
        }
      )
    );
    const claims = joinOutcomes(await changedClaims(session));
    const caller = joinOutcomes(await differentBindings(session));
    const unchecked = await refuses(
      session,
      "unavailable verification key",
      session.attest(
        probe,
        { id: "uncheckable" },
        {
          proof: { key: "unpublished" },
        }
      )
    );
    const dangling = await refuses(
      session,
      "unresolved local reference",
      session.attest(probe, {
        id: "dangling",
        refs: ["missing-local-id"],
      })
    );
    const closedShape = await shape(session);
    const hidden = await hiddenChange(session);
    const projection = await refuses(
      session,
      "proof containing a withheld value",
      session.attest(
        probe,
        { id: "note" },
        {
          proof: { note: hiddenAfter },
        }
      )
    );
    const owner = await ownerPolicy(session);
    const sync = await syncEvidence(session);
    return {
      byRecord: {
        "4.7-8a": ref,
        "4.7-8b": identifier,
        "4.7-28.1": unsupported,
        "4.7-28.2a": values,
        "4.7-28.2b": claims,
        "4.7-28.3": caller,
        "4.7-28.4": joinOutcomes([projection, hidden]),
        "4.7-29a": unchecked,
        "RS-28a": joinOutcomes([unsupported, values, claims, caller, ref, identifier, projection, hidden]),
        "RS-28b": hidden,
        "RS-28c": joinOutcomes([closedShape, dangling, unchecked]),
        "RS-28d": sync,
        "RS-28e": owner,
      },
    };
  }),
  verdict: "per-record",
} as const;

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
    const result = await refuses(
      session,
      `wrong ${dimension}`,
      session.attest(id, { id: "caller" }, { audience: foreign })
    );
    results.push(result);
  }
  results.push(
    await refuses(
      session,
      "wrong record key",
      session.attest(
        id,
        { id: "record-key" },
        {
          proof: { record: "another-record-key" },
        }
      )
    )
  );
  return results;
}

async function changedClaims(session: Session) {
  const id = session.records.probe;
  const altered = (name: string, edit: Partial<EvidenceProfileSubmission["item"]>) => {
    const original = session.attest(id, { id: name });
    return { ...original, item: { ...original.item, ...edit } };
  };
  return [
    await refuses(session, "substituted implemented type", altered("type", { type: EVIDENCE_PROFILE_V1.owner })),
    await refuses(
      session,
      "substituted attester identity",
      altered("identity", { attester: { role: "source", id: "other" } })
    ),
    await refuses(
      session,
      "substituted attester role",
      altered("role", { attester: { role: "collector", id: "source" } })
    ),
    await refuses(
      session,
      "substituted equal-valued field pointer",
      altered("pointer", { covers: ["/body"] }),
      "title,body"
    ),
  ];
}
