// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { KeyObject } from "node:crypto";
import { createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import type {
  EvidenceProfileAudience,
  EvidenceProfileFixture,
  EvidenceProfileItem,
  EvidenceProfileReader,
  EvidenceProfileSubmission,
} from "../evidence-profile-fixture.ts";
import { EVIDENCE_PROFILE_V1 } from "../evidence-profile-fixture.ts";
import { request } from "../http.ts";
import { compareCodePoints } from "../record-order.ts";
import type { Exchange, Reply } from "./resources-faults.ts";
import { jsonReply, parsed } from "./resources-faults.ts";

export type EvidenceProfileFault =
  | "mapping-ignores-reference"
  | "mapping-ignores-identifier"
  | "serves-unknown-type"
  | "skips-value-check"
  | "skips-type-claim"
  | "skips-identity-claim"
  | "skips-role-claim"
  | "skips-pointer-claim"
  | "skips-caller-binding"
  | "serves-hidden-note"
  | "forwards-uncheckable-item"
  | "selects-evidence-by-hidden-data"
  | "adds-item-member"
  | "leaves-dangling-ref"
  | "marks-item-verified"
  | "marks-item-unverified"
  | "attaches-tombstone-evidence"
  | "syncs-evidence-only-change"
  | "serves-client-type-to-owner";

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

function canonical(tuple: readonly unknown[]): Buffer {
  return Buffer.from(
    JSON.stringify(tuple, (_key, value: unknown) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const members = object(value);
        return Object.fromEntries(
          Object.keys(members)
            .sort(compareCodePoints)
            .map((key) => [key, members[key]])
        );
      }
      return value;
    })
  );
}

function binding(audience: EvidenceProfileAudience, stream: string, key: string) {
  const { issuer, kind, source, subject, instance } = audience;
  return [issuer, kind, source, subject, kind === "client" ? audience.client : null, instance, stream, key];
}

interface Session {
  attester?: KeyObject;
  readonly checkpoints: Map<string, ReadonlyMap<string, readonly EvidenceProfileSubmission[]>>;
  readonly client: EvidenceProfileReader;
  readonly clientWithBody: EvidenceProfileReader;
  readonly keys: ReturnType<typeof generateMappingKey>;
  readonly owner: EvidenceProfileReader;
  readonly records: EvidenceProfileFixture["records"];
  readonly staged: Map<string, readonly EvidenceProfileSubmission[]>;
  readonly stream: string;
}

const generateMappingKey = () => generateKeyPairSync("ed25519");

function itemClaims(
  item: EvidenceProfileSubmission["item"],
  audience: readonly unknown[],
  covered: readonly unknown[],
  fault?: EvidenceProfileFault
) {
  const { id, proof, refs, type, attester, covers } = item;
  const signedIdentity =
    fault === "skips-identity-claim" && id === "identity" ? { ...attester, id: "source" } : attester;
  const signedAttester =
    fault === "skips-role-claim" && id === "role" ? { ...signedIdentity, role: "source" } : signedIdentity;
  return [
    "claims",
    audience,
    id,
    fault === "skips-type-claim" && id === "type" ? EVIDENCE_PROFILE_V1.client : type,
    signedAttester,
    fault === "skips-pointer-claim" && id === "pointer" ? ["/title"] : covers,
    refs ?? [],
    proof.key,
    proof.record,
    proof.edition,
    proof.note ?? null,
    covered,
  ];
}

function authenticate(
  { item, audience }: EvidenceProfileSubmission,
  session: Session,
  reader: EvidenceProfileReader,
  row: Json,
  fault?: EvidenceProfileFault
): boolean {
  const { type, covers, proof } = item;
  const { owner, client } = EVIDENCE_PROFILE_V1;
  if (type !== owner && type !== client && fault !== "serves-unknown-type") {
    return false;
  }
  if (reader.audience.kind === "owner" && type !== owner && fault !== "serves-client-type-to-owner") {
    return false;
  }
  const data = object(row.data);
  const values = covers.map((pointer) => data[pointer.slice(1)]);
  if (
    values.length === 0 ||
    !covers.every((pointer) => pointer === "/title" || pointer === "/body") ||
    !values.every((value) => typeof value === "string") ||
    (proof.note !== undefined && !values.includes(proof.note) && fault !== "serves-hidden-note")
  ) {
    return false;
  }
  const key = String(row.id);
  const signed = binding(audience, session.stream, proof.record);
  if (
    JSON.stringify(signed) !== JSON.stringify(binding(reader.audience, session.stream, key)) &&
    fault !== "skips-caller-binding"
  ) {
    return false;
  }
  if (proof.key !== "attester" || !session.attester) {
    return fault === "forwards-uncheckable-item";
  }
  return (
    (fault === "skips-value-check" ||
      verify(null, canonical(["values", signed, values]), session.attester, Buffer.from(proof.values, "base64url"))) &&
    verify(
      null,
      canonical(itemClaims(item, signed, values, fault)),
      session.attester,
      Buffer.from(proof.claims, "base64url")
    )
  );
}

function mapping(
  session: Session,
  reader: EvidenceProfileReader,
  source: EvidenceProfileSubmission["item"],
  id: string,
  fault?: EvidenceProfileFault
): EvidenceProfileItem {
  const item = {
    id: `map-${source.id}`,
    type: source.type,
    attester: { role: "resource_server", id: "mapper" },
    covers: source.covers,
    refs: [source.id],
  };
  const context = binding(reader.audience, session.stream, id);
  const envelope = [item.id, item.type, item.attester, item.covers, item.refs];
  const signed = (payload: readonly unknown[]) =>
    sign(null, canonical(payload), session.keys.privateKey).toString("base64url");
  return {
    ...item,
    proof: {
      record: source.proof.record,
      reference: signed([
        "reference",
        context,
        envelope,
        fault === "mapping-ignores-reference" && source.id === "binding" ? source.id : source,
      ]),
      identifier: signed([
        "identifier",
        context,
        envelope,
        fault === "mapping-ignores-identifier" && source.id === "binding" ? null : source.proof.record,
      ]),
    },
  };
}

/** Evidence admission and delivery belong to the RS. The suite never calls these checks. */
interface ProfileRead {
  readonly current: (query: URLSearchParams) => Promise<Reply>;
  readonly exchange: Exchange;
  readonly hidden: (id: string) => unknown;
  readonly owner: boolean;
  readonly reply: Reply;
  readonly token: string | undefined;
}

async function evidenceSyncMutant(input: ProfileRead, session: Session, body: Json, rows: Json[]) {
  const since = input.exchange.query.get("changes_since");
  const prior = since && session.checkpoints.get(since);
  if (typeof body.next_changes_since === "string") {
    session.checkpoints.set(body.next_changes_since, new Map(session.staged));
  }
  const changed = prior ? [...session.staged].filter(([id, batch]) => prior.get(id) !== batch).map(([id]) => id) : [];
  if (!changed.length) {
    return rows;
  }
  const query = new URLSearchParams(input.exchange.query);
  query.delete("changes_since");
  const current = parsed(await input.current(query)).data;
  if (!Array.isArray(current)) {
    return rows;
  }
  const returned = new Set(rows.map(({ id }) => id));
  // The mutant adds a row from a normal, scoped projection. Only the
  // evidence revision made it eligible, which the continued sync must reject.
  return [...rows, ...current.map(object).filter(({ id }) => changed.includes(String(id)) && !returned.has(id))];
}

function readerFor(session: Session, token: string, owner: boolean) {
  const readers = owner ? [session.owner] : [session.client, session.clientWithBody];
  return readers.find((reader) => reader.token === token);
}

export function evidenceProfileFront(fault?: EvidenceProfileFault) {
  const sessions = new Map<string, Session>();

  function decorate(row: Json, session: Session, reader: EvidenceProfileReader, hidden: unknown) {
    const id = String(row.id);
    const staged = session.staged.get(id);
    if (!staged || row.instance_id !== reader.audience.instance || row.stream !== session.stream) {
      return row;
    }
    if (row.deleted === true) {
      return fault === "attaches-tombstone-evidence" && staged.length ? { ...row, evidence: [staged[0]?.item] } : row;
    }
    if (
      fault === "selects-evidence-by-hidden-data" &&
      staged.some(({ item }) => item.id === "hidden") &&
      hidden === "hidden after"
    ) {
      return row;
    }
    const candidates = staged.filter((candidate) => authenticate(candidate, session, reader, row, fault));
    const ids = new Set(candidates.map(({ item }) => item.id));
    // Revision 1 permits references only to other delivered items from this batch.
    let deliverable = candidates;
    if (fault !== "leaves-dangling-ref") {
      let prior: number;
      do {
        prior = deliverable.length;
        deliverable = deliverable.filter(({ item }) => {
          const resolved = item.refs?.every((ref) => ref !== item.id && ids.has(ref)) ?? true;
          if (!resolved) {
            ids.delete(item.id);
          }
          return resolved;
        });
      } while (deliverable.length !== prior);
    }
    const evidence = deliverable.flatMap(({ item }) => [
      fault === "adds-item-member" && item.id === "shape" ? { ...item, diagnostic: true } : item,
      {
        ...mapping(session, reader, item, id, fault),
        ...(fault === "marks-item-verified" && item.id === "shape" && { verified: true }),
        ...(fault === "marks-item-unverified" && item.id === "shape" && { unverified: true }),
      },
    ]);
    return evidence.length ? { ...row, evidence } : row;
  }

  return {
    open(input: {
      readonly base: string;
      readonly stream: string;
      readonly client: EvidenceProfileReader;
      readonly owner: EvidenceProfileReader;
      readonly clientWithBody: EvidenceProfileReader;
      readonly writeRecord: EvidenceProfileFixture["writeRecord"];
    }): EvidenceProfileFixture {
      const lease = randomUUID();
      const records = { probe: `evidence-${lease}-probe`, sibling: `evidence-${lease}-sibling` };
      const keys = generateMappingKey();
      sessions.set(lease, { ...input, records, keys, staged: new Map(), checkpoints: new Map() });

      async function publish(action: string, payload: Json) {
        const reply = await request(input.base, `/v1/evidence-fixtures/${lease}/${action}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          token: input.owner.token,
          body: JSON.stringify(payload),
        });
        return reply.status === 200 && object(reply.json).received === true;
      }

      return {
        profileSha256: EVIDENCE_PROFILE_V1.sha256,
        stream: input.stream,
        client: input.client,
        clientWithBody: input.clientWithBody,
        owner: input.owner,
        records,
        mappingPublicKey: keys.publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
        registerAttester: (publicKey) => publish("attester", { publicKey }),
        writeRecord: input.writeRecord,
        submitEvidence: (id, items) => publish("items", { id, items }),
      };
    },

    receive(exchange: Exchange, bearer: string | undefined): Reply | undefined {
      if (exchange.method !== "POST" || !exchange.path.startsWith("/v1/evidence-fixtures/")) {
        return undefined;
      }
      const [, , , lease, action] = exchange.path.split("/");
      const session = sessions.get(lease ?? "");
      if (!session || bearer !== session.owner.token) {
        return jsonReply(401, { error: "owner_authentication_required" });
      }
      try {
        const body = object(JSON.parse(exchange.body?.toString("utf8") ?? ""));
        if (action === "attester" && !session.attester && typeof body.publicKey === "string") {
          const key = createPublicKey({ key: Buffer.from(body.publicKey, "base64url"), format: "der", type: "spki" });
          if (key.asymmetricKeyType === "ed25519") {
            session.attester = key;
            return jsonReply(200, { received: true });
          }
        }
        if (
          action === "items" &&
          (body.id === session.records.probe || body.id === session.records.sibling) &&
          Array.isArray(body.items)
        ) {
          // The producer's opaque proofs are staged, then checked against each actual read.
          session.staged.set(body.id, body.items as EvidenceProfileSubmission[]);
          return jsonReply(200, { received: true });
        }
      } catch {
        return jsonReply(400, { received: false });
      }
      return jsonReply(400, { received: false });
    },

    async serve(input: ProfileRead): Promise<Reply> {
      const { exchange, token, owner, reply } = input;
      if (!(sessions.size && token) || exchange.method !== "GET" || reply.status !== 200) {
        return reply;
      }
      const applicable = [...sessions.values()].flatMap((session) => {
        const path = `/v1/streams/${encodeURIComponent(session.stream)}/records`;
        const reader = readerFor(session, token, owner);
        return reader && (exchange.path === path || exchange.path.startsWith(`${path}/`)) ? [{ session, reader }] : [];
      });
      if (!applicable.length) {
        return reply;
      }
      const attach = (row: Json) => {
        const match = applicable.find(
          ({ session: { records } }) => row.id === records.probe || row.id === records.sibling
        );
        const hidden = fault === "selects-evidence-by-hidden-data" ? input.hidden(String(row.id)) : undefined;
        return match ? decorate(row, match.session, match.reader, hidden) : row;
      };
      const body = parsed(reply);
      if (body.object === "record") {
        const decorated = attach(body);
        return decorated === body ? reply : jsonReply(200, decorated, reply.headers);
      }
      if (!Array.isArray(body.data)) {
        return reply;
      }
      const data = body.data.map(object);
      const sync = applicable.find(({ session }) => session.client.token === token);
      const selected =
        fault === "syncs-evidence-only-change" && sync
          ? await evidenceSyncMutant(input, sync.session, body, data)
          : data;
      const decorated = selected.map(attach);
      return selected === data && decorated.every((row, index) => row === data[index])
        ? reply
        : jsonReply(200, { ...body, data: decorated }, reply.headers);
    },
  };
}
