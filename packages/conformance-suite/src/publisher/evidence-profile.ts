// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 4.7 tells an evidence profile what its verification procedure must bind and authenticate, and what the profile
// must define. Core defines no machine-readable profile form, so this check takes the profile in the form the suite's
// resource cases already take it (openEvidenceProfile's `profile`): the profile's own attester and its independent
// verifier. It issues items with the attester, then asks the verifier about one changed thing at a time. Every verdict
// rests on a signature the attester made and a result the verifier returned in this run; nothing the profile says
// about itself decides a rule, except the owner-read answer Core asks it to give (4.7-30h), and that answer is
// checked against what the verifier does.

import type {
  EvidenceProfileAudience,
  EvidenceProfileContext,
  EvidenceProfileItem,
  TargetEvidenceProfileFixture,
} from "../harness/evidence-profile-fixture.ts";
import type { Finding } from "./finding.ts";
import { rollUp } from "./finding.ts";

/** The profile as the suite's resource cases take it: its attester, its verifier and the types it defines. */
export type ExecutableEvidenceProfile = TargetEvidenceProfileFixture["profile"];

export const EVIDENCE_PROFILE_RULES = [
  "4.7-5",
  "4.7-6",
  "4.7-7",
  "4.7-34",
  "4.7-30a",
  "4.7-30b",
  "4.7-30c",
  "4.7-30d",
  "4.7-30h",
] as const;

export interface ProcedureInspection {
  readonly actor: "profile-publisher";
  readonly check: string;
  readonly findings: readonly Finding[];
  readonly status: Finding["status"];
}

type Json = Readonly<Record<string, unknown>>;
type Item = Omit<EvidenceProfileItem<unknown>, "proof"> & { readonly proof: unknown };

const STREAM = "reference-notes";
const ISSUER = "https://as.reference.invalid";
const SOURCE = "reference-source";

const clientAudience = (n: string): EvidenceProfileAudience => ({
  issuer: ISSUER,
  kind: "client",
  source: SOURCE,
  subject: `pairwise-subject-${n}`,
  client: `client-${n}`,
  instance: `instance-${n}`,
});

/** The owner context that shares every identifier with `clientAudience("a")` except the token kind. */
const matchingOwner = (audience: EvidenceProfileAudience): EvidenceProfileAudience => ({
  issuer: audience.issuer,
  kind: "owner",
  source: audience.source,
  subject: audience.subject,
  instance: audience.instance,
});

function context(audience: EvidenceProfileAudience, recordId: string, title: string, body: string) {
  return { audience, stream: STREAM, recordId, data: { id: recordId, title, body } } satisfies EvidenceProfileContext;
}

/** A canonical byte form for comparing two issued items; a profile's own encoding is not assumed. */
function bytesOf(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(bytesOf).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const members = value as Json;
    return `{${Object.keys(members)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => `${JSON.stringify(name)}:${bytesOf(members[name])}`)
      .join(",")}}`;
  }
  return value === undefined ? "null" : JSON.stringify(value);
}

/** Every string a client can read in an item, with the member path it sits at. */
function leaves(value: unknown, path = ""): Map<string, string> {
  const found = new Map<string, string>();
  if (typeof value === "string") {
    found.set(value, path);
  } else if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      for (const [leaf, at] of leaves(entry, `${path}/${index}`)) {
        found.set(leaf, at);
      }
    });
  } else if (value !== null && typeof value === "object") {
    for (const [name, entry] of Object.entries(value as Json)) {
      for (const [leaf, at] of leaves(entry, `${path}/${name}`)) {
        found.set(leaf, at);
      }
    }
  }
  return found;
}

type Attester = ReturnType<ExecutableEvidenceProfile["createAttester"]>;

class Probe {
  readonly attester: Attester;
  readonly profile: ExecutableEvidenceProfile;

  constructor(profile: ExecutableEvidenceProfile) {
    this.profile = profile;
    this.attester = profile.createAttester();
  }

  issue(at: EvidenceProfileContext, claims: Partial<Omit<Item, "proof">> = {}): Item | undefined {
    const item = {
      id: "item-1",
      type: this.profile.clientType,
      attester: this.attester.attester ?? { role: "source", id: "source" },
      covers: ["/title"],
      ...claims,
    };
    const proof = this.attester.sign(structuredClone({ ...at, item }));
    return proof === undefined ? undefined : { ...item, proof };
  }

  /** true or false from the verifier; undefined when it threw, which decides nothing. */
  async verifies(at: EvidenceProfileContext, item: Item): Promise<boolean | undefined> {
    try {
      const result = await this.profile.verifier.verify(
        structuredClone({ ...at, item: item as unknown as Json, sourcePublicKey: this.attester.publicKey })
      );
      return result.source === true;
    } catch {
      return undefined;
    }
  }
}

const pass = (rule: string, reason: string): Finding => ({ rule, status: "pass", reason });
const fail = (rule: string, reason: string): Finding => ({ rule, status: "fail", reason });
const incomplete = (rule: string, reason: string): Finding => ({ rule, status: "incomplete", reason });

/** Each named variant must be refused. Accepted ones fail the rule; a verifier that threw leaves it incomplete. */
async function refusesAll(
  rule: string,
  probe: Probe,
  item: Item,
  variants: readonly (readonly [string, EvidenceProfileContext, Item?])[]
): Promise<Finding> {
  const accepted: string[] = [];
  const unanswered: string[] = [];
  for (const [name, at, edited] of variants) {
    const verdict = await probe.verifies(at, edited ?? item);
    if (verdict === true) {
      accepted.push(name);
    } else if (verdict === undefined) {
      unanswered.push(name);
    }
  }
  if (accepted.length) {
    return fail(rule, `verifier-accepted: ${accepted.join(", ")}`);
  }
  return unanswered.length
    ? incomplete(rule, `verifier-gave-no-answer: ${unanswered.join(", ")}`)
    : pass(rule, `verifier-refused-every-variant: ${variants.map(([name]) => name).join(", ")}`);
}

function withAudience(at: EvidenceProfileContext, change: Partial<Record<string, string>>): EvidenceProfileContext {
  return { ...at, audience: { ...at.audience, ...change } as EvidenceProfileAudience };
}

function binding(probe: Probe, at: EvidenceProfileContext, item: Item): Promise<Finding> {
  const otherKey = "row-other";
  return refusesAll("4.7-5", probe, item, [
    ["issuer", withAudience(at, { issuer: "https://other-as.reference.invalid" })],
    ["source", withAudience(at, { source: "other-source" })],
    ["subject", withAudience(at, { subject: "other-pairwise-subject" })],
    ["client", withAudience(at, { client: "other-client" })],
    ["instance", withAudience(at, { instance: "other-instance" })],
    ["stream", { ...at, stream: "other-notes" }],
    ["record key", { ...at, recordId: otherKey, data: { ...at.data, id: otherKey } }],
  ]);
}

async function tokenKind(probe: Probe, at: EvidenceProfileContext, item: Item): Promise<Finding> {
  const owner = { ...at, audience: matchingOwner(at.audience) };
  const variants: [string, EvidenceProfileContext, Item?][] = [["client item read in owner context", owner]];
  const { ownerType } = probe.profile;
  if (ownerType !== undefined) {
    const ownerItem = probe.issue(owner, { type: ownerType });
    if (!ownerItem || (await probe.verifies(owner, ownerItem)) !== true) {
      return incomplete("4.7-6", "owner-context-control-item-does-not-verify");
    }
    variants.push(["owner item read in client context", at, ownerItem]);
  }
  return refusesAll("4.7-6", probe, item, variants);
}

function namespaces(probe: Probe, at: EvidenceProfileContext, item: Item): Promise<Finding> {
  const { audience } = at;
  if (audience.kind !== "client") {
    return Promise.resolve(incomplete("4.7-7", "client-context-required"));
  }
  // The same identifier strings, each moved into another identifier's namespace.
  return refusesAll("4.7-7", probe, item, [
    ["source and subject swapped", withAudience(at, { source: audience.subject, subject: audience.source })],
    ["client and instance swapped", withAudience(at, { client: audience.instance, instance: audience.client })],
    ["issuer and source swapped", withAudience(at, { issuer: audience.source, source: audience.issuer })],
  ]);
}

function itemClaims(probe: Probe, at: EvidenceProfileContext, item: Item): Promise<Finding> {
  const otherType = Object.keys(probe.profile.types).find((type) => type !== item.type) ?? "urn:example:other-type";
  const sameValueElsewhere = { ...at, data: { ...at.data, body: at.data.title } };
  const attester = item.attester as { readonly role: string; readonly id: string };
  return refusesAll("4.7-34", probe, item, [
    ["type", at, { ...item, type: otherType }],
    ["attester identity", at, { ...item, attester: { ...attester, id: `${attester.id}-other` } }],
    ["attester role", at, { ...item, attester: { ...attester, role: "collector" } }],
    ["covers pointer (same value)", sameValueElsewhere, { ...item, covers: ["/body"] }],
    ["covered value", { ...at, data: { ...at.data, title: `${at.data.title}~` } }],
  ]);
}

async function canonicalForm(probe: Probe, at: EvidenceProfileContext, item: Item): Promise<Finding> {
  const { id, title, body } = at.data;
  const reordered = { ...at, data: { body, title, id } };
  const extra = { ...at, data: { ...at.data, unrelated: "an uncovered member" } };
  const kept = [await probe.verifies(reordered, item), await probe.verifies(extra, item)];
  const changed = await probe.verifies({ ...at, data: { ...at.data, title: `${title}~` } }, item);
  if (kept.includes(undefined) || changed === undefined) {
    return incomplete("4.7-30a", "verifier-gave-no-answer");
  }
  if (kept.includes(false)) {
    return fail("4.7-30a", "verification-depends-on-member-order-or-uncovered-members");
  }
  return changed
    ? fail("4.7-30a", "a-changed-covered-value-still-verifies")
    : pass("4.7-30a", "verification-depends-only-on-the-canonical-covered-values");
}

/** Whether the attester repeats itself for the same inputs; a randomized profile leaves the reuse rules unobservable. */
function reproducible(probe: Probe, at: EvidenceProfileContext): boolean | undefined {
  const [first, second] = [probe.issue(at), probe.issue(at)];
  return first && second ? bytesOf(first) === bytesOf(second) : undefined;
}

function reuse(profile: ExecutableEvidenceProfile, at: EvidenceProfileContext): Finding {
  const probe = new Probe(profile);
  const repeat = reproducible(probe, at);
  if (repeat !== true) {
    return incomplete("4.7-30b", repeat === false ? "items-are-not-reproducible" : "attester-issued-no-item");
  }
  const first = probe.issue(at);
  const hiddenChanged = probe.issue({ ...at, data: { ...at.data, body: `${at.data.body} (edited)` } });
  const coveredChanged = probe.issue({ ...at, data: { ...at.data, title: `${at.data.title}~` } });
  if (!(first && hiddenChanged && coveredChanged)) {
    return incomplete("4.7-30b", "attester-issued-no-item");
  }
  if (bytesOf(first) !== bytesOf(hiddenChanged)) {
    return fail("4.7-30b", "item-changes-when-only-a-hidden-value-changes");
  }
  return bytesOf(first) === bytesOf(coveredChanged)
    ? fail("4.7-30b", "item-not-replaced-when-a-covered-value-changes")
    : pass("4.7-30b", "item-reused-while-covered-values-and-binding-hold-and-replaced-when-they-change");
}

function sharedStructure(profile: ExecutableEvidenceProfile, at: EvidenceProfileContext): Finding {
  const probe = new Probe(profile);
  const repeat = reproducible(probe, at);
  if (repeat !== true) {
    return incomplete("4.7-30c", repeat === false ? "items-are-not-reproducible" : "attester-issued-no-item");
  }
  const before = probe.issue(at);
  probe.issue(context(at.audience, "row-sibling", "a sibling record", "hidden sibling body"));
  const after = probe.issue(at);
  if (!(before && after)) {
    return incomplete("4.7-30c", "attester-issued-no-item");
  }
  return bytesOf(before) === bytesOf(after)
    ? pass("4.7-30c", "an-item-stays-the-same-when-another-record-is-attested")
    : fail("4.7-30c", "an-item-changes-when-another-record-is-attested");
}

/**
 * Items for the same record, served to two clients with pairwise subjects, must share nothing a client could link by
 * beyond the served data. A value is a profile constant when the same profile puts it in an item for another owner's
 * record too.
 */
function linking(profile: ExecutableEvidenceProfile): Finding {
  const probe = new Probe(profile);
  const record = (audience: EvidenceProfileAudience, owner: string, id: string) =>
    context(audience, id, `title of ${id}`, `hidden body of ${owner}`);
  const forA = record(clientAudience("a"), "owner-1", "row-1");
  const forB = record(clientAudience("b"), "owner-1", "row-1");
  const otherOwner = record(clientAudience("a"), "owner-2", "row-2");
  const items = [probe.issue(forA), probe.issue(forB), probe.issue(otherOwner)];
  const [a, b, other] = items;
  if (!(a && b && other)) {
    return incomplete("4.7-30d", "attester-issued-no-item");
  }
  const constants = leaves(other);
  const served = new Set([forA.data.id, forA.data.title]);
  const shared = [...leaves(a)]
    .filter(([value]) => leaves(b).has(value) && !constants.has(value) && !served.has(value))
    .map(([, at]) => at);
  return shared.length
    ? fail("4.7-30d", `items-for-two-clients-share-unserved-values-at: ${shared.join(", ")}`)
    : pass("4.7-30d", "items-for-two-clients-share-only-served-values-and-profile-constants");
}

async function ownerReads(probe: Probe, at: EvidenceProfileContext): Promise<Finding> {
  const { types, clientType } = probe.profile;
  const undeclared = Object.entries(types)
    .filter(([, entry]) => typeof entry?.ownerReads !== "boolean")
    .map(([type]) => type);
  if (!Object.hasOwn(types, clientType)) {
    undeclared.push(clientType);
  }
  if (undeclared.length) {
    return fail("4.7-30h", `no-owner-read-answer-for: ${undeclared.join(", ")}`);
  }
  const owner = { ...at, audience: matchingOwner(at.audience) };
  const refused: string[] = [];
  const contradicted: string[] = [];
  const unanswered: string[] = [];
  for (const [type, { ownerReads: supported }] of Object.entries(types)) {
    // Each answer is held to what the verifier does: a yes needs an owner item that verifies, a no needs none to.
    // An item that was never issued is a refusal; a verifier that threw gave no answer, which decides nothing.
    const item = probe.issue(owner, { type });
    const answered = item ? await probe.verifies(owner, item) : false;
    if (answered === undefined) {
      unanswered.push(type);
      continue;
    }
    const verifies = answered === true;
    if (supported && !verifies) {
      refused.push(type);
    }
    if (!supported && verifies) {
      contradicted.push(type);
    }
  }
  if (refused.length) {
    return fail("4.7-30h", `claims-owner-reads-but-no-owner-item-verifies: ${refused.join(", ")}`);
  }
  if (contradicted.length) {
    return fail("4.7-30h", `claims-no-owner-reads-but-an-owner-item-verifies: ${contradicted.join(", ")}`);
  }
  return unanswered.length
    ? incomplete("4.7-30h", `verifier-gave-no-answer-for-an-owner-item: ${unanswered.join(", ")}`)
    : pass("4.7-30h", "every-type-answers-owner-reads-and-each-answer-matches-what-an-owner-read-does");
}

/** Run every evidence-profile rule against one executable profile. */
export async function inspectEvidenceProfile(profile: ExecutableEvidenceProfile): Promise<ProcedureInspection> {
  const probe = new Probe(profile);
  const at = context(clientAudience("a"), "row-1", "a covered title", "a hidden body");
  const item = probe.issue(at);
  let findings: Finding[];
  if (!item || (await probe.verifies(at, item)) !== true) {
    // Without a genuine item that verifies, a refusal shows nothing.
    findings = EVIDENCE_PROFILE_RULES.map((rule) => incomplete(rule, "genuine-control-item-does-not-verify"));
  } else {
    findings = [
      await binding(probe, at, item),
      await tokenKind(probe, at, item),
      await namespaces(probe, at, item),
      await itemClaims(probe, at, item),
      await canonicalForm(probe, at, item),
      reuse(profile, at),
      sharedStructure(profile, at),
      linking(profile),
      await ownerReads(probe, at),
    ];
  }
  return { actor: "profile-publisher", check: "evidence-profile-procedure", findings, status: rollUp(findings) };
}
