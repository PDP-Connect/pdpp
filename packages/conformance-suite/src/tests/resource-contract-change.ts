// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual as equal } from "node:util";
import { needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision } from "../harness/http.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { exerciseProfile } from "./resource-extension-contracts.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  grantOf,
  matchesResourceError,
  Observation,
  object,
} from "./resource-family-kit.ts";

const CORE = "0.1";
const ENOUGH = "100";

function contractRead(seen: Observation, family: ResourcesFamily, token: string) {
  const primary = encodeURIComponent(family.fixture.cast.streams.primary);
  return (version: string | undefined, query: Record<string, string> = {}) =>
    seen.get(family, `/streams/${primary}/records`, {
      token,
      observeVersion: true,
      query,
      ...(version && { headers: { "PDPP-Version": version } }),
    });
}

const selected = (reply: Pick<PdppResponse, "status" | "headers" | "json">, version: string) =>
  decodedListReply(reply) && reply.headers.get("pdpp-version") === version;

export const preservesDefaultContract = (reply: Pick<PdppResponse, "status" | "headers" | "json">): boolean =>
  selected(reply, CORE);

function grant(family: ResourcesFamily) {
  const { streams, instances } = family.fixture.cast;
  return grantOf(family, [{ name: streams.primary, instanceIds: [instances.first], fields: ["id", "title"] }]);
}

async function openContractChange(target: ResourcesFamily) {
  const open = needed(
    target.openContractChange,
    reason.control(
      "openContractChange",
      "A disposable operator control enabling another HTTP contract on the same resource"
    )
  );
  return await open();
}

/** An identifier shaped like a contract that no Core 0.1 deployment is required to serve. */
const UNOFFERED_CONTRACT = "0.2";

/**
 * A deployment with one HTTP contract has no later contract whose availability could move the default selection
 * (Core 2482: "merely because a later document or another HTTP contract becomes available"). The absence is observed:
 * an unversioned granted read selects `0.1`, and a read naming another contract identifier is refused
 * `unsupported_version` with nothing selected and no data. A deployment that serves the other identifier needs
 * `openContractChange`; this returns undefined for it.
 */
async function whenOnlyOneContract(target: ResourcesFamily): Promise<AssertionOutcome | undefined> {
  const seen = new Observation("Default contract selection on a deployment that offers one HTTP contract", true);
  const { token } = await grant(target);
  const read = contractRead(seen, target, token);
  const unversioned = await read(undefined, { limit: "1" });
  const named = await read(UNOFFERED_CONTRACT, { limit: "1" });
  const refused =
    matchesResourceError(named, "unsupported_version") &&
    named.headers.get("pdpp-version") === null &&
    !Object.hasOwn(object(named.json), "data");
  if (!(selected(unversioned, CORE) && refused)) {
    return undefined;
  }
  const { trigger } = requirementRecord("8.17-8");
  if (trigger.kind !== "optional-capability") {
    throw new Error("8.17-8 no longer conditions on another HTTP contract.");
  }
  const label = (reply: PdppResponse) =>
    `${reply.evidence.request.method} ${reply.evidence.request.url} (granted client token)`;
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      { source: label(unversioned), observation: `The unversioned read selected Core ${CORE}.` },
      {
        source: label(named),
        observation: `A read naming ${UNOFFERED_CONTRACT} was refused HTTP ${named.status} unsupported_version with no PDPP-Version field and no data: no other HTTP contract is available (measured).`,
      },
    ],
    exchanges: [unversioned.evidence, named.evidence],
  };
}

const defaultStable = defineCase("default-contract-survives-enabling-a-later-contract", ["8.17-8"], async (target) => {
  if (!target.openContractChange) {
    const absent = await whenOnlyOneContract(target);
    if (absent) {
      return absent;
    }
  }
  const { family, secondContract, enable, close } = await openContractChange(target);
  try {
    const seen = new Observation("Default contract before and after later contract activation", true);
    const approved = await grant(family);
    const read = contractRead(seen, family, approved.token);
    const initial = await read(undefined, { limit: "1" });
    const refused = await read(secondContract, { limit: "1" });
    if (!(secondContract !== CORE && selected(initial, CORE) && matchesResourceError(refused, "unsupported_version"))) {
      return seen.unobservable(
        reason.fixture(
          "initial-default-core-0-1",
          "An initial default Core 0.1 selection and a decoded refusal of the not-yet-enabled second contract"
        )
      );
    }
    await enable();
    const enabled = await read(secondContract, { limit: "1" });
    const later = await read(undefined, { limit: "1" });
    if (!selected(enabled, secondContract) || isNonDecision(later.status)) {
      return seen.unobservable(
        reason.fixture(
          "successful-explicit-read-newly-enabled",
          "A successful explicit read under the newly enabled contract and a subsequent unversioned read"
        )
      );
    }
    seen.expect(
      preservesDefaultContract(later),
      "An unversioned read kept the Core 0.1 contract after a separate contract became available.",
      "The unversioned read changed selection after the alternate contract was enabled.",
      [initial, refused, enabled, later]
    );
    return seen.sampledOutcome(
      "8.17-8/default-contract-survives-enabling-a-later-contract",
      "Unversioned granted record read before and after enabling an independently observed second contract on the same resource"
    );
  } finally {
    await close();
  }
});

async function tokens(read: ReturnType<typeof contractRead>, contract: string, alternate: string) {
  const page = await read(contract, { limit: "1" });
  const sync = await read(contract, { limit: ENOUGH, changes_since: "beginning" });
  const cursor = object(page.json).next_cursor;
  const checkpoint = object(sync.json).next_changes_since;
  const control =
    selected(page, contract) &&
    selected(sync, contract) &&
    typeof cursor === "string" &&
    cursor &&
    typeof checkpoint === "string" &&
    checkpoint;
  if (!control) {
    return;
  }
  const samePage = await read(contract, { limit: "1", cursor: String(cursor) });
  const sameSync = await read(contract, { limit: ENOUGH, changes_since: String(checkpoint) });
  const otherPage = await read(alternate, { limit: "1", cursor: String(cursor) });
  const otherSync = await read(alternate, { limit: ENOUGH, changes_since: String(checkpoint) });
  const projection = await read(contract, { limit: ENOUGH, fields: "title" });
  const forbidden = await read(contract, { limit: ENOUGH, fields: "body" });
  return { page, sync, samePage, sameSync, otherPage, otherSync, projection, forbidden, contract, alternate };
}

type TokenArm = NonNullable<Awaited<ReturnType<typeof tokens>>>;

/**
 * Judge one contract's page cursor and sync token, projection and field refusal.
 * `crossContract` says what the other identifier must do: a second supported contract refuses the
 * token as `invalid_cursor` (Core 2490); an identifier no contract serves is refused as
 * `unsupported_version`, before any token is read, with no data and no selected contract (Core 2478-2486).
 */
function judgeArm(
  seen: Observation,
  family: ResourcesFamily,
  arm: TokenArm | undefined,
  crossContract: "second-contract" | "unsupported"
) {
  if (!arm) {
    seen.unresolved(
      "Each offered contract issuing a page cursor and a terminal cross-session token under the same grant"
    );
    return;
  }
  const { titles, records } = family.fixture.cast;
  const { page, sync, samePage, sameSync, otherPage, otherSync, projection, forbidden, contract, alternate } = arm;
  if ([samePage, sameSync, otherPage, otherSync, projection, forbidden].some((reply) => isNonDecision(reply.status))) {
    seen.unresolved(`Same-contract and cross-contract use and grant projection decisions on ${contract}`);
    return;
  }
  const refusedElsewhere = (reply: PdppResponse) =>
    crossContract === "second-contract"
      ? matchesResourceError(reply, "invalid_cursor") &&
        reply.headers.get("pdpp-version") === alternate &&
        !Object.hasOwn(object(reply.json), "data")
      : matchesResourceError(reply, "unsupported_version") &&
        reply.headers.get("pdpp-version") === null &&
        !Object.hasOwn(object(reply.json), "data");
  seen.expect(
    selected(samePage, contract) &&
      selected(sameSync, contract) &&
      dataOf(samePage).length > 0 &&
      dataOf(samePage)[0]?.id !== dataOf(page)[0]?.id &&
      dataOf(sameSync).length === 0 &&
      [otherPage, otherSync].every(refusedElsewhere),
    crossContract === "second-contract"
      ? `The ${contract} cursor and sync token worked on their own contract and were refused by the other contract.`
      : `The ${contract} cursor and sync token worked on their own contract; the same tokens under an identifier no contract serves were refused as unsupported_version, with no data and no selected contract.`,
    `The ${contract} page cursor or sync token did not stay bound to the contract that issued it.`,
    [page, sync, samePage, sameSync, otherPage, otherSync]
  );
  const rows = dataOf(projection);
  seen.expect(
    selected(projection, contract) &&
      equal(rows.find((row) => row.id === records.shared)?.data, {
        id: records.shared,
        title: titles.sharedFirst,
      }) &&
      rows.every((row) => Object.keys(object(row.data)).every((field) => field === "id" || field === "title")) &&
      matchesResourceError(forbidden, "field_not_granted") &&
      forbidden.headers.get("pdpp-version") === contract &&
      !Object.hasOwn(object(forbidden.json), "data"),
    `The ${contract} read applied the frozen projection and refused a field outside the grant.`,
    `The ${contract} read widened the issued grant or did not give its mandatory field refusal.`,
    [projection, forbidden]
  );
}

function judgeProfile(seen: Observation, captures: readonly ProfileCapture[]) {
  for (const { detail, verified, servesAltered } of captures) {
    if (servesAltered || verified) {
      seen.expect(
        verified && !servesAltered,
        "The selected contract delivered the independently verified profile item and suppressed the altered item.",
        "The selected contract did not preserve the evidence profile's authenticity rules.",
        [detail]
      );
    } else {
      seen.unresolved("The registered profile's valid evidence control on each offered contract");
    }
  }
}

type ProfileCapture = Awaited<ReturnType<typeof exerciseProfile>>["captures"][number];

/**
 * A deployment with one HTTP contract has no second contract to bind against, so the cross-contract
 * `invalid_cursor` arm cannot apply. Everything else in RS-11b is still owed on the one contract: tokens
 * replay on it, an identifier no contract serves gets `unsupported_version` with nothing disclosed, and the
 * grant projection and field refusal hold. The arm applies only after the deployment itself refuses the
 * unoffered identifier; a deployment that serves it needs `openContractChange`.
 */
async function singleContractBinding(target: ResourcesFamily) {
  const seen = new Observation("Token replay and grant controls on the one HTTP contract the deployment offers", true);
  const { token } = await grant(target);
  const read = contractRead(seen, target, token);
  const probe = await read(UNOFFERED_CONTRACT, { limit: "1" });
  if (isNonDecision(probe.status)) {
    return seen.unobservable(
      reason.fixture(
        "decision-on-unoffered-contract",
        "A decoded answer to a read that names an HTTP contract identifier the deployment is not required to serve"
      )
    );
  }
  if (!(matchesResourceError(probe, "unsupported_version") && probe.headers.get("pdpp-version") === null)) {
    return seen.unobservable(
      reason.control(
        "openContractChange",
        "A disposable operator control enabling another HTTP contract on the same resource"
      )
    );
  }
  judgeArm(seen, target, await tokens(read, CORE, UNOFFERED_CONTRACT), "unsupported");
  if (target.openEvidenceProfile) {
    judgeProfile(seen, (await exerciseProfile(target, seen, [CORE])).captures);
  }
  return seen.sampledOutcome(
    "RS-11b/both-contracts-bind-continuations-and-enforce-grant-and-profile",
    "Page and terminal sync tokens used on the one offered contract and replayed under an identifier no contract serves, granted and forbidden fields; the cross-contract rejection does not apply to a deployment with one contract (Core 2590 binds cursors to the selected contract)"
  );
}

const binding = defineCase(
  "both-contracts-bind-continuations-and-enforce-grant-and-profile",
  ["RS-11b"],
  async (target) => {
    if (!target.openContractChange) {
      return await singleContractBinding(target);
    }
    const { family, secondContract, enable, close } = await openContractChange(target);
    try {
      const seen = new Observation(
        "Bidirectional token replay and grant and profile controls across HTTP contracts",
        true
      );
      await enable();
      const { token } = await grant(family);
      const read = contractRead(seen, family, token);
      const core = await tokens(read, CORE, secondContract);
      const other = await tokens(read, secondContract, CORE);
      const { captures } = await exerciseProfile(family, seen, [CORE, secondContract]);
      judgeArm(seen, family, core, "second-contract");
      judgeArm(seen, family, other, "second-contract");
      judgeProfile(seen, captures);
      return seen.sampledOutcome(
        "RS-11b/both-contracts-bind-continuations-and-enforce-grant-and-profile",
        "Page and terminal sync tokens used on each contract and replayed in both directions, granted and forbidden fields, and paired authentic and altered evidence under both contracts"
      );
    } finally {
      await close();
    }
  }
);

export const RESOURCE_CONTRACT_CHANGE_CASES = [defaultStable, binding];
