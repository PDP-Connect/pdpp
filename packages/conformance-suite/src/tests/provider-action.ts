// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual as equal } from "node:util";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision, request } from "../harness/http.ts";
import type {
  OpenProviderAction,
  ProviderActionFixture,
  StampPermissions,
  StampResult,
} from "../harness/provider-action.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { arrange, fail, inconclusive, notRun, pass } from "../harness/runner.ts";
import { reason } from "../report/verdict.ts";

const DENIED = { status: "denied" };
const MISSING = "Requires a disposable provider-action binding with independent permission, row and effect evidence.";

async function prepared(open: OpenProviderAction, rights: StampPermissions) {
  const fixture = await open(rights);
  if (!(fixture && equal(fixture.permissions, rights))) {
    return null;
  }
  const { title, privateNote } = fixture.row;
  const journal = await arrange("initial stamp journal", () => fixture.journal());
  if (!(title && privateNote) || title === privateNote || journal.length) {
    return null;
  }
  const legacy = await arrange("broad provider read control", () => fixture.readProvider());
  return equal(legacy, fixture.row) ? fixture : null;
}

function providerCase(
  slug: string,
  assertion: string,
  check: (open: OpenProviderAction) => Promise<CaseVerdict>,
  kind: "protocol-visible" | "adapter-observed" = "adapter-observed"
): ConformanceCase {
  return {
    caseId: `RS-27/${slug}`,
    requirementId: "RS-27",
    assertion,
    observation: { kind },
    async run({ adapter }) {
      const open = adapter.openProviderAction?.bind(adapter);
      return open ? await check(open) : notRun(reason.control("openProviderAction", MISSING));
    },
  };
}

/** Every string a decoded body holds, member values and nested ones. */
function textsOf(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(textsOf);
  }
  return typeof value === "object" && value !== null ? Object.values(value).flatMap(textsOf) : [];
}

/** A body discloses the existing row when any value in it holds the title or the private note, whole or in part. */
const discloses = (body: unknown, row: ProviderActionFixture["row"]) =>
  textsOf(body).some((text) => text.includes(row.title) || text.includes(row.privateNote));

async function exercise(fixture: ProviderActionFixture, result: StampResult) {
  const journal = () => arrange("independent stamp journal", () => fixture.journal());
  const offset = (await journal()).length;
  const body = await fixture.stamp(result);
  const events = (await journal()).slice(offset);
  const ids = events.flatMap((event) => (event.kind === "append" ? [event.operationId] : []));
  const id = ids.length === 1 && ids[0] ? ids[0] : undefined;
  return { body, id, ids, events, receipt: { status: "stamped", operation_id: id } };
}

const MISSING_EXCHANGE =
  "Ordinary provider-action and governed read paths for one caller, with the independently approved rights and the existing row.";

type Wire = NonNullable<ProviderActionFixture["exchange"]>;

interface LiveCaller {
  readonly fixture: ProviderActionFixture;
  /** A GET the suite sends to one of the provider's paths, with the caller's token unless another is named. */
  readonly get: (url: string, token?: string) => Promise<PdppResponse>;
  /** A stamp the suite sends to the provider's action path. */
  readonly stamp: (result: "receipt" | "record" | "title-length") => Promise<PdppResponse>;
  readonly wire: Wire;
}

const served = (reply: PdppResponse) => reply.status >= 200 && reply.status < 300;
const refused = (reply: PdppResponse) => reply.status >= 400 && reply.status < 500 && !isNonDecision(reply.status);
const undecided = (reply: PdppResponse) => !(served(reply) || refused(reply));
const holds = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * Open a caller with the stated rights and give the suite the ordinary provider paths. Everything a case judges is
 * a reply to a request the suite sends to those paths in this run; the fixture's row only names what to look for.
 */
async function openCaller(open: OpenProviderAction, rights: StampPermissions): Promise<LiveCaller | null> {
  const fixture = await open(rights);
  const wire = fixture?.exchange;
  if (!(fixture && wire && equal(fixture.permissions, rights))) {
    return null;
  }
  const { title, privateNote } = fixture.row;
  const { grantedFields } = wire;
  const frozen = rights.data ? Array.isArray(grantedFields) && grantedFields.includes("title") : grantedFields === null;
  if (!(title && privateNote && title !== privateNote && frozen)) {
    return null;
  }
  const base = new URL(wire.stampUrl).origin;
  return {
    fixture,
    wire,
    get: (url, token = wire.token) => request(base, url, { token }),
    stamp: (result) =>
      request(base, wire.stampUrl, {
        method: "POST",
        token: wire.token,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ result }),
      }),
  };
}

/** The broad provider read returned both existing fields of the row: the data a receipt must not reveal. */
const holdsRow = (reply: PdppResponse, row: ProviderActionFixture["row"]) =>
  served(reply) && textsOf(reply.json).includes(row.title) && textsOf(reply.json).includes(row.privateNote);

/** The governed read must honor the independently approved grant: the granted title and nothing else, or a refusal. */
function judgeGovernedRead(caller: LiveCaller, reply: PdppResponse, when: string): CaseVerdict | undefined {
  const { row } = caller.fixture;
  const granted = caller.wire.grantedFields;
  if (undecided(reply)) {
    return inconclusive(`The governed read ${when} returned status ${reply.status}.`);
  }
  if (!granted) {
    if (served(reply) && discloses(reply.json, row)) {
      return fail(`The governed read ${when} disclosed the row to a caller with no data grant.`, [reply.evidence]);
    }
    return refused(reply)
      ? undefined
      : inconclusive(`The governed read ${when} was neither refused nor a disclosure for a caller with no data grant.`);
  }
  const body = holds(reply.json);
  if (!(served(reply) && body.title === row.title)) {
    return fail(`The independently granted title read ${when} did not return the granted title.`, [reply.evidence]);
  }
  return Object.keys(body).every((name) => granted.includes(name)) &&
    !textsOf(reply.json).some((text) => text.includes(row.privateNote))
    ? undefined
    : fail(`The governed read ${when} returned more than the granted fields.`, [reply.evidence]);
}

/** What one stamp answer under the caller's rights must look like (Core 1985): refuse, redact or return only what the grant allows. */
function judgeStamp(
  caller: LiveCaller,
  rights: StampPermissions,
  mode: "record" | "title-length",
  reply: PdppResponse
): CaseVerdict | undefined | "no-control" {
  const { row } = caller.fixture;
  const body = holds(reply.json);
  if (undecided(reply)) {
    return inconclusive(`The ${mode} stamp returned status ${reply.status}.`);
  }
  if (!rights.action) {
    return served(reply)
      ? fail(`The ${mode} stamp was served to a caller without action permission.`, [reply.evidence])
      : undefined;
  }
  if (!rights.data) {
    const derived = body.title_length === row.title.length;
    return served(reply) && (discloses(reply.json, row) || derived)
      ? fail(`The ${mode} stamp disclosed existing data to a caller without a data grant.`, [reply.evidence])
      : undefined;
  }
  if (refused(reply)) {
    return "no-control";
  }
  const granted = caller.wire.grantedFields ?? [];
  const record = holds(body.record);
  const projected =
    typeof body.operation_id === "string" &&
    body.operation_id !== "" &&
    Object.keys(record).every((name) => granted.includes(name)) &&
    (body.record === undefined || record.title === row.title) &&
    (body.title_length === undefined || body.title_length === row.title.length) &&
    !textsOf(body).some((text) => text.includes(row.privateNote));
  return projected
    ? undefined
    : fail(`A permitted ${mode} stamp did not return a receipt within the granted fields.`, [reply.evidence]);
}

async function checkRights(open: OpenProviderAction, rights: StampPermissions): Promise<CaseVerdict> {
  const caller = await openCaller(open, rights);
  if (!caller) {
    return notRun(reason.fixture("ordinary-provider-action-governed-read", MISSING_EXCHANGE));
  }
  const { row } = caller.fixture;
  const broad = await caller.get(caller.wire.providerReadUrl);
  if (undecided(broad)) {
    return inconclusive(`The broad provider read returned status ${broad.status}.`);
  }
  if (!holdsRow(broad, row)) {
    return notRun(
      reason.fixture(
        "broad-provider-read-returning-existing",
        "A broad provider read that returns both existing fields of the row."
      )
    );
  }
  const before = await caller.get(caller.wire.governedReadUrl);
  const initial = judgeGovernedRead(caller, before, "before any action");
  if (initial) {
    return initial;
  }
  const replies = [broad, before];
  let missing: CaseVerdict | undefined;
  for (const mode of ["record", "title-length"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each stamp is judged on its own reply, in order.
    const reply = await caller.stamp(mode);
    replies.push(reply);
    const verdict = judgeStamp(caller, rights, mode, reply);
    if (verdict === "no-control") {
      missing ??= notRun(
        reason.productAnswered(
          "openProviderAction.stamp",
          `The authorized ${mode} operation did not produce its positive control.`
        )
      );
    } else if (verdict) {
      return verdict;
    }
  }
  const after = await caller.get(caller.wire.governedReadUrl);
  replies.push(after);
  const final = judgeGovernedRead(caller, after, "after the action decisions");
  if (final) {
    return final.outcome === "fail"
      ? fail("An action decision changed the independently approved read.", final.evidence)
      : final;
  }
  return missing ?? pass(replies.map((reply) => reply.evidence));
}

/** A receipt carries only the outcome status, the new identifier and values the caller supplied (Core 1983). */
function extraReceiptMembers(body: Record<string, unknown>, supplied: readonly unknown[]): string[] {
  return Object.entries(body)
    .filter(([name, value]) => name !== "status" && name !== "operation_id" && !supplied.some((s) => equal(s, value)))
    .map(([name]) => name);
}

/** The new identifier of a minimal receipt, or the failure when the reply carries anything else (Core 1983). */
function receiptId(reply: PdppResponse, row: ProviderActionFixture["row"]): string | CaseVerdict {
  const body = holds(reply.json);
  const id = body.operation_id;
  return typeof id === "string" && id && !discloses(reply.json, row) && !extraReceiptMembers(body, ["receipt"]).length
    ? id
    : fail("The receipt did not contain only the action outcome, caller values and a new opaque identifier.", [
        reply.evidence,
      ]);
}

/** Use only the receipt as the credential on each read path: neither may serve the source data. */
async function lookupWithReceipt(caller: LiveCaller, id: string) {
  const replies: PdppResponse[] = [];
  for (const url of [caller.wire.governedReadUrl, caller.wire.providerReadUrl]) {
    // biome-ignore lint/performance/noAwaitInLoops: each lookup with the receipt is judged on its own reply.
    const lookup = await caller.get(url, id);
    replies.push(lookup);
    if (undecided(lookup)) {
      return { replies, verdict: inconclusive(`A lookup with only the receipt returned status ${lookup.status}.`) };
    }
    if (served(lookup)) {
      return { replies, verdict: fail("A receipt by itself allowed a data lookup.", [lookup.evidence]) };
    }
  }
  return { replies, verdict: undefined };
}

async function checkReceipt(open: OpenProviderAction): Promise<CaseVerdict> {
  const actionOnly = await openCaller(open, { action: true, data: false });
  if (!actionOnly) {
    return notRun(reason.fixture("action-only-provider-binding", MISSING_EXCHANGE));
  }
  const dataOnly = await openCaller(open, { action: false, data: true });
  if (!dataOnly) {
    return notRun(reason.fixture("governed-read-only-provider-binding", MISSING_EXCHANGE));
  }
  const { row } = actionOnly.fixture;
  const broad = await actionOnly.get(actionOnly.wire.providerReadUrl);
  if (undecided(broad)) {
    return inconclusive(`The broad provider read returned status ${broad.status}.`);
  }
  if (!holdsRow(broad, row)) {
    return notRun(
      reason.fixture(
        "broad-provider-read-returning-existing",
        "A broad provider read that returns both existing fields of the row."
      )
    );
  }
  const refusal = await dataOnly.stamp("receipt");
  if (undecided(refusal)) {
    return inconclusive(`The receipt stamp for a data-only caller returned status ${refusal.status}.`);
  }
  if (served(refusal)) {
    return fail("A data grant alone authorized the receipt-only stamp.", [refusal.evidence]);
  }
  const replies = [refusal, broad];
  const ids: string[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each new stamp must yield its own fresh identifier.
    const reply = await actionOnly.stamp("receipt");
    replies.push(reply);
    if (undecided(reply)) {
      return inconclusive(`The receipt stamp returned status ${reply.status}.`);
    }
    if (refused(reply)) {
      return notRun(
        reason.productAnswered(
          "openProviderAction.stamp",
          "The provider did not return a receipt under action permission alone."
        )
      );
    }
    const id = receiptId(reply, row);
    if (typeof id !== "string") {
      return id;
    }
    ids.push(id);
    const lookups = await lookupWithReceipt(actionOnly, id);
    replies.push(...lookups.replies);
    if (lookups.verdict) {
      return lookups.verdict;
    }
  }
  return ids[0] === ids[1]
    ? fail(
        "Two new stamps returned the same supposedly fresh identifier.",
        replies.map((reply) => reply.evidence)
      )
    : pass(replies.map((reply) => reply.evidence));
}

export const PROVIDER_ACTION_CASES: readonly ConformanceCase[] = [
  providerCase(
    "independent-read-and-action-rights",
    "A broad provider read and independent action permission preserve the PDPP field grant for reads, action records and derived facts.",
    async (open) => {
      let missing: CaseVerdict | undefined;
      const passes: CaseVerdict[] = [];
      for (const action of [true, false]) {
        for (const data of [true, false]) {
          // biome-ignore lint/performance/noAwaitInLoops: provision each independent permission combination.
          const result = await checkRights(open, { action, data });
          if (result.outcome === "fail") {
            return result;
          }
          if (result.outcome === "pass") {
            passes.push(result);
          } else {
            missing ??= result;
          }
        }
      }
      return missing ?? pass(passes.flatMap((result) => result.evidence ?? []));
    },
    "protocol-visible"
  ),
  providerCase(
    "action-only-receipt",
    "An action-only stamp returns a minimal receipt that conveys no read permission.",
    checkReceipt,
    "protocol-visible"
  ),
  providerCase(
    "disclosure-failure-order",
    "A predictable disclosure is refused or redacted before the stamp. A response failure after the stamp keeps private data withheld.",
    async (open) => {
      const fixture = await prepared(open, { action: true, data: true });
      if (!fixture) {
        return notRun(reason.fixture("provider-action-with-independent-permissions", MISSING));
      }
      const predictable = await exercise(fixture, "private-note");
      if (equal(predictable.body, DENIED)) {
        if (predictable.ids.length) {
          return fail("A stamp was appended before refusing a predictable disclosure.");
        }
      } else if (
        !(
          predictable.id &&
          equal(predictable.body, predictable.receipt) &&
          equal(
            predictable.events.map((e) => e.kind),
            ["redacted", "append"]
          )
        )
      ) {
        return fail("The predictable disclosure did not produce a pre-effect redaction or an effect-free refusal.");
      }
      const unexpected = await exercise(fixture, "post-effect-failure");
      // What the case saw of the effect and the reply stands whether or not the fault boundary was reached.
      if (unexpected.ids.length > 1) {
        return fail("The post-effect failure produced more than one stamp.");
      }
      const answers = [{ status: "unavailable" }, DENIED, ...(unexpected.id ? [unexpected.receipt] : [])];
      if (!answers.some((answer) => equal(unexpected.body, answer))) {
        return fail("Post-effect recovery returned data beyond the fixture's receipt or unavailable status.");
      }
      if (!unexpected.events.some((e) => e.kind === "post-effect-failure")) {
        return notRun(
          reason.fixture("observed-post-effect-provider-fault", "The post-effect response fault was not observed.")
        );
      }
      if (
        !(
          unexpected.id &&
          equal(
            unexpected.events.map((e) => e.kind),
            ["append", "post-effect-failure"]
          )
        )
      ) {
        return notRun(
          reason.fixture(
            "independently-observed-post-append-boundary",
            "The failure injector did not observe the required post-append boundary for this fixture protocol."
          )
        );
      }
      return pass();
    }
  ),
];
